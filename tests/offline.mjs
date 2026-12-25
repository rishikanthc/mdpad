// Self-contained production PWA checks: build first, then node tests/offline.mjs.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium, webkit } from 'playwright-core';

let release = 'a';
let failInstall = false;
let networkDown = false;
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm', svg: 'image/svg+xml', png: 'image/png', webmanifest: 'application/manifest+json', woff2: 'font/woff2' };
const server = createServer(async (req, res) => {
  if (networkDown) { res.destroy(); return; }
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path === '/seed') { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><title>Seed</title>'); return; }
  if (path === '/remote.png') { res.setHeader('Content-Type', 'image/png'); res.end(await readFile('public/icon-192.png')); return; }
  const file = path.replace(/^\/(pad\/|broken\/)?/, '') || 'index.html';
  if (failInstall && path.startsWith('/broken/') && file === 'licenses/npm-dependencies.md') { res.writeHead(503); res.end(); return; }
  try {
    let data = await readFile('dist/' + file);
    if (file === 'sw.js') data = Buffer.from(data.toString().replace(/const VERSION = '([^']+)'/, `const VERSION = '$1-${release}'`));
    if (file === 'index.html') data = Buffer.from(data.toString().replace('</head>', `<meta name="test-release" content="${release}"></head>`));
    res.setHeader('Content-Type', types[file.split('.').pop()] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.end(data);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = process.argv[2] === 'webkit' ? await webkit.launch() : await chromium.launch({ executablePath: process.env.CHROME || undefined });
const errors = [];
try {
  const context = await browser.newContext({ acceptDownloads: true });
  context.setDefaultTimeout(15000);
  const setOffline = async (offline) => {
    networkDown = offline;
    // WebKit's network emulation can abort cached navigations internally.
    // Refuse every server connection instead; Chromium also uses OS emulation.
    if (process.argv[2] !== 'webkit') await context.setOffline(offline);
  };
  let page = await context.newPage();
  const waitFor = async (predicate, arg) => {
    const deadline = Date.now() + 15000;
    while (!(await page.evaluate(predicate, arg))) {
      assert(Date.now() < deadline, 'Timed out waiting for asynchronous browser state');
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  };
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(origin + '/seed');
  await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => { const r = indexedDB.open('mdpad', 2); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    await new Promise((resolve,reject) => { const tx=db.transaction('kv','readwrite'); const kv=tx.objectStore('kv'); kv.put({text:'# Offline note\n\nStart here.',sel:0,updated:Date.now()},'note'); kv.put({ids:['note'],active:'note',names:{note:'Offline note'}},'tabs'); tx.oncomplete=resolve; tx.onerror=()=>reject(tx.error); });
    db.close();
  });
  console.log('Checking first install…');
  await page.goto(origin + '/pad/');
  await page.waitForSelector('.scroll.ready');
  await page.waitForFunction(() => document.querySelector('[data-offline-status]')?.dataset.offlineStatus === 'ready');
  assert.equal(await page.locator('meta[name="test-release"]').getAttribute('content'), 'a');
  // Math and diagram code have not been requested by this document yet.
  assert.equal(await page.locator('.katex,.dgv').count(), 0);
  console.log('Checking remote image…');
  const image = `${origin}/remote.png`;
  await page.evaluate(url => { const ed=window.mdpad.ed; ed.apply(0,ed.value.length,`# Offline note\n\n![Remote](${url})\n\nEnd.`,[0,0]); },image);
  await page.waitForFunction(() => [...document.images].some(img=>img.alt==='Remote' && img.naturalWidth>0));
  await waitFor(async url => !!(await caches.match(url)),image);
  await waitFor(async () => {
    const db=await new Promise(resolve=>{const r=indexedDB.open('mdpad',2);r.onsuccess=()=>resolve(r.result)});
    const saved=await new Promise(resolve=>{const r=db.transaction('kv').objectStore('kv').get('note');r.onsuccess=()=>resolve(r.result)});db.close();
    return saved?.text===window.mdpad.ed.value;
  });
  await setOffline(true);
  await page.reload();
  await page.waitForSelector('.scroll.ready');
  console.log('Checking offline features…');
  // Exercise first-use lazy imports, new image insertion, and saving while offline.
  await page.evaluate(() => { const ed=window.mdpad.ed; const text=ed.value+'\n\n$$\nx^2 + y^2 = z^2\n$$\n\n```mermaid\nflowchart LR\n A[Offline] --> B[Saved]\n```\n\nEnd.'; ed.apply(0,ed.value.length,text,[0,0]); ed.select(text.length); });
  await page.waitForSelector('.katex');
  await page.waitForSelector('.dgv svg');
  await page.locator('input[type=file]').setInputFiles('public/icon-192.png');
  await page.locator('img[data-img]').first().waitFor({state:'attached'});
  await page.locator('img[data-img]').evaluateAll(images=>images.forEach(img=>img.loading='eager'));
  await page.waitForFunction(() => [...document.querySelectorAll('img[data-img]')].some(img=>img.naturalWidth>0));
  await page.getByRole('button',{name:'More',exact:true}).click();
  await page.getByRole('radio',{name:'Aa Sans',exact:true}).click();
  await page.waitForFunction(() => [...document.fonts].some(f=>/Inclusive Sans/.test(f.family) && f.status==='loaded'));
  // Wait for the actual IDB record, not an arbitrary autosave timeout.
  await waitFor(async () => {
    const db=await new Promise(resolve=>{const r=indexedDB.open('mdpad',2);r.onsuccess=()=>resolve(r.result)});
    const saved=await new Promise(resolve=>{const r=db.transaction('kv').objectStore('kv').get('note');r.onsuccess=()=>resolve(r.result)});db.close();
    return saved?.text===window.mdpad.ed.value;
  });
  const text=await page.evaluate(()=>window.mdpad.ed.value);
  await page.close();
  page=await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(origin+'/pad/');
  await page.waitForSelector('.scroll.ready');
  assert.equal(await page.evaluate(()=>window.mdpad.ed.value),text);
  await page.waitForSelector('.katex');
  await page.waitForSelector('.dgv svg');
  await page.locator('.ed img').evaluateAll(images=>images.forEach(img=>img.loading='eager'));
  await page.waitForFunction(()=>[...document.querySelectorAll('.ed img')].length>=2 && [...document.querySelectorAll('.ed img')].every(img=>img.naturalWidth>0));
  const downloadPromise=page.waitForEvent('download');
  await page.getByRole('button',{name:'Download Markdown',exact:true}).click();
  assert((await downloadPromise).suggestedFilename().endsWith('.md'));
  console.log('PASS: cold offline reopen, editing, local/remote images, first-use math/diagrams/fonts, saving, and export under /pad/.');

  await setOffline(false);
  release='b';
  await page.evaluate(async()=>{await(await navigator.serviceWorker.getRegistration()).update()});
  await waitFor(async()=>!!(await navigator.serviceWorker.getRegistration()).waiting);
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByText('An update is ready.', { exact: false }).waitFor();
  await page.reload();
  await page.waitForSelector('.scroll.ready');
  assert.equal(await page.locator('meta[name="test-release"]').getAttribute('content'),'a');
  assert.equal(await page.evaluate(()=>window.mdpad.ed.value),text);
  const waiting = await page.evaluate(async()=>{ const r=await navigator.serviceWorker.getRegistration();return {script:r.waiting.scriptURL,scope:r.scope}; });
  await page.close();
  // A new page outside scope can observe activation without keeping the old worker alive.
  page=await context.newPage();await page.goto(origin+'/seed');
  await waitFor(async scope=>{const r=(await navigator.serviceWorker.getRegistrations()).find(r=>r.scope===scope);return r && !r.waiting && r.active?.state==='activated'},waiting.scope);
  await setOffline(true);
  await page.goto(origin+'/pad/');await page.waitForSelector('.scroll.ready');
  assert.equal(await page.locator('meta[name="test-release"]').getAttribute('content'),'b');
  assert.equal(await page.evaluate(()=>window.mdpad.ed.value),text);
  await page.locator('.ed img').evaluateAll(images=>images.forEach(img=>img.loading='eager'));
  await page.waitForFunction(()=>[...document.querySelectorAll('.ed img')].every(img=>img.naturalWidth>0));
  console.log('PASS: update waits for open windows; next launch uses new release offline without losing notes or images.');

  await setOffline(false);
  // A second app scope must not evict /pad/'s cache.
  failInstall=true;
  await page.goto(origin+'/broken/');
  await page.waitForFunction(()=>document.querySelector('[data-offline-status]')?.dataset.offlineStatus==='failed');
  failInstall=false;
  await page.getByRole('button',{name:'More',exact:true}).click();
  await page.getByRole('button',{name:'Retry offline setup'}).click();
  await page.waitForFunction(()=>document.querySelector('[data-offline-status]')?.dataset.offlineStatus==='ready');
  const keys=await page.evaluate(()=>caches.keys());
  assert(keys.some(k=>k.includes('/pad/:') && !k.endsWith(':images')));
  assert(keys.some(k=>k.includes('/broken/:') && !k.endsWith(':images')));
  console.log('PASS: failed precache reports failure, retries successfully, and isolates app scopes.');
  assert.deepEqual(errors,[]);
  await context.close();
} finally { await browser.close(); await new Promise(resolve=>server.close(resolve)); }
