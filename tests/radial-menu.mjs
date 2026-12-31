import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium, webkit } from 'playwright-core';
import { radialLayout, radialAngle, childAngle, radialHit, emptyHit, INNER_RADIUS, OUTER_RADIUS } from '../web/lib/navigation/radial.ts';
const point = (angle, radius, x=600, y=450) => ({ x: x+Math.cos(angle*Math.PI/180)*radius, y:y+Math.sin(angle*Math.PI/180)*radius });
const mock=[{label:'Read'},{label:'Export',actions:[{id:'pdf'},{id:'epub'},{id:'docx'},{id:'latex'}]},{label:'Type',actions:[{},{}]},{label:'Spacing',actions:[{},{},{}]},{label:'Writing',actions:[{},{},{},{}]},{label:'Tabs'},{label:'Theme'}];
for(const [w,h] of [[480,400],[1200,900]]) for(const [x,y] of [[0,0],[w,0],[0,h],[w,h],[w/2,h/2]]) {
  const center=radialLayout(x,y,w,h);
  for(let i=0;i<7;i++) {
    const p=point(radialAngle(i,7),INNER_RADIUS,center.x,center.y);
    assert(p.x-28>=0&&p.x+28<=w&&p.y-24>=0&&p.y+24<=h);
    const boxes=(mock[i].actions??[]).map((_,j)=>point(childAngle(radialAngle(i,7),j,mock[i].actions.length),OUTER_RADIUS,center.x,center.y));
    for(const b of boxes) assert(b.x-29>=0&&b.x+29<=w&&b.y-22>=0&&b.y+22<=h);
    for(let a=0;a<boxes.length;a++) for(let b=a+1;b<boxes.length;b++) assert(Math.abs(boxes[a].x-boxes[b].x)>=58||Math.abs(boxes[a].y-boxes[b].y)>=44,'outer cards do not overlap');
  }
}
let p=point(-30,80,0,0), h=radialHit(p.x,p.y,mock,emptyHit());
assert.equal(h.parent,1,'parent expands immediately');
p=point(childAngle(-30,0,4),160,0,0);h=radialHit(p.x,p.y,mock,h);assert.equal(h.child,0);
p=point(-30,80,0,0);h=radialHit(p.x,p.y,mock,h);assert.equal(h.child,-1,'inward movement returns to inner ring');
assert.deepEqual(radialHit(0,0,mock,h),emptyHit());
const server=await preview({preview:{host:'127.0.0.1',port:0}});
const browser=await(process.argv.includes('webkit')?webkit:chromium).launch();
try {
  const page=await browser.newPage({viewport:{width:1200,height:900}});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
  await page.waitForSelector('.scroll.ready');
  await page.evaluate(()=>{window.mdpad.ed.load('hello world');window.mdpad.ed.focus();window.mdpad.ed.select(0,5);});
  const move=async (angle,radius)=>{const p=point(angle,radius);await page.mouse.move(p.x,p.y);};
  const hold=async(x=600,y=450)=>{await page.mouse.move(x,y);await page.mouse.down({button:'middle'});};
  const release=()=>page.mouse.up({button:'middle'});
  const roots=page.locator('[data-ring="inner"]');
  const kids=page.locator('[data-ring="outer"]');
  const positions=()=>roots.evaluateAll(nodes=>nodes.map(n=>({x:n.getBoundingClientRect().x,y:n.getBoundingClientRect().y})));
  await hold();
  assert.equal(await page.evaluate(() => document.querySelector('.radial-layer')?.getAnimations().length), 0,
    'menu is present on press without waiting for movement or a fade');
  await release();
  await page.keyboard.press('Alt+/');await roots.first().waitFor();
  await page.waitForTimeout(150);const before=await positions();
  const ids=new Set();
  for(let i=0;i<7;i++) {
    const item=roots.nth(i);
    if(await item.getAttribute('aria-haspopup')==='menu') {
      await item.click();
      for(const id of await kids.evaluateAll(nodes=>nodes.map(n=>n.dataset.action))) ids.add(id);
      assert.deepEqual(await positions(),before,'inner positions persist when the outer ring opens');
      await page.keyboard.press('Backspace');
    } else ids.add(await item.getAttribute('data-action'));
  }
  assert.deepEqual([...ids].sort(),['read','tabs','theme','pdf','epub','docx','latex','serif','sans','compact','balanced','loose','focus','typewriter','markup','spellcheck'].sort());
  await page.keyboard.press('Escape');
  await hold();await move(90,80); // Spacing opens without waiting.
  await page.getByRole('menu',{name:'Spacing',exact:true}).waitFor();
  await move(childAngle(90,2,3),160);await release();
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.density),'loose');
  assert.equal(await page.evaluate(()=>window.mdpad.ed.value),'hello world');
  assert.deepEqual(await page.evaluate(()=>window.mdpad.ed.selection),[0,5]);
  await hold();await move(-30,80);await move(childAngle(-30,0,4),160);
  assert.equal(await page.locator('[data-action="pdf"]').getAttribute('class').then(s=>s.includes('active')),true);
  await move(-30,80);
  assert.equal(await page.locator('[data-action="pdf"]').getAttribute('class').then(s=>s.includes('active')),false);
  await move(135,80);await page.getByRole('menu',{name:'Writing',exact:true}).waitFor();
  await move(childAngle(135,3,4),160);await release();
  assert.equal(await page.locator('#note-editor').getAttribute('spellcheck'),'true');
  await hold();await move(225,65);await release();
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),'dark','theme is one short stroke');
  await hold();await move(-90,65);await release();
  await hold();await move(135,80);
  assert.equal(await page.locator('[data-action="markup"]').getAttribute('aria-disabled'),'true');
  await move(childAngle(135,2,4),160);await release();
  assert.equal(await page.evaluate(()=>window.mdpad.ed.value),'hello world');
  for(const [x,y] of [[4,160],[1196,160],[4,820],[1196,820]]) {
    await hold(x,y);await roots.first().waitFor();await page.waitForTimeout(120);
    const center=radialLayout(x,y,1200,900);
    await page.mouse.move(center.x+70,center.y-40);await kids.first().waitFor();
    for(const b of await page.locator('.radial-item').evaluateAll(ns=>ns.map(n=>{const r=n.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom};}))) assert(b.x>=0&&b.y>=0&&b.right<=1200&&b.bottom<=900);
    await page.keyboard.press('Escape');await release();await page.locator('.radial-menu').waitFor({state:'detached'});
    await hold(x,y);await page.mouse.move(x+1,y+1);await release();
    await page.locator('.radial-menu').waitFor({state:'detached'});
  }
  await hold();await move(-30,80);await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await release();
  await page.locator('.radial-menu').waitFor({state:'detached'});
  await page.keyboard.press('Alt+/');await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowRight');await page.keyboard.press('Enter');await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.density),'compact','keyboard still works');
  await page.locator('.tabs .new').click();
  await page.locator('.tab-strip .dot:nth-child(2)[aria-current="page"]').waitFor();
  const carousel = page.getByRole('listbox',{name:'Switch tab'});
  const openTabs = async () => {
    await hold(); await move(180,80); await release();
    await carousel.locator('[aria-selected="true"]').waitFor({timeout:2000});
    assert.equal(await page.locator('.tab-browser').count(),0);
  };
  await openTabs();
  await page.mouse.wheel(0,-100);
  await page.waitForFunction(()=>window.mdpad.ed.value==='hello world',null,{timeout:2000});
  await page.keyboard.press('Escape');
  await carousel.waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>window.mdpad.ed.value),'');
  await openTabs();
  await page.mouse.move(520,418);
  await page.mouse.click(520,418);
  await carousel.waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>window.mdpad.ed.value),'hello world');
  await page.keyboard.down('Alt'); await hold(); await page.mouse.move(600,482); await release(); await page.keyboard.up('Alt');
  await page.waitForFunction(()=>window.mdpad.ed.value==='',null,{timeout:2000});
  console.log('PASS radial Tabs carousel, preview, cancel, commit and Alt-middle hold');
  console.log('PASS fixed concentric positions, exact 16 actions, immediate arcs, release selection, inward return, short-stroke toggles, disabled items, edges, selection and keyboard');
} finally {await browser.close();await server.close();}
