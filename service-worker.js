// LMG Vokabeltrainer Service Worker
// Leibniz Montessori Gymnasium Düsseldorf
// Version 1.0 - PWA Support

// ⚠️ BEI JEDEM DEPLOY HOCHZÄHLEN (v3 → v4 → …). Löst den Auto-Reload bei allen Usern aus.
const VERSION = 'v31';
const CACHE_NAME = 'lmg-vocab-' + VERSION;
const RUNTIME_CACHE = 'lmg-vocab-runtime-' + VERSION;

// Dateien die beim Install gecacht werden sollen
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/display.html',
  '/montigame.html',
  '/irrverbtrainer.html',
  '/teacher-dashboard.html',
  '/battlearena.html',
  '/pwa-install.js',
  '/auth-guard.js',
  '/daily-stats.js',
  '/images/montiwhite.png',
  '/images/mobilelogin.jpg',
  '/images/montigame.jpg',
  '/images/montilanded.jpg',
  '/images/icons/icon-192.png',
  '/images/icons/icon-512.png'
];

// Vokabel-Dateien (werden on-demand gecacht)
const VOCAB_PATTERN = /\/vocab\/english\/voc\d+_4\.json/;
const GRAMMAR_PATTERN = /\/grammar\/irrverbs\d*\.json/;

// Install Event - Cache wichtige Dateien
self.addEventListener('install', (event) => {
  console.log('[Service Worker] Installing...');
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => {
        console.log('[Service Worker] Pre-caching app shell');
        // {cache: 'reload'} umgeht den HTTP-Cache des Browsers: beim Update
        // wird IMMER die frische index.html vom Netz geholt, nie eine alte
        // aus dem Browser-Cache. Sonst koennte ein Handy die neue Version
        // trotz Versionssprung noch Minuten lang nicht sehen.
        // allSettled statt addAll: eine einzelne fehlende Datei (404) darf
        // NICHT den ganzen Install kippen - sonst wird skipWaiting() nie
        // erreicht und das Update bleibt haengen.
        return Promise.allSettled(
          PRECACHE_URLS.map(u => cache.add(new Request(u, { cache: 'reload' })))
        );
      })
      .then(results => {
        const fehlgeschlagen = results.filter(r => r.status === 'rejected').length;
        if (fehlgeschlagen) {
          console.warn('[Service Worker] ' + fehlgeschlagen + ' Precache-Datei(en) nicht ladbar - werden uebersprungen');
        }
        console.log('[Service Worker] Installation complete');
        return self.skipWaiting();
      })
      .catch(err => {
        console.error('[Service Worker] Pre-caching failed:', err);
        return self.skipWaiting();
      })
  );
});

// Activate Event - Cleanup alte Caches
self.addEventListener('activate', (event) => {
  console.log('[Service Worker] Activating...');
  event.waitUntil(
    caches.keys()
      .then(cacheNames => {
        return Promise.all(
          cacheNames
            .filter(name => name !== CACHE_NAME && name !== RUNTIME_CACHE)
            .map(name => {
              console.log('[Service Worker] Deleting old cache:', name);
              return caches.delete(name);
            })
        );
      })
      .then(() => {
        console.log('[Service Worker] Activation complete');
        return self.clients.claim();
      })
  );
});

// Fetch Event - Network First mit Fallback auf Cache
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Ignoriere Chrome Extensions und andere Protokolle
  if (!url.protocol.startsWith('http')) {
    return;
  }

  // Firebase Requests immer vom Netzwerk (Echtzeit-Daten!)
  if (url.hostname.includes('firebase')) {
    event.respondWith(fetch(request));
    return;
  }

  // Vokabel-Dateien: Network First, dann Cache
  if (VOCAB_PATTERN.test(url.pathname) || GRAMMAR_PATTERN.test(url.pathname)) {
    event.respondWith(
      fetch(request)
        .then(response => {
          // Cache die erfolgreiche Response
          if (response && response.status === 200) {
            const responseClone = response.clone();
            caches.open(RUNTIME_CACHE).then(cache => {
              cache.put(request, responseClone);
            });
          }
          return response;
        })
        .catch(() => {
          // Fallback auf Cache wenn offline
          return caches.match(request).then(cachedResponse => {
            if (cachedResponse) {
              console.log('[Service Worker] Serving cached vocab:', url.pathname);
              return cachedResponse;
            }
            // Wenn auch kein Cache: Offline-Nachricht
            return new Response(
              JSON.stringify({ error: 'Offline - Vokabeln nicht verfügbar' }),
              { 
                headers: { 'Content-Type': 'application/json' },
                status: 503
              }
            );
          });
        })
    );
    return;
  }

  // HTML-Seiten (Navigation): Network First, Cache nur als Offline-Fallback.
  // So sieht jeder, der online ist, immer die aktuelle Seite – auch wenn die
  // VERSION mal nicht hochgezaehlt wurde. Bei sehr langsamem Netz (>5 s) wird
  // die gecachte Seite gezeigt, sofern vorhanden.
  if (request.mode === 'navigate' && request.method === 'GET') {
    event.respondWith(networkFirstPage(request));
    return;
  }

  // Alle anderen Requests: Cache First, dann Network
  event.respondWith(
    caches.match(request)
      .then(cachedResponse => {
        if (cachedResponse) {
          console.log('[Service Worker] Serving from cache:', url.pathname);
          return cachedResponse;
        }

        return fetch(request)
          .then(response => {
            // Nur erfolgreiche GET Requests cachen
            if (!response || response.status !== 200 || request.method !== 'GET') {
              return response;
            }

            const responseClone = response.clone();
            caches.open(RUNTIME_CACHE).then(cache => {
              cache.put(request, responseClone);
            });

            return response;
          })
          .catch(err => {
            console.error('[Service Worker] Fetch failed:', err);
            
            // Offline-Fallback-Seite (optional)
            if (request.destination === 'document') {
              return caches.match('/index.html');
            }
            
            return new Response('Offline', { 
              status: 503, 
              statusText: 'Service Unavailable' 
            });
          });
      })
  );
});

function cachedPage(request) {
  return caches.match(request, { ignoreSearch: true })
    .then(r => r || caches.match('/index.html'));
}

function networkFirstPage(request) {
  const network = fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' })
    .then(response => {
      if (response && response.status === 200) {
        // Gecachte Kopie aktuell halten (fuer Offline-Nutzung)
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(request.url.split('?')[0], copy));
      }
      // Navigationen duerfen keine "redirected"-Response bekommen → neu verpacken
      if (response.redirected) {
        return response.blob().then(body => new Response(body, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers
        }));
      }
      return response;
    });

  const timeout = new Promise(resolve => {
    setTimeout(() => cachedPage(request).then(r => { if (r) resolve(r); }), 5000);
  });

  return Promise.race([
    network.catch(() => cachedPage(request).then(r => r || new Response('Offline', {
      status: 503, statusText: 'Service Unavailable'
    }))),
    timeout
  ]);
}

// Message Event - Für manuelles Cache-Update
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  
  if (event.data && event.data.type === 'CLEAR_CACHE') {
    event.waitUntil(
      caches.keys().then(cacheNames => {
        return Promise.all(
          cacheNames.map(name => caches.delete(name))
        );
      })
    );
  }
});

console.log('[Service Worker] Script loaded successfully');
