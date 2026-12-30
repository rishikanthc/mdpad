import assert from 'node:assert/strict';
import {preview} from 'vite';
import {chromium,webkit} from 'playwright-core';
const engine=process.argv.includes('webkit')?webkit:chromium;
const server=await preview({preview:{host:'127.0.0.1',port:0}}),browser=await engine.launch();
try {
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);await page.waitForSelector('.scroll.ready');
 const source='# Parity control\n\n- Bad draft\n  - Take Blue from the factory\n    - Red merges with the center\n    - You get the last pile\n  - Count the remaining picks first\n- Better draft\n  - Take Red instead\n    - Blue and Yellow add two colors\n    - The last pile goes to your left\n\n1. Keep a small row open\n   1. Use it for a one-tile lifeline\n      - Leave room for the final draft\n\nEnd.';
 await page.evaluate(s=>{const e=window.mdpad.ed;e.apply(0,e.value.length,s,[s.length,s.length]);document.activeElement?.blur()},source);
 await page.evaluate(()=>document.fonts.ready);
 const hierarchy=await page.locator('.ed .ln.li').evaluateAll(lines=>lines.filter(el=>el.querySelector('.bu,.ol')).map(el=>({depth:+el.dataset.listDepth,padding:parseFloat(getComputedStyle(el).paddingLeft),shape:el.dataset.listStyle,guide:getComputedStyle(el).backgroundImage})));
 assert.deepEqual(hierarchy.map(x=>x.depth),[1,2,3,3,2,1,2,3,3,1,2,3]);
 assert(hierarchy[1].padding>hierarchy[0].padding+10);assert(hierarchy[2].padding>hierarchy[1].padding+10);
 assert.deepEqual(hierarchy.slice(0,3).map(x=>x.shape),['0','1','2']);assert.notEqual(hierarchy[1].guide,'none');
 assert.equal(await page.evaluate(()=>window.mdpad.ed.value),source,'styling does not alter Markdown');
 await page.screenshot({path:`/tmp/mdpad-list-hierarchy-${engine.name()}.png`});
 const child=page.locator('.ed .ln').filter({hasText:'Take Blue from the factory'});await child.tap();await page.keyboard.type('X');assert((await page.evaluate(()=>window.mdpad.ed.value)).includes('X'));await page.evaluate(()=>window.mdpad.ed.undo());assert.equal(await page.evaluate(()=>window.mdpad.ed.value),source);
 await page.evaluate(()=>window.mdpad.ed.root.classList.add('raw'));
 assert(await page.locator('.ed .ln.li').evaluateAll(lines=>lines.every(el=>getComputedStyle(el).paddingLeft==='0px'&&getComputedStyle(el).backgroundImage==='none')));
 console.log(`PASS ${engine.name()}: parsed list hierarchy, spacing, bullet levels, guides, editing/undo and raw source`);
}finally{await browser.close();await server.close()}
