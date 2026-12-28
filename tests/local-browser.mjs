import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
const probe = createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
const app = spawn(process.execPath, ['cli/mdpad.mjs', '--port', String(port)]);
const stopped = once(app, 'exit');
let browser;
try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server startup timed out')), 5000);
    app.stdout.once('data', () => {clearTimeout(timer); resolve();});
    app.once('error', reject);
    app.once('exit', code => {clearTimeout(timer); reject(new Error(`Server exited: ${code}`));});
  });
  browser = await chromium.launch();
  const context = await browser.newContext();
  const remote = [];
  await context.route('**/*', route => {
    if (new URL(route.request().url()).hostname !== '127.0.0.1') { remote.push(route.request().url()); return route.abort(); }
    return route.continue();
  });
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${port}`);
  await page.waitForSelector('.scroll.ready');
  await page.evaluate(() => { const ed = window.mdpad.ed; ed.focus(); ed.select(0, ed.value.length); });
  await page.keyboard.insertText('Saved on localhost.');
  await page.waitForTimeout(1200);
  await page.reload(); await page.waitForSelector('.scroll.ready');
  assert.equal(await page.evaluate(() => window.mdpad.ed.value), 'Saved on localhost.');
  assert.deepEqual(remote, []);
  console.log('PASS: packaged app loads, edits and retains notes after reload without external requests');
} finally { await browser?.close(); app.kill('SIGTERM'); await stopped; }
