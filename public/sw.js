// stems service worker.
//
// 1. Offline app shell: network-first for navigations, cache-first for built
//    assets (hashed filenames never change). Models are cached separately by
//    the separation worker; audio never touches this cache.
// 2. Cross-origin isolation on static hosts that can't set headers (GitHub
//    Pages): unless the page has stored the opt-out marker below, same-origin
//    responses get COOP/COEP/CORP headers, unlocking SharedArrayBuffer and
//    multi-threaded WASM. See src/ui/isolation.ts.
const CACHE = 'stems-shell-v6';
const SCOPE = new URL(self.registration.scope);
const COI_CACHE = 'stems-coi';
const COI_MARKER = new URL('./__coi-off', SCOPE).href;
let coiOn = true;
const refreshCoi = () => caches.open(COI_CACHE).then((c) => c.match(COI_MARKER)).then((r) => { coiOn = !r; }).catch(() => { coiOn = true; });
refreshCoi();

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', './index.html', './manifest.webmanifest', './icon.svg'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('stems-shell-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// The Spotify lyrics page embeds Spotify's player, which isolation would block.
// It never loads the engine, so it doesn't need shared memory.
const NO_COI_PAGE = new URL('./spotify.html', SCOPE).pathname;

/** Copy a response, adding cross-origin isolation headers (never for the Spotify page). */
function isolate(res, path) {
  if (!coiOn || !res || res.status === 0 || res.type === 'opaqueredirect' || path === NO_COI_PAGE) return res;
  const headers = new Headers(res.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

// System Share menu (installed app, Android): park the shared files in a
// cache the page empties on load, then open the page.
const SHARE_PATH = new URL('./share-target', SCOPE).pathname;
async function receiveShare(req) {
  const form = await req.formData();
  const cache = await caches.open('stems-inbox');
  const stamp = Date.now();
  let i = 0;
  for (const f of form.getAll('audio')) {
    if (typeof f === 'string') continue;
    const key = new URL(`./__inbox/${stamp}-${String(i++).padStart(3, '0')}/${encodeURIComponent(f.name || 'shared audio')}`, SCOPE);
    await cache.put(new Request(key), new Response(f, { headers: { 'content-type': f.type || 'audio/mpeg' } }));
  }
  return Response.redirect(new URL('./?shared=1', SCOPE).href, 303);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.pathname === SHARE_PATH) {
    e.respondWith(receiveShare(req).catch(() => Response.redirect(new URL('./', SCOPE).href, 303)));
    return;
  }
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // A production worker at the site root must not serve PR previews (and vice versa).
  const rel = url.pathname.slice(SCOPE.pathname.length);
  if (!url.pathname.startsWith(SCOPE.pathname) || rel.startsWith('previews/')) return;
  if (req.mode === 'navigate') {
    // Re-read the opt-out marker on every navigation (the toggle reloads the page).
    e.respondWith(refreshCoi().then(() => fetch(req)).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return isolate(res, url.pathname);
    }).catch(() => caches.match(req).then((r) => isolate(r, url.pathname)).then((r) => r || caches.match('./index.html').then((r2) => isolate(r2)))));
    return;
  }
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
    if (res.ok && url.pathname.includes('/assets/')) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
    }
    return res;
  })).then(isolate));
});
