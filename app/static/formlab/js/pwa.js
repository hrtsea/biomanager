var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// PWA — register the service worker.
// ------------------------------------------------------------
// The SW enables installability (Chromium's install prompt) and the
// offline app shell. Install is surfaced on the dedicated /download page
// (and the browser's own address-bar install affordance), not inside the
// app, so there's no in-app button here — just registration.
// ============================================================
(function () {
  'use strict';
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js').catch(function () { /* non-fatal */ });
    });
  }
})();

// ============================================================
// Update detector — surface a "new version available" prompt so users
// don't have to discover a hard refresh on their own. We can't rely on
// the SW's own update event (sw.js rarely changes between deploys), so we
// poll the always-served index.html (no-cache) and compare its embedded
// #app-version to the one this tab booted with.
//
// DEPLOYED ≠ ANNOUNCED. Every push bumps BUG-FIX and deploys, so an active
// development day ships a dozen versions (2026-07-23: v1.15.44 → .56). This
// banner used to fire on ANY difference, which meant interrupting someone
// mid-experiment a dozen times — the deploy cadence leaking into the user's
// attention. The version scheme already says whether a release is worth
// interrupting for (CLAUDE.md: BUG-FIX every push, MINOR reserved for real
// milestones), so we announce MAJOR/MINOR and let BUG-FIX land silently on the
// user's next natural reload.
//
// Two escape hatches, because "silent" has a real cost — a long-lived tab can
// otherwise run old code against a live syncing backend:
//   • <meta name="fl-update-priority" content="required"> in index.html forces
//     the banner for one release (a correctness/security fix that must be taken
//     now — e.g. the sync-queue workspace tagging in v1.15.54).
//   • A tab open longer than STALE_MS announces anything, feature-level or not.
// ============================================================
(function () {
  'use strict';
  // Three shapes are in the wild and all must parse, because a tab can be
  // running one while another is being served:
  //   v1.16.360                — the old single counter
  //   v1.16.1.11a              — the per-project scheme, dotted
  //   v1.16.17 (build 25w)     — the same thing, current spelling
  // The build is part of the identity: two pushes differing only there are
  // different versions, which is what makes the "reload" prompt correct.
  function parseVer(s) {
    const m = (s || '').match(/v?\d+\.\d+\.\d+(?:\s*\(build\s*\d\d[a-z]\)|\.\d\d[a-z])?/i);
    return m ? m[0] : '';
  }
  function verParts(v) { return String(v).replace(/^v/, '').split('.').map(Number); }

  // MAJOR or MINOR moved → a release the user should hear about. Everything
  // below that — a new project, a push within one — is invisible: it is picked
  // up whenever the tab next reloads.
  //
  // Only the first two places are compared, which is what makes the two shapes
  // interchangeable here: they share ERA.MAJOR, and Number('11a') never has to
  // be taken seriously.
  function isFeatureRelease(from, to) {
    const a = verParts(from), b = verParts(to);
    if (a.length < 2 || b.length < 2) return true;                       // unparseable → don't swallow it
    if ([a[0], a[1], b[0], b[1]].some(isNaN)) return true;
    return b[0] > a[0] || (b[0] === a[0] && b[1] > a[1]);
  }

  // Opt-in per release, read from the polled HTML (attribute order varies).
  // HTML comments are stripped FIRST: index.html documents this very tag next to
  // #app-version, and without stripping, that example matched — the doc comment
  // alone would have forced the banner on every single deploy, permanently
  // (caught live 2026-07-23; the unit-level check missed it because it was fed
  // clean HTML). Only a real, uncommented tag counts.
  function isRequired(html) {
    const live = String(html || '').replace(/<!--[\s\S]*?-->/g, '');
    return /<meta[^>]*name=["']fl-update-priority["'][^>]*content=["']required["']/i.test(live)
        || /<meta[^>]*content=["']required["'][^>]*name=["']fl-update-priority["']/i.test(live);
  }

  const STALE_MS = 24 * 60 * 60 * 1000;   // a tab open this long takes any update
  const bootAt = Date.now();

  // Power-user override (for developers/QA testing their own deploys): announce
  // EVERY newer build immediately, including silent BUG-FIX bumps, instead of
  // waiting for a MINOR release or a 24h-stale tab. Enable persistently with
  //   localStorage.setItem('fl_announce_all_updates','1')
  // or for one session by loading the app with ?fl_announce_all in the URL.
  // Default users are unaffected — see docs/DEV_FLAGS.md.
  let ANNOUNCE_ALL = false;
  try {
    ANNOUNCE_ALL = localStorage.getItem('fl_announce_all_updates') === '1'
      || /[?&]fl_announce_all\b/.test(location.search);
    if (/[?&]fl_announce_all\b/.test(location.search)) localStorage.setItem('fl_announce_all_updates', '1');
  } catch (_) {}

  const bootEl = typeof document !== 'undefined' && document.getElementById('app-version');
  const bootVer = parseVer(bootEl && bootEl.textContent);
  if (!bootVer) return;            // no version marker → nothing to compare against
  let announcedVer = '';           // the version we've already put on screen

  function showBanner(newVer) {
    if (document.getElementById('fl-update-banner')) return;
    const bar = document.createElement('div');
    bar.id = 'fl-update-banner';
    bar.style.cssText = 'position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:9999;background:#0f172a;color:#fff;padding:10px 14px;border-radius:10px;box-shadow:0 10px 30px rgba(15,23,42,.35);display:flex;align-items:center;gap:12px;font-size:13px;font-family:inherit;max-width:92vw';
    bar.innerHTML =
      '<span>' + flMsg('ui.pwa.new_version', { p0: newVer ? ' (' + newVer + ')' : '' }, "✦ A new version of TTLab{{p0}} is available.") + '</span>' +
      '<button id="fl-update-reload" style="background:#2563eb;color:#fff;border:none;border-radius:6px;padding:6px 12px;font-size:12px;font-weight:600;cursor:pointer;font-family:inherit">' + flMsg('ui.pwa.reload', null, "Reload") + '</button>' +
      '<button id="fl-update-dismiss" style="background:transparent;color:var(--dk-faint, #cbd5e1);border:none;cursor:pointer;font-size:16px;line-height:1;padding:2px 4px" title="' + flMsg('ui.test.dismiss', null, "Dismiss") + '">✕</button>';
    document.body.appendChild(bar);
    document.getElementById('fl-update-reload').onclick = function () { location.reload(); };
    document.getElementById('fl-update-dismiss').onclick = function () { bar.remove(); if (typeof flNudgeClosed === 'function') flNudgeClosed(); };
  }

  function check() {
    if (typeof document !== 'undefined' && document.hidden) return;
    fetch('/index.html', { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.text() : null; })
      .then(function (html) {
        if (!html) return;
        const m = html.match(/id="app-version"[^>]*>\s*(v?\d+\.\d+\.\d+(?:\s*\(build\s*\d\d[a-z]\)|\.\d\d[a-z])?)/i);
        const latest = m ? parseVer(m[1]) : '';
        // Always compare against what THIS TAB IS RUNNING, not against the last
        // poll — otherwise a string of silent bug-fixes would keep resetting the
        // baseline and a later feature release would compare as a patch.
        if (!latest || latest === bootVer) return;
        if (latest === announcedVer) return;                  // already surfaced
        if (!ANNOUNCE_ALL
            && !isFeatureRelease(bootVer, latest)
            && !isRequired(html)
            && (Date.now() - bootAt) < STALE_MS) return;      // silent: taken on next reload
        // Not over a dialog, another nudge, the guide, the Tour or someone typing
        // (js/nudges.js, 33x). A REQUIRED update still skips the guide / typing
        // rules. Blocked = not announced yet, so the next poll or focus retries.
        if (typeof flNudgeOk === 'function' && !flNudgeOk('system', { force: isRequired(html) })) return;
        announcedVer = latest;
        showBanner(latest);
      })
      .catch(function () { /* offline / blocked — ignore, retry later */ });
  }

  // First check a little after load (let the boot settle), then periodically
  // and whenever the tab regains focus — that's when a stale tab matters most.
  // Power-user mode polls faster (30s) so a tester sees their own deploy land
  // promptly; default users poll every 5 min.
  setTimeout(check, ANNOUNCE_ALL ? 5000 : 30000);
  setInterval(check, ANNOUNCE_ALL ? 30 * 1000 : 5 * 60 * 1000);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', function () { if (!document.hidden) check(); });
  }
})();
