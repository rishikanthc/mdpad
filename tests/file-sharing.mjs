// Exercise actual exported files, mocking only the OS share-sheet boundary.
import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium, webkit } from 'playwright-core';
import { mkdir, readFile } from 'node:fs/promises';
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const browser = process.argv.includes('webkit') ? await webkit.launch() : await chromium.launch({ executablePath: process.env.CHROME || undefined });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, acceptDownloads: true });
  await context.addInitScript(() => {
    window.shareCalls = []; window.shareMode = 'success'; window.supported = true;
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: ({ files }) => {
      if (window.supported === 'throw') throw new Error('Unavailable');
      return window.supported && files?.length === 1 && files[0] instanceof File && !files[0].name.endsWith('.zip');
    } });
    Object.defineProperty(navigator, 'share', { configurable: true, value: ({ files }) => {
      // Capture activation before any asynchronous work.
      window.shareCalls.push({ name: files[0].name, type: files[0].type, size: files[0].size, activated: navigator.userActivation.isActive });
      window.sharedFile = files[0];
      if (window.shareMode === 'cancel') return Promise.reject(new DOMException('Cancelled', 'AbortError'));
      if (window.shareMode === 'fail') return Promise.reject(new DOMException('Unavailable', 'NotAllowedError'));
      if (window.shareMode === 'pending') return new Promise(resolve => window.finishShare = resolve);
      return Promise.resolve();
    } });
  });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
  await page.waitForSelector('.scroll.ready');
  const note = '# Pocket notes\n\nKeep this **exact** snapshot.\n';
  await page.evaluate(text => { const ed = window.mdpad.ed; ed.apply(0, ed.value.length, text, [0, 0]); document.activeElement?.blur(); }, note);
  const notice = page.locator('.export-notice');
  const share = page.getByRole('button', { name: 'Save or share…', exact: true });
  async function choose(format) {
    // Dismiss editing before using the mobile toolbar, which hides for the keyboard.
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Download ' + format, exact: true }).click();
  }
  await choose('Markdown'); await share.waitFor();
  assert.equal(await page.evaluate(() => window.shareCalls.length), 0, 'No share without the ready-state tap');
  await page.evaluate(() => { const ed = window.mdpad.ed; ed.apply(ed.value.length, ed.value.length, 'Later edit', [0, 0]); window.shareMode = 'cancel'; });
  await share.click();
  await page.waitForFunction(() => document.querySelector('.share-file')?.disabled === false);
  assert.equal((await notice.getByRole('status').innerText()).trim(), 'Ready to save\npocket-notes.md');
  assert.equal(await page.evaluate(() => window.sharedFile.text()), note, 'Prepared export remains a snapshot');
  await page.evaluate(() => window.shareMode = 'fail'); await share.click();
  await notice.getByRole('alert').filter({ hasText: 'Try again or choose Download' }).waitFor();
  const fallback = page.waitForEvent('download'); await notice.getByRole('button', { name: 'Download', exact: true }).click();
  const md = await fallback; assert.equal(md.suggestedFilename(), 'pocket-notes.md');
  assert.equal(await readFile(await md.path(), 'utf8'), note);
  await notice.waitFor({ state: 'detached' });
  console.log('PASS Markdown snapshot, cancellation, error and download fallback');

  await page.evaluate(() => window.shareMode = 'success');
  for (const [format, mime] of [['PDF', 'application/pdf'], ['EPUB', 'application/epub+zip'], ['DOCX', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']]) {
    await choose(format); await share.waitFor({ timeout: 120000 });
    // Wait beyond transient activation: preparation cannot supply the gesture.
    if (format === 'PDF') {
      await page.waitForTimeout(6000);
      await mkdir('test-results', { recursive: true });
      await page.screenshot({ path: 'test-results/file-sharing-mobile.png' });
      assert(await notice.evaluate(el => el.getBoundingClientRect().right <= innerWidth && el.getBoundingClientRect().left >= 0));
    }
    await share.click(); await notice.waitFor({ state: 'detached' });
    const file = await page.evaluate(() => window.shareCalls.at(-1));
    assert.equal(file.type, mime); assert(file.size > 100); assert(file.activated, 'Share must be invoked with a fresh gesture');
    if (format === 'PDF') assert.equal(await page.evaluate(async () => (await window.sharedFile.text()).slice(0, 4)), '%PDF');
  }
  console.log('PASS real PDF, EPUB and DOCX files shared from fresh gestures');
  const zipEvent = page.waitForEvent('download', { timeout: 120000 });
  await choose('LaTeX (.zip)'); const zip = await zipEvent;
  assert.equal(zip.suggestedFilename(), 'pocket-notes-latex.zip');
  await notice.waitFor({ state: 'detached' });
  for (const supported of [false, 'throw']) {
    await page.evaluate(value => window.supported = value, supported);
    const event = page.waitForEvent('download'); await choose('Markdown'); await event;
    await notice.waitFor({ state: 'detached' });
  }
  console.log('PASS per-file unsupported formats and unavailable native sharing download normally');
  await page.evaluate(() => { window.supported = true; window.shareMode = 'pending'; });
  await choose('Markdown'); await share.click();
  assert.equal(await share.isDisabled(), true);
  assert.equal(await notice.getByRole('button', { name: 'Download', exact: true }).isDisabled(), true);
  await notice.getByRole('status').filter({ hasText: 'Choose a destination' }).waitFor();
  await page.evaluate(() => window.finishShare()); await notice.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  console.log('PASS share-sheet status and duplicate-action protection');
} finally { await browser.close(); await new Promise(resolve => server.httpServer.close(resolve)); }
