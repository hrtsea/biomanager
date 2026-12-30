var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// Cloudflare Turnstile — the bot check on every form that signs someone in,
// signs them up, or sends an email (docs/TURNSTILE.md).
// ------------------------------------------------------------
// One file, three copies: js/turnstile.js (app, /signin, /pro), kiosk/vendor/
// and admin/ (separate Pages projects that can't reach /js). A test keeps the
// copies identical — edit this one and copy it over.
//
//   const token = await flCaptcha();   // a fresh, single-use token, or undefined
//   supabase.auth.signInWithPassword({ email, password, options: { captchaToken: token } });
//   flCaptchaWarm({ keep: true });     // fetch one ahead, so the click doesn't wait (/signin)
//
// With SITEKEY empty it is off: flCaptcha() resolves undefined and nothing
// loads. On localhost the key follows the database the page talks to:
//   • the TEST project (localStorage 'fv_dev_supabase' — the sandbox, the e2e
//     harness): Cloudflare's always-pass test key; that project has no CAPTCHA.
//   • PRODUCTION (no override — a local preview signing in as yourself): the
//     real key. Production's secret rejects test-key tokens, so with the test
//     key no local preview could sign in to production at all (Jun, 2026-10-06).
//     Needs 'localhost' under the widget's Hostname Management in Cloudflare;
//     until then the widget errors and the sign-in fails as before.
// localStorage 'fl_turnstile_key' overrides either on localhost
// (3x00000000000000000000FF forces the visible challenge).
//
// Invisible for nearly everyone. Only when Cloudflare wants a click does a
// small "Quick check" box appear; Cancel rejects with 'captcha-cancelled' so the
// caller can just re-enable its button. Any other failure (script blocked,
// widget error) resolves undefined and lets the server decide — with the switch
// on, Supabase answers "captcha verification process failed".
// ============================================================
(function () {
  'use strict';
  // The PUBLIC site key from the Cloudflare dashboard (Turnstile → the widget).
  // Public by design: it only identifies the widget. The secret never goes here.
  var SITEKEY = ((window.FL_CONFIG || {}).turnstile || {}).siteKey || '';
  var TEST_KEY = '1x00000000000000000000BB';   // Cloudflare: always passes, invisible

  var host = location.hostname;
  var local = host === 'localhost' || host === '127.0.0.1' || /\.localhost$/.test(host);
  // This address's database (js/db-hosts.js, loaded first). Off production (staging, or a local
  // page on the test project) the test project has no bot check: Cloudflare's test widget.
  var onTestProject = !!(window.FL_DB && window.FL_DB_PROD && window.FL_DB.ref !== window.FL_DB_PROD.ref);
  // OFF (Dan, 16 Dec): Cloudflare sometimes failed to deliver the check, so nothing loads and no token is sent.
  // The server half is off too (TURNSTILE_SECRET_KEY removed). To turn it back on: set the secret, then OFF = false.
  var OFF = true;
  var key = OFF ? '' : onTestProject ? TEST_KEY : SITEKEY;
  if (local) {
    var dflt = key;
    try { key = localStorage.getItem('fl_turnstile_key') || dflt; } catch (_) { key = dflt; }
  }

  var loading = null, widget = null, box = null, current = null, used = false, chain = Promise.resolve();
  // A token fetched ahead of need (flCaptchaWarm). Cloudflare's invisible check
  // took about 6 s on production (11 Nov 2026), all of it after the person pressed
  // Sign In. Warming it when the page opens takes that wait off the click.
  var warm = null, warmOpts = null, warmRefreshes = 0;
  var WARM_TTL = 270000;     // tokens live 300 s; hand one out only with 30 s to spare
  var WARM_REFRESHES = 3;    // an idle page re-warms at most this often, then waits for a click

  function load() {
    if (window.turnstile) return Promise.resolve(window.turnstile);
    if (loading) return loading;
    loading = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.async = true;
      s.onload = function () { window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile-missing')); };
      s.onerror = function () { loading = null; reject(new Error('turnstile-load')); };
      document.head.appendChild(s);
    });
    return loading;
  }

  // The box only shows when Cloudflare asks for interaction. It stays in the
  // DOM (transparent, click-through, inert so screen readers and Tab skip it)
  // the rest of the time, because the widget has to live somewhere rendered to
  // run at all.
  function ensureBox() {
    if (box) return box;
    box = document.createElement('div');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.turnstile.js.text.934681d265", { defaultValue: "Quick check" }) : ('Quick check')));
    box.style.cssText = 'position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;'
      + 'justify-content:center;padding:16px;background:rgba(15,23,42,0);opacity:0;pointer-events:none;'
      + 'transition:opacity .16s linear,background .16s linear;font-family:inherit';
    box.innerHTML =
      '<div style="background:var(--dk-surface, #fff);color:var(--dk-text, #0f172a);border-radius:16px;padding:18px 20px 16px;max-width:360px;'
      + 'box-shadow:0 1px 3px rgba(15,23,42,.10),0 24px 48px rgba(15,23,42,.18);display:flex;flex-direction:column;gap:10px">'
      + '<div style="font-size:15px;font-weight:600">' + flMsg('ui.turnstile.quick_check', null, "Quick check") + '</div>'
      + '<div style="font-size:13px;line-height:1.5;color:var(--dk-text-3, #475569)">' + flMsg('ui.turnstile.confirm_human', null, "Confirm you’re human to continue.") + '</div>'
      + '<div data-fl-ts-slot style="min-height:65px"></div>'
      + '<div style="display:flex;justify-content:flex-end">'
      + '<button type="button" data-fl-ts-cancel style="font:inherit;font-size:13px;padding:7px 14px;border:0;'
      + 'border-radius:9px;background:var(--dk-raised, #f1f5f9);color:var(--dk-text, #0f172a);cursor:pointer">' + flMsg('ui.tt.cancel', null, "Cancel") + '</button></div>'
      + '</div>';
    box.querySelector('[data-fl-ts-cancel]').addEventListener('click', function () {
      hide();
      settle(null, new Error('captcha-cancelled'));
    });
    document.body.appendChild(box);
    hide();
    return box;
  }
  function show() {
    if (!box) return;
    box.inert = false; box.removeAttribute('aria-hidden');
    box.style.opacity = '1'; box.style.pointerEvents = 'auto'; box.style.background = 'rgba(15,23,42,.45)';
  }
  function hide() {
    if (!box) return;
    box.inert = true; box.setAttribute('aria-hidden', 'true');
    box.style.opacity = '0'; box.style.pointerEvents = 'none'; box.style.background = 'rgba(15,23,42,0)';
  }

  function slow() {
    try { window.dispatchEvent(new CustomEvent('fl-captcha-slow')); } catch (_) {}
  }

  function settle(token, err) {
    var c = current; current = null;
    if (!c) return;
    clearTimeout(c.timer);
    if (err) c.reject(err); else c.resolve(token || undefined);
  }

  // quiet: a warm-up with nobody waiting. If Cloudflare wants a click it stays
  // hidden until someone asks for the token (flCaptcha un-quiets it).
  function getToken(ts, quiet) {
    return new Promise(function (resolve, reject) {
      current = { resolve: resolve, reject: reject, timer: 0, quiet: !!quiet, wantsClick: false };
      // A slow check (Dan, 13 Dec): with Supabase's CAPTCHA on, going ahead without a token is a refused sign-in, so
      // keep waiting. The box opens only when Cloudflare wants a click (before-interactive-callback); a check that is
      // just slow (iMac 2012: 7-8 s each; a slow network) fires 'fl-captcha-slow' after 3 s so the page can say
      // "Checking…" on its button (Jun, 15 Dec: the 10 s box read as a long "verify you are human").
      // Only after a full minute with no answer does the server decide.
      var me = current;
      if (!quiet) setTimeout(function () { if (current === me) slow(); }, 3000);   // a warm-up gets its own when someone joins it
      current.timer = setTimeout(function () { hide(); settle(undefined); }, 60000);
      ensureBox();
      if (widget === null) {
        widget = ts.render(box.querySelector('[data-fl-ts-slot]'), {
          sitekey: key,
          execution: 'execute',
          appearance: 'interaction-only',
          // Match the page (the app and /signin stamp <html data-theme>), not the OS.
          theme: document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light',
          // We fetch a fresh token per request (reset + execute below), so the
          // widget must never re-run on its own. With Cloudflare's defaults it
          // re-challenged when a token expired or after an error, long after
          // sign-in, and popped the box up every few minutes (2026-10-07).
          'refresh-expired': 'manual',
          'refresh-timeout': 'manual',
          retry: 'never',
          callback: function (t) { hide(); settle(t); },
          'error-callback': function () { hide(); settle(undefined); return true; },
          'expired-callback': function () { used = true; },
          'timeout-callback': function () { hide(); settle(undefined); },
          // Only show the box while a caller is actually waiting for a token.
          'before-interactive-callback': function () {
            if (!current) return;
            current.wantsClick = true;
            if (!current.quiet) show();
          },
          'after-interactive-callback': hide,
        });
      } else if (used) {
        ts.reset(widget);   // tokens are single-use: each request gets a fresh one
      }
      used = true;
      ts.execute(widget);
    });
  }

  window.flCaptchaOn = function () { return !!key; };
  window.flCaptchaKey = function () { return key; };   // which key this page runs on (public; for tests and support)
  // One check at a time — a second caller waits for the first token.
  function queue(quiet) {
    var run = function () {
      return load().then(function (ts) { return getToken(ts, quiet); }, function (e) {
        try { console.warn('[turnstile] not loaded:', e && e.message); } catch (_) {}
        return undefined;
      });
    };
    var p = chain.then(run, run);
    chain = p.catch(function () {});
    return p;
  }

  window.flCaptcha = function () {
    if (!key) return Promise.resolve(undefined);
    var w = warm;
    warm = null;
    if (w) {
      if (!w.done) {
        // Still running: this caller now waits for it, so a click it needs can show.
        if (current && current.quiet) {
          current.quiet = false;
          if (current.wantsClick) show();
          else { var me = current; setTimeout(function () { if (current === me) slow(); }, 3000); }
        }
        return w.p.then(function (t) { rewarm(); return t || queue(false); });
      }
      if (w.token && Date.now() - w.at < WARM_TTL) { rewarm(); return Promise.resolve(w.token); }
    }
    return queue(false);
  };

  // Fetch a token now, before anyone needs it. Safe to call more than once.
  // keep: after a warm token is used, warm the next one (a wrong password's
  // report and the retry both need one), and refresh a stale one a few times.
  window.flCaptchaWarm = function (opts) {
    if (!key || warm) return;
    warmOpts = opts || null;
    var w = { done: false, token: undefined, at: 0, p: null };
    warm = w;
    w.p = queue(true).then(function (t) {
      w.done = true; w.token = t; w.at = Date.now();
      if (t && warmOpts && warmOpts.keep) {
        setTimeout(function () {
          if (warm !== w || warmRefreshes >= WARM_REFRESHES) return;
          warmRefreshes++;
          warm = null;
          window.flCaptchaWarm(warmOpts);
        }, WARM_TTL);
      }
      return t;
    }, function (e) { w.done = true; if (warm === w) warm = null; throw e; });
    w.p.catch(function () {});
  };
  function rewarm() {
    if (warmOpts && warmOpts.keep) setTimeout(function () { window.flCaptchaWarm(warmOpts); }, 0);
  }
})();
