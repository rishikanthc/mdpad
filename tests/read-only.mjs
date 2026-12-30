import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium, webkit } from 'playwright-core';
const isWebkit=process.argv.includes('webkit');
const server=await preview({preview:{host:'127.0.0.1',port:0}});
const browser=await (isWebkit?webkit:chromium).launch();
try {
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const page=await context.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
  await page.waitForSelector('.scroll.ready');
  const text='# Read me\n\n- [ ] Keep this task\n\n```mermaid\nflowchart LR\n A[Start] --> B[Finish]\n```\n\n'+('A paragraph to read and scroll.\n\n'.repeat(30));
  await page.evaluate(text=>{const e=window.mdpad.ed;e.apply(0,e.value.length,text,[0,0]);document.activeElement?.blur();},text);
  await page.getByRole('button',{name:'More',exact:true}).click();
  await page.getByRole('menuitemcheckbox',{name:'Lock read-only mode'}).click();
  const ed=page.locator('.ed');
  assert.equal(await ed.getAttribute('contenteditable'),'false');
  assert.equal(await ed.getAttribute('aria-readonly'),'true');
  assert(await page.getByRole('button',{name:'Dictation',exact:true}).isDisabled());
  await page.locator('.dgv svg').waitFor();
  await page.locator('.tk').click();
  await page.keyboard.type('must not insert');
  await page.evaluate(()=>{
    const e=window.mdpad.ed,r=e.root;
    e.apply(0,0,'bad');e.undo();e.redo();e.insertImages([{url:'https://example.invalid/image.png'}]);
    r.dispatchEvent(new InputEvent('beforeinput',{inputType:'insertText',data:'bad',bubbles:true,cancelable:true}));
    const data=new DataTransfer();data.setData('text/plain','bad');
    for(const type of ['paste','cut'])r.dispatchEvent(new ClipboardEvent(type,{clipboardData:data,bubbles:true,cancelable:true}));
    r.dispatchEvent(new DragEvent('drop',{dataTransfer:data,bubbles:true,cancelable:true}));
  });
  assert.equal(await page.evaluate(()=>window.mdpad.ed.value),text,'locked content cannot be edited');
  assert.equal(await ed.locator('.on').count(),0,'clicks do not reveal Markdown source');
  for(let i=0;i<10;i++)await page.getByRole('button',{name:'Zoom in',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Reset zoom'}).textContent(),'200%');
  assert(await page.getByRole('button',{name:'Zoom in',exact:true}).isDisabled());
  assert(await page.locator('.scroll').evaluate(s=>s.scrollWidth>s.clientWidth*1.8),'zoomed document pans horizontally');
  await page.locator('.scroll').evaluate(s=>{s.scrollLeft=0;s.scrollTop=0;});
  await page.locator('.ln.h1').dblclick();
  assert.equal(await page.getByRole('button',{name:'Reset zoom'}).textContent(),'100%');
  for(let i=0;i<5;i++)await page.getByRole('button',{name:'Zoom out',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Reset zoom'}).textContent(),'50%');
  assert(await page.getByRole('button',{name:'Zoom out',exact:true}).isDisabled());
  await page.getByRole('button',{name:'Reset zoom'}).click();
  // Keep the exact point in the middle of a long note fixed through zoom/reset.
  await page.locator('.scroll').evaluate(s=>s.scrollTop=1100);
  const anchor=await page.evaluate(()=>{
    const s=document.querySelector('.scroll'), y=s.getBoundingClientRect().top+s.clientHeight/2;
    const lines=[...document.querySelectorAll('.ed .ln')];
    const index=lines.findIndex(el=>{const r=el.getBoundingClientRect();return r.top<=y&&r.bottom>y});
    const r=lines[index].getBoundingClientRect();return {index,fraction:(y-r.top)/r.height};
  });
  const assertAnchor=async()=>{
    const drift=await page.evaluate(({index,fraction})=>{
      const s=document.querySelector('.scroll'),r=document.querySelectorAll('.ed .ln')[index].getBoundingClientRect();
      return r.top+r.height*fraction-s.getBoundingClientRect().top-s.clientHeight/2;
    },anchor);
    assert(Math.abs(drift)<3,`zoom keeps middle content in place, drift=${drift}`);
  };
  for(let i=0;i<5;i++){await page.getByRole('button',{name:'Zoom in',exact:true}).click();await assertAnchor();}
  await page.getByRole('button',{name:'Reset zoom'}).click();await assertAnchor();
  await page.locator('.scroll').evaluate(s=>s.scrollTop=0);
  if(!isWebkit) {
    const cdp=await context.newCDPSession(page);
    await page.locator('.scroll').evaluate(s=>s.scrollTop=1100);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:130,y:250},{x:230,y:250}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:65,y:250},{x:295,y:250}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    assert.equal(await page.getByRole('button',{name:'Reset zoom'}).textContent(),'172%','pinch scales gradually');
    await assertAnchor();
    await page.locator('.scroll').evaluate(s=>s.scrollLeft=0);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:300,y:400}]});
    for(let x=270;x>=90;x-=30)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:400}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await page.waitForFunction(()=>document.querySelector('.scroll').scrollLeft>30);
    assert.equal(await page.locator('.tabs .dot').count(),1,'panning does not create or switch tabs');
    for(let i=0;i<2;i++) {
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:180,y:250}]});
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    }
    assert.equal(await page.getByRole('button',{name:'Reset zoom'}).textContent(),'100%','double tap resets');
    assert.equal(await page.evaluate(()=>visualViewport.scale),1,'zoom belongs to note, not browser chrome');
    assert.equal(await page.evaluate(()=>document.activeElement===window.mdpad.ed.root),false,'pinch does not summon keyboard');
  }
  await page.reload();await page.waitForSelector('.scroll.ready');
  assert.equal(await ed.getAttribute('contenteditable'),'false','lock persists on reload');
  assert.equal(await page.getByRole('button',{name:'Reset zoom'}).textContent(),'100%','zoom starts at default');
  await page.getByRole('button',{name:'New tab',exact:true}).filter({visible:true}).click();
  await page.waitForFunction(()=>window.mdpad.ed.value==='');
  assert.equal(await ed.getAttribute('contenteditable'),'false','new tabs remain locked');
  await page.getByRole('button',{name:'Browse tabs',exact:true}).filter({visible:true}).click();
  assert(await page.locator('.close-note').first().isDisabled(),'locked notes cannot be deleted');
  await page.getByRole('dialog',{name:/Notes/}).locator('.note').filter({hasText:'Read me'}).click();
  await page.waitForFunction(expected=>window.mdpad.ed.value===expected,text);
  assert.equal(await ed.getAttribute('contenteditable'),'false','switching tabs preserves lock');
  await page.locator('.scroll').evaluate(s=>s.scrollTop=0);
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('.scroll')).opacity==='1');
  await page.screenshot({path:`/tmp/mdpad-read-only-mobile-${isWebkit?'webkit':'chromium'}.png`});
  await page.getByRole('button',{name:'More',exact:true}).click();
  await page.getByRole('menuitemcheckbox',{name:'Unlock editing'}).click();
  assert.equal(await ed.getAttribute('contenteditable'),'true');
  assert.equal(await page.getByRole('group',{name:'Read-only zoom'}).count(),0);
  await ed.click();await page.keyboard.type('Editing works');
  assert((await page.evaluate(()=>window.mdpad.ed.value)).includes('Editing works'));
  const desktop=await browser.newPage({viewport:{width:1440,height:900}});
  await desktop.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
  await desktop.waitForSelector('.scroll.ready');
  await desktop.getByRole('button',{name:'More',exact:true}).click();
  await desktop.getByRole('menuitemcheckbox',{name:'Lock read-only mode'}).click();
  await desktop.mouse.move(700,250);
  await desktop.keyboard.down('Control');await desktop.mouse.wheel(0,-200);await desktop.keyboard.up('Control');
  await desktop.waitForFunction(()=>Number(document.querySelector('.ed').dataset.readingScale)>1);
  assert.equal(await desktop.getByRole('button',{name:'Reset zoom'}).textContent(),'116%','Ctrl-wheel is gradual rather than jumping to the limit');
  await desktop.locator('.scroll').evaluate(s=>{s.scrollTop=0;s.scrollLeft=0;});
  await desktop.locator('.ln.h1').dblclick();
  assert.equal(await desktop.getByRole('button',{name:'Reset zoom'}).textContent(),'100%');
  await desktop.waitForFunction(()=>getComputedStyle(document.querySelector('.scroll')).opacity==='1');
  await desktop.screenshot({path:`/tmp/mdpad-read-only-desktop-${isWebkit?'webkit':'chromium'}.png`});
  await desktop.close();
  assert.deepEqual(errors,[]);
  console.log('PASS read-only mutation guards, lock persistence, zoom bounds, reset, and unlock'+(!isWebkit?', native pinch/double-tap':''));
} finally {await browser.close();await server.close();}
