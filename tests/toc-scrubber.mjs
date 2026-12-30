import assert from 'node:assert/strict';
import {preview} from 'vite';
import {chromium,webkit} from 'playwright-core';
const engine=process.argv[2]==='webkit'?webkit:chromium;
const server=await preview({preview:{host:'127.0.0.1',port:0}});
const browser=await engine.launch();
try {
 const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
 const page=await context.newPage(); const errors=[]; page.on('pageerror',e=>errors.push(e.message));
 await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);await page.waitForSelector('.scroll.ready');
 await page.evaluate(async()=>{
  const db=await new Promise(r=>{const q=indexedDB.open('mdpad',2);q.onsuccess=()=>r(q.result)});
  await new Promise(r=>{const t=db.transaction('kv','readwrite'),s=t.objectStore('kv');s.put({ids:['toc'],active:'toc',names:{toc:'Sections'}},'tabs');s.put({text:Array.from({length:40},(_,i)=>`## Section ${i+1}\n\n${'Paragraph text. '.repeat(50)}\n\n`).join(''),sel:0,scroll:0,updated:1},'toc');t.oncomplete=r});db.close();
 });await page.reload();await page.waitForSelector('.toc-edge');
 const scroll=()=>page.locator('.scroll').evaluate(e=>e.scrollTop);
 const start=async()=>{await page.mouse.move(376,350);await page.mouse.down();await page.mouse.move(376,390,{steps:5});await page.locator('.toc-scrubber').waitFor()};
 let before=await scroll();await start();await page.mouse.move(376,510,{steps:8});assert.equal(await scroll(),before);await page.mouse.up();assert.equal(await page.locator('.toc-scrubber').count(),0);assert.equal(await scroll(),before);
 await start();await page.mouse.move(376,510,{steps:8});const label=await page.locator('.toc-scrubber .chosen .heading-text').innerText();await page.mouse.move(290,510);assert(await page.locator('.toc-scrubber').evaluate(e=>e.classList.contains('armed')));await page.mouse.up();await page.waitForTimeout(200);assert(await scroll()>before);assert.notEqual(label,'Section 1');
 // The visible right side of the panel must commit too, not just its center.
 before=await scroll();await start();
 const panel=await page.locator('.toc-scrubber').boundingBox();
 await page.mouse.move(panel.x+panel.width-8,panel.y+panel.height/2);
 const destination=await page.locator('.toc-scrubber .chosen .heading-text').innerText();
 await page.mouse.up();await page.waitForTimeout(200);
 const headingTop=await page.locator('.ed .ln').filter({hasText:destination}).first().evaluate(el=>el.getBoundingClientRect().top-document.querySelector('.scroll').getBoundingClientRect().top);
 assert(Math.abs(headingTop-80)<3,`release inside panel should land on ${destination}, got y=${headingTop}`);
 // A focused editor can recheck its caret after an iOS keyboard/viewport change.
 // Navigation must move that anchor too, rather than snapping back to the old caret.
 await page.evaluate(()=>{window.mdpad.ed.focus();window.mdpad.ed.select(0)});
 await page.waitForTimeout(100);await start();await page.mouse.move(290,510,{steps:8});
 const focusedDestination=await page.locator('.toc-scrubber .chosen .heading-text').innerText();
 await page.mouse.up();await page.evaluate(()=>window.mdpad.ed.ensureCaretVisible());await page.waitForTimeout(200);
 const focusedTop=await page.locator('.ed .ln').filter({hasText:focusedDestination}).first().evaluate(el=>el.getBoundingClientRect().top-document.querySelector('.scroll').getBoundingClientRect().top);
 assert(Math.abs(focusedTop-80)<3,`focused release should stay on ${focusedDestination}, got y=${focusedTop}`);
 await page.evaluate(()=>document.activeElement?.blur());
 // Keep scrubbing after entering the panel, in both directions.
 before=await scroll();await start();await page.mouse.move(290,390);
 const inside=Number((await page.locator('.toc-scrubber header span').innerText()).split('/')[0]);
 await page.mouse.move(290,510,{steps:8});
 const down=Number((await page.locator('.toc-scrubber header span').innerText()).split('/')[0]);assert(down>inside);
 await page.mouse.move(290,450,{steps:5});
 const up=Number((await page.locator('.toc-scrubber header span').innerText()).split('/')[0]);assert(up<down);
 assert.equal(await scroll(),before);await page.mouse.up();await page.waitForTimeout(200);assert(await scroll()>before);
 before=await scroll();await start();await page.mouse.move(290,430);await page.mouse.move(376,430);await page.mouse.up();assert.equal(await scroll(),before);
 await start();await page.keyboard.press('Escape');await page.mouse.up();assert.equal(await page.locator('.toc-scrubber').count(),0);
 await start();await page.mouse.move(376,760);await page.waitForTimeout(2200);const n=await page.locator('.toc-scrubber header span').innerText();assert(Number(n.split('/')[0])>10);await page.mouse.up();
 // Existing contents remains available by tap, including keyboard activation.
 await page.locator('.toc-edge').focus();await page.keyboard.press('Enter');await page.locator('.contents.narrow').waitFor();await page.locator('.contents-scrim').click({position:{x:350,y:100}});
 if(engine===chromium){
  const cdp=await context.newCDPSession(page);const touch=(type,x,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:x===undefined?[]:[{x,y}]});
  before=await scroll();await touch('touchStart',376,350);await touch('touchMove',376,420);await page.locator('.toc-scrubber').waitFor();await touch('touchEnd');assert.equal(await scroll(),before);
  await touch('touchStart',376,350);await touch('touchMove',376,450);await touch('touchMove',290,450);const chosen=await page.locator('.toc-scrubber .chosen .heading-text').innerText();await touch('touchMove',290,530);await page.waitForFunction(previous=>document.querySelector('.toc-scrubber .chosen .heading-text')?.textContent!==previous,chosen);await touch('touchEnd');await page.waitForTimeout(200);assert(await scroll()>before);
 }
 assert.deepEqual(errors,[]);console.log(`PASS ${engine.name()}: edge cancel, inward commit, return cancel, Escape, continuous browsing, keyboard fallback and touch.`);
}finally{await browser.close();await server.close()}
