/* ============================================================
 * Supabase client — shared by /signin, /signup, /welcome.
 *
 * The publishable key is *designed* to ship in client JS — security
 * comes from Supabase's row-level security policies, not from hiding
 * the key. Do not put the `sb_secret_*` key in this file or any
 * client-facing JS; that one lives in private notes only.
 *
 * SDK is SELF-HOSTED at js/vendor/supabase-js-2.45.0.js (the official UMD
 * bundle wrapped as an ES module). Previously loaded from the esm.sh CDN at
 * runtime, but a CDN hiccup (ERR_CONNECTION_CLOSED) then took down auth / Pro
 * for everyone — so the SDK now ships with the app, no runtime CDN dependency.
 * To bump: re-download dist/umd/supabase.js for the new version, re-append the
 * ESM shim, and update this path. Pinned deliberately.
 * ============================================================ */
// ?v bumped on every vendor-bundle edit (e.g. the auto-publicPath patch) so
// returning browsers refetch the patched file instead of a stale cached copy —
// the bare path is not stamped by scripts/stamp-cache.sh.
// A full localStorage makes the SDK decide, once and for good, that there's no storage: the session reads as gone (6 Nov).
// So room first (flMakeBootRoom, js/db.js; only the app page has it), then the SDK loads: this import can't be a static one.
if (typeof window !== 'undefined' && typeof window.flMakeBootRoom === 'function') {
  try { await Promise.race([window.flMakeBootRoom(), new Promise(r => setTimeout(r, 3000))]); } catch (_) {}
}
const { createClient } = await import('/js/vendor/supabase-js-2.45.0.js?v=2');

// Which database this address uses: the ONE list (js/db-hosts.js, docs/team/HOSTNAME_SEAM_DESIGN.md).
// localhost:60000 → production; staging.lab.formvix.com → the test project; localhost → production,
// or the test project while the dev override (localStorage fv_dev_supabase) is set. Every page that
// uses this file loads js/db-hosts.js first as a plain, cache-stamped script (test/db-hosts.test.js).
const _db = window.FL_DB;
if (!_db) throw new Error('[TTLab] js/db-hosts.js must load before js/supabase.js');
if (_db.name !== 'production') console.warn('[TTLab] database for this address:', _db.name, _db.url);

export const SUPABASE_URL = _db.url;
export const SUPABASE_PUBLISHABLE_KEY = _db.key;

// ---- Never wait forever (2026-09-30) ---------------------------------------
// Every Supabase request gets its token through auth.getSession(), which takes
// an exclusive Web Lock — shared by EVERY TTLab tab on this machine — with NO
// time limit, and fetch has no timeout either. When a tab comes back from sleep
// or a long idle, supabase-js refreshes the token over the network INSIDE that
// lock. If that refresh hangs (a socket that died during sleep), or a frozen
// background tab is holding the lock, every request in the app waits forever
// without failing: nothing reads as "signed out", sync silently stops, and a
// workspace switch never starts. Only a reload recovered it (the report: a
// member idle in a teammate's workspace could not switch anywhere, even home,
// until signing out and back in). So: requests time out, and the lock is
// waited for at most LOCK_WAIT_MS, then taken over from whoever is stuck on it.
const LOCK_WAIT_MS = 15000;
const REST_TIMEOUT_MS = 90000;   // generous: a full-table page on a throttled link
const AUTH_TIMEOUT_MS = 20000;   // token refresh; supabase-js retries network failures itself

function _lockTimeoutError(name) {
  const e = new Error(`Auth lock "${name}" not acquired in time`);
  e.isAcquireTimeout = true;       // what supabase-js checks to skip a busy auto-refresh tick
  return e;
}
// Same contract as supabase-js's own navigatorLock(name, acquireTimeout, fn):
// 0 = only if free right now, >0 = wait that long, -1 = wait forever. -1 is
// capped at LOCK_WAIT_MS, after which the lock is STOLEN — the stuck holder
// keeps running but no longer blocks anyone.
async function boundedAuthLock(name, acquireTimeout, fn) {
  const locks = (typeof navigator !== 'undefined') ? navigator.locks : null;
  if (!locks || typeof locks.request !== 'function') return fn();
  if (acquireTimeout === 0) {
    return locks.request(name, { mode: 'exclusive', ifAvailable: true }, async (lock) => {
      if (!lock) throw _lockTimeoutError(name);
      return fn();
    });
  }
  const wait = acquireTimeout > 0 ? acquireTimeout : LOCK_WAIT_MS;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), wait);
  try {
    return await locks.request(name, { mode: 'exclusive', signal: ctrl.signal }, async () => { clearTimeout(timer); return fn(); });
  } catch (e) {
    clearTimeout(timer);
    if (!(e && e.name === 'AbortError' && ctrl.signal.aborted)) throw e;
    if (acquireTimeout > 0) throw _lockTimeoutError(name);
    console.warn(`[TTLab] auth lock "${name}" held for over ${LOCK_WAIT_MS / 1000}s (a hung token refresh, or a frozen tab) — taking it over`);
    try { (window.__flAuthStalls = window.__flAuthStalls || []).push({ at: new Date().toISOString(), lock: name }); } catch (_) {}
    return locks.request(name, { mode: 'exclusive', steal: true }, async () => fn());
  }
}

// A time limit on REST + auth requests. Storage (uploads) and Edge Functions
// keep none — a large file on a slow link is legitimately slow.
function timedFetch(input, init) {
  const url = String((input && input.url) || input || '');
  if (url.indexOf('/functions/v1/') >= 0 && typeof window !== 'undefined' && window.FL_I18N && typeof window.FL_I18N.edgeFetch === 'function') {
    return window.FL_I18N.edgeFetch(input, init);
  }
  const limit = url.indexOf('/rest/v1/') >= 0 ? REST_TIMEOUT_MS : url.indexOf('/auth/v1/') >= 0 ? AUTH_TIMEOUT_MS : 0;
  if (!limit || typeof AbortController === 'undefined') return fetch(input, init);
  const ctrl = new AbortController();
  const outer = init && init.signal;
  if (outer) {
    if (outer.aborted) ctrl.abort(outer.reason);
    else outer.addEventListener('abort', () => ctrl.abort(outer.reason), { once: true });
  }
  const timer = setTimeout(() => {
    let why; try { why = new DOMException(`TTLab request timed out after ${limit / 1000}s`, 'TimeoutError'); } catch (_) { why = new Error('TTLab request timed out'); }
    ctrl.abort(why);
  }, limit);
  return fetch(input, { ...(init || {}), signal: ctrl.signal }).finally(() => clearTimeout(timer));
}

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  global: { fetch: timedFetch },
  auth: {
    // Keep the session in localStorage and auto-refresh — default, but
    // pinned here so a future SDK version change can't quietly flip it.
    persistSession: true,
    autoRefreshToken: true,
    // Parse auth tokens from the URL hash on page load. Needed for the
    // /welcome page to pick up the session that Supabase appends to the
    // redirect URL after a user clicks the email-confirmation link.
    detectSessionInUrl: true,
  },
});
// supabase-js 2.45 does not forward an `auth.lock` option to the auth client
// (its _initSupabaseAuthClient passes a fixed list without it), but the client
// reads `this.lock` on every acquire — so set it here. Only boot's one-time
// initialize() ran under the default lock.
supabase.auth.lock = boundedAuthLock;

// ---- a sign-out that didn't reach the server is finished later (Dan, 14 Dec) ----
// "+22 other devices": sign-ins this browser had ended stayed alive on the server. supabase-js 2.45 RETURNS an error
// from signOut instead of throwing (an expired token it couldn't renew, Safari waking with no network yet), and every
// caller here ignored it: the person was signed out on this device while Supabase kept the session for good. Now a
// failed sign-out keeps the token in a short list, and the next time TTLab is online in this browser it ends it.
const FL_PENDING_LOGOUT = 'formlab_pending_logout';
function _flPendingRead() { try { const a = JSON.parse(localStorage.getItem(FL_PENDING_LOGOUT) || '[]'); return Array.isArray(a) ? a : []; } catch (_) { return []; } }
function _flPendingWrite(a) { try { if (a.length) localStorage.setItem(FL_PENDING_LOGOUT, JSON.stringify(a.slice(-20))); else localStorage.removeItem(FL_PENDING_LOGOUT); } catch (_) {} }
const _flRawSignOut = supabase.auth.signOut.bind(supabase.auth);
supabase.auth.signOut = async function (opts) {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(supabase.auth.storageKey) || 'null'); } catch (_) {}
  let res;
  try { res = await _flRawSignOut(opts); } catch (e) { res = { error: e }; }
  const ended = !(res && res.error);
  if (!ended && saved && saved.refresh_token && !(opts && opts.scope === 'others')) {
    const list = _flPendingRead().filter((t) => t.refresh_token !== saved.refresh_token);
    list.push({ access_token: saved.access_token, refresh_token: saved.refresh_token, at: Date.now() });
    _flPendingWrite(list);
  }
  return res;
};
// Ends what's on the list through a throwaway client (its own storage, never this page's session). A token the server
// no longer knows is already ended: dropped. A network failure keeps it for next time. Entries over 30 days go.
let _flDraining = false;
async function flDrainPendingLogouts() {
  if (_flDraining || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
  let list = _flPendingRead().filter((t) => t && t.refresh_token && Date.now() - (t.at || 0) < 30 * 86400000);
  if (!list.length) { _flPendingWrite([]); return; }
  _flDraining = true;
  try {
    const probe = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, { global: { fetch: timedFetch },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'formlab_logout_probe' } });
    const keep = [];
    for (const t of list) {
      try {
        const r = await probe.auth.setSession({ access_token: t.access_token, refresh_token: t.refresh_token });
        if (r.error) { if (/fetch|network|load failed|timed? ?out|abort/i.test(String(r.error.message || r.error.name || ''))) keep.push(t); continue; }
        const o = await _flRawSignOutOf(probe);
        if (o && o.error) keep.push(t);
      } catch (_) { keep.push(t); }
    }
    _flPendingWrite(keep);
  } finally { _flDraining = false; }
}
function _flRawSignOutOf(client) { return client.auth.signOut({ scope: 'local' }); }
if (typeof window !== 'undefined') {
  setTimeout(flDrainPendingLogouts, 5000);   // after boot, not in its way
  window.addEventListener('online', () => setTimeout(flDrainPendingLogouts, 2000));
}


/* Routing-hint cookie matching the existing /signin "Continue to Free"
 * pattern. Set after a successful Pro signin so the app shell at /
 * knows to load the Pro surface (the cookie is a JS-readable hint,
 * not the auth credential — the credential is the Supabase session
 * in localStorage). 30-day expiry. */
export function setProTierCookie() {
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `fv_tier=pro; Max-Age=2592000; Path=/; SameSite=Lax${secure}`;
}

/* One-shot "I was just validated" handshake key.
 *
 * The app shell (/) bounces every Pro load through /signin to
 * re-validate the session. /signin sets this sessionStorage flag
 * immediately before redirecting back to /, and the shell's
 * bootstrap consumes (deletes) it on arrival. Without the flag the
 * shell bounces straight back to /signin — so the flag is what
 * breaks the /  ⇄  /signin loop. sessionStorage (not localStorage)
 * so it's scoped to the tab and never outlives the session. */
export const VALIDATED_KEY = 'fv_validated';

/* Authenticated hand-off to the app shell. Sets the Pro routing
 * cookie + the one-shot validated flag, then redirects to
 *   /?id=<supabase user id>
 * The user id is a stable UUID — an identifier, not a credential —
 * so it's safe to surface in the URL. The actual session token
 * stays in localStorage and is never put in the URL. */
export function gotoAppAuthed(userId) {
  setProTierCookie();
  // A real sign-in ends any earlier "Continue to TTLab Free" choice on this
  // browser, so the index.html bootstrap goes back to routing it to sign-in if
  // this session later lapses. See fv_prefer_free in signin/index.html.
  try { localStorage.removeItem('fv_prefer_free'); } catch (_) {}
  // Mark that this browser has a confirmed Pro session so the app bootstrap can
  // BOOT DIRECTLY next load (skip this /signin re-validation round-trip).
  // Cleared on sign-out / unrecoverable session; pro/index.js refreshes the
  // session in the background regardless. Also set the same-session allow flag.
  try { localStorage.setItem('fv_has_session', '1'); } catch (_) {}
  // Stamp WHICH account this boot-direct marker belongs to. On the next direct
  // boot, pro/index.js compares this to the live session's user id and bounces
  // to /signin if they differ — so a DIFFERENT account signed in on the same
  // origin (e.g. an /admin login) can't ride the stale marker into the Pro shell.
  try { if (userId) localStorage.setItem('fv_session_uid', userId); } catch (_) {}
  try { sessionStorage.setItem('fv_session_allow', '1'); } catch (_) {}
  // Reset the Pro ABSENCE clock on a genuine credential sign-in.
  //
  // pro/index.js enforces a 7-day absence ceiling on remembered sessions: on
  // every Pro boot it reads `formlab_pro_last_activity`, and a stamp older than
  // 7 days signs the user out immediately. Nothing outside that file ever wrote
  // the key — so the stamp survived sign-out and outlived the session it
  // described. Anyone returning to a device after more than a week typed their
  // password, watched the splash paint, and was signed straight back out by an
  // absence recorded before they authenticated (BUG-008). Phone-shaped in
  // practice only because a phone is the device you go a week without opening.
  //
  // Gated on `fv_fresh_login` — set ONLY on a real credential submit (password
  // or post-recovery), never on the silent resume path — so this cannot weaken
  // the rule: a resumed session still carries its true absence. Someone who has
  // just proven who they are has no absence to answer for.
  try {
    if (sessionStorage.getItem('fv_fresh_login') === '1') {
      localStorage.setItem('formlab_pro_last_activity', String(Date.now()));
      if (userId) localStorage.setItem('formlab_pw_at:' + userId, String(Date.now()));   // the password's year starts again (Dan, 14 Dec)
      // PW1-g: and a lock left over from before this sign-in. Someone who has just typed the password
      // shouldn't be asked for it again. Silent resumes never reach here, so they stay locked.
      const lock = JSON.parse(localStorage.getItem('formlab_pro_lock') || 'null');
      if (lock && lock.locked) { delete lock.locked; localStorage.setItem('formlab_pro_lock', JSON.stringify(lock)); }
    }
  } catch (_) {}
  let stored = false;
  try { sessionStorage.setItem(VALIDATED_KEY, '1'); stored = true; } catch (_) { /* private mode */ }
  const id = encodeURIComponent(userId || '');
  // If sessionStorage is unavailable the shell can't read the validated
  // flag and would bounce straight back here — infinite loop. Pass a
  // one-shot `nv=1` URL marker as a fallback so the shell lets us in.
  const nv = stored ? '' : '&nv=1';
  // After a timeout sign-out, the same account lands back on the page it was on (Dan, 14 Dec). Only an app route.
  let back = '';
  try {
    const n = JSON.parse(localStorage.getItem('fv_signout_notice') || 'null');
    localStorage.removeItem('fv_signout_notice');
    if (n && n.uid && n.uid === userId && /^#[A-Za-z0-9/_\-=&.%:]{1,300}$/.test(n.hash || '')) back = n.hash;
    // Or parked by the app with the session still good (Dan, 15 Dec): same page, same account only.
    const p = JSON.parse(localStorage.getItem('fv_parked') || 'null');
    localStorage.removeItem('fv_parked');
    if (!back && p && p.uid && p.uid === userId && /^#[A-Za-z0-9/_\-=&.%:]{1,300}$/.test(p.hash || '')) back = p.hash;
  } catch (_) {}
  location.replace(`/?id=${id}${nv}${back}`);
}

/* Phase 3 — stamp this account's FIRST-TOUCH marketing source onto its tenant.
 * Called right after sign-in with the fresh session's access token. Raw fetch
 * with keepalive:true so it SURVIVES the gotoAppAuthed() redirect that follows
 * (a supabase-js .rpc() would be aborted by the navigation). Idempotent
 * server-side (set_tenant_acquisition writes only when acquisition is still null
 * → first touch wins, so calling on every sign-in is harmless). No fv_first_touch
 * (older visitor / typed URL before Phase 3) → no-op. Best-effort; never throws —
 * attribution must never block or slow the sign-in hand-off. */
export function flStampAcquisition(accessToken) {
  try {
    const raw = localStorage.getItem('fv_first_touch');
    if (!raw || !accessToken) return;
    fetch(`${SUPABASE_URL}/rest/v1/rpc/set_tenant_acquisition`, {
      method: 'POST',
      keepalive: true,
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ p_acq: JSON.parse(raw) })
    }).catch(() => {});
  } catch (_) { /* attribution is best-effort */ }
}
