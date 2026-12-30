/* ============================================================
 * Which database each web address uses: the ONE list (docs/team/HOSTNAME_SEAM_DESIGN.md).
 *
 *   hostnames listed in js/fl-config.js      -> their configured database
 *   any other address                        -> none: the page stops with a notice
 *        unless localStorage fv_dev_supabase = {"url","key"} points it at a
 *        stack — this machine, a Pages preview, a self-hosted copy.
 *
 * FORK (2026-12-22): upstream sent every unlisted address to production (HS3),
 * so a local run without the override, a preview deploy or a self-hosted copy
 * all wrote into the upstream production database. Here nothing falls back:
 * production is only the production address, and the override is read on
 * every address, not just localhost.
 *
 * Later, a region is one more line here (plan "Data residency").
 * Both keys are PUBLISHABLE keys, designed to ship in client code (security is row-level
 * security); never a secret key here.
 *
 * Loads as a plain script (signin/, pro/, prowall/, the app: before analytics and the bot
 * check) and as a module import (js/supabase.js), so no copy of the list exists anywhere else.
 * Sets window.FL_DB = { name, url, key, ref } for this page — or null with
 * window.FL_DB_BLOCKED when the address has no database — and window.flDbFor(host, override).
 * ============================================================ */
(function (g) {
  // Database addresses and the host map come from js/fl-config.js (fork/config/formlab.config.json).
  var CFG = g.FL_CONFIG && g.FL_CONFIG.databases;
  if (!CFG || !CFG.production || !CFG.test) throw new Error('js/fl-config.js must load before js/db-hosts.js');
  var PROD = { name: 'production', url: CFG.production.url, key: CFG.production.key, ref: CFG.production.ref };
  var TEST = { name: 'test', url: CFG.test.url, key: CFG.test.key, ref: CFG.test.ref };
  var BY_NAME = { production: PROD, test: TEST };
  if (CFG.dev) BY_NAME.dev = { name: 'dev', url: CFG.dev.url, key: CFG.dev.key, ref: CFG.dev.ref };
  var HOSTS = Object.create(null);
  Object.keys(CFG.hosts || {}).forEach(function (h) { if (BY_NAME[CFG.hosts[h]]) HOSTS[h] = BY_NAME[CFG.hosts[h]]; });

  function refOf(url) { var m = /^https:\/\/([a-z0-9]+)\.supabase\.co/.exec(url || ''); return m ? m[1] : null; }
  function usable(o) { return o && typeof o.url === 'string' && /^https?:\/\//.test(o.url) && typeof o.key === 'string' && !!o.key; }
  function hostDb(host) {
    if (Object.prototype.hasOwnProperty.call(HOSTS, host)) return HOSTS[host];
    var keys = Object.keys(HOSTS);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k.slice(0, 2) === '*.' && host.length > k.length - 1 && host.slice(-(k.length - 1)) === k.slice(1)) return HOSTS[k];
    }
    return null;
  }
  // host: the page's hostname. override: the parsed fv_dev_supabase value, or null.
  function dbFor(host, override) {
    if (usable(override)) {
      var ref = refOf(override.url);
      return { name: (override.url === PROD.url || (ref !== null && ref === PROD.ref)) ? 'production' : 'dev', url: override.url, key: override.key, ref: ref };
    }
    return hostDb(host);
  }
  function readOverride() {
    try { return JSON.parse(g.localStorage.getItem('fv_dev_supabase') || 'null'); } catch (_) { return null; }
  }

  // No database for this address: stop the page (nothing after this runs) and say why.
  function block() {
    g.FL_DB_BLOCKED = true;
    try { g.stop(); } catch (_) {}
    try {
      if (!g.document || !g.document.documentElement) return;
      g.document.documentElement.innerHTML = '<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">'
        + '<meta name="robots" content="noindex"><title>No database</title>'
        + '<style>body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:CanvasText;background:Canvas}main{max-width:520px;text-align:center}p{color:GrayText}code{background:ButtonFace;padding:2px 6px;border-radius:6px;word-break:break-all}</style></head>'
        + '<body><main><h1 style="font-size:20px">No database for this address</h1>'
        + '<p>This build only talks to a database it is pointed at. To use a local or self-hosted stack, set '
        + '<code>localStorage.fv_dev_supabase = {"url":"\u2026","key":"\u2026"}</code> and reload.</p></main></body>';
    } catch (_) {}
  }

  g.flDbFor = dbFor;
  g.FL_DB_PROD = PROD;
  try {
    var db = dbFor(g.location && String(g.location.hostname || '').toLowerCase(), readOverride());
    if (db) g.FL_DB = db;
    else { g.FL_DB = null; block(); }
  } catch (_) { g.FL_DB = null; block(); }
})(typeof window !== 'undefined' ? window : globalThis);
