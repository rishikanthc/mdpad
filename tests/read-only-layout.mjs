import assert from 'node:assert/strict';
import {preview} from 'vite';
import {chromium,webkit} from 'playwright-core';
const engine=process.argv.includes('webkit')?webkit:chromium;
const server=await preview({...(process.env.MDPAD_BUILD_ROOT?{configFile:false,root:process.env.MDPAD_BUILD_ROOT}:{}),preview:{host:'127.0.0.1',port:0}});
const browser=await engine.launch();
try {
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
 await page.waitForSelector('.scroll.ready');
 await page.evaluate(()=>{
  const text='# One document\n\nA paragraph with **bold words**, *italic words*, [a link](https://example.com), and `inline code`. The words must keep their positions when the whole document scales.\n\n> A quote with **more bold text**.\n\n- First item\n- Second item\n\n| Name | Value |\n| --- | --- |\n| Alpha | 42 |\n\n```js\nconst value = 42;\n```\n\n$$\nx^2 + y^2 = z^2\n$$\n\n```mermaid\nflowchart LR\n A[First] --> B[Second]\n```\n\n'+('Another paragraph with **mixed** *formatting* and `code`.\n\n'.repeat(20));
  const ed=window.mdpad.ed;ed.apply(0,ed.value.length,text,[0,0]);document.activeElement?.blur();
 });
 await page.getByRole('button',{name:'More',exact:true}).click();
 await page.getByRole('menuitemcheckbox',{name:'Lock read-only mode'}).click();
 await page.locator('.dgv svg').waitFor();
 await page.evaluate(()=>document.fonts.ready);
 const snapshot=()=>page.evaluate(()=>{
  const root=document.querySelector('.ed'), origin=root.getBoundingClientRect();
  return [...root.querySelectorAll('.ln, .el, strong, em, code, a, th, td, .katex, .katex span, .dgv svg')].map(el=>{
   const r=el.getBoundingClientRect();return {x:r.x-origin.x,y:r.y-origin.y,w:r.width,h:r.height,tag:el.tagName};
  }).filter(r=>r.w>0 && r.h>0);
 });
 const baseline=await snapshot();assert(baseline.length>30);
 const verify=async(scale)=>{
  const actual=await snapshot();assert.equal(actual.length,baseline.length);
  for(let i=0;i<actual.length;i++)for(const key of ['x','y','w','h']) {
   assert(Math.abs(actual[i][key]-baseline[i][key]*scale)<2,`${engine.name()} ${scale}x ${i} ${actual[i].tag}.${key}: ${actual[i][key]} vs ${baseline[i][key]*scale}`);
  }
 };
 for(let i=0;i<10;i++){await page.getByRole('button',{name:'Zoom in',exact:true}).click();await verify(1+(i+1)/10);}
 await verify(2);
 await page.screenshot({path:`/tmp/mdpad-uniform-zoom-${engine.name()}.png`});
 await page.getByRole('button',{name:'Reset zoom'}).click();await verify(1);
 for(let i=0;i<5;i++)await page.getByRole('button',{name:'Zoom out',exact:true}).click();await verify(.5);
 const bounds=await page.locator('.scroll').evaluate(s=>({height:s.scrollHeight,document:document.querySelector('.ed').getBoundingClientRect().height,viewport:s.clientHeight}));
 assert(Math.abs(bounds.height-Math.max(bounds.viewport,bounds.document))<3,'zoom out has no unscaled blank scroll area');
 await page.getByRole('button',{name:'Reset zoom'}).click();await verify(1);
 console.log(`PASS ${engine.name()}: mixed text, tables, math and diagrams scale as a single surface at 50–200%, without reflow`);
} finally {await browser.close();await server.close();}
