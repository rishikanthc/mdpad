import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium, webkit } from 'playwright-core';
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const isWebkit = process.argv[2] === 'webkit';
const browser = isWebkit ? await webkit.launch() : await chromium.launch({ executablePath: process.env.CHROME || undefined });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
  await page.waitForSelector('.scroll.ready');
  await page.evaluate(async () => {
    const db = await new Promise(resolve => { const r = indexedDB.open('mdpad', 2); r.onsuccess = () => resolve(r.result); });
    await new Promise(resolve => {
      const tx = db.transaction('kv', 'readwrite'), store = tx.objectStore('kv');
      store.put({ ids: ['note', 'second', 'third'], active: 'second', names: { note: 'First', second: 'Second', third: 'Third' } }, 'tabs');
      for (const [id, title] of [['note', 'First'], ['second', 'Second'], ['third', 'Third']]) store.put({ text: `# ${title}\n\n` + 'A paragraph for scrolling.\n\n'.repeat(80), sel: 0, updated: Date.now(), scroll: 0 }, id);
      tx.oncomplete = resolve;
    }); db.close();
  });
  await page.reload(); await page.waitForSelector('.scroll.ready');
  await page.waitForFunction(() => document.querySelectorAll('.pager-preview').length === 2);
  const active = () => page.evaluate(() => window.mdpad.ed.value.split('\n')[0]);
  const cdp = isWebkit ? null : await context.newCDPSession(page);
  async function touch(type, x, y = 300) {
    if (cdp) await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: (type === 'touchEnd' || type === 'touchCancel') ? [] : [{ x, y }] });
    else await page.evaluate(({ type, x, y }) => {
      const target = document.querySelector('.scroll');
      const touches = (type === 'touchEnd' || type === 'touchCancel') ? [] : [{ identifier: 1, target, clientX: x, clientY: y }];
      const event = new Event(type.toLowerCase(), { bubbles: true, cancelable: true });
      Object.defineProperties(event, { touches: { value: touches }, targetTouches: { value: touches } });
      target.dispatchEvent(event);
    }, { type, x, y });
  }
  async function swipe(from, to) {
    await touch('touchStart', from);
    for (let i = 1; i <= 6; i++) { await touch('touchMove', from + (to - from) * i / 6); await page.waitForTimeout(16); }
    await touch('touchEnd', to); await page.waitForTimeout(800);
  }
  for (const [width, height] of [[390, 844], [820, 844], [390, 320]]) {
    await page.setViewportSize({ width, height }); await page.waitForTimeout(150);
    const tools = await page.locator('.tools').boundingBox();
    assert(tools.y > height - 70 && tools.y + tools.height <= height, `toolbar in bottom thumb area: ${width}x${height} ${JSON.stringify(tools)}`);
    assert.equal(await page.locator('.tools button:visible').count(), 6, 'six mobile navigation controls');
    const scroll = await page.locator('.scroll').boundingBox();
    assert(scroll.y + scroll.height <= tools.y, 'note stays above toolbar');
    await page.getByRole('button', { name: 'More', exact: true }).click();
    const menu = await page.locator('.pop').boundingBox();
    assert(menu.y >= 0 && menu.y + menu.height <= tools.y, 'menu opens upward and fits');
    await page.getByRole('button', { name: 'More', exact: true }).click();
  }
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(150);
  await page.evaluate(() => { window.mdpad.ed.apply(9, 0, '\n\nTyped before swiping.', [0, 0]); document.activeElement.blur(); document.getSelection().removeAllRanges(); });
  await touch('touchStart', 300); await touch('touchMove', 240); await page.waitForTimeout(40);
  assert.equal(await active(), '# Second');
  const offset = await page.locator('.scroll').evaluate(el => parseFloat(el.style.translate));
  assert(offset < -45 && offset > -75, `note follows finger before release: ${offset}`);
  await touch('touchMove', 100); await touch('touchEnd', 100); await page.waitForTimeout(900);
  assert.equal(await active(), '# Third');
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains('ed')), false, 'swiping does not summon keyboard');
  await page.waitForFunction(() => document.querySelectorAll('.pager-preview').length === 2);
  await swipe(300, 240); assert.equal(await active(), '# Third', 'short pull at last tab resists without creating');
  assert.equal(await page.locator('.tabs .dot').count(), 3);
  await swipe(300, 80); assert.equal(await active(), '', 'deliberate pull beyond last tab creates a blank note');
  assert.equal(await page.locator('.tabs .dot').count(), 4);
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains('ed')), false, 'new swipe tab does not summon keyboard');
  await swipe(80, 300); assert.equal(await active(), '# Third');
  await swipe(80, 300); assert.equal(await active(), '# Second');
  assert(await page.evaluate(() => window.mdpad.ed.value.includes('Typed before swiping.')), 'edits survive the round trip');
  await page.evaluate(() => window.mdpad.ed.undo());
  assert.equal(await page.evaluate(() => window.mdpad.ed.value.includes('Typed before swiping.')), false, 'per-note undo survives swiping');
  await page.evaluate(() => { window.mdpad.ed.redo(); document.getSelection().removeAllRanges(); document.activeElement.blur(); });
  await page.waitForFunction(() => document.querySelectorAll('.pager-preview').length === 2);
  await touch('touchStart', 240); await touch('touchMove', 215); await page.waitForTimeout(150); await touch('touchEnd', 215); await page.waitForTimeout(800);
  assert.equal(await active(), '# Second', 'short drag settles back');
  await touch('touchStart', 240, 450); await touch('touchMove', 237, 300); await touch('touchEnd', 237, 300); await page.waitForTimeout(200);
  assert.equal(await active(), '# Second', 'vertical scrolling keeps active note');
  await page.evaluate(() => { window.mdpad.ed.select(2, 6); });
  await swipe(300, 80); assert.equal(await active(), '# Second', 'selection owns its touch gestures');
  await page.evaluate(() => { document.getSelection().removeAllRanges(); document.activeElement.blur(); });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await swipe(300, 80); assert.equal(await active(), '# Third', 'reduced motion still navigates');
  assert.equal(await page.locator('.scroll').evaluate(el => el.style.translate), '');
  await swipe(300, 80); assert.equal(await active(), '', 'navigate to existing fourth note');
  await swipe(300, 80); assert.equal(await page.locator('.tabs .dot').count(), 5, 'reduced motion can create a note');
  for (let i = 5; i < 14; i++) {
    await page.getByRole('button', { name: 'New tab', exact: true }).click();
    await page.waitForFunction(count => document.querySelectorAll('.tabs .dot').length === count, i + 1);
    await page.waitForTimeout(60);
  }
  assert.equal(await page.locator('.tabs .dot').count(), 14, 'more than ten notes are supported');
  assert(await page.getByRole('button', { name: 'New tab', exact: true }).isVisible(), 'new-tab button remains visible with many notes');
  await page.reload(); await page.waitForSelector('.scroll.ready');
  assert.equal(await page.locator('.tabs .dot').count(), 14, 'all tabs survive reload');
  await page.screenshot({ path: '/tmp/mdpad-mobile-navigation-many-tabs.png' });
  await page.evaluate(async () => {
    const db = await new Promise(resolve => { const r = indexedDB.open('mdpad', 2); r.onsuccess = () => resolve(r.result); });
    await new Promise(resolve => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put({ ids: ['note'], active: 'note', names: { note: 'First' } }, 'tabs');
      tx.oncomplete = resolve;
    }); db.close();
  });
  await page.reload(); await page.waitForSelector('.scroll.ready');
  await page.waitForSelector('.new-note-preview', { state: 'attached' });
  await touch('touchStart', 300); await touch('touchMove', 80); await touch('touchCancel', 80);
  await page.waitForTimeout(100);
  assert.equal(await page.locator('.tabs .dot').count(), 1, 'cancelled pull never creates a note');
  await touch('touchStart', 300); await touch('touchMove', 80); await touch('touchMove', 270); await touch('touchEnd', 270);
  await page.waitForTimeout(100);
  assert.equal(await page.locator('.tabs .dot').count(), 1, 'pulling back below threshold cancels creation');
  await swipe(300, 80);
  assert.equal(await page.locator('.tabs .dot').count(), 2, 'swipe-to-create works from a single note');
  assert.deepEqual(errors, []);
  await page.screenshot({ path: '/tmp/mdpad-mobile-navigation.png' });
  console.log(`PASS: ${isWebkit ? 'WebKit' : 'Chromium trusted touch'} bottom controls, upward menus, continuous drag, settle, edges, vertical scrolling, selection, reduced motion.`);
} finally { await browser.close(); await new Promise(resolve => server.httpServer.close(resolve)); }
