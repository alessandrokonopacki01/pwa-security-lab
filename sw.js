
const CACHE = 'duelo-v3';

const ASSETS = [
    './',
    './index.html',
    './style.css',
    './app.js',
    './manifest.json',
    './icon-192.png',
    './icon-512.png'
];

self.addEventListener('install', event => {

    event.waitUntil(
        caches.open(CACHE)
            .then(cache => cache.addAll(ASSETS))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', event => {

    event.waitUntil(
        caches.keys()
            .then(keys => Promise.all(
                keys
                    .filter(key =>
                        key.startsWith('duelo-') &&
                        key !== CACHE
                    )
                    .map(key => caches.delete(key))
            ))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', event => {

    const req = event.request;

    if (
        req.method !== 'GET' ||
        new URL(req.url).origin !== self.location.origin
    ) return;

    event.respondWith(
        fetch(req).catch(async () => {

            const cached = await caches.match(req);

            return cached || Response.error();
        })
    );
});
