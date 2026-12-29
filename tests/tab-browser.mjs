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
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'Browse tabs',exact:true}).filter({visible:true}).click();
  const order=()=>dialog.locator('.note-row').evaluateAll(rows=>rows.map(row=>row.dataset.id));
  const initial=await order();
  const activeText=await page.evaluate(()=>window.mdpad.ed.value);
  assert.equal(await dialog.getByRole('button',{name:'Reorder',exact:true}).count(),0,'no reorder mode');
  const first=dialog.locator('.note').filter({hasText:'A little room to think'});
  await first.press('Alt+ArrowDown');
  await page.waitForFunction(()=>document.querySelector('.note-row').dataset.id==='demo-1');
  assert.deepEqual(await order(),[initial[1],initial[0],...initial.slice(2)]);
  await page.waitForFunction(()=>![...document.querySelectorAll('.note')].some(el=>el.disabled));
  await first.press('Alt+ArrowDown');
  await page.waitForFunction(()=>document.querySelectorAll('.note-row')[2].dataset.id==='demo-0');
  await page.waitForFunction(()=>![...document.querySelectorAll('.note')].some(el=>el.disabled));
  const handle=first;
  // Exercise durable saves that complete after the visual reorder, as on slower CI/devices.
  await page.evaluate(() => {
    const descriptor = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'oncomplete');
    Object.defineProperty(IDBTransaction.prototype, 'oncomplete', {
      ...descriptor,
      set(callback) {
        descriptor.set.call(this, typeof callback === 'function' ? function(event) {
          setTimeout(() => callback.call(this, event), 250);
        } : callback);
      },
    });
  });
  const from=await handle.boundingBox();
  const target=await dialog.locator('.note-row').first().boundingBox();
  await page.mouse.move(from.x+from.width/2,from.y+from.height/2);
  await page.mouse.down();
  await dialog.locator('.note-row.dragging').waitFor();
  assert.equal(await dialog.locator('.note-row.dragging').count(),1,'hold activates dragging');
  await page.mouse.move(from.x+from.width/2,target.y+target.height/2,{steps:10});
  await page.waitForFunction(()=>document.querySelector('.note-row').dataset.id==='demo-0');
  await page.mouse.up();
  await page.waitForFunction(()=>document.querySelector('.note-row').dataset.id==='demo-0');
  await page.waitForFunction(()=>!document.querySelector('.note-row.dragging'));
  await page.waitForFunction(()=>![...document.querySelectorAll('.note')].some(el=>el.disabled));
  const beforeCancel=await order();
  const cancelFrom=await first.boundingBox(), cancelTarget=await dialog.locator('.note-row').nth(2).boundingBox();
  await page.mouse.move(cancelFrom.x+60,cancelFrom.y+20);await page.mouse.down();
  await dialog.locator('.note-row.dragging').waitFor();
  await page.mouse.move(cancelFrom.x+60,cancelTarget.y+20,{steps:6});
  await page.waitForFunction(()=>document.querySelectorAll('.note-row')[2].dataset.id==='demo-0');
  await page.keyboard.press('Escape');await page.mouse.up();
  assert.deepEqual(await order(),beforeCancel,'Escape cancels the reorder');
  assert(await dialog.isVisible(),'Escape during drag keeps list open');
  // Native touch: a quick pan scrolls; a held touch reorders with edge scrolling.
  if(process.argv[2] !== 'webkit') {
    await page.setViewportSize({width:390,height:500});await page.waitForTimeout(150);
    const cdp=await context.newCDPSession(page);
    let box=await dialog.locator('.notes').boundingBox();
    const beforeScroll=await order();
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:box.x+100,y:box.y+box.height-25}]});
    for(let i=1;i<=5;i++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:box.x+100,y:box.y+box.height-25-i*25}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await page.waitForTimeout(350);
    assert.deepEqual(await order(),beforeScroll,'quick touch scroll does not reorder');
    assert(await dialog.locator('.notes').evaluate(el=>el.scrollTop)>0,'ordinary touch scroll remains native');
    await dialog.locator('.notes').evaluate(el=>el.scrollTop=0);await page.waitForTimeout(150);
    const firstRow=await dialog.locator('.note').first().boundingBox();
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:firstRow.x+70,y:firstRow.y+firstRow.height/2}]});
    await dialog.locator('.note-row.dragging').waitFor();
    assert.equal(await dialog.locator('.dragging').count(),1);
    box=await dialog.locator('.notes').boundingBox();
    await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:firstRow.x+70,y:box.y+box.height-10}]});
    await page.waitForTimeout(700);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await page.waitForFunction(()=>![...document.querySelectorAll('.note')].some(el=>el.disabled));
    assert.notDeepEqual(await order(),beforeScroll,'held touch changes order');
    assert(await dialog.locator('.notes').evaluate(el=>el.scrollTop)>0,'drag scrolls near the list edge');
    assert(await dialog.isVisible(),'drag release does not open a note');
    await page.setViewportSize({width:390,height:844});
  }
  const reordered=await order();
  assert.equal(await page.evaluate(()=>window.mdpad.ed.value),activeText,'reordering does not switch notes');
  await page.reload();await page.waitForSelector('.scroll.ready');
  await page.getByRole('button',{name:'Browse tabs',exact:true}).filter({visible:true}).click();
  assert.deepEqual(await order(),reordered,'tab order persists across reload');
  page.once('dialog',d=>d.dismiss());
  await dialog.getByRole('button',{name:'Close A little room to think',exact:true}).click();
  assert.equal((await order()).length,8,'cancelled close keeps tab');
  page.once('dialog',d=>d.accept());
  await dialog.getByRole('button',{name:'Close A little room to think',exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll('.note-row').length===7);
  assert(await dialog.isVisible(),'list stays open after closing an inactive tab');
  assert.equal(await page.evaluate(()=>window.mdpad.ed.value),activeText);
  page.once('dialog',d=>d.accept());
  await dialog.locator('.note-row:has(.note[aria-current=page]) .close-note').click();
  await page.waitForFunction(()=>document.querySelectorAll('.note-row').length===6);
  assert(await dialog.isVisible(),'list stays open after closing active tab');
  assert.notEqual(await page.evaluate(()=>window.mdpad.ed.value),activeText);
  for(let remaining=6;remaining>1;remaining--) {
    await page.waitForFunction(()=>![...document.querySelectorAll('.note')].some(el=>el.disabled));
    page.once('dialog',d=>d.accept());await dialog.locator('.close-note').first().click();
    await page.waitForFunction(n=>document.querySelectorAll('.note-row').length===n,remaining-1);
  }
  assert(await dialog.locator('.close-note').isDisabled(),'last tab cannot be closed');
  await page.screenshot({path:'/tmp/mdpad-tab-list-actions.png'});
  console.log('PASS direct hold-to-drag, keyboard, persistence, and confirmed drawer closure');
  assert.deepEqual(errors, []);
  console.log('PASS: six mobile controls and confirmed tab closure, searchable tab browser, switching, creation, desktop/tablet and dismissal');
} finally { await browser.close(); await server.close(); }
