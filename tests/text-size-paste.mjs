import assert from 'node:assert/strict';
import { preview } from 'vite';
import { finishDiagramPaste } from '../web/lib/editor/paste.ts';
for (const source of ['```mermaid\nflowchart LR\n A --> B', '````markdown\n```mermaid\nflowchart LR\n A --> B\n```\n````', '```js\nconst a = 1;\n```']) assert.equal(finishDiagramPaste(source),source);
assert.equal(finishDiagramPaste('~~~mermaid\nflowchart LR\n A --> B\n~~~'),'~~~mermaid\nflowchart LR\n A --> B\n~~~\n\n');
import { chromium, webkit } from 'playwright-core';
const server = await preview({preview:{host:'127.0.0.1',port:0}});
const browser = await (process.argv.includes('webkit') ? webkit : chromium).launch();
try {
 const page = await browser.newPage({viewport:{width:390,height:844}});
 await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
 await page.waitForSelector('.scroll.ready');
 const markdown = '# Pasted diagram\n\n```mermaid\nflowchart LR\n A[Start] --> B[Finish]\n```\n\nAfter diagram.';
 const html = '<pre>' + markdown.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;') + '</pre>';
 async function paste(plain, html='') {
  await page.evaluate(({plain,html})=>{
   const ed=window.mdpad.ed; ed.load(''); ed.focus(); ed.select(0);
   const data=new DataTransfer(); data.setData('text/plain',plain); if(html)data.setData('text/html',html);
   document.querySelector('.ed').dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
  },{plain,html});
 }
 for(const markup of ['',html]) {
  await paste(markdown,markup);
  assert.equal(await page.evaluate(()=>window.mdpad.ed.value),markdown, 'Markdown fences must survive clipboard HTML');
  await page.locator('.dgv svg').waitFor();
 }
 const text="I'd build a **modular monolith** with a single executable, a single database and a single persistent data directory.\n\n```mermaid\nflowchart TD\n    A[Web UI / API clients] --> B[HTTP API]\n    B --> C[Accounts]\n    B --> D[Media]\n    B -.-> E[Transcription]\n    C --> F[(SQLite)]\n    D --> F\n    D --> G[(Local file storage)]\n    E -.-> D\n    E -.-> H[audio.cpp]\n```";
 for (const ending of ['', '\n', '\n\n']) {
  await paste(text+ending);
  await page.locator('.dgv svg').waitFor({state:'visible'});
  assert.equal(await page.evaluate(()=>window.mdpad.ed.value),text+'\n\n','complete diagram gets a blank line for the caret');
  await page.keyboard.type('Continue here.');
  assert((await page.evaluate(()=>window.mdpad.ed.value)).endsWith('```\n\nContinue here.'));
  await page.locator('.dgv svg').waitFor({state:'visible'});
 }
 await paste(text);
 await page.evaluate(()=>window.mdpad.ed.undo());
 assert.equal(await page.evaluate(()=>window.mdpad.ed.value),'','one undo removes the entire paste');
 await page.evaluate(()=>window.mdpad.ed.redo());
 await page.locator('.dgv svg').waitFor({state:'visible'});
 await paste('flowchart LR\n A --> B', '<pre class="language-mermaid"><code>flowchart LR\n A --&gt; B</code></pre>');
 assert.match(await page.evaluate(()=>window.mdpad.ed.value), /^```mermaid\n/);
 await page.locator('.dgv svg').waitFor({state:'visible'});
 await paste('Rich text', '<p><strong>Rich</strong> text</p>');
 assert.equal((await page.evaluate(()=>window.mdpad.ed.value)).trim(), '**Rich** text');
 await page.keyboard.press('Escape');
 const fontSize=()=>page.locator('.ed').evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
 const original=await fontSize();
 await page.getByRole('button',{name:'More',exact:true}).click();
 assert.match(await page.locator('.app-version').textContent(), /^mdpad v\d+\.\d+\.\d+ · [a-f0-9]{8}$/);
 const build = await page.locator('meta[name="mdpad-version"]').getAttribute('content');
 assert((await page.locator('.app-version').textContent()).endsWith(build.slice(0,8)));
 await page.getByRole('slider',{name:'Text size'}).fill('130');
 assert(Math.abs(await fontSize()-original*1.3)<.1);
 await page.reload(); await page.waitForSelector('.scroll.ready');
 assert(Math.abs(await fontSize()-original*1.3)<.1, 'size persists');
 await page.getByRole('button',{name:'More',exact:true}).click();
 await page.getByRole('button',{name:'Reset text size'}).click();
 assert(Math.abs(await fontSize()-original)<.1);
 console.log('PASS: plain/rich Markdown Mermaid paste, font scaling, persistence, reset');
} finally {await browser.close(); await new Promise(resolve=>server.httpServer.close(resolve));}
