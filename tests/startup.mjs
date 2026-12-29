import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium, webkit } from 'playwright-core';
const server = await preview({preview:{host:'127.0.0.1',port:0}});
const browser = await (process.argv.includes('webkit') ? webkit : chromium).launch();
let releaseFonts, releaseParser;
const fonts = new Promise(resolve=>releaseFonts=resolve);
const parser = new Promise(resolve=>releaseParser=resolve);
try {
  const page = await browser.newPage({serviceWorkers:'block',hasTouch:true,isMobile:true,viewport:{width:390,height:844}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*.woff2',async route=>{await fonts;await route.abort();});
  await page.route('**/*.wasm',async route=>{await parser;await route.continue();});
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`,{waitUntil:'domcontentloaded'});
  await page.locator('.workspace .startup-shell').waitFor();
  assert.equal(await page.locator('.scroll.ready').count(),0,'parser still required');
  releaseParser();
  await page.locator('.scroll.ready').waitFor({timeout:10000});
  assert.equal(await page.locator('.startup-shell').count(),0,'loading state disappears');
  await page.evaluate(()=>{window.mdpad.ed.load('Ready');window.mdpad.ed.focus();window.mdpad.ed.select(5);});
  await page.keyboard.type(' before fonts');
  assert.equal(await page.evaluate(()=>window.mdpad.ed.value),'Ready before fonts','editor works while fonts are pending');
  releaseFonts();
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(()=>window.mdpad.ed.value),'Ready before fonts','font failure does not lose edits');
  assert.deepEqual(errors,[]);
  console.log('PASS visible startup, parser gating, editing with stalled/failed fonts');
} finally {releaseFonts();releaseParser();await browser.close();await new Promise(resolve=>server.httpServer.close(resolve));}
