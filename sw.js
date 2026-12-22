// Margin service worker. Keeps the app shell and the pinned libraries on the device so Margin opens offline.
// It never touches the reader's data. Books, notes and progress live in IndexedDB, not in these caches.
// The build script writes a new value here on every deploy. A changed file makes the browser install the worker
// again. Each version of the app is saved whole under its own name and only then takes over, so the app opens
// straight from the device and never from a mix of two versions. The libraries and the voices stay where they are.
const BUILD = 'dev';
const DEV = BUILD.length < 6;
const SHELL = DEV ? 'margin-shell-v1' : 'margin-shell-' + BUILD;
const LIBS = 'margin-libs-v1';
const VOICE = 'margin-voice-v1';
const CDN_HOST = 'cdn.jsdelivr.net';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const list = await (await fetch('precache.json', { cache: 'no-cache' })).json();
    const shell = await caches.open(SHELL);
    await Promise.all(list.files.map(async (path) => {
      try {
        const res = await fetch(path, { cache: 'no-cache' });
        if (!res.ok) throw new Error(path);
        await shell.put(path, res);
      } catch (err) { if (!DEV) throw err; }                 // a version with a hole in it must not take over
    }));
    const libs = await caches.open(LIBS);
    await Promise.all(list.libs.map(async (url) => {
      if (await libs.match(url)) return;
      try {
        const res = await fetch(url, { mode: 'cors' });
        if (res.ok) await libs.put(url, res);
      } catch (err) { /* picked up later at run time */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL, LIBS, VOICE]);
    for (const name of await caches.keys()) {
      if (name.startsWith('margin-') && !keep.has(name)) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

function timeout(ms) { return new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)); }

async function shellFirstNetwork(request) {
  const cache = await caches.open(SHELL);
  try {
    const res = await Promise.race([fetch(request), timeout(3500)]);
    if (res && res.ok) cache.put(request, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(request, { ignoreSearch: true });
    if (hit) return hit;
    if (request.mode === 'navigate') {
      const home = await cache.match('index.html') || await cache.match('./');
      if (home) return home;
    }
    throw err;
  }
}

// The saved app first. The network is only asked for files that are not part of it.
async function shellFirstCache(request) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(request.mode === 'navigate' ? 'index.html' : request, { ignoreSearch: true });
  return hit || fetch(request);
}

async function libFirstCache(request) {
  const cache = await caches.open(LIBS);
  const hit = await cache.match(request.url);
  if (hit) return hit;
  const res = await fetch(request.url, { mode: 'cors' });
  if (res.ok) cache.put(request.url, res.clone());
  return res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname === CDN_HOST) { event.respondWith(libFirstCache(req)); return; }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/.netlify/')) return;
  event.respondWith(DEV ? shellFirstNetwork(req) : shellFirstCache(req));
});
