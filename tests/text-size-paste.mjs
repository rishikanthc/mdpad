import assert from 'node:assert/strict';
import { preview } from 'vite';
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
 await paste('flowchart LR\n A --> B', '<pre class="language-mermaid"><code>flowchart LR\n A --&gt; B</code></pre>');
 assert.match(await page.evaluate(()=>window.mdpad.ed.value), /^```mermaid\n/);
 await page.keyboard.press('Escape');
 await page.locator('.dgv svg').waitFor();
 await paste('Rich text', '<p><strong>Rich</strong> text</p>');
 assert.equal((await page.evaluate(()=>window.mdpad.ed.value)).trim(), '**Rich** text');
 await page.keyboard.press('Escape');
 const fontSize=()=>page.locator('.ed').evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
 const original=await fontSize();
 await page.getByRole('button',{name:'More',exact:true}).click();
 await page.getByRole('slider',{name:'Text size'}).fill('130');
 assert(Math.abs(await fontSize()-original*1.3)<.1);
 await page.reload(); await page.waitForSelector('.scroll.ready');
 assert(Math.abs(await fontSize()-original*1.3)<.1, 'size persists');
 await page.getByRole('button',{name:'More',exact:true}).click();
 await page.getByRole('button',{name:'Reset text size'}).click();
 assert(Math.abs(await fontSize()-original)<.1);
 console.log('PASS: plain/rich Markdown Mermaid paste, font scaling, persistence, reset');
} finally {await browser.close(); await new Promise(resolve=>server.httpServer.close(resolve));}
