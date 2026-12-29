// Deterministic recognition events, real editor/history/audio worklet. Covers
// asynchronous revisions that a recorded audio fixture cannot time precisely.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const localUrl = `http://127.0.0.1:${server.httpServer.address().port}/`;
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
try {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await context.addInitScript(() => {
    localStorage.setItem('mdpad:dictation', 'on');
    const NativeWorker = Worker;
    window.Worker = class extends EventTarget {
      constructor(url, options) {
        super();
        if (!String(url).includes('recognizer.worker')) return new NativeWorker(url, options);
        window.recognizer = this;
      }
      postMessage(data) {
        const reply = { load: 'ready', start: 'started', stop: 'stopped' }[data.type];
        if (reply) setTimeout(() => this.onmessage?.({ data: { type: reply, saved: true } }), 0);
      }
      terminate() { this.onmessage = null; }
    };
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext();
      const destination = audio.createMediaStreamDestination();
      window.micTrack = destination.stream.getAudioTracks()[0];
      const stop = window.micTrack.stop.bind(window.micTrack);
      window.micTrack.stop = () => { stop(); void audio.close(); };
      return destination.stream;
    };
    window.say = text => window.recognizer.onmessage({ data: { type: 'events', events: [{ type: 'replace', words: text.split(' ').map(text => ({ text })) }] } });
  });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(process.env.URL || localUrl);
  await page.waitForFunction(() => !!window.mdpad);
  await page.evaluate(() => { const ed = window.mdpad.ed; ed.load('Start.'); ed.select(6); document.querySelector('.ed').blur(); });
  await page.getByRole('button', { name: 'Dictation', exact: true }).click();
  await page.getByRole('button', { name: 'Stop dictation', exact: true }).waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  const say = text => page.evaluate(text => window.say(text), text);
  const value = () => page.evaluate(() => window.mdpad.ed.value);
  assert.equal(await page.locator('.ed').evaluate(el=>el===document.activeElement),false,'starting dictation does not focus editor');
  await say('Hello'); assert.equal(await value(), 'Start. Hello');
  assert.equal(await page.locator('.ed').evaluate(el=>el===document.activeElement),false,'speech insertion does not focus editor');
  await mkdir('test-results/dictation', { recursive: true });
  await page.setViewportSize({ width: 390, height: 480 });
  await page.waitForTimeout(350); // Let the entrance animation settle for visual inspection.
  await page.screenshot({ path: 'test-results/dictation/live-mobile.png' });
  const chrome = await page.locator('.recording').evaluate(el => { const style = getComputedStyle(el); return [style.backgroundColor, style.boxShadow, style.borderTopWidth]; });
  assert.deepEqual(chrome, ['rgba(0, 0, 0, 0)', 'none', '0px']);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await page.locator('.voice-dot').evaluate(el => getComputedStyle(el, '::after').animationName), 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const bar = await page.locator('.dictation').boundingBox();
  assert(bar.x >= 0 && bar.x + bar.width <= 390 && bar.y + bar.height <= 480);
  await say('Hello world'); assert.equal(await value(), 'Start. Hello world');
  await say('Hello there'); assert.equal(await value(), 'Start. Hello there');
  await page.evaluate(()=>{const ed=window.mdpad.ed;ed.focus();ed.select(ed.value.length);});
  await page.keyboard.type(' typed');
  await say('Hello there again'); assert.equal(await value(), 'Start. Hello there typed again');
  await page.evaluate(() => window.mdpad.ed.select(0));
  await say('Hello there again next'); assert.equal(await value(), 'next Start. Hello there typed again');
  await page.getByRole('button', { name: 'Stop dictation' }).click();
  await page.locator('.dictation').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => window.micTrack.readyState), 'ended');
  console.log('PASS live revisions, concurrent typing, cursor move, one-tap start/stop, no dialog');

  await page.evaluate(() => { const ed = window.mdpad.ed; ed.load('Keep.'); ed.select(5); });
  await page.keyboard.press('Alt+r');
  await page.getByRole('button', { name: 'Stop dictation' }).waitFor();
  await say('One'); await say('One two'); await say('One two three');
  await page.keyboard.press('Alt+r');
  await page.locator('.dictation').waitFor({ state: 'hidden' });
  await page.evaluate(() => window.mdpad.ed.undo()); assert.equal(await value(), 'Keep.');
  await page.evaluate(() => window.mdpad.ed.redo()); assert.equal(await value(), 'Keep. One two three');
  console.log('PASS streaming revisions coalesce into one undo/redo edit');

  const beforeSilence = await value();
  await page.keyboard.press('Alt+r');
  await page.getByRole('button', { name: 'Stop dictation' }).waitFor();
  await page.keyboard.press('Alt+r');
  await page.locator('.dictation').waitFor({state:'hidden'});
  assert.equal(await page.locator('.toast').count(),0,'silence ends without a toast');
  assert.equal(await page.locator('.dictation').count(), 0, 'silence dismisses the dictation panel');
  assert.equal(await page.getByRole('button', { name: 'Start dictation', exact: true }).count(), 0);
  assert.equal(await page.evaluate(() => window.micTrack.readyState), 'ended');
  assert.equal(await value(), beforeSilence);
  console.log('PASS silence ends quietly and stops microphone capture');

  await page.keyboard.press('Alt+r');
  await page.getByRole('button', { name: 'Stop dictation' }).waitFor();
  await say('Remove this');
  await page.evaluate(() => window.mdpad.ed.undo());
  await say('Remove this instead');
  assert.equal(await value(), 'Keep. One two three instead', 'Recognition does not resurrect undone speech');
  await say('Remove this instead');
  assert.equal(await value(), 'Keep. One two three instead', 'Repeated recognition events cannot duplicate words');
  await page.keyboard.press('Escape');
  await page.locator('.dictation').waitFor({ state: 'hidden' });
  console.log('PASS undo during recording and duplicate recognition events');

  await page.keyboard.press('Alt+r');
  await page.getByRole('button', { name: 'Stop dictation' }).waitFor();
  await page.locator('.ed').dispatchEvent('compositionstart');
  const before = await value();
  await page.locator('.ed .ln').last().evaluate(line => { const text = document.createTextNode('語'); line.append(text); document.getSelection().setPosition(text, 1); });
  await say('During composition'); assert.equal(await value(), before);
  await page.keyboard.press('Alt+r');
  await page.locator('.ed').dispatchEvent('compositionend');
  await page.locator('.dictation').waitFor({ state: 'hidden' });
  assert.equal(await value(), before + '語 During composition');
  console.log('PASS native composition owns the DOM until finished, even when stopping');

  await page.keyboard.press('Alt+r');
  await page.getByRole('button', { name: 'Stop dictation' }).waitFor();
  await say('Before switching');
  await page.keyboard.press('Alt+n');
  await page.waitForFunction(() => window.mdpad.ed.value === '');
  assert.equal(await page.evaluate(() => window.micTrack.readyState), 'ended');
  await page.waitForTimeout(100);
  assert.equal(await value(), '');
  assert.deepEqual(errors, []);
  console.log('PASS switching notes stops capture and prevents cross-note insertion');
} finally { await browser.close(); await new Promise(resolve => server.httpServer.close(resolve)); }
