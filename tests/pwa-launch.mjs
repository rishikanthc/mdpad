// Real Chromium lifecycle without attaching DevTools to service workers.
// Worker inspection can affect replacement: microsoft/playwright#44287.
// Playwright supplies the pinned executable only; CDP attaches to pages only.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright-core';
import { startPwaServer } from './pwa-server.mjs';

const state = { release: 'a', networkDown: false, failUpdate: false };
const { server, origin } = await startPwaServer(state);
const profile = await mkdtemp(`${tmpdir()}/mdpad-update-`);
const child = spawn(process.env.CHROME || chromium.executablePath(), [
  '--headless', '--no-sandbox', '--disable-dev-shm-usage', '--no-first-run',
  '--remote-debugging-pipe', `--user-data-dir=${profile}`,
], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
let browserLog = '';
child.stderr.on('data', data => { browserLog = (browserLog + data).slice(-4000); });
let nextId = 0, buffer = '';
console.log('Starting Chromium launch test');
const pending = new Map();
const ended = new Promise(resolve => child.once('exit', resolve));
function send(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(Error(`CDP timeout: ${method}`)); }, 15000);
    pending.set(id, message => { clearTimeout(timer); message.error ? reject(Error(message.error.message)) : resolve(message.result); });
    child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
}
child.stdio[4].on('data', data => {
  buffer += data;
  let end;
  while ((end = buffer.indexOf('\0')) !== -1) {
    const message = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1);
    if (message.id) { pending.get(message.id)?.(message); pending.delete(message.id); }
  }
});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let session;
async function evaluate(fn, arg) {
  const result = await send('Runtime.evaluate', { expression: `(${fn})(${JSON.stringify(arg) ?? 'undefined'})`, awaitPromise: true, returnByValue: true }, session);
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}
async function waitFor(fn, arg) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    try { if (await evaluate(fn, arg)) return; } catch (e) {
      if (!/context|navigat/i.test(e.message)) throw e;
    }
    await sleep(50);
  }
  throw Error('Timed out waiting for app state: ' + String(fn));
}
async function releaseReady(release) {
  await waitFor(release => document.querySelector('meta[name="test-release"]')?.content === release && document.querySelector('.scroll.ready'), release);
}
try {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  ({ sessionId: session } = await send('Target.attachToTarget', { targetId, flatten: true }));
  await send('Page.enable', {}, session); await send('Runtime.enable', {}, session);
  await send('Page.navigate', { url: origin + '/pad/' }, session);
  await releaseReady('a'); console.log('Initial page ready');
  await waitFor(() => document.querySelector('[data-offline-status]')?.dataset.offlineStatus === 'ready' && navigator.serviceWorker.controller);
  const note = '# Keep my note\n\nSaved before an automatic update.';
  await evaluate(text => { const ed = window.mdpad.ed; ed.apply(0, ed.value.length, text, [0,0]); }, note);
  console.log('Offline installation ready');
  // Simulates an OS resuming the installed app, with no user editing yet.
  for (const release of ['b', 'c', 'd']) {
    state.release = release;
    await evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await releaseReady(release); console.log('Opened release', release);
    assert.equal(await evaluate(() => window.mdpad.ed.value), note);
  }
  console.log('PASS Chromium: three consecutive automatic updates preserve the saved note');
  // A real input event defers the automatic reload.
  await evaluate(() => document.querySelector('.ed').dispatchEvent(new InputEvent('input', { bubbles: true })));
  state.release = 'e';
  await evaluate(() => navigator.serviceWorker.getRegistration().then(reg => reg.update()));
  await waitFor(() => document.querySelector('.update-notice button')?.textContent === 'Update now');
  assert.equal(await evaluate(() => document.querySelector('meta[name="test-release"]').content), 'd');
  await evaluate(() => document.querySelector('.update-notice button').click());
  await releaseReady('e');
  assert.equal(await evaluate(() => window.mdpad.ed.value), note);
  console.log('PASS Chromium: editing defers reload until Update now');
  state.failUpdate = true; state.release = 'f';
  await evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await waitFor(() => document.querySelector('.update-notice')?.textContent.includes('could not finish'));
  assert.equal(await evaluate(() => document.querySelector('meta[name="test-release"]').content), 'e');
  state.networkDown = true;
  await send('Page.reload', {}, session); await releaseReady('e');
  state.networkDown = false; state.failUpdate = false;
  await evaluate(() => window.dispatchEvent(new Event('online')));
  await releaseReady('f');
  assert.equal(await evaluate(() => window.mdpad.ed.value), note);
  console.log('PASS Chromium: incomplete download preserves offline app, reconnection retries');
  state.networkDown = true;
  await send('Page.reload', {}, session); await releaseReady('f');
  assert.equal(await evaluate(() => window.mdpad.ed.value), note);
  console.log('PASS Chromium: updated release launches offline without reinstalling');
} catch (error) {
  console.log('Browser diagnostics', browserLog);
  console.log('Update failure state', await evaluate(async () => ({ version: document.querySelector('meta[name="test-release"]')?.content, notice: document.querySelector('.update-notice')?.textContent, worker: (await navigator.serviceWorker.getRegistration())?.waiting?.state })).catch(() => ({})));
  throw error;
} finally {
  child.kill('SIGTERM');
  const forceExit = setTimeout(() => child.kill('SIGKILL'), 3000);
  await ended; clearTimeout(forceExit);
  server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
