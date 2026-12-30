import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {preview} from 'vite';
import {chromium,webkit} from 'playwright-core';
const engine=process.argv.includes('webkit')?webkit:chromium;
const server=await preview({preview:{host:'127.0.0.1',port:0}}),browser=await engine.launch();
const source=readFileSync(new URL('./fixtures/azul-paste.txt',import.meta.url),'utf8');
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
try {
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);await page.waitForSelector('.scroll.ready');
 async function paste(plain,html='') {
  await page.evaluate(({plain,html})=>{const e=window.mdpad.ed;e.load('');e.focus();e.select(0);const dt=new DataTransfer();dt.setData('text/plain',plain);if(html)dt.setData('text/html',html);document.querySelector('.ed').dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));},{plain,html});
  return page.evaluate(()=>window.mdpad.ed.value);
 }
 assert.equal(await paste(source),source,'full supplied plain text survives');
 // Synthetic rich clipboard: web-component wrappers, nested lists and paragraphs
 // after a child list. Do not assume a particular Gemini DOM version.
 const bulletLines=source.split('\n').filter(l=>l.startsWith('\t•\t')).map(l=>l.slice(3));
 const rich='<p>Worked Example</p><ul><!--framework binding--><div><li><p>'+escape(bulletLines[0])+'</p><span><ul>'+bulletLines.slice(1).map(l=>'<li><p>'+escape(l)+'</p></li>').join('')+'</ul></span><p>After the nested list.</p></li></div></ul>';
 const result=await paste('',rich);assert(!result.includes('framework binding'),'framework comments are not note text');
 for(const line of bulletLines) assert(result.includes(line),'rich paste lost: '+line.slice(0,70));
 assert(result.indexOf('After the nested list.')>result.indexOf(bulletLines.at(-1)),'child blocks retain source order');
 assert.match(result,/\n  - /,'nested items retain indentation');
 const html=await page.evaluate(()=>window.mdpad.z.html());assert(await page.evaluate(html=>new DOMParser().parseFromString(html,'text/html').querySelector('ul > li > ul')!==null,html),'nested list hierarchy renders');
 // Complete rich representation of the supplied text, including every list.
 let fullHtml='';let inList=false;
 for(const line of source.trimEnd().split('\n')) {
  const bullet=line.startsWith('\t•\t');
  if(bullet&&!inList){fullHtml+='<ul><div>';inList=true}
  if(!bullet&&inList){fullHtml+='</div></ul>';inList=false}
  fullHtml+=bullet?'<li><p>'+escape(line.slice(3))+'</p></li>':'<p>'+escape(line)+'</p>';
 }
 if(inList)fullHtml+='</div></ul>';
 const fullResult=await paste(source,fullHtml);
 for(const line of source.trimEnd().split('\n')) assert(fullResult.includes(line.replace(/^\t•\t/,'').replace(/\s+/g,' ').trim()),'full rich paste lost content: '+line.slice(0,50));
 assert.match(fullResult,/- The K = 5 Trap:/,'rich bullets become Markdown list items');
 const mathHtml='<p>Before <span class="katex"><span>visual duplicate</span><math><semantics><annotation encoding="application/x-tex">x^2</annotation></semantics></math></span> after <mark>important</mark>.</p>';
 assert.equal((await paste('',mathHtml)).trim(),'Before $x^2$ after ==important==.','rich math and highlighting keep editable source without losing surrounding prose');
 assert.equal((await paste('important','<mark>important</mark>')).trim(),'==important==');
 // Complete rich content should keep its formatting.
 assert.equal((await paste('Keep bold text and all of these remaining words intact.', '<p>Keep <strong>bold text</strong> and all of these remaining words intact.</p>')).trim(),'Keep **bold text** and all of these remaining words intact.');
 await paste(source);await page.evaluate(()=>window.mdpad.ed.undo());assert.equal(await page.evaluate(()=>window.mdpad.ed.value),'');await page.evaluate(()=>window.mdpad.ed.redo());assert.equal(await page.evaluate(()=>window.mdpad.ed.value),source);
 let saved;
 for(let attempt=0;attempt<100;attempt++) {
  saved=await page.evaluate(()=>new Promise(resolve=>{
   const request=indexedDB.open('mdpad');request.onsuccess=()=>{const db=request.result;const tx=db.transaction('kv');const read=tx.objectStore('kv').get('note');tx.oncomplete=()=>{db.close();resolve(read.result?.text)};tx.onabort=()=>{db.close();resolve(null)}};request.onerror=()=>resolve(null);
  }));
  if(saved===source)break;
  await page.waitForTimeout(50);
 }
 assert.equal(saved,source,'autosave commits the complete paste');
 await page.reload();await page.waitForSelector('.scroll.ready');assert.equal(await page.evaluate(()=>window.mdpad.ed.value),source,'saved paste survives reload');
 console.log(`PASS ${engine.name()}: supplied Azul text, wrapped/nested rich lists, source order, formatting, undo/redo and saved content`);
}finally{await browser.close();await server.close()}
