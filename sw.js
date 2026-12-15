
const CACHE = 'duelo-v4-firebase';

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

    if (

        event.request.method !== 'GET' ||

        new URL(event.request.url).origin !==
        self.location.origin

    ) return;

    event.respondWith(

        fetch(event.request)

            .catch(async () => {

                return await caches.match(event.request)
                    || Response.error();

            })

    );
});
