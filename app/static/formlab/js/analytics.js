// Tiny first-party funnel tracker. Fire-and-forget events into the Supabase
// `events` table (see migration 0053). NO email, NO IP — just an allow-listed
// event name + an anonymous session id (localStorage fv_sid) + referrer/UTM.
// Used to measure the funnel Cloudflare can't see (guest "Continue to Free",
// checkout clicks) without any PII. ONE deliberate identity hook: while SIGNED
// IN, events also carry props.uid = the Supabase user UUID (read from
// fv_session_uid, which the auth hand-off sets and sign-out removes) so /admin
// can show WHO did an action. The UUID is an identifier, not a credential, and
// email is still never stored — /admin translates the UUID → email client-side
// against the accounts list. Anonymous marketing/guest events carry no uid.
//
// Classic script (not a module) on purpose: it defines window.flTrack
// synchronously so both the /signin ES module and the non-module Pro IIFE can
// call it. The database and its publishable key come from js/db-hosts.js, which
// every page loads before this file.
(function () {
  // This address's database (js/db-hosts.js, loaded first): staging's events stay on the test project.
  // Without the list (a page that forgot it) nothing is sent rather than anything breaking.
  var URL = window.FL_DB ? window.FL_DB.url : null;
  var KEY = window.FL_DB ? window.FL_DB.key : null;

  // ── Consent (formvix-site docs/EU-ANALYTICS-PLAN.md, Phase 2, 2026-12-10) ─────────────────
  // The same rules as localhost:60000 (js/main.js there): usage analytics (events, fv_sid, fv_mkt_sid,
  // fv_first_touch, fv_geo, fv_once:*, fv_act_*, fv_demo_*, sessionStorage fv_orig_ref) runs only when
  // allowed. A saved choice (fv_consent) wins; a link from localhost:60000 carries the visitor's choice there
  // (&pc, &pa, &pm = Performance, Analytics, Marketing as 1|0; &ms= only with Performance and Marketing on) and
  // is saved here; otherwise ON outside the EU/EEA, UK and CH, OFF inside, OFF with Global Privacy Control or an
  // unknown region. Until the region is known events wait (at most 1.5 s), then send or drop. fv_consent is a
  // strictly necessary setting.
  // Three categories since 2026-12-21 (Dan), as on localhost:60000: Performance = visits and the sign-in/checkout
  // funnel, and every stored id (fv_sid, fv_first_touch, fv_geo, fv_once:*); Analytics = what is used inside
  // TTLab (ANA_EVENTS below; sent without a session id when Performance is off); Marketing = linking the
  // localhost:60000 visit to the account (fv_mkt_sid), and usage-based emails. A v1 choice {on, link} reads as
  // perf = ana = on, mkt = on && link.
  var FL_CONSENT_V = 2;
  var CONSENT_REGION = ('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE ' +
    'IS LI NO GB CH GF GP MQ RE YT MF AX GI GG JE IM').split(' ');
  var C = { region: null, country: null, choice: null, allowed: false, ana: false, mkt: false, link: false, ready: false, _wait: [] };
  try { C.choice = JSON.parse(localStorage.getItem('fv_consent') || 'null'); } catch (_) {}
  try {
    var _pq = new URLSearchParams(location.search), _pc = _pq.get('pc'), _pa = _pq.get('pa'), _pm = _pq.get('pm');
    if (_pc === '1' || _pc === '0') {
      // A link from before the categories carries &pc only: Analytics follows it, Marketing follows &ms.
      C.choice = { v: FL_CONSENT_V, perf: _pc === '1',
        ana: _pa === '1' || _pa === '0' ? _pa === '1' : _pc === '1',
        mkt: _pm === '1' || _pm === '0' ? _pm === '1' : _pc === '1' && !!_pq.get('ms'),
        ts: new Date().toISOString(), src: 'formvix' };
      localStorage.setItem('fv_consent', JSON.stringify(C.choice));
    }
  } catch (_) {}
  function clearAnalytics() {
    try {
      ['fv_sid', 'fv_mkt_sid', 'fv_first_touch', 'fv_geo'].forEach(function (k) { localStorage.removeItem(k); });
      for (var i = localStorage.length - 1; i >= 0; i--) {
        var k = localStorage.key(i);
        if (k && (k.indexOf('fv_once:') === 0 || k.indexOf('fv_act_') === 0 || k.indexOf('fv_demo_') === 0)) localStorage.removeItem(k);
      }
      sessionStorage.removeItem('fv_orig_ref');
    } catch (_) {}
  }
  function cats(c) {
    if (!c) { var d = C.region === 'us'; return { perf: d, ana: d, mkt: d }; }
    if (c.v >= 2) return { perf: !!c.perf, ana: !!c.ana, mkt: !!c.mkt };
    return { perf: !!c.on, ana: !!c.on, mkt: !!c.on && c.link !== false };
  }
  function decide() {
    var k = cats(C.choice);
    C.allowed = k.perf; C.ana = k.ana; C.mkt = k.mkt;   // allowed = Performance (it owns the stored ids)
    C.link = k.perf && k.mkt;
    if (!C.allowed) clearAnalytics();
    else if (!C.link) { try { localStorage.removeItem('fv_mkt_sid'); } catch (_) {} }
  }
  function ready(fn) { if (C.ready) fn(); else C._wait.push(fn); }
  window.flConsent = C;
  window.flConsentReady = ready;
  // Save a choice (Settings): k = { perf, ana, mkt }.
  window.flConsentSet = function (k, src) {
    C.choice = { v: FL_CONSENT_V, perf: !!k.perf, ana: !!k.ana, mkt: !!k.mkt, ts: new Date().toISOString(), src: src || 'settings' };
    try { localStorage.setItem('fv_consent', JSON.stringify(C.choice)); } catch (_) {}
    decide();
    sendConsent(C.choice);
  };
  // The choice itself, recorded once (migration 0279): anonymous, no session or user id, so it can't be tied to a
  // person or their other events. Sent whatever the choice is: it is the record of the choice, not usage analytics.
  function sendConsent(ch) {
    try {
      if (!URL || !ch) return;
      var k = cats(ch);
      var pr = { perf: k.perf, ana: k.ana, mkt: k.mkt, on: k.perf, link: k.perf && k.mkt, src: ch.src || 'settings', region: C.region || 'unknown', v: ch.v, site: 'lab' };
      try { if (localStorage.getItem('fl_internal') === '1' || /^(localhost|127\.|192\.168\.)/.test(location.hostname)) pr.internal = true; } catch (_) {}
      fetch(URL + '/rest/v1/events', {
        method: 'POST', keepalive: true,
        headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        // Named by the answer (migration 0289): all on = _yes, all off = _no, anything else = _some.
        body: JSON.stringify({ name: k.perf && k.ana && k.mkt ? 'consent_set_yes' : !k.perf && !k.ana && !k.mkt ? 'consent_set_no' : 'consent_set_some', session_id: null, path: location.pathname, referrer: null, country: C.country || null, props: pr })
      }).catch(function () {});
    } catch (_) {}
  }
  (function () {
    var forced = null;
    try { forced = new URLSearchParams(location.search).get('region'); } catch (_) {}
    function done(region, country) {
      if (C.ready) return;
      C.region = region; C.country = country || null; C.ready = true;
      decide();
      if (C.allowed && country) { try { localStorage.setItem('fv_geo', country); } catch (_) {} }
      C._wait.splice(0).forEach(function (fn) { try { fn(); } catch (_) {} });
    }
    if (forced === 'eu' || forced === 'us' || forced === 'gpc' || forced === 'unknown') { done(forced, forced === 'us' ? 'US' : forced === 'eu' ? 'DE' : null); return; }
    try { if (navigator.globalPrivacyControl === true) { done('gpc', null); return; } } catch (_) {}
    var to = setTimeout(function () { done('unknown', null); }, 1500);
    try {
      fetch('/cdn-cgi/trace', { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.text() : ''; })
        .then(function (t) {
          clearTimeout(to);
          var m = /(?:^|\n)loc=([A-Z]{2})/.exec(t || '');
          if (!m) done('unknown', null); else done(CONSENT_REGION.indexOf(m[1]) === -1 ? 'us' : 'eu', m[1]);
        })
        .catch(function () { clearTimeout(to); done('unknown', null); });
    } catch (_) { clearTimeout(to); done('unknown', null); }
  })();

  // Must match the allow-list in the RLS insert policy (latest: migration 0102).
  // A name missing HERE is dropped before sending; a name missing from the POLICY
  // is rejected by RLS and the keepalive fetch swallows it. Both are silent, and
  // both had happened — test/events-allowlist.test.js now fails CI on either.
  var ALLOWED = {
    signin_viewed: 1, free_chosen: 1, signin_success: 1,
    signup_started: 1, upgrade_cta_clicked: 1, pro_checkout_clicked: 1,
    // ACTIVATION milestones — did a signed-in user actually DO the core jobs?
    // (acquisition ≠ activation; these are what predicts conversion.)
    activated_formula: 1, activated_batch: 1, activated_test: 1,
    activated_ingredient: 1, activated_doe: 1,
    // DESIGN SPACE VIEWER — a Free acquisition/engagement feature. `_opened`
    // carries {source: dashboard|formulations|tab} so we see which entry point
    // works; `_gap_to_doe` is the key value action (map → DOE, the Free→Pro funnel).
    design_space_opened: 1, design_space_gap_to_doe: 1,
    // DEMO ENGAGEMENT — a visitor loaded a sample dataset (Showcase, Large DOE …),
    // carries {key}. The soft middle of the funnel: "engaged with the product"
    // (weaker than activated_*, much stronger than a bounce). Once/browser/key.
    demo_loaded: 1,
    // NUDGE IMPRESSION — an in-app conversion prompt was shown (props.nudge =
    // 'account_capture' | 'pro_backup' | 'meter_used' | 'meter_exhausted', the last two with {feature}; the Pro-preview nudges were retired). The DENOMINATOR for the nudge: pair it
    // with signup_started{source:'account_nudge'} / upgrade_cta_clicked{source:
    // 'backup_nudge'} to read shown→acted conversion. Fired once per browser.
    nudge_shown: 1,
    // SESSION LIFECYCLE — why a session ended (see flSignout below).
    signed_out: 1,
    // PAYWALL ROUTING — which way /prowall/ sent an unpaid signed-in account
    // (props.route = free | lapsed | upgrade). The never-paid vs lapsed split is
    // the hinge of the Free/Pro funnel and is invisible otherwise: the pageview
    // records location.pathname only, so it cannot see ?upgrade=1. Migration 0098.
    prowall_route: 1,
    // (PRO GATES pilot retired 2026-09-29, migration 0102: the gates work, and
    // every gate's upsell still records upgrade_cta_clicked{source:'gate:<key>'},
    // which is the one gate signal that matters. The Pro-preview nudges went too.)
    // FEEDBACK PROMPTS — props.source = sidebar | gate:<featureKey> | win:<jobs>.
    // shown → opened → sent, per source, says which ask actually gets answers.
    feedback_prompt_shown: 1, feedback_opened: 1, feedback_sent: 1,
    // GUIDED FIRST FORMULA (js/onboarding.js) — started / finished all four steps.
    onboarding_guide_start: 1, onboarding_guide_done: 1,
    // FORMLAB TOUR (/tour, js/tour.js). Every event from inside the Tour also
    // carries props.tour = true, so Tour traffic never mixes with real usage.
    tour_opened: 1, tour_step: 1, tour_chapter_done: 1, tour_exit: 1,
    // PAGEVIEW — once per page per local day (tagged landings once per link per day), host in props. Lets the admin
    // split marketing (localhost:60000) vs app (localhost:60000) traffic, incl. app
    // visits that never touch the sign-in funnel.
    site_viewed: 1,
    // CONSENT — a privacy choice (Settings › Privacy). Sent by sendConsent, anonymous, never through flTrack.
    // Named by the answer since migration 0289; consent_set is the older name.
    consent_set: 1, consent_set_yes: 1, consent_set_no: 1, consent_set_some: 1
  };

  // Analytics (what is used inside TTLab); every other event is Performance (visits and the funnel).
  var ANA_EVENTS = {
    activated_formula: 1, activated_batch: 1, activated_test: 1, activated_ingredient: 1, activated_doe: 1,
    design_space_opened: 1, design_space_gap_to_doe: 1, demo_loaded: 1, nudge_shown: 1,
    feedback_prompt_shown: 1, feedback_opened: 1, feedback_sent: 1,
    onboarding_guide_start: 1, onboarding_guide_done: 1,
    tour_opened: 1, tour_step: 1, tour_chapter_done: 1, tour_exit: 1
  };

  function sid() {
    if (!C.allowed) return null;
    try {
      var k = 'fv_sid', s = localStorage.getItem(k);
      if (!s) {
        s = (window.crypto && crypto.randomUUID)
          ? crypto.randomUUID()
          : (Date.now() + '-' + Math.random().toString(16).slice(2));
        localStorage.setItem(k, s);
      }
      return s;
    } catch (_) { return null; }
  }

  function utm() {
    try {
      var p = new URLSearchParams(location.search);
      return { s: p.get('utm_source'), m: p.get('utm_medium'), c: p.get('utm_campaign') };
    } catch (_) { return {}; }
  }

  // TRUE referrer. The /free/ shim redirects to / with location.replace(), which
  // makes document.referrer the /free/ URL itself — so a shared link like
  // /free/?trk=… (e.g. a LinkedIn comment) arrives looking like a SELF-REFERRAL
  // and gets mis-filed as internal traffic. free/index.html stashes the real
  // referrer (fv_orig_ref) right before redirecting; prefer it whenever the
  // observed referrer IS our own /free/ shim. Not consumed: the SPA never changes
  // document.referrer, so every event this session attributes to the true source.
  function realReferrer() {
    var r = '';
    try { r = document.referrer || ''; } catch (_) {}
    try {
      if (r.indexOf(location.origin + '/free') === 0) {
        var o = C.allowed ? sessionStorage.getItem('fv_orig_ref') : null;
        if (o) return o;
      }
    } catch (_) {}
    return r || null;
  }

  // Marketing→app stitch (Phase 2): the marketing site passes its session id as
  // ?ms=… on the CTA link. Persist it (first-touch) so EVERY app event of this
  // marketing-referred visitor carries mkt_sid — letting /admin stitch the full
  // journey (marketing visit → landed → chose free → activated → checkout) back
  // to the source. Anonymous (an opaque id, no PII).
  // PRERENDER GUARD. Chrome speculatively PRERENDERS the page it thinks you'll open
  // next (notably, Google Search prerenders its top result). A prerendered page is
  // fully loaded and its scripts RUN, in a hidden background tab, for a visit the
  // user may never make. Firing there records a pageview nobody made — and worse,
  // would stamp a NULL first-touch that then permanently "wins" over the real one
  // when they later arrive via a tagged marketing link.
  // So defer everything that RECORDS or ATTRIBUTES until the page is ACTIVATED (the
  // user really navigated here). Never activated → never fired, which is correct.
  // Synchronous no-op on a normal load (document.prerendering is false).
  function whenActivated(fn) {
    try {
      if (document.prerendering) {
        document.addEventListener('prerenderingchange', function () { try { fn(); } catch (_) {} }, { once: true });
        return;
      }
    } catch (_) {}
    try { fn(); } catch (_) {}
  }

  function captureMktSid() {
    if (!C.link) return;
    try {
      var m = new URLSearchParams(location.search).get('ms');
      if (m && !localStorage.getItem('fv_mkt_sid')) localStorage.setItem('fv_mkt_sid', m.slice(0, 64));
    } catch (_) {}
  }
  function mktSid() { try { return localStorage.getItem('fv_mkt_sid') || null; } catch (_) { return null; } }

  // First-touch attribution (Phase 3): the FIRST time this browser loads ANY lab
  // page, snapshot where the visitor came from — utm_source (a localhost:60000 link →
  // 'formvix'), campaign, the stitched marketing session (mkt_sid), and
  // referrer/landing. Kept once (first touch wins). Right after this visitor
  // signs up, the app stamps it onto their account (tenants.acquisition, via
  // supabase.js flStampAcquisition) so /admin can attribute PAYING customers to a
  // source — not just count anonymous funnel steps. Anonymous until they sign in.
  function captureFirstTouch() {
    if (!C.allowed) return;
    try {
      if (localStorage.getItem('fv_first_touch')) return;
      var p = new URLSearchParams(location.search);
      localStorage.setItem('fv_first_touch', JSON.stringify({
        source:   p.get('utm_source')   || null,
        medium:   p.get('utm_medium')   || null,
        campaign: p.get('utm_campaign') || null,
        mkt_sid:  mktSid(),
        referrer: (realReferrer() || '').slice(0, 300) || null,
        landing:  (location.pathname || '').slice(0, 200) || null,
        ts:       new Date().toISOString()
      }));
    } catch (_) {}
  }
  // Stitch + first-touch only once the visit is REAL (see whenActivated). Order
  // matters: captureMktSid must run first — captureFirstTouch reads mktSid().
  whenActivated(function () { ready(function () { captureMktSid(); captureFirstTouch(); }); });

  // Visitor country (2-letter ISO). Cloudflare serves /cdn-cgi/trace on our own
  // origin with a `loc=XX` line, so the browser can read its own country without
  // any 3rd-party geo call. `country()` reads a cached value synchronously (so the
  // event POST stays sync + keepalive-safe); the pageview block below warms that
  // cache BEFORE firing site_viewed, so even a first/single load is geo-tagged —
  // and later events (activation/checkout) read the warm cache. (Empty
  // off-Cloudflare, e.g. localhost — fine.)
  function country() { if (!C.allowed) return null; try { return C.country || localStorage.getItem('fv_geo') || null; } catch (_) { return null; } }

  // Internal/dev traffic — tagged props.internal=true so /admin can drop it from
  // analytics server-side (migration 0068). An event is internal when it's a local
  // dev host, OR this browser has been marked internal because a dev-team member
  // signed in on it (flMarkInternalIfDev, called from the sign-in flow). The mark
  // is sticky, so a dev's later guest/free events are excluded too.
  var DEV_EMAILS = { "juliu1980@gmail.com": 1, "danaustinliu@gmail.com": 1, "liumenghao54@gmail.com": 1, "tanliangrui55@gmail.com": 1 };
  // URL switch: ?internal=1 marks THIS browser as internal, ?internal=0 clears it.
  // Without it the only ways in are localhost or signing in with a dev address
  // (flMarkInternalIfDev), so a profile you never sign in on, a private window or
  // a phone keeps counting your own visits as real traffic. Applied here, at load,
  // BEFORE the pageview fires, so the very load that carries the switch is already
  // tagged. Harmless that it is public: it only drops that browser's own events
  // from /admin's default view, and cannot touch anyone else's data.
  try {
    var _iSw = new URLSearchParams(location.search).get('internal');
    if (_iSw === '1') localStorage.setItem('fl_internal', '1');
    else if (_iSw === '0') localStorage.removeItem('fl_internal');
  } catch (_) {}

  function isInternal() {
    try {
      var h = location.hostname;
      if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || /\.local$/.test(h) || /\.localhost$/.test(h)) return true;
      return localStorage.getItem('fl_internal') === '1';
    } catch (_) { return false; }
  }
  window.flMarkInternalIfDev = function (email) {
    try { if (email && DEV_EMAILS[String(email).trim().toLowerCase()]) localStorage.setItem('fl_internal', '1'); } catch (_) {}
  };

  // Bot/crawler detection — a search crawler (Googlebot etc.) renders JS and fires
  // this beacon just like a human, so indexing sweeps inflate pageview counts.
  // Tag props.bot=true (NOT dropped — /admin filters bots by default, migration
  // 0079, but can show them as an SEO/crawl signal). UA-based: catches the honest
  // crawlers, which is the bulk of what shows up.
  var BOT_RE = /bot|crawl|spider|slurp|mediapartners|googlebot|bingbot|yandex|baidu|duckduckbot|facebookexternalhit|ia_archiver|semrush|ahrefs|mj12bot|dotbot|petalbot|bytespider|gptbot|headless|phantom|puppeteer|playwright|lighthouse/i;
  function isBot() { try { return BOT_RE.test(navigator.userAgent || ''); } catch (_) { return false; } }

  // track(name, props?) — silently no-ops on any error; NEVER blocks the caller
  // (no await). keepalive lets the POST survive the navigation that usually
  // follows these events (location.replace to the app, checkout redirect, …).
  window.flTrack = function (name, props) {
    // Before the region is known, wait (the same call, a moment later); without consent, drop it.
    if (!C.ready) { if (C._wait.length < 60) { var _a = arguments; C._wait.push(function () { window.flTrack.apply(null, _a); }); } return; }
    if (!(ANA_EVENTS[name] ? C.ana : C.allowed)) return;
    try {
      if (!ALLOWED[name]) return;
      var u = utm();
      // Explicit site marker (so the admin classifies app vs marketing without
      // guessing the hostname) + an internal flag for dev/localhost traffic.
      var pr = Object.assign({}, props || {}, { site: 'lab' });
      if (isInternal()) pr.internal = true;
      if (isBot()) pr.bot = true;
      if (window.__flTour) pr.tour = true;   // TTLab Tour (/tour): never mix with real usage
      var _ms = mktSid(); if (_ms) pr.mkt_sid = _ms;   // stitch this event to the marketing session
      // While signed in, attribute the event to the user (UUID only — never
      // email). fv_session_uid is set on the authed hand-off and removed on
      // sign-out, so this is present only for a live signed-in session and never
      // lingers into a signed-out or guest one. /admin resolves it to an email.
      try { var _uid = localStorage.getItem('fv_session_uid'); if (_uid) pr.uid = _uid; } catch (_) {}
      var body = JSON.stringify({
        name: name,
        session_id: sid(),
        path: location.pathname,
        referrer: realReferrer(),   // /free/-shim self-referral → the true source
        utm_source: u.s || null,
        utm_medium: u.m || null,
        utm_campaign: u.c || null,
        country: country(),
        props: pr
      });
      if (!URL) return;   // no database list on this page (js/db-hosts.js)
      fetch(URL + '/rest/v1/events', {
        method: 'POST',
        keepalive: true,
        headers: {
          apikey: KEY,
          Authorization: 'Bearer ' + KEY,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal'
        },
        body: body
      }).catch(function () {});
    } catch (_) { /* analytics must never break the app */ }
  };

  // flTrackOnce(name, props, opts) — fire at most ONCE per browser (opts.per
  // 'ever', the default) or once per LOCAL day (opts.per 'day'), keyed by opts.key
  // (default: the event name). Returns true when it fired.
  // WHY (2026-09-29 events audit): TTLab should mostly record FIRST-TIME events.
  // Streams that re-fired on every render, open or reload (pageviews, gate
  // impressions, Design Space opens, nudges) buried the milestones and made the
  // admin read repeats as reach. Once-per-browser keeps "did this visitor ever
  // do X"; once-per-day keeps a daily-active signal. Local day, not UTC: a UTC
  // date rolls over at 7pm Central (see the admin-utc-day-buckets memory).
  function _localDay() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }
  window.flTrackOnce = function (name, props, opts) {
    if (!C.ready) { var _a = arguments; ready(function () { window.flTrackOnce.apply(null, _a); }); return true; }
    if (!C.allowed) return false;
    try {
      opts = opts || {};
      var k = 'fv_once:' + (opts.key || name);
      var mark = (opts.per === 'day' ? _localDay() : '1') + (opts.tag ? '|' + opts.tag : '');
      if (localStorage.getItem(k) === mark) return false;
      localStorage.setItem(k, mark);
    } catch (_) { /* no storage: fall through and fire, best effort */ }
    try { window.flTrack(name, props); } catch (_) {}
    return true;
  };
  // A visit that ARRIVES tagged (utm_*, the marketing/tour ?ms= stitch, the
  // tour's ?from=, a checkout ?sub=, an ?invite=) is an attributable landing and
  // records its pageview even if this page was already counted today: the tour
  // funnel, the marketing->app handoff and channel attribution are all built on
  // that first tagged pageview. Once per link per local day, though: the tag
  // stays in the URL, so without this every reload logged a new pageview (35 in
  // 2.5 minutes from one visitor on 2026-11-09). A different link still counts.
  // Read at LOAD, before the app can tidy the query string away.
  var _fvTaggedLanding = false;
  try { _fvTaggedLanding = /[?&](utm_[a-z]+|ms|from|sub|invite)=/.test(location.search || ''); } catch (_) {}

  // flActivate(kind) — fire an ACTIVATION milestone the FIRST time this browser
  // does it (a `fv_act_<kind>` flag makes it once-per-user, not per-create), so
  // the funnel measures "% of signups who activated", not raw create volume.
  // kind ∈ { 'formula', 'batch', 'test' }. Anonymous like every other event —
  // attributable via the shared fv_sid that also carried the signin_success.
  window.flActivate = function (kind) {
    // A formula made in the TTLab Tour is not an activation of TTLab.
    if (window.__flTour) return;
    if (C.allowed) try {
      var k = 'fv_act_' + kind;
      if (localStorage.getItem(k)) return;   // already activated on this browser
      localStorage.setItem(k, '1');
    } catch (_) { /* no storage → fall through and fire (best-effort once) */ }
    try { window.flTrack('activated_' + kind); } catch (_) {}
    // Let the app react to a FIRST-EVER milestone (feedback.js listens) without
    // analytics knowing anything about what it's used for.
    try { window.dispatchEvent(new CustomEvent('fl:activated', { detail: { kind: kind } })); } catch (_) {}
  };

  // flDemo(key) — a visitor loaded a sample dataset. Mirrors flActivate: fires
  // once per browser PER demo key (a `fv_demo_<key>` flag), so reloading the same
  // demo doesn't re-spam and the funnel reads "did this visitor ever engage demo
  // X". Deliberately SEPARATE from activated_* — loading samples is a softer
  // signal than creating your own data, and must not inflate true activation.
  window.flDemo = function (key) {
    var k = String(key || 'demo');
    if (!C.allowed) return;
    try {
      var f = 'fv_demo_' + k;
      if (localStorage.getItem(f)) return;   // already engaged this demo on this browser
      localStorage.setItem(f, '1');
    } catch (_) { /* no storage → fall through and fire (best-effort once) */ }
    try { window.flTrack('demo_loaded', { key: k }); } catch (_) {}
  };

  // flSignout(reason) — record that a session ENDED, and why.
  //
  // Sign-outs were invisible: a deliberate Logout and a silent app-forced
  // sign-out both just stop producing events, so the two are indistinguishable
  // after the fact. Supabase keeps no trail either (auth.audit_log_entries is
  // empty project-wide, and refresh tokens cascade-delete with their session),
  // which is exactly why the yifru38@gmail.com investigation (three password
  // sign-ins in 62 minutes, 2026-07-23) could not be closed.
  //
  // reason ∈ user | not_remembered | session_expired | chose_free |
  //          password_changed | all_devices | account_deleted
  // The AUTOMATIC ones (not_remembered, session_expired) are the point — they
  // are what a user experiences as "it logged me out".
  //
  // Fire-and-forget + keepalive, so it survives the redirect that always
  // follows. Call BEFORE supabase.auth.signOut(): the beacon carries no auth
  // (anon key + anonymous fv_sid), so ordering is safe, and calling first means
  // a slow/failed signOut can't cost us the event.
  window.flSignout = function (reason) {
    try { window.flTrack('signed_out', { reason: reason || 'user' }); } catch (_) {}
  };

  // Pageview beacon — fire once on load for EVERY TTLab page (app + signin),
  // tagged with its host. Combined with the same beacon on the marketing site
  // (localhost:60000), the admin can split localhost:60000 vs localhost:60000 traffic —
  // and see app loads that never reach /signin. Deferred a tick so the sync
  // signin/pro bootstrap (which may location.replace) settles first.
  // Defer a tick so a sync signin/pro bootstrap that location.replace()s settles
  // first (its callback won't run on the replaced page → no beacon on a redirect).
  // Then warm the country cache from /cdn-cgi/trace and fire ONCE — after geo
  // resolves (so the pageview is geo-tagged) or a 1.5s timeout, whichever first.
  // No pagehide fallback here (unlike the marketing site): the app has redirect
  // pages and firing on their unload would log spurious pageviews.
  // Wrapped in whenActivated: a PRERENDERED load must not record a pageview the
  // visitor never made (see the guard above). On a normal load this runs inline.
  try {
    whenActivated(function () {
    setTimeout(function () {
      var sent = false;
      function fire() {
        if (sent) return; sent = true;
        // Once per PAGE per local day (not per reload): repeat loads of the same
        // page are noise, distinct pages are the reading path. A tagged landing
        // counts once per link per day (see _fvTaggedLanding). In the app nearly every load is
        // "/", so this is about one pageview per browser per day there: the
        // admin's App opens now reads as active browsers per day, not raw loads.
        try {
          if (_fvTaggedLanding) window.flTrackOnce('site_viewed', { host: location.hostname }, { key: 'site_viewed:tagged:' + location.pathname, per: 'day', tag: String(location.search || '').slice(0, 300) });
          else window.flTrackOnce('site_viewed', { host: location.hostname }, { key: 'site_viewed:' + location.pathname, per: 'day' });
        } catch (_) {}
        // A cold visitor auto-landed in the Free app (no /signin "Choose Free" click,
        // set by the index.html routing bootstrap). Fire the equivalent funnel
        // milestone so the Events graph + funnel see an app entry, not just a Pageview.
        // Once per load; the bootstrap only flags the first (cookie-less) visit, so this
        // preserves the old once-per-browser "Chose Free" semantics.
        try { if (window.__fvAutoFree) { window.__fvAutoFree = false; window.flTrack('free_chosen', { auto: true }); } } catch (_) {}
      }
      // The consent block's one /cdn-cgi/trace lookup sets the region and the country; fire once it has.
      ready(fire);
    }, 0);
    });
  } catch (_) {}
})();
