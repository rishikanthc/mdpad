import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium, webkit } from 'playwright-core';
const engine = process.argv[2] === 'webkit' ? webkit : chromium;
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const browser = await engine.launch();
try {
  const context = await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  const page = await context.newPage(), errors=[]; page.setDefaultTimeout(10000);
  page.on('pageerror', e=>errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
  await page.waitForSelector('.scroll.ready');
  await page.evaluate(async()=>{
    const titles=['A little room to think','Weekend in the city','Things worth making','Reading notes','The next chapter','Small discoveries','Ideas for spring','A quiet morning','Places to go','One good question','Loose threads','Tomorrow'];
    const ids=titles.map((_,i)=>'fan-'+i);
    const db=await new Promise(resolve=>{const r=indexedDB.open('mdpad',2);r.onsuccess=()=>resolve(r.result)});
    await new Promise(resolve=>{const tx=db.transaction('kv','readwrite'),s=tx.objectStore('kv');
      s.put({ids,active:ids[0],names:Object.fromEntries(ids.map((id,i)=>[id,titles[i]]))},'tabs');
      ids.forEach((id,i)=>s.put({text:`# ${titles[i]}\n\nA place for thoughts still taking shape.\n\nLeave some room for the unexpected. A small idea can become something worth keeping.\n\n• Follow your curiosity\n• Make a little space\n• Begin again tomorrow`,sel:0,updated:Date.now()},id));
      tx.oncomplete=resolve;
    });db.close();
  });
  await page.reload();await page.waitForSelector('.scroll.ready');
  const button=()=>page.getByRole('button',{name:'Browse tabs',exact:true}).filter({visible:true});
  const fan=page.locator('.tab-fan');
  const center=async locator=>{const r=await locator.boundingBox();return{x:r.x+r.width/2,y:r.y+r.height/2}};
  const hold=async()=>{const p=await center(button());await page.mouse.move(p.x,p.y);await page.mouse.down();await fan.waitFor();return p};
  // Ordinary tap still opens the complete, accessible list.
  await button().tap();await page.locator('.tab-browser[open]').waitFor();
  await page.getByRole('button',{name:'Close tab browser'}).click();
  await hold();
  await page.evaluate(()=>{const r=document.createRange();r.selectNodeContents(document.querySelector('.fan-status'));getSelection().addRange(r)});
  await page.waitForFunction(()=>getSelection().toString()==='');
  assert(await page.evaluate(()=>document.documentElement.classList.contains('tab-gesture')));
  assert.equal(await page.evaluate(()=>getSelection().toString()),'','hold clears native text selection');
  assert.equal(await page.locator('.ed').evaluate(el=>getComputedStyle(el).webkitUserSelect),'none');
  assert.equal(await page.locator('.ed').evaluate(el=>el.dispatchEvent(new Event('selectstart',{bubbles:true,cancelable:true}))),false);
  let p=await center(page.locator('.card').nth(2));await page.mouse.move(p.x,p.y);
  await page.waitForFunction(()=>document.querySelector('.tab-fan h2')?.textContent==='Things worth making');
  assert((await page.evaluate(()=>window.mdpad.ed.value)).startsWith('# A little room'), 'preview must not load into editor');
  await page.waitForFunction(()=>!document.querySelector('.fan-page.loading') && document.querySelector('.fan-document')?.textContent.includes('Things worth making'));
  const styles=await page.evaluate(()=>{
    const style=el=>{const c=getComputedStyle(el);return [c.fontFamily,c.fontSize,c.color,c.lineHeight]};
    return [style(document.querySelector('.ed')),style(document.querySelector('.fan-document'))];
  });assert.deepEqual(styles[0],styles[1],'preview uses editor typography and palette');
  await page.screenshot({path:`/tmp/mdpad-tab-fan-${engine.name()}.png`});
  await page.mouse.up();await page.waitForFunction(()=>window.mdpad.ed.value.startsWith('# Things worth making'));
  assert.equal(await page.locator('.tab-browser[open]').count(),0,'release cannot open drawer');
  assert.equal(await page.evaluate(()=>document.documentElement.classList.contains('tab-gesture')),false,'selection guard clears on release');
  assert.equal(await page.locator('.ed').evaluate(el=>el.dispatchEvent(new Event('selectstart',{bubbles:true,cancelable:true}))),true,'ordinary selection remains available');
  let origin=await hold();p=await center(page.locator('.card').nth(3));await page.mouse.move(p.x,p.y);await page.mouse.move(origin.x,origin.y);await page.mouse.up();
  assert((await page.evaluate(()=>window.mdpad.ed.value)).startsWith('# Things worth making'),'return cancels');
  await hold();await page.keyboard.press('Escape');await page.mouse.up();assert.equal(await fan.count(),0);
  // Long lists remain accessible without cramming more cards into the fan.
  await hold();p=await center(page.locator('.card').last());await page.mouse.move(p.x,p.y);
  await page.waitForFunction(()=>document.querySelector('.tab-fan h2')?.textContent==='Tomorrow',{},{timeout:10000});
  await page.mouse.up();await page.waitForFunction(()=>window.mdpad.ed.value.startsWith('# Tomorrow'));
  await hold();p=await center(page.locator('.card').first());await page.mouse.move(p.x,p.y);
  await page.waitForFunction(()=>document.querySelector('.tab-fan h2')?.textContent==='A little room to think',{},{timeout:10000});
  await page.mouse.up();await page.waitForFunction(()=>window.mdpad.ed.value.startsWith('# A little room'));
  // Moving before the hold threshold doesn't invoke either interface.
  origin=await center(button());await page.mouse.move(origin.x,origin.y);await page.mouse.down();await page.mouse.move(origin.x+25,origin.y);await page.waitForTimeout(400);await page.mouse.up();
  assert.equal(await fan.count(),0);assert.equal(await page.locator('.tab-browser[open]').count(),0);
  if(engine===chromium){
    const cdp=await context.newCDPSession(page);
    origin=await center(button());
    const touch=async(type,points)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points});
    await touch('touchStart',[{x:origin.x,y:origin.y}]);await touch('touchEnd',[]);
    await page.locator('.tab-browser[open]').waitFor();await page.getByRole('button',{name:'Close tab browser'}).click();
    await touch('touchStart',[{x:origin.x,y:origin.y}]);await fan.waitFor();
    p=await center(page.locator('.card').nth(1));await touch('touchMove',[{x:p.x,y:p.y}]);await touch('touchEnd',[]);
    await page.waitForFunction(()=>window.mdpad.ed.value.startsWith('# Weekend'));
    await touch('touchStart',[{x:origin.x,y:origin.y}]);await fan.waitFor();await touch('touchCancel',[]);await fan.waitFor({state:'detached'});
  }
  await page.setViewportSize({width:1440,height:900});await hold();p=await center(page.locator('.card').nth(2));await page.mouse.move(p.x,p.y);
  assert((await page.locator('.fan-status').boundingBox()).y >= 0, 'desktop preview fits viewport');
  await page.screenshot({path:`/tmp/mdpad-tab-fan-desktop-${engine.name()}.png`});
  await page.mouse.up();
  await page.setViewportSize({width:320,height:568});await page.locator('.browser-dot').waitFor({state:'visible'});await page.waitForTimeout(200);await hold();
  const bounds=await page.locator('.card').evaluateAll(cards=>cards.map(c=>{const r=c.getBoundingClientRect();return [r.left,r.right]}));
  assert(bounds.every(([l,r])=>l>=0&&r<=320),'cards fit small phones');
  await page.mouse.up();
  // A hundred notes use the same five-card geometry. Measure acceleration,
  // immediate braking, reversal dwell, and bounded ends on the real UI.
  await page.evaluate(async()=>{
    const ids=Array.from({length:100},(_,i)=>'scale-'+i);
    const db=await new Promise(resolve=>{const r=indexedDB.open('mdpad',2);r.onsuccess=()=>resolve(r.result)});
    await new Promise(resolve=>{const tx=db.transaction('kv','readwrite'),s=tx.objectStore('kv');
      s.put({ids,active:ids[0],names:Object.fromEntries(ids.map((id,i)=>[id,`Scale note ${i+1}`]))},'tabs');
      ids.forEach((id,i)=>s.put({text:`# Scale note ${i+1}\n\nBody ${i+1}`,sel:0,updated:Date.now()},id));tx.oncomplete=resolve;
    });db.close();
  });
  await page.setViewportSize({width:390,height:844});await page.reload();await page.waitForSelector('.scroll.ready');
  await hold();p=await center(page.locator('.card').last());await page.mouse.move(p.x,p.y);
  const index=()=>page.locator('.tab-fan h2').innerText().then(t=>Number(t.split(' ').at(-1)));
  await page.evaluate(()=>window.fanSlots=[...document.querySelectorAll('.card')]);
  const initialIndex=await index();await page.waitForTimeout(1000);const slow=await index();
  await page.waitForTimeout(2200);const fastStart=await index();await page.waitForTimeout(1000);const fastEnd=await index();
  assert(fastEnd-fastStart > slow-initialIndex+3,'sustained edge hold accelerates');
  assert.equal(await page.locator('.card').count(),5,'DOM and card density stay bounded');
  assert(await page.evaluate(()=>[...document.querySelectorAll('.card')].every((card,i)=>card===window.fanSlots[i])),'slots stay under the finger instead of recycling and sliding across it');
  assert(await page.locator('.fan-page').evaluate(el=>Number(getComputedStyle(el).opacity)>0),'fast browsing never blanks the preview');
  p=await center(page.locator('.card').nth(2));await page.mouse.move(p.x,p.y);
  const stopped=await index();await page.waitForTimeout(700);assert.equal(await index(),stopped,'moving inward brakes immediately');
  await page.waitForFunction(()=>!document.querySelector('.fan-loading'));
  assert((await page.locator('.fan-document').innerText()).includes(`Body ${stopped}`),'settled preview matches selection');
  p=await center(page.locator('.card').first());await page.mouse.move(p.x,p.y);
  const reversed=await index();await page.waitForTimeout(300);assert.equal(await index(),reversed,'reversal starts with deliberate dwell');
  await page.waitForTimeout(1000);assert((await index())<reversed,'reversal advances backward');
  p=await center(page.locator('.card').last());await page.mouse.move(p.x,p.y);
  await page.waitForFunction(()=>document.querySelector('.tab-fan h2').textContent==='Scale note 100',null,{timeout:15000});
  await page.waitForTimeout(600);assert.equal(await index(),100,'does not wrap at end');
  await page.screenshot({path:`/tmp/mdpad-tab-fan-100-${engine.name()}.png`});
  await page.mouse.up();await page.waitForFunction(()=>window.mdpad.ed.value.startsWith('# Scale note 100'));
  await hold();p=await center(page.locator('.card').first());await page.mouse.move(p.x,p.y);
  await page.waitForFunction(()=>document.querySelector('.tab-fan h2').textContent==='Scale note 1',null,{timeout:15000});
  await page.mouse.up();await page.waitForFunction(()=>window.mdpad.ed.value.startsWith('# Scale note 1\n'));
  // Three tabs stay close to the trigger; no full-screen thumb stretch.
  await page.evaluate(async()=>{
    const db=await new Promise(resolve=>{const r=indexedDB.open('mdpad',2);r.onsuccess=()=>resolve(r.result)});
    await new Promise(resolve=>{const tx=db.transaction('kv','readwrite');tx.objectStore('kv').put({ids:['scale-0','scale-1','scale-2'],active:'scale-0',names:{'scale-0':'One','scale-1':'Two','scale-2':'Three'}},'tabs');tx.oncomplete=resolve});db.close();
  });await page.reload();await page.waitForSelector('.scroll.ready');await hold();
  const near=await page.locator('.card').evaluateAll(cards=>cards.map(c=>{const r=c.getBoundingClientRect();return r.x+r.width/2}));
  assert.equal(near.length,3);assert(near[2]-near[0]<=145 && near[2]<=230,'three cards fit a short arc');
  await page.screenshot({path:`/tmp/mdpad-tab-fan-three-${engine.name()}.png`});
  await page.mouse.up();
  assert.deepEqual(errors,[]);
  console.log(`PASS ${engine.name()}: drawer tap, hold preview, release, cancel, long lists, touch where supported, desktop, small phone, and 100-tab acceleration/braking.`);
}finally{await browser.close();await server.close()}
