// The service worker decides what you see when you open the app: fresh code
// when there's a connection, the saved copy when there isn't. It runs here in
// a sandbox with a fake network and a fake cache.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const SOURCE = readFileSync(root + 'service-worker.js', 'utf8');
const INDEX = readFileSync(root + 'index.html', 'utf8');
const ORIGIN = 'https://app.test';

const abs = x => new URL(typeof x === 'string' ? x : x.url, ORIGIN + '/').href;
const response = (body, ok = true) => ({ ok, body, clone() { return this; } });

// Boots the real service-worker.js against fakes. `network` maps a URL to a
// response, an Error (offline), or a never-settling promise (dead wifi).
function boot({ cached = {}, network = () => new Error('offline') } = {}) {
  const store = new Map(Object.entries(cached).map(([k, v]) => [abs(k), response(v)]));
  const handlers = {};
  const fetched = [];
  const timers = [];

  const cache = {
    addAll: async reqs => { for (const r of reqs) store.set(abs(r), response('precached')); },
    put: async (req, res) => { store.set(abs(req), res); },
  };
  const context = {
    URL,
    Promise,
    Request: class { constructor(url, init) { this.url = abs(url); this.init = init; } },
    self: {
      location: { origin: ORIGIN },
      addEventListener: (name, fn) => { handlers[name] = fn; },
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
    caches: {
      open: async () => cache,
      match: async req => store.get(abs(req)),
      keys: async () => ['health-tracker-v1'],
      delete: async () => true,
    },
    fetch: (url, init) => {
      fetched.push({ url: abs(url), init });
      const answer = network(abs(url));
      if (answer instanceof Error) return Promise.reject(answer);
      return Promise.resolve(answer);
    },
    // Captured rather than run, so a test can fire the 3-second timeout itself.
    setTimeout: fn => { timers.push(fn); return timers.length; },
    clearTimeout: () => {},
  };
  vm.runInNewContext(SOURCE, context);

  // Sends one request through the worker and returns what the page would get.
  async function request(path, { mode = 'cors', method = 'GET', origin = ORIGIN } = {}) {
    let answer;
    const waits = [];
    handlers.fetch({
      request: { url: origin + path, method, mode },
      respondWith: p => { answer = p; },
      waitUntil: p => { waits.push(p); },
    });
    return { handled: answer !== undefined, response: answer, settle: () => Promise.all(waits) };
  }

  return { request, store, fetched, timers, handlers };
}

test('online: the page and its code come from the network, and the saved copy is refreshed', async () => {
  const sw = boot({
    cached: { '/js/app.js': 'old code' },
    network: () => response('new code'),
  });
  const r = await sw.request('/js/app.js');
  assert.equal((await r.response).body, 'new code');
  await r.settle();
  assert.equal(sw.store.get(ORIGIN + '/js/app.js').body, 'new code');
});

test('app code is always re-checked with the server, bypassing the 10-minute browser cache', async () => {
  const sw = boot({ network: () => response('x') });
  for (const [path, opts] of [['/', { mode: 'navigate' }], ['/index.html', {}], ['/js/app.js', {}], ['/css/style.css', {}]]) {
    await (await sw.request(path, opts)).response;
  }
  assert.equal(sw.fetched.length, 4);
  assert.ok(sw.fetched.every(f => f.init && f.init.cache === 'no-cache'));
});

test('offline: the saved copy is served', async () => {
  const sw = boot({ cached: { '/js/app.js': 'saved code', '/': 'saved page' } });
  assert.equal((await (await sw.request('/js/app.js')).response).body, 'saved code');
  assert.equal((await (await sw.request('/', { mode: 'navigate' })).response).body, 'saved page');
});

test('offline: opening an address that was never saved still loads the app', async () => {
  const sw = boot({ cached: { '/index.html': 'saved page' } });
  const r = await sw.request('/?source=homescreen', { mode: 'navigate' });
  assert.equal((await r.response).body, 'saved page');
});

test('dead wifi: after 3 seconds the saved copy is shown instead of a blank screen', async () => {
  const never = new Promise(() => {});
  const sw = boot({ cached: { '/js/app.js': 'saved code' }, network: () => never });
  const r = await sw.request('/js/app.js');
  assert.equal(sw.timers.length, 1);
  sw.timers[0](); // the timeout fires
  assert.equal((await r.response).body, 'saved code');
});

test('an error page from the server is neither shown over the saved copy nor saved', async () => {
  const sw = boot({ cached: { '/js/app.js': 'saved code' }, network: () => response('404 page', false) });
  const r = await sw.request('/js/app.js');
  assert.equal((await r.response).body, 'saved code');
  await r.settle();
  assert.equal(sw.store.get(ORIGIN + '/js/app.js').body, 'saved code');
});

test('icons and the manifest are served from the saved copy without touching the network', async () => {
  const sw = boot({ cached: { '/icons/icon-192.png': 'icon', '/manifest.webmanifest': 'manifest' }, network: () => response('x') });
  assert.equal((await (await sw.request('/icons/icon-192.png')).response).body, 'icon');
  assert.equal((await (await sw.request('/manifest.webmanifest')).response).body, 'manifest');
  assert.equal(sw.fetched.length, 0);
});

test('sync requests to the Google Sheet are left alone', async () => {
  const sw = boot();
  assert.equal((await sw.request('/exec', { method: 'POST' })).handled, false);
  assert.equal((await sw.request('/macros/s/abc/exec', { origin: 'https://script.google.com' })).handled, false);
});

test('install saves every listed file, fetched fresh', async () => {
  const sw = boot();
  let done;
  sw.handlers.install({ waitUntil: p => { done = p; } });
  await done;
  assert.ok(sw.store.has(ORIGIN + '/index.html'));
  assert.ok(sw.store.has(ORIGIN + '/js/app.js'));
});

// --- Release checks: the two things that are easy to forget when shipping ---

const assets = [...SOURCE.matchAll(/'\.\/([^']*)'/g)].map(m => m[1]);

test('every JS and CSS file is in the offline list', () => {
  // A file missing from ASSETS works online and then breaks at the gym.
  for (const dir of ['js', 'css']) {
    for (const file of readdirSync(root + dir)) {
      assert.ok(assets.includes(`${dir}/${file}`), `${dir}/${file} is missing from ASSETS in service-worker.js`);
    }
  }
});

test('every file in the offline list exists', () => {
  for (const path of assets.filter(Boolean)) {
    assert.doesNotThrow(() => readFileSync(root + path), `ASSETS lists ${path}, which does not exist`);
  }
});

test('the version in service-worker.js matches the one shown in Settings', () => {
  const cacheName = /const CACHE = '([^']+)'/.exec(SOURCE)[1];
  const shown = /id="app-version">([^<]+)</.exec(INDEX)[1];
  assert.match(cacheName, /^health-tracker-v\d+$/);
  assert.equal(shown, cacheName);
});
