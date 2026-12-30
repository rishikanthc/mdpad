import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium, webkit } from 'playwright-core';
const engine = process.argv[2] === 'webkit' ? webkit : chromium;
const server = await preview({preview:{host:'127.0.0.1',port:0}});
const browser = await engine.launch();
try {
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  const page=await context.newPage();page.setDefaultTimeout(10000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',async d=>{errors.push('Unexpected confirmation');await d.dismiss()});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);await page.waitForSelector('.scroll.ready');
  await page.evaluate(async()=>{
    const db=await new Promise(resolve=>{const r=indexedDB.open('mdpad',2);r.onsuccess=()=>resolve(r.result)});
    await new Promise(resolve=>{const tx=db.transaction('kv','readwrite'),s=tx.objectStore('kv');
      s.put({ids:['a','b','c'],active:'a',names:{a:'One',b:'Two',c:'Three'}},'tabs');
      ['a','b','c'].forEach((id,i)=>s.put({text:`# ${['One','Two','Three'][i]}\n\n**Original text ${id}**`,sel:0,scroll:0,updated:1},id));tx.oncomplete=resolve;
    });db.close();
  });await page.reload();await page.waitForSelector('.scroll.ready');
  const center=async l=>{const r=await l.boundingBox();return{x:r.x+r.width/2,y:r.y+r.height/2}};
  const tabCount=()=>page.locator('.tabs .dot').count();
  const hold=async k=>{
    const a=await center(page.locator('.browser-dot'));await page.mouse.move(a.x,a.y);await page.mouse.down();await page.locator('.tab-fan').waitFor();
    const p=await center(page.locator('.card').nth(k));await page.mouse.move(p.x,p.y);await page.waitForTimeout(350);return p;
  };
  const flick=async k=>{const p=await hold(k);await page.mouse.move(p.x,p.y-75,{steps:5});await page.mouse.up()};
  // Slow drags cancel rather than delete, even after travelling beyond the fan.
  let p=await hold(1);for(let d=15;d<=75;d+=15){await page.mouse.move(p.x,p.y-d);await page.waitForTimeout(100)}await page.mouse.up();assert.equal(await tabCount(),3);
  // A real upward flick closes without confirmation; active note is untouched.
  await flick(1);await page.waitForFunction(()=>document.querySelectorAll('.tabs .dot').length===2);
  assert((await page.evaluate(()=>window.mdpad.ed.value)).startsWith('# One'));
  await page.getByRole('button',{name:'Undo',exact:true}).click();await page.waitForFunction(()=>window.mdpad.ed.value.startsWith('# Two'));
  assert.equal(await tabCount(),3);assert.equal(await page.evaluate(()=>window.mdpad.ed.value),'# Two\n\n**Original text b**');
  // Pulling back from an armed flick cancels closing.
  p=await hold(1);await page.mouse.move(p.x,p.y-75,{steps:5});await page.mouse.move(p.x,p.y);await page.mouse.up();assert.equal(await tabCount(),3);
  // Close the active note, then undo restores both content and original order.
  await flick(1);await page.waitForFunction(()=>document.querySelectorAll('.tabs .dot').length===2);
  assert((await page.evaluate(()=>window.mdpad.ed.value)).startsWith('# Three'));
  await page.getByRole('button',{name:'Undo',exact:true}).click();await page.waitForFunction(()=>window.mdpad.ed.value.startsWith('# Two'));
  assert.deepEqual(await page.locator('.tabs .dot').evaluateAll(els=>els.map(el=>el.getAttribute('title').split(' (')[0])),['One','Two','Three']);
  if (engine === chromium) {
    const cdp=await context.newCDPSession(page);
    const touch=(type,points)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points});
    const origin=await center(page.locator('.browser-dot'));
    await touch('touchStart',[origin]);await page.locator('.tab-fan').waitFor();
    p=await center(page.locator('.card').first());await touch('touchMove',[p]);await page.waitForTimeout(350);
    // Supply physical event timestamps so CI scheduling doesn't turn a
    // deliberate 80ms flick into an artificially slow drag.
    const stamp=Date.now()/1000;
    for(let step=1;step<=5;step++) await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:p.x,y:p.y-step*15}],timestamp:stamp+step*.016});
    assert((await page.locator('.hint').innerText()).includes('Release to close'));
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[],timestamp:stamp+.1});
    await page.waitForFunction(()=>document.querySelectorAll('.tabs .dot').length===2);
    await page.getByRole('button',{name:'Undo',exact:true}).tap();await page.waitForFunction(()=>document.querySelectorAll('.tabs .dot').length===3);
  }
  // Transaction failure must leave membership and content intact.
  await page.evaluate(()=>{window.originalDelete=IDBObjectStore.prototype.delete;IDBObjectStore.prototype.delete=function(key){const r=window.originalDelete.call(this,key);this.transaction.abort();return r}});
  await flick(0);await page.getByRole('status').filter({hasText:'Could not close this tab'}).waitFor();assert.equal(await tabCount(),3);
  await page.evaluate(()=>{IDBObjectStore.prototype.delete=window.originalDelete});
  await page.reload();await page.waitForSelector('.scroll.ready');assert.equal(await tabCount(),3);
  // Read-only blocks closing. The last remaining tab cannot be flicked away.
  await page.getByRole('button',{name:'More',exact:true}).click();await page.getByRole('menuitemcheckbox',{name:'Lock read-only mode'}).click();
  await flick(0);assert.equal(await tabCount(),3);
  await page.getByRole('button',{name:'More',exact:true}).click();await page.getByRole('menuitemcheckbox',{name:'Unlock editing'}).click();
  await flick(0);await page.waitForFunction(()=>document.querySelectorAll('.tabs .dot').length===2);
  await flick(0);await page.waitForFunction(()=>document.querySelectorAll('.tabs .dot').length===1);
  await flick(0);assert.equal(await tabCount(),1);
  await page.getByRole('button',{name:'Undo',exact:true}).waitFor();
  await page.waitForTimeout(4200);
  assert.equal(await page.getByRole('button',{name:'Undo',exact:true}).count(),0);
  assert.deepEqual(errors,[]);
  console.log(`PASS ${engine.name()}: flick closes active/inactive notes, Undo restores content/order, slow drag and pullback safe, failed saves preserved, read-only/last-tab protected.`);
}finally{await browser.close();await server.close()}
