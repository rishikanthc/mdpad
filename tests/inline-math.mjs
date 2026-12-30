import assert from 'node:assert/strict';
import {preview} from 'vite';
import {chromium,webkit} from 'playwright-core';
const engine=process.argv.includes('webkit')?webkit:chromium;
const server=await preview({preview:{host:'127.0.0.1',port:0}}), browser=await engine.launch();
try {
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
 await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);await page.waitForSelector('.scroll.ready');
 for (const expression of ['$x^2$',String.raw`\(x^2\)`]) {
  const source=`Before ${expression} after.\n\nOther paragraph`;
  await page.evaluate(source=>{const e=window.mdpad.ed;e.apply(0,e.value.length,source,[source.length,source.length]);document.activeElement?.blur()},source);
  const widget=page.locator('.ed .mw');await widget.locator('.katex').waitFor();
  assert.equal(await widget.locator('.katex-display').count(),0,'inline math must not use display layout');
  const layout=await widget.evaluate(el=>{
   const line=el.closest('.ln');const before=document.createRange();before.selectNodeContents(line.firstChild);const after=document.createRange();after.selectNodeContents(line.lastChild);
   return {before:before.getBoundingClientRect().top,after:after.getBoundingClientRect().top,height:line.getBoundingClientRect().height};
  });
  assert(Math.abs(layout.before-layout.after)<3,'surrounding text remains on the same line');
  await widget.tap();
  const math=page.locator('.ed .el.math');await page.waitForFunction(()=>document.querySelector('.ed .el.math')?.classList.contains('on'));
  assert.equal(await math.innerText(),expression,'tap exposes complete editable source');
  await page.keyboard.type('y');
  assert.equal(await page.evaluate(()=>window.mdpad.ed.value),source.replace('x^2','yx^2'),'typing edits the equation at its source');
  await page.evaluate(()=>window.mdpad.ed.undo());assert.equal(await page.evaluate(()=>window.mdpad.ed.value),source);
  await page.evaluate(()=>{window.mdpad.ed.select(window.mdpad.ed.value.length);document.activeElement?.blur()});
  await widget.locator('.katex').waitFor();
 }
 const display='$$x^2$$\n\nOther paragraph';
 await page.evaluate(source=>{const e=window.mdpad.ed;e.apply(0,e.value.length,source,[source.length,source.length]);document.activeElement?.blur()},display);
 await page.locator('.ed .katex-display').waitFor();
 console.log(`PASS ${engine.name()}: dollar and LaTeX inline equations stay inline, tap to edit, undo, re-render; display math retained`);
} finally {await browser.close();await server.close();}
