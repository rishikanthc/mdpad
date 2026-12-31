import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium, webkit } from 'playwright-core';
const server = await preview({preview:{host:'127.0.0.1',port:0}});
const browser = await (process.argv.includes('webkit') ? webkit : chromium).launch({ignoreDefaultArgs:['--hide-scrollbars']});
try {
  const page = await browser.newPage({viewport:{width:1440,height:900}});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
  await page.waitForSelector('.scroll.ready');
  for (const count of [1,2,3]) {
    if(count>1) await page.locator('.tabs .new').click();
    // The dot appears before switchTo saves the new tab list. Wait for
    // activation so that save cannot overwrite the next fixture.
    await page.locator(`.tab-strip .dot:nth-child(${count})[aria-current="page"]`).waitFor();
    assert(await page.locator('.tab-strip').evaluate(el=>el.clientWidth>=el.scrollWidth && el.clientWidth>0),
      'all dots fit with '+count+' tabs');
  }
  await page.evaluate(async()=>{
    const ids=Array.from({length:100},(_,i)=>`tab-${i}`);
    const db=await new Promise(resolve=>{const r=indexedDB.open('mdpad',2);r.onsuccess=()=>resolve(r.result);});
    await new Promise(resolve=>{
      const tx=db.transaction('kv','readwrite'), store=tx.objectStore('kv');
      store.put({ids,active:ids.at(-1),names:Object.fromEntries(ids.map(id=>[id,id+' with a very long note title to expose tooltip overflow']))},'tabs');
      for(const id of ids)store.put({text:'# '+id,sel:0,scroll:0,updated:Date.now()},id);
      tx.oncomplete=resolve;
    });db.close();
  });
  await page.reload();await page.waitForSelector('.scroll.ready');
  assert.equal(await page.locator('.tab-strip .dot').count(),100,'loaded the full overflow fixture');
  for (const width of [1440,1024,1920]) {
    await page.setViewportSize({width,height:900});
    await page.waitForTimeout(100);
    const sizes=await page.locator('.tab-strip').evaluate(el=>{
      const dots=[...el.querySelectorAll('.dot')], last=dots.at(-1);
      el.scrollLeft=1e6;
      const rect=el.getBoundingClientRect(), end=last.getBoundingClientRect();
      return {scrollWidth:el.scrollWidth,contentWidth:dots.reduce((n,d)=>n+d.offsetWidth,0),height:el.clientHeight,scrollHeight:el.scrollHeight,end:end.right,right:rect.right,
        tabsRight:el.closest('.tabs').getBoundingClientRect().right,toolsLeft:document.querySelector('.tools').getBoundingClientRect().left};
    });
    assert(Math.abs(sizes.scrollWidth-sizes.contentWidth)<=1,'scroll extent contains only tabs, not hidden tooltips');
    assert.equal(sizes.height,sizes.scrollHeight,'no vertical blank-space scrolling');
    assert(Math.abs(sizes.end-sizes.right)<=1,'last dot ends at the scroll boundary');
    assert(Math.abs(sizes.toolsLeft-sizes.tabsRight-12)<=2,'uses available width with a small toolbar gap');
    assert(await page.locator('.tabs .new').isVisible());
  }
  await page.keyboard.press('Alt+1');
  await page.waitForFunction(()=>document.querySelector('.tab-strip').scrollLeft===0);
  await page.locator('.tabs .new').click();
  await page.waitForFunction(()=>document.querySelectorAll('.tabs .dot').length===101);
  assert(await page.locator('.tabs [aria-current="page"]').isVisible());
  await page.setViewportSize({width:1440,height:900});
  const trigger=page.locator('.tabs .browse');
  await trigger.click();
  const browserPanel=page.getByRole('dialog',{name:/Notes/});
  await browserPanel.waitFor();
  await page.waitForTimeout(250);
  const triggerBox=await trigger.boundingBox(), panelBox=await browserPanel.boundingBox();
  assert(Math.abs(panelBox.x-triggerBox.x)<=1,'browser aligns with its trigger');
  assert(Math.abs(panelBox.y-triggerBox.y-triggerBox.height-8)<=1,'browser opens immediately below its trigger');
  assert.equal(panelBox.width,360,'desktop browser is compact');
  await page.screenshot({path:'/tmp/mdpad-anchored-tabs.png'});
  await page.keyboard.press('Escape');
  await browserPanel.waitFor({state:'hidden'});
  await page.waitForFunction(()=>document.activeElement===document.querySelector('.tabs .browse'));
  await trigger.click();
  await page.mouse.click(1000,650);
  await browserPanel.waitFor({state:'hidden'});

  await page.waitForFunction(()=>document.activeElement===document.querySelector('.tabs .browse'));
  await page.reload();await page.waitForSelector('.scroll.ready');
  const table='| Table | Invariant |\n| --- | --- |\n| users | '+ 'Unique ASCII username, ignoring case. '.repeat(12)+'|\n| sessions | '+ 'The primary key is a random token. '.repeat(12)+'|\n\nAfter table.';
  await page.evaluate(text=>{window.mdpad.ed.load(text);},table);
  await page.evaluate(()=>{window.mdpad.ed.focus();window.mdpad.ed.select(window.mdpad.ed.value.indexOf('users'));});
  const source=page.locator('.ed .sw.on:has(> .tb)');
  await page.waitForTimeout(100);
  await source.waitFor();
  await source.hover();
  const handle=page.getByRole('scrollbar',{name:'Scroll table horizontally'});
  await page.waitForFunction(()=>document.querySelector('.table-scrollbar').classList.contains('shown'));
  await page.screenshot({path:'/tmp/mdpad-table-scrollbar.png'});
  const scrollBox=await handle.boundingBox();
  const before=await page.evaluate(()=>window.mdpad.ed.selection);
  await page.mouse.move(scrollBox.x+15,scrollBox.y+5);
  await page.mouse.down();
  await page.mouse.move(scrollBox.x+180,scrollBox.y+5,{steps:10});
  await page.mouse.up();
  assert(await source.evaluate(el=>el.scrollLeft)>0,'scrollbar can be dragged with a mouse');
  assert.deepEqual(await page.evaluate(()=>window.mdpad.ed.selection),before,'dragging preserves the editing caret');
  await page.mouse.move(1200,600);
  await page.waitForFunction(()=>!document.querySelector('.table-scrollbar').classList.contains('shown'));
  await source.hover();
  await page.waitForFunction(()=>document.querySelector('.table-scrollbar').classList.contains('shown'));
  await handle.focus();
  await handle.press('Home');
  assert.equal(await source.evaluate(el=>el.scrollLeft),0);
  await handle.press('ArrowRight');
  assert(await source.evaluate(el=>el.scrollLeft)>0,'keyboard scroll preserves source mode');
  console.log('PASS anchored desktop browser, dismissal, focus return, draggable table scrollbar');
  console.log('PASS desktop tabs: available width, exact scroll bounds, resize, active reveal, pinned new tab');
} finally {await browser.close();await new Promise(resolve=>server.httpServer.close(resolve));}
