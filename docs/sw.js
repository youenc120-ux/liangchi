// 離線也能看：網頁與最後一次抓到的（仍是加密的）資料都留一份
const NAME = 'liangchi-v2';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'vault.js', 'data.js', 'field.js', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-512.png'];

self.addEventListener('install', (e) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x !== NAME).map((x) => caches.delete(x)))).then(() => self.clients.claim())));

async function networkFirst(req) {
  const cache = await caches.open(NAME);
  const net = fetch(req).then((r) => {
    if (r.ok) cache.put(req, r.clone());
    return r;
  });
  const old = await cache.match(req, { ignoreSearch: true });
  if (!old) return net;
  const slow = new Promise((ok) => setTimeout(() => ok(old), 5000));
  return Promise.race([net.catch(() => old), slow]);
}

self.addEventListener('fetch', (e) => {
  if (e.request.method === 'GET' && !e.request.url.includes('.workers.dev/')) e.respondWith(networkFirst(e.request));
});
