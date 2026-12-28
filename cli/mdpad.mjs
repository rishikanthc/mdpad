#!/usr/bin/env node
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { realpath, stat, readFile } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const base = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const version = JSON.parse(await readFile(resolve(base, 'package.json'), 'utf8')).version;
let port = 5273;
let open = false;
for (let i = 0; i < args.length; i++) {
  if ((i === 0 && args[i] === 'open') || args[i] === '--open') open = true;
  else if (args[i] === '--port') {
    const value = args[++i];
    if (!value || !/^\d+$/.test(value) || +value < 1 || +value > 65535) fail('--port requires a number from 1 to 65535');
    port = +value;
  } else if (args[i] === '--version') {
    console.log(version); process.exit(0);
  } else if (args[i] === '--help' || args[i] === '-h') {
    console.log('Usage: mdpad [open] [--port 5273]\n\nServe mdpad at http://127.0.0.1:5273 (this computer only).\nmdpad open starts the server and opens your browser (or opens an already running mdpad). Ctrl+C stops a server started here.\nUse the same address and port each time to keep accessing your saved notes.'); process.exit(0);
  } else fail(`Unknown option: ${args[i]}. Use --help.`);
}
function fail(message) { console.error(`mdpad: ${message}`); process.exit(1); }
let root;
try { root = await realpath(resolve(base, 'dist')); }
catch { fail('Built app not found. Run npm run build first, or reinstall the Homebrew package.'); }
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.pdf': 'application/pdf' };
const server = createServer(async (req, res) => {
  const reply = (status, message) => { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(req.method === 'HEAD' ? undefined : message); };
  // Accept only our loopback origins, including requests from a localhost tab.
  if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host)) return reply(403, 'Forbidden');
  if (!['GET', 'HEAD'].includes(req.method)) { res.setHeader('Allow', 'GET, HEAD'); return reply(405, 'Method not allowed'); }
  try {
    if (req.url === '/__mdpad__/health') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ app: 'mdpad', version }));
    }
    const path = decodeURIComponent((req.url || '/').split('?')[0]);
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('\0') || path.includes('\\') || path.split('/').some(part => part.startsWith('.'))) return reply(404, 'Not found');
    let file = resolve(root, '.' + path);
    file = await realpath(file);
    if (file !== root && !file.startsWith(root + sep)) return reply(404, 'Not found');
    let info = await stat(file);
    if (info.isDirectory()) {
      if (!path.endsWith('/')) { res.writeHead(301, { Location: encodeURI(path + '/') }); return res.end(); }
      file = await realpath(resolve(file, 'index.html'));
      if (!file.startsWith(root + sep)) return reply(404, 'Not found');
      info = await stat(file);
    }
    if (!info.isFile()) return reply(404, 'Not found');
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Content-Length': info.size, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    if (req.method === 'HEAD') return res.end();
    const stream = createReadStream(file);
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  } catch (error) { reply(error.code === 'ENOENT' || error.code === 'ENOTDIR' || error instanceof URIError ? 404 : 500, 'Not found'); }
});
function openBrowser(url) {
  const command = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(command, [url], { stdio: 'ignore' });
  const fallback = () => console.error(`Could not open your browser. Open ${url} manually.`);
  child.on('error', fallback);
  child.on('exit', code => { if (code !== null && code !== 0) fallback(); });
}
server.on('error', async error => {
  if (error.code === 'EADDRINUSE' && open) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/__mdpad__/health`, { signal: AbortSignal.timeout(1500), redirect: 'error' });
      const health = response.ok && await response.json();
      if (health?.app === 'mdpad' && typeof health.version === 'string') {
        console.log(`Opening mdpad at http://127.0.0.1:${port}`);
        openBrowser(`http://127.0.0.1:${port}`);
        return;
      }
    } catch { /* Another program owns the port; never silently switch origins. */ }
  }
  fail(error.code === 'EADDRINUSE' ? `Port ${port} is already in use. If mdpad is running, use mdpad open --port ${port}. Otherwise stop that process or choose --port. A different port has separate browser storage.` : error.message);
});
server.listen(port, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${port}`;
  console.log(`mdpad is running at ${url}\nPress Ctrl+C to stop.`);
  if (open) openBrowser(url);
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { server.close(); server.closeAllConnections(); });
