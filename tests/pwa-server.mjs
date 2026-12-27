import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

export async function startPwaServer(state) {
  const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm', svg: 'image/svg+xml', png: 'image/png', webmanifest: 'application/manifest+json', woff2: 'font/woff2' };
  const server = createServer(async (req, res) => {
    if (state.networkDown) { res.destroy(); return; }
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/seed') { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><title>Seed</title>'); return; }
    if (path === '/remote.png') { res.setHeader('Content-Type', 'image/png'); res.end(await readFile('public/icon-192.png')); return; }
    const file = path.replace(/^\/(pad\/|broken\/)?/, '') || 'index.html';
    if (((state.failInstall && path.startsWith('/broken/')) || (state.failUpdate && path.startsWith('/pad/'))) && file === 'licenses/npm-dependencies.md') { res.writeHead(503); res.end(); return; }
    try {
      let data = await readFile('dist/' + file);
      if (file === 'sw.js') data = Buffer.from(data.toString().replace(/const VERSION = '([^']+)'/, `const VERSION = '$1-${state.release}'`));
      if (file === 'index.html') data = Buffer.from(data.toString().replace(/(name="mdpad-version" content=")[^"]+/, match => match + '-' + state.release).replace('</head>', `<meta name="test-release" content="${state.release}"></head>`));
      res.setHeader('Content-Type', types[file.split('.').pop()] || 'application/octet-stream');
      res.setHeader('Cache-Control', 'no-store');
      res.end(data);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };

}
