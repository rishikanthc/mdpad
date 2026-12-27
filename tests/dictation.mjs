// npm run build && npm run preview -- --host 127.0.0.1 --port 4173
// Real-engine tests optionally use TINYASR_FIXTURES containing the pinned
// tinyasr.wasm, silero_vad.onnx.gz, en-ru-uk.tzf.gz and speech.wav (16 kHz mono).
import { chromium } from 'playwright-core';
import { preview } from 'vite';
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const localUrl = `http://127.0.0.1:${server.httpServer.address().port}/`;
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
const fixtures = process.env.TINYASR_FIXTURES;
const url = process.env.URL || localUrl;
const browser = await chromium.launch({
  executablePath: process.env.CHROME || undefined,
  args: ['--autoplay-policy=no-user-gesture-required'],
});
try {
  const ctx = await browser.newContext({ serviceWorkers: 'block', permissions: ['microphone'], viewport: { width: 1280, height: 900 } });
  let requests = [];
  let failDownload = true;
  await ctx.route('https://raw.githubusercontent.com/dkaraush/tinyasr/**', async route => {
    requests.push(route.request().url());
    if (failDownload || !fixtures) return route.fulfill({ status: 503, body: 'Unavailable' });
    const name = new URL(route.request().url()).pathname.split('/').pop();
    return route.fulfill({ body: await readFile(`${fixtures}/${name}`), headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  if (fixtures) await ctx.addInitScript(async base64 => {
    if (!navigator.mediaDevices) return;
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext();
      const buffer = await audio.decodeAudioData(bytes.buffer.slice(0));
      const source = audio.createBufferSource(); source.buffer = buffer;
      const destination = audio.createMediaStreamDestination();
      source.connect(destination); await audio.resume(); source.start(audio.currentTime + 0.3);
      const track = destination.stream.getAudioTracks()[0];
      const stop = track.stop.bind(track);
      track.stop = () => { stop(); source.stop(); void audio.close(); };
      window.testTrack = track;
      return destination.stream;
    };
  }, (await readFile(`${fixtures}/speech.wav`)).toString('base64'));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url);
  await page.waitForFunction(() => !!window.mdpad);
  await page.getByRole('button', { name: 'Dictation', exact: true }).click();
  await page.getByRole('button', { name: 'Enable & start dictation' }).waitFor();
  assert.equal(requests.length, 0, 'Opening dictation must not download anything');
  await mkdir('test-results/dictation', { recursive: true });
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'test-results/dictation/setup.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  const panel = await page.getByRole('dialog', { name: 'Dictation settings' }).boundingBox();
  assert(panel.x >= 0 && panel.x + panel.width <= 390, 'Setup fits a phone');
  await page.screenshot({ path: 'test-results/dictation/mobile.png' });
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  assert.equal(await page.locator('.dictation').evaluate(el => getComputedStyle(el).animationName), 'none');
  await page.screenshot({ path: 'test-results/dictation/mobile-dark.png' });
  await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'light' });
  await page.getByRole('button', { name: 'Not now' }).click();
  await page.keyboard.press('Alt+r');
  await page.getByRole('button', { name: 'Enable & start dictation' }).click();
  await page.getByText(/Could not download speech engine/).waitFor();
  assert.equal(requests.length, 1, 'Download begins only after consent');
  console.log('ok: opt-in, mobile layout, shortcut, download failure and retry UI');
  if (!fixtures) {
    assert.deepEqual(errors, []);
    console.log('Real recognition skipped: set TINYASR_FIXTURES to run it.');
  } else {
    failDownload = false;
    await page.setViewportSize({ width: 1280, height: 900 });
    // Retry starts recording once the assets finish loading.
    await page.evaluate(() => { window.mdpad.ed.load('A note.'); window.mdpad.ed.select(7); });
    await page.getByRole('button', { name: 'Retry dictation' }).click();
    await page.getByText('Listening…', { exact: true }).waitFor({ timeout: 120000 });
    await page.waitForFunction(() => window.mdpad.ed.value.toLowerCase().includes('dictation'), { timeout: 30000 });
    await page.screenshot({ path: 'test-results/dictation/recording.png' });
    await page.keyboard.press('Alt+r');
    await page.locator('.dictation').waitFor({ state: 'hidden', timeout: 30000 });
    assert.equal(await page.evaluate(() => window.testTrack.readyState), 'ended', 'Stop releases the microphone');
    const value = await page.evaluate(() => window.mdpad.ed.value);
    assert.match(value.toLowerCase(), /hello/);
    await page.evaluate(() => window.mdpad.ed.undo());
    assert.equal(await page.evaluate(() => window.mdpad.ed.value), 'A note.', 'Dictation is one undoable edit');
    console.log('ok: real TinyASR model, microphone worklet, live text, shortcut stop, insertion and undo');
    // Keep the browser cache, recreate the worker, forbid model network access.
    await page.reload();
    await page.waitForFunction(() => !!window.mdpad);
    await page.evaluate(() => { window.mdpad.ed.load('Cached.'); window.mdpad.ed.select(7); });
    const before = requests.length;
    failDownload = true;
    await page.keyboard.press('Alt+r');
    await page.getByText('Listening…', { exact: true }).waitFor({ timeout: 120000 });
    assert.equal(requests.length, before, 'Saved assets must work without model network requests');
    await page.waitForFunction(() => window.mdpad.ed.value.toLowerCase().includes('hello'));
    assert.equal(await page.getByRole('dialog').count(), 0, 'Recording needs no dialog');
    await page.evaluate(() => { window.mdpad.ed.apply(0, 0, 'Edited during recording. '); });
    await page.keyboard.press('Escape');
    await page.locator('.dictation').waitFor({ state: 'hidden' });
    assert.match(await page.evaluate(() => window.mdpad.ed.value), /^Edited during recording\. /, 'Typing is retained without an insertion confirmation');
    // Permission denial never edits the note, and a late grant after Cancel
    // must stop its tracks instead of starting a ghost recording.
    const safe = await page.evaluate(() => window.mdpad.ed.value);
    await page.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('denied', 'NotAllowedError'); }; });
    await page.getByRole('button', { name: 'Dictation', exact: true }).click();
    await page.getByText(/Microphone access was denied/).waitFor();
    assert.equal(await page.evaluate(() => window.mdpad.ed.value), safe);
    await page.evaluate(() => { navigator.mediaDevices.getUserMedia = () => new Promise(resolve => { window.resolveLateMic = resolve; }); });
    await page.getByRole('button', { name: 'Retry dictation' }).click();
    await page.waitForFunction(() => !!window.resolveLateMic);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.evaluate(() => {
      const audio = new AudioContext();
      const stream = audio.createMediaStreamDestination().stream;
      window.lateTrack = stream.getAudioTracks()[0];
      window.resolveLateMic(stream);
      void audio.close();
    });
    await page.waitForFunction(() => window.lateTrack.readyState === 'ended');
    assert.equal(await page.evaluate(() => window.mdpad.ed.value), safe);
    console.log('ok: permission denial and cancellation during a pending microphone request');
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Dictation settings' }).click();
    await page.getByRole('button', { name: 'Turn off & remove model' }).click();
    await page.getByRole('button', { name: 'Enable & start dictation' }).waitFor();
    assert.equal(await page.evaluate(async () => (await caches.keys()).filter(k => k.startsWith('mdpad-dictation:')).length), 0);
    assert.equal(await page.evaluate(() => localStorage.getItem('mdpad:dictation')), 'off');
    assert.deepEqual(errors, []);
    console.log('ok: cached reload, typing during recording, direct insertion, opt-out removes model');
  }
} finally { await browser.close(); await new Promise(resolve => server.httpServer.close(resolve)); }
