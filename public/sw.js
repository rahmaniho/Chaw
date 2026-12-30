const CACHE = 'chaw-coffee-v11';
const BASE = new URL('./', self.registration.scope);
const asset = path => new URL(path, BASE).href;
const SHELL = [
  '', 'styles.css', 'invoice-document.css', 'app.js', 'manifest.webmanifest',
  'js/core.js', 'js/pages.js', 'js/icons.js', 'js/share-codec.js', 'js/date-utils.js', 'js/accounting-utils.js', 'js/local-api.js', 'js/local-pdf.js', 'js/xlsx.js', 'js/theme.js',
  'themes/apple-crystal-glass/index.css', 'themes/apple-crystal-glass/tokens.css', 'themes/apple-crystal-glass/background.css',
  'themes/apple-crystal-glass/surfaces.css', 'themes/apple-crystal-glass/components.css', 'themes/apple-crystal-glass/dashboard.css',
  'themes/apple-crystal-glass/forms.css', 'themes/apple-crystal-glass/tables.css', 'themes/apple-crystal-glass/navigation.css',
  'themes/apple-crystal-glass/modals.css', 'themes/apple-crystal-glass/responsive.css', 'themes/apple-crystal-glass/print.css',
  'themes/apple-crystal-glass/theme.json',
  'vendor/pdf-lib.min.js', 'vendor/fontkit.umd.min.js', 'vendor/arabic-reshaper.js', 'vendor/bidi.min.js', 'vendor/jalaali.min.js',
  'assets/favicon.svg', 'assets/app-icon.png', 'assets/brand-logo.png', 'assets/invoice-logo.png', 'assets/icon-192.png', 'assets/icon-512.png',
  'fonts/Vazirmatn-Regular.woff2', 'fonts/Vazirmatn-SemiBold.woff2', 'fonts/Vazirmatn-Bold.woff2',
  // local-pdf.js fetches these TTF files when it generates an offline PDF.
  'fonts/Vazirmatn-Regular.ttf', 'fonts/Vazirmatn-Bold.ttf'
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
