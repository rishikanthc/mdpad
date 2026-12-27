import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium, webkit } from 'playwright-core';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
const out = process.env.EXPORT_OUTPUT || '/tmp/mdpad-export/results';
await mkdir(out, { recursive: true });
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
let networkDown = false;
server.httpServer.prependListener('request', (req) => { if (networkDown) req.socket.destroy(); });
const browser = process.argv.includes('webkit') ? await webkit.launch() : await chromium.launch({ executablePath: process.env.CHROME || undefined });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
  // This suite verifies downloads; file-sharing.mjs covers native delivery.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: undefined });
  });
  const page = await context.newPage();
  page.on('console', msg => { if (msg.type() === 'error') console.log('BROWSER', msg.text()); });
  page.on('pageerror', e => console.log('PAGE ERROR', e));
  console.log('Opening app');
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`);
  await page.waitForSelector('.scroll.ready');
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.ready).active, null, { timeout: 60000 });
  console.log('Offline cache ready');
  await page.reload(); await page.waitForSelector('.scroll.ready');
  // Exercise both type modes regardless of the app's default.
  await page.getByRole('button',{name:'More',exact:true}).click();
  await page.getByRole('radio',{name:'Aa Serif',exact:true}).click();
  await page.getByRole('button',{name:'More',exact:true}).click();
  await page.evaluate(text => {const ed=window.mdpad.ed;ed.apply(0,ed.value.length,text,[0,0]);document.activeElement?.blur();}, await readFile('web/welcome.md','utf8'));
  networkDown = true;
  if (!process.argv.includes('webkit')) await context.setOffline(true); console.log('Network disabled');
  async function download(format, name) {
    await page.getByRole('button', { name: 'More', exact: true }).click();
    const event = page.waitForEvent('download', { timeout: 120000 });
    await page.getByRole('menuitem', { name: 'Download ' + (format === 'LaTeX' ? 'LaTeX (.zip)' : format) }).click(); console.log('Exporting',name,format);
    const d = await Promise.race([event, page.locator('.export-notice.failed').waitFor({ state: 'visible', timeout: 120000 }).then(async () => { throw new Error(await page.locator('.export-notice').innerText()); })]);
    assert.equal(await d.failure(), null);
    await d.saveAs(`${out}/${name}.${format === 'LaTeX' ? 'zip' : format.toLowerCase()}`);
    await page.waitForSelector('.export-notice', { state: 'detached' });
    console.log(`PASS offline ${name} ${format}`);
  }
  await download('PDF', 'welcome');
  await download('EPUB', 'welcome');
  const note = '# Field notes\n\nA quiet place to think. **Strong**, *italic*, and a [link](https://example.com).\n\n## A picture\n\n![Blue square](img:export-test)\n\n: A small image with a caption.\n\n## Mathematics\n\nThe identity $e^{i\\pi}+1=0$.\n\n$$\n\\int_0^1 x^2 \\, dx = \\frac{1}{3}\n$$\n\n## Plan\n\n```mermaid\nflowchart LR\n A[Write] --> B[Revise] --> C[Share]\n```\n\n| Item | Detail |\n| --- | --- |\n| First | A calm beginning |\n| Second | A useful ending |\n\n```js\nconst answer = 42;\n```\n\n> A short quotation.\n\n- [x] One thing done\n- [ ] Another to do\n\n## Longer reading\n\n' + ('This is a paragraph for checking rhythm, margins, and page breaks. A good reading experience needs room to breathe, clear hierarchy, and type that remains legible on a small screen.\n\n').repeat(28) + '## Closing\n\nThe end. A footnote[^1].\n\n[^1]: A little more context.';
  await page.evaluate(async text => {
    const c = document.createElement('canvas'); c.width=640;c.height=360; const ctx=c.getContext('2d');ctx.fillStyle='#d8e5ea';ctx.fillRect(0,0,640,360);ctx.fillStyle='#205ea6';ctx.fillRect(270,130,100,100);
    const blob = await new Promise(r => c.toBlob(r));
    const databases = await indexedDB.databases();
    const db = await new Promise(r => { const q=indexedDB.open(databases[0].name);q.onsuccess=()=>r(q.result); });
    const bytes=await blob.arrayBuffer();const tx=db.transaction('kv','readwrite');tx.objectStore('kv').put({bytes,type:blob.type},'img:export-test');
    await new Promise((r,j)=>{tx.oncomplete=r;tx.onerror=j;});db.close();
    const ed=window.mdpad.ed;ed.apply(0,ed.value.length,text,[0,0]);document.activeElement?.blur();
  }, note);
  await download('PDF','mixed'); await download('EPUB','mixed');
  await download('DOCX','mixed'); await download('LaTeX','mixed');
  await page.getByRole('button',{name:'More',exact:true}).click();
  await page.getByRole('radio',{name:'Aa Sans',exact:true}).click();
  await page.getByRole('button',{name:'More',exact:true}).click();
  await download('PDF','sans'); await download('EPUB','sans');
  await download('DOCX','sans'); await download('LaTeX','sans');
  for (const name of ['mixed', 'sans']) {
    const docx = unzipSync(await readFile(`${out}/${name}.docx`));
    const decode = b => new TextDecoder().decode(b);
    const xml = decode(docx['word/document.xml']);
    assert(xml.includes('oMath') && xml.includes('w:tbl') && xml.includes('w:drawing'));
    assert(Object.keys(docx).some(p => p.endsWith('.odttf')));
    assert(Object.keys(docx).some(p => p.endsWith('.png')));
    assert(Object.keys(docx).some(p => p.endsWith('.svg')));
    assert(Object.keys(docx).some(p => p.endsWith('-OFL.txt')));
    assert(decode(docx['word/styles.xml']).includes(name === 'sans' ? 'Inclusive Sans' : 'Andada Pro'));
    for (const [path, data] of Object.entries(docx)) if (path.endsWith('.xml') || path.endsWith('.rels')) {
      const error = await page.evaluate(xml => new DOMParser().parseFromString(xml, 'application/xml').querySelector('parsererror')?.textContent, decode(data));
      assert(!error, path + ': ' + error);
    }
    const latex = unzipSync(await readFile(`${out}/${name}.zip`));
    const tex = decode(latex['main.tex']);
    assert(tex.includes('\\begin{document}') && tex.includes('\\end{document}'));
    assert(tex.includes('images/image-1.png') && tex.includes('images/diagram-1.png'));
    assert(latex['images/image-1.png'] && latex['images/diagram-1.png']);
    assert(Object.keys(latex).some(p => p.endsWith('.ttf')));
    assert(Object.keys(latex).some(p => p.endsWith('-OFL.txt')));
    assert(!tex.includes('img:export-test'));
  }
  console.log('PASS DOCX editable math, tables, images, embedded fonts; complete LaTeX projects');
  for (const name of ['welcome','mixed','sans']) {
    const pdf = await readFile(`${out}/${name}.pdf`);assert.equal(pdf.subarray(0,4).toString(),'%PDF');
    const zip = unzipSync(await readFile(`${out}/${name}.epub`));assert.equal(new TextDecoder().decode(zip.mimetype),'application/epub+zip');
    assert(Object.keys(zip).some(n=>n.endsWith('.ttf')));
    assert(Object.keys(zip).some(n=>n.endsWith('OFL.txt')));
    if(name==='mixed') assert(Object.keys(zip).some(n=>n.endsWith('.png')));
    for (const [path, bytes] of Object.entries(zip)) if(path.endsWith('.xhtml')) {
      const html=new TextDecoder().decode(bytes);
      assert(!html.includes('img:export-test'));
      const errors=await page.evaluate(xml=>new DOMParser().parseFromString(xml,'application/xml').querySelector('parsererror')?.textContent,html);
      assert(!errors,errors);await writeFile(`${out}/${name}-${path.split('/').at(-1)}`,bytes);
    }
  }
  await page.evaluate(()=>{const ed=window.mdpad.ed;ed.apply(0,ed.value.length,'# Missing image\n\n![Lost](img:missing)',[0,0]);});
  for (const format of ['PDF', 'EPUB', 'DOCX', 'LaTeX (.zip)']) {
    await page.getByRole('button',{name:'More',exact:true}).click();
    await page.getByRole('menuitem',{name:'Download ' + format,exact:true}).click();
    await page.getByRole('alert').filter({hasText:'Could not include'}).waitFor();
    await page.getByRole('button', {name:'Dismiss',exact:true}).click();
  }
  await page.evaluate(() => { const ed=window.mdpad.ed; ed.apply(0,ed.value.length,'# Cancel me\n\n'+Array(12).fill('```mermaid\nflowchart LR\nA --> B\n```').join('\n\n'),[0,0]); });
  let cancelledDownloads=0; page.on('download',()=>cancelledDownloads++);
  for (const format of ['PDF', 'EPUB', 'DOCX', 'LaTeX (.zip)']) {
    await page.getByRole('button',{name:'More',exact:true}).click();
    await page.getByRole('menuitem',{name:'Download ' + format,exact:true}).click();
    await page.getByRole('button',{name:'Cancel',exact:true}).click();
    await page.waitForSelector('.export-notice',{state:'detached'});
  }
  await page.waitForTimeout(300);
  assert.equal(cancelledDownloads,0);
  assert((await page.evaluate(()=>window.mdpad.ed.value)).startsWith('# Cancel me'));
  console.log('PASS cancellation leaves note intact and produces no download');
  console.log('PASS missing-image error, embedded fonts/licenses/images, PDF signatures, EPUB XHTML');
} finally { await browser.close();await new Promise(r=>server.httpServer.close(r)); }
