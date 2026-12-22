// Fix Please service worker. Hand-written, no libraries.
//
// It keeps the app shell (index.html) and the content-hashed files under /assets/ (code, styles, fonts) on the
// device, so the page opens fast and also offline. It never touches /api/, requests other than GET, or other origins
// (map tiles, Google's links): reports always go to the network, and nothing about a report is ever stored.
//
// Every URL here is relative to the worker's own origin, and caches belong to one origin. So fixplease.work and
// gbs.fixplease.work each have their own worker and keep the shell their own server sent (the pilot's own copy).

// Bump when this file changes what it caches or how. Activation then deletes every cache of an older version.
const VERSION = 1;
const SHELL_CACHE = `shell-v${VERSION}`;
const ASSET_CACHE = `assets-v${VERSION}`;
/**
 * Hashed files kept across deploys, oldest dropped first. One build uses about 15 (more if a HEIC photo needed the
 * decoder); a file still in use that gets dropped is fetched and kept again the next time it's needed online.
 */
const MAX_ASSETS = 100;
/** Every page on a host is the same shell; the app routes on the client. */
const SHELL_URL = '/';
/**
 * How long a page load waits for the network before opening the kept shell. The shell is a few kilobytes, so even
 * slow 3G brings it well within this; a connection slower than that is too weak to wait on.
 */
const NETWORK_WAIT_MS = 3_000;

const isAsset = (url) => url.origin === self.location.origin && url.pathname.startsWith('/assets/');

// No skipWaiting(). A new version of this file activates only once every page using the previous one has closed, so
// activation can delete the previous caches without breaking an open page that still lazy-loads one of its hashed
// chunks (the map, say) from them. App deploys don't change this file: they reach visitors through the network-first
// shell, so waiting never holds back an app update.
self.addEventListener('install', (event) => {
  event.waitUntil(fetch(SHELL_URL, { cache: 'no-cache' }).then(storeShell));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const current = [SHELL_CACHE, ASSET_CACHE];
      for (const name of await caches.keys()) {
        if (!current.includes(name)) await caches.delete(name);
      }
      // Starts the page request while the worker boots, so network-first navigations don't wait for it.
      await self.registration.navigationPreload?.enable();
      // Only pages no worker controls are claimed (activation waits for the old worker's pages to close): on a first
      // visit, the open page's later files, like the map's code, are then kept too.
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname === '/api' || url.pathname.startsWith('/api/')) return;
  if (isAsset(url)) event.respondWith(cacheFirst(event));
  else if (request.mode === 'navigate') event.respondWith(networkFirst(event));
});

// A page that loaded before this worker existed sends the URLs of the files it already fetched (fonts, code), so the
// next visit has them offline too. Only same-origin /assets/ URLs are kept.
self.addEventListener('message', (event) => {
  if (Array.isArray(event.data)) event.waitUntil(keepLoaded(event.data));
});

/** Keeps the shell and the files it links (entry script, styles) together, so a kept shell always has code that runs. */
async function storeShell(response) {
  if (!response.ok) throw new Error(`The app shell answered ${response.status}.`);
  const html = await response.clone().text();
  const linked = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]);
  const assets = await caches.open(ASSET_CACHE);
  await addMissing(assets, linked, true);
  await (await caches.open(SHELL_CACHE)).put(SHELL_URL, response);
}

/** Adds the files not kept yet. `all`: fail if any fails; otherwise keep what loads. */
async function addMissing(cache, urls, all) {
  const missing = [];
  for (const url of urls) {
    if (!(await cache.match(url, { ignoreVary: true }))) missing.push(url);
  }
  if (all) await cache.addAll(missing);
  else await Promise.allSettled(missing.map((url) => cache.add(url)));
  await trim(cache);
}

async function keepLoaded(urls) {
  const assets = urls.map((href) => new URL(String(href), self.location.origin)).filter(isAsset);
  await addMissing(await caches.open(ASSET_CACHE), assets.map((url) => url.href), false);
}

/** Drops the oldest entries past the limit. Cache entries list in the order they were added. */
async function trim(cache) {
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, -MAX_ASSETS).map((key) => cache.delete(key)));
}

/**
 * The latest shell from the network, kept for next time. The kept shell instead when the network fails, or when it
 * hasn't answered within NETWORK_WAIT_MS; an answer that arrives later is still kept for the next visit.
 */
function networkFirst(event) {
  let keeping = null;
  const network = (async () => {
    const response = (await event.preloadResponse) ?? (await fetch(event.request));
    if (response.ok && response.headers.get('Content-Type')?.startsWith('text/html')) keeping = storeShell(response.clone());
    return response;
  })();
  // Keeps the worker alive until a late answer is kept, after the kept shell has already opened the page.
  event.waitUntil(network.then(() => keeping, () => undefined));
  return networkOrKept(network);
}

async function networkOrKept(network) {
  const kept = caches.match(SHELL_URL, { cacheName: SHELL_CACHE });
  let timer;
  const waited = new Promise((resolve) => {
    timer = setTimeout(resolve, NETWORK_WAIT_MS, null);
  });
  try {
    const response = await Promise.race([network, waited]);
    if (response) return response;
    return (await kept) ?? (await network);
  } catch (error) {
    const shell = await kept;
    if (shell) return shell;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A hashed file never changes under its name, so a kept copy is always right. Vary (Accept-Encoding) is ignored:
 * every encoding of a URL decodes to the same file.
 */
async function cacheFirst(event) {
  const cache = await caches.open(ASSET_CACHE);
  const kept = await cache.match(event.request, { ignoreVary: true });
  if (kept) return kept;
  const response = await fetch(event.request);
  // Only whole, successful answers: a 404 for another build's chunk must not stick.
  if (response.status === 200) {
    event.waitUntil(cache.put(event.request, response.clone()).then(() => trim(cache)));
  }
  return response;
}
