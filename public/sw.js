const CACHE = 'chaw-coffee-v5';
const BASE = new URL('./', self.registration.scope);
const asset = path => new URL(path, BASE).href;
const SHELL = [
  '', 'styles.css', 'app.js', 'manifest.webmanifest',
  'js/core.js', 'js/pages.js', 'js/icons.js', 'js/share-codec.js', 'js/date-utils.js', 'js/local-api.js', 'js/local-pdf.js', 'js/xlsx.js',
  'vendor/pdf-lib.min.js', 'vendor/fontkit.umd.min.js', 'vendor/arabic-reshaper.js', 'vendor/bidi.min.js', 'vendor/jalaali.min.js',
  'assets/favicon.svg', 'assets/icon-192.png', 'assets/icon-512.png',
  'fonts/Vazirmatn-Regular.woff2', 'fonts/Vazirmatn-SemiBold.woff2', 'fonts/Vazirmatn-Bold.woff2'
].map(asset);
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).pathname.includes('/api/')) return;
  event.respondWith(fetch(request).then(response => {
    const copy = response.clone(); caches.open(CACHE).then(cache => cache.put(request, copy)); return response;
  }).catch(() => caches.match(request).then(cached => cached || caches.match(asset('')))));
});
