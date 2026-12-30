import assert from 'node:assert/strict';
import {preview} from 'vite';
import {chromium,webkit} from 'playwright-core';
const engine=process.argv.includes('webkit')?webkit:chromium;
const server=await preview({preview:{host:'127.0.0.1',port:0}}), browser=await engine.launch();
try {
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
 await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);await page.waitForSelector('.scroll.ready');
 const source='==important **words**== and `==literal==`\n\nSecond paragraph';
 await page.evaluate(source=>{const e=window.mdpad.ed;e.apply(0,e.value.length,source,[source.length,source.length]);document.activeElement?.blur()},source);
 const mark=page.locator('.ed .el.mark');assert.equal(await mark.count(),1);
 assert.equal(await mark.innerText(),'important words');
 assert.notEqual(await mark.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
 await page.evaluate(()=>{window.mdpad.ed.focus(false);window.mdpad.ed.select(4)});
 assert((await mark.innerText()).includes('=='),'caret reveals highlight markers');
 await page.keyboard.type('X');assert((await page.evaluate(()=>window.mdpad.ed.value)).includes('imXportant'));
 await page.evaluate(()=>window.mdpad.ed.undo());assert.equal(await page.evaluate(()=>window.mdpad.ed.value),source);
 await page.evaluate(()=>{window.mdpad.ed.select(window.mdpad.ed.value.length);document.activeElement?.blur()});
 // WebKit may defer layout after undo; wait for the highlighted span to be painted.
 await mark.scrollIntoViewIfNeeded();
 assert.equal(await mark.innerText(),'important words');
 await page.getByRole('button',{name:'More',exact:true}).click();await page.getByRole('menuitemcheckbox',{name:'Lock read-only mode'}).click();
 await mark.click();assert.equal(await mark.innerText(),'important words');
 await page.screenshot({path:`/tmp/mdpad-highlight-${engine.name()}.png`});
 console.log(`PASS ${engine.name()}: live highlight rendering, caret/source mapping, editing, undo, code isolation and read-only`);
} finally {await browser.close();await server.close();}
