// Der Block zwischen den Markierungen wird von `npm run sw` erzeugt.
// <erzeugt>
const VERSION = 'f2a33c80ee44';
const ASSETS = [
  './',
  'index.html',
  'manifest.webmanifest',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/icon.svg',
  'src/analysis.js',
  'src/app.js',
  'src/convert-view.js',
  'src/core/bytes.js',
  'src/core/convert.js',
  'src/core/errors.js',
  'src/core/id3.js',
  'src/core/mp3.js',
  'src/core/plan.js',
  'src/core/resample.js',
  'src/core/time.js',
  'src/core/zip.js',
  'src/hero.js',
  'src/i18n.js',
  'src/parts-list.js',
  'src/player.js',
  'src/pwa.js',
  'src/styles.css',
  'src/tape.js',
  'src/texts.js',
  'src/waveform.js',
  'vendor/mediabunny/mediabunny-mp3-encoder.min.mjs',
  'vendor/mediabunny/mediabunny-mp3-encoder.worker.js',
  'vendor/mediabunny/mediabunny.min.mjs',
];
// </erzeugt>

const CACHE = `mp3-splitter-${VERSION}`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' })))),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('mp3-splitter-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'activate') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(request, { ignoreSearch: true });
      if (cached) return cached;
      if (request.mode === 'navigate') return (await cache.match('./')) ?? fetch(request);
      return fetch(request);
    }),
  );
});
