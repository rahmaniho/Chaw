const CACHE = 'chaw-coffee-v1';
const SHELL = ['/', '/styles.css', '/app.js', '/manifest.webmanifest', '/assets/favicon.svg', '/assets/icon-192.png', '/assets/icon-512.png', '/fonts/Vazirmatn-Regular.woff2', '/fonts/Vazirmatn-SemiBold.woff2', '/fonts/Vazirmatn-Bold.woff2'];
self.addEventListener('install', event => { event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', event => { event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).pathname.startsWith('/api/')) return;
  event.respondWith(fetch(request).then(response => {
    const copy = response.clone(); caches.open(CACHE).then(cache => cache.put(request, copy)); return response;
  }).catch(() => caches.match(request).then(cached => cached || caches.match('/'))));
});
