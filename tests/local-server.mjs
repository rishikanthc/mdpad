import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { request } from 'node:http';
import { once } from 'node:events';
const probe = createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
const process = spawn(globalThis.process.execPath, ['cli/mdpad.mjs', '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
const done = once(process, 'exit');
let output = '';
try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server startup timed out: ' + output)), 5000);
    process.stdout.on('data', data => { output += data; if (output.includes('mdpad is running')) { clearTimeout(timer); resolve(); } });
    process.stderr.on('data', data => { output += data; });
    process.once('exit', () => { clearTimeout(timer); reject(new Error(output)); });
  });
  const get = (path, options = {}) => new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, path, ...options }, res => {
      let text = ''; res.setEncoding('utf8'); res.on('data', chunk => text += chunk);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    }); req.on('error', reject); req.end();
  });
  const index = await get('/'); assert.equal(index.status, 200); assert.match(index.text, /mdpad/);
  assert.equal((await get('/', { method: 'HEAD' })).text, '');
  assert.equal((await get('/', { method: 'POST' })).status, 405);
  assert.equal((await get('/', { headers: { Host: 'untrusted.example' } })).status, 403);
  assert.equal((await get('/%2e%2e/package.json')).status, 404);
  assert.equal((await get('//about')).status, 404);
  assert.equal((await get('/%ZZ')).status, 404);
  assert.equal((await get('/missing')).status, 404);
  assert.equal((await get('/about')).status, 301);
  assert.equal((await get('/about/')).status, 200);
  assert.equal((await get('/sw.js')).headers['cache-control'], 'no-cache');
  assert.equal((await get('/manifest.webmanifest')).headers['content-type'], 'application/manifest+json');
  const { readdir } = await import('node:fs/promises');
  const wasm = (await readdir('dist/assets')).find(file => file.endsWith('.wasm'));
  assert(wasm); assert.equal((await get('/assets/' + wasm)).headers['content-type'], 'application/wasm');
  console.log('PASS: localhost server, packaged assets, MIME types, cache revalidation, method/host/path restrictions');
} finally { process.kill('SIGTERM'); await done; }
