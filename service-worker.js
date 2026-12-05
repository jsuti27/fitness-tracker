// Keeps a copy of the app on the phone so it works fully offline after first
// load — and, when there IS a connection, makes sure that copy is never what
// you see in place of a newer version.
const CACHE = 'health-tracker-v26';
const ASSETS = [
  './',
  './index.html',
  './css/style.css',
  './js/app.js',
  './js/storage.js',
  './js/calculations.js',
  './js/charts.js',
  './js/program.js',
  './js/program-screen.js',
  './js/dom.js',
  './js/progression.js',
  './js/rest-timer.js',
  './js/sync.js',
  './js/plan.js',
  './js/plan-screen.js',
  './js/stalls.js',
  './js/chart-tip.js',
  './js/muscles.js',
  './js/alternates.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

// How long to wait on the network before showing the saved copy instead. Gym
// wifi is often "connected" but dead; without a limit that is a blank screen
// for as long as the phone takes to give up.
const NETWORK_TIMEOUT_MS = 3000;

self.addEventListener('install', e => {
  // 'reload' skips the browser's own HTTP cache. GitHub Pages lets browsers
  // reuse a file for 10 minutes, so a plain fetch here could store the OLD
  // files under the NEW version's name.
  const fresh = ASSETS.map(url => new Request(url, { cache: 'reload' }));
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(fresh)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// The page itself and its code/styles are what change between versions, so
// those are the requests that must prefer the network.
function isAppCode(request) {
  if (request.mode === 'navigate') return true;
  const path = new URL(request.url).pathname;
  return path.endsWith('/') || /\.(html|js|css)$/.test(path);
}

function saveCopy(request, response) {
  // Only good answers: caching a 404 or an error page would then be served
  // offline in place of the working copy.
  if (!response || !response.ok) return null;
  const copy = response.clone();
  return caches.open(CACHE).then(c => c.put(request, copy));
}

// Network first, saved copy as the fallback. Used for the app's own code, so
// a new version shows up on the very next open instead of two opens later.
function networkFirst(e) {
  // 'no-cache' = "check with the server every time" (it still answers "not
  // changed" cheaply when nothing has). See the 10-minute note above.
  const network = fetch(e.request.url, { cache: 'no-cache' }).then(res => {
    const saving = saveCopy(e.request, res);
    // Keeps the worker alive to finish saving even if the saved copy was
    // already shown because the network was slow.
    if (saving) e.waitUntil(saving);
    return res;
  });

  const saved = () => caches.match(e.request).then(hit => hit || caches.match('./index.html'));

  let timer;
  const slow = new Promise(resolve => {
    // Never settles when there is no saved copy — then the network is the
    // only option and we simply keep waiting for it.
    timer = setTimeout(() => caches.match(e.request).then(hit => { if (hit) resolve(hit); }), NETWORK_TIMEOUT_MS);
  });

  return Promise.race([
    network.then(res => (res.ok ? res : saved().then(hit => hit || res))).catch(saved),
    slow,
  ]).finally(() => clearTimeout(timer));
}

// Saved copy first. Used for icons and the manifest, which never change
// between versions — no reason to spend mobile data re-checking them.
function cacheFirst(e) {
  return caches.match(e.request).then(hit =>
    hit || fetch(e.request).then(res => {
      const saving = saveCopy(e.request, res);
      if (saving) e.waitUntil(saving);
      return res;
    }).catch(() => caches.match('./index.html'))
  );
}

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  // Anything not ours (there is nothing today) is left to the browser.
  if (new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(isAppCode(e.request) ? networkFirst(e) : cacheFirst(e));
});
