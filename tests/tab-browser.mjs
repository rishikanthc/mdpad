import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium, webkit } from 'playwright-core';
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const browser = process.argv[2] === 'webkit' ? await webkit.launch() : await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
  await page.waitForSelector('.scroll.ready');
  await page.evaluate(async () => {
    const titles = ['A little room to think', 'Weekend in the city', 'Things worth making', 'Reading notes', 'The next chapter', 'Small discoveries', 'Ideas for spring', 'Untitled'];
    const ids = titles.map((_, i) => 'demo-' + i);
    const db = await new Promise(resolve => { const r = indexedDB.open('mdpad', 2); r.onsuccess = () => resolve(r.result); });
    await new Promise(resolve => {
      const tx = db.transaction('kv', 'readwrite'), store = tx.objectStore('kv');
      store.put({ ids, active: ids[0], names: Object.fromEntries(ids.map((id, i) => [id, titles[i]])) }, 'tabs');
      ids.forEach((id, i) => store.put({text: `# ${titles[i]}\n\nA place for the thoughts you want to keep.\n\n## Make space\n\nWrite a little. Follow an idea. Leave room for something unexpected.\n\n## Keep it simple\n\n- One thought at a time\n- A few words that matter\n- Something to come back to`, sel: 0, updated: Date.now(), scroll: 0}, id));
      tx.oncomplete = resolve;
    }); db.close();
  });
  await page.reload(); await page.waitForSelector('.scroll.ready'); await page.waitForTimeout(600);
  const controls = await page.locator('.tools button:visible').all();
  assert.equal(controls.length, 6);
  assert.deepEqual(await Promise.all(controls.map(b => b.getAttribute('aria-label'))), ['Browse tabs', 'New tab', 'Contents', 'Copy Markdown', 'Dictation', 'More']);
  page.once('dialog', async dialog => {
    assert(dialog.message().includes('A little room to think'));
    assert(dialog.message().includes('cannot be undone'));
    await dialog.dismiss();
  });
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Close tab/ }).click();
  assert.equal(await page.locator('.tabs .dot').count(), 8, 'cancel keeps the note');
  await page.screenshot({ path: '/tmp/mdpad-mobile-menubar.png' });
  await page.getByRole('button', { name: 'Browse tabs', exact: true }).filter({visible:true}).click();
  const dialog = page.getByRole('dialog', { name: /Notes/ }); await dialog.waitFor(); await page.waitForTimeout(300);
  assert.equal(await dialog.locator('.note').count(), 8);
  assert.equal(await page.locator('input:focus').count(), 0, 'opening browser does not summon keyboard');
  await page.screenshot({ path: '/tmp/mdpad-mobile-tab-browser.png' });
  await page.getByRole('searchbox', { name: 'Find a tab' }).fill('reading');
  assert.equal(await dialog.locator('.note').count(), 1);
  await dialog.locator('.note').click();
  await page.waitForFunction(() => window.mdpad.ed.value.startsWith('# Reading notes'));
  await page.getByRole('button', { name: 'Contents', exact: true }).click(); await page.waitForTimeout(300);
  await page.screenshot({ path: '/tmp/mdpad-mobile-contents.png' });
  await page.getByRole('button', { name: 'Contents', exact: true }).click();
  await page.getByRole('button', { name: 'More', exact: true }).click(); await page.waitForTimeout(100);
  assert(await page.getByRole('menuitem', { name: /^Close tab/ }).isVisible());
  await page.screenshot({ path: '/tmp/mdpad-mobile-full-menu.png' });
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'New tab', exact: true }).filter({visible:true}).click();
  await page.waitForFunction(() => window.mdpad.ed.value === '');
  await page.getByRole('button', { name: 'Browse tabs', exact: true }).filter({visible:true}).click();
  assert.equal(await dialog.locator('.note').count(), 9);
  await page.getByRole('button', { name: 'Close tab browser' }).click();
  page.once('dialog', async dialog => { assert(dialog.message().includes('Untitled')); await dialog.dismiss(); });
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Close tab/ }).click();
  assert.equal(await page.locator('.tabs .dot').count(), 9, 'even empty tabs require confirmation');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Close tab/ }).click();
  await page.waitForFunction(() => document.querySelectorAll('.tabs .dot').length === 8);
  for (const [width, height, name] of [[820, 1000, 'tablet'], [1440, 1000, 'desktop']]) {
    await page.setViewportSize({width, height});
    await page.getByRole('button', { name: 'Browse tabs', exact: true }).filter({visible:true}).click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `/tmp/mdpad-${name}-tab-browser.png` });
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('dialog[open]').count(), 0);
  }
  assert.deepEqual(errors, []);
  console.log('PASS: six mobile controls and confirmed tab closure, searchable tab browser, switching, creation, desktop/tablet and dismissal');
} finally { await browser.close(); await server.close(); }
