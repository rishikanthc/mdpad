// Every release is cached in full before it becomes available offline.
const VERSION = '__VERSION__';
const FILES = __FILES__;
const ROOT = self.registration.scope;
const PREFIX = 'mdpad:' + ROOT + ':';
const CACHE = PREFIX + VERSION;
const IMAGES = PREFIX + 'images';
const urls = new Set(FILES.map((file) => new URL(file, ROOT).href));
const home = new URL('index.html', ROOT).href;
// Unknown/legacy windows keep their caches until they close. Never remove
// chunks that a suspended editor may still lazy-load.
const clientVersions = new Map();
let obsoleteCaches = [];
async function windows() {
  return (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter(client => client.url.startsWith(ROOT));
}
async function cleanReleases() {
  const clients = await windows();
  if (clients.some(client => !clientVersions.has(client.id))) return;
  const keep = new Set([CACHE, IMAGES, ...clients.map(client => PREFIX + clientVersions.get(client.id))]);
  await Promise.all(obsoleteCaches.filter(key => !keep.has(key)).map(key => caches.delete(key)));
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    try {
      // Bounded groups avoid hundreds of concurrent downloads on phones.
      for (let i = 0; i < FILES.length; i += 16) {
        await cache.addAll(FILES.slice(i, i + 16).map((file) => new Request(new URL(file, ROOT), { cache: 'reload' })));
      }
    } catch (error) {
      await caches.delete(CACHE);
      throw error;
    }
    // The complete release is ready. Documents decide when it is safe to reload.
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Only caches present at activation are eligible. A later update may be
    // downloading its own cache while this worker still serves open windows.
    obsoleteCaches = (await caches.keys()).filter(key => key.startsWith(PREFIX) && key !== CACHE && key !== IMAGES);
    await self.clients.claim();
    for (const client of await windows()) client.postMessage({ type: 'APP_VERSION', version: VERSION });
    await cleanReleases();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (request.mode === 'navigate' && url.origin === location.origin && url.href.startsWith(ROOT)) {
    // Serve cached static pages as themselves, including directory index URLs.
    const page = new URL(url.href);
    page.search = '';
    page.hash = '';
    if (page.pathname.endsWith('/')) page.pathname += 'index.html';
    const cachedPage = urls.has(page.href) ? page.href : home;
    event.respondWith(caches.open(CACHE).then(async (cache) => (await cache.match(cachedPage)) || fetch(request)));
    return;
  }
  url.search = '';
  if (urls.has(url.href)) {
    const version = clientVersions.get(event.clientId);
    event.respondWith((async () => {
      if (version && version !== VERSION) {
        const previous = await caches.open(PREFIX + version);
        const hit = await previous.match(url.href);
        if (hit) return hit;
      }
      return (await (await caches.open(CACHE)).match(url.href)) || fetch(request);
    })());
    return;
  }
  // A previous document can request hashed JS/WASM chunks absent from this
  // release. Search only this app's retained releases before using the network.
  if (url.origin === location.origin && url.href.startsWith(ROOT) && url.pathname.includes('/assets/')) {
    event.respondWith((async () => {
      for (const key of await caches.keys()) {
        if (!key.startsWith(PREFIX) || key === IMAGES) continue;
        const hit = await (await caches.open(key)).match(url.href);
        if (hit) return hit;
      }
      return fetch(request);
    })());
    return;
  }
  // Keep images linked from notes, including opaque cross-origin responses.
  // They survive app updates, just like the notes that refer to them.
  if (request.destination === 'image' && /^https?:$/.test(url.protocol)) {
    const response = caches.open(IMAGES).then(async (cache) => {
      const hit = await cache.match(request);
      if (hit) return hit;
      const fresh = await fetch(request);
      if (fresh.ok || fresh.type === 'opaque') {
        await cache.put(request, fresh.clone()).catch(() => {});
      }
      return fresh;
    });
    event.respondWith(response);
  }
});

// Images may finish loading before the first worker takes control.
self.addEventListener('message', (event) => {
  if (!event.source?.url?.startsWith(ROOT)) return;
  if (event.data?.type === 'CLIENT_VERSION') {
    if (typeof event.data.version !== 'string' || !/^[a-zA-Z0-9-]+$/.test(event.data.version)) return;
    clientVersions.set(event.source.id, event.data.version);
    event.source.postMessage({ type: 'APP_VERSION', version: VERSION });
    event.waitUntil(cleanReleases());
    return;
  }
  if (event.data?.type !== 'KEEP_IMAGES') return;
  const images = Array.isArray(event.data.urls) ? event.data.urls.slice(0, 100) : [];
  event.waitUntil((async () => {
    const cache = await caches.open(IMAGES);
    await Promise.allSettled(images.map(async (address) => {
      const url = new URL(address, ROOT);
      if (!/^https?:$/.test(url.protocol) || urls.has(url.href)) return;
      const request = new Request(url, { mode: 'no-cors', credentials: 'omit' });
      if (await cache.match(request)) return;
      const response = await fetch(request);
      if (response.ok || response.type === 'opaque') await cache.put(request, response);
    }));
  })());
});
