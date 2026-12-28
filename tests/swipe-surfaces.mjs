import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium, webkit } from 'playwright-core';
const server=await preview({preview:{host:'127.0.0.1',port:0}});
const isWebkit=process.argv.includes('webkit');
const browser=await (isWebkit?webkit:chromium).launch();
try {
 const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
 const page=await context.newPage();
 await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`); await page.waitForSelector('.scroll.ready');
 await page.evaluate(async()=>{
  const db=await new Promise(resolve=>{const r=indexedDB.open('mdpad',2);r.onsuccess=()=>resolve(r.result);});
  await new Promise(resolve=>{const tx=db.transaction('kv','readwrite'),s=tx.objectStore('kv');
   s.put({ids:['first','second'],active:'second',names:{first:'First',second:'Second'}},'tabs');
   s.put({text:'# First',sel:0,scroll:0,updated:Date.now()},'first');
   s.put({text:'| Name | Value |\n| --- | --- |\n| Test | 123 |\n\nAfter table.',sel:0,scroll:0,updated:Date.now()},'second');tx.oncomplete=resolve;});db.close();
 });
 await page.reload(); await page.waitForSelector('.scroll.ready');
 const cdp=isWebkit?null:await context.newCDPSession(page);
 async function swipe(x,y,to){
  for(let i=0;i<=7;i++){
   const type=i===0?'touchStart':i===7?'touchEnd':'touchMove',px=i===7?to:x+(to-x)*i/6;
   if(cdp)await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:i===7?[]:[{x:px,y}]});
   else await page.evaluate(({type,x,y})=>{
    if(type==='touchStart')window.swipeTarget=document.elementFromPoint(x,y);
    const target=window.swipeTarget;const e=new Event(type.toLowerCase(),{bubbles:true,cancelable:true});
    Object.defineProperty(e,'touches',{value:type==='touchEnd'?[]:[{identifier:1,target,clientX:x,clientY:y}]});target.dispatchEvent(e);
   },{type,x:px,y});
   await page.waitForTimeout(16);
  }
  await page.waitForTimeout(750);
 }
 const value=()=>page.evaluate(()=>window.mdpad.ed.value);
 const table=await page.locator('.ed .bw table').boundingBox();
 assert(table);await swipe(table.x+20,table.y+30,330);assert.equal(await value(),'# First','swipe starting on rendered table');
 await swipe(300,300,60);
 // Empty note, including the old 24px dead zones and empty space below its line.
 await page.evaluate(()=>{window.mdpad.ed.load('');document.activeElement?.blur();document.getSelection().removeAllRanges();});
 for(const [x,y] of [[12,90],[60,350],[60,650]]) {
  await swipe(x,y,330);assert.equal(await value(),'# First',`blank note swipe ${x},${y}`);
  await swipe(378,300,60);assert.equal(await value(),'');
 }
 // A genuinely wide table scrolls internally; outward swipes at its edge navigate.
 await page.evaluate(()=>{
  window.mdpad.ed.load('| '+('wide-column-'.repeat(15))+' | Other |\n| --- | --- |\n| A | B |\n\nEnd.');
  document.activeElement?.blur();document.getSelection().removeAllRanges();
 });
 const wide=page.locator('.ed .bw table');await wide.waitFor();
 await wide.evaluate(el=>{el.style.width='300px';el.querySelector('th').style.minWidth='1000px';});
 const box=await wide.boundingBox();
 await swipe(280,box.y+25,70);assert.notEqual(await value(),'# First','table keeps its internal scrolling');
 if(!isWebkit)assert(await page.locator('.ed .bw.t').evaluate(el=>el.scrollLeft>0),'wide table actually scrolls');
 await wide.evaluate(el=>{for(let p=el;p&&!p.classList.contains('scroll');p=p.parentElement)p.scrollLeft=0;});
 await swipe(70,box.y+25,330);assert.equal(await value(),'# First','outward table-edge swipe navigates');
 // Source rows share one horizontal scroll container, including raw mode.
 await swipe(300,300,60);
 for(const raw of [false,true]) {
  await page.evaluate(raw=>{
   const ed=document.querySelector('.ed');ed.classList.toggle('raw',raw);
   const group=ed.querySelector('.sw:has(> .tb)');group.classList.add('on');
   group.scrollLeft=80;
  },raw);
  const geometry=await page.evaluate(()=>{
   const group=document.querySelector('.ed .sw:has(> .tb)');
   return {left:group.scrollLeft,rows:[...group.querySelectorAll(':scope > .tb')].map(row=>({left:row.getBoundingClientRect().left,overflow:getComputedStyle(row).overflowX}))};
  });
  assert(geometry.left>0,'source table scrolls as one group');
  assert(geometry.rows.length>=3);
  assert(geometry.rows.every(row=>row.left===geometry.rows[0].left&&row.overflow==='visible'),'all source rows move together');
 }
 console.log('PASS: rendered tables, blank note line/body/edges, wide-table scrolling and edge navigation');
}finally{await browser.close();await new Promise(resolve=>server.httpServer.close(resolve));}
