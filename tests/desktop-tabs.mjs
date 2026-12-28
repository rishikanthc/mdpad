import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium, webkit } from 'playwright-core';
const server = await preview({preview:{host:'127.0.0.1',port:0}});
const browser = await (process.argv.includes('webkit') ? webkit : chromium).launch();
try {
  const page = await browser.newPage({viewport:{width:1440,height:900}});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
  await page.waitForSelector('.scroll.ready');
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
  console.log('PASS desktop tabs: available width, exact scroll bounds, resize, active reveal, pinned new tab');
} finally {await browser.close();await new Promise(resolve=>server.httpServer.close(resolve));}
