// ============================================================
// TTLab service worker
// ------------------------------------------------------------
// Purpose: make TTLab installable (Chrome/Edge need an SW with a
// fetch handler to offer "Install") and give the installed app an
// offline app shell. The Free tier is local-first (IndexedDB), so a
// cached shell + local data = a usable offline app.
//
// Strategy:
//   • Navigations  → network-first, fall back to the cached shell when
//     offline. Keeps the bootstrap/HTML fresh online (so deploys and the
//     /signin redirect behave normally) while still loading offline.
//     The app's own page waits SHELL_WAIT_MS for the server, then opens the
//     cached shell while the fresh one finishes for the next load.
//   • Same-origin static assets with a ?v=<hash> → cache-first, no
//     background refresh (a changed file is a NEW URL); a miss drops the
//     file's older hashes. Unhashed assets → stale-while-revalidate.
//   • Cross-origin (Supabase API/auth, jsDelivr CDN) → NOT intercepted.
//     Auth, cloud sync, and CDN libs always go straight to the network.
// Bump CACHE to invalidate the whole runtime cache on a breaking change.
// ============================================================
const CACHE = 'formlab-shell-v6';   // v6 (43w): drops shells from before the park loop guard
const SHELL = ['/'];
const SHELL_WAIT_MS = 4000;

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Leave cross-origin requests (Supabase, CDNs) entirely to the network.
  if (url.origin !== self.location.origin) return;

  // Navigations: network-first, cached shell as the offline fallback.
  // Use cache:'no-cache' so the HTML is always revalidated with the server
  // (conditional GET → 304 when unchanged). index.html is NOT content-hashed,
  // so without this the browser/CDN HTTP cache could hand back a stale shell
  // that still points at the previous ?v= asset hashes — the usual reason a
  // plain reload showed old code and a hard refresh "fixed" it. Refresh the
  // cached shell on every successful online load of the APP so the offline copy stays current.
  // Only the app's own page is the shell: caching every navigation as '/' made the last page
  // loaded (/signin/, /prowall/, a test page) the offline app, even signed in as someone else.
  if (req.mode === 'navigate') {
    const isShell = (u) => u.pathname === '/' || u.pathname === '/index.html';
    const network = (async () => {
      const res = await fetch(req, { cache: 'no-cache' });
      let saved = null;
      if (res && res.ok && isShell(url) && !res.redirected && (!res.url || isShell(new URL(res.url)))) {
        const copy = res.clone();
        saved = caches.open(CACHE).then((c) => c.put('/', copy)).catch(() => {});
      }
      return { res, saved };
    })();
    // Keeps the worker alive until the fresh shell is stored, even after the cached one was served.
    event.waitUntil(network.then((n) => n.saved).catch(() => {}));
    event.respondWith((async () => {
      try {
        // A stalled connection (a laptop waking up) neither answers nor fails, so the page sat loading
        // with a good copy on the device (Jun, 18 Dec). Only the app's own page has that copy to
        // open: other pages, and a first visit with nothing cached, keep waiting for the server.
        if (isShell(url)) {
          let timer;
          const late = new Promise((r) => { timer = setTimeout(() => r(null), SHELL_WAIT_MS); });
          const first = await Promise.race([network, late]).finally(() => clearTimeout(timer));
          if (first) return first.res;
          const shell = await caches.match('/').catch(() => null);
          if (shell) return shell;
        }
        return (await network).res;
      } catch (_) {
        // The app shell answers only app paths. Served for /signin/, an older shell parked
        // straight back to /signin/ and the page reloaded in a loop (43w).
        if (/^\/signin\b/.test(url.pathname)) {
          return new Response('<!doctype html><meta charset="utf-8"><title>TTLab</title>'
            + '<p style="font:15px system-ui;margin:40px">You\'re offline. Sign-in comes back when you reconnect.</p>',
          { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        }
        return (await caches.match(req)) || (await caches.match('/')) || Response.error();
      }
    })());
    return;
  }

  // Same-origin static assets: stale-while-revalidate.
  if (/\.(?:js|css|svg|png|jpe?g|webp|ico|woff2?|ttf|otf|webmanifest|json)$/i.test(url.pathname)) {
    // A fetch that asks for a fresh copy (cache: 'reload' / 'no-store' / 'no-cache') gets the
    // network first, the cached copy only offline. The unhashed data/*.json files (examples,
    // demo seeds) are fetched this way; stale-first handed out the previous deploy's file on
    // the first load after it changed.
    if (req.cache === 'reload' || req.cache === 'no-store' || req.cache === 'no-cache') {
      event.respondWith((async () => {
        const cache = await caches.open(CACHE);
        try {
          const res = await fetch(req);
          if (res && res.ok) cache.put(req, res.clone());
          return res;
        } catch (_) {
          return (await cache.match(req)) || Response.error();
        }
      })());
      return;
    }
    // A content-hashed file (?v=<hash>) never changes at its URL: serve the cached copy with no
    // background re-download. Revalidating all ~190 of them on every page load (and in every open
    // tab at once after a sign-in) queued hundreds of downloads and cache writes in this one worker,
    // and the page HTML waited behind them: 4 s to first byte, 37 s to finish on the Air (Jun, 16 Dec).
    // A miss fetches it and drops the older hashes of the same file, so the cache stops growing.
    if (url.searchParams.has('v')) {
      event.respondWith((async () => {
        const cache = await caches.open(CACHE);
        const cached = await cache.match(req);
        if (cached) return cached;
        const res = await fetch(req);
        if (res && res.ok) {
          cache.put(req, res.clone()).then(async () => {
            const same = await cache.keys(req, { ignoreSearch: true });
            await Promise.all(same.filter((k) => k.url !== req.url).map((k) => cache.delete(k)));
          }).catch(() => {});
        }
        return res;
      })());
      return;
    }
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(req);
      const network = fetch(req)
        .then((res) => { if (res && res.ok) cache.put(req, res.clone()); return res; })
        .catch(() => null);
      return cached || (await network) || Response.error();
    })());
  }
});
