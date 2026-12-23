// Offline support. The build fills in FILES (every emitted asset) and the
// version. Hashed assets: cache first. The page: network first.
const VERSION = '__VERSION__';
const FILES = __FILES__;
const CACHE = 'mdpad-' + VERSION;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', ...FILES])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('mdpad-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const katex = url.hostname === 'cdn.jsdelivr.net' && url.pathname.includes('/katex@');
  if (url.origin !== location.origin && !katex) return;
  const page = req.mode === 'navigate';
  if (!page) {
    e.respondWith(
      caches.match(req, { ignoreSearch: true }).then(
        (hit) => hit || fetch(req).then((res) => {
          if (res.ok && (katex || url.pathname.includes('/assets/'))) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
      ),
    );
    return;
  }
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./', copy));
        }
        return res;
      })
      .catch(() => caches.open(CACHE).then((c) => c.match('./'))),
  );
});
