// Self-contained production PWA checks: build first, then node tests/offline.mjs.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startPwaServer } from './pwa-server.mjs';
import { chromium, webkit } from 'playwright-core';

const fixture = { release: 'a', failInstall: false, failUpdate: false, networkDown: false };
const { server, origin } = await startPwaServer(fixture);
// Installed PWAs use persistent storage. WebKit's ephemeral contexts may drop
// CacheStorage and registrations during navigation, unlike an installed app.
const profile = await mkdtemp(join(tmpdir(), 'mdpad-offline-'));
const engine = process.argv[2] === 'webkit' ? webkit : chromium;
const context = await engine.launchPersistentContext(profile, { acceptDownloads: true,
  ...(engine === chromium && process.env.CHROME ? { executablePath: process.env.CHROME } : {}) });
const errors = [];
try {
  context.setDefaultTimeout(60000);
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: undefined });
  });
  const setOffline = async (offline) => {
    fixture.networkDown = offline;
    // Refuse all server connections, including worker requests. Browser-level
    // offline emulation can stall service-worker update jobs and cached navigation.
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
  // An editor in use must not be reloaded when a new worker takes control.
  await page.locator('.ed').click();
  const oldCache = await page.evaluate(async () => {
    const key = (await caches.keys()).find(key => key.endsWith('-a'));
    await (await caches.open(key)).put(new URL('assets/old-release-test.js', location.href), new Response('old lazy chunk'));
    return key;
  });
  fixture.release='b';
  await page.evaluate(async()=>{await(await navigator.serviceWorker.getRegistration()).update()});
  await page.getByRole('button', { name: 'Update now', exact: true }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await mkdir('test-results', { recursive: true });
  await page.screenshot({ path: 'test-results/pwa-update-mobile.png' });
  await page.setViewportSize({ width: 1280, height: 720 });
  assert.equal(await page.locator('meta[name="test-release"]').getAttribute('content'),'a');
  assert.equal(await page.evaluate(()=>window.mdpad.ed.value),text);
  await setOffline(true);
  assert.equal(await page.evaluate(async () => (await fetch('./assets/old-release-test.js')).text()), 'old lazy chunk');
  const other = await context.newPage();
  await other.goto(origin+'/pad/'); await other.waitForSelector('.scroll.ready');
  assert.equal(await other.locator('meta[name="test-release"]').getAttribute('content'), 'b');
  assert((await other.evaluate(() => caches.keys())).includes(oldCache), 'An older open editor retains its assets');
  await other.close(); await page.bringToFront();
  const latest = text + '\n\nSaved immediately before updating.';
  await page.evaluate(text => {
    const ed = window.mdpad.ed; ed.apply(0, ed.value.length, text, [0,0]);
    window.originalTransaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function(names, mode, ...rest) {
      if (mode === 'readwrite') throw new DOMException('Test storage failure', 'QuotaExceededError');
      return window.originalTransaction.call(this, names, mode, ...rest);
    };
  }, latest);
  await page.getByRole('button', { name: 'Update now', exact: true }).click();
  await page.getByText('Could not save your note. Update paused; please keep this window open.', { exact: true }).waitFor();
  assert.equal(await page.locator('meta[name="test-release"]').getAttribute('content'), 'a');
  await page.evaluate(() => IDBDatabase.prototype.transaction = window.originalTransaction);
  await page.getByRole('button', { name: 'Update now', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('meta[name="test-release"]')?.content === 'b' && !!window.mdpad?.ed);
  assert.equal(await page.evaluate(()=>window.mdpad.ed.value),latest);
  console.log('PASS: update while editing defers reload, retains old chunks, opens new windows offline, and requires a durable save before reload.');

  // A cold launch checks explicitly and applies the next complete release without a tap.
  await setOffline(false);
  fixture.release='c';
  await page.reload();
  await page.waitForFunction(() => document.querySelector('meta[name="test-release"]')?.content === 'c' && !!window.mdpad?.ed, null, { timeout: 60000 });
  assert.equal(await page.evaluate(()=>window.mdpad.ed.value),latest);
  await page.locator('.ed img').evaluateAll(images=>images.forEach(img=>img.loading='eager'));
  await page.waitForFunction(()=>[...document.querySelectorAll('.ed img')].every(img=>img.naturalWidth>0));
  console.log('PASS: launch automatically downloads and opens a new release, preserving notes and images.');
  // A cached (BFCache/resume) launch also checks, without an explicit refresh.
  fixture.release='d';
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await page.waitForFunction(() => document.querySelector('meta[name="test-release"]')?.content === 'd' && !!window.mdpad?.ed, null, { timeout: 60000 });
  assert.equal(await page.evaluate(()=>window.mdpad.ed.value),latest);
  await setOffline(true); await page.reload(); await page.waitForSelector('.scroll.ready');
  assert.equal(await page.locator('meta[name="test-release"]').getAttribute('content'), 'd');
  console.log('PASS: resume checks for updates and the updated app still launches offline.');

  await setOffline(false);
  const writer = await context.newPage();
  await writer.goto(origin+'/pad/'); await writer.waitForSelector('.scroll.ready');
  const newerText = latest + '\n\nA newer edit from another window.';
  await writer.evaluate(text => { const ed = window.mdpad.ed; ed.apply(0, ed.value.length, text, [0,0]); }, newerText);
  await waitFor(async expected => {
    const db = await new Promise(resolve => { const r = indexedDB.open('mdpad', 2); r.onsuccess = () => resolve(r.result); });
    const saved = await new Promise(resolve => { const r = db.transaction('kv').objectStore('kv').get('note'); r.onsuccess = () => resolve(r.result); });
    db.close(); return saved?.text === expected;
  }, newerText);
  await writer.close(); await page.bringToFront();
  fixture.release='e';
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await page.waitForFunction(() => document.querySelector('meta[name="test-release"]')?.content === 'e' && !!window.mdpad?.ed, null, { timeout: 60000 });
  assert.equal(await page.evaluate(()=>window.mdpad.ed.value),newerText);
  console.log('PASS: updating an unchanged window cannot overwrite newer saved edits from another window.');

  fixture.failUpdate=true; fixture.release='f';
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await page.getByText('Update download could not finish.', { exact: false }).waitFor();
  assert.equal(await page.locator('meta[name="test-release"]').getAttribute('content'), 'e');
  await setOffline(true); await page.reload(); await page.waitForSelector('.scroll.ready');
  assert.equal(await page.locator('meta[name="test-release"]').getAttribute('content'), 'e');
  fixture.failUpdate=false; await setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForFunction(() => document.querySelector('meta[name="test-release"]')?.content === 'f' && !!window.mdpad?.ed, null, { timeout: 60000 });
  assert.equal(await page.evaluate(()=>window.mdpad.ed.value),newerText);
  console.log('PASS: incomplete update leaves the last good release usable offline; reconnection retries successfully.');

  // A second app scope must not evict /pad/'s cache.
  fixture.failInstall=true;
  await page.goto(origin+'/broken/');
  await page.waitForFunction(()=>document.querySelector('[data-offline-status]')?.dataset.offlineStatus==='failed');
  fixture.failInstall=false;
  await page.getByRole('button',{name:'More',exact:true}).click();
  await page.getByRole('button',{name:'Retry offline setup'}).click();
  await page.waitForFunction(()=>document.querySelector('[data-offline-status]')?.dataset.offlineStatus==='ready');
  const keys=await page.evaluate(()=>caches.keys());
  assert(keys.some(k=>k.includes('/pad/:') && !k.endsWith(':images')));
  assert(keys.some(k=>k.includes('/broken/:') && !k.endsWith(':images')));
  console.log('PASS: failed precache reports failure, retries successfully, and isolates app scopes.');
  assert.deepEqual(errors,[]);
  await context.close();
} catch (error) {
  console.log('Page errors', errors);
  for (const page of context.pages()) console.log('Update test failure state', await page.evaluate(async () => ({ hidden: document.hidden, version: document.querySelector('meta[name="mdpad-version"]')?.content, release: document.querySelector('meta[name="test-release"]')?.content, notice: document.querySelector('.update-notice')?.textContent, fatal: document.querySelector('.fatal')?.textContent, registrations: (await navigator.serviceWorker.getRegistrations()).map(r => ({ active: r.active?.state, waiting: r.waiting?.state, installing: r.installing?.state })), caches: await caches.keys() })).catch(() => ({})));
  throw error;
} finally { await context.close(); await rm(profile, { recursive: true, force: true }); await new Promise(resolve=>server.close(resolve)); }
