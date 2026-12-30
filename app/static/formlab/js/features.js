var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// ENTITLEMENT & FEATURE FLAGS  (scaffolding — NO gates wired yet)
// ============================================================
// Single source of truth for which tier unlocks which capability.
// This file only DEFINES the catalog + hasFeature() helper; nothing in
// the app gates on it yet. That's deliberate: per docs/TIERING_AND_
// CLOUD_SYNC.md (§4 + §5), we build the entitlement plumbing before any
// paywall so that when a paid tier ships we flip flags, not refactor.
//
// db.entitlement (shape, defaulted in db.js defaultDB/loadDB):
//   { tier:'free'|'pro'|'team'|'trial'|'enterprise', seats, expiresAt, source, email }
//
// Higher tiers inherit everything below them. 'trial' unlocks up to Team
// level while active, then behaves as 'free'. NOTE: trials are sales-assisted
// pilots only — NOT auto-granted on first load (decided 2026-06-04, §4.5).
//
// Metered Pro previews (docs/TIERING §4.5, C3): see METERED below.

const TIER_RANK = { free: 0, pro: 1, team: 2, enterprise: 3 };

// Central catalog. Key → minimum tier required. Illustrative / calibrate
// later; keep in sync with docs/TIERING_AND_CLOUD_SYNC.md §4.
const FEATURES = {
  // Free
  'core.formula':            'free',
  'core.batch':              'free',
  'core.sample':             'free',
  'core.test':               'free',
  'doeMatrix.basic':         'free',
  'export.csv':              'free',
  'export.json':             'free',

  // Pro — solo + shared workspace (Editor/Viewer): cloud, sharing, advanced analysis
  'cloud.sync':              'pro',   // shared workspace; owner-assignable Editor/Viewer per member (migration 0020), ≤99 members (0038)
  'doe.designer':            'free',  // the Designer view (fit / predict / diagnose / export) is FREE; only the optimizer block below is Pro
  'doe.optimizer':           'pro',   // inverse design + active-learning recommender (Designer "Inverse design" block)
  'doe.contour':             'pro',
  'doe.surface3D':           'pro',
  'doe.generator.advanced':  'pro',   // BBD, CCD, LHS, Plackett-Burman, simplex-lattice (Free keeps full-factorial)
  // 2026-06-07 reality-check of the catalog vs what's actually gated:
  //  - AI assistant is BYO-key (gemini.js: Gemini/Groq/Claude, user supplies the
  //    key, TTLab bears no cost) and was never gated → keep it FREE. A future
  //    HOSTED/no-key assistant would be the Pro version.
  //  - "Save as PDF" is browser print (window.print) — can't meaningfully gate
  //    and was never gated → FREE. A future BRANDED/structured PDF report = Pro.
  'ai.assistant':            'free',  // BYO-key chat (read-only Q&A) — see js/gemini.js
  'ai.write':                'pro',   // AI WRITE tools: propose create/update actions, confirm-card → db.js CRUD (Pro)
  'ai.analysis':             'pro',   // AI woven INTO a workflow (e.g. Compare → "Ask AI" summary). Free chat can replicate it manually; this gates the one-click in-feature action.
  'ingredients.usdaLookup':  'pro',   // ingredient form › Look up in USDA: nutrition per 100 g from FoodData Central, TTLab's key (Jun, 15 Nov; food labels phase 1)
  'formulations.nutritionLabel': 'pro',   // formula › Label tab: US Nutrition Facts, ingredient statement, allergens (Jun, 15 Nov; food labels phase 3)
  'formulations.fragranceCompliance': 'pro',   // formula › Fragrance tab: IFRA table, max dosage, allergen rollup; the data fields are free (Jun, 23 Nov)
  'ingredients.starterSets': 'free',  // Example ingredients › Starter set: ticks the usual ingredients for a product type, no AI key (Jun, 22 Oct: Pro; 17 Dec: Free, with Example formulas)
  'tests.specDefault':       'pro',   // Change spec › "Also make this the default": the panel / method default, other reports pinned (Jun, 22 Oct)
  'tests.specAnalyze':       'pro',   // Change spec from Test Analytics / Compare Results › Open in (design §3, Jun §8)
  'export.pdfReport':        'free',  // browser print; a branded report would be Pro
  'export.brandedReport':    'pro',   // branded/structured PDF report (logo + template) — see _openComparePrintWindow
  'export.xlsx':             'pro',
  'export.hideMark':         'pro',   // hide "Made with TTLab" on saved images and prints: a workspace setting (exportMark), settings.edit (24 Oct)   // real .xlsx export (SheetJS, lazy-loaded) — see js/xlsx-export.js
  // 2026-08-23 (Analyze conversion pilot): Find by Results is a Pro power tool —
  // the FULL matched set, its export/compare, and the "results → ingredients"
  // inverse-design handoff. Free keeps the whole query builder (grain, scope,
  // criteria, histograms) and PREVIEWS the top matches, so it's a teaser-lock,
  // not a wall. Deliberately NOT grandfathered (tiny base, low Analyze
  // activation, want a uniform gate) — add to GRANDFATHERED below in one line if
  // that changes. See docs/PRO_NAV_VISIBILITY_PLAN.md.
  'analyze.findResults':     'pro',
  // SHARED "export any Analyze result" gate — the analysis stays FREE (you see
  // coverage / rankings / failures, the compare matrix, etc. on your own data),
  // taking it OUT as CSV is the Pro "act" step. Currently gates Test Analytics,
  // Compare and Stability (11-05) exports; Find by Results keeps its own analyze.findResults gate.
  // 2026-09-12: the CHART image joined the same line — viz-panel PNG + on-plot
  // notes on every viz host (Compare / formula Compare / Stability) and the
  // full-report PNGs that embed the chart. The plots, table-only PNG and
  // Print / PDF stay free (Jun: gate the output, never the panel).
  // Teaser-lock, not a wall (button shows a lock → upsell). NOT grandfathered.
  // See docs/PRO_NAV_VISIBILITY_PLAN.md.
  'analyze.export':          'pro',
  'limit.records.unlimited': 'free',  // 2026-06-03 decision: NO Free record cap — monetize on capability, not row count
  // 2026-09-21 decision (reverses 2026-06-04's "keep it free" call below):
  // formal SPC tooling — I-MR control chart + Nelson rules, histogram, drift /
  // shelf-life projection — is Pro. The lab running these already budgets for
  // QC software (Minitab, JMP, InfinityQS…), so it's the right buyer, not a
  // grab-bag: think of it as a second Pro pillar next to "DOE power tools" —
  // "QC/SPC power tools." Trend over time (just watching a value over time)
  // stays free; it's table-stakes, same as Compare's basic charting. Was
  // `stability.controlChart`, un-grandfathered per analyze.findResults
  // precedent (small base, want a uniform push). See js/viz/engine.js
  // (proLocked/proKey on a CustomPlot) and js/views/stability.js
  // (_STAB_CUSTOM_PLOTS).
  //   Old reasoning, superseded: "table-stakes QoL, not a DOE power tool."
  'stability.spcPlots':      'pro',   // Shelf life, Arrhenius, Drift table, Control chart, Histogram in Stability & Trends; on Trend, the Control limits and Projection overlays (Insights tease their findings, 2026-11-09)
  // 2026-10-22 (Jun): two decision plots in Compare Results are Pro, teaser-locked like the SPC plots: Desirability
  // ranking and Δ vs control; then PCA map and Capability (Cpk). Every plot Compare had before stays free.
  'compare.proPlots':        'pro',
  'stability.pullTools':     'pro',   // 2026-11-09 (Jun): Time points' Pull list print and Calendar (.ics), also on Needs Attention. The Time points table stays free.
  // 2026-10-24 (Jun: "consider some for Pro only"): Design Space's PCA map draws the coloured property's arrow, the
  // direction it rises and how much of it the map explains; then (37t) the pass zone. The PC axis picker stays free. Ingredient arrows, colour by an ingredient and the gap's
  // recipe on hover stay free: they explain what is on the map; this one tells you what to change.
  'doe.spaceDrivers':        'pro',
  'views.share':             'pro',   // saved views shared with the workspace (SV, 0168): needs the cloud workspace; Free sees it locked in Views ▾
  // 2026-10-27 (Jun): comments and @mentions on records (0201, js/talk.js) need the shared workspace. Free sees Discuss
  // locked with an example thread, a line after Share as file, and a hint when it types @ in a Notebook note.
  'talk.comments':           'pro',
  // 2026-10-28 (docs/REACTIVE_CHEMISTRY_PLAN.md §4): reactive groups, the presets and the balance strip are Free;
  // Solve (hit a target index) and a batch's as weighed vs planned are Pro.
  'reactive.solve':          'pro',
  'lineage.nested':          'free',  // full multi-level genealogy — just shows the whole tree
  // 2026-06-04 decision (Documents): generic supporting-doc storage is FREE;
  // the typed intelligence layer (PDF→fields, expiry/version) is Pro.
  'docs.attach':             'free',  // attach / open / download / remove SDS/PDS/COA/Other
  'docs.extract':            'pro',   // extract structured fields from an uploaded PDF
  'docs.expiry':             'pro',   // effective / expiry / version tracking + alerts
  'regulatory.status':       'pro',   // per-jurisdiction regulatory status + formulation rollup
  // 2026-06-07 decision (Inventory Tier 3): lot capture + per-lot balances +
  // lot⇄batch traceability ("which lot did I use?") is Pro — a bench question
  // that builds on cloud sync. Lot OPERATIONS (FIFO/FEFO auto-consume, expiry
  // enforcement, quarantine/release w/ roles, recall reports) are Team
  // (inventory.ops, reserved). See docs/INVENTORY_LOTS_PLAN.md.
  'inventory':               'pro',   // 2026-09-02: the WHOLE inventory subsystem is Pro (aggregate stock was Free). Free = full teaser-lock (data retained, restored on upgrade). Master gate: per-ingredient Inventory cards + roll-up view + batch auto-decrement + dashboard signals. See docs/INVENTORY_PRO_GATING_PLAN.md.
  'inventory.lots':          'pro',
  'inventory.ops':           'team',  // RESERVED (Team) — quarantine/release (needs roles), multi-location, hard expiry enforcement. NB FIFO/FEFO + recall/forward-trace + lot costing reclassified Team→Pro 2026-09-02 (gate under `inventory` when built).
  // 2026-07-18 decision (instrument analysis), changed 2026-11-09: Instrument
  // Drift's bias and drift are Pro (testAnalytics.instruments), next to
  // calibration capture below; the AI narrative over it is Pro via ai.analysis. What IS Team is
  // calibration/qualification ENFORCEMENT — the same capture-vs-operations
  // split as inventory.lots → inventory.ops, and squarely 21 CFR 211 (the
  // Team wedge). See docs/TEAM_DIRECTION.md.
  // 2026-10-11 (Jun, 22p): calibration CAPTURE + due state is Pro — interval, a history of
  // calibrations with certificates, due / overdue on the page, list, Needs Attention, AI and MCP
  // (js/equipment-calibration.js). Enforcement below stays Team.
  'equipment.calibration':  'pro',
  'equipment.calibrationOps': 'team', // RESERVED — block/flag data recorded against an out-of-service or calibration-overdue instrument, qualification records + audit trail (Team slice, not built)
  // 2026-06-04 decision: reading regulatory info from the user's OWN SDS is Pro
  // (regulatory.status). AUTOMATED online lookup by CAS against an external
  // registry is reserved for Team — the reliable sources are paid/licensed, so
  // it's a data-integration play that fits the higher tier.

  // Team — configurable governance (multi-user sharing + basic Editor/Viewer are in Pro)
  'team.roles':              'team',  // CONFIGURABLE RBAC beyond Pro's Editor/Viewer — reviewer, sign-off, custom roles, per-record ACL
  'team.adminConsole':       'team',
  'audit.attribution':       'team',  // who changed what
  'testAnalytics.instruments': 'pro', // 2026-11-09 (Jun): Instrument Drift's bias, drift and findings. Free keeps the tab with readings, mean, SD, CV.
  'testAnalytics.workspace': 'team',  // RESERVED, nothing checks it: Test Analytics is Free for now (Jun, 2026-11-05)
  'regulatory.lookup':       'team',  // automated online regulatory lookup by CAS — RESERVED. UI button removed 2026-06-04 pending Team design (needs a licensed data source). See docs/TIERING_AND_CLOUD_SYNC.md.

  // Enterprise
  'sso':                     'enterprise',
  'audit.retention.sla':     'enterprise',
  'integration.lims':        'enterprise',
  'data.residency':          'enterprise',
};

// Metered Pro previews (2026-11-09, Jun: 3 uses, no sign-in, Find optimal only).
// A few real uses of a locked tool, the trial replacement. hasFeature() does not
// change: a gate site opts in by calling these, so nothing else unlocks. Counted
// per browser, apart from the workspace data, so loading a demo or restoring a
// backup doesn't refill it. Clearing browser data does; like every gate here it
// is not a security boundary. A use is one stamp (a setup revealed): reopening
// the same setup is free. Storage unreadable = no free uses.
const METERED = { 'doe.optimizer': 3 };
const _METER_STORE = 'formlab_meter_v1';
function _flMeterRead() {
  try { const o = JSON.parse(localStorage.getItem(_METER_STORE) || '{}'); return (o && typeof o === 'object') ? o : {}; }
  catch (_) { return null; }
}
function _flMeterHash(s) {
  let h = 5381; const t = String(s);
  for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
function _flMeterStamps(feature) { const o = _flMeterRead(); return (o && Array.isArray(o[feature])) ? o[feature] : []; }
function flMeterLimit(feature) { return METERED[feature] || 0; }
function flMeterHas(feature, stamp) { return _flMeterStamps(feature).indexOf(_flMeterHash(stamp)) >= 0; }
function flMeterLeft(feature) { return _flMeterRead() === null ? 0 : Math.max(0, flMeterLimit(feature) - _flMeterStamps(feature).length); }
// Spends one use on `stamp`. True when the stamp is open (already, or now); false when none are left or it can't be saved.
function flMeterUse(feature, stamp) {
  if (flMeterHas(feature, stamp)) return true;
  if (flMeterLeft(feature) <= 0) return false;
  const o = _flMeterRead();
  o[feature] = _flMeterStamps(feature).concat(_flMeterHash(stamp));
  try { localStorage.setItem(_METER_STORE, JSON.stringify(o)); } catch (_) { return false; }
  const left = flMeterLeft(feature);
  try { if (window.flTrack) { window.flTrack('nudge_shown', { nudge: 'meter_used', feature, left }); if (!left) window.flTrack('nudge_shown', { nudge: 'meter_exhausted', feature }); } } catch (_) {}   // nudge_shown is already on the server's allowlist (0102)
  return true;
}

// Resolve the effective tier (handles the time-boxed trial).
//
// SERVER-AUTHORITATIVE (Phase A, 2026-06-12): the tier comes from the Supabase
// `workspaces.tier` of the signed-in account — js/pro/index.js resolves it on
// sign-in and stamps it into db.entitlement.tier (it no longer hard-codes 'pro').
// To switch a test account between Free/Pro, change its workspace tier in
// Supabase. The old formlab_devTier backdoor was removed.
//
// That does NOT make the tier unforgeable on the client, and this comment used
// to claim it did. `db.entitlement.tier = 'pro'; saveDB()` still flips every
// gate below — docs/DEV_FLAGS.md documents exactly that as the way to preview
// Pro. Two things keep it honest instead:
//   • loadDB (js/db.js) resets a non-free tier back to free on every load when
//     the fv_tier cookie isn't 'pro', so a console self-grant dies at the next
//     reload on the Free path — and, more importantly, a genuinely downgraded
//     account can't keep a stale paid tier.
//   • Everything worth paying for that touches the server — cloud sync, sharing,
//     multi-user — is enforced by the Pro module and Postgres RLS, not by these
//     gates. hasFeature() governs local UI affordances; it is not a security
//     boundary, and a local-first app cannot make it one.
function currentTier() {
  // TTLab Tour: Pro only while a guided chapter runs (js/tour.js, build 35a).
  if (typeof flIsTour === 'function' && flIsTour()) return (typeof _tourProActive === 'function' && _tourProActive()) ? 'pro' : 'free';
  let tier = (typeof db !== 'undefined' && db.entitlement && db.entitlement.tier) || 'free';
  if (tier === 'trial') {
    const exp = db.entitlement && db.entitlement.expiresAt;
    tier = (exp && new Date(exp) > new Date()) ? 'team' : 'free';
  }
  // Boot-race guard, NARROWED: before js/pro/index.js has resolved the account's
  // real tier, the fv_tier=pro cookie / loaded Pro module flag the session as Pro
  // so the first render doesn't bake stale "PRO" upsell badges into features a
  // signed-in Pro user can use. This is a transient boot hint only — once the Pro
  // module resolves the server tier it stamps db.entitlement.tier (and reconciles
  // a non-Pro account back to free, clearing the cookie), so a forged cookie can't
  // hold Pro past module load. `__proResolved` marks that resolution as done.
  if (tier === 'free' && !(typeof window !== 'undefined' && window.__proResolved)) {
    try {
      const cookiePro = /(?:^|;\s*)fv_tier=pro(?:\s*;|\s*$)/.test((typeof document !== 'undefined' && document.cookie) || '');
      const modPro = (typeof window !== 'undefined') && !!window.__pro;
      if (cookiePro || modPro) tier = 'pro';
    } catch (e) { /* document/cookie unavailable — keep free */ }
  }
  return (tier in TIER_RANK) ? tier : 'free';
}

// Features that were FREE before tier gates were wired (2026-06-03).
// Existing installs are grandfathered into these (db.entitlement.grandfathered,
// stamped once in db.js loadDB) so nobody loses access on the publish that
// turns gates on; brand-new / empty installs see the real Free line.
// NOTE: 'doe.optimizer' is deliberately NOT here — it was already gated, so
// even grandfathered "founder" installs still see it as a genuine Pro upsell.
const GRANDFATHERED = new Set([
  'doe.generator.advanced',
  'doe.contour',
  'doe.surface3D',
]);

function isGrandfathered() {
  try {
    return (typeof db !== 'undefined') && !!db.entitlement && db.entitlement.grandfathered === true;
  } catch (e) { return false; }
}

// Does the current entitlement unlock `key`? Unknown keys default to the
// most restrictive (enterprise) so a typo fails closed rather than open.
function hasFeature(key) {
  const required = FEATURES[key] || 'enterprise';
  if (TIER_RANK[currentTier()] >= TIER_RANK[required]) return true;
  // Grandfather: existing installs keep the features that used to be free.
  if (GRANDFATHERED.has(key) && isGrandfathered()) return true;
  return false;
}

// ============================================================
// Pro-upsell pattern (per-feature copy + modal/lock panels).
// The tier itself is server-authoritative (Supabase workspaces.tier) — there is
// no client dev-tier override; switch a test account's tier in Supabase.
// ============================================================

// Per-feature upsell copy. Each entry: { title, lead, bullets[], freeNote }.
// Keep the value props concrete — what the action DOES, not adjectives.
const _UPSELL_COPY = {
  'regulatory.status': {
    title: flMsg('ui.audit.field.regulatory_status', null, "Regulatory status"),
    lead: flMsg('ui.feat.regulatory_status.l', null, "Record where each ingredient stands, market by market:"),
    bullets: [
      flMsg('ui.feat.regulatory_status.b0', null, "<strong>Per-jurisdiction status</strong>: REACH, TSCA, IECSC, ENCS and DSL, with notes, the date checked and where it came from."),
      flMsg('ui.feat.regulatory_status.b1', null, "<strong>Formula rollup</strong>: restricted or banned ingredients flagged on every formula that uses them."),
      flMsg('ui.feat.regulatory_status.b2', null, "<strong>Seed from SDS</strong>: pre-fill the statuses from section 15 of the attached SDS, for review."),
    ],
    freeNote: flMsg('ui.feat.regulatory_status.fn', null, "Free shows any status already recorded, read-only."),
  },
  'equipment.calibration': {
    title: flMsg('ui.feat.equipment_calibration.t', null, "Calibration tracking"),
    lead: flMsg('ui.feat.equipment_calibration.l', null, "Know which instruments are in calibration, and which are not:"),
    bullets: [
      flMsg('ui.feat.equipment_calibration.b0', null, "<strong>Interval and history</strong>: how often each instrument is calibrated, and every calibration with its date, who did it, the result and the certificate."),
      flMsg('ui.feat.equipment_calibration.b1', null, "<strong>Due and overdue</strong>: the next due date on the instrument and the Equipment list, and overdue or failed instruments in Needs Attention."),
      flMsg('ui.feat.equipment_calibration.b2', null, "<strong>Ask about it</strong>: the AI assistant and the MCP server see the same due dates (\"which instruments are overdue?\")."),
    ],
    freeNote: flMsg('ui.feat.equipment_calibration.fn', null, "Free keeps any calibration records and shows them read-only."),
  },
  'inventory': {
    title: flMsg('ui.dash.group.2', null, "Inventory"),
    lead: flMsg('ui.feat.inventory.l', null, "Track what you actually have on the shelf, and where every gram went:"),
    bullets: [
      flMsg('ui.feat.inventory.b0', null, "<strong>Stock levels &amp; reorder alerts</strong>: on-hand per ingredient, low-stock flags, and a full movement ledger."),
      flMsg('ui.feat.inventory.b1', null, "<strong>Lot tracking &amp; traceability</strong>: receive by lot, per-lot balances, expiry, and which batch used which lot."),
      flMsg('ui.feat.inventory.b2', null, "<strong>Auto-decrement on batch</strong>: making a batch draws down stock automatically, reversed if you cancel it."),
    ],
    freeNote: flMsg('ui.feat.inventory.fn', null, "Sourcing details (supplier, catalog #) stay free. This covers stock, lots and movements."),
  },
  'export.hideMark': {
    title: flMsg('ui.feat.export_hide_mark.t', null, "Exports without the TTLab mark"),
    lead: flMsg('ui.feat.export_hide_mark.l', null, "Saved plot images and prints carry a small \"Made with TTLab\" mark. On Pro the workspace can <strong>turn it off</strong>, for clean charts in client reports and slides."),
    bullets: [],
    freeNote: flMsg('ui.feat.export_hide_mark.fn', null, "Free exports always carry the mark."),
  },
  'export.xlsx': {
    title: flMsg('ui.feat.export_xlsx.t', null, "Excel export"),
    lead: flMsg('ui.feat.export_xlsx.l', null, "Export any data table straight to a real <strong>.xlsx</strong> workbook:"),
    bullets: [
      flMsg('ui.feat.export_xlsx.b0', null, "<strong>Native Excel file</strong>: opens cleanly in Excel / Numbers / Sheets, no CSV import step."),
      flMsg('ui.feat.export_xlsx.b1', null, "<strong>What you see</strong>: honors your current filter, sort, and visible columns."),
    ],
    freeNote: flMsg('ui.feat.export_xlsx.fn', null, "Free includes CSV export (same data) and Print / Save as PDF."),
  },
  'export.brandedReport': {
    title: flMsg('ui.feat.export_branded_report.t', null, "Branded PDF report"),
    lead: flMsg('ui.feat.export_branded_report.l', null, "Export an analysis as a <strong>branded, print-ready report</strong>:"),
    bullets: [
      flMsg('ui.feat.export_branded_report.b0', null, "<strong>Your logo + company name</strong>: set once in Lab defaults, on every report you send a customer."),
      flMsg('ui.feat.export_branded_report.b1', null, "<strong>Formula Compare, Compare Results, Stability, Test Analytics</strong>: the picks and filters, every insight, the chart and the table."),
    ],
    freeNote: flMsg('ui.feat.export_branded_report.fn', null, "Free includes CSV / DOE-matrix export and the browser “Print / Save as PDF” of the on-screen view."),
  },
  'ai.analysis': {
    title: flMsg('ui.feat.ai_analysis.t', null, "AI in your workflow"),
    lead: flMsg('ui.feat.ai_analysis.l', null, "The AI assistant at work <strong>inside a feature</strong>:"),
    bullets: [
      flMsg('ui.feat.ai_analysis.b0', null, "<strong>Ask AI about a comparison</strong>: one click summarizes the key differences in composition, cost and theoretical parameters across the selected formulas."),
      flMsg('ui.feat.ai_analysis.b1', null, "<strong>Context-aware</strong>: the model already sees each formula’s full data, so you skip the copy-paste."),
    ],
    freeNote: flMsg('ui.feat.ai_analysis.fn', null, "Free includes the read-only AI assistant (BYO key): you can always open it and ask the same question by hand."),
  },
  'tests.specDefault': {
    title: flMsg('ui.feat.tests_spec_default.t', null, "Change a spec’s default"),
    lead: flMsg('ui.feat.tests_spec_default.l', null, "When you correct a spec on some reports, <strong>also fix it at the source</strong>: the panel or test method they borrow it from."),
    bullets: [
      flMsg('ui.feat.tests_spec_default.b0', null, "<strong>New reports</strong> get the corrected spec."),
      flMsg('ui.feat.tests_spec_default.b1', null, "<strong>Every other report keeps its old spec</strong>: it is written onto them first, so their pass / fail never moves."),
    ],
    freeNote: flMsg('ui.feat.tests_spec_default.fn', null, "Free changes the spec on the reports you pick."),
  },
  'tests.specAnalyze': {
    title: flMsg('ui.feat.tests_spec_analyze.t', null, "Change spec from Analyze"),
    lead: flMsg('ui.feat.tests_spec_analyze.l', null, "Fix a wrong spec <strong>where you spot it</strong>: from Test Analytics or Compare Results, on the reports in scope."),
    bullets: [
      flMsg('ui.feat.tests_spec_analyze.b0', null, "<strong>The parameter you’re looking at</strong> is picked for you."),
      flMsg('ui.feat.tests_spec_analyze.b1', null, "<strong>Untick any report</strong> to leave it as it is; the rest keep their history and reason."),
    ],
    freeNote: flMsg('ui.feat.tests_spec_analyze.fn', null, "Free changes specs from Test Reports, a test method, a formula, a batch or a project."),
  },
  'ingredients.usdaLookup': {
    title: flMsg('ui.feat.ingredients_usda_lookup.t', null, "Look up in USDA"),
    lead: flMsg('ui.feat.ingredients_usda_lookup.l', null, "Fill an ingredient’s nutrition from <strong>USDA FoodData Central</strong> in a few clicks:"),
    bullets: [
      flMsg('ui.feat.ingredients_usda_lookup.b0', null, "<strong>Search 400,000+ foods</strong>: USDA’s own analyses first, then manufacturers’ labels."),
      flMsg('ui.feat.ingredients_usda_lookup.b1', null, "<strong>15 label nutrients per 100 g</strong>, beside the values you already have. Tick what to fill."),
      flMsg('ui.feat.ingredients_usda_lookup.b2', null, "<strong>The source stays with the ingredient</strong>, with the food’s own protein and calorie factors."),
      // Dogfood, 12 Dec: the pitch sold the lookup, not the label the food maker came for.
      flMsg('ui.feat.ingredients_usda_lookup.b3', null, "<strong>Then the label</strong>: Nutrition Facts for the US, EU, UK, Australia/NZ and Canada, from the formula."),
    ],
    freeNote: flMsg('ui.feat.ingredients_usda_lookup.fn', null, "Free keeps nutrition custom fields (type energy, fat, carb, protein and the rest per 100 g) and the Food & nutrition calculated values."),
  },
  'formulations.nutritionLabel': {
    title: flMsg('ui.audit.field.nutrition_label', null, "Nutrition label"),
    lead: flMsg('ui.feat.formulations_nutrition_label.l', null, "Turn a food formula into its nutrition label for the <strong>US, EU, UK, Australia/NZ or Canada</strong>:"),
    bullets: [
      flMsg('ui.feat.formulations_nutrition_label.b0', null, "<strong>Nutrition Facts</strong> or the local panel per serving, with each region’s rounding and % values. <strong>Supplement Facts</strong> too."),
      flMsg('ui.feat.formulations_nutrition_label.b1', null, "<strong>Ingredient statement</strong> by weight, with the allergens in bold or a <strong>Contains</strong> line."),
      flMsg('ui.feat.formulations_nutrition_label.b2', null, "<strong>Save as PNG or print</strong>, with the numbers behind every line."),
    ],
    freeNote: flMsg('ui.feat.formulations_nutrition_label.fn', null, "Free keeps nutrition custom fields and the Food & nutrition calculated values on the Params tab."),
  },
  'formulations.fragranceCompliance': {
    title: flMsg('ui.feat.formulations_fragrance_compliance.t', null, "Fragrance compliance"),
    lead: flMsg('ui.feat.formulations_fragrance_compliance.l', null, "Check a formula against <strong>IFRA limits</strong> and the <strong>EU fragrance allergens</strong>, from your own certificates:"),
    bullets: [
      flMsg('ui.feat.formulations_fragrance_compliance.b0', null, "<strong>Every material against its limit</strong> in the product category, through sub-formulas."),
      flMsg('ui.feat.formulations_fragrance_compliance.b1', null, "<strong>The highest dosage that passes</strong>, and the material that sets it."),
      flMsg('ui.feat.formulations_fragrance_compliance.b2', null, "<strong>Allergens summed</strong> across materials, with the ones to name on the label."),
    ],
    freeNote: flMsg('ui.feat.formulations_fragrance_compliance.fn', null, "Free keeps the data: IFRA limits and allergen declarations on ingredients, and the product category on the formula."),
  },
  'ingredients.starterSets': {
    title: flMsg('ui.feat.ingredients_starter_sets.t', null, "Starter sets"),
    lead: flMsg('ui.feat.ingredients_starter_sets.l', null, "Start a product in one click: pick a <strong>starter set</strong> and the usual ingredients for it are ticked in Example ingredients:"),
    bullets: [
      flMsg('ui.feat.ingredients_starter_sets.b0', null, "<strong>29 product types</strong>: shampoo, lotion, soap, cleaner, latex paint, 2K epoxy, engine oil, grease, crop sprays, tile adhesive, tablet, cookie, candle, ink, PVC and more."),
      flMsg('ui.feat.ingredients_starter_sets.b1', null, "<strong>Each ingredient’s role</strong> is shown, and ones already in your library are left unticked."),
      flMsg('ui.feat.ingredients_starter_sets.b2', null, "<strong>No AI key needed</strong>, unlike ✦ Suggest."),
    ],
    freeNote: flMsg('ui.feat.ingredients_starter_sets.fn', null, "Free includes the whole example library: browse and import any of its ingredients yourself."),
  },
  'analyze.findResults': {
    title: flMsg('ui.find.sv_label', null, "Find by Results"),
    lead: flMsg('ui.feat.analyze_find_results.l', null, "Search your formulas by the <strong>results they hit</strong>: then act on the full set:"),
    bullets: [
      flMsg('ui.feat.analyze_find_results.b0', null, "<strong>Every match, ranked</strong>: see all matching formulas, samples or batches (not just the top few), sorted by your goal."),
      flMsg('ui.feat.analyze_find_results.b1', null, "<strong>Go the other way</strong>: hand the winning results to inverse design and get the ingredient recipe that reaches them."),
      flMsg('ui.feat.analyze_find_results.b2', null, "<strong>Compare &amp; export</strong>: open all matches side-by-side, or export the full matched set to CSV."),
    ],
    freeNote: flMsg('ui.feat.analyze_find_results.fn', null, "Free includes the full query builder (grain, scope, criteria, histograms) and previews the top matches."),
  },
  'analyze.export': {
    title: flMsg('ui.feat.analyze_export.t', null, "Export your analysis"),
    lead: flMsg('ui.feat.analyze_export.l', null, "Explore the analysis <strong>free</strong>: export it to act:"),
    bullets: [
      flMsg('ui.feat.analyze_export.b0', null, "<strong>Test Analytics CSV</strong>: download the current mode (coverage matrix, parameter rankings or failure analysis) exactly as you're looking at it."),
      flMsg('ui.feat.analyze_export.b1', null, "<strong>Compare CSV</strong>: export the side-by-side matrix of your selected tests, every parameter across runs."),
      flMsg('ui.feat.analyze_export.b2', null, "<strong>Stability CSV</strong>: the time-series data points behind the active parameter."),
      flMsg('ui.feat.analyze_export.b3', null, "<strong>Chart to PNG, with notes</strong>: annotate any of the 14 plots and download it, or the whole comparison as one image, ready for a slide."),
      flMsg('ui.feat.analyze_export.b4', null, "<strong>Take it downstream</strong>: hand the data to a report, a spreadsheet, or a colleague."),
    ],
    freeNote: flMsg('ui.feat.analyze_export.fn', null, "Free keeps every analysis on-screen (coverage, rankings, failures, the compare matrix, every plot) on your own data. This gates only taking it out: CSV, chart PNG and plot notes."),
  },
  'doe.optimizer': {
    title: flMsg('ui.feat.doe_optimizer.t', null, "DOE optimizer"),
    lead: flMsg('ui.feat.doe_optimizer.l', null, "The DOE <strong>optimizer</strong> turns your fitted model into decisions:"),
    bullets: [
      flMsg('ui.feat.doe_optimizer.b0', null, "<strong>Find optimal</strong>: search the input space and dock to the best recipe for your targets."),
      flMsg('ui.feat.doe_optimizer.b1', null, "<strong>Suggest next experiments</strong>: active learning ranks which runs would teach the model the most (Expected Improvement + uncertainty)."),
      flMsg('ui.feat.doe_optimizer.b2', null, "<strong>Desirability &amp; Pareto</strong>: trade off several targets at once."),
    ],
    freeNote: flMsg('ui.feat.doe_optimizer.fn', null, "Free already includes model fitting, predictions with uncertainty, diagnostics, model export and 3 free recipes from Find optimal."),
  },
  'doe.generator.advanced': {
    title: flMsg('ui.feat.doe_generator_advanced.t', null, "Advanced DOE generators"),
    lead: flMsg('ui.feat.doe_generator_advanced.l', null, "Generate formulation batches from <strong>classical experimental designs</strong>:"),
    bullets: [
      flMsg('ui.feat.doe_generator_advanced.b0', null, "<strong>Plackett-Burman</strong>: efficient screening to find which factors matter."),
      flMsg('ui.feat.doe_generator_advanced.b1', null, "<strong>Central Composite &amp; Box-Behnken</strong>: fit full quadratic response surfaces."),
      flMsg('ui.feat.doe_generator_advanced.b2', null, "<strong>Latin Hypercube &amp; Simplex-Lattice</strong>: space-filling and true mixture designs."),
    ],
    freeNote: flMsg('ui.feat.doe_generator_advanced.fn', null, "Free includes full-factorial (2^k) generation: every combination of your low/high levels."),
  },
  'doe.contour': {
    title: flMsg('ui.feat.doe_contour.t', null, "Contour plots"),
    lead: flMsg('ui.feat.doe_contour.l', null, "Map any two inputs against an output as a <strong>response-surface contour</strong>, with model overlay and optimum markers."),
    bullets: [],
    freeNote: flMsg('ui.feat.doe_contour.fn', null, "Free includes the correlation heatmap and scatter + regression views."),
  },
  'doe.surface3D': {
    title: flMsg('ui.feat.doe_surface3d.t', null, "3D surface plots"),
    lead: flMsg('ui.feat.doe_surface3d.l', null, "Render fitted <strong>3D response surfaces</strong> (linear or quadratic RSM) you can rotate to read curvature and interactions."),
    bullets: [],
    freeNote: flMsg('ui.feat.doe_surface3d.fn', null, "Free includes the correlation heatmap and scatter + regression views."),
  },
  'views.share': {
    title: flMsg('ui.feat.views_share.t', null, "Share views with your team"),
    lead: flMsg('ui.feat.views_share.l', null, "Set a screen up once and <strong>share it with the workspace</strong>: everyone loads the same plot, picks and filters in one click."),
    bullets: [
      flMsg('ui.feat.views_share.b0', null, "<strong>The same chart for everyone</strong> in a review."),
      flMsg('ui.feat.views_share.b1', null, "<strong>Copy to Mine</strong> to change a shared view freely; the original stays as it was."),
    ],
    freeNote: flMsg('ui.feat.views_share.fn', null, "Free saves views on this device, for you."),
  },
  'reactive.solve': {
    title: flMsg('ui.feat.reactive_solve.t', null, "Solve and planned vs as weighed"),
    lead: flMsg('ui.feat.reactive_solve.l', null, "Hit a target index in one step, and see what each batch actually reached:"),
    bullets: [
      flMsg('ui.feat.reactive_solve.b0', null, "<strong>Solve</strong>: type the index you want (amine H : epoxy 100, isocyanate 105) and pick the row to change; the amount that hits it, the q.s. row taken care of."),
      flMsg('ui.feat.reactive_solve.b1', null, "<strong>Batches</strong>: the index as weighed next to the planned one, amber when it left the band."),
    ],
    freeNote: flMsg('ui.feat.reactive_solve.fn', null, "Free includes reactive groups on ingredients, the Reactive presets and the balance strip with its target."),
  },
  'talk.comments': {
    title: flMsg('ui.page.discussions', null, "Discussions"),
    lead: flMsg('ui.feat.talk_comments.l', null, "Talk about a record where it lives: <strong>comments and @mentions</strong> on formulas, batches, samples and test reports."),
    bullets: [
      flMsg('ui.feat.talk_comments.b0', null, "<strong>@mention a colleague</strong>: it reaches their For you list and morning email."),
      flMsg('ui.feat.talk_comments.b1', null, "<strong>Resolve</strong> a thread when it’s settled; it stays readable."),
      flMsg('ui.feat.talk_comments.b2', null, "<strong>Beside the record</strong>: walls apply; unsend your own comment within 5 minutes."),
    ],
    freeNote: flMsg('ui.feat.talk_comments.fn', null, "Free keeps notes in each record’s Notebook, for you."),
  },
  'stability.pullTools': {
    title: flMsg('ui.feat.stability_pull_tools.t', null, "Pull list and calendar"),
    lead: flMsg('ui.feat.stability_pull_tools.l', null, "Run a stability program from the pulls already scheduled:"),
    bullets: [
      flMsg('ui.feat.stability_pull_tools.b0', null, "<strong>Pull list</strong>: a print of the pulls overdue or due soon, by chamber, with sample barcodes."),
      flMsg('ui.feat.stability_pull_tools.b1', null, "<strong>Calendar</strong>: every pull ahead as an .ics file for Outlook, Google or Apple Calendar."),
    ],
    freeNote: flMsg('ui.feat.stability_pull_tools.fn', null, "Free keeps the Time points table and pulls due on Needs Attention."),
  },
  'testAnalytics.instruments': {
    title: flMsg('ui.ta.tab_instruments', null, "Instrument Drift"),
    lead: flMsg('ui.feat.test_analytics_instruments.l', null, "See whether your instruments agree, and whether one has moved:"),
    bullets: [
      flMsg('ui.feat.test_analytics_instruments.b0', null, "<strong>Bias vs peers</strong>: each instrument against the others."),
      flMsg('ui.feat.test_analytics_instruments.b1', null, "<strong>Drift over time</strong>: first to last within one instrument."),
      flMsg('ui.feat.test_analytics_instruments.b2', null, "<strong>The read-out</strong>: which unit to check, per parameter."),
    ],
    freeNote: flMsg('ui.feat.test_analytics_instruments.fn', null, "Free keeps readings, mean, SD and CV per instrument."),
  },
  'stability.shelfLife': {
    title: flMsg('ui.dash.panel.stab_shelf_life', null, "Shelf life"),
    lead: flMsg('ui.feat.stability_shelf_life.l', null, "See how long each formula lasts, from the readings you already have:"),
    bullets: [
      flMsg('ui.feat.stability_shelf_life.b0', null, "<strong>Shelf life</strong>: projected months from T₀ for each storage condition, with the 95% bound and your target."),
      flMsg('ui.feat.stability_shelf_life.b1', null, "<strong>Arrhenius</strong>: rates at 40 and 50 °C predict the shelf life at 25 °C, with a 95% CI."),
      flMsg('ui.feat.stability_shelf_life.b2', null, "<strong>What limits it</strong>: every parameter ranked by which reaches its spec first."),
      flMsg('ui.feat.stability_shelf_life.b3', null, "<strong>Projection</strong>: the trend carried on to the day it reaches spec."),
    ],
    freeNote: flMsg('ui.feat.stability_shelf_life.fn', null, "Also in Pro: control charts, histogram, and drift table. Free includes the trend, spec band, and 95% CI band on every formula."),
  },
  'stability.spcPlots': {
    title: flMsg('ui.feat.stability_spc_plots.t', null, "SPC plots"),
    lead: flMsg('ui.feat.stability_spc_plots.l', null, "Run formal statistical process control on any stability parameter:"),
    bullets: [
      flMsg('ui.feat.stability_spc_plots.b0', null, "<strong>Control chart (I-MR)</strong>: UCL/LCL from the moving range, with Nelson rules 1–3 flagging out-of-control points automatically."),
      flMsg('ui.feat.stability_spc_plots.b1', null, "<strong>Histogram</strong>: distribution of every reading, with mean / median / ±1σ overlays."),
      flMsg('ui.feat.stability_spc_plots.b2', null, "<strong>Drift table</strong>: slope, R² and OOC count per formula, with 30/90-day/1-year projection."),
      flMsg('ui.feat.stability_spc_plots.b3', null, "<strong>Shelf life</strong>: projected months from T₀ side by side, with the 95% bound and each formula’s target."),
      flMsg('ui.feat.stability_spc_plots.b4', null, "<strong>Arrhenius</strong>: rates at 40 and 50 °C predict the rate and shelf life at 25 °C, with Ea, Q10 and a 95% CI; zero or first order."),
      flMsg('ui.feat.stability_spc_plots.b5', null, "<strong>On the Trend chart</strong>: control limits, and the projection to the spec crossing."),
    ],
    freeNote: flMsg('ui.feat.stability_spc_plots.fn', null, "Free includes the Trend over time plot, with spec band, trend line and 95% CI band, on every formula."),
  },
  'doe.spaceDrivers': {
    title: flMsg('ui.feat.doe_space_drivers.t', null, "Where to aim on the map"),
    lead: flMsg('ui.feat.doe_space_drivers.l', null, "Two guides on the Design Space map for choosing what to make next:"),
    bullets: [
      flMsg('ui.feat.doe_space_drivers.b0', null, "<strong>Property arrow</strong>: the way the property you colour by rises across your formulas, read against the ingredient arrows, with how much of it the map explains."),
      flMsg('ui.feat.doe_space_drivers.b1', null, "<strong>Pass zone</strong>: coloured by Spec pass/fail, the area your passing formulas cover, and whether the gap sits inside it."),
      flMsg('ui.feat.doe_space_drivers.b2', null, "<strong>All properties</strong>: an arrow for every measured property at once, so you see which move together and which trade off."),
    ],
    freeNote: flMsg('ui.feat.doe_space_drivers.fn', null, "Free includes the map, the ingredient arrows, colour by any property or ingredient, and the gap."),
  },
  'compare.proPlots': {
    title: flMsg('ui.feat.compare_pro_plots.t', null, "Decision plots in Compare"),
    lead: flMsg('ui.feat.compare_pro_plots.l', null, "Rank candidates and judge them against a reference:"),
    bullets: [
      flMsg('ui.feat.compare_pro_plots.b0', null, "<strong>Desirability ranking</strong>: one 0 to 1 score per item for how well it meets all its specs together, best first."),
      flMsg('ui.feat.compare_pro_plots.b1', null, "<strong>Δ vs control</strong>: each item’s difference from a control or benchmark, per parameter, with ±5% and ±10% bands."),
      flMsg('ui.feat.compare_pro_plots.b2', null, "<strong>PCA map</strong>: every item placed by all its results at once, with an arrow per parameter, so look-alikes and outliers stand out."),
      flMsg('ui.feat.compare_pro_plots.b3', null, "<strong>Capability (Cpk)</strong>: how comfortably each item’s repeat readings sit inside the spec, per parameter."),
    ],
    freeNote: flMsg('ui.feat.compare_pro_plots.fn', null, "Free includes every other Compare plot: grouped bar, radar, heatmap, spec compliance, pass/fail, spread and trend."),
  },
};

// Pro upsell modal. Looks up per-feature copy; falls back to a generic blurb
// for keys without bespoke copy yet.
// `opts.preview`: HTML shown under the lead (an example of the feature, e.g. Discussions' thread);
// `opts.source`: where the ask came from, for openProUpgrade (default gate:<key>).
// Team, said once and quietly where someone is already weighing an upgrade (Jun, 20 Nov: "build it"). Free had no word
// of Team anywhere. One muted line under the Pro button, never a second button: a solo Free user's next step is Pro,
// and Team is still a conversation, so the link opens the same "Talk to us about Team" form Pro uses. A dialog about
// working with other people (Discussions) says what Team adds to that; the rest ask the plain question.
const _UPSELL_TEAM_LINE = {
  'talk.comments': flMsg('ui.feat.team_line_comments', null, "Roles, requests, and review between people come with Team."),
};
// 8 Dec (Jun: "change talk to founder to team trial messaging"): the link offers the self-serve 14-day Team trial
// (js/team-trial.js flTeamCta) and falls back to the message form when the trial doesn't apply (trials off, already
// asked, local mode), relabeled to "Talk to us about Team" once that's known.
function _proUpsellTeamLine(featureKey, opts) {
  if (opts && opts.team === false) return '';
  if (typeof openFeedbackModal !== 'function') return '';
  const key = String(featureKey || '').replace(/[^A-Za-z0-9._-]/g, '');
  const lead = _UPSELL_TEAM_LINE[featureKey] || flMsg('ui.feat.team_lead', null, "Working as a lab team?");
  const trial = typeof flTeamCta === 'function';
  const label = trial ? flTeamCtaLabel() : flMsg('ui.tt.talk_team', null, "Talk to us about Team");
  const go = trial ? `flTeamCta('team:upsell:${key}')` : `openFeedbackModal({source:'team:upsell:${key}'})`;
  if (trial) setTimeout(() => flTeamCtaSync(), 0);
  return `<p class="fl-upsell-team" style="margin:12px 0 0;color:var(--dk-muted, #64748b);font-size:12px;line-height:1.5">${lead}
    <a href="#"${trial ? ' data-fl-team-cta' : ''} onclick="event.preventDefault();try{closeModal();}catch(_){};${go}" style="color:var(--primary);font-weight:500;white-space:nowrap">${label}</a></p>`;
}
function proUpsell(featureKey, opts) {
  if (typeof showModal !== 'function') return;
  // Keys are internal literals, but this lands inside an onclick string below.
  const _src = String((opts && opts.source) || ('gate:' + featureKey)).replace(/[^A-Za-z0-9._:-]/g, '');
  // copy: another entry's words for the same feature key (Shelf life opens on shelf life, not on control charts).
  const c = _UPSELL_COPY[(opts && opts.copy) || featureKey] || {
    title: flMsg('ui.feat.generic_title', null, "a Pro feature"), lead: flMsg('ui.feat.generic_lead', null, "This capability is part of <strong>TTLab Pro</strong>."), bullets: [], freeNote: '',
  };
  const bulletsHtml = (c.bullets && c.bullets.length)
    ? `<ul style="margin:0 0 14px;padding-left:18px;color:var(--dk-text-2, #334155);line-height:1.7">${c.bullets.map(b => `<li>${b}</li>`).join('')}</ul>`
    : '<div style="margin:0 0 14px"></div>';
  const freeHtml = c.freeNote
    ? `<p style="margin:0 0 14px;color:var(--dk-muted, #64748b);font-size:12px;line-height:1.5">${c.freeNote}</p>` : '';
  const body = `
    <div style="padding:2px 2px 4px">
      <p style="margin:0 0 10px;color:var(--dk-text-2, #334155);line-height:1.5">${c.lead}</p>
      ${(opts && opts.preview) || ''}
      ${bulletsHtml}
      ${freeHtml}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px">
        <button class="btn btn-pro btn-sm" onclick="if(typeof openProUpgrade==='function')openProUpgrade('${_src}')">${flMsg('ui.feat.upgrade_pro', null, "✦ Upgrade to Pro")}</button>
        <span style="align-self:center;color:var(--dk-muted, #64748b);font-size:12px">$99 a month per seat, or $999 a year</span>
      </div>
      ${_proUpsellTeamLine(featureKey, opts)}
    </div>`;
  // No save callback — nothing here is editable. showModal always renders its
  // footer, so without an explicit label the dismiss button reads "Save" on a
  // dialog with nothing to save (reported 2026-07-24). The other informational
  // modals in the codebase all pass an acknowledgement label for exactly this
  // reason; this one had been missed. The real action is "✦ Upgrade to Pro" in
  // the body.
  // Jun, 27 Oct: no "Not what you needed? Tell me what you were trying to do" line under Upgrade any more.
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.features.dialog.modal.901d3d3640", { defaultValue: "<span>TTLab Pro · {{p0}}</span>", p0: c.title }) : (`<span>TTLab Pro · ${c.title}</span>`)), body, null, false, null, flMsg('ui.common.got_it', null, "Got it"));
}

