// Every release is cached in full before it becomes available offline.
const VERSION = '__VERSION__';
const FILES = __FILES__;
const ROOT = self.registration.scope;
const PREFIX = 'mdpad:' + ROOT + ':';
const CACHE = PREFIX + VERSION;
const IMAGES = PREFIX + 'images';
const urls = new Set(FILES.map((file) => new URL(file, ROOT).href));
const home = new URL('index.html', ROOT).href;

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
    // An update waits until all existing windows close. Never interrupt writing
    // or replace the chunks underneath an older open editor.
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    await Promise.all((await caches.keys())
      .filter((key) => key.startsWith(PREFIX) && key !== CACHE && key !== IMAGES)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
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
    event.respondWith(caches.open(CACHE).then(async (cache) => (await cache.match(url.href)) || fetch(request)));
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
  if (event.data?.type !== 'KEEP_IMAGES' || !event.source?.url?.startsWith(ROOT)) return;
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
