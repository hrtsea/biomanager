var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// TEST COMPARE WORKSPACE
// ============================================================
// Extracted from testing.js (was ~1,500 lines inline). Self-contained
// Test Compare feature: pick 2-N tests / samples / formulations →
// side-by-side parameter table with diff highlighting, aggregation
// (latest / mean±σ / median / trend), filters, smart picks, insights,
// saved views, and CSV/PNG/PDF export.
//
// All functions are globals (vanilla <script> namespace). It calls
// shared helpers that remain in testing.js (_resolveSpec, _evalPassFail,
// _measType, _testRollupStatus, _formatSpec, …) and the viz engine —
// load order is irrelevant since every reference resolves at runtime.
// ============================================================

// ---- Test compare ---------------------------------------------------
// Pick 2-N items (tests, samples, or formulations) → side-by-side
// parameter table with diff highlighting. In Samples/Formulations modes
// each cell rolls up multiple tests via the chosen aggregation (latest,
// mean±σ, median[range], or trend).

let _testCompareIds = [];                // Selected item ids for the ACTIVE mode
let _testCompareMode = 'tests';          // 'tests' | 'samples' | 'batches' | 'formulations'

// Central mode config — one row per Compare mode so adding a mode is a single
// table entry, not ~20 scattered ternaries. Modes group the SAME test-result
// pool by a different key (test → sample → batch → formulation, narrow→broad).
//   label=plural title · noun/singular=lowercase forms · aiNoun=phrase for the
//   AI prompt · pickerW=default picker width (px) · icon=sidebar-matched glyph.
const _TC_MODES = {
  tests:        { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.ui.object.99e90d768c", { defaultValue: "Tests" }) : ('Tests')),        noun: 'tests',        singular: 'Test',        aiNoun: 'test reports', pickerW: 300, icon: 'icns-svg/menu-bar/test-reports.svg?v=c10516d302', title: '' },
  samples:      { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.ui.object.6bf39110ef", { defaultValue: "Samples" }) : ('Samples')),      noun: 'samples',      singular: 'Sample',      aiNoun: 'samples',      pickerW: 340, icon: 'icns-svg/menu-bar/samples.svg?v=1159df3feb',      title: '' },
  batches:      { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.ui.object.064da4b63d", { defaultValue: "Batches" }) : ('Batches')),      noun: 'batches',      singular: 'Batch',       aiNoun: 'batches',      pickerW: 360, icon: 'icns-svg/menu-bar/batches.svg?v=75566534c3',      title: '' },
  formulations: { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.ui.object.5075c8c363", { defaultValue: "Formulas" }) : ('Formulas')), noun: 'formulas', singular: 'Formula', aiNoun: 'formulas', pickerW: 380, icon: 'icns-svg/menu-bar/formulas.svg?v=43baf9c27f',      title: '' },
};
// SEMANTIC order: narrow → broad (test → formulation). The roll-up reads this to
// decide what "strictly broader" means, and the snapshot iterates it, so it must
// stay in this direction. It is NOT the order the chips are drawn in.
const _TC_MODE_ORDER = ['tests', 'samples', 'batches', 'formulations'];
// DISPLAY order for the mode selector: the app's canonical entity order, the one
// the workflow strip shows in the topbar directly above these chips (Formulas →
// Batches → Samples → Tests). That is the physical lineage: a formula is mixed
// into a batch, a sample is drawn from that batch, and tests are run on the
// sample. The chips used to run narrow → broad, so the same four nouns appeared
// twice on one page pointing in opposite directions about 40px apart (Jun,
// 2026-09-20). Note this puts Batches BEFORE Samples, which the Stability level
// toggle had the other way round; both now follow the strip.
const _TC_MODE_DISPLAY = ['formulations', 'batches', 'samples', 'tests'];
// Config for a mode (defaults to the active mode); falls back to formulations.
const _tcMode = (m) => _TC_MODES[m || _testCompareMode] || _TC_MODES.formulations;

// Per-mode selection buckets. The modes have different id spaces, so we keep
// each mode's picks in its own bucket and save/restore on mode switch — so
// peeking at another mode doesn't wipe the selection you built up. Session-
// scoped (in-memory): a fresh Compare workspace / explicit open starts clean.
let _testCompareIdsByMode = { tests: [], samples: [], batches: [], formulations: [] };
let _testCompareAggregation = 'latest';  // 'latest' | 'mean' | 'median' | 'trend'
// A jump in from outside ("Compare these N" on a readings menu, Find by Results,
// a formula's compare button) reseeds ONE mode's picks and resets the filters.
// Both are deliberate (see openTestCompareWith), but both change the workspace
// under the user, so record enough to SAY so rather than prompt beforehand:
// a prompt would interrupt a one-click action, and answering it "keep my
// filters" would recreate the silent id-dropping the reset exists to prevent.
// _tcSeedGen counts explicit seeds; a bucket whose generation is older than the
// current seed holds picks from before this comparison was opened.
let _tcSeedGen = 0;
let _tcBucketGen = { tests: 0, samples: 0, batches: 0, formulations: 0 };
let _tcClearedFilters = null;   // the non-default filters the last seed cleared, or null
// Parameter order within each type group (13f): 'method' = the test panel's
// order (stable), 'az' = by name. A viewer preference, kept in localStorage.
let _testCompareParamSort = (() => { try { return localStorage.getItem('formlab_test_compare_param_sort') === 'az' ? 'az' : 'method'; } catch (_) { return 'method'; } })();
function _tcParamSortOpt() { return { sort: _testCompareParamSort }; }
// Item order (columns, or rows when transposed), and the chart's series with it (Jun, 10-22: "so #1, #2, #3 can
// appear in order"): 'newest' = the picker's order (latest test first), 'az' = by name, numbers as numbers
// (#2 before #10). A viewer preference like the parameter order, kept in localStorage.
let _testCompareItemSort = (() => { try { return localStorage.getItem('formlab_test_compare_item_sort') === 'az' ? 'az' : 'newest'; } catch (_) { return 'newest'; } })();
// The picked items in the active mode, in the order the table, the chart and the exports show them.
function _tcPickedItems() {
  const items = (typeof _testCompareItems === 'function' ? _testCompareItems() : []).filter(it => _testCompareIds.includes(it.id));
  if (_testCompareItemSort === 'az') items.sort((a, b) => flNatCmp(a.label, b.label));
  return items;
}
let _testCompareOrientation = 'params-rows'; // 'params-rows' (params down rows, items across columns) | 'params-cols' (transposed: items down rows, params across columns — matches CoA / spreadsheet conventions)
let _testCompareFilters = {
  dateRange:     'all',     // 'all' | '7d' | '30d' | '90d'
  projectId:     '__any__', // '__any__' | '__none__' | <projectId>
  passFail:      'any',     // 'any' | 'pass' | 'fail' | 'has-failure'
  controlSample: 'any',     // 'any' | 'include' | 'exclude'
};

// Picker layout (drag-resizable + collapsible). Both persist so the
// user's preferred picker width / collapsed state survives reloads
// and mode/filter changes within the workspace.
// Width is stored PER MODE because typical label lengths differ
// (Tests have short report names, Formulations have longer recipe
// names + project context) — so resizing in one mode shouldn't force
// the same width on another.
//
// Bounds are intentionally PERMISSIVE — the user explicitly asked
// for the slider to be able to push one side almost to zero so the
// other side dominates. The drag handler clamps dynamically against
// the actual workspace width (so the table is never starved of all
// space), but the persisted values stay in a wide range so an
// extreme choice survives reloads.
const _TC_PICKER_W_MIN = 60;     // ≈ chevron + count badge width
const _TC_PICKER_W_MAX = 2000;   // generous; real cap comes from viewport at drag time
const _TC_TABLE_W_RESERVE = 120; // table card never compresses below this
// Per-mode defaults tuned for typical label density (from the mode config).
const _TC_PICKER_W_DEFAULTS = Object.fromEntries(_TC_MODE_ORDER.map(m => [m, _TC_MODES[m].pickerW]));
let _testComparePickerWidths = (function () {
  // Start from the smart defaults
  const out = { ..._TC_PICKER_W_DEFAULTS };
  // Hydrate from per-mode dict if present
  try {
    const raw = localStorage.getItem('formlab_test_compare_picker_widths');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        _TC_MODE_ORDER.forEach(m => {
          const v = parseInt(parsed[m], 10);
          if (Number.isFinite(v) && v >= _TC_PICKER_W_MIN && v <= _TC_PICKER_W_MAX) {
            out[m] = v;
          }
        });
      }
    }
  } catch (_) {}
  // Migration: pre-per-mode value was stored under the old singular
  // key. If found and per-mode dict wasn't, copy it across all three
  // modes so the user's previous choice carries over. Then delete the
  // legacy key so we only honour the per-mode dict going forward.
  try {
    const legacyRaw = localStorage.getItem('formlab_test_compare_picker_width');
    const hadNewDict = !!localStorage.getItem('formlab_test_compare_picker_widths');
    if (legacyRaw && !hadNewDict) {
      const v = parseInt(legacyRaw, 10);
      if (Number.isFinite(v) && v >= _TC_PICKER_W_MIN && v <= _TC_PICKER_W_MAX) {
        out.tests = out.samples = out.formulations = v;
      }
      localStorage.removeItem('formlab_test_compare_picker_width');
    }
  } catch (_) {}
  return out;
})();

function _testComparePickerWidthForMode(mode) {
  return _testComparePickerWidths[mode] ?? _TC_PICKER_W_DEFAULTS[mode] ?? 340;
}
function _testComparePersistPickerWidths() {
  const val = (() => { try { return JSON.stringify(_testComparePickerWidths); } catch { return null; } })();
  if (val == null) return;
  // Route through saveViewPref so the change pings the Pro sync (cross-device).
  if (typeof saveViewPref === 'function') saveViewPref('formlab_test_compare_picker_widths', val);
  else { try { localStorage.setItem('formlab_test_compare_picker_widths', val); } catch (_) {} }
}

let _testComparePickerCollapsed = (function () {
  try { return localStorage.getItem('formlab_test_compare_picker_collapsed') === '1'; }
  catch (_) { return false; }
})();

// "Maximize data table" toggle — hides the controls bar AND the
// Smart Picks strip so the picker + comparison table get the freed
// vertical space. Once the user has nailed their selection, the
// controls are mostly noise; this collapse mode is for the
// reviewing / scanning phase.
let _testCompareControlsCollapsed = (function () {
  try { return localStorage.getItem('formlab_test_compare_controls_collapsed') === '1'; }
  catch (_) { return false; }
})();
function _testCompareToggleControlsCollapsed() {
  _testCompareControlsCollapsed = !_testCompareControlsCollapsed;
  try { localStorage.setItem('formlab_test_compare_controls_collapsed', _testCompareControlsCollapsed ? '1' : '0'); } catch (_) {}
  _testCompareRefreshPage();
}

// Mirror toggle for the table itself: hide the comparison table so
// the viz panel below it gets the freed space. Useful once you're
// in "stare at the chart" mode.
let _testCompareTableCollapsed = (function () {
  try { return localStorage.getItem('formlab_test_compare_table_collapsed') === '1'; }
  catch (_) { return false; }
})();
function _testCompareToggleTableCollapsed() {
  _testCompareTableCollapsed = !_testCompareTableCollapsed;
  try { localStorage.setItem('formlab_test_compare_table_collapsed', _testCompareTableCollapsed ? '1' : '0'); } catch (_) {}
  _testCompareRefreshPage();
}

// Entry point — preserved as openTestCompare() so existing call sites
// (e.g. the Test Reports topbar button) keep working. Compare is now a
// full-page workspace, not a modal, so it can breathe at any width.
function openTestCompare() {
  if (!(db.testResults || []).length) {
    toast(flMsg('ui.tcmp.no_reports', null, "No test reports to compare yet."));
    return;
  }
  navigate('test-compare');
}

// Seed the Test Compare workspace with a specific mode + item ids, then
// open it. Used by the AI assistant's `compare` action so "compare the
// test results of FRM-011 and FRM-012 side by side" lands on a populated
// side-by-side table instead of an empty picker. ids are validated for
// the mode by renderTestCompare()'s _testCompareKeepValidIds(), so an id
// with no test data is silently dropped. Returns false (with a toast) if
// there are no test reports at all.
// ── Back-stack support: a comparison you can return to ────────────────────
//
// Everything that decides WHAT is being compared lives in module variables, not
// in the route's params, so any test-compare entry on the back-stack redraws
// whatever the comparison currently holds. That is harmless while nothing
// replaces it in place, and wrong the moment something does: "Compare these N"
// on a readings menu swaps the mode, the picks, the aggregation and the filters
// while you are already on this page, and navigate() rightly treats
// same-view-same-params as an in-place refresh and pushes NOTHING. So Back
// skipped straight out of Compare and the comparison you were reading was gone
// for good (reported 2026-09-20).
//
// These two functions are the payload for a back-stack entry: what you were
// comparing, not how the page was laid out. Picker widths, collapsed sections
// and column widths are persisted PREFERENCES — rewinding those on Back would
// undo settings the user never navigated.
function _tcSnapshot() {
  return {
    mode: _testCompareMode,
    // All four buckets, so switching modes after a restore still finds the
    // picks each mode had, exactly as before the replace. The active mode's
    // bucket is merged first (_tcPicksForBucket), or a filter in force at push
    // time would narrow the picks Back restores.
    idsByMode: Object.fromEntries(_TC_MODE_ORDER.map(m => [m,
      (m === _testCompareMode ? _tcPicksForBucket() : (_testCompareIdsByMode[m] || [])).slice()])),
    ids: _tcPicksForBucket(),
    aggregation: _testCompareAggregation,
    orientation: _testCompareOrientation,
    filters: { ..._testCompareFilters },
  };
}
// Apply a snapshot. Defensive about every field: a snapshot can outlive the
// records it named (a report deleted in another tab, a mode renamed), and
// renderTestCompare's _testCompareKeepValidIds() drops ids that no longer
// resolve — so a stale entry degrades to a smaller comparison instead of an
// error. Unknown values fall back to what is already set.
function _tcRestoreState(snap) {
  if (!snap || typeof snap !== 'object') return false;
  if (_TC_MODE_ORDER.includes(snap.mode)) _testCompareMode = snap.mode;
  if (snap.idsByMode && typeof snap.idsByMode === 'object') {
    _TC_MODE_ORDER.forEach(m => {
      if (Array.isArray(snap.idsByMode[m])) _testCompareIdsByMode[m] = snap.idsByMode[m].filter(Boolean).slice();
    });
  }
  _testCompareIds = Array.isArray(snap.ids)
    ? snap.ids.filter(Boolean).slice()
    : (_testCompareIdsByMode[_testCompareMode] || []).slice();
  if (snap.aggregation) _testCompareAggregation = snap.aggregation;
  if (snap.orientation) _testCompareOrientation = snap.orientation;
  if (snap.filters && typeof snap.filters === 'object') _testCompareFilters = { ..._testCompareFilters, ...snap.filters };
  // Restoring is an explicit request for exactly this comparison, so nothing in
  // it is "from before" any more, and there is no cleared filter to offer back.
  _TC_MODE_ORDER.forEach(m => { _tcBucketGen[m] = _tcSeedGen; });
  _tcClearedFilters = null;
  return true;
}
// Any navigation AWAY from Compare stamps the live comparison onto the pushed
// history entry (router.js consults this when it pushes, and when goBack pushes
// its forward entry). Drilling into a report and coming back has always landed
// on the same module state by luck; this makes it true by construction, and is
// what lets Forward return to the comparison a Back just left.
window._viewReturnCapturers = window._viewReturnCapturers || {};
window._viewReturnCapturers['test-compare'] = () => ({ tcRestore: _tcSnapshot() });

function openTestCompareWith(mode, ids) {
  if (!(db.testResults || []).length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.message.toast.a7ceda2caa", { defaultValue: "No test reports to compare yet." }) : ('No test reports to compare yet.'))); return false; }
  // Replacing a comparison that is already on screen: record the one being
  // replaced, because navigate() will read this as an in-place refresh and push
  // nothing (see _tcSnapshot). pushNavHistory is the router's primitive for an
  // in-view state change, and it leaves _currentParams alone, so the navigate()
  // below stays a refresh and no duplicate entry appears. pushNavHistory also
  // consumes the armed return hint, so for an n=N chip (flArmBadgeReturn put the
  // cell's key there, and navigate would have discarded it on a refresh) Back
  // blinks the chip you clicked, like every other drill-down in the app.
  const _ownEntry = currentView === 'test-compare' && typeof pushNavHistory === 'function';
  if (_ownEntry) pushNavHistory('test-compare', { tcRestore: _tcSnapshot() });
  _testCompareMode = _TC_MODE_ORDER.includes(mode) ? mode : 'formulations';
  if (_testCompareMode === 'tests') _testCompareAggregation = 'latest';
  // Reset the pool filters to defaults on an explicit seed. Otherwise a stale
  // filter from a prior workspace session (a project narrow, pass/fail, date
  // range, control-sample exclusion) would shrink the item pool and silently
  // DROP some of the seeded ids in _testCompareKeepValidIds — so the caller asks
  // for N and only sees fewer, with no explanation.
  // Remember any filter this reset is about to drop, so the page can offer it
  // back with its cost stated instead of silently narrowing/widening the pool.
  const _wasSet = Object.entries(_testCompareFilters).filter(([k, v]) => v !== _TC_FILTERS_OFF[k]);
  _tcClearedFilters = _wasSet.length ? { ..._testCompareFilters } : null;
  _testCompareFilters = { ..._TC_FILTERS_OFF };
  _testCompareIds = Array.isArray(ids) ? ids.filter(Boolean) : [];
  // Fresh entry: scroll the picker to the first seeded item once it mounts
  // (see _tcConsumePickerScroll) — a project-grouped list otherwise leaves the
  // caller's own item scrolled off screen with no visual confirmation.
  _tcPickerScrollTo = _testCompareIds[0] || null;
  // Explicit open reseeds this mode's bucket; other modes' buckets from a prior
  // in-workspace session are left as-is (switching to them still restores them).
  _testCompareIdsByMode[_testCompareMode] = _testCompareIds.slice();
  // This seeded mode is current by definition; every other mode's bucket now
  // predates the jump, which is what the notice reports.
  _tcSeedGen++;
  _tcBucketGen[_testCompareMode] = _tcSeedGen;
  // Fresh entry: a saved offset is about a list that no longer means the same
  // thing, and could scroll the seeded picks off screen.
  if (typeof flPickScrollForget === 'function') flPickScrollForget('compare');
  // We pushed our own entry above, so tell navigate not to push one: by now the
  // module state is already the NEW comparison, and navigate's own stamp (the
  // capturer) would record that as if it were the past — Back would return to
  // the comparison you just opened and read as doing nothing. Passing null
  // params also clears the restore marker a previous Back left on the route, so
  // repeat trips through here stay a single Back step each.
  navigate('test-compare', null, _ownEntry);
  return true;
}

function renderTestCompare(params) {
  // Arriving through the router with a snapshot on the entry (Back, or Forward
  // onto a comparison that was left behind): rebuild what was being compared
  // before painting. Only the route passes params; every in-place repaint in
  // this file calls renderTestCompare() bare, so a redraw can never re-apply a
  // snapshot and fight the user.
  if (params && params.tcRestore) _tcRestoreState(params.tcRestore);
  document.getElementById('page-title').textContent = flMsg('ui.compare.title', null, "Compare Results");
  // Re-apply dark mode body class from stored preference. This view
  // owns the dark-mode toggle, so apply or strip to match the user's
  // choice each time we land here (renderTesting/renderTestDetail
  // unconditionally strip the class).
  document.body.classList.toggle('testing-dark', !!_testDarkMode);
  document.getElementById('topbar-actions').innerHTML = _testCompareTopbarHtml();
  // Drop stale ids that no longer correspond to a visible item under the current mode/filters
  _testCompareIds = _testCompareKeepValidIds();
  const content = document.getElementById('content');
  // An in-place repaint (picking/removing items, filters) keeps the page and the
  // table where they were; a fresh arrival (no table yet) starts at the top.
  const keepScroll = document.getElementById('tc-scroll') ? flScrollSnapshot(content) : () => {};
  content.innerHTML = _testComparePageHtml();
  keepScroll();
  // Mount the viz engine into its slot. Re-mount on every render so the
  // engine picks up the latest adapter context (mode, selection, etc.).
  // Restore again once the chart has its height back.
  requestAnimationFrame(() => { _testCompareMountViz(); keepScroll(); });
}

// Build the adapter the viz engine reads. Pure data-access — no UI.
// The adapter pulls from the same _testCompareItems / _testCompareIds /
// _testCompareAggregateCell helpers the table uses, so the chart and
// the table always show identical numbers.
function _testCompareBuildAdapter() {
  const selectedItems = () => _tcPickedItems();
  return {
    stateKey:  'compare',
    // Chart bars / heatmap cells open the readings behind them.
    readingsFor: (item, param) => _tcReadingsFor(item, param),
    modeLabel: _tcMode().label,
    modeColor: typeof _testCompareModeColor === 'function' ? _testCompareModeColor(_testCompareMode) : '#2563eb',
    itemNoun:  _tcMode().noun,
    // One item is a summary of its own results; the plots that compare items say how many they need (Jun, 1 Nov).
    minItems:  1,
    getItems:  () => selectedItems(),
    // A plot mark that stands for one parameter (a PCA arrow) ranks the items by it: Test Analytics → Rankings, that
    // parameter, filtered to the formulas behind these items, rows at the matching grain (Jun, 23 Oct).
    openParam: (param, items) => {
      if (typeof _taState === 'undefined') return false;
      const base = String(param || '').split(' · ')[0].trim();   // "Viscosity · 40 °C" → "Viscosity"
      const fid = (it) => {
        if (_testCompareMode === 'formulations') return it.id;
        if (_testCompareMode === 'batches') return ((db.batches || []).find(b => b.id === it.id) || {}).formulationId;
        const sid = _testCompareMode === 'samples' ? it.id : ((db.testResults || []).find(t => t.id === it.id) || {}).sampleId;
        const smp = (db.samples || []).find(x => x.id === sid);
        return smp && (smp.formulationId || ((db.batches || []).find(b => b.id === smp.batchId) || {}).formulationId);
      };
      const fids = [...new Set((items || []).map(fid).filter(Boolean))];
      Object.assign(_taState, { mode: 'rankings', rankingsParam: base, formulationIds: fids, projectIds: [], panelIds: [], labs: [], performers: [],
        rankingsGrain: { formulations: 'formulation', batches: 'batch' }[_testCompareMode] || 'sample' });
      if (typeof _taPersist === 'function') _taPersist();
      navigate('test-analytics');
      if (typeof toast === 'function') toast(fids.length === 1 ? flMsg('ui.tcmp.ranked_one', { base: base }, "{{base}} ranked across 1 formula from the comparison.") : flMsg('ui.tcmp.ranked_many', { base: base, n: fids.length }, "{{base}} ranked across {{n}} formulas from the comparison."));
      return true;
    },
    // A plot mark that stands for one item (the PCA map's dots) opens it (Jun, 23 Oct).
    openItem: (it) => {
      const R = { tests: ['test-detail', 'testResults'], samples: ['sample-detail', 'samples'], batches: ['batch-detail', 'batches'], formulations: ['formulation-detail', 'formulations'] }[_testCompareMode];
      if (!R || !it || !(db[R[1]] || []).some(x => x && x.id === it.id)) return false;
      navigate(R[0], it.id);
      return true;
    },
    getParams: () => {
      return flParamOrder(selectedItems(), _tcParamSortOpt());   // grouped by type, as the table (13e)
    },
    // Long parameter names ("Foam height (cylinder) · 25 °C") → horizontal
    // Grouped bar, same rule as Formula Compare (build 29t).
    horizontalWhenLong: true,
    // Unit of a parameter, from the picked items' own measurements; a
    // condition-split name ("pH · 25 °C") maps back to its parameter.
    unitFor: (param) => {
      for (const it of selectedItems()) for (const t of (it.tests || [])) for (const m of (t.measurements || [])) {
        const p = (m.parameter || '').trim();
        if (m.unit && (p === param || param.startsWith(p + ' · '))) return m.unit;
      }
      return '';
    },
    getCell: (item, param) =>
      typeof _testCompareAggregateCell === 'function'
        ? _testCompareAggregateCell(item, param) || { html: '—', compareKey: null }
        : { html: '—', compareKey: null },
    // The readings of the series the bar plots (the primary run condition),
    // so a box plot never pools an ambient arm with a 40 °C one while the bar
    // beside it shows only the ambient.
    getReplicates: (item, paramName) => {
      const { series } = _tcCellRollup(item, paramName);
      return series.length ? series[0].readings.map(r => r.value).filter(Number.isFinite) : [];
    },
    getSpec: (paramName) => {
      // Most-recent spec for this parameter across selected items.
      // Uses _resolveSpec so template-level spec (Phase A+) is honored
      // for measurements without an explicit override.
      let best = null, bestTime = 0;
      selectedItems().forEach(it => (it.tests || []).forEach(t => {
        const tt = t.testDate ? new Date(t.testDate).getTime() : 0;
        (t.measurements || []).forEach(m => {
          if ((m.parameter || '').trim() !== paramName) return;
          const spec = _resolveSpec(m, t.templateId).spec;
          if (!spec) return;
          if (tt >= bestTime) { best = spec; bestTime = tt; }
        });
      }));
      return best;
    },
    // The same series the bar plots (12v): the primary run-condition arm, each
    // date's readings averaged, values by the shared rules (flMeasNum). It
    // parsed m.value directly — a curve plotted as its point count, an
    // ordinal by its label's digits — and pooled every condition arm.
    getTimeSeries: (item, paramName) => {
      const { series } = _tcCellRollup(item, paramName);
      if (!series.length) return [];
      const byDay = new Map();
      (series[0].readings || []).forEach(r => {
        const d = r.date ? new Date(r.date) : null;
        if (!d || isNaN(d.getTime()) || !Number.isFinite(r.value)) return;
        const k = d.toISOString().slice(0, 10);
        if (!byDay.has(k)) byDay.set(k, { date: new Date(k + 'T00:00:00'), sum: 0, n: 0 });
        const e = byDay.get(k); e.sum += r.value; e.n++;
      });
      return [...byDay.values()].sort((a, b) => a.date - b.date).map(e => ({ date: e.date, value: e.sum / e.n, n: e.n }));
    },
    // The latest test date's verdict for this (item, parameter), by the
    // table's rule (12v): any replicate failing fails it; all passing passes;
    // otherwise untested. It took whichever replicate came last, so a
    // passing third reading hid a failing first one.
    getPassFail: (item, paramName) => {
      // The plain parameter's condition (13r): no run condition when there is
      // any, else the one with the most readings — the cell's first line. It
      // took the latest date across every condition.
      const ck = (m, t) => (typeof flReadingCondKey === 'function') ? flReadingCondKey(m, t) : '';
      const cn = new Map();
      (item.tests || []).forEach(t => (t.measurements || []).forEach(m => { if ((m.parameter || '').trim() === paramName) cn.set(ck(m, t), (cn.get(ck(m, t)) || 0) + 1); }));
      const prim = [...cn.keys()].sort((x, y) => ((x ? 1 : 0) - (y ? 1 : 0)) || (cn.get(y) - cn.get(x)) || x.localeCompare(y))[0];
      let bestTime = -Infinity;
      const onDate = [];
      (item.tests || []).forEach(t => {
        const tt = t.testDate ? new Date(t.testDate).getTime() : 0;
        (t.measurements || []).forEach(m => {
          if ((m.parameter || '').trim() !== paramName) return;
          if (ck(m, t) !== prim) return;
          if (tt > bestTime) { bestTime = tt; onDate.length = 0; }
          if (tt === bestTime) onDate.push({ m, t });
        });
      });
      if (!onDate.length) return { status: 'no-criteria', measurement: null };
      const verdicts = onDate.map(({ m, t }) => {
        const spec = _resolveSpec(m, t.templateId).spec;
        return { m, s: spec && typeof _evalPassFail === 'function' ? _evalPassFail(m, t.templateId) : 'no-criteria' };
      });
      const fail = verdicts.find(v => v.s === 'fail');
      if (fail) return { status: 'fail', measurement: fail.m };
      const judged = verdicts.filter(v => v.s !== 'no-criteria');
      if (!judged.length) return { status: 'no-criteria', measurement: verdicts[verdicts.length - 1].m };
      const untested = judged.find(v => v.s === 'untested');
      if (untested) return { status: 'untested', measurement: untested.m };
      return { status: 'pass', measurement: judged[judged.length - 1].m };
    },
    hasReplicates: (items) => items.some(it => (it.tests || []).length >= 2),
    // Engine pings this when an in-engine action (e.g. table-header
    // scope click) needs the host to refresh its own DOM too.
    onRefreshRequest: () => { if (typeof _testCompareRefreshPage === 'function') _testCompareRefreshPage(); },
  };
}

// The picker and the comparison scroll independently (25n, Jun 2026-10-16: "should pick tests
// and comparison/visualize views scroll independently?"). The picker card is sticky just under
// the frozen Compare / Filters band and fits the window below it, scrolling its own list; the
// page scroll moves the table and charts beside it. The band's height changes (controls shown
// or hidden, the mode-switch notice), so it is measured, not assumed.
let _tcHeadRO = null;
function _tcWatchStickyHead() {
  const ws = document.getElementById('test-compare-workspace');
  const head = ws && ws.querySelector('.tc-sticky-head');
  if (!ws || !head) return;
  const apply = () => { ws.style.setProperty('--tc-head-h', head.offsetHeight + 'px'); };
  apply();
  if (typeof ResizeObserver === 'undefined') return;
  if (_tcHeadRO) _tcHeadRO.disconnect();
  _tcHeadRO = new ResizeObserver(apply);
  _tcHeadRO.observe(head);
}
// A soft stop on the way back up (25p, Jun: "maybe add a bit top edge chain too? so it is a bit
// harder to bring back the Smart picks bar?"). Scrolling the page up settles where the smart
// picks are just hidden under the frozen band; going past it takes a deliberate push: about
// 140 px more of upward scroll, or a new scroll after a short pause. Momentum from the swipe
// that arrived is held, so the bar doesn't slide back in on its own. Wheel / trackpad only:
// the scrollbar, keys and a jump to the top are untouched.
// Tuning history: 25q made it firmer for a Magic Mouse (longer dwell, a pause before a push
// counts); 25r asked for about two swipes. Both were chasing the real bugs fixed in 25s (a short
// scroll down never armed the stop) and 25t (Jun: "hiding smart picks works, but it feels a bit
// loose. reshowing takes 2 edge reaches, see if there is a reset error" — yes: a push only began
// after a 250 ms pause, and a Magic Mouse's momentum coasts for a second or two, so a swipe made
// while it coasted counted as more momentum and was swallowed; only a swipe after it settled got
// through). Now a new swipe is recognised by its shape: momentum only ever fades, so an event
// clearly stronger than the one before is a fresh swipe, and so is any event after a pause.
// One firm swipe (~300–760 px since 25v, at most 30 px counted per event) brings the Smart picks back; hiding
// them takes a short push down (~40 px) rather than any touch.
// 25v (Jun: "reshowing is too rigid for short scroll of the right view, and too loose for long
// scroll"): how firm the stop is depends on how it was reached. From rest, a short scroll or the
// down-snap, ~300 px of swipe reshows; arriving on a long scroll that is still going (its rhythm
// or momentum), the stop is firmer the further it came, up to _TC_DETENT_FAR (half the distance
// travelled is added). A pause of _TC_DETENT_IDLE puts it back to _TC_DETENT_PUSH.
// 25w (Jun: "slow scrolling feels natural, fast scrolling still too loose"): a scroll up with any
// event over _TC_DETENT_FAST px is fast, and its stop is the firmest, _TC_DETENT_FIRM (a second
// swipe straight after still gets through); a rest of _TC_DETENT_REST makes it light again.
const _TC_DETENT_FAST = 50, _TC_DETENT_FIRM = 900, _TC_DETENT_REST = 600;
const _TC_DETENT_PUSH = 300, _TC_DETENT_FAR = 760, _TC_DETENT_HIDE = 40, _TC_DETENT_GAP = 180, _TC_DETENT_IDLE = 900, _TC_DETENT_DWELL = 200, _TC_DETENT_STEP = 30;
// phase 'hold': the stream that arrived (incl. its momentum) is swallowed, nothing counted;
// a new swipe (_tcIsNewSwipe) starts 'push', counted toward _TC_DETENT_PUSH; a push that stalls
// for _TC_DETENT_IDLE starts over. `prev` is the size of the last event, for spotting a new swipe.
// `need` is what this stop takes to push through; _tcUpRun is the current scroll up (where it
// started, its last event), so an arrival knows how far it came.
let _tcDetent = { armed: false, phase: 'hold', held: 0, need: _TC_DETENT_PUSH, last: 0, at: 0, prev: 0, down: 0, downLast: 0 };
let _tcUpRun = { from: 0, last: 0, peak: 0 };
function _tcIsNewSwipe(abs, prev, gap) {
  return gap >= _TC_DETENT_GAP || abs >= Math.max(prev * 1.6, prev + 6);
}
function _tcDetentY() {
  const c = document.getElementById('content');
  const ws = document.getElementById('test-compare-workspace');
  const band = ws && ws.querySelector('.tc-sticky-head');
  const row = document.getElementById('tc-row');
  if (!c || !band || !row || !band.nextElementSibling || band.nextElementSibling === row) return null;   // no smart picks shown
  return Math.max(0, Math.round(c.scrollTop + row.getBoundingClientRect().top - band.getBoundingClientRect().bottom - 12));
}
function _tcArmDetent(now, abs, travel, peak) {
  const keepDown = _tcDetent.down;
  const need = (peak || 0) > _TC_DETENT_FAST ? _TC_DETENT_FIRM : Math.min(_TC_DETENT_FAR, _TC_DETENT_PUSH + Math.max(0, travel || 0) / 2);
  _tcDetent = { armed: true, phase: 'hold', held: 0, need, last: now, at: now, prev: abs || 0, down: 0, downLast: 0 };
  return keepDown;
}
function _tcDetentWheel(e) {
  if (!e.deltaY || e.ctrlKey || !document.getElementById('test-compare-workspace')) return;
  const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
  const now = Date.now();
  // Down from above the stop (25s): the Smart picks are either shown or hidden, never half. A
  // short push down (~40 px, 25t) hides them by going straight to the stop, which arms it.
  if (dy > 0) {
    _tcUpRun.last = 0;   // a scroll down ends any scroll up
    // A list, table or plot under the pointer that can still scroll down scrolls itself.
    for (let t = e.target; t && t !== e.currentTarget; t = t.parentElement) {
      if (t.scrollHeight > t.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(t).overflowY) && t.scrollTop + t.clientHeight < t.scrollHeight - 1) return;
    }
    const cd = e.currentTarget, yd = _tcDetentY();
    if (yd == null || yd <= 0 || cd.scrollTop >= yd - 4 || cd.scrollHeight - cd.clientHeight < yd) return;
    e.preventDefault();
    const d = _tcDetent;
    if (now - d.downLast > _TC_DETENT_IDLE) d.down = 0;
    d.down += Math.min(dy, _TC_DETENT_STEP); d.downLast = now;
    if (d.down >= _TC_DETENT_HIDE) { cd.scrollTop = yd; _tcArmDetent(now, Math.abs(dy)); }
    return;
  }
  // Only the page's own scroll: a wheel over the picker list, a table or a plot that can still
  // scroll up scrolls that.
  for (let t = e.target; t && t !== e.currentTarget; t = t.parentElement) {
    if (t.scrollHeight > t.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(t).overflowY) && t.scrollTop > 0) return;
  }
  const c = e.currentTarget, y = _tcDetentY();
  if (y == null || y <= 0) return;
  const abs = -dy;
  if (now - _tcUpRun.last > _TC_DETENT_IDLE) { _tcUpRun.from = c.scrollTop; _tcUpRun.peak = 0; }
  _tcUpRun.last = now; _tcUpRun.peak = Math.max(_tcUpRun.peak, abs);
  // ±4 px counts as at the stop: the sticky band's sub-pixel layout moves y by a pixel or two.
  if (c.scrollTop > y + 4) {   // above the stop: settle there instead of running past it
    if (c.scrollTop + dy < y) { e.preventDefault(); c.scrollTop = y; _tcArmDetent(now, abs, _tcUpRun.from - y, _tcUpRun.peak); }
    return;
  }
  const d = _tcDetent;
  if (!d.armed || c.scrollTop < y - 4) return;   // never stopped here, or already through
  const gap = now - d.last, prev = d.prev;
  d.last = now; d.prev = abs;
  if (gap > _TC_DETENT_REST) d.need = _TC_DETENT_PUSH;   // came to rest: back to the light stop
  if (d.phase === 'hold') {
    if (now - d.at < _TC_DETENT_DWELL || !_tcIsNewSwipe(abs, prev, gap)) { e.preventDefault(); return; }   // the arriving stream / momentum
    d.phase = 'push'; d.held = 0;
  } else if (gap > _TC_DETENT_IDLE) d.held = 0;   // a stalled push starts over
  d.held += Math.min(abs, _TC_DETENT_STEP);
  if (d.held < d.need) { e.preventDefault(); return; }
  d.armed = false;   // pushed through: let it go
}
function _tcInstallDetent() {
  const c = document.getElementById('content');
  if (!c || c._tcDetent) return;
  c._tcDetent = true;
  c.addEventListener('wheel', _tcDetentWheel, { passive: false });
}
function _testCompareMountViz() {
  _tcWatchStickyHead();
  _tcInstallDetent();
  const mount = document.getElementById('test-compare-viz-mount');
  if (mount && typeof vizEngine !== 'undefined' && vizEngine.mount) {
    vizEngine.mount(mount, _testCompareBuildAdapter());
  }
  _tcConsumePickerScroll();
  _tcConsumePickerFocus();
  requestAnimationFrame(_tcConsumeFocusParam);
}

// One-shot, set by a hand-off that was looking at ONE parameter (Stability →
// Compare, build 28w): Compare shows every parameter, so bring that one's row
// (or column, when transposed) into view inside the table and flash it. A
// by-condition split names rows "pH · 25 °C", so those match "pH" too. Scrolls
// #tc-scroll only, never the page.
let _tcFocusParamPending = null;
function _tcConsumeFocusParam() {
  const p = _tcFocusParamPending;
  _tcFocusParamPending = null;
  const sc = document.getElementById('tc-scroll');
  if (!p || !sc) return;
  const match = name => name === p || name.startsWith(p + ' · ');
  const rows = [...sc.querySelectorAll('tr[data-tc-param]')].filter(r => match(r.dataset.tcParam));
  const cols = rows.length ? [] : [...sc.querySelectorAll('th[data-col-key^="__pcol__"]')].filter(th => match(th.dataset.colKey.slice(8)));
  const hits = rows.length ? rows : cols;
  if (!hits.length) return;
  const sr = sc.getBoundingClientRect(), hr = hits[0].getBoundingClientRect();
  if (rows.length) sc.scrollTo({ top: Math.max(0, hr.top - sr.top + sc.scrollTop - 40), behavior: 'smooth' });
  else sc.scrollTo({ left: Math.max(0, hr.left - sr.left + sc.scrollLeft - 220), behavior: 'smooth' });
  if (typeof flPaintRowFlash === 'function' && typeof FL_RETURN_FLASH !== 'undefined')
    hits.forEach(el => flPaintRowFlash(el, FL_RETURN_FLASH, 'background-color 0.6s', 1800));
}

// One-shot: consumed and nulled the first time the picker mounts after a
// fresh seed, so later in-place re-renders (filters, toggling picks) don't
// keep re-scrolling/re-flashing a row the user has already moved on from.
let _tcPickerScrollTo = null;
// One-shot, set by a hand-off that arrives with only ONE item (Find by
// Results → "Compare 1 match"): Compare needs two, so open the picker if it
// was collapsed and put the cursor in its search box (build 34k).
let _tcFocusPickerOnce = false;
function _tcArmPickerFocus() {
  _tcFocusPickerOnce = true;
  if (_testComparePickerCollapsed) _testComparePickerCollapsed = false;   // this visit only; the saved pref is untouched
}
function _tcConsumePickerFocus() {
  if (!_tcFocusPickerOnce) return;
  _tcFocusPickerOnce = false;
  const box = document.querySelector('#test-compare-list .fl-pick-search, #tc-row .fl-pick-search');
  if (box) { try { box.focus({ preventScroll: true }); } catch (_) { box.focus(); } }
}
function _tcConsumePickerScroll() {
  if (!_tcPickerScrollTo) return;
  const id = _tcPickerScrollTo;
  _tcPickerScrollTo = null;
  if (_testComparePickerCollapsed) return;
  const row = document.querySelector(`#test-compare-list [data-fl-pick-row="${CSS.escape(id)}"]`);
  if (!row) return;
  if (typeof flPickReveal === 'function') flPickReveal(row, 'center');
  if (typeof flPaintRowFlash === 'function' && typeof FL_RETURN_FLASH !== 'undefined') {
    flPaintRowFlash(row, FL_RETURN_FLASH, 'background-color 0.6s', 1800);
  }
}

function _testComparePageHtml() {
  const items = _testCompareItems();
  const itemNoun = _tcMode().noun;

  // Accent colour for the resizer grip (--tc-accent). The cards themselves no
  // longer carry a 3px accent strip on top: it colour-coded the mode back when
  // modes had different colours, and once every mode went blue it said nothing
  // (Jun, 2026-09-24: "why are there blue top borders"). Plain cards, as
  // everywhere else.
  const accent = _testCompareModeColor(_testCompareMode);
  const cardBaseStyle = `flex-direction:column;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:12px;padding:10px`;
  const collapsed = _testComparePickerCollapsed;
  const pickerWidth = _testComparePickerWidthForMode(_testCompareMode);
  const ctrlCollapsed = _testCompareControlsCollapsed;
  // `min-width:0` + `overflow:hidden` are CRUCIAL: flex items default
  // to min-width:auto, which means the browser refuses to shrink them
  // below their min-content size. In Formulations mode the long
  // recipe labels (e.g. "Sourdough Bread (Salt = 2.5%)") create a
  // large min-content footprint that silently blocks the drag clamp.
  // Explicit min-width:0 makes the flex basis we set authoritative,
  // and overflow:hidden clips any content that does overshoot.
  const pickerStyle = collapsed
    ? `flex:0 0 22px;display:flex;min-height:0;min-width:0;max-height:calc(var(--fl-vh, 100vh) - 280px);align-items:flex-start`
    : `flex:0 0 ${pickerWidth}px;max-width:45%;display:flex;min-height:0;min-width:0;overflow:hidden;max-height:calc(var(--fl-vh, 100vh) - 280px);${cardBaseStyle}`;

  const pickerContent = collapsed
    ? `<button class="asm-sidebar-toggle tc-picker-rail" onclick="_testCompareToggleCollapsed()" aria-label="${flMsg('ui.stab.expand_picker', null, "Expand picker")}" aria-expanded="false"><span class="asm-sidebar-tablbl tc-picker-rail-lbl">${flMsg('ui.tcmp.picker_rail', { n: _testCompareIds.length }, "Picker · {{n}}")}</span></button>`
    : `${_testComparePickerInnerHtml(items, itemNoun)}`;

  // When the controls bar is collapsed, the picker + table get to
  // reach higher because they don't have to leave room for ~170 px
  // of controls + smart picks above them.
  // The picker is pinned under the Compare / Filters band and scrolls its own list (25n), so
  // it is as tall as the window below that band: --tc-head-h is the band's measured height
  // (_tcWatchStickyHead), 104 px = the topbar (56), the 12 px gap under the band and 36 px below:
  // the page's own bottom padding (24) + 12, so at the very end of the page the row's edge never
  // reaches the pinned picker and nudges it up with the page (25o, it drifted 12 px there).
  const rowMaxHeight = 'calc(var(--fl-vh, 100vh) - var(--tc-head-h, 206px) - 104px)';

  return `
    <div id="test-compare-workspace" style="display:flex;flex-direction:column;gap:12px;min-height:calc(var(--fl-vh, 100vh) - 130px);--tc-accent:${accent}">
      <!-- Print-only header — hidden on screen, shown in @media print so the PDF has context -->
      <div id="test-compare-print-header" style="display:none">
        ${_testComparePrintHeaderHtml()}
      </div>
      <!-- The Compare row and the Filters bar freeze together at the top (25m, Jun 2026-10-16:
           "when scrolling up, should we keep compare row freezed like filters row?"): one
           sticky band, so they never overlap or leave a gap. Smart picks still scroll away. -->
      <div class="tc-sticky-head">
        ${_testCompareModeBarHtml()}
        ${_tcJumpNoticeHtml()}
        ${ctrlCollapsed ? _testCompareCollapsedSummaryHtml() : _testCompareControlsHtml()}
      </div>
      ${ctrlCollapsed ? '' : _testCompareSuggestionsHtml()}
      <div id="tc-row" style="display:flex;gap:0;align-items:flex-start;flex:0 0 auto;min-height:0">
        <div id="test-compare-picker-card" class="${collapsed ? 'is-collapsed' : ''}" style="${pickerStyle.replace('calc(var(--fl-vh, 100vh) - 280px)', rowMaxHeight)}">
          ${pickerContent}
        </div>
        ${collapsed
          ? '<div class="tc-row-gap" style="width:14px"></div>'
          : `<div class="test-compare-resizer" onmousedown="_testCompareResizeStart(event)" title="${flMsg('ui.tcmp.picker_resize_tip', null, "Drag to resize the picker, or click ‹ to collapse it entirely")}"></div>`}
        <!-- Right-hand column: comparison table ABOVE the visualization, both
             beside the picker — so the plot starts where the table ends instead
             of below the whole picker/table row, and it widens to the full
             remaining width whenever the picker is collapsed or narrowed. -->
        <div id="test-compare-right-col" style="flex:1;min-width:${_TC_TABLE_W_RESERVE}px;display:flex;flex-direction:column;gap:10px;min-height:0">
        <div style="flex:0 1 auto;min-width:0;display:flex;overflow:hidden;${_testCompareTableCollapsed ? '' : `max-height:${rowMaxHeight};`}${cardBaseStyle}">
          <!-- Table-card header: a thin row with a collapse chevron.
               Same affordance pattern as the controls / picker / insights
               toggles, so the user has a consistent "<span class="fl-tri fl-tri-down"></span>/<span class="fl-tri fl-tri-right"></span> to collapse"
               vocabulary across the workspace. -->
          <div class="fl-print-hide" style="display:flex;align-items:center;gap:6px 8px;flex-wrap:wrap;padding-bottom:6px;border-bottom:1px dashed var(--border);margin-bottom:8px;flex-shrink:0">
            <span style="font-size:11.5px;font-weight:700;color:var(--dk-text, #0f172a);text-transform:uppercase;letter-spacing:0.04em;white-space:nowrap;flex:0 0 auto"><img class="emoji-icon-sm" src="icns-svg/menu-bar/formulas.svg?v=43baf9c27f" alt=""> ${flMsg('ui.tcmp.table_title', null, "Comparison Table")}</span>
            <span style="flex:1"></span>
            ${_testCompareTableCollapsed ? '' : `<span style="display:inline-flex;align-items:center;gap:6px 12px;flex-wrap:wrap;justify-content:flex-end">${_tcTableDisplayCtlHtml()}</span>`}
            <button type="button" class="btn btn-secondary btn-sm" style="flex-shrink:0" onclick="_testCompareToggleTableCollapsed()">
              ${_testCompareTableCollapsed ? '<span class="fl-tri fl-tri-right"></span> ' + flMsg('ui.tcmp.show_table', null, "Show table") : '<span class="fl-tri fl-tri-down"></span> ' + flMsg('ui.tcmp.hide_table', null, "Hide table")}
            </button>
          </div>
          ${_testCompareTableCollapsed
            ? `<div class="fl-note"><span><strong id="test-compare-hidden-count">${_testCompareIds.length}</strong> ${flMsg('ui.tcmp.selected_hidden', { n: _testCompareIds.length, noun: esc(itemNoun) }, "{{n}} {{noun}} selected. Table hidden.")}</span></div>`
            : `<div id="test-compare-insights-wrap">
                 ${_testCompareInsightsHtml()}
               </div>
               <div id="test-compare-strip-wrap">
                 ${_testCompareSelectedStripHtml()}
               </div>
               ${typeof _vizScopeHintBannerHtml === 'function' ? _vizScopeHintBannerHtml() : ''}
               <div id="test-compare-table" style="flex:1;min-height:0;overflow:visible;display:flex;flex-direction:column">
                 ${_testCompareTableHtml()}
               </div>`}
        </div>
        <!-- Visualization panel — under the table in the right column.
             Renders any of 14 plot types using the same selection +
             filters + aggregation the comparison table uses. -->
        <!-- Viz engine mount point — populated after render via vizEngine.mount(el, compareAdapter) -->
        <div id="test-compare-viz-mount" style="min-width:0"></div>
        </div>
      </div>
    </div>`;
}

// Thin summary bar shown when the controls + Smart Picks are
// collapsed via the "maximize data table" toggle. Surfaces the
// current configuration so the user doesn't lose context, plus a
// chevron to expand back. Mirrors the active mode color on the
// left edge for consistency with the picker / table accent.
function _testCompareCollapsedSummaryHtml() {
  const accent = _testCompareModeColor(_testCompareMode);
  const f = _testCompareFilters;
  const proj = (f.projectId === '__any__') ? '' :
               (f.projectId === '__none__') ? flMsg('ui.tcmp.project_none', null, "Project: (none)") :
               `Project: ${(db.projects.find(p => p.id === f.projectId)?.name || '?')}`;
  const bits = [
    `<strong><span id="test-compare-summary-count">${_testCompareIds.length}</span> ${flMsg('ui.tcmp.summary_selected', null, "selected")}</strong>`,
    f.dateRange !== 'all' && `<span style="color:var(--dk-text-3, #475569)">Date: ${esc(f.dateRange)}</span>`,
    proj && `<span style="color:var(--dk-text-3, #475569)">${esc(proj)}</span>`,
    f.passFail !== 'any' && `<span style="color:var(--dk-text-3, #475569)">Status: ${esc(f.passFail)}</span>`,
    f.controlSample !== 'any' && `<span style="color:var(--dk-text-3, #475569)">Control: ${esc(f.controlSample)}</span>`,
    _testCompareMode !== 'tests' && _testCompareAggregation !== 'latest' && `<span style="color:var(--dk-text-3, #475569)">Agg: ${esc(_testCompareAggregation)}</span>`,
    _testCompareOrientation === 'params-cols' && `<span style="color:var(--dk-text-3, #475569)">Layout: cols</span>`,
  ].filter(Boolean);
  return `
    <div style="display:flex;align-items:center;gap:10px;padding:6px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-left:3px solid ${accent};border-radius:6px;font-size:11.5px;flex-wrap:wrap">
      <span style="color:var(--dk-text, #0f172a)">${bits.join(' · ')}</span>
      <span style="flex:1"></span>
      <button onclick="_testCompareToggleControlsCollapsed()"
              title="${flMsg('ui.tcmp.show_controls_tip', null, "Show controls + Smart Picks again")}"
              style="display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border:1px solid var(--border);background:var(--dk-surface, #fff);color:var(--dk-text-3, #475569);border-radius:6px;font-size:11px;cursor:pointer">
        <span class="fl-tri fl-tri-down"></span> ${flMsg('ui.stab.show_controls', null, "Show controls")}
      </button>
    </div>`;
}

// Normalized record for the shared picker search + sort (js/picker-tools.js).
const _TC_FAIL_RANK = { fail: 0, untested: 1, 'no-criteria': 2, pass: 3 };
function _tcItemFormula(it) {
  const fid = (() => {
    if (_testCompareMode === 'formulations') return it.id;
    if (_testCompareMode === 'batches') return ((db.batches || []).find(b => b.id === it.id) || {}).formulationId;
    const sid = _testCompareMode === 'samples' ? it.id : ((it.tests && it.tests[0]) || {}).sampleId;
    return ((db.samples || []).find(x => x.id === sid) || {}).formulationId;
  })();
  return fid ? (db.formulations || []).find(f => f.id === fid) : null;
}
function _tcPickOf(it) {
  const f = _tcItemFormula(it);
  const project = f ? (((db.projects || []).find(p => p.id === f.projectId)) || {}).name || '' : '';
  const uids = (it.tests || []).map(t => t.uid).filter(Boolean).join(' ');
  return {
    // "Most tests" = amount of data behind the row. A Tests-mode row IS one
    // report (always 1), so there it counts the report's readings instead.
    name: it.label, latest: _itemLatestDate(it),
    tests: _testCompareMode === 'tests' ? (it.tests || []).reduce((n, t) => n + ((t && t.measurements) || []).length, 0) : (it.tests || []).length,
    fail: _TC_FAIL_RANK[it.status] ?? 2, project,
    search: [it.label, it.sub1, it.sub2, it.countLabel, it.doe, f && f.name, f && f.uid, project, uids].filter(Boolean).join(' ').toLowerCase(),
  };
}
// The records behind the picks (51c), as Stability: a row's open button, and Open in's first row (one pick: its
// page; several: the list with just them). Mode → collection / detail / list view.
const _TC_REC = {
  tests: { coll: 'testResults', detail: 'test-detail', list: 'test', listName: flMsg('ui.dash.map.testing.name', null, "Test Reports") },
  samples: { coll: 'samples', detail: 'sample-detail', list: 'samples', listName: flMsg('ui.dash.map.samples.name', null, "Samples") },
  batches: { coll: 'batches', detail: 'batch-detail', list: 'batches', listName: flMsg('ui.dash.map.batches.name', null, "Batches") },
  formulations: { coll: 'formulations', detail: 'formulation-detail', list: 'formulas', listName: flMsg('ui.dash.map.formulations.name', null, "Formulas") },
};
// Where a pick opens. A raw-material row (17k) is no formula or batch: a material opens its ingredient page, a lot
// that ingredient's Inventory tab. A row with no record at all ("(no formula)") opens nothing.
function _tcRecTarget(id) {
  id = String(id || '');
  if (id.startsWith('__no_')) return null;
  if (id.startsWith('mat:')) {
    const ing = (db.ingredients || []).find(i => i.id === id.slice(4));
    return ing ? { view: 'ingredient-detail', id: ing.id, name: ing.name, kind: 'ingredient' } : null;
  }
  if (id.startsWith('lot:')) {
    const key = id.slice(4), lot = (db.lots || []).find(l => l.id === key);
    const ing = (db.ingredients || []).find(i => i.id === (lot ? lot.ingredientId : key));
    return ing ? { view: 'ingredient-detail', id: ing.id, name: lot ? 'Lot ' + (lot.lotNumber || lot.uid || '') : ing.name, tab: lot ? 'inventory' : '', kind: lot ? 'lot' : 'ingredient' } : null;
  }
  const r = _TC_REC[_testCompareMode];
  return r ? { view: r.detail, id, kind: 'record' } : null;
}
function _tcOpenTarget(t) {
  if (!t || typeof navigate !== 'function') return;
  navigate(t.view, t.id);
  if (t.tab) setTimeout(() => { try { ingTabClick(t.tab); } catch (_) {} }, 150);
}
function _tcOpenRow(ev, id) {
  if (ev) { ev.preventDefault(); ev.stopPropagation(); }
  _tcOpenTarget(_tcRecTarget(id));
}
function _tcPickName(id) {
  const t = _tcRecTarget(id);
  if (t && t.kind !== 'record') return t.name;
  const r = _TC_REC[_testCompareMode], x = r && ((db[r.coll] || []).find(y => y.id === id));
  return x ? (x.name && _testCompareMode === 'formulations' ? x.name : (x.uid || x.name || id)) : id;
}
function _tcOpenPicks() {
  const r = _TC_REC[_testCompareMode], ids = _testCompareIds || [];
  if (!r || !ids.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.message.toast.74747dc286", { defaultValue: "Pick something first." }) : ('Pick something first.'))); return; }
  if (ids.length === 1) { const t = _tcRecTarget(ids[0]); if (t) _tcOpenTarget(t); else if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.message.toast.71e31495e8", { defaultValue: "Nothing to open for this one." }) : ('Nothing to open for this one.'))); return; }
  const uids = ids.map(id => ((db[r.coll] || []).find(x => x.id === id) || {}).uid).filter(Boolean);
  // Raw-material picks have no row in this list; they open one at a time from their own row.
  if (!uids.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.message.toast.0e1e4ee703", { defaultValue: "These open one at a time, from the button on each row." }) : ('These open one at a time, from the button on each row.'))); return; }
  if (typeof openRecordsInList === 'function') openRecordsInList(r.list, uids);
}
function _tcOpenPicksItem() {
  const r = _TC_REC[_testCompareMode], ids = _testCompareIds || [], n = ids.length;
  const one = _tcMode().singular.toLowerCase();
  const label = n === 1 ? esc(_tcPickName(ids[0])) : (r ? r.listName : flMsg('ui.tcmp.list_word', null, "List"));
  const t1 = n === 1 ? _tcRecTarget(ids[0]) : null;
  const sub = !n ? flMsg('ui.tcmp.pick_first_sub', null, "Pick something first") : n === 1 ? (!t1 ? flMsg('ui.tcmp.nothing_open_sub', null, "Nothing to open") : t1.kind === 'lot' ? flMsg('ui.tcmp.open_lot_inv', null, "Its ingredient’s Inventory tab") : t1.kind === 'ingredient' ? flMsg('ui.tcmp.open_ing_page', null, "Its ingredient page") : flMsg('ui.tcmp.open_its_page', { one: esc(one) }, "Its {{one}} page")) : flMsg('ui.stab.just_these', { n: n, list: r ? r.listName : '' }, "Just these {{n}}, in the {{list}} list");
  return flMenuItemHtml({ onclick: '_tcOpenPicks()', label, tag: n > 1 ? String(n) : '', sub });
}
function _tcRefreshOpenPicks() { const p = document.getElementById('tc-open-picks'); if (p) p.innerHTML = _tcOpenPicksItem(); }
// The row's open button: a record opens its page as before; a raw-material row opens its ingredient (or lot); a row
// with no record gets none.
function _tcRowOpenBtnHtml(it) {
  if (typeof flPickOpenBtnHtml !== 'function') return '';
  const t = _tcRecTarget(it.id);
  if (!t) return '';
  if (t.kind === 'record') return flPickOpenBtnHtml(t.view, it.id, it.label);
  return flPickOpenBtnHtml(t.view, it.id, it.label).replace(/onclick="flPickOpen\(event,'[^']*','[^']*'\)"/, `onclick="_tcOpenRow(event,'${escJsAttr(it.id)}')"`);
}
// The DOE run's levels as a short grey line (DF-1216 C3); nothing for a formula that is not a run.
function _tcDoeLineHtml(it) {
  return it && it.doe ? `<div class="tc-doe-line fl-val" translate="no" style="font-size:10.5px;color:var(--dk-faint, #94a3b8);overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;white-space:normal;text-transform:none;letter-spacing:normal" title="${esc(it.doe)}">${esc(it.doe)}</div>` : '';
}
function _tcPickerListHtml(items) {
  const rows = flPickApply('compare', items.map(it => ({ item: it, pick: _tcPickOf(it) })), 'recent');
  if (!rows.length) return flPickEmptyHtml('compare', '_tcRefreshPickerList', `<div style="padding:30px 12px;text-align:center;color:var(--dk-faint, #94a3b8);font-size:12px">${(db.testResults || []).length ? flMsg('ui.tcmp.no_match_filters', null, "No items match the current filters.") : flMsg('ui.test.no_reports_yet', null, "No test reports yet.")}</div>`);
  // Each project's header + its own rows are wrapped in one block so the
  // header's `position:sticky` is bounded by ITS OWN group's height, not the
  // whole scrollable list — without this, a short group's header stays stuck
  // past its own rows until the NEXT group's header physically scrolls up to
  // replace it, so both are visible at once mid-scroll (Jun, 2026-09-22, seen
  // here and on Stability's picker — a 1-row "Pharmaceutical" group left its
  // header pinned above "QC Time Series Demo"'s).
  let html = '', open = false;
  rows.forEach(({ item: it, group }) => {
    if (group) {
      if (open) html += '</div>';
      html += `<div class="fl-pick-group-wrap">${flPickGroupHeaderHtml(group)}`;
      open = true;
    }
    const checked = _testCompareIds.includes(it.id);
    // Note the trailing 14 px of right-padding — gives the status
    // chip breathing room before the picker card's right edge so it
    // doesn't visually crowd the resize handle next door.
    html += `
      <label data-fl-pick-row="${esc(it.id)}" data-row-id="${esc(it.id)}" style="display:flex;align-items:center;gap:8px;padding:7px 14px 7px 10px;cursor:pointer;border-bottom:1px solid var(--dk-line-soft, #f1f5f9);font-size:12px${checked ? ';background:var(--dk-blue-bg, #eff6ff)' : ''}">
        <input type="checkbox" ${checked?'checked':''} onchange="_testCompareToggle('${escJsAttr(it.id)}', this.checked)" style="cursor:pointer;width:14px;height:14px" />
        <div style="flex:1;min-width:0">
          <div class="tc-name" style="font-weight:600;color:var(--dk-text, #0f172a)" title="${esc(it.label)}">${esc(it.label)}</div>
          <div style="font-size:10.5px;color:var(--dk-muted, #64748b);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${_testCompareMode === 'tests' ? `${esc(it.sub2)} · ${esc(it.sub1)}` : `${esc(it.sub1)} · ${esc(it.sub2)}`}${it.countLabel ? ' · ' + esc(it.countLabel) : ''}</div>
          ${_tcDoeLineHtml(it)}
        </div>
        ${_cmpDevChip(it.dev)}
        ${_testCompareStatusChip(it.status)}
        ${_tcRowOpenBtnHtml(it)}
      </label>`;
  });
  if (open) html += '</div>';
  return html;
}
// Search / sort change: rebuild only the list, so the search box keeps focus.
function _tcRefreshPickerList() {
  const el = document.getElementById('test-compare-list');
  if (el) el.innerHTML = _tcPickerListHtml(_testCompareItems());
}

// Picker inner contents when expanded — extracted so the collapse
// toggle can swap content without rewriting the outer flex shell.
function _testComparePickerInnerHtml(items, itemNoun) {
  const list = _tcPickerListHtml(items);
  return `
    <div data-fl-pick style="display:flex;flex-direction:column;width:100%;height:100%;min-height:0">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:6px">
        <label style="font-weight:700;font-size:12.5px;flex:1;min-width:0">Pick ${esc(itemNoun)} (<span id="test-compare-count">${_testCompareIds.length}</span>)</label>
        ${flPickFocusBtnHtml('compare', 'test-compare-list')}
        <button class="btn btn-secondary btn-sm btn-mini" onclick="_testCompareClear()" style="padding:2px 8px;font-size:11px">${flMsg('ui.common.clear', null, "Clear")}</button>
        <button class="asm-sidebar-close" onclick="_testCompareToggleCollapsed()" aria-label="${flMsg('ui.stab.collapse_picker', null, "Collapse picker")}">\u2039</button>
      </div>
      <div id="test-compare-rollup">${_tcRollUpRowHtml()}</div>
      ${flPickToolsHtml('compare', 'recent', '_tcRefreshPickerList', itemNoun, _testCompareMode === 'tests' ? { tests: [flMsg('ui.tcmp.most_readings', null, "Most readings"), flMsg('ui.tcmp.most_readings_tip', null, "Reports with the most readings first")] } : null)}
      <div id="test-compare-list" style="flex:1;overflow-y:auto;border:1px solid var(--border);border-radius:12px;background:var(--dk-surface, #fff);min-height:0">
        ${list}
      </div>
      <div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:8px;line-height:1.4;cursor:help" data-tip="${flMsg('ui.tcmp.picker_narrow_tip', null, "Narrow the list with the filters above. Drag the divider for a wider table.")}">${flMsg('ui.tcmp.pick_limit', null, "Pick one, or up to 20 side by side.")}</div>
      ${(_testCompareMode !== 'formulations' && typeof deviationLegendHtml === 'function' && items.some(it => it.dev != null)) ? `<div style="margin-top:6px">${deviationLegendHtml()}</div>` : ''}
    </div>`;
}

// Compact "Comparing: [chip] [chip] [chip] +N" strip above the table.
// Stays visible regardless of picker collapsed state — so when the
// picker is hidden, the user still sees what's being compared and
// can remove individual items with the × on each chip.
function _testCompareSelectedStripHtml() {
  if (!_testCompareIds.length) return '';
  const selectedItems = _tcPickedItems();
  if (!selectedItems.length) return '';
  const MAX_CHIPS = 6;
  const visible = selectedItems.slice(0, MAX_CHIPS);
  const overflow = selectedItems.length - visible.length;
  const accent = _testCompareModeColor(_testCompareMode);
  const chips = visible.map(it => `
    <span style="display:inline-flex;align-items:center;gap:4px;padding:3px 4px 3px 9px;background:var(--dk-surface, #fff);border:1px solid var(--border);border-left:3px solid ${accent};border-radius:9999px;font-size:11px;color:var(--dk-text, #0f172a);max-width:min(100%, 380px)">
      <span style="overflow:hidden;white-space:nowrap;min-width:0" title="${esc(it.label)}">${flMidNameHtml(it.label, 24)}</span>
      <button onclick="_testCompareToggle('${escJsAttr(it.id)}', false)" title="${flMsg('ui.tcmp.remove_from_cmp', null, "Remove from comparison")}"
              style="background:none;border:none;cursor:pointer;color:var(--dk-faint, #94a3b8);padding:0 4px;font-size:14px;line-height:1;border-radius:9999px">×</button>
    </span>`).join('');
  return `
    <div class="fl-print-hide" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 8px;margin-bottom:8px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px">
      <span style="font-size:11px;color:var(--dk-muted, #64748b);font-weight:600">${flMsg('ui.tcmp.comparing', null, "Comparing:")}</span>
      ${chips}
      ${overflow > 0 ? `<span style="font-size:11px;color:var(--dk-muted, #64748b);font-weight:500">${flMsg('ui.tcmp.more_count', { n: overflow }, "+ {{n}} more")}</span>` : ''}
    </div>`;
}

// ---- mode + filter plumbing ----------------------------------------

function _testCompareKeepValidIds() {
  const items = _testCompareItems();
  const validIds = new Set(items.map(it => it.id));
  return _testCompareIds.filter(id => validIds.has(id));
}
const _TC_FILTERS_OFF = { dateRange: 'all', projectId: '__any__', passFail: 'any', controlSample: 'any' };

// The picks the user actually made in the ACTIVE mode, for writing back to its
// bucket.
//
// renderTestCompare narrows _testCompareIds to the ids the current filters
// admit, so stashing that list straight into the bucket lets a FILTER DELETE A
// PICK. Measured 2026-09-20: pick two formulas, set Status: fail (which hides
// the one with no failures), switch to Batches, switch back — the hidden one is
// gone from the bucket, and it never comes back when the filter is cleared. The
// "Comparing:" strip had already stopped showing it, so nothing looked wrong.
//
// A pick the filters are merely hiding is still a pick. An id the user unticked
// is not. The two are told apart by asking which ids exist with the filters off
// but are absent from the filtered pool. Bucket order is preserved and newly
// picked ids append, so the write-back is a merge, never a truncation.
function _tcPicksForBucket() {
  const bucket = _testCompareIdsByMode[_testCompareMode] || [];
  if (!bucket.length) return _testCompareIds.slice();
  const visible = new Set(_testCompareItems().map(it => it.id));
  const exists = new Set(_testCompareItems(_TC_FILTERS_OFF).map(it => it.id));
  const live = new Set(_testCompareIds);
  const keep = bucket.filter(id => live.has(id) || (!visible.has(id) && exists.has(id)));
  return keep.concat(_testCompareIds.filter(id => !bucket.includes(id)));
}

function _testCompareSetMode(mode) {
  if (mode === _testCompareMode) return;
  // Stash the current mode's picks and restore the target mode's, so switching
  // among Tests/Samples/Formulations keeps each mode's selection intact instead
  // of dropping it (they live in separate id spaces → separate buckets).
  _testCompareIdsByMode[_testCompareMode] = _tcPicksForBucket();
  // Remember where this mode's list was before the repaint recreates it, so
  // switching mode and back lands where you left (same as Stability's grain
  // switch — shared helpers in js/picker-tools.js).
  if (typeof flPickScrollSave === 'function') flPickScrollSave('compare', _testCompareMode, 'test-compare-list');
  _testCompareMode = mode;
  _testCompareIds = (_testCompareIdsByMode[mode] || []).slice();
  // Latest only really makes sense for single-test items; default the rest sensibly
  if (mode === 'tests') _testCompareAggregation = 'latest';
  // Landing on a mode with nothing picked: the only next step is picking, so a
  // collapsed picker opens. Session-only (the saved preference is untouched),
  // and a mode that still has picks keeps the picker as the user left it.
  if (!_testCompareIds.length && _testComparePickerCollapsed) _testComparePickerCollapsed = false;
  // The mode just switched TO carries its own bucket over — often picked much
  // earlier, so it can land anywhere in a project-grouped list. Scroll to and
  // flash the first one, same one-shot cue a fresh pivot entry gets (see
  // _tcConsumePickerScroll). Nothing picked: the raw offset restore just below
  // covers plain browsing instead.
  _tcPickerScrollTo = _testCompareIds[0] || null;
  _testCompareRefreshPage();
  if (!_tcPickerScrollTo && typeof flPickScrollRestore === 'function') flPickScrollRestore('compare', mode, 'test-compare-list');
}

// ---- Roll-up: regroup the current selection at a BROADER grain -------------
// One-directional (narrow → broad): map each picked item to its parent
// (test → sample → batch → formulation) and dedup, so it always COLLAPSES to a
// smaller-or-equal set — never explodes the way "drill down" would (one recipe
// fans out to dozens of reports; that direction is served by the library's own
// child actions instead). This is the deliberate counterpart to the independent
// per-mode buckets: switching modes keeps each mode's own picks, while roll-up
// SEEDS a broader mode from the current one on demand.

// Deduped parent ids at `toMode` for the current selection. Returns [] unless
// `toMode` is strictly broader than the active mode.
function _tcRollUpIds(toMode) {
  const order = _TC_MODE_ORDER;               // tests → samples → batches → formulations
  if (order.indexOf(toMode) <= order.indexOf(_testCompareMode)) return [];
  const out = new Set();
  _testCompareIds.forEach(id => {
    let sampleId = null, batchId = null, formId = null;
    if (_testCompareMode === 'tests') {
      const t = (db.testResults || []).find(x => x.id === id); if (!t) return;
      sampleId = t.sampleId || null;
    } else if (_testCompareMode === 'samples') {
      sampleId = id;
    } else if (_testCompareMode === 'batches') {
      batchId = id;
    }
    if (sampleId) {
      const s = (db.samples || []).find(x => x.id === sampleId);
      if (s) { batchId = s.batchId || batchId; formId = s.formulationId || null; }
    }
    if (!formId && batchId) {
      const b = (db.batches || []).find(x => x.id === batchId);
      if (b) formId = b.formulationId || null;
    }
    const pick = toMode === 'samples' ? sampleId : toMode === 'batches' ? batchId : toMode === 'formulations' ? formId : null;
    if (pick) out.add(pick);
  });
  return [...out];
}

// Broader grains reachable from the current selection, each with its resulting
// count (only grains that actually resolve to >=1 parent — a report with no
// batch drops out of the Batches option, etc.). Drives the "Roll up" buttons.
function _tcRollUpTargets() {
  const si = _TC_MODE_ORDER.indexOf(_testCompareMode), any = _testCompareIds.length > 0;
  return _TC_MODE_ORDER.slice(si + 1).map(m => ({ mode: m, label: _tcMode(m).label, count: any ? _tcRollUpIds(m).length : 0 }));
}

// Action: switch to `toMode` with the rolled-up parents pre-selected. Saves the
// current mode's bucket first (so switching back restores your original picks),
// then REPLACES the target mode's bucket with the parents — this is an explicit
// "show me these, grouped by X", not a merge with whatever was there before.
function _tcRollUp(toMode) {
  const parents = _tcRollUpIds(toMode);
  if (!parents.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.message.toast.128af6bd1d", { defaultValue: "Nothing to roll up to there." }) : ('Nothing to roll up to there.'))); return; }
  const fromNoun = _tcMode().noun;   // captured before we switch modes
  _testCompareIdsByMode[_testCompareMode] = _tcPicksForBucket();  // preserve the source pick (incl. filter-hidden ones)
  _testCompareMode = toMode;
  _testCompareIds = parents.slice();
  _testCompareIdsByMode[toMode] = parents.slice();
  // Both ends are this comparison's work: the source was picked by hand and the
  // target was just derived from it.
  _tcBucketGen[toMode] = _tcSeedGen;
  // The active filters can hide the very item(s) just derived — e.g. a Date
  // window that admits the source test but excludes every OTHER test of the
  // rolled-up formula, so the formula's own row never renders in the target
  // mode's list. That left the auto-focus below with no row to find, silently
  // (Jun, 2026-09-22: reproduced on a real account with a Date filter left on;
  // never showed up testing with filters at defaults). Same rule a fresh seed
  // already follows — a derived pick always wins over a stale filter — so
  // clear it, with the same "Filters cleared" notice + Reapply the seed path
  // uses (_tcJumpNoticeHtml / _tcReapplyClearedFilters).
  if (parents.some(id => !_testCompareItems().some(it => it.id === id))) {
    const wasSet = Object.entries(_testCompareFilters).filter(([k, v]) => v !== _TC_FILTERS_OFF[k]);
    if (wasSet.length) _tcClearedFilters = { ..._testCompareFilters };
    _testCompareFilters = { ..._TC_FILTERS_OFF };
  }
  if (typeof toast === 'function') toast(flMsg('ui.tcmp.roll_up_toast', { from: fromNoun, n: parents.length, to: _tcMode(toMode).noun }, "Rolled up the selected {{from}} → {{n}} {{to}}."));
  // The derived parents can land anywhere in the target mode's project-grouped
  // list — scroll to and flash the first one so a roll-up always shows what it
  // just selected (Jun, 2026-09-22: found this landed with zero cue, worse than
  // a plain mode switch since there's no prior scroll offset to fall back on).
  _tcPickerScrollTo = parents[0] || null;
  _testCompareRefreshPage();
}

// ---- Drill down: the finer items UNDER the current selection (Jun, 3 Nov) ----
// Roll up's counterpart: formula → its batches, samples or reports; batch → its samples or reports; sample → its
// reports. Only items with test reports (the target list shows nothing else), newest test first; at most
// _TC_DRILL_MAX of them, said in the toast, so one recipe with dozens of reports doesn't flood the table. The
// source picks stay in their own mode, as roll up keeps them.
const _TC_DRILL_MAX = 20;
function _tcDrillDownIds(toMode) {
  const order = _TC_MODE_ORDER;
  if (order.indexOf(toMode) >= order.indexOf(_testCompareMode) || !_testCompareIds.length) return [];
  const picked = new Set(_testCompareIds);
  const bById = new Map((db.batches || []).map(b => [b.id, b]));
  const sById = new Map((db.samples || []).map(x => [x.id, x]));
  const formOf = (smp) => smp.formulationId || ((bById.get(smp.batchId) || {}).formulationId) || null;
  const under = (smp) => _testCompareMode === 'formulations' ? picked.has(formOf(smp))
    : _testCompareMode === 'batches' ? picked.has(smp.batchId) : picked.has(smp.id);
  const last = new Map();
  (db.testResults || []).forEach(t => {
    if (!t || t._trashed || t.deletedAt) return;
    const smp = sById.get(t.sampleId);
    if (!smp || !under(smp)) return;
    const id = toMode === 'tests' ? t.id : toMode === 'samples' ? smp.id : smp.batchId;
    if (!id) return;
    const d = String(t.testDate || t.createdAt || '');
    if (!last.has(id) || d > last.get(id)) last.set(id, d);
  });
  return [...last.keys()].sort((a, b) => last.get(b).localeCompare(last.get(a)));
}
// Finer grains under the current selection, nearest first, each with its count.
function _tcDrillDownTargets() {
  const si = _TC_MODE_ORDER.indexOf(_testCompareMode);
  return _TC_MODE_ORDER.slice(0, si).reverse().map(m => ({ mode: m, label: _tcMode(m).label, count: _testCompareIds.length ? _tcDrillDownIds(m).length : 0 }));
}
function _tcDrillDown(toMode) {
  const all = _tcDrillDownIds(toMode);
  if (!all.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.message.toast.8c04a4899f", { defaultValue: "Nothing under the selection there." }) : ('Nothing under the selection there.'))); return; }
  const ids = all.slice(0, _TC_DRILL_MAX);
  const fromNoun = _tcMode().noun, toNoun = _tcMode(toMode).noun;
  _testCompareIdsByMode[_testCompareMode] = _tcPicksForBucket();   // switching back restores the original picks
  _testCompareMode = toMode;
  _testCompareIds = ids.slice();
  _testCompareIdsByMode[toMode] = ids.slice();
  _tcBucketGen[toMode] = _tcSeedGen;
  if (ids.some(id => !_testCompareItems().some(it => it.id === id))) {
    const wasSet = Object.entries(_testCompareFilters).filter(([k, v]) => v !== _TC_FILTERS_OFF[k]);
    if (wasSet.length) _tcClearedFilters = { ..._testCompareFilters };
    _testCompareFilters = { ..._TC_FILTERS_OFF };
  }
  if (typeof toast === 'function') toast(all.length > ids.length
    ? flMsg('ui.tcmp.drill_capped', { from: fromNoun, n: ids.length, all: all.length, to: toNoun }, "Drilled into the selected {{from}}: the newest {{n}} of {{all}} {{to}}.")
    : flMsg('ui.tcmp.drill_toast', { from: fromNoun, n: ids.length, to: toNoun }, "Drilled into the selected {{from}} → {{n}} {{to}}."));
  _tcPickerScrollTo = ids[0] || null;
  _testCompareRefreshPage();
}

// ---- Pivot into Stability, carrying the selection + Date filter over -------
// Jun, 2026-09-22: after finishing a comparison, jump straight into Stability
// with the same items pre-picked instead of re-finding them there by hand.
// One-directional, lossy on purpose: Stability has no Tests grain (tests roll
// up one level to Samples, the same direction _tcRollUp already uses) and no
// Project/Status/Control filters (only Date), so only the entity selection
// and the Date window make the trip. See _stabOpenInCompare for the reverse.

// Ids at the level Stability can seed the picker from.
function _tcStabilityTargetIds() {
  if (_testCompareMode === 'tests') return _tcRollUpIds('samples');
  // A raw-material or "(no …)" row has no formula or batch for Stability to follow.
  return _testCompareIds.filter(id => !/^(mat:|lot:|__no_)/.test(String(id)));
}
// The Compare mode maps 1:1 to a Stability level, except Tests — which rolls
// up to Samples above, so it lands on 'sample' too.
function _tcStabilityTargetLevel() {
  if (_testCompareMode === 'formulations') return 'formulation';
  if (_testCompareMode === 'batches') return 'batch';
  return 'sample';
}
// Compare's Date filter -> Stability's. Compare's 7d has no Stability
// equivalent; widen to 30d rather than narrow, so the jump never hides data
// the filter meant to include.
function _tcDateRangeForStability() {
  return { all: 'all', '7d': '30d', '30d': '30d', '90d': '90d' }[_testCompareFilters.dateRange] || 'all';
}
// Compare Results → Formula Compare (build 28y). Every mode rolls up to the
// formulas behind the picks (tests → sample → formula).
function _tcOpenRecipes() {
  const ids = _testCompareIds.slice();
  const fOfSample = sid => ((db.samples || []).find(s => s.id === sid) || {}).formulationId;
  const fids = _testCompareMode === 'formulations' ? ids.filter(id => (db.formulations || []).some(f => f.id === id))
    : _testCompareMode === 'batches' ? ids.map(id => ((db.batches || []).find(b => b.id === id) || {}).formulationId)
    : _testCompareMode === 'samples' ? ids.map(fOfSample)
    : ids.map(id => fOfSample(((db.testResults || []).find(t => t.id === id) || {}).sampleId));
  const real = fids.filter(Boolean);
  // Raw-material picks have no recipe (17k): say so rather than open an empty compare.
  if (!real.length) { if (typeof toast === 'function') toast(ids.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.message.toast.708ed6a3ce", { defaultValue: "No formula behind these picks." }) : ('No formula behind these picks.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.message.toast.74747dc286", { defaultValue: "Pick something first." }) : ('Pick something first.'))); return; }
  if (typeof openFormulaCompareWith === 'function') openFormulaCompareWith(real);
}
// Change spec (Pro): the test reports behind the picked items, whatever the mode.
function scForCompare() {
  const ids = [...new Set(_tcPickedItems().flatMap(it => (it.tests || []).map(t => t && t.id)).filter(Boolean))];
  return scForAnalyze(ids, '');
}
function _tcOpenInStability() {
  const ids = _tcStabilityTargetIds();
  if (!ids.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.message.toast.30f93b260c", { defaultValue: "Pick at least one item to open in Stability." }) : ('Pick at least one item to open in Stability.'))); return; }
  const level = _tcStabilityTargetLevel();
  const dateRange = _tcDateRangeForStability();
  // Seed THEN navigate so the first render has the pick (same as
  // _formulaOpenInStability; a deferred seed raced the render).
  if (typeof _stabSeedFormulation !== 'function') return;
  const go = (ids) => {
    _stabSeedFormulation(ids, level);
    _stabState.dateRange = dateRange;
    _stabPersist();
    navigate('stability');
  };
  // Items with nothing to plot get a prompt instead of an empty chart.
  if (typeof stabOpenWithCheck === 'function') stabOpenWithCheck(ids, level, go); else go(ids);
}

// The "Roll up" row for the picker header. Self-contained (reads the live
// selection + mode) so it can be rebuilt on every pick change — the counts and
// the row's very presence track what's currently ticked, not a render-time
// snapshot. Returns '' when there's nothing to roll up (no selection, or the
// broadest grain).
function _tcRollUpRowHtml() {
  if (typeof flGrainRowHtml !== 'function') return '';   // always drawn, greyed until a pick (52b)
  const itemNoun = _tcMode().noun;
  const up = _tcRollUpTargets().map(t => ({ label: t.label, count: t.count, onclick: `_tcRollUp('${t.mode}')`,
    title: `The ${t.label.toLowerCase()} the selected ${itemNoun} belong to (${t.count}). Your ${itemNoun} pick is kept for when you switch back.` }));
  const down = _tcDrillDownTargets().map(t => ({ label: t.label, count: t.count, onclick: `_tcDrillDown('${t.mode}')`,
    title: `The ${t.label.toLowerCase()} under the selected ${itemNoun} (${t.count}${t.count > _TC_DRILL_MAX ? `; the newest ${_TC_DRILL_MAX} open` : ''}), side by side. Your ${itemNoun} pick is kept for when you switch back.` }));
  return flGrainRowHtml(up, down);
}
// Rebuild just the roll-up row in place (called from the targeted picker update
// in _testCompareToggle, which doesn't re-render the picker header).
function _tcRefreshRollUpRow() {
  const el = document.getElementById('test-compare-rollup');
  if (el) el.innerHTML = _tcRollUpRowHtml();
}

// Rebuild the compare table in place, preserving the user's scroll position.
// The scroll lives on the inner #tc-scroll div, which is destroyed and
// recreated by the innerHTML rewrite — without capture/restore, switching
// aggregation would snap a scrolled param×item grid back to the top-left.
function _tcRerenderTablePreservingScroll() {
  const prev = document.getElementById('tc-scroll');
  const x = prev ? prev.scrollLeft : 0;
  const y = prev ? prev.scrollTop  : 0;
  const wrap = document.getElementById('test-compare-table');
  if (wrap) { wrap.innerHTML = _testCompareTableHtml(); if (typeof _vizPaintItemDots === 'function') _vizPaintItemDots(); }
  if (x || y) requestAnimationFrame(() => requestAnimationFrame(() => {
    const next = document.getElementById('tc-scroll');
    if (next) { next.scrollLeft = x; next.scrollTop = y; }
  }));
}

function _testCompareSetAggregation(agg) {
  if (agg === _testCompareAggregation) return;
  _testCompareAggregation = agg;
  // Aggregation doesn't change which items are pickable, but it
  // does change the computed cell values — so insights (which read
  // those values for outlier / spec-edge detection) and the viz
  // panel both need to refresh alongside the table.
  const insightsWrap = document.getElementById('test-compare-insights-wrap');
  if (insightsWrap) insightsWrap.innerHTML = _testCompareInsightsHtml();
  _tcRerenderTablePreservingScroll();   // keep scroll — same layout, recomputed values
  if (typeof vizEngine !== 'undefined' && vizEngine.refreshPlot) vizEngine.refreshPlot();
  _testCompareUpdateAggregationButtons();
}

function _testCompareSetParamSort(v) {
  v = v === 'az' ? 'az' : 'method';
  if (v === _testCompareParamSort) return;
  _testCompareParamSort = v;
  try { localStorage.setItem('formlab_test_compare_param_sort', v); } catch (_) {}
  _tcRerenderTablePreservingScroll();
  if (typeof vizEngine !== 'undefined' && vizEngine.refreshPlot) vizEngine.refreshPlot();
  document.querySelectorAll('[data-tc-psort]').forEach(el => {
    const on = el.getAttribute('data-tc-psort') === _testCompareParamSort;
    el.classList.toggle('on', on); el.setAttribute('aria-pressed', String(on));
  });
}

function _testCompareSetItemSort(v) {
  v = v === 'az' ? 'az' : 'newest';
  if (v === _testCompareItemSort) return;
  _testCompareItemSort = v;
  try { localStorage.setItem('formlab_test_compare_item_sort', v); } catch (_) {}
  const strip = document.getElementById('test-compare-strip-wrap');
  if (strip) strip.innerHTML = _testCompareSelectedStripHtml();
  _tcRerenderTablePreservingScroll();
  if (typeof vizEngine !== 'undefined' && vizEngine.refreshPlot) vizEngine.refreshPlot();
  document.querySelectorAll('[data-tc-isort]').forEach(el => {
    const on = el.getAttribute('data-tc-isort') === _testCompareItemSort;
    el.classList.toggle('on', on); el.setAttribute('aria-pressed', String(on));
  });
}

function _testCompareSetOrientation(orient) {
  if (orient === _testCompareOrientation) return;
  _testCompareOrientation = orient;
  // Orientation only affects the table — re-render in place.
  const wrap = document.getElementById('test-compare-table');
  if (wrap) { wrap.innerHTML = _testCompareTableHtml(); if (typeof _vizPaintItemDots === 'function') _vizPaintItemDots(); }
  _testCompareUpdateOrientationButtons();
}

function _testCompareUpdateOrientationButtons() {
  document.querySelectorAll('[data-tc-orient]').forEach(el => {
    const on = el.getAttribute('data-tc-orient') === _testCompareOrientation;
    el.classList.toggle('on', on);
    el.setAttribute('aria-pressed', String(on));
  });
}

// ---- picker resize + collapse --------------------------------------

function _testCompareToggleCollapsed() {
  _testComparePickerCollapsed = !_testComparePickerCollapsed;
  try { localStorage.setItem('formlab_test_compare_picker_collapsed', _testComparePickerCollapsed ? '1' : '0'); } catch (_) {}
  _testCompareRefreshPage();
}

// Drag-to-resize the picker. Pure mouse coords on the document — no
// React/observer overhead. Live-updates the flex basis during the
// drag and persists the WIDTH FOR THE CURRENT MODE on release, so
// Tests / Samples / Formulations each remember their own ratio.
//
// The MAX clamp is computed from the actual workspace row width at
// drag-start, so the slider can push the picker almost to the right
// edge of the table (leaving _TC_TABLE_W_RESERVE px of breathing
// room so the table doesn't fully disappear).
function _testCompareResizeStart(e) {
  e.preventDefault();
  const picker = document.getElementById('test-compare-picker-card');
  if (!picker) return;
  // Workspace row is the picker's parent flex container — measure it
  // to derive a viewport-aware max. Subtract the resize-handle width
  // and a small reserve so the table never starves.
  const row = picker.parentElement;
  const rowWidth = row?.getBoundingClientRect().width || 0;
  const HANDLE_W = 20;
  const dragMax = Math.max(_TC_PICKER_W_MIN + 60, rowWidth - HANDLE_W - _TC_TABLE_W_RESERVE);
  // Capture the mode at drag-start so a mid-drag mode change can't
  // misroute the persist target.
  const modeAtStart = _testCompareMode;
  const startX = e.clientX;
  const startW = _testComparePickerWidthForMode(modeAtStart);
  // While dragging, kill text selection and force the resize cursor
  // everywhere so it doesn't flicker as the mouse leaves the handle.
  const prevUserSelect = document.body.style.userSelect;
  const prevCursor     = document.body.style.cursor;
  document.body.style.userSelect = 'none';
  document.body.style.cursor     = 'col-resize';
  const onMove = (e2) => {
    const dx = e2.clientX - startX;
    const newW = Math.max(_TC_PICKER_W_MIN, Math.min(dragMax, startW + dx));
    _testComparePickerWidths[modeAtStart] = newW;
    picker.style.flex = `0 0 ${newW}px`;
  };
  const onUp = () => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    document.body.style.userSelect = prevUserSelect;
    document.body.style.cursor     = prevCursor;
    _testComparePersistPickerWidths();
    // The plot shares the right column with the table, so its width just
    // changed — re-render it (canvas is sized at render time).
    if (typeof vizEngine !== 'undefined' && vizEngine.refreshPlot) requestAnimationFrame(() => vizEngine.refreshPlot());
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
}

// ---- comparison table column resize --------------------------------
// Drag-to-resize the comparison table's data columns. Each <th> in
// the comparison table gets a subtle grab handle on its right edge.
// Widths persist per colKey in localStorage so the user's layout
// survives page reloads.
const _TC_COL_W_MIN = 48;   // narrowest a comparison column may be dragged. Header
                            // cells reference this same value for their CSS min-width
                            // (see _tcColMinCss) so the two can never disagree — a
                            // higher hardcoded header min-width would silently block
                            // the drag from reaching this floor (headers truncate with
                            // ellipsis + hover title, so a low min loses nothing).
const _tcColMinCss = `min-width:${_TC_COL_W_MIN}px`;
const _TC_COL_W_MAX = 800;
let _tcColWidths = (function () {
  try {
    const raw = localStorage.getItem('formlab_tc_col_widths');
    if (raw) { const p = JSON.parse(raw); if (p && typeof p === 'object') return p; }
  } catch (_) {}
  return {};
})();
function _tcGetColWidth(key, defaultW) {
  const v = parseInt(_tcColWidths[key], 10);
  return (Number.isFinite(v) && v >= _TC_COL_W_MIN && v <= _TC_COL_W_MAX) ? v : defaultW;
}
function _tcPersistColWidths() {
  const val = (() => { try { return JSON.stringify(_tcColWidths); } catch { return null; } })();
  if (val == null) return;
  if (typeof saveViewPref === 'function') saveViewPref('formlab_tc_col_widths', val);
  else { try { localStorage.setItem('formlab_tc_col_widths', val); } catch (_) {} }
}

// Pro cross-device view-pref sync: re-read the Test Compare widths after a cloud
// pull mirrors them in. Mirrors each var's init validation. The active compare
// view repaints via applyViewPrefsFromCloud's re-navigate (it's in
// _VIEW_PREF_VIEWS); a non-active one picks the fresh widths up on next render.
function _tcReloadWidthsFromStorage() {
  try {
    const out = { ..._TC_PICKER_W_DEFAULTS };
    const raw = localStorage.getItem('formlab_test_compare_picker_widths');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') _TC_MODE_ORDER.forEach(m => {
        const v = parseInt(parsed[m], 10);
        if (Number.isFinite(v) && v >= _TC_PICKER_W_MIN && v <= _TC_PICKER_W_MAX) out[m] = v;
      });
    }
    _testComparePickerWidths = out;
  } catch (_) {}
  try {
    const raw = localStorage.getItem('formlab_tc_col_widths');
    const p = raw ? JSON.parse(raw) : null;
    _tcColWidths = (p && typeof p === 'object') ? p : {};
  } catch (_) { _tcColWidths = {}; }
}
try { if (typeof registerViewPrefRehydrator === 'function') registerViewPrefRehydrator(_tcReloadWidthsFromStorage); } catch (_) {}
function _tcColResizerHtml(colKey) {
  // Pass the key via data-resize-key, not as a JS string argument.
  // JSON.stringify would produce double-quoted strings ("key") that
  // immediately close the double-quoted onmousedown="..." attribute,
  // truncating the handler and silently preventing any call to
  // _tcColResizeStart. Reading from dataset avoids all quoting issues.
  return `<div data-resize-key="${esc(colKey)}"
               onmousedown="event.stopPropagation();_tcColResizeStart(event,this.dataset.resizeKey)"
               onclick="event.stopPropagation()"
               title="${flMsg('ui.tcmp.resize_col_tip', null, "Drag to resize this column")}"
               style="position:absolute;top:0;right:0;bottom:0;width:8px;cursor:col-resize;z-index:5;display:flex;align-items:stretch;pointer-events:auto">
    <div style="width:2px;flex-shrink:0;margin:4px 2px 4px auto;background:var(--border);border-radius:1px"></div>
  </div>`;
}
function _tcColResizeStart(e, colKey) {
  e.preventDefault();
  e.stopPropagation();
  const th = e.target && e.target.closest ? e.target.closest('[data-col-key]') : null;
  if (!th) return;
  const tbl = th.closest('table');

  // Freeze every column's width to its current RENDERED pixel value.
  // With table-layout:fixed + width:100%, browsers lay out columns
  // proportionally (not at their stored px values). We snapshot the
  // actual rendered widths here so that, once the table switches to
  // explicit-pixel mode, columns stay exactly as the user sees them.
  // IMPORTANT: read ALL widths BEFORE any style changes — setting one
  // column triggers a layout reflow that shifts all other columns,
  // so interleaving reads and writes produces wrong values.
  if (tbl) {
    const allColThs = Array.from(tbl.querySelectorAll('thead [data-col-key]'));
    const renderedWidths = allColThs.map(colTh => colTh.getBoundingClientRect().width);
    allColThs.forEach((colTh, i) => { colTh.style.width = renderedWidths[i] + 'px'; });
    tbl.style.width = tbl.getBoundingClientRect().width + 'px';
  }

  const startX       = e.clientX;
  const startW       = th.getBoundingClientRect().width;
  const startTableW  = tbl ? parseFloat(tbl.style.width) || tbl.getBoundingClientRect().width : 0;
  const prevSel      = document.body.style.userSelect;
  const prevCur      = document.body.style.cursor;
  document.body.style.userSelect = 'none';
  document.body.style.cursor     = 'col-resize';
  const onMove = (e2) => {
    const newW  = Math.max(_TC_COL_W_MIN, Math.min(_TC_COL_W_MAX, startW + (e2.clientX - startX)));
    const delta = newW - startW;
    _tcColWidths[colKey] = newW;
    th.style.width = newW + 'px';
    // Grow/shrink the table by the same delta so other columns keep
    // their widths and don't get squeezed or stretched by re-layout.
    if (tbl) tbl.style.width = (startTableW + delta) + 'px';
  };
  const onUp = () => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup',  onUp);
    document.body.style.userSelect = prevSel;
    document.body.style.cursor     = prevCur;
    _tcPersistColWidths();
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup',  onUp);
}

function _testCompareSetFilter(key, value) {
  if (_testCompareFilters[key] === value) return;
  _testCompareFilters[key] = value;
  _tcClearedFilters = null;   // the user is steering the filters now
  // Filter narrowed the pool — prune any selections that vanished
  _testCompareIds = _testCompareKeepValidIds();
  _testCompareRefreshPage();
}

function _testCompareRefreshPage() {
  if (typeof _tcRefreshOpenPicks === 'function') _tcRefreshOpenPicks();
  const root = document.getElementById('test-compare-workspace');
  if (root && root.parentNode) {
    // Keep every scroller where it was. This repaint is reached from controls
    // that have nothing to do with the picker list (the controls-collapse
    // toggle, the table-collapse toggle) as well as ones that do, and rebuilding
    // outerHTML recreates the list, so all of them used to throw it to the top.
    // renderTestCompare already does this for its own repaints; the in-place path
    // did not. The structural index path survives the rebuild because the shell's
    // shape is unchanged. A MODE switch overrides this afterwards, since the
    // outgoing mode's offset means nothing in the incoming mode's list.
    const keepScroll = (typeof flScrollSnapshot === 'function') ? flScrollSnapshot(root.parentNode) : () => {};
    // Re-render the workspace in place (preserves topbar + history)
    root.outerHTML = _testComparePageHtml();
    keepScroll();
    // The viz panel's mount div was just recreated empty — re-mount the
    // engine into it with a fresh adapter snapshot (mode/selection may
    // have changed since the last mount).
    // Restore again after the mount: scrollTop CLAMPS against the height the
    // browser has computed so far, so the synchronous call above silently lands
    // on 0 while the new content is still being laid out (measured: a 900px
    // offset in the 193-row Tests list came back as 0 with only the first call).
    // renderTestCompare restores twice for the same reason.
    requestAnimationFrame(() => { _testCompareMountViz(); keepScroll(); });
  } else {
    // Fallback: nav back to the compare route from scratch
    renderTestCompare();
  }
}

function _testCompareUpdateAggregationButtons() {
  document.querySelectorAll('[data-tc-agg]').forEach(el => {
    const on = el.getAttribute('data-tc-agg') === _testCompareAggregation;
    el.classList.toggle('on', on);
    el.setAttribute('aria-pressed', String(on));
  });
}

// ---- pool + items ---------------------------------------------------

// `filters` defaults to the live ones. Passing _TC_FILTERS_OFF answers "which
// items exist at all", which is how a pick that a filter is merely HIDING is
// told apart from one the user unticked (see _tcPicksForBucket).
function _testCompareFilteredPool(filters) {
  const f = filters || _testCompareFilters;
  const now = Date.now();
  const dayLimit = f.dateRange === '7d' ? 7
                 : f.dateRange === '30d' ? 30
                 : f.dateRange === '90d' ? 90
                 : null;
  return (db.testResults || []).filter(t => {
    if (dayLimit != null) {
      const ms = t.testDate ? new Date(t.testDate).getTime() : NaN;
      if (!isFinite(ms)) return false;
      if ((now - ms) / 86400000 > dayLimit) return false;
    }
    if (f.projectId !== '__any__') {
      const sample  = (db.samples || []).find(s => s.id === t.sampleId);
      const formula = sample ? (db.formulations || []).find(fr => fr.id === sample.formulationId) : null;
      const pid = formula?.projectId || '';
      if (f.projectId === '__none__') { if (pid) return false; }
      else                            { if (pid !== f.projectId) return false; }
    }
    if (f.passFail !== 'any') {
      const status = _testRollupStatus(t.measurements, t.templateId, t);
      if (f.passFail === 'pass' && status !== 'pass') return false;
      if (f.passFail === 'fail' && status !== 'fail') return false;
      if (f.passFail === 'has-failure') {
        const anyFail = (t.measurements || []).some(m => _resolveSpec(m, t.templateId).spec && _evalPassFail(m, t.templateId) === 'fail');
        if (!anyFail) return false;
      }
    }
    if (f.controlSample === 'include' && !t.controlSample) return false;
    if (f.controlSample === 'exclude' &&  t.controlSample) return false;
    return true;
  });
}

// Return the picker items at the current granularity.
// Each item: { id, label, sub1, sub2, tests, status, countLabel }
// Composition context (planned-vs-actual): the worst absolute wt-% drift of a
// sample's as-prepared composition from its proposal. Reuses the DOE matrix's
// normaliser (_asmIngredientMap — a runtime global, density-aware). Returns
// null when no actual is logged. Lets Compare flag "this sample ran off-plan"
// next to its results so a flier can be read in composition terms.
function _tcMadeOf(formula, batchId) {
  const b = formula && batchId ? (db.batches || []).find(x => x.id === batchId) : null;
  return (b && typeof flAsMadeFormula === 'function' && flAsMadeFormula(formula, b)) || formula;
}
// "Body lotion · v1": the version behind a batch, once its formula has more than one (DF-1222: two samples of one
// formula, before and after a preservative swap, both read "Body lotion").
function _tcFormulaName(formula, batch) {
  if (!formula) return '';
  const n = batch && batch.formulationId === formula.id && typeof batchFormulaVersion === 'function'
    && (db.formulaVersions || []).filter(v => v && v.formulationId === formula.id).length > 1 ? (batchFormulaVersion(batch) || {}).versionNumber : null;
  return (formula.name || '') + (n ? ' · v' + n : '');
}
function _cmpItemDeviation(sample) {
  if (!sample || typeof _asmIngredientMap !== 'function') return null;
  const live = (db.formulations || []).find(f => f.id === sample.formulationId);
  if (!live) return null;
  // Off plan is off the version the batch was made from, not a later one (DF-1222).
  const proposal = _tcMadeOf(live, sample.batchId);
  let actualComp = null;
  const v = (sample.actualVariants || []).find(x => x.isCanonical) || (sample.actualVariants || [])[0];
  if (v && !v._autoSeeded && Array.isArray(v.composition) && v.composition.length) actualComp = v.composition;
  if (!actualComp && sample.batchId) {
    const b = (db.batches || []).find(x => x.id === sample.batchId);
    if (b && Array.isArray(b.actualComposition) && b.actualComposition.length) actualComp = b.actualComposition;
  }
  if (!actualComp) return null;
  const pm = _asmIngredientMap(proposal);
  const am = _asmIngredientMap({ ...proposal, composition: actualComp });
  if (!pm.size || !am.size) return null;   // one side can't be weighed (mL with no density…): no deviation to show (3 Dec)
  let maxAbs = 0;
  const ids = new Set([...pm.keys(), ...am.keys()]);
  for (const id of ids) { const d = Math.abs((am.get(id) || 0) - (pm.get(id) || 0)); if (d > maxAbs) maxAbs = d; }
  return parseFloat(maxAbs.toFixed(2));
}

function _cmpDevChip(dev) {
  if (dev == null || !isFinite(dev)) return '';
  const t = (typeof deviationTier === 'function') ? deviationTier(dev) : { color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' };
  const tip = (typeof DEVIATION_TIP !== 'undefined') ? DEVIATION_TIP : '';
  return `<span title="${tip}" style="font-size:9.5px;background:${t.bg};color:${t.color};border:1px solid ${t.color}55;padding:1px 5px;border-radius:8px;white-space:nowrap;flex:0 0 auto">Δ ${dev}%</span>`;
}

// Compact label for the declared run-condition(s) across a sample's tests — the
// key distinguisher between same-formula/same-batch stability pulls (25 °C vs
// 40 °C). One consistent condition → that condition's values; several → a count.
function _tcSampleConditionLabel(tests) {
  const set = new Set();
  (tests || []).forEach(t => (t.measurements || []).forEach(m => {
    const c = m && m.conditions;
    if (c && typeof c === 'object') { const ks = Object.keys(c).filter(k => c[k] != null && c[k] !== ''); if (ks.length) set.add(ks.sort().map(k => c[k]).join(' · ')); }
  }));
  if (set.size === 1) return [...set][0];
  if (set.size > 1) return `${set.size} conditions`;
  return '';
}

// A sample of a raw-material lot (Jun, 24 Nov): it has no formula or batch, so Compare listed it as "(unlinked formula)"
// or "(unlinked batch)". It groups by its material in Formulas, by its lot in Batches, and names both in Samples.
// Returns null for any other sample.
function _tcLotSample(sample) {
  if (!sample || sample.formulationId || sample.batchId || !(sample.lotId || sample.ingredientId)) return null;
  const lot = sample.lotId ? (db.lots || []).find(l => l.id === sample.lotId) || null : null;
  const ingId = (lot && lot.ingredientId) || sample.ingredientId || '';
  const ing = ingId ? (db.ingredients || []).find(i => i.id === ingId) || null : null;
  const lotNo = lot ? (lot.lotNumber || lot.uid || '') : '';
  return { lot, ing, ingId, lotNo, name: ing ? ing.name : flMsg('ui.tcmp.raw_material', null, "Raw material") };
}
function _testCompareItems(filters) {
  const pool = _testCompareFilteredPool(filters);
  if (_testCompareMode === 'tests') {
    return _sortTestResults(pool).map(t => {
      const sample  = (db.samples || []).find(s => s.id === t.sampleId);
      const formula = sample ? (db.formulations || []).find(f => f.id === sample.formulationId) : null;
      return {
        id: t.id,
        label: t.reportName || t.uid || '—',
        sub1:  [sample?.name && sample.name !== formula?.name ? sample.name : '', _tcFormulaName(formula, sample && sample.batchId ? (db.batches || []).find(b => b.id === sample.batchId) : null)].filter(Boolean).join(' · ') || sample?.uid || '—',
        sub2:  t.testDate || '—',
        // The date under the name in the table plots, unless the name already carries it (Jun, 30 Oct).
        vizSub: t.testDate && !String(t.reportName || t.uid || '').includes(t.testDate) ? t.testDate : '',
        tests: [t],
        status: _testRollupStatus(t.measurements, t.templateId, t),
        dev:   _cmpItemDeviation(sample),
        countLabel: '',
      };
    });
  }
  if (_testCompareMode === 'samples') {
    const byId = new Map();
    pool.forEach(t => {
      const key = t.sampleId || '__no_sample__';
      if (!byId.has(key)) byId.set(key, []);
      byId.get(key).push(t);
    });
    const items = [];
    byId.forEach((tests, sampleId) => {
      const sample  = (db.samples || []).find(s => s.id === sampleId);
      const formula = sample ? (db.formulations || []).find(f => f.id === sample.formulationId) : null;
      // Sample-native context so the columns read as "comparing SAMPLES", not just
      // reports: formula + BATCH (distinguishes same-formula pulls from different
      // runs) on line 1, and the run CONDITION (25 °C vs 40 °C stability pulls) —
      // else the sample's own prepared date — on line 2.
      const batch   = (sample && sample.batchId) ? (db.batches || []).find(b => b.id === sample.batchId) : null;
      const lotSmp  = _tcLotSample(sample);
      const condLbl = _tcSampleConditionLabel(tests);
      const prep    = (sample && sample.preparedDate) ? sample.preparedDate : '';
      items.push({
        id: sampleId,
        label: sample?.uid || flMsg('ui.tcmp.no_sample', null, "(no sample)"),
        sub1:  lotSmp ? `${lotSmp.name}${lotSmp.lotNo ? ' · lot ' + lotSmp.lotNo : ''}` : ([sample?.name && sample.name !== formula?.name ? sample.name : '', _tcFormulaName(formula, batch), batch && (batch.uid || batch.id)].filter(Boolean).join(' · ') || '—'),
        // A sample with no formula (a competitor's product) goes by its name in the plots.
        vizSub: sample?.name && !formula ? sample.name : '',
        sub2:  condLbl || (prep ? 'prep ' + prep : _itemDateRangeLabel(tests)),
        headerTitle: [sample?.uid, sample?.name, _tcFormulaName(formula, batch), lotSmp && lotSmp.name, lotSmp && lotSmp.lotNo && ('lot ' + lotSmp.lotNo), batch && ('batch ' + (batch.uid || batch.id)), condLbl && ('condition ' + condLbl), prep && ('prepared ' + prep), sample?.status].filter(Boolean).join(' · '),
        tests: _sortNewestFirst(tests),
        status: _combinedItemStatus(tests),
        dev:   _cmpItemDeviation(sample),
        countLabel: `${tests.length} ${tests.length === 1 ? 'test' : 'tests'}`,
      });
    });
    return items.sort((a, b) => _itemLatestDate(b) - _itemLatestDate(a));
  }
  if (_testCompareMode === 'batches') {
    // Group tests by the batch their sample was drawn from — batch-to-batch QC.
    const byId = new Map();
    pool.forEach(t => {
      const sample = (db.samples || []).find(s => s.id === t.sampleId);
      const lotSmp = _tcLotSample(sample);
      const bid = sample?.batchId || (lotSmp ? 'lot:' + (sample.lotId || lotSmp.ingId) : '__no_batch__');
      if (!byId.has(bid)) byId.set(bid, []);
      byId.get(bid).push(t);
    });
    const items = [];
    byId.forEach((tests, bid) => {
      const batch   = (db.batches || []).find(b => b.id === bid);
      const formula = batch ? (db.formulations || []).find(f => f.id === batch.formulationId) : null;
      const sampleIds = new Set(tests.map(t => t.sampleId).filter(Boolean));
      const lotSmp  = !batch && bid.startsWith('lot:') ? _tcLotSample((db.samples || []).find(s => sampleIds.has(s.id))) : null;
      items.push({
        id: bid,
        label: batch?.uid || (lotSmp ? (lotSmp.lotNo ? flMsg('ui.stk.lot_cap', null, "Lot ") + lotSmp.lotNo : flMsg('ui.tcmp.lot_deleted', null, "Lot (deleted)")) : flMsg('ui.tcmp.no_batch', null, "(no batch)")),
        sub1:  lotSmp ? lotSmp.name + flMsg('ui.tcmp.raw_material_suf', null, " · raw material") : (_tcFormulaName(formula, batch) || '—'),
        sub2:  _itemDateRangeLabel(tests),
        tests: _sortNewestFirst(tests),
        status: _combinedItemStatus(tests),
        countLabel: `${tests.length} ${tests.length === 1 ? 'test' : 'tests'} · ${sampleIds.size} ${sampleIds.size === 1 ? 'sample' : 'samples'}`,
      });
    });
    return items.sort((a, b) => _itemLatestDate(b) - _itemLatestDate(a));
  }
  // formulations
  const byId = new Map();
  pool.forEach(t => {
    const sample  = (db.samples || []).find(s => s.id === t.sampleId);
    const lotSmp  = _tcLotSample(sample);
    const fid = sample?.formulationId || (lotSmp ? 'mat:' + (lotSmp.ingId || sample.lotId) : '__no_formulation__');
    if (!byId.has(fid)) byId.set(fid, []);
    byId.get(fid).push(t);
  });
  const items = [];
  byId.forEach((allTests, fid) => {
    const formula = (db.formulations || []).find(f => f.id === fid);
    // A revised formula compares by its newest tested recipe; an earlier recipe is not averaged in (DF-1222).
    const rec = formula && typeof flNewestRecipe === 'function' ? flNewestRecipe(formula, allTests) : null;
    const tests = rec ? rec.tests : allTests;
    const project = formula ? (db.projects || []).find(p => p.id === formula.projectId) : null;
    const sampleIds = new Set(tests.map(t => t.sampleId).filter(Boolean));
    let lotSmp = null, nLots = 0;
    if (!formula && fid.startsWith('mat:')) {
      const smps = (db.samples || []).filter(s => sampleIds.has(s.id));
      lotSmp = _tcLotSample(smps[0]);
      nLots = new Set(smps.map(s => s.lotId).filter(Boolean)).size;
    }
    // A DOE run says which levels it is (DF-1216 C3), here and under its name in the table plots.
    const doe = formula ? flDoeRunSettings(fid) : '';
    items.push({
      id: fid,
      label: formula?.name || (lotSmp ? lotSmp.name : flMsg('ui.viz.no_formula', null, "(no formula)")),
      doe, vizSub: doe,
      sub1:  lotSmp ? flMsg('ui.tcmp.raw_material', null, "Raw material") + (nLots ? ' · ' + nLots + ' ' + (nLots === 1 ? flMsg('ui.tcmp.lot_one', null, "lot") : flMsg('ui.tcmp.lots_word', null, "lots")) : '') : ([project?.name, rec && rec.version && (rec.older || !rec.current) ? 'v' + rec.version : ''].filter(Boolean).join(' · ') || '—'),
      sub2:  _itemDateRangeLabel(tests),
      tests: _sortNewestFirst(tests),
      status: _combinedItemStatus(tests),
      countLabel: `${tests.length} ${tests.length === 1 ? 'test' : 'tests'} · ${sampleIds.size} ${sampleIds.size === 1 ? 'sample' : 'samples'}`,
    });
  });
  return items.sort((a, b) => _itemLatestDate(b) - _itemLatestDate(a));
}

function _combinedItemStatus(tests) {
  let hasFail = false, hasUntested = false, hasCriteria = false;
  for (const t of tests) {
    const s = _testRollupStatus(t.measurements, t.templateId, t);
    if (s === 'no-criteria') continue;
    hasCriteria = true;
    if (s === 'fail') hasFail = true;
    else if (s === 'untested') hasUntested = true;
  }
  if (!hasCriteria) return 'no-criteria';
  if (hasFail) return 'fail';
  if (hasUntested) return 'untested';
  return 'pass';
}

function _itemLatestDate(item) {
  let max = 0;
  for (const t of item.tests) {
    const ms = t.testDate ? new Date(t.testDate).getTime() : 0;
    if (isFinite(ms) && ms > max) max = ms;
  }
  return max;
}

function _sortNewestFirst(tests) {
  return tests.slice().sort(flNewestTest);
}

function _itemDateRangeLabel(tests) {
  const dates = tests.map(t => t.testDate).filter(Boolean).sort();
  if (!dates.length) return '—';
  if (dates.length === 1) return dates[0];
  return `${dates[0]} → ${dates[dates.length - 1]}`;
}

function _testCompareStatusChip(status) {
  if (status === 'no-criteria') return '';
  const map = {
    pass:     { bg:'var(--dk-green-bg2, #dcfce7)', bd:'var(--dk-green-line, #bbf7d0)', c:'var(--dk-green-fg, #15803d)', t:flMsg('ui.test.pass', null, "✓ Pass") },
    fail:     { bg:'var(--dk-red-bg2, #fee2e2)', bd:'var(--dk-red-line, #fecaca)', c:'var(--dk-red-fg, #b91c1c)', t:flMsg('ui.tcmp.any_fail', null, "✕ Any fail") },
    untested: { bg:'var(--dk-amber-bg2, #fef3c7)', bd:'var(--dk-amber-line, #fde68a)', c:'var(--dk-amber-fg, #92400e)', t:flMsg('ui.test.incomplete', null, "⊘ Incomplete") },
  };
  const s = map[status]; if (!s) return '';
  return `<span style="display:inline-flex;align-items:center;padding:2px 8px;border-radius:9999px;font-size:10.5px;font-weight:500;background:${s.bg};border:1px solid ${s.bd};color:${s.c}">${s.t}</span>`;
}

// ---- smart picks (suggestions strip) --------------------------------
// Each suggestion is { key, emoji, label, hint, ids[] }. Drawn from the
// CURRENT mode + filter pool — so suggestions compose naturally with
// whatever the user has already narrowed the workspace to.

function _testCompareSuggestions() {
  const items = _testCompareItems();
  if (items.length < 2) return [];
  const mode = _testCompareMode;
  const out = [];

  // 1. Latest 3 — always useful; chronologically newest items.
  const latest = items.slice(0, 3);
  if (latest.length >= 2) {
    out.push({
      key:   'latest3',
      emoji: '◷',
      label: flMsg('ui.tcmp.sug_latest_label', { n: latest.length, noun: _tcModeNoun(mode, latest.length) }, "Latest {{n}} {{noun}}"),
      hint:  flMsg('ui.tcmp.sug_latest_hint', { n: latest.length, noun: _tcModeNoun(mode, latest.length) }, "Compare the {{n}} most-recent {{noun}} in the current filter pool."),
      ids:   latest.map(it => it.id),
    });
  }

  // 2. Failing items — surfaces the ones with at least one fail.
  const failing = items.filter(it => it.status === 'fail').slice(0, 5);
  if (failing.length >= 2) {
    out.push({
      key:   'failing',
      emoji: '✕',
      label: `${mode === 'formulations' ? flMsg('ui.tcmp.sug_fail_formulas', null, "Formulas w/ any failure") : flMsg('ui.tcmp.sug_fail_pre', null, "Failing ") + _tcModeNoun(mode, failing.length)} (${failing.length})`,
      hint:  flMsg('ui.tcmp.sug_fail_hint', { n: failing.length, noun: _tcModeNoun(mode, failing.length) }, "Pick the {{n}} most-recent {{noun}} with an out-of-spec measurement."),
      ids:   failing.map(it => it.id),
    });
  }

  // 3. Cohort suggestion — mode-specific.
  if (mode === 'tests') {
    // "All for [most-tested formulation]" — group items by their formulationId
    const byFormulation = new Map(); // formulationId <span class="fl-ar fl-ar-e"></span> items[]
    items.forEach(it => {
      const sample = (db.samples || []).find(s => s.id === it.tests[0]?.sampleId);
      const fid = sample?.formulationId || '__none__';
      if (!byFormulation.has(fid)) byFormulation.set(fid, []);
      byFormulation.get(fid).push(it);
    });
    let best = null;
    byFormulation.forEach((arr, fid) => {
      if (fid === '__none__') return;
      if (!best || arr.length > best.arr.length) best = { fid, arr };
    });
    if (best && best.arr.length >= 2) {
      const formula = (db.formulations || []).find(f => f.id === best.fid);
      const fname = formula?.name || 'formula';
      const picks = best.arr.slice(0, 5);
      out.push({
        key:   'cohort',
        emoji: '<img class="emoji-icon-sm" src="icns-svg/menu-bar/ingredients.svg?v=fd92e9fb15" alt="" style="opacity:.5">',
        label: `${flMsg('ui.tcmp.sug_all_for', { name: _truncLabel(fname, 18) }, "All for {{name}}")} (${picks.length})`,
        hint:  flMsg('ui.tcmp.sug_all_for_hint', { n: picks.length, name: fname }, "All {{n}} test reports on {{name}}."),
        ids:   picks.map(it => it.id),
      });
    }
  } else if (mode === 'samples') {
    // "All samples of [most-sampled formulation]"
    const byFormulation = new Map();
    items.forEach(it => {
      const sample = (db.samples || []).find(s => s.id === it.id);
      const fid = sample?.formulationId || '__none__';
      if (!byFormulation.has(fid)) byFormulation.set(fid, []);
      byFormulation.get(fid).push(it);
    });
    let best = null;
    byFormulation.forEach((arr, fid) => {
      if (fid === '__none__') return;
      if (!best || arr.length > best.arr.length) best = { fid, arr };
    });
    if (best && best.arr.length >= 2) {
      const formula = (db.formulations || []).find(f => f.id === best.fid);
      const fname = formula?.name || 'formula';
      const picks = best.arr.slice(0, 5);
      out.push({
        key:   'cohort',
        emoji: '<img class="emoji-icon-sm" src="icns-svg/menu-bar/ingredients.svg?v=fd92e9fb15" alt="" style="opacity:.5">',
        label: `${flMsg('ui.tcmp.sug_samples_of', { name: _truncLabel(fname, 18) }, "All samples of {{name}}")} (${picks.length})`,
        hint:  flMsg('ui.tcmp.sug_samples_of_hint', { n: picks.length, name: fname }, "All {{n}} samples for {{name}} — see across replicates / batches of this recipe."),
        ids:   picks.map(it => it.id),
      });
    }
  } else if (mode === 'batches') {
    // "All batches of [most-batched formulation]" — group batch items by the
    // formulation each batch was made from.
    const byFormulation = new Map();
    items.forEach(it => {
      const batch = (db.batches || []).find(b => b.id === it.id);
      const fid = batch?.formulationId || '__none__';
      if (!byFormulation.has(fid)) byFormulation.set(fid, []);
      byFormulation.get(fid).push(it);
    });
    let best = null;
    byFormulation.forEach((arr, fid) => {
      if (fid === '__none__') return;
      if (!best || arr.length > best.arr.length) best = { fid, arr };
    });
    if (best && best.arr.length >= 2) {
      const formula = (db.formulations || []).find(f => f.id === best.fid);
      const fname = formula?.name || 'formula';
      const picks = best.arr.slice(0, 5);
      out.push({
        key:   'cohort',
        emoji: '<img class="emoji-icon-sm" src="icns-svg/menu-bar/ingredients.svg?v=fd92e9fb15" alt="" style="opacity:.5">',
        label: `${flMsg('ui.tcmp.sug_batches_of', { name: _truncLabel(fname, 18) }, "All batches of {{name}}")} (${picks.length})`,
        hint:  flMsg('ui.tcmp.sug_batches_of_hint', { n: picks.length, name: fname }, "All {{n}} batches of {{name}} that have test data — check batch-to-batch consistency."),
        ids:   picks.map(it => it.id),
      });
    }
  } else {
    // formulations mode — "All formulations in [most-active project]"
    const byProject = new Map();
    items.forEach(it => {
      const formula = (db.formulations || []).find(f => f.id === it.id);
      const pid = formula?.projectId || '__none__';
      if (!byProject.has(pid)) byProject.set(pid, []);
      byProject.get(pid).push(it);
    });
    let best = null;
    byProject.forEach((arr, pid) => {
      if (pid === '__none__') return;
      if (!best || arr.length > best.arr.length) best = { pid, arr };
    });
    if (best && best.arr.length >= 2) {
      const project = (db.projects || []).find(p => p.id === best.pid);
      const pname = project?.name || 'project';
      const picks = best.arr.slice(0, 5);
      out.push({
        key:   'cohort',
        emoji: '❏',
        label: `${flMsg('ui.tcmp.sug_in_project', { name: _truncLabel(pname, 18) }, "In {{name}}")} (${picks.length})`,
        hint:  flMsg('ui.tcmp.sug_in_project_hint', { n: picks.length, name: pname }, "{{n}} formulas in project \"{{name}}\" that have test data — see how the project's recipes stack up."),
        ids:   picks.map(it => it.id),
      });
    }
  }

  // 4. Mode-specific replicates/stability angle.
  if (mode === 'tests') {
    // Replicates of the latest sample with ≥2 tests in the pool
    const bySample = new Map();
    items.forEach(it => {
      const sid = it.tests[0]?.sampleId;
      if (!sid) return;
      if (!bySample.has(sid)) bySample.set(sid, []);
      bySample.get(sid).push(it);
    });
    let candidate = null; // { sampleId, items[], latestMs }
    bySample.forEach((arr, sid) => {
      if (arr.length < 2) return;
      const latestMs = Math.max(...arr.map(it => _itemLatestDate(it) || 0));
      if (!candidate || latestMs > candidate.latestMs) candidate = { sid, arr, latestMs };
    });
    if (candidate) {
      const sample = (db.samples || []).find(s => s.id === candidate.sid);
      const sname = sample?.uid || 'sample';
      const picks = _sortNewestFirst(candidate.arr.map(it => it.tests[0])).slice(0, 5).map(t =>
        candidate.arr.find(it => it.tests[0]?.id === t.id)?.id
      ).filter(Boolean);
      if (picks.length >= 2) {
        out.push({
          key:   'replicates',
          emoji: '<span class="fl-ar fl-redo"></span>',
          label: `${flMsg('ui.tcmp.sug_replicates_of', { name: _truncLabel(sname, 16) }, "Replicates of {{name}}")} (${picks.length})`,
          hint:  flMsg('ui.tcmp.sug_replicates_hint', { n: picks.length, name: sname }, "{{n}} test reports on sample {{name}}."),
          ids:   picks,
        });
      }
    }
  } else if (mode === 'samples') {
    // Replicate samples — those with ≥2 tests each, top 5 by recency
    const replicates = items.filter(it => it.tests.length >= 2).slice(0, 5);
    if (replicates.length >= 2) {
      out.push({
        key:   'replicates',
        emoji: '<span class="fl-ar fl-redo"></span>',
        label: `${flMsg('ui.tcmp.sug_rep_samples', null, "Replicate samples")} (${replicates.length})`,
        hint:  flMsg('ui.tcmp.sug_rep_samples_hint', { n: replicates.length }, "{{n}} samples that have been tested ≥2 times — best candidates for trend / mean / median aggregations."),
        ids:   replicates.map(it => it.id),
      });
    }
  } else {
    // formulations / batches — stability runs (tests span ≥30 days)
    const stability = items.filter(it => {
      const dates = it.tests.map(t => t.testDate ? new Date(t.testDate).getTime() : 0).filter(Boolean);
      if (dates.length < 2) return false;
      const span = (Math.max(...dates) - Math.min(...dates)) / 86400000;
      return span >= 30;
    }).slice(0, 5);
    if (stability.length >= 2) {
      out.push({
        key:   'stability',
        emoji: '∿',
        label: `${flMsg('ui.tcmp.sug_stab_runs', null, "Stability runs")} (${stability.length})`,
        hint:  flMsg('ui.tcmp.sug_stab_runs_hint', { n: stability.length, noun: _tcModeNoun(mode, stability.length) }, "{{n}} {{noun}} with tests spanning ≥30 days — flip Aggregate to Trend to see shelf-life direction at a glance."),
        ids:   stability.map(it => it.id),
      });
    }
  }

  return out;
}

function _tcModeNoun(mode, n) {
  const cfg = _tcMode(mode);
  return n === 1 ? cfg.singular.toLowerCase() : cfg.noun;
}

function _truncLabel(s, max) {
  s = String(s || '');
  return s.length <= max ? s : s.slice(0, max - 1) + '…';
}

function _testCompareSuggestionsHtml() {
  const suggestions = _testCompareSuggestions();
  if (!suggestions.length) {
    return ''; // Nothing useful to suggest — don't render the strip at all
  }
  const chips = suggestions.map(s => {
    // Mark the chip as "currently applied" when its ids exactly match the selection
    const isApplied = s.ids.length === _testCompareIds.length
      && s.ids.every(id => _testCompareIds.includes(id));
    // Filled, not outlined (DESIGN: away from borders); the applied one takes the primary fill.
    const bg = isApplied ? 'var(--primary)' : 'var(--dk-raised, #f1f5f9)';
    const fg = isApplied ? '#fff'    : 'var(--dk-text, #0f172a)';
    const bd = 'transparent';
    return `<button onclick="_testCompareApplySuggestion('${s.key}')" title="${esc(s.hint)}"
              style="display:inline-flex;align-items:center;gap:6px;padding:6px 10px;
                     border:1px solid ${bd};background:${bg};color:${fg};
                     border-radius:9999px;font-size:11.5px;font-weight:500;
                     cursor:pointer;white-space:nowrap">
      <span style="font-size:13px;line-height:1">${s.emoji}</span>${esc(s.label)}
    </button>`;
  }).join('');
  return `
    <div data-tc-suggestions style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 12px;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:12px">
      <span style="font-size:11.5px;color:var(--dk-muted, #64748b);font-weight:600" data-tip="${flMsg('ui.tcmp.smart_picks_tip', null, "Ready-made selections from your data: the latest, the failing, one project, replicates.")}">${flMsg('ui.tcmp.smart_picks', null, "Smart picks")}</span>
      ${chips}
    </div>`;
}

function _testCompareApplySuggestion(key) {
  const suggestion = _testCompareSuggestions().find(s => s.key === key);
  if (!suggestion) return;
  _testCompareIds = suggestion.ids.slice();
  _testCompareRefreshPage();
}

// ---- insights panel (Phase 2C) --------------------------------------
// Scans the current selection + comparison grid for anything the user
// should look at first: outliers, spec-edge measurements, recurring
// failure patterns, and coverage gaps. Each finding is rendered as a
// compact one-line entry so the panel stays scannable even with 8-10
// items × 10 parameters.

// Persist expand/collapse so the user's preference (do they want
// insights front-and-center, or out of the way?) survives reloads.
let _testCompareInsightsCollapsed = (function () {
  try { return localStorage.getItem('formlab_test_compare_insights_collapsed') === '1'; }
  catch (_) { return false; }
})();

function _testCompareToggleInsights() {
  _testCompareInsightsCollapsed = !_testCompareInsightsCollapsed;
  try { localStorage.setItem('formlab_test_compare_insights_collapsed', _testCompareInsightsCollapsed ? '1' : '0'); } catch (_) {}
  const wrap = document.getElementById('test-compare-insights-wrap');
  if (wrap) wrap.innerHTML = _testCompareInsightsHtml();
}

// Build the finding list. Pure function — takes the items already
// in the current selection + the cell grid the table renderer
// computes. Returns [{ kind, severity, icon, html, sortKey }].
//   severity: 0 = high (failures, big outliers, near spec edge)
//             1 = medium (mild outliers, partial coverage)
//             2 = low   (informational)
function _testCompareDetectInsights() {
  const items = _tcPickedItems();
  if (items.length < 2) return [];

  // Reuse the union-of-parameters logic from the table builder.
  const paramOrder = flParamOrder(items, _tcParamSortOpt());
  if (!paramOrder.length) return [];

  // Compute the same aggregated cell grid the table uses so the
  // numbers in the insights match the numbers on screen.
  const cellGrid = items.map(it => paramOrder.map(p => _testCompareAggregateCell(it, p)));

  const out = [];

  // --- 1. Outliers across selected items, per parameter -----------
  paramOrder.forEach((p, pi) => {
    const numByItem = cellGrid.map((row, ii) => {
      // The cell's stated number (12v) — never its text re-parsed ("4B" → 4).
      const c = row[pi];
      const v = (c && c.num !== undefined) ? c.num : parseFloat(c && c.compareKey);
      return Number.isFinite(v) ? { ii, v } : null;
    }).filter(Boolean);
    if (numByItem.length < 3) return; // can't define an outlier with <3 data points

    const vals = numByItem.map(x => x.v);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const variance = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (vals.length - 1);
    const sd = Math.sqrt(variance);
    if (sd <= 0) return;

    numByItem.forEach(({ ii, v }) => {
      const z = (v - mean) / sd;
      if (Math.abs(z) < 2) return;
      const it = items[ii];
      const dir = z > 0 ? 'above' : 'below';
      // A statistical outlier is not a spec failure: medium at |z| >= 3, else info.
      const sevColor = Math.abs(z) >= 3 ? '#d97706' : '#64748b';
      const sev = Math.abs(z) >= 3 ? 1 : 2;
      out.push({
        kind: 'outlier',
        severity: sev,
        sortKey: -Math.abs(z),
        icon: '⌖',
        html: `<strong style="color:${sevColor}">${flMsg('ui.tcmp.outlier', null, "Outlier:")}</strong>
               <strong>${esc(it.label)}</strong> · <em>${esc(p)}</em> is
               <strong>${_testCompareFmt(v)}</strong>, <strong>${Math.abs(z).toFixed(1)}σ ${dir}</strong>
               peer mean (${_testCompareFmt(mean)} ± ${_testCompareFmt(sd)} over n=${vals.length}).`,
      });
    });
  });

  // --- 1b. One parameter in two units (17 Nov: Hardness 21 N beside 27 kp, charted on one axis) ---
  paramOrder.forEach(p => {
    const units = new Map();
    items.forEach(it => { let hits = []; try { hits = _tcCellRollup(it, p).hits || []; } catch (_) {} hits.forEach(h => { const u = String((h.m && h.m.unit) || '').trim(); if (u && !units.has(u.toLowerCase())) units.set(u.toLowerCase(), u); }); });
    if (units.size < 2) return;
    out.push({
      kind: 'units', severity: 1, sortKey: 0, icon: '⚠',
      html: `<strong style="color:var(--dk-amber-fg, #d97706)">${flMsg('ui.tcmp.mixed_units', null, "Mixed units:")}</strong> <em>${esc(p)}</em> is in ${[...units.values()].map(u => `<strong>${esc(u)}</strong>`).join(' and ')}. Compared as typed.`,
    });
  });

  // --- 2. Spec-edge warnings — measurements inside spec but close --
  // Looks at each item's LATEST measurement per parameter that has
  // criteria. "Close" = within 15% of the nearest spec edge,
  // normalised by spec range (or by the absolute spec value when
  // only one bound is set).
  items.forEach(it => {
    const sortedNewestFirst = it.tests.slice().sort((a, b) => {
      const da = a.testDate ? new Date(a.testDate).getTime() : 0;
      const db_ = b.testDate ? new Date(b.testDate).getTime() : 0;
      return db_ - da;
    });
    const seenParam = new Set();
    sortedNewestFirst.forEach(t => {
      (t.measurements || []).forEach(m => {
        const p = (m.parameter || '').trim();
        if (!p || seenParam.has(p)) return;
        seenParam.add(p);
        const c = _resolveSpec(m, t.templateId).spec;
        if (!c) return;
        // The value it is judged on (13p): a curve's final point, a distribution
        // at the statistic its spec names (D90), else D50 — not "12 points" (12v).
        const v = (typeof _measJudgedValue === 'function') ? _measJudgedValue(m, c) : ((typeof flMeasNum === 'function') ? flMeasNum(m).value : parseFloat(m.value));
        if (!Number.isFinite(v)) return;

        // Skip failures (covered by insight #3)
        if (c.min != null && v < c.min) return;
        if (c.max != null && v > c.max) return;
        if (c.target != null && v !== c.target) return;

        // Compute nearest spec edge + fraction
        const range = (c.max != null && c.min != null)
          ? (c.max - c.min)
          : (c.max == null && c.min != null && typeof specOneSidedRange === 'function' ? specOneSidedRange(c.min, true, m.unit) : Math.abs(c.max ?? c.min ?? v)) || 1;
        let bestFrac = Infinity, bestEdgeLabel = '', bestEdgeVal = null, bestDir = '';
        if (c.min != null) {
          const f = (v - c.min) / range;
          if (f >= 0 && f < bestFrac) { bestFrac = f; bestEdgeLabel = `≥ ${_testCompareFmt(c.min)}`; bestEdgeVal = c.min; bestDir = 'lower'; }
        }
        if (c.max != null) {
          const f = (c.max - v) / range;
          if (f >= 0 && f < bestFrac) { bestFrac = f; bestEdgeLabel = `≤ ${_testCompareFmt(c.max)}`; bestEdgeVal = c.max; bestDir = 'upper'; }
        }
        // A one-sided limit has no range to take 15% of: 66 mm against ≥ 60 read as at the edge (round 12). 5% of it there.
        if (bestEdgeVal == null || bestFrac > (c.min != null && c.max != null ? 0.15 : 0.05)) return;
        const unit = m.unit ? ' ' + m.unit : '';
        out.push({
          kind: 'spec-edge',
          severity: bestFrac <= 0.05 ? 1 : 2,   // still passing: never high
          sortKey: bestFrac, // smaller = closer to edge
          icon: '⚠',
          html: `<strong style="color:var(--dk-amber-fg, #b45309)">${flMsg('ui.tcmp.spec_edge', null, "Spec edge:")}</strong>
                 <strong>${esc(it.label)}</strong> · <em>${esc(p)}</em>
                 <strong>${_testCompareFmt(v)}${esc(unit)}</strong> within
                 <strong>${(bestFrac * 100).toFixed(1)}%</strong> of ${bestDir} spec
                 (${esc(bestEdgeLabel)}${esc(unit)}).`,
        });
      });
    });
  });

  // --- 3. Failure patterns — params that fail across multiple items
  // Judged on each item's LATEST result per parameter (per run condition), the one its table cell shows. Every reading
  // counted before, so a first pH of 6.19 that was retested to 6.25 read "fails on pH" beside a passing cell
  // (dogfooding 14 Dec, DF-1214 #3).
  const failByParam = new Map(); // param → Set<itemIdx>
  items.forEach((it, ii) => {
    const params = new Set();
    it.tests.forEach(t => (t.measurements || []).forEach(m => { const p = (m.parameter || '').trim(); if (p) params.add(p); }));
    params.forEach(p => {
      let series = [];
      try { series = _tcCellRollup(it, p).series || []; } catch (_) {}
      if (!series.some(x => x && x.latest && x.latest.pf === 'fail')) return;
      if (!failByParam.has(p)) failByParam.set(p, new Set());
      failByParam.get(p).add(ii);
    });
  });
  failByParam.forEach((iiSet, p) => {
    // One item failing is not a pattern, but it is the first thing to say (dogfood 17 Dec, round 10: Interior Matte
    // #11 failed viscosity and opacity while Insights listed only spec edges on the versions that passed).
    if (iiSet.size === 1) {
      const it = items[[...iiSet][0]];
      let lat = null;
      try { lat = ((_tcCellRollup(it, p).series || []).find(x => x && x.latest && x.latest.pf === 'fail') || {}).latest || null; } catch (_) {}
      const mm = lat && (lat.m || lat.measurement), tt = lat && (lat.t || lat.test);
      const c = mm ? (_resolveSpec(mm, tt && tt.templateId).spec || null) : null;
      const v = mm ? ((typeof _measJudgedValue === 'function' && c) ? _measJudgedValue(mm, c) : (typeof flMeasNum === 'function' ? flMeasNum(mm).value : NaN)) : NaN;
      const unit = mm && mm.unit ? ' ' + mm.unit : '';
      const lim = c ? (c.max != null && v > c.max ? `≤ ${_testCompareFmt(c.max)}` : c.min != null && v < c.min ? `≥ ${_testCompareFmt(c.min)}` : '') : '';
      out.push({
        kind: 'failure', severity: 0, sortKey: -1, icon: '✗',
        html: `<strong style="color:var(--dk-red-fg, #dc2626)">${flMsg('ui.tcmp.out_of_spec', null, "Out of spec:")}</strong>
               <strong>${esc(it.label)}</strong> · <em>${esc(p)}</em>${Number.isFinite(v) ? ` <strong>${_testCompareFmt(v)}${esc(unit)}</strong>` : ''}${lim ? ` (spec ${esc(lim)}${esc(unit)})` : ''}.`,
      });
      return;
    }
    const failingLabels = Array.from(iiSet).map(ii => items[ii].label);
    const shown = failingLabels.slice(0, 3).map(l => _truncLabel(l, 22)).join(', ');
    const overflow = failingLabels.length > 3 ? ` + ${failingLabels.length - 3} more` : '';
    out.push({
      kind: 'failure-pattern',
      severity: 0,
      sortKey: -iiSet.size,
      icon: '✗',
      html: `<strong style="color:var(--dk-red-fg, #dc2626)">${flMsg('ui.tcmp.failure_pattern', null, "Failure pattern:")}</strong>
             <strong>${iiSet.size}</strong> of <strong>${items.length}</strong> selected items fail on
             <em>${esc(p)}</em> (${esc(shown)}${esc(overflow)}). Possible common root cause.`,
    });
  });

  // --- 4. Coverage gaps — params measured in some but not all items
  paramOrder.forEach((p, pi) => {
    let measuredCount = 0;
    items.forEach((it, ii) => {
      // Use the cell grid as the source of truth — a cell with no
      // measurement is rendered as the em-dash placeholder and gets a
      // null compareKey from _testCompareAggregateCell.
      if (cellGrid[ii][pi].compareKey != null) measuredCount++;
    });
    if (measuredCount === items.length || measuredCount === 0) return;
    const missing = items.length - measuredCount;
    const missingLabels = items
      .filter((_, ii) => cellGrid[ii][pi].compareKey == null)
      .slice(0, 2)
      .map(it => _truncLabel(it.label, 22))
      .join(', ');
    const overflow = missing > 2 ? ` + ${missing - 2} more` : '';
    const missingAll = items.filter((_, ii) => cellGrid[ii][pi].compareKey == null).map(it => it.label).join(', ');
    out.push({
      kind: 'coverage',
      severity: 2,
      sortKey: -missing,
      icon: '○',
      param: p,
      detail: `<em>${esc(p)}</em> measured in <strong>${measuredCount}</strong> of <strong>${items.length}</strong>, missing on <strong title="${esc(missingAll)}">${esc(missingLabels)}${esc(overflow)}</strong>`,
      html: `<span style="color:var(--dk-muted, #64748b)">${flMsg('ui.tcmp.coverage_gap', null, "Coverage gap:")}</span>
             <em>${esc(p)}</em> measured in <strong>${measuredCount}</strong> of
             <strong>${items.length}</strong> selected items — missing on
             <strong>${esc(missingLabels)}${esc(overflow)}</strong>.
             <span style="color:var(--dk-faint, #94a3b8)">Comparison may be partial for this parameter.</span>`,
    });
  });

  // Sort: severity first (high=0 → low=2), then by sortKey within
  // the same severity so the biggest outliers / nearest spec edges
  // bubble to the top within their group.
  // --- Raw materials that differ between the batches compared (supplier drill, 29 Nov: Chemours vs Kronos TiO2 was
  // the point of the comparison, and nothing on screen said so). A derived batch reads its parent's lots.
  if (_testCompareMode === 'batches' && typeof lotsUsedInBatch === 'function') {
    try { _tcLotDiffInsights(items).forEach(x => out.push(x)); } catch (_) {}
  }
  return out.sort((a, b) => a.severity - b.severity || a.sortKey - b.sortKey);
}
// Per ingredient, which supplier (and lots) each picked batch drew from; an insight for each ingredient whose supplier
// differs across them.
function _tcLotDiffInsights(items) {
  const lotsOf = (bid) => {
    const seen = [], out = [];
    for (let b = (db.batches || []).find(x => x.id === bid), n = 0; b && n < 10; n++) {
      if (seen.includes(b.id)) break; seen.push(b.id);
      lotsUsedInBatch(db.stockMovements || [], b.id).forEach(u => { const l = (db.lots || []).find(x => x.id === u.lotId); if (l) out.push(l); });
      b = b.parentBatchId ? (db.batches || []).find(x => x.id === b.parentBatchId) : null;
    }
    return out;
  };
  const by = new Map();   // ingredientId → [{ label, suppliers:Set, lots:Set }]
  items.forEach(it => {
    const m = new Map();
    lotsOf(it.id).forEach(l => {
      if (!m.has(l.ingredientId)) m.set(l.ingredientId, { sup: new Set(), lots: new Set() });
      const e = m.get(l.ingredientId); e.sup.add(String(l.supplier || '—').trim() || '—'); e.lots.add(l.lotNumber || l.uid || '');
    });
    m.forEach((e, ingId) => { if (!by.has(ingId)) by.set(ingId, []); by.get(ingId).push({ label: it.label, ...e }); });
  });
  const out = [];
  by.forEach((per, ingId) => {
    if (per.length < 2) return;
    const keys = new Set(per.map(p => [...p.sup].sort().join(' + ')));
    if (keys.size < 2) return;
    const ing = (db.ingredients || []).find(i => i.id === ingId);
    out.push({ kind: 'lot-diff', severity: 2, sortKey: 0, icon: 'ⓘ',
      html: `<strong>${flMsg('ui.tcmp.diff_supplier', null, "Different supplier:")}</strong> <em>${esc((ing && ing.name) || 'an ingredient')}</em> — `
        + per.map(p => `<strong>${esc(p.label)}</strong> ${esc([...p.sup].join(' + '))} (${esc([...p.lots].filter(Boolean).join(', '))})`).join(' · ') + '.' });
  });
  return out;
}

// Two or more coverage gaps fold into ONE info row with an expandable list:
// gaps are expected when the picks come from different panels, and one row per
// parameter buried the real (red / amber) findings and pushed the table down.
let _tcCoverageOpen = false;
function _testCompareGroupCoverage(insights) {
  const cov = insights.filter(i => i.kind === 'coverage');
  if (cov.length < 2) return insights;
  const row = {
    kind: 'coverage-group', severity: 2, icon: '○',
    html: `<details class="tc-cov"${_tcCoverageOpen ? ' open' : ''} ontoggle="_tcCoverageOpen=this.open" style="margin:0">
        <summary style="cursor:pointer;list-style:none"><span style="color:var(--dk-muted, #64748b)">Coverage:</span> <strong>${cov.length}</strong> parameters measured on only some of the selected items. <span style="color:var(--dk-faint, #94a3b8)">The comparison is partial for these.</span> <span class="tc-cov-toggle" style="color:var(--primary);white-space:nowrap"><span class="fl-tri fl-tri-right"></span> <span class="tc-cov-more">show which</span><span class="tc-cov-less">hide</span></span></summary>
        <ul style="margin:6px 0 2px;padding-left:18px;display:flex;flex-direction:column;gap:3px;color:var(--dk-text-3, #475569)">${cov.map(c => `<li>${c.detail}</li>`).join('')}</ul>
      </details>`,
  };
  return insights.filter(i => i.kind !== 'coverage').concat(row);
}

function _testCompareInsightsHtml() {
  const insights = _testCompareGroupCoverage(_testCompareDetectInsights());
  if (!insights.length) return '';
  const high = insights.filter(i => i.severity === 0).length;
  const med  = insights.filter(i => i.severity === 1).length;
  const low  = insights.filter(i => i.severity === 2).length;
  // Respect the user's saved collapse preference regardless of
  // severity. The prior `&& high === 0` override forced the panel
  // open whenever there were high-severity findings — which made
  // the "click to collapse" button appear to do nothing in that
  // case (state did flip but the body kept re-rendering expanded).
  // Same bug + same fix as the Stability insights panel.
  const collapsed = !!_testCompareInsightsCollapsed;

  const headerColor = high > 0 ? 'var(--dk-red-fg, #dc2626)' : med > 0 ? 'var(--dk-amber-fg, #b45309)' : 'var(--dk-muted, #64748b)';
  const summaryBits = [];
  if (high) summaryBits.push(`<span style="color:var(--dk-red-fg, #dc2626);font-weight:700">${high} high</span>`);
  if (med)  summaryBits.push(`<span style="color:var(--dk-amber-fg, #b45309);font-weight:700">${med} med</span>`);
  if (low)  summaryBits.push(`<span style="color:var(--dk-muted, #64748b)">${low} info</span>`);

  const body = collapsed ? '' : `
    <ul style="list-style:none;padding:0;margin:6px 0 0 0;display:flex;flex-direction:column;gap:5px">
      ${insights.map(ins => `
        <li style="font-size:11.5px;line-height:1.45;padding:6px 10px;background:${ins.severity===0?'var(--dk-red-bg, #fef2f2)':ins.severity===1?'var(--dk-amber-bg, #fef3c7)':'var(--dk-raised, #f1f5f9)'};border-radius:8px;display:flex;align-items:flex-start;gap:8px">
          <span style="font-size:14px;line-height:1;flex-shrink:0;margin-top:1px">${ins.icon}</span>
          <span style="flex:1;min-width:0">${ins.html}</span>
        </li>`).join('')}
    </ul>`;

  return `
    <div style="margin-bottom:10px;padding:8px 10px;background:var(--dk-subtle, #f8fafc);border-radius:12px">
      <button onclick="_testCompareToggleInsights()"
              title="${esc(collapsed ? flMsg('ui.tcmp.insights_show_tip', null, "Show all insights") : flMsg('ui.tcmp.insights_hide_tip', null, "Hide insights; they stay computed, you just collapse the panel"))}"
              style="display:flex;align-items:center;gap:8px;width:100%;background:none;border:none;cursor:pointer;font-family:inherit;padding:0;text-align:left">
        <span style="font-size:13px;line-height:1">${collapsed ? '<span class="fl-tri fl-tri-right"></span>' : '<span class="fl-tri fl-tri-down"></span>'}</span>
        <span style="font-size:11.5px;font-weight:700;color:${headerColor};letter-spacing:0.03em;text-transform:uppercase"><span class="fl-info" aria-hidden="true"></span> Insights</span>
        <span style="font-size:11.5px;color:var(--dk-text-3, #475569)">${summaryBits.join(' · ')}</span>
        <span style="flex:1"></span>
      </button>
      ${body}
    </div>`;
}

// ---- saved compares + export (Phase 2D) ---------------------------
// Capture the full Compare workspace state to a named snapshot in
// db.savedCompares so a complex compare configuration can be
// recalled (or shared, via the existing JSON export/import flow)
// without having to rebuild it from scratch.

function _testCompareCurrentState() {
  return {
    mode:         _testCompareMode,
    aggregation:  _testCompareAggregation,
    orientation:  _testCompareOrientation,
    filters:      { ..._testCompareFilters },
    selectionIds: [..._testCompareIds],
  };
}

// Apply a saved snapshot's state without persisting (the snapshot
// itself already lives in db; this only mutates the workspace's
// runtime state and re-renders).
function _testCompareApplyState(state) {
  if (!state || typeof state !== 'object') return;
  if (_TC_MODE_ORDER.includes(state.mode)) _testCompareMode = state.mode;
  if (['latest','mean','median','trend'].includes(state.aggregation)) _testCompareAggregation = state.aggregation;
  if (['params-rows','params-cols'].includes(state.orientation)) _testCompareOrientation = state.orientation;
  if (state.filters && typeof state.filters === 'object') {
    _testCompareFilters = {
      dateRange:     state.filters.dateRange     ?? 'all',
      projectId:     state.filters.projectId     ?? '__any__',
      passFail:      state.filters.passFail      ?? 'any',
      controlSample: state.filters.controlSample ?? 'any',
    };
  }
  _testCompareIds = Array.isArray(state.selectionIds) ? state.selectionIds.slice() : [];
  // Drop ids that no longer exist in the current data (test/sample
  // could've been deleted since the snapshot was saved). Return
  // count of dropped so callers can warn.
  const before = _testCompareIds.length;
  _testCompareIds = _testCompareKeepValidIds();
  return { dropped: before - _testCompareIds.length };
}

// Saved views: the Views menu (js/saved-views.js). Compare's own views keep their settings flat on the view
// ({ id, name, mode, aggregation, orientation, filters, selectionIds }); a shared one travels as { state }.
function _testCompareViewState(s) {
  const out = { mode: s.mode, aggregation: s.aggregation, orientation: s.orientation, filters: { ...(s.filters || {}) }, selectionIds: [...(s.selectionIds || [])] };
  const viz = _tcVizClean(s.viz);
  if (viz) out.viz = viz;
  return out;
}
// Jun, 4 Nov ("Yes, add them"): a view keeps the Visualize chart too: which plot, the parameters and items it is
// narrowed to, the scale. Only these keys, of the right kinds (a shared view is someone else's); views saved before
// have none and leave the chart as it is.
const _TC_VIZ_SCALES = ['linear', 'log', 'normalized'];
function _tcVizClean(v) {
  if (!v || typeof v !== 'object') return null;
  const strs = (a) => (Array.isArray(a) ? a.filter(x => typeof x === 'string' && x.length <= 300).slice(0, 500) : []);
  const out = {};
  if (typeof v.type === 'string' && /^[\w-]{1,40}$/.test(v.type)) out.type = v.type;
  out.paramFilter = strs(v.paramFilter);
  out.itemFilter = strs(v.itemFilter);
  if (_TC_VIZ_SCALES.includes(v.yScale)) out.yScale = v.yScale;
  out.transpose = !!v.transpose;
  out.showValues = !!v.showValues;
  return out;
}
function _tcVizSummary(v) {
  const p = v.type && typeof vizEngine !== 'undefined' && Array.isArray(vizEngine.PLOTS) ? vizEngine.PLOTS.find(x => x.id === v.type) : null;
  const k = (v.paramFilter || []).length;
  return [p ? (p.label || p.name || v.type) : (v.type || 'As now'), k ? `${k} parameter${k === 1 ? '' : 's'}` : 'all parameters', v.yScale && v.yScale !== 'linear' ? v.yScale : ''].filter(Boolean).join(' · ');
}
function _tcVizSnap() {
  try { return _tcVizClean(typeof vizEngine !== 'undefined' && vizEngine.getState ? vizEngine.getState() : null); } catch (_) { return null; }
}
// Back on the chart once the engine has mounted (a frame for the page, one for the panel); a plot this tier can't show
// stays as it is, the rest still applies.
function _tcVizApply(viz) {
  const v = _tcVizClean(viz); if (!v) return;
  const put = () => { try {
    const cur = vizEngine.getState(); if (!cur) return false;
    const { type, ...rest } = v;
    vizEngine.setState(rest);
    if (type && cur.type !== type) {
      const p = (typeof _vizVisiblePlots === 'function' ? _vizVisiblePlots() : []).find(x => x.id === type);
      if (p && !(typeof _vizPlotLocked === 'function' && _vizPlotLocked(p))) _vizSelectPlot(type);
    }
    if (typeof renderTestCompare === 'function') renderTestCompare();   // the table's headers show the narrowed scope
    return true;
  } catch (_) { return false; } };
  setTimeout(() => { if (!put()) setTimeout(put, 400); }, 120);
}
function _testCompareAggLabel(a) {
  return a === 'latest' ? 'Latest test date' : a === 'mean' ? 'Mean ± SD of test-date means' : a === 'median' ? 'Median of test-date means [range]' : 'Trend across test dates';
}
if (typeof flSvRegister === 'function') flSvRegister('compare', {
  label: 'Compare', field: 'state',
  saveSub: flMsg('ui.tcmp.saved_sub', null, "Mode, filters, picks, layout and chart"),
  mine: () => (Array.isArray(db.savedCompares) ? db.savedCompares : (db.savedCompares = [])),
  setMine: (list) => { db.savedCompares = list; },
  read: (v) => _testCompareViewState(v),
  write: (v, st) => Object.assign(v, _testCompareViewState(st)),
  capture: () => {
    const st = _testCompareCurrentState();
    if (!st.selectionIds.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.message.toast.138d8cdcd9", { defaultValue: "Pick at least one item before saving — the snapshot needs a selection to be useful." }) : ('Pick at least one item before saving — the snapshot needs a selection to be useful.'))); return null; }
    return _testCompareViewState({ ...st, viz: _tcVizSnap() });
  },
  // A shared view's picks are ids, kept only when they're in my own data; ones I can't see (deleted, or behind a
  // client wall) are skipped without a word, so the view can't tell me they exist.
  apply: (st, o) => {
    const res = _testCompareApplyState(st);
    if (typeof renderTestCompare === 'function') renderTestCompare();
    if (st && st.viz) _tcVizApply(st.viz);
    if (!o.shared && res && res.dropped > 0) setTimeout(() => toast(flMsg('ui.tcmp.loaded_missing', { name: o.name, n: res.dropped }, "Loaded \"{{name}}\" — but {{n}} item(s) from the snapshot couldn't be found (deleted since save). The rest were restored.")), 100);
  },
  ids: (st) => st.selectionIds || [],
  sub: (st) => { const n = (st.selectionIds || []).length; return `${(_TC_MODES[st.mode] || _TC_MODES.formulations).label} · ${n} item${n === 1 ? '' : 's'}`; },
  // Names from the picks, whole words only (no "…"): what they share said once ("Clarifying vs Kids Shampoo QC
  // (2026-10-01)"), the picks side by side, the project when they share one, the aggregation.
  suggest: (st) => {
    const modeLabel = (_TC_MODES[st.mode] || _TC_MODES.formulations).label;
    // Open records only (SV3): a restricted project's records and name never go into a suggested name.
    const items = _testCompareItems(), labels = flSvOpenIds(st.selectionIds || []).map(id => (items.find(it => it.id === id) || {}).label).filter(Boolean);
    const { names, tail, heads, common } = flSvPickNames(labels);
    const T = tail ? ` (${tail})` : '';
    const proj = st.filters && st.filters.projectId && !String(st.filters.projectId).startsWith('__') ? flSvOpenProjectName(st.filters.projectId) : '';
    const out = [];
    if (common && names.length >= 2 && names.length <= 3) out.push(`${heads.join(' vs ')} ${common}${T}`);
    if (names.length) out.push(flSvListNames(names, 56) + T);
    if (names.length) out.push(`${modeLabel}: ${flSvListNames(names, 44)}`);
    if (proj) out.push(`${proj} — ${modeLabel.toLowerCase()}`);
    if (st.aggregation === 'trend' && names.length) out.push(`${flSvListNames(names, 44)} over time`);
    out.push(`${modeLabel} comparison${T}`);
    return out;
  },
  summary: (st) => {
    const f = st.filters || {};
    const chips = [
      f.dateRange && f.dateRange !== 'all' && `Date: ${f.dateRange}`,
      f.projectId && f.projectId !== '__any__' && `Project: ${f.projectId === '__none__' ? '(none)' : ((db.projects || []).find(p => p.id === f.projectId) || {}).name || '?'}`,
      f.passFail && f.passFail !== 'any' && `Status: ${f.passFail}`,
      f.controlSample && f.controlSample !== 'any' && `Control: ${f.controlSample}`,
    ].filter(Boolean);
    const n = (st.selectionIds || []).length;
    return [['Mode', (_TC_MODES[st.mode] || _TC_MODES.formulations).label], ['Selection', `${n} ${n === 1 ? 'item' : 'items'}`],
      ['Aggregation', _testCompareAggLabel(st.aggregation)], ['Layout', st.orientation === 'params-rows' ? flMsg('ui.tcmp.params_as_rows', null, "Parameters as rows") : flMsg('ui.tcmp.params_as_cols', null, "Parameters as columns")],
      ['Filters', chips.length ? chips.join(' · ') : flMsg('ui.tcmp.no_filters', null, "(no filters)")], ...(st.viz ? [['Chart', _tcVizSummary(st.viz)]] : [])];
  },
});

// ---- Export (CSV + PNG) --------------------------------------------

function _testCompareExportCSV() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a CSV of Compare Results', { records: flRecordsByIds(_tcPickedItems().map(it => it.id)), format: 'CSV' })) return;   // what members can take out (0114); EX1
  // Shared analyze.export gate — the comparison stays visible for Free; taking
  // the DATA out as CSV is Pro. The table-only PNG and Print / PDF stay free;
  // the CHART image (viz-panel PNG, full-report PNG, plot notes) joined the
  // gate 2026-09-12 — see _vizChartOutGate in js/viz/engine.js. Never a no-op.
  if (typeof hasFeature === 'function' && !hasFeature('analyze.export')) {
    if (typeof proUpsell === 'function') proUpsell('analyze.export');
    return;
  }
  const items = _tcPickedItems();
  if (items.length < 1) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.message.toast.c9c7146bfb", { defaultValue: "Pick an item to export." }) : ('Pick an item to export.'))); return; }
  // Build the same parameter union the table builds.
  const paramOrder = flParamOrder(items, _tcParamSortOpt()); const unitOf = new Map();
  items.forEach(it => it.tests.forEach(t => (t.measurements || []).forEach(m => {
    const p = (m.parameter || '').trim();
    if (p && m.unit && !unitOf.has(p)) unitOf.set(p, m.unit);
  })));
  if (!paramOrder.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.message.toast.7d756993d2", { defaultValue: "No measurements in the selected items to export." }) : ('No measurements in the selected items to export.'))); return; }
  // Headers say what the numbers ARE: the unit (cells are bare numbers) and,
  // when items pool several reports, which aggregation produced them.
  const aggTag = _testCompareMode === 'tests' ? '' : ({ latest: 'latest', mean: 'mean', median: 'median', trend: 'latest (trend view)' }[_testCompareAggregation] || _testCompareAggregation);
  const paramHdr = p => withUnit(p, unitOf.get(p));
  // Compute the aggregated cell grid using the same engine the
  // table uses, so the CSV mirrors what's on screen.
  const cellGrid = items.map(it => paramOrder.map(p => _testCompareAggregateCell(it, p)));

  // CSV layout follows the active orientation so exported file
  // matches how the user is looking at the data. Use shared csvCell
  // helper — adds formula-injection guard on top of RFC 4180 escaping.
  const esc = (typeof csvCell === 'function') ? csvCell : (v) => {
    const s = (v == null) ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  let csv;
  if (_testCompareOrientation === 'params-rows') {
    const headerCells = [aggTag ? `Parameter [${aggTag}]` : 'Parameter', ...items.map(it => `${it.label} · ${it.sub1} · ${it.sub2}`)];
    const rows = paramOrder.map((p, pi) =>
      [paramHdr(p), ...items.map((_, ii) => _csvCellValue(cellGrid[ii][pi]))]);
    csv = [headerCells, ...rows].map(r => r.map(esc).join(',')).join('\r\n');
  } else {
    const leftHeader = _tcMode().singular;
    const headerCells = [leftHeader, ...paramOrder.map(p => paramHdr(p) + (aggTag ? ` [${aggTag}]` : ''))];
    const rows = items.map((it, ii) =>
      [`${it.label} · ${it.sub1} · ${it.sub2}`, ...paramOrder.map((_, pi) => _csvCellValue(cellGrid[ii][pi]))]);
    csv = [headerCells, ...rows].map(r => r.map(esc).join(',')).join('\r\n');
  }
  // UTF-8 BOM + CRLF, same convention as exportTableCSV / the batch exports:
  // without the BOM Excel mangles every non-ASCII glyph in the headers
  // ("·", "—", "°C", "µ" → "¬∑", "‚Äî" …).
  const blob = new Blob(['\ufeff' + flTakeCsvMark() + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `compare-${_testCompareMode}-${_dateStamp()}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

// Convert an aggregated cell { html, compareKey } to a plain-text
// CSV value. compareKey is the diff-detection string — for mean
// cells it's like "5.10", for trend cells it's like "↗:5.24",
// for missing cells it's null. Good enough for a first cut; we
// strip the arrow prefix from trend keys.
function _csvCellValue(cell) {
  if (!cell) return '';
  // A cell split by run condition exports every line ("25 °C / 60% RH: 5.94;
  // 40 °C / 75% RH: 6.00"), not only the one the charts plot.
  if (cell.csv != null) return cell.csv;
  if (cell.compareKey == null) return '';
  return String(cell.compareKey).replace(/^[↗↘→]:/, '');
}

function _testCompareExportPNG() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('image', 'a table image', { records: flRecordsByIds(_tcPickedItems().map(it => it.id)), format: 'PNG' })) return;   // what members can take out (0114); EX1
  if (typeof html2canvas !== 'function') {
    toast(flMsg('ui.viz.err_html2canvas', null, "PNG export needs the html2canvas library, which didn't load."));
    return;
  }
  const target = document.getElementById('test-compare-table');
  if (!target) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.message.toast.15ad1d1be0", { defaultValue: "No table to export." }) : ('No table to export.'))); return; }
  // Capture with a 2x scale for retina, white bg (so dark mode doesn't bleed through)
  const opts = {
    backgroundColor: _testDarkMode ? flDk('#1f2937') : '#ffffff',
    scale: 2,
    useCORS: true,
    onclone: (typeof flFlattenBadgesForCapture === 'function') ? flFlattenBadgesForCapture : undefined,
  };
  html2canvas(target, opts).then(c => flBrandCanvas(c, 2, opts.backgroundColor)).then(canvas => {
    canvas.toBlob(blob => {
      if (!blob) { toast(flMsg('ui.viz.err_png_gen', null, "Couldn\'t generate PNG.")); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `compare-${_testCompareMode}-${_dateStamp()}.png`;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    }, 'image/png');
  }).catch(err => {
    console.error('PNG export failed', err);
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.message.toast.56920483bb", { defaultValue: "PNG export failed — see console for details." }) : ('PNG export failed — see console for details.')));
  });
}

function _dateStamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

function _tcAggLabel() {
  return _testCompareMode === 'tests' ? '—'
    : _testCompareAggregation === 'latest' ? 'Latest test date (± SD of its readings; n = test dates)'
    : _testCompareAggregation === 'mean' ? 'Mean ± SD of test-date means (n = test dates)'
    : _testCompareAggregation === 'median' ? 'Median of test-date means, then range (n = test dates)'
    : 'Trend across test dates (n = test dates)';
}
// Branded report (Pro, 0205): the letterhead, these picks and settings, every insight, the chart and the table.
function _testCompareBrandedReport() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a report of Compare Results', { records: flRecordsByIds(_tcPickedItems().map(it => it.id)), format: 'PDF report' })) return;   // what members can take out (0114); EX1
  if (typeof hasFeature === 'function' && !hasFeature('export.brandedReport')) { if (typeof proUpsell === 'function') proUpsell('export.brandedReport'); return; }
  if (_tcPickedItems().length < 1) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.message.toast.500a28058a", { defaultValue: "Pick an item for a report." }) : ('Pick an item for a report.'))); return; }
  flViewReportOpen(_testCompareReportArgs());
}
// What a Compare Results report or print holds: the picks and settings, every insight, the chart and the table.
function _testCompareReportArgs() {
  const items = _tcPickedItems();
  const f = _testCompareFilters;
  const proj = f.projectId === '__any__' ? 'Any' : f.projectId === '__none__' ? 'None' : (db.projects.find(p => p.id === f.projectId)?.name || '—');
  return {
    title: flMsg('ui.tcmp.report_title', null, "Comparison Report"),
    records: flRecordsByIds(items.map(it => it.id)),
    subject: _tcMode().label,
    meta: [
      [flMsg('ui.col.items', null, "Items"), items.map(it => it.label).join(' · ')],
      [flMsg('ui.tcmp.aggregation_word', null, "Aggregation"), _testCompareMode === 'tests' ? '' : _tcAggLabel()],
      [flMsg('ui.tcmp.filters', null, "Filters"), flMsg('ui.tcmp.rpt_filters', { date: f.dateRange, project: proj, status: f.passFail, control: f.controlSample }, "Date: {{date}} · Project: {{project}} · Status: {{status}} · Control: {{control}}")],
    ],
    sections: [
      { title: flMsg('ui.rpt.insights', null, "Insights"), html: flViewReportInsightsHtml(_testCompareGroupCoverage(_testCompareDetectInsights())) },
      { title: flMsg('ui.stab.chart_word', null, "Chart"), html: flViewReportChartHtml('#test-compare-viz-mount') },
      { title: flMsg('ui.tcmp.results_word', null, "Results"), html: (() => { const t = document.createElement('div'); t.className = 'rpt-matrix'; t.innerHTML = _testCompareTableHtml(); return flViewReportCloneHtml(t); })() },
    ],
  };
}

// Print-only report header — hidden on screen via display:none in
// the markup, made visible by @media print CSS. Gives the printed
// PDF context so a recipient can tell what's being compared.
function _testComparePrintHeaderHtml() {
  const items = _tcPickedItems();
  const modeLabel = _tcMode().label;
  const f = _testCompareFilters;
  const proj = (f.projectId === '__any__') ? 'any' :
               (f.projectId === '__none__') ? '(none)' :
               (db.projects.find(p => p.id === f.projectId)?.name || '?');
  const aggLabel = _tcAggLabel();
  const today = new Date().toLocaleString();
  const itemNames = items.slice(0, 8).map(it => esc(it.label)).join(' · ');
  const more = items.length > 8 ? ` + ${items.length - 8} more` : '';
  return `
    <h1 style="font-size:22px;margin:0 0 6px 0;color:var(--dk-text, #0f172a)"><span class="fl-compare" aria-hidden="true"></span> ${flMsg('ui.compare.title', null, "Compare Results")} — ${esc(modeLabel)}</h1>
    <div class="summary" style="font-size:12px;color:var(--dk-text-3, #475569);line-height:1.6">
      <div><strong>${flMsg('ui.tcmp.generated_lbl', null, "Generated:")}</strong> ${esc(today)}</div>
      <div><strong>${flMsg('ui.tcmp.mode_lbl', null, "Mode:")}</strong> ${esc(modeLabel)} &nbsp;·&nbsp; <strong>${flMsg('ui.tcmp.selected_lbl', null, "Selected:")}</strong> ${items.length} ${flMsg('ui.tcmp.noun_item', null, "item")}${items.length===1?'':'s'} &nbsp;·&nbsp; <strong>${flMsg('ui.tcmp.aggregation_lbl', null, "Aggregation:")}</strong> ${esc(aggLabel)} &nbsp;·&nbsp; <strong>${flMsg('ui.tcmp.layout_lbl', null, "Layout:")}</strong> ${esc(_testCompareOrientation === 'params-rows' ? flMsg('ui.tcmp.params_as_rows', null, "Parameters as rows") : flMsg('ui.tcmp.params_as_cols', null, "Parameters as columns"))}</div>
      <div><strong>${flMsg('ui.tcmp.filters_lbl', null, "Filters:")}</strong> ${flMsg('ui.tcmp.rpt_filters', { date: f.dateRange, project: proj, status: f.passFail, control: f.controlSample }, "Date: {{date}} · Project: {{project}} · Status: {{status}} · Control: {{control}}")}</div>
      <div style="margin-top:4px"><strong>${flMsg('ui.col.items', null, "Items")}:</strong> ${itemNames}${esc(more)}</div>
    </div>
    <hr style="margin:12px 0;border:0;border-top:1px solid #ccc">`;
}

// ⎙ Print / PDF — opens the browser print dialog with @media print
// CSS that hides nav, sidebar, controls, picker — leaving only the
// report (selected chips + insights + table + viz). Save as PDF from
// the browser's print dialog.
function _testCompareExportPDF() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a print of Compare Results', { records: flRecordsByIds(_tcPickedItems().map(it => it.id)), format: 'print' })) return;   // what members can take out (0114); EX1
  if (_tcPickedItems().length < 1) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.message.toast.1c9c927a55", { defaultValue: "Pick an item to print." }) : ('Pick an item to print.'))); return; }
  // The branded report's content without the letterhead, from a hidden frame: the screen stays as it is (29 Nov).
  flPlainPrint(Object.assign(_testCompareReportArgs(), { title: 'Compare Results' }));
}

// 🖼 PNG (full snapshot) — captures the comparison report area
// (table card + viz panel) rather than just the table. Uses
// html2canvas with an ignoreElements callback to skip the picker /
// controls / smart picks even though they sit in the same workspace.
function _testCompareExportFullPNG() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('image', 'a Compare Results image', { records: flRecordsByIds(_tcPickedItems().map(it => it.id)), format: 'PNG' })) return;   // what members can take out (0114); EX1
  // The full-report image embeds the visualization, so it sits behind the same
  // chart-output gate as the viz panel's own PNG (else that gate is one click
  // away from a bypass). Table-only PNG stays free.
  if (typeof hasFeature === 'function' && !hasFeature('analyze.export')) {
    if (typeof proUpsell === 'function') proUpsell('analyze.export');
    return;
  }
  if (typeof html2canvas !== 'function') {
    toast(flMsg('ui.viz.err_html2canvas', null, "PNG export needs the html2canvas library, which didn't load."));
    return;
  }
  const target = document.getElementById('test-compare-workspace');
  if (!target) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.message.toast.3392b8f8b2", { defaultValue: "No workspace to capture." }) : ('No workspace to capture.'))); return; }
  const dark = typeof _testDarkMode !== 'undefined' && _testDarkMode;
  html2canvas(target, {
    backgroundColor: dark ? flDk('#0f172a') : '#ffffff',
    scale: 2,
    useCORS: true,
    onclone: (typeof flFlattenBadgesForCapture === 'function') ? flFlattenBadgesForCapture : undefined,
    ignoreElements: (el) => {
      if (!el || !el.matches) return false;
      // Skip the picker, the resize handle, and the controls/Smart
      // Picks chrome — we want a clean report image, not the
      // selection UI.
      return el.matches('#test-compare-picker-card, .test-compare-resizer, [data-tc-modebar], [data-tc-controls], [data-tc-suggestions]');
    },
  }).then(c => flBrandCanvas(c, 2, dark ? flDk('#0f172a') : '#ffffff')).then(canvas => {
    canvas.toBlob(blob => {
      if (!blob) { toast(flMsg('ui.viz.err_png_gen', null, "Couldn\'t generate PNG.")); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `compare-${_testCompareMode}-full-${_dateStamp()}.png`;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    }, 'image/png');
  }).catch(err => {
    console.error('Full PNG export failed', err);
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.message.toast.232a814978", { defaultValue: "Full snapshot PNG export failed — see console." }) : ('Full snapshot PNG export failed — see console.')));
  });
}

// ---- Topbar (factored out so save/load can refresh just the actions) ----

function _testCompareTopbarHtml() {
  // Hand-offs lead the bar, as on Stability (build 28z). They sat in the mode
  // row, which scrolls away with the page, so Jun couldn't find "Recipes".
  // Since 29s every Analyze bar reads Open in ▾ · Views ▾ · Export ▾ · Ask AI:
  // the hand-offs share one menu, so at laptop widths Views and Export stay out
  // of ⋯ (the overflow folds from the right).
  return `
    ${flOpenInHtml('tc-open-dd', [
      `<div id="tc-open-picks">${_tcOpenPicksItem()}</div>`,
      flMenuItemHtml({ onclick: '_tcOpenInStability()', label: flMsg('ui.stab.title', null, "Stability & Trends"), sep: true, sub: flMsg('ui.tcmp.openin_sub', null, "These picks over time, with the Date filter") }),
      flMenuItemHtml({ onclick: '_tcOpenRecipes()', label: flMsg('ui.tcmp.formula_compare', null, "Formula Compare"), sep: true, sub: flMsg('ui.tcmp.recipes_sub', null, "The recipes behind these picks, side by side") }),
      typeof scForAnalyze === 'function' ? flMenuItemHtml({ onclick: 'openSpecChangeModal(scForCompare())', label: flMsg('ui.test.change_spec', null, "Change spec…"), sep: true,
        pro: (typeof hasFeature === 'function' && !hasFeature('tests.specAnalyze')) ? flMsg('ui.tcmp.spec_pro', null, "Change spec from Analyze is a Pro feature") : false, sub: flMsg('ui.tcmp.spec_sub', null, "On the test reports behind these picks") }) : '',
    ].join(''), flMsg('ui.tcmp.openin_tip', null, "These picks in another view: over time in Stability, their recipes, or a spec to change on their reports"))}
    ${typeof flSvTriggerHtml === 'function' ? flSvTriggerHtml('compare', { tip: flMsg('ui.tcmp.saved_views_tip', null, "Save these picks, filters and layout under a name, load one, or share it with the workspace") }) : ''}
    <button type="button" class="btn btn-secondary btn-sm" aria-haspopup="true" aria-expanded="false" onclick="flMenuToggle('test-compare-export-dd', event)"><img class="dl-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> ${flMsg('ui.find.export', null, "Export")} <span class="fl-dd-chev fl-menu-chev" aria-hidden="true"></span></button>
    <div id="test-compare-export-dd" class="fl-menu tc-dropdown">
      ${(() => { const locked = (typeof hasFeature === 'function') && !hasFeature('analyze.export'); return [
        flMenuItemHtml({ onclick: '_testCompareExportCSV()', icon: '<img class="emoji-icon-sm" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt=""> ', label: flMsg('ui.toolbar.csv', null, "CSV"), pro: locked ? flMsg('ui.tcmp.csv_pro', null, "CSV export is a Pro feature — the comparison is free") : false }),
        flMenuItemHtml({ onclick: '_testCompareExportPNG()', icon: '<img class="emoji-icon-sm" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> ', label: flMsg('ui.tcmp.png_table_label', null, "PNG of the table"), sep: true }),
        flMenuItemHtml({ onclick: '_testCompareExportFullPNG()', icon: '<img class="emoji-icon-sm" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> ', label: flMsg('ui.tcmp.png_page_label', null, "PNG of the page"), sep: true, pro: locked ? flMsg('ui.tcmp.png_page_pro', null, "The full-report image includes the chart — a Pro feature. The table-only PNG is free") : false }),
        flMenuItemHtml({ onclick: '_testCompareBrandedReport()', icon: '<img class="emoji-icon-sm" src="icns-svg/actions/report.svg?v=2a4ccf44a0" alt=""> ', label: flMsg('ui.stab.branded_report', null, "Branded report"), tag: 'PDF', sep: true, pro: (typeof hasFeature === 'function' && !hasFeature('export.brandedReport')) ? flMsg('ui.tcmp.branded_pro', null, "A branded report is a Pro feature. Print / PDF is free") : false, sub: flMsg('ui.tcmp.branded_sub', null, "Your logo, the picks, insights, chart and table") }),
        flMenuItemHtml({ onclick: '_testCompareExportPDF()', icon: '<img class="emoji-icon-sm" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> ', label: flMsg('ui.ppiv.print_btn', null, "Print / PDF"), sep: true }),
      ].join(''); })()}
    </div>
  `;
}


// Tiny dropdown toggle helper. Closes any other open .tc-dropdown,
// then toggles the target. Installs a one-shot outside-click closer
// when opening so users can dismiss by clicking anywhere else.
// Legacy name — every dropdown now goes through the universal controller in
// js/dropdown.js (portaled to <body>, viewport-aware, one open at a time).
function _testCompareToggleDropdown(id, evt) {
  if (typeof flMenuToggle === 'function') flMenuToggle(id, evt);
}

// ---- workspace controls (mode + filters + aggregation) --------------

// Mode color palette — kept in sync with sidebar concepts. Reused
// both by the mode pills and by the colored accent strip on top of
// the picker + table cards, so the active granularity has a stable
// visual identity throughout the workspace.
// A single accent for the whole Compare view — the app primary. (Modes were
// previously colour-coded blue/green/purple; the buttons now read as standard
// monochrome toggles, consistent with the rest of the app.)
function _testCompareModeColor(_mode) {
  return '#2563eb'; // --primary
}

// Monochrome icons matching the left-nav SVGs for each entity (same source as
// the sidebar — one mental model). brightness(0) flattens each glyph to a
// single tone: white on an active (filled) button, muted slate on an inactive
// (white) button.
function _testCompareModeIconHtml(mode, isOn) {
  const src = _tcMode(mode).icon;
  const filter = isOn ? 'brightness(0) invert(1)' : 'brightness(0) opacity(0.55)';
  return `<img src="${src}" alt="" style="width:14px;height:14px;vertical-align:-2px;filter:${filter}">`;
}

// "Ask AI" button for the Testing Compare view — Pro-gated (ai.analysis),
// matching the Formulations → Analyze → Compare button.
function _testCompareAskAiBtnHtml() {
  // Size to match the Tests/Samples/Formulations mode buttons next to it
  // (padding:6px 12px;font-size:12px) rather than the shorter btn-sm. Keep the
  // purple btn-ai identity in BOTH states — the locked variant just adds the
  // lock glyph (an AI feature should still read as AI even when Pro-gated).
  const aiSize = 'padding:6px 12px;font-size:12px;line-height:1.2';
  if (typeof hasFeature === 'function' && !hasFeature('ai.analysis')) {
    return `<button class="btn btn-ai" onclick="proUpsell('ai.analysis')" data-tip="AI summary of this comparison is a Pro feature" style="${aiSize}">${flMsg('ui.ai.ask', null, "Ask AI")} <span class="fl-pro" aria-hidden="true"></span></button>`;
  }
  return `<button class="btn btn-ai" onclick="testCompareAskAI()" data-tip="Summarize these results: pass/fail patterns, out-of-spec parameters, trends" style="${aiSize}">${flMsg('ui.ai.ask_prompt', null, "✦ Ask AI")}</button>`;
}

// Open the AI assistant pre-loaded with a summary prompt for the selected
// test-comparison items. The assistant already sees the test data via
// buildDbContext, so the prompt just names what's being compared + the angle.
// What the AI sees of THIS workspace (gemini.js → "Current screen"). The
// assistant's global context lists test reports up to a cap, so a selection made
// here is not guaranteed to be in it and the assistant knew nothing about the
// grain, aggregation, or which parameters differ. This describes the on-screen
// comparison the way the DOE Matrix / Batch Analysis summaries do: the selected
// items, the aggregation, the chart focus (row/column clicks), and the computed
// cell grid with the differing parameters flagged — so "these", "the outlier",
// "which one is out of spec" ground in what the user is looking at.
function _testCompareAiSummary() {
  const items = _tcPickedItems();
  const mode = _tcMode();
  const lines = [];
  if (!items.length) {
    lines.push(`The user is on Compare Results (grain: ${mode.label.toLowerCase()}) with nothing selected yet.`);
    return lines;
  }
  const agg = _testCompareMode === 'tests' ? 'each report as-is, replicate readings averaged' : ({ latest: 'latest test date per item', mean: 'mean of test-date means', median: 'median of test-date means', trend: 'trend across test dates (latest + direction)' }[_testCompareAggregation] || _testCompareAggregation) + '; every reading taken on one date is averaged into that date, and each run condition (e.g. 25 °C vs 40 °C storage) is a separate line, never averaged together';
  lines.push(`The user is on Compare Results comparing ${items.length} ${mode.aiNoun} side by side (aggregation: ${agg}).`);
  lines.push('Selected: ' + items.slice(0, 12).map(it => { const b = [it.label]; if (it.sub1 && it.sub1 !== '—') b.push(it.sub1); return b.join(' · '); }).join('; ') + (items.length > 12 ? ` (+${items.length - 12} more)` : ''));
  // Chart focus: row / column header clicks narrow the plot to a subset.
  const vs = (typeof _vizState !== 'undefined' && _vizState) ? _vizState : null;
  const fItems = vs && Array.isArray(vs.itemFilter) ? vs.itemFilter.filter(id => items.some(it => it.id === id)) : [];
  const fParams = vs && Array.isArray(vs.paramFilter) ? vs.paramFilter : [];
  if (fItems.length) lines.push('Chart focused on: ' + fItems.map(id => (items.find(it => it.id === id) || {}).label).filter(Boolean).join(', ') + '.');
  if (fParams.length) lines.push('Chart focused on parameter(s): ' + fParams.join(', ') + '.');
  // Computed grid, same cells as the table.
  const paramOrder = flParamOrder(items, _tcParamSortOpt());
  const CAP_P = 30;
  const strip = h => String(h || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  const differing = [];
  paramOrder.slice(0, CAP_P).forEach(p => {
    const cells = items.map(it => _testCompareAggregateCell(it, p));
    const differs = _tcKeysDiffer(cells.map(c => c.compareKey));
    if (differs) differing.push(p);
    lines.push(`- ${p}: ` + items.map((it, i) => `${it.label} = ${strip(cells[i].html) || '—'}`).join(' | ') + (differs ? '  [differs]' : ''));
  });
  if (paramOrder.length > CAP_P) lines.push(`… and ${paramOrder.length - CAP_P} more parameters (see the table).`);
  lines.push(differing.length ? `Parameters that differ across the selection: ${differing.join(', ')}.` : 'No parameter differs across the selection at this aggregation.');
  lines.push('When the user asks about "these", "this comparison", "the outlier" or "which one fails", answer from the grid above — name the item and the parameter, quote the value, and say whether it is in or out of spec where the cell says so.');
  return lines;
}

function testCompareAskAI() {
  if (typeof hasFeature === 'function' && !hasFeature('ai.analysis')) { if (typeof proUpsell === 'function') proUpsell('ai.analysis'); return; }
  const sel = _tcPickedItems();
  if (sel.length < 2) { if (typeof toast === 'function') toast(flMsg('ui.tcmp.ask_ai_select', { noun: _tcMode().aiNoun }, "Select at least 2 {{noun}} to ask AI.")); return; }
  if (typeof getGeminiKey === 'function' && !getGeminiKey()) {
    if (typeof promptGeminiKey === 'function') promptGeminiKey();
    else if (typeof toast === 'function') toast(flMsg('ui.stab.ai_key_toast', null, "Set an AI key first. Open the AI assistant and click the settings icon."));
    return;
  }
  const noun = _tcMode().aiNoun;
  const list = sel.slice(0, 20).map(it => {
    const bits = [it.label]; if (it.sub1 && it.sub1 !== '—') bits.push(it.sub1); if (it.status) bits.push(it.status);
    return bits.join(' · ');
  }).join('; ');
  const more = sel.length > 20 ? ` (+${sel.length - 20} more)` : '';
  const prompt = `Summarize this comparison of ${sel.length} ${noun} from the Compare Results view: ${list}${more}. ` +
    `Highlight pass/fail patterns, which are out of spec and on which parameters, any trend or drift over time, and the most notable differences between them. Use the "Current screen" comparison grid in your context (it is exactly what is on my screen, at the current aggregation) as the primary source, and look up the test reports for detail.`;
  if (typeof openAiDrawer === 'function') openAiDrawer();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const inp = document.getElementById('gemini-input');
    if (!inp) { if (typeof toast === 'function') toast(flMsg('ui.stab.ai_unavailable', null, "AI assistant unavailable.")); return; }
    inp.value = prompt;
    if (typeof handleGeminiSearch === 'function') handleGeminiSearch();
  }));
}

// What the last jump in changed, stated once, under the mode bar.
//
// Two things a seed does silently: it reseeds ONE mode (so every other mode's
// picks are now leftovers from an earlier task — the "why are last week's
// samples still selected?" surprise), and it resets the four filters. Asking
// beforehand would interrupt a one-click action, and "keep my filters" would
// recreate the silent id-dropping the reset prevents. So land correct, then
// disclose, with a one-click undo on each line and nothing shown at all when
// there is nothing to report — the common case.
function _tcJumpNoticeHtml() {
  const rows = [];
  if (_tcBucketGen[_testCompareMode] < _tcSeedGen && _testCompareIds.length) {
    const noun = _tcMode().noun;
    rows.push(`<span><strong>${_testCompareIds.length} ${esc(noun)}</strong> picked before this comparison was opened.</span>
      <button type="button" class="btn btn-secondary btn-sm" onclick="_tcClearStalePicks()">Clear them</button>`);
  }
  if (_tcClearedFilters) {
    const was = [
      _tcClearedFilters.dateRange !== 'all' && `Date: ${_tcClearedFilters.dateRange}`,
      _tcClearedFilters.projectId !== '__any__' && `Project: ${_tcClearedFilters.projectId === '__none__' ? '(none)' : ((db.projects || []).find(p => p.id === _tcClearedFilters.projectId) || {}).name || '?'}`,
      _tcClearedFilters.passFail !== 'any' && `Status: ${_tcClearedFilters.passFail}`,
      _tcClearedFilters.controlSample !== 'any' && `Control: ${_tcClearedFilters.controlSample}`,
    ].filter(Boolean).join(' · ');
    // Deliberately not claiming the filter WOULD have hidden something: when the
    // seed came from an n=N chip its ids were themselves drawn from the filtered
    // pool, so the filter is compatible with them. The cost, when there is one,
    // is reported by the action.
    rows.push(`<span>Filters cleared for this comparison <span style="color:var(--dk-amber-fg, #92400e)">(${esc(was)})</span>.</span>
      <button type="button" class="btn btn-secondary btn-sm" onclick="_tcReapplyClearedFilters()">Reapply</button>`);
  }
  if (!rows.length) return '';
  return `<div data-tc-jumpnotice class="fl-note warn" style="flex-direction:column;align-items:stretch;gap:4px">
    ${rows.map(r => `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">${r}</div>`).join('')}
  </div>`;
}
// Drop the leftover picks for this mode and start fresh.
function _tcClearStalePicks() {
  _testCompareClear();
}
// Put the cleared filters back, and say what they cost: the whole reason the
// seed dropped them is that a filter can exclude seeded items, so the count is
// the honest part of the offer.
function _tcReapplyClearedFilters() {
  if (!_tcClearedFilters) return;
  const before = _testCompareIds.length;
  _testCompareFilters = { ..._tcClearedFilters };
  _tcClearedFilters = null;
  const kept = _testCompareKeepValidIds().length;
  if (typeof toast === 'function') {
    toast(kept < before
      ? flMsg('ui.tcmp.filters_reapplied_dropped', { dropped: before - kept, before: before, noun: _tcMode().noun }, "Filters reapplied. {{dropped}} of {{before}} {{noun}} fall outside them and are no longer shown.")
      : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.testing-compare.message.toast.dcf86466ba", { defaultValue: "Filters reapplied." }) : ('Filters reapplied.')));
  }
  _testCompareRefreshPage();
}

// Compare mode (Tests / Samples / Batches / Formulas): the page-level pick-one
// that decides what the picker, table and charts compare. A bare segmented
// control (.fl-seg-group), never inside the filter box, and still shown when
// the controls are hidden.
function _testCompareModeBarHtml() {
  const seg = _TC_MODE_DISPLAY.map(m => {
    const on = _testCompareMode === m;
    return `<button type="button" class="fl-seg${on ? ' on' : ''}" aria-pressed="${on}" onclick="_testCompareSetMode('${m}')" title="${esc(_TC_MODES[m].title)}" style="display:inline-flex;align-items:center;gap:6px">${_testCompareModeIconHtml(m, on)}<span>${_TC_MODES[m].label}</span></button>`;
  }).join('');
  return `<div data-tc-modebar style="display:flex;align-items:center;gap:8px 10px;flex-wrap:wrap">
      <span style="font-size:12px;color:var(--dk-muted, #64748b);font-weight:600">${flMsg('ui.test.compare', null, "Compare")}</span>
      <span class="fl-seg-group" role="group" aria-label="${flMsg('ui.test.compare', null, "Compare")}">${seg}</span>
      ${_testCompareAskAiBtnHtml()}
    </div>`;
}

function _testCompareControlsHtml() {
  const mode = _testCompareMode;

  // Filter dropdowns. width:auto overrides the global `select{width:100%}` rule
  // so these sit INLINE and wrap naturally (a few per row) instead of each
  // taking a full-width row — the compact layout the flex container intends.
  // A filter off its default (the first option) is marked .is-set (14k), so a
  // narrowing left from another task reads at a glance.
  const select = (id, value, options, onchange) => `
    <select data-fl-form-dd="asis" onchange="${onchange}"${options.length && value !== options[0].value ? ' class="is-set"' : ''} style="width:auto;max-width:220px;padding:5px 8px;border:1px solid var(--border);border-radius:6px;font-size:12px;background:var(--dk-surface, #fff);color:var(--dk-text-2, #334155);cursor:pointer">
      ${options.map(o => `<option value="${esc(o.value)}" ${o.value===value?'selected':''}>${esc(o.label)}</option>`).join('')}
    </select>`;

  const projectOpts = [
    { value: '__any__',  label: flMsg('ui.tcmp.project_any', null, "Project: any") },
    { value: '__none__', label: flMsg('ui.tcmp.project_none', null, "Project: (none)") },
    ...flSortByLabel(db.projects || [], 'name').map(p => ({ value: p.id, label: flMsg('ui.tcmp.project_prefix', null, "Project: ") + p.name })),
  ];
  const dateOpts = [
    { value: 'all', label: flMsg('ui.stab.date_all', null, "Date: all") },
    { value: '7d',  label: flMsg('ui.tcmp.date_7d', null, "Date: last 7 d") },
    { value: '30d', label: flMsg('ui.stab.date_30d', null, "Date: last 30 d") },
    { value: '90d', label: flMsg('ui.stab.date_90d', null, "Date: last 90 d") },
  ];
  const passFailOpts = [
    { value: 'any',         label: flMsg('ui.tcmp.status_any', null, "Status: any") },
    { value: 'pass',        label: flMsg('ui.tcmp.status_all_pass', null, "Status: all pass") },
    { value: 'fail',        label: flMsg('ui.tcmp.status_any_fail', null, "Status: any fail") },
    { value: 'has-failure', label: flMsg('ui.tcmp.status_has_failure', null, "Status: ≥1 failing measurement") },
  ];
  // A toggle row (Jun, 21 Nov): three fixed, short choices. Was a select ("Control: any / only / exclude").
  const ctrlCur = _testCompareFilters.controlSample || 'any';
  const ctrlSeg = `<span style="font-size:11.5px;color:var(--dk-muted, #64748b)">${flMsg('ui.tcmp.control', null, "Control")}</span><span class="fl-seg-group sm" role="group" aria-label="${flMsg('ui.tcmp.control_samples', null, "Control samples")}">${[['any', flMsg('ui.tcmp.ctrl_any', null, "Any")], ['include', flMsg('ui.tcmp.ctrl_only', null, "Only")], ['exclude', flMsg('ui.tcmp.ctrl_exclude', null, "Exclude")]].map(([v, label]) =>
    `<button type="button" class="fl-seg${v === ctrlCur ? ' on' : ''}" aria-pressed="${v === ctrlCur}" onclick="flSegPick(this);_testCompareSetFilter('controlSample', '${v}')">${label}</button>`).join('')}</span>`;

  const hideBtn = `
    <button type="button" class="btn btn-secondary btn-sm" style="flex-shrink:0" onclick="_testCompareToggleControlsCollapsed()">
      <span class="fl-tri fl-tri-up"></span> ${flMsg('ui.stab.hide_controls', null, "Hide controls")}
    </button>`;

  // One row: the four filters, Hide controls far right. How cells are drawn
  // (Cell value, Parameters as) moved into the Comparison Table header, the
  // card they change (build 29f, _tcTableDisplayCtlHtml). The Compare mode is
  // NOT in here: it switches the whole workspace, so it sits above as a bare
  // segmented control (_testCompareModeBarHtml).
  return `
    <div data-tc-controls class="fl-ctlbar" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
      <span class="fl-ctlbar-title">${flMsg('ui.tcmp.filters', null, "Filters")}</span>
      ${select('tc-date',     _testCompareFilters.dateRange,     dateOpts,     "_testCompareSetFilter('dateRange', this.value)")}
      ${select('tc-project',  _testCompareFilters.projectId,     projectOpts,  "_testCompareSetFilter('projectId', this.value)")}
      ${select('tc-passfail', _testCompareFilters.passFail,      passFailOpts, "_testCompareSetFilter('passFail', this.value)")}
      ${ctrlSeg}
      <span style="flex:1;min-width:12px"></span>
      ${hideBtn}
    </div>`;
}

// How the comparison table draws its cells, in the table card's own header
// (house rule: a nested pick-one lives in the header of the card it affects).
// Both are pick-one → compact segmented toggles; the in-place updaters
// (_testCompareUpdateAggregationButtons / …Orientation…) find them by data-tc-*.
function _tcTableDisplayCtlHtml() {
  const segBtn = (attr, cur, setFn) => (val, label, title) => {
    const on = cur === val;
    return `<button class="fl-seg${on ? ' on' : ''}" ${attr}="${val}" aria-pressed="${on}" onclick="${setFn}('${val}')" data-tip="${esc(title)}">${label}</button>`;
  };
  const aggBtn    = segBtn('data-tc-agg',    _testCompareAggregation, '_testCompareSetAggregation');
  const orientBtn = segBtn('data-tc-orient', _testCompareOrientation, '_testCompareSetOrientation');
  const sortBtn   = segBtn('data-tc-psort',  _testCompareParamSort,  '_testCompareSetParamSort');
  const itemBtn   = segBtn('data-tc-isort',  _testCompareItemSort,   '_testCompareSetItemSort');
  const lbl = t => `<span style="font-size:10.5px;font-weight:600;color:var(--dk-faint, #94a3b8);text-transform:uppercase;letter-spacing:.04em">${t}</span>`;
  // Aggregation only means something where a cell rolls up several tests.
  const agg = _testCompareMode === 'tests' ? '' : `
    <span style="display:inline-flex;align-items:center;gap:5px">${lbl(flMsg('ui.tcmp.cell', null, "Cell"))}
      <span class="fl-seg-group sm" role="group" aria-label="${flMsg('ui.tcmp.agg_aria', null, "Aggregate each cell")}">
        ${aggBtn('latest', flMsg('ui.col.latest', null, "Latest"), flMsg('ui.tcmp.agg_latest_tip', null, "Most recent test. Non-numeric parameters always show this"))}
        ${aggBtn('mean',   flMsg('ui.viz.plot_errorbars', null, "Mean ± σ"), flMsg('ui.tcmp.agg_mean_tip', null, "Mean with sample standard deviation"))}
        ${aggBtn('median', flMsg('ui.ta.foot_median', null, "Median"), flMsg('ui.tcmp.agg_median_tip', null, "Median with its min–max range"))}
        ${aggBtn('trend',  'Trend <span class="fl-ar fl-ar-ne"></span><span class="fl-ar fl-ar-se"></span>', flMsg('ui.tcmp.agg_trend_tip', null, "Latest value, arrow vs the first test"))}
      </span>
    </span>`;
  return `${agg}
    <span style="display:inline-flex;align-items:center;gap:5px">${lbl(flMsg('ui.tcmp.params_as', null, "Parameters as"))}
      <span class="fl-seg-group sm" role="group" aria-label="${flMsg('ui.tcmp.params_as', null, "Parameters as")}">
        ${orientBtn('params-rows', 'Rows', flMsg('ui.tcmp.orient_rows_tip', null, "Items as columns. Best for many parameters"))}
        ${orientBtn('params-cols', 'Columns', flMsg('ui.tcmp.orient_cols_tip', null, "Items as rows, like a CoA. Best for many items"))}
      </span>
    </span>
    <span style="display:inline-flex;align-items:center;gap:5px">${lbl('Items')}
      <span class="fl-seg-group sm" role="group" aria-label="${flMsg('ui.tcmp.item_order', null, "Item order")}">
        ${itemBtn('newest', 'Newest', flMsg('ui.tcmp.isort_newest_tip', null, "Newest test first, as in the picker"))}
        ${itemBtn('az',     'A–Z',    flMsg('ui.tcmp.isort_az_tip', null, "By name, numbers in order (#2 before #10). The chart follows"))}
      </span>
    </span>
    <span style="display:inline-flex;align-items:center;gap:5px">${lbl(flMsg('ui.tcmp.order', null, "Order"))}
      <span class="fl-seg-group sm" role="group" aria-label="${flMsg('ui.tcmp.param_order_tip', null, "Parameter order within each type")}">
        ${sortBtn('method', 'Method', flMsg('ui.tcmp.psort_method_tip', null, "Within each type, the order of the test panel the results came from"))}
        ${sortBtn('az',     'A–Z',    flMsg('ui.tcmp.psort_az_tip', null, "Within each type, by parameter name"))}
      </span>
    </span>`;
}

function _testCompareToggle(id, on) {
  if (on) {
    if (!_testCompareIds.includes(id)) _testCompareIds.push(id);
  } else {
    _testCompareIds = _testCompareIds.filter(x => x !== id);
  }
  // Touched by hand → these are this comparison's picks, not leftovers.
  _tcBucketGen[_testCompareMode] = _tcSeedGen;
  // Update count + checkbox highlight in the picker (only meaningful
  // when the picker is expanded; harmless otherwise)
  const cnt = document.getElementById('test-compare-count');
  if (cnt) cnt.textContent = _testCompareIds.length;
  // The "N selected · table hidden" note isn't re-rendered on a pick either.
  const hid = document.getElementById('test-compare-hidden-count');
  if (hid) hid.textContent = _testCompareIds.length;
  // Nor the summary that stands in for the hidden controls (52b: it said "0 selected" with three picked).
  const sum = document.getElementById('test-compare-summary-count');
  if (sum) sum.textContent = _testCompareIds.length;
  // Roll-up chips track the live selection (counts + the row's presence), so
  // rebuild them here — the picker header isn't otherwise re-rendered on a pick.
  _tcRefreshRollUpRow();
  _tcRefreshOpenPicks();   // Open in's first row follows the picks (51c)
  document.querySelectorAll('#test-compare-list label').forEach(lbl => {
    const cb = lbl.querySelector('input[type="checkbox"]');
    if (!cb) return;
    // When the user removes a chip via the selected-strip, the
    // checkbox state is stale — sync it before recomputing the bg.
    const itemId = cb.getAttribute('onchange')?.match(/_testCompareToggle\('([^']+)'/)?.[1];
    if (itemId === id) cb.checked = on;
    lbl.style.background = cb.checked ? 'var(--dk-blue-bg, #eff6ff)' : '';
  });
  // Re-render the insights panel, selected-items strip, and the
  // comparison table in one pass so they stay synchronized.
  const insightsWrap = document.getElementById('test-compare-insights-wrap');
  if (insightsWrap) insightsWrap.innerHTML = _testCompareInsightsHtml();
  const strip = document.getElementById('test-compare-strip-wrap');
  if (strip) strip.innerHTML = _testCompareSelectedStripHtml();
  _tcRerenderTablePreservingScroll();
  // Keep the viz plot in lockstep with the selection.
  if (typeof vizEngine !== 'undefined' && vizEngine.refreshPlot) vizEngine.refreshPlot();
  // If picker is currently collapsed, also refresh the count badge
  // on the collapsed rail.
  if (_testComparePickerCollapsed) {
    _testCompareRefreshPage();
  }
}

function _testCompareClear() {
  _testCompareIds = [];
  _testCompareIdsByMode[_testCompareMode] = [];   // keep the bucket in sync with the clear
  _tcBucketGen[_testCompareMode] = _tcSeedGen;
  _testCompareRefreshPage();
}

// ---- table + aggregation -------------------------------------------

function _testCompareTableHtml() {
  const items = _tcPickedItems();
  const itemNoun = _tcMode().noun;

  if (items.length < 1) {
    // One is enough (Jun, 1 Nov): its results on their own, and the plots that compare say what they need.
    const ask = flMsg('ui.tcmp.pick_left', { noun: esc(itemNoun) }, "Pick <strong>{{noun}}</strong> on the left: one for its results, more to see them side by side.");
    return `<div id="tc-need-more" style="padding:60px 20px;text-align:center;color:var(--dk-faint, #94a3b8);font-size:13px;border:1px dashed var(--border);border-radius:12px;background:var(--dk-subtle, #f8fafc)">
      <div style="font-size:32px;margin-bottom:8px"><span class="fl-compare" aria-hidden="true"></span></div>
      ${ask}
    </div>`;
  }

  // Union of parameter names across all tests in all items, grouped by
  // measurement type (numbers, curves, distributions, ranked scales, text) and
  // in order of first appearance within each group (13e).
  const paramGroups = flParamGroups(items, _tcParamSortOpt());
  const paramOrder = paramGroups.flatMap(g => g.params);
  if (!paramOrder.length) {
    return `<div style="padding:40px;text-align:center;color:var(--dk-faint, #94a3b8);font-size:13px">${flMsg('ui.tcmp.no_meas_selected', { noun: esc(itemNoun) }, "No measurements in the selected {{noun}}.")}</div>`;
  }

  // Compute the full cell grid once: cellGrid[itemIdx][paramIdx] = { html, compareKey }.
  // Then derive per-parameter diff flags, which are orientation-independent
  // (a parameter "differs across items" regardless of which axis we draw it on).
  const cellGrid = items.map(it => paramOrder.map(p => _testCompareAggregateCell(it, p)));
  const rawDiff = paramOrder.map((_, pi) => _tcKeysDiffer(cellGrid.map(row => row[pi].compareKey)));
  const diffCount = rawDiff.filter(Boolean).length;
  // When most parameters differ (unrelated products side by side) the yellow
  // carries no signal, so the table stays plain and the footer says so instead.
  const diffMuted = _tcDiffMuted(diffCount, paramOrder.length);
  const paramDiff = diffMuted ? rawDiff.map(() => false) : rawDiff;

  // Conditions-mismatch flags: the same parameter measured under DIFFERENT run
  // conditions across items isn't directly comparable (a first-heat Tg vs a
  // second-heat one). For each parameter, take the representative (latest)
  // measurement each item contributes and compare their captured conditions —
  // only among items that actually recorded some, so legacy/unconditioned data
  // never triggers a false alarm. This is the honest, in-product version of the
  // "mind your conditions" critique.
  // Per parameter: the representative (latest) measurement each item contributes,
  // run through the shared _condDiffDetail so the badge can name WHICH condition
  // differs (not just that one does). Entry is the {mixed,detail} result when the
  // conditions differ, else null.
  const paramCondDiff = paramOrder.map(p => {
    const reps = items.map(it => {
      // The representative is the latest reading of the series the cell's
      // number comes from (its primary run condition), not simply the newest
      // reading — which could belong to the other arm.
      const { hits, series } = _tcCellRollup(it, p);
      if (series.length) return series[0].latest.m;
      return hits.length ? hits[hits.length - 1].m : null;
    });
    const r = (typeof _condDiffDetail === 'function') ? _condDiffDetail(reps) : { mixed: false, detail: '' };
    return r.mixed ? r : null;
  });
  const condDiffCount = paramCondDiff.filter(Boolean).length;

  // What a cell's n and ± mean, said once here rather than on every line of
  // every cell (see _tcRollBadge). A point is a TEST DATE: every reading taken
  // that day is averaged, and each run condition is its own line.
  const aggLabel = _testCompareMode === 'tests' ? ' · ± = SD of the report\'s replicate readings · n = readings'
                 : _testCompareAggregation === 'latest' ? ' · cells show the <strong>latest</strong> test date · ± = SD of its readings · n = test dates'
                 : _testCompareAggregation === 'mean'   ? ' · cells show the <strong>mean ± SD</strong> of test-date means · n = test dates'
                 : _testCompareAggregation === 'median' ? ' · cells show the <strong>median</strong> of test-date means, then their range · n = test dates'
                 : ' · cells show the <strong>latest</strong> test date, its trend and change since the first · n = test dates';
  const anySplit = cellGrid.some(row => row.some(c => c && c.csv != null));

  const tableHtml = _testCompareOrientation === 'params-rows'
    ? _testCompareTableRowsParamsHtml(items, paramOrder, cellGrid, paramDiff, paramCondDiff, paramGroups)
    : _testCompareTableColsParamsHtml(items, paramOrder, cellGrid, paramDiff, paramCondDiff);

  // One short row (52b); what ± and n mean, and how dates are pooled, sit in its tooltip.
  const pct = Math.round(_TC_DIFF_REL * 100);
  const diffNote = diffMuted
    ? `<strong style="color:var(--dk-amber-fg, #b45309)">${diffCount === paramOrder.length ? 'all ' + diffCount : diffCount + ' of ' + paramOrder.length}</strong> differ by over ${pct}%`
    : `<strong style="color:var(--dk-amber-fg, #b45309)">${diffCount}</strong> ${diffCount === 1 ? 'differs' : 'differ'} by over ${pct}%${diffCount ? ' (yellow)' : ''}`;
  const aggShort = _testCompareMode === 'tests' ? '± SD · n readings'
    : ({ latest: 'latest date · n dates', mean: 'mean ± SD of dates', median: 'median of dates', trend: 'latest + trend' }[_testCompareAggregation] || '');
  const condNote = condDiffCount
    ? ` · <strong style="color:var(--dk-amber-fg, #b45309)">⚠ ${condDiffCount}</strong> under different run conditions`
    : '';
  const tip = [
    _testCompareMode === 'tests' ? '± = SD of the report\'s replicate readings; n = readings.'
      : `Cells: ${aggLabel.replace(/<[^>]+>/g, '').replace(/^ · cells show the /, '').replace(/ · /g, '; ')}.`,
    !diffMuted && diffCount ? flMsg('ui.tcmp.diff_highlight', { pct: pct }, "Rows that differ by over {{pct}}% are highlighted yellow.") : diffMuted ? flMsg('ui.tcmp.diff_none', null, "With this many apart, none are highlighted.") : '',
    anySplit ? flMsg('ui.tcmp.split_one_line', null, "A cell with two or more run conditions shows one line each.") : '',
    condDiffCount ? flMsg('ui.tcmp.compare_with_care', null, "Some values were measured under different run conditions: compare with care.") : '',
  ].filter(Boolean).join('\n');
  const spread = _testCompareMode === 'tests' ? [] : paramOrder.flatMap((p, i) => rawDiff[i] ? _tcSpreadNotes(items, p) : []);
  const spreadHtml = spread.length ? `<div class="tc-spread">${spread.slice(0, 3).map(t => `<div>${t}</div>`).join('')}${spread.length > 3 ? `<div>+${spread.length - 3} more pairs overlap</div>` : ''}</div>` : '';
  const count = `<strong>${paramOrder.length}</strong> ${paramOrder.length === 1 ? 'parameter' : 'parameters'} · <strong>${items.length}</strong> ${items.length === 1 ? esc(_tcMode().singular.toLowerCase()) : esc(itemNoun)}`;
  return `
    ${tableHtml}
    <div class="tc-foot" style="font-size:11px;color:var(--dk-muted, #64748b);margin-top:8px;line-height:1.5;cursor:help" data-tip="${esc(tip)}">
      ${count}${items.length > 1 ? ' · ' + diffNote : ''}${aggShort ? ' · ' + aggShort : ''}${condNote}
    </div>${spreadHtml}`;
}

// Orientation A (default): parameters down rows, items across columns.
// Sticky-left = parameter name; sticky-top = item header.
function _testCompareTableRowsParamsHtml(items, paramOrder, cellGrid, paramDiff, paramCondDiff, paramGroups) {
  // Prune any stale entries before checking selection state
  if (typeof _vizPruneFilters === 'function') {
    _vizPruneFilters(paramOrder, items.map(it => it.id));
  }
  // Read filter sets through the engine's public API — getState()
  // returns null if the engine hasn't mounted yet, so optional-chaining
  // keeps us safe without poking at the engine's private `_vizState`.
  const _vizSnap        = (typeof vizEngine !== 'undefined' && vizEngine.getState) ? vizEngine.getState() : null;
  const _vizItemFilter  = (_vizSnap && _vizSnap.itemFilter)  || [];
  const _vizParamFilter = (_vizSnap && _vizSnap.paramFilter) || [];
  // Clickable column headers — click to toggle item in/out of viz scope
  const headerCols = items.map((it, ii) => {
    const sel = typeof _vizIsColSelected === 'function' ? _vizIsColSelected(it.id) : true;
    const explicit = _vizItemFilter.includes(it.id);
    const colKey = '__item__' + it.id;
    const colW   = _tcGetColWidth(colKey, cellGrid[ii].some(c => c && c.split) ? 216 : 160);
    return `
    <th data-col-key="${esc(colKey)}"
        onclick="_vizToggleColFilter('${escJsAttr(it.id)}')"
        title="${flMsg('ui.tcmp.viz_col_tip', { action: explicit ? flMsg('ui.tcmp.viz_remove', null, "remove from") : flMsg('ui.tcmp.viz_include', null, "include in") }, "Click to {{action}} the chart's viz scope; drag right edge to resize column")}"
        style="padding:8px 10px;background:${explicit ? 'var(--dk-blue-bg2, #dbeafe)' : 'var(--dk-subtle, #f8fafc)'};border-bottom:2px solid ${explicit ? '#2563eb' : 'var(--border)'};text-align:left;width:${colW}px;${_tcColMinCss};vertical-align:top;cursor:pointer;user-select:none;position:relative;isolation:isolate">
      <div style="font-size:12px;font-weight:700;color:var(--dk-text, #0f172a);display:flex;align-items:baseline" title="${esc(it.headerTitle || it.label)}"><span class="viz-item-dot" data-item-id="${esc(it.id)}" aria-hidden="true" style="flex-shrink:0"></span><span class="tc-name">${esc(it.label)}</span></div>
      <div style="font-size:10.5px;color:var(--dk-muted, #64748b);white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(it.sub1)}">${esc(it.sub1)}</div>
      <div style="font-size:10.5px;color:var(--dk-faint, #94a3b8);white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(it.sub2)}${it.countLabel ? ' · ' + esc(it.countLabel) : ''}">${esc(it.sub2)}${it.countLabel ? ' · ' + esc(it.countLabel) : ''}</div>
      ${_tcDoeLineHtml(it)}
      ${_tcColResizerHtml(colKey)}
    </th>`;
  }).join('');

  // A heading row starts each measurement-type group (13e) — only when the
  // table holds more than one type, so an all-numbers table looks as before.
  const _grpAt = new Map((paramGroups && paramGroups.length > 1 ? paramGroups : []).map(g => [g.params[0], g]));
  const rows = paramOrder.map((p, pi) => {
    const g = _grpAt.get(p);
    const head = g ? `<tr class="tc-group" data-tc-group="${esc(g.type)}"><td colspan="${items.length + 1}" style="padding:${pi ? '10px' : '6px'} 10px 4px;border-bottom:1px solid var(--border);background:var(--dk-surface, #fff)"><span style="position:sticky;left:10px;display:inline-block;font-size:10.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--dk-muted, #64748b)">${esc(g.label)} <span style="font-weight:500;color:var(--dk-faint, #94a3b8)">· ${g.params.length}</span></span></td></tr>` : '';
    return head + _tcParamRowHtml(p, pi);
  }).join('');
  function _tcParamRowHtml(p, pi) {
    const rowBg = paramDiff[pi] ? 'var(--dk-amber-bg, #fffbeb)' : (pi % 2 ? _TC_BAND_BG : '');
    const explicit = _vizParamFilter.includes(p);
    const dCls = paramDiff[pi] ? ' tc-dcell' : '';
    const cellTds = items.map((_, ii) =>
      `<td class="${dCls.trim()}" style="padding:6px 10px;border-bottom:1px solid var(--dk-line-soft, #f1f5f9);background:${rowBg};vertical-align:top">${cellGrid[ii][pi].html}</td>`
    ).join('');
    return `<tr class="tc-row" data-tc-param="${esc(p)}">
      <td class="${explicit ? 'tc-sel' : dCls.trim()}" onclick="_vizToggleRowFilter('${escJsAttr(p)}')"
          title="${flMsg('ui.tcmp.viz_row_tip', { action: explicit ? flMsg('ui.tcmp.viz_remove', null, "remove from") : flMsg('ui.tcmp.viz_include', null, "include in") }, "Click to {{action}} the chart's viz scope")}"
          style="padding:6px 10px;font-weight:600;color:var(--dk-text, #0f172a);border-bottom:1px solid var(--dk-line-soft, #f1f5f9);position:sticky;left:0;background:${explicit ? 'var(--dk-blue-bg2, #dbeafe)' : (rowBg || 'var(--dk-surface, #fff)')};z-index:1;vertical-align:top;cursor:pointer;user-select:none">
        ${explicit ? '<span style="display:inline-block;width:8px;height:8px;border-radius:9999px;background:#2563eb;margin-right:6px;vertical-align:middle" title="' + flMsg('ui.tcmp.in_viz_scope', null, "in viz scope") + '"></span>' : ''}
        ${esc(p)}${(paramCondDiff && paramCondDiff[pi]) ? _tcCondDiffBadge(paramCondDiff[pi].detail) : ''}
      </td>
      ${cellTds}
    </tr>`;
  }

  return `
    <div id="tc-scroll" class="fl-freeze" style="flex:1;min-height:0;overflow:auto;border-top:1px solid var(--border);border-bottom:1px solid var(--border);border-radius:0;background:var(--dk-surface, #fff);margin:0 -10px">
      <table style="table-layout:fixed;width:100%;border-collapse:collapse;font-size:12.5px">
        <thead style="position:sticky;top:0;z-index:2;background:var(--dk-subtle, #f8fafc)">
          <tr>
            <th data-col-key="__param__" style="padding:8px 10px;background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border);text-align:left;position:sticky;left:0;z-index:3;width:${_tcGetColWidth('__param__', 160)}px;${_tcColMinCss}">Parameter${_tcColResizerHtml('__param__')}</th>
            ${headerCols}
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

// Orientation B (transposed): items down rows, parameters across columns.
// Sticky-left = item label; sticky-top = parameter header. Diff-highlighted
// columns mean "this parameter varies across items" — same semantic as
// orientation A's highlighted rows, just rotated.
// Diff rule for the yellow highlight. Numeric cells differ only when the spread
// is more than _TC_DIFF_REL of the largest magnitude (5.7 vs 5.8 pH is noise,
// 4280 vs 22 cP is not); text cells differ on a case-insensitive exact match.
// Trend keys ("↗:5.7") also differ when the arrows disagree.
const _TC_DIFF_REL = 0.05;
// Real difference or noise? (24 Dec: 5244 ± 442 against 5611 ± 455 was marked different and nothing more.) A pair whose
// test-date means differ by over 5% but whose ranges overlap gets a line: whether one read higher on every date both
// were tested (a day that read high for all of them is then no excuse), or not. It states what was measured, never
// "significant": three dates can agree by chance.
function _tcSpreadNotes(items, param) {
  const mean = v => v.reduce((a, b) => a + b, 0) / v.length;
  const got = items.map(it => {
    const s = _tcCellRollup(it, param).series[0];
    if (!s || !(s.values && s.values.length > 1)) return null;
    const days = new Map();
    (s.readings || []).forEach(r => { if (r.date && Number.isFinite(r.value)) days.set(r.date, [...(days.get(r.date) || []), r.value]); });
    return { it, cond: s.cond || '', unit: s.unit || '', v: s.values, days };
  }).filter(Boolean);
  const out = [], name = x => `<strong translate="no">${esc(x.it.label)}</strong>`;
  const oneWay = (x, days) => {
    const v = days.slice().sort((p, q) => (new Date(p) - new Date(q))).map(d => mean(x.days.get(d))), st = v.slice(1).map((y, i) => y - v[i]);
    return v[0] !== v[v.length - 1] && (st.every(z => z >= 0) || st.every(z => z <= 0));
  };
  got.forEach((a, i) => got.slice(i + 1).forEach(b => {
    if (a.cond !== b.cond || a.unit !== b.unit) return;
    const ma = mean(a.v), mb = mean(b.v);
    if (!(Math.abs(ma - mb) / Math.max(Math.abs(ma), Math.abs(mb)) > _TC_DIFF_REL)) return;
    if (Math.max(...a.v) < Math.min(...b.v) || Math.max(...b.v) < Math.min(...a.v)) return;   // apart on every date
    const [hi, lo] = ma > mb ? [a, b] : [b, a];
    const both = [...hi.days.keys()].filter(d => lo.days.has(d));
    const up = both.filter(d => mean(hi.days.get(d)) > mean(lo.days.get(d))).length;
    // Both keep rising (or falling) over the same dates: that spread is time, not scatter (dogfood 25 Dec: four weeks of
    // hardening read as "overlap" for 16 pairs of bars). Only a pair that changes places is worth a line.
    if (both.length > 2 && oneWay(hi, both) && oneWay(lo, both)) {
      if (up < both.length) out.push(`${esc(param)}: ${name(hi)} and ${name(lo)} change places over time. ${name(hi)} read higher on ${up} of ${both.length} dates.`);
      return;
    }
    out.push(`${esc(param)}: ${name(hi)} and ${name(lo)} overlap${both.length > 2 && up === both.length
      ? `, but the first read higher on all ${both.length} dates both were tested.` : '. The gap may be noise.'}`);
  }));
  return out;
}
// Zebra band for non-highlighted rows (opaque so sticky cells still cover).
const _TC_BAND_BG = 'var(--dk-subtle, #f8fafc)';
const _TC_DIFF_MUTE_FRAC = 0.6;
function _tcKeysDiffer(rawKeys) {
  const keys = (rawKeys || []).filter(k => k != null && String(k).trim() !== '').map(k => String(k).trim());
  if (keys.length < 2) return false;
  const arrows = keys.map(k => { const m = /^([↗↘→]):/.exec(k); return m ? m[1] : ''; });
  if (arrows.some(a => a !== arrows[0])) return true;
  const bare = keys.map(k => k.replace(/^[↗↘→]:/, ''));
  const nums = bare.map(k => Number(k.replace(/,/g, '')));
  if (nums.every(Number.isFinite)) {
    const lo = Math.min(...nums), hi = Math.max(...nums);
    if (hi === lo) return false;
    const scale = Math.max(Math.abs(lo), Math.abs(hi));
    return (hi - lo) / scale > _TC_DIFF_REL;
  }
  const low = bare.map(k => k.toLowerCase());
  return low.some(k => k !== low[0]);
}
function _tcDiffMuted(diffCount, total) {
  return total >= 3 && diffCount / total > _TC_DIFF_MUTE_FRAC;
}

// Amber "conditions differ" pill shown on a parameter whose compared values were
// measured under different declared run conditions.
function _tcCondDiffBadge(detail) {
  const base = flMsg('ui.tcmp.cond_diff_tip', null, "Measured under different run conditions across the selected items — the values may not be directly comparable.");
  const title = detail ? `${detail}. ${base}` : base;
  return ` <span title="${esc(title)}" style="display:inline-block;font-size:9.5px;font-weight:700;color:var(--dk-amber-fg, #b45309);background:var(--dk-amber-bg2, #fef3c7);border:1px solid var(--dk-amber-line, #fde68a);border-radius:4px;padding:0 5px;vertical-align:middle;white-space:nowrap;cursor:help">⚠ ${flMsg('ui.tcmp.conditions_differ', null, "conditions differ")}</span>`;
}

function _testCompareTableColsParamsHtml(items, paramOrder, cellGrid, paramDiff, paramCondDiff) {
  if (typeof _vizPruneFilters === 'function') {
    _vizPruneFilters(paramOrder, items.map(it => it.id));
  }
  // Read via the engine's public API — see _testCompareTableRowsParamsHtml.
  const _vizSnap        = (typeof vizEngine !== 'undefined' && vizEngine.getState) ? vizEngine.getState() : null;
  const _vizItemFilter  = (_vizSnap && _vizSnap.itemFilter)  || [];
  const _vizParamFilter = (_vizSnap && _vizSnap.paramFilter) || [];
  // Header columns = parameters (clickable to toggle in viz row filter)
  const headerCols = paramOrder.map((p, pi) => {
    const bg = paramDiff[pi] ? 'var(--dk-amber-bg, #fffbeb)' : 'var(--dk-subtle, #f8fafc)';
    const explicit = _vizParamFilter.includes(p);
    const bgFinal = explicit ? 'var(--dk-blue-bg2, #dbeafe)' : bg;
    const colKey = '__pcol__' + p;
    const colW   = _tcGetColWidth(colKey, cellGrid.some(row => row[pi] && row[pi].split) ? 216 : 140);
    return `<th data-col-key="${esc(colKey)}"
        onclick="_vizToggleRowFilter('${escJsAttr(p)}')"
        title="${flMsg('ui.tcmp.viz_col_tip', { action: explicit ? flMsg('ui.tcmp.viz_remove', null, "remove from") : flMsg('ui.tcmp.viz_include', null, "include in") }, "Click to {{action}} the chart's viz scope; drag right edge to resize column")}"
        style="padding:8px 10px;background:${bgFinal};border-bottom:2px solid ${explicit ? '#2563eb' : 'var(--border)'};text-align:left;width:${colW}px;${_tcColMinCss};vertical-align:top;line-height:1.3;cursor:pointer;user-select:none;position:relative;isolation:isolate">
      ${explicit ? '<span style="position:absolute;top:4px;right:6px;width:8px;height:8px;border-radius:9999px;background:#2563eb" title="' + flMsg('ui.tcmp.in_viz_scope', null, "in viz scope") + '"></span>' : ''}
      <div style="font-size:12px;font-weight:700;color:var(--dk-text, #0f172a);white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(p)}">${esc(p)}${(paramCondDiff && paramCondDiff[pi]) ? _tcCondDiffBadge(paramCondDiff[pi].detail) : ''}</div>
      ${_tcColResizerHtml(colKey)}
    </th>`;
  }).join('');

  // Row labels = items (clickable to toggle in viz col filter)
  const rows = items.map((it, ii) => {
    const explicit = _vizItemFilter.includes(it.id);
    const band = ii % 2 ? _TC_BAND_BG : '';
    const cellTds = paramOrder.map((_, pi) => {
      const bg = paramDiff[pi] ? 'var(--dk-amber-bg, #fffbeb)' : band;
      return `<td class="${paramDiff[pi] ? 'tc-dcell' : ''}" style="padding:6px 10px;border-bottom:1px solid var(--dk-line-soft, #f1f5f9);background:${bg};vertical-align:top">${cellGrid[ii][pi].html}</td>`;
    }).join('');
    return `<tr class="tc-row">
      <td class="${explicit ? 'tc-sel' : ''}" onclick="_vizToggleColFilter('${escJsAttr(it.id)}')"
          title="${flMsg('ui.tcmp.viz_row_tip', { action: explicit ? flMsg('ui.tcmp.viz_remove', null, "remove from") : flMsg('ui.tcmp.viz_include', null, "include in") }, "Click to {{action}} the chart's viz scope")}"
          style="padding:8px 10px;font-weight:600;color:var(--dk-text, #0f172a);border-bottom:1px solid var(--dk-line-soft, #f1f5f9);position:sticky;left:0;background:${explicit ? 'var(--dk-blue-bg2, #dbeafe)' : (band || 'var(--dk-surface, #fff)')};z-index:1;vertical-align:top;min-width:200px;max-width:220px;cursor:pointer;user-select:none">
        <div style="font-size:12px;font-weight:700;color:var(--dk-text, #0f172a);display:flex;align-items:baseline;max-width:200px" title="${esc(it.headerTitle || it.label)}"><span class="viz-item-dot" data-item-id="${esc(it.id)}" aria-hidden="true" style="flex-shrink:0"></span><span class="tc-name">${esc(it.label)}</span></div>
        <div style="font-size:10.5px;color:var(--dk-muted, #64748b);white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(it.sub1)}">${esc(it.sub1)}</div>
        <div style="font-size:10.5px;color:var(--dk-faint, #94a3b8);white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(it.sub2)}${it.countLabel ? ' · ' + esc(it.countLabel) : ''}">${esc(it.sub2)}${it.countLabel ? ' · ' + esc(it.countLabel) : ''}</div>
        ${_tcDoeLineHtml(it)}
      </td>
      ${cellTds}
    </tr>`;
  }).join('');

  // The mode-aware label for the leftmost column ("Test" / "Sample" / "Batch" / "Formulation")
  const leftHeaderLabel = _tcMode().singular;

  return `
    <div id="tc-scroll" class="fl-freeze" style="flex:1;min-height:0;overflow:auto;border-top:1px solid var(--border);border-bottom:1px solid var(--border);border-radius:0;background:var(--dk-surface, #fff);margin:0 -10px">
      <table style="table-layout:fixed;width:100%;border-collapse:collapse;font-size:12.5px">
        <thead style="position:sticky;top:0;z-index:2;background:var(--dk-subtle, #f8fafc)">
          <tr>
            <th data-col-key="__item_label__" style="padding:8px 10px;background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border);text-align:left;position:sticky;left:0;z-index:3;width:${_tcGetColWidth('__item_label__', 200)}px;${_tcColMinCss}">${esc(leftHeaderLabel)}${_tcColResizerHtml('__item_label__')}</th>
            ${headerCols}
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

// Compute one cell (item × parameter) using the active aggregation.
// Returns { html, compareKey, csv? } — compareKey is the string used for
// diff-detection across columns in the same row, and the number the charts plot.
//
// ONE rule for what a number in this table means, and it is the Test
// Performance rollup's (_perfParamSummaries): every reading counts, each
// run CONDITION is its own series, and a point is one DATE (mean ± SD of every
// reading on it). Until 2026-09-21 a cell read one measurement per report —
// the FIRST pH row of a triplicate — and pooled the storage arms, so
// "Clarifying Shampoo · pH 5.94 of n=27" was replicate #1 of the newest report
// out of 27 reports spanning an ambient AND a 40 °C arm, with 53 of its 80
// readings invisible and a Mean that averaged ambient with accelerated.
//
// Every reading behind a cell, oldest → newest — the readings menu and the
// cell read the same rows.
function _tcCellHits(item, parameter) {
  const hits = [];
  (item.tests || []).forEach(t => (t.measurements || []).forEach(m => {
    if ((m.parameter || '').trim() === parameter) hits.push({ m, t });
  }));
  const at = t => t.testDate ? new Date(t.testDate).getTime() : (t.createdAt ? new Date(t.createdAt).getTime() : 0);
  return hits.sort((a, b) => at(a.t) - at(b.t));
}

// The rollup: { hits, series } where series is one entry per condition in the
// _perfParamSummaries shape ({ cond, n (dates), readingCount, latest, values,
// readings, unit, … }), PRIMARY first — no run condition when there is one
// (13n, as everywhere), then the longest record, the arm under the declared
// default condition, the most recent. The primary series is what the charts plot and the difference
// highlight compares, since a chart has one bar per item.
function _tcCellRollup(item, parameter) {
  const hits = _tcCellHits(item, parameter);
  const entries = [];
  hits.forEach(({ m, t }) => {
    const spec = (typeof _resolveSpec === 'function') ? _resolveSpec(m, t.templateId).spec : null;
    const ts = (typeof _perfTrendScalar === 'function') ? _perfTrendScalar(m, spec) : { value: parseFloat(m.value) };
    if (!ts || !Number.isFinite(ts.value)) return;
    const date = t.testDate ? new Date(t.testDate).getTime() : (t.createdAt ? new Date(t.createdAt).getTime() : 0);
    const pf = spec && typeof _evalPassFail === 'function' ? _evalPassFail(m, t.templateId) : 'no-criteria';
    entries.push({ test: t, m, date, value: ts.value, reduced: ts.reduced, redLabel: ts.redLabel, pf, spec });
  });
  const series = (entries.length && typeof _perfParamSummaries === 'function') ? _perfParamSummaries(entries) : [];
  // Primary first: no run condition when there is one, then the longest record;
  // on a tie the arm under the declared default condition (flCondDefaultScore —
  // the same rule search uses), then the most recent, then by name.
  if (series.length > 1) series.forEach(x => { x.isDefault = (typeof flCondDefaultScore === 'function' && x.latest) ? flCondDefaultScore(x.latest.m, x.latest.test) : 0; });
  // No run condition first (13n) — the plain parameter, as everywhere else.
  series.sort((a, b) => ((a.cond ? 1 : 0) - (b.cond ? 1 : 0)) || (b.n - a.n) || ((b.isDefault || 0) - (a.isDefault || 0)) || ((b.latest && b.latest.date) - (a.latest && a.latest.date)) || String(a.cond).localeCompare(String(b.cond)));
  // Conditions whose latest day holds words ("separated"), by label. A cell showed 3,800 cP for a lotion that had
  // since separated, and nothing for one that never gave a number there (24 Dec).
  const words = new Map();
  if (series.length && typeof flArmWords === 'function') flArmWords(hits).forEach(w => { if (w.last) words.set(flReadingCondLabel(w.m, w.t), w); });
  return { hits, series, words };
}

// Condition tags come from flCondTags (js/utils.js), shared with the DOE Matrix.
function _tcCondTags(conds) { return flCondTags(conds); }

// The badge is a compact n= (test dates behind the value — or, when there is
// only one date, the readings averaged on it). What n counts is said ONCE, in
// the table's footer legend, and in full in the badge's tooltip, rather than
// in every cell: "of 18 dates" on each line made a two-arm cell six lines tall.
// The n= this badge replaced counted REPORTS, which is neither.
function _tcRollBadge(item, parameter, label, s) {
  const title = flMsg('ui.tcmp.badge_tip', { n: s.n, readings: s.readingCount, cond: s.cond ? ' · ' + s.cond : '' }, "{{n}} date(s) · {{readings}} reading(s){{cond}}. Click to see every reading.");
  const onclick = `_tcCellReadings('${encodeURIComponent(item.id)}','${encodeURIComponent(parameter).replace(/'/g, '%27')}',event)`;
  if (typeof flReadingsBadgeHtml !== 'function') return `<span style="color:var(--dk-faint, #94a3b8);font-size:10.5px;margin-left:4px" title="${esc(title)}">${esc(label)}</span>`;
  return flReadingsBadgeHtml(s.readingCount, onclick, '', `c:${item.id}|${parameter}|${s.cond || ''}`, { label, title });
}

function _tcPfIcon(pf) {
  return pf === 'pass' ? '<span style="color:var(--dk-green-fg, #16a34a);font-weight:700;margin-left:4px" title="pass"><span class="fl-check" aria-hidden="true"></span></span>'
       : pf === 'fail' ? '<span style="color:var(--dk-red-fg, #dc2626);font-weight:700;margin-left:4px" title="fail"><span class="fl-cross" aria-hidden="true"></span></span>'
       : pf === 'untested' ? '<span style="color:var(--dk-faint, #94a3b8);margin-left:4px" title="untested">○</span>'
       : '';
}

// An SD printed to the decimals of the value it qualifies: "5.94 ± 0.01", not
// "5.94 ± 0.00577" — more digits in the spread than in the mean claims a
// precision the readings do not have. A real, nonzero spread never rounds to
// "± 0.00"; identical replicates honestly do.
function _tcFmtSd(sd, ref) {
  if (!isFinite(sd)) return '—';
  const dp = (String(_testCompareFmt(ref)).split('.')[1] || '').length;
  const out = sd.toFixed(dp);
  return (+out === 0 && sd > 0) ? Number(sd.toPrecision(1)).toString() : out;
}

// One series (one condition) under one aggregation → { html, key }.
function _tcSeriesCell(item, parameter, s, agg) {
  const lat = s.latest;
  const unit = s.unit || '';
  // The unit agrees with the number shown ("1 cycle", DF-1216 C4).
  const uOf = (shown) => unit ? ' ' + esc(flCountUnit(shown, unit)) : '';
  // The number is the cell; the spread and the count are small and muted
  // beside it, so a row of cells reads as a row of numbers.
  const muted = (t) => `<span class="tc-sd">${t}</span>`;
  // A date with replicates reads as its mean ± SD; one reading reads as ITSELF,
  // exactly as typed — "25 CFU/g", not a reformatted "25.00".
  const typed = (p) => {
    const raw = (p.repCount === 1 && p.m && p.m.value != null) ? String(p.m.value).trim() : '';
    return (raw !== '' && isFinite(+raw)) ? raw : null;
  };
  const valText = (p) => { const t = typed(p); return t != null ? esc(t) : _testCompareFmt(p.value); };
  const pointHtml = (p) => p.repCount > 1
    ? `${_testCompareFmt(p.value)}${uOf(_testCompareFmt(p.value))} ${muted('±' + _tcFmtSd(p.sd, p.value))}`
    : `${valText(p)}${uOf(typed(p) != null ? typed(p) : _testCompareFmt(p.value))}`;
  const cell = (inner, title) => `<span class="tc-cell"${title ? ` title="${esc(title)}"` : ''}>${inner}</span>`;
  // n = the test dates behind the value; with only one date, its readings.
  const badge = s.n > 1 ? _tcRollBadge(item, parameter, `n=${s.n}`, s)
              : (lat.repCount > 1 ? _tcRollBadge(item, parameter, `n=${lat.repCount}`, s) : '');

  // A single reading on a single date is shown exactly as typed, as before.
  if (s.n === 1 && lat.repCount === 1) return _tcRawAsSeries(lat.m, lat.test && lat.test.templateId);

  if (agg === 'latest' || s.n === 1 && (agg === 'mean' || agg === 'median')) {
    return { html: cell(`${pointHtml(lat)}${_tcPfIcon(lat.pf)} ${badge}`), key: typed(lat) != null ? typed(lat) : _testCompareFmt(lat.value) };
  }
  const vals = s.values;   // one per DATE, so a date with six readings does not outweigh a date with three
  if (agg === 'mean') {
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (vals.length - 1));
    return { html: cell(`${_testCompareFmt(mean)}${uOf(_testCompareFmt(mean))} ${muted('±' + _tcFmtSd(sd, mean))} ${badge}`, flMsg('ui.tcmp.mean_tip', { n: vals.length }, "Mean of {{n}} date means; ± is the spread between dates")), key: _testCompareFmt(mean) };
  }
  if (agg === 'median') {
    const sorted = vals.slice().sort((a, b) => a - b);
    const n = sorted.length;
    const med = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
    return { html: cell(`${_testCompareFmt(med)}${uOf(_testCompareFmt(med))} ${muted(`${_testCompareFmt(sorted[0])}–${_testCompareFmt(sorted[n - 1])}`)} ${badge}`, flMsg('ui.tcmp.median_tip', { n: n }, "Median of {{n}} date means, with their range")), key: _testCompareFmt(med) };
  }
  if (agg === 'trend') {
    if (s.n < 2) {
      return { html: cell(`${pointHtml(lat)}${_tcPfIcon(lat.pf)} <span style="color:var(--dk-faint, #94a3b8)"><span class="fl-ar fl-ar-e"></span></span> ${badge}`), key: '→:' + _testCompareFmt(lat.value) };
    }
    const first = vals[0], last = vals[vals.length - 1];
    const delta = last - first;
    const pct = first !== 0 ? (delta / Math.abs(first)) * 100 : (delta === 0 ? 0 : Infinity);
    const flat = Math.abs(pct) < 1;
    const arrow = flat ? '<span class="fl-ar fl-ar-e"></span>' : (delta > 0 ? '<span class="fl-ar fl-ar-ne"></span>' : '<span class="fl-ar fl-ar-se"></span>');
    const arrowKey = flat ? '→' : (delta > 0 ? '↗' : '↘');   // plain-char twin: CSV strips it, _tcKeysDiffer compares it
    const arrowColor = flat ? '#94a3b8' : (delta > 0 ? '#16a34a' : '#dc2626');
    const pctLabel = isFinite(pct) ? `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%` : '∞%';
    // One line: latest, direction, the change, n.
    return { html: cell(`${pointHtml(lat)}${_tcPfIcon(lat.pf)} <span style="color:${arrowColor};font-weight:700">${arrow}</span> ${muted(pctLabel)} ${badge}`, flMsg('ui.tcmp.trend_tip', { pct: pctLabel, first: _testCompareFmt(first), last: _testCompareFmt(last), n: s.n }, "{{pct}} from {{first}} → {{last}} over {{n}} dates")), key: arrowKey + ':' + _testCompareFmt(last) };
  }
  return { html: cell(pointHtml(lat)), key: _testCompareFmt(lat.value) };
}

// The raw path (text, ordinal, or one plain reading) in the series shape.
function _tcRawAsSeries(m, templateId) {
  const r = _testCompareRenderRaw(m, templateId);
  return { html: r.html, key: r.compareKey, num: r.num };
}

// Ranked / text hits → arms by run condition, no condition first (then the
// most test dates, then by name): [{ cond, label, days: [{ day, rs, pick, pf }] }].
function _tcGradedArms(hits) {
  const arms = new Map();
  hits.forEach(({ m, t }) => {
    const label = String(m.value == null ? '' : m.value).trim(); if (!label) return;
    const cond = typeof flReadingCondKey === 'function' ? flReadingCondKey(m, t) : '';
    const day = flLocalDay(t.testDate || t.createdAt);
    if (!arms.has(cond)) arms.set(cond, { cond, label: flReadingCondLabel(m, t) || '', byDay: new Map() });
    const a = arms.get(cond);
    if (!a.byDay.has(day)) a.byDay.set(day, []);
    const r = (typeof flMeasNum === 'function') ? flMeasNum(m, { ordinal: 'rank' }).value : NaN;
    a.byDay.get(day).push({ label, rank: Number.isFinite(r) ? r : null, pf: (typeof _evalPassFail === 'function') ? _evalPassFail(m, t.templateId) : '' });
  });
  const pick = (rs) => {
    const ranked = rs.filter(r => r.rank != null).sort((a, b) => a.rank - b.rank);
    if (ranked.length) return ranked[Math.floor((ranked.length - 1) / 2)];
    const k = r => r.label.toLowerCase(); const cnt = new Map(); rs.forEach(r => cnt.set(k(r), (cnt.get(k(r)) || 0) + 1));
    const top = Math.max(...cnt.values()); const tied = rs.filter(r => cnt.get(k(r)) === top);
    return tied.find(r => r.pf === 'fail') || tied[0];
  };
  return [...arms.values()].map(a => {
    const days = [...a.byDay.keys()].sort().map(day => { const rs = a.byDay.get(day);
      return { day, rs, pick: pick(rs), pf: rs.some(r => r.pf === 'fail') ? 'fail' : rs.some(r => r.pf === 'pass') ? 'pass' : rs[0].pf }; });
    return { cond: a.cond, label: a.label, days };
  }).sort((x, y) => ((x.cond ? 1 : 0) - (y.cond ? 1 : 0)) || (y.days.length - x.days.length) || x.cond.localeCompare(y.cond));
}

function _testCompareAggregateCell(item, parameter) {
  const { hits, series, words } = _tcCellRollup(item, parameter);
  if (!hits.length) return { html: '<span style="color:var(--dk-dim, #cbd5e1)">—</span>', compareKey: null };
  // A single report IS the item in Tests mode, so there is nothing to
  // aggregate across — only its replicates, which "latest" already averages.
  const agg = _testCompareMode === 'tests' ? 'latest' : _testCompareAggregation;

  // Ranked scales and text results (13r): per run condition (no condition
  // first), the latest test date — several readings on it → the lower-median
  // grade / the most frequent text, a tie to a failing one; the date fails if
  // any reading fails. Two or more conditions → a line each, as numbers get.
  // It was the latest reading across every condition.
  if (!series.length && hits.every(h => { const ty = (typeof flMeasType === 'function') ? flMeasType(h.m) : ''; return ty === 'ordinal' || ty === 'categorical'; })) {
    const g = _tcGradedArms(hits);
    if (g.length) {
      const cellOf = (a) => {
        const lat = a.days[a.days.length - 1];
        const show = `${esc(lat.pick.label)}${_tcPfIcon(lat.pf)}`;
        const many = lat.rs.length > 1 ? ` <span class="tc-sd" title="${esc(flMsg('ui.tcmp.grade_tip', { n: lat.rs.length, day: lat.day, labels: lat.rs.map(r => r.label).join(', '), pick: lat.rs[0].rank != null ? flMsg('ui.tcmp.middle_grade', null, "the middle grade") : flMsg('ui.tcmp.most_frequent', null, "the most frequent") }, "{{n}} readings on {{day}}: {{labels}} → {{pick}}"))}">×${lat.rs.length}</span>` : '';
        return { html: `<span class="tc-cell">${show}${many}</span>`, key: lat.pick.label };
      };
      if (g.length === 1) { const c = cellOf(g[0]); return { html: c.html, compareKey: c.key, num: NaN }; }
      const tags = _tcCondTags(g.map(a => a.label));
      const cells = g.map(cellOf);
      return {
        html: `<div class="tc-cond-lines" title="${flMsg('ui.tcmp.split_series_tip', null, "Split by run condition — each line is its own series.")}">${g.map((a, i) => `<span class="tc-cond-tag" title="${esc(a.label || flMsg('ui.find.no_run_condition', null, "No run condition recorded"))}">${esc(tags[i])}</span>${cells[i].html}`).join('')}</div>`,
        compareKey: cells[0].key, num: NaN,
        csv: g.map((a, i) => `${tags[i]}: ${cells[i].key}`).join('; '),
      };
    }
  }

  // Nothing numeric (a distribution with no D50…): the latest reading, as typed.
  if (!series.length) {
    const lastHit = hits[hits.length - 1];
    const out = _testCompareRenderRaw(lastHit.m, lastHit.t?.templateId);
    out.num = NaN;   // text / ordinal: nothing to chart
    if (hits.length > 1 && (agg === 'mean' || agg === 'median'))
      out.html = out.html + ` <span style="color:var(--dk-faint, #94a3b8);font-size:10px" title="${flMsg('ui.tcmp.non_numeric_tip', null, "Non-numeric, showing latest")}"><span class="fl-ar fl-redo"></span> ${flMsg('ui.col.latest', null, "Latest").toLowerCase()}</span>`;
    return out;
  }

  const cells = series.map(s => _tcSeriesCell(item, parameter, s, agg));
  if (words.size) {
    const wordCell = (w, s) => {
      const raw = s && s.latest.repCount === 1 && s.latest.m ? String(s.latest.m.value).trim() : '', last = s ? `; last number ${raw && isFinite(+raw) ? raw : _testCompareFmt(s.latest.value)}${s.unit ? ' ' + s.unit : ''} on ${words.get(s.cond).numDay}` : ', never a number here';
      return { html: `<span class="tc-cell" title="${esc(`${w.label} on ${w.day}${last}`)}">${esc(w.label)}${_tcPfIcon(w.pf)} ${w.n + (s ? s.n : 0) > 1 ? _tcRollBadge(item, parameter, `n=${w.n + (s ? s.n : 0)}`, s ? { ...s, n: s.n + w.n, readingCount: s.readingCount + w.n } : { cond: flReadingCondLabel(w.m, w.t), n: w.n, readingCount: w.n }) : ''}</span>`, key: w.label, num: NaN };
    };
    const lines = series.map((s, i) => ({ cond: s.cond, cell: agg === 'latest' && words.has(s.cond) ? wordCell(words.get(s.cond), s) : cells[i] }));
    words.forEach((w, cond) => { if (!series.some(s => s.cond === cond)) lines[cond ? 'push' : 'unshift']({ cond, cell: wordCell(w, null) }); });
    const key = c => String(c.key == null ? '' : c.key).replace(/^[↗↘→]:/, ''), num = c => c.num !== undefined ? c.num : parseFloat(key(c));
    const tags = lines.length > 1 || lines[0].cond ? _tcCondTags(lines.map(l => l.cond)) : [''];
    return {
      html: tags[0] ? `<div class="tc-cond-lines">${lines.map((l, i) => `<span class="tc-cond-tag" title="${esc(l.cond || 'No run condition recorded')}">${esc(tags[i])}</span>${l.cell.html}`).join('')}</div>` : lines[0].cell.html,
      compareKey: lines[0].cell.key, num: num(lines[0].cell), split: !!tags[0], csv: lines.map((l, i) => `${tags[i] ? tags[i] + ': ' : ''}${key(l.cell)}`).join('; '),
    };
  }
  // The charts' number, stated (12v): series cells are numeric by construction
  // (the rollup only takes flMeasNum values); a raw cell says its own.
  const numOf = (c) => (c.num !== undefined) ? c.num : (Number.isFinite(parseFloat(String(c.key == null ? '' : c.key).replace(/^[↗↘→]:/, ''))) ? parseFloat(String(c.key).replace(/^[↗↘→]:/, '')) : NaN);
  // One series under a condition (a stability pull at 40 °C, say) still says so: BATCH-0230's only result, a 40 °C
  // pull, read as its plain "Latest" beside two release results (dogfooding 14 Dec, DF-1214 #11).
  if (series.length === 1 && series[0].cond) {
    const tag = _tcCondTags([series[0].cond])[0] || series[0].cond;
    return { html: `<div class="tc-cond-lines"><span class="tc-cond-tag" title="${esc(series[0].cond)}">${esc(tag)}</span>${cells[0].html}</div>`,
      compareKey: cells[0].key, num: numOf(cells[0]), split: true, csv: `${tag}: ${String(cells[0].key == null ? '' : cells[0].key).replace(/^[↗↘→]:/, '')}` };
  }
  if (series.length === 1) return { html: cells[0].html, compareKey: cells[0].key, num: numOf(cells[0]) };

  // Two or more conditions: one line each. They are different series (an
  // ambient arm and a 40 °C arm are not two samples of one quantity), so no
  // number here averages across them — the same call Stability makes with its
  // forced split and Test Performance with a row per condition.
  const tags = _tcCondTags(series.map(s => s.cond));
  // A two-column grid (tag · value) so the arms' numbers line up under each
  // other instead of starting wherever their label happened to end.
  const lines = series.map((s, i) =>
    `<span class="tc-cond-tag" title="${esc(s.cond || flMsg('ui.find.no_run_condition', null, "No run condition recorded"))}">${esc(tags[i])}</span>${cells[i].html}`).join('');
  return {
    html: `<div class="tc-cond-lines" title="${flMsg('ui.tcmp.split_lines_tip', null, "Split by run condition, one line each. Charts and the difference highlight use the first line.")}">${lines}</div>`,
    compareKey: cells[0].key,
    num: numOf(cells[0]), split: true,
    // The CSV carries every line, not just the one the charts plot.
    csv: series.map((s, i) => `${tags[i]}: ${String(cells[i].key == null ? '' : cells[i].key).replace(/^[↗↘→]:/, '')}`).join('; '),
  };
}

function _tcCellReadings(itemIdEnc, paramEnc, evt) {
  const itemId = decodeURIComponent(itemIdEnc), param = decodeURIComponent(paramEnc);
  const item = _testCompareItems().find(it => it.id === itemId);
  if (!item || typeof flReadingsMenu !== 'function') return;
  flReadingsMenu(evt && evt.currentTarget ? evt.currentTarget : evt, _tcReadingsFor(item, param), { title: esc(`${item.label} · ${param}`) });
}
// Every reading behind one item × parameter (table badge + chart clicks via
// the viz adapter's readingsFor) — all replicates, grouped by run condition
// when there is more than one, primary arm first.
function _tcReadingsFor(item, param) {
  const { hits, series, words } = _tcCellRollup(item, param);
  if (words && words.size) {   // numbers and words together, by condition
    const conds = [...new Set([...series.map(s => s.cond), ...words.keys()])].sort((a, b) => (a ? 1 : 0) - (b ? 1 : 0)), tags = _tcCondTags(conds);
    return hits.map(h => {
      const smp = (db.samples || []).find(x => x.id === h.t.sampleId), v = flMeasNum(h.m).value, i = conds.indexOf(flReadingCondLabel(h.m, h.t));
      return { value: Number.isFinite(v) ? v : h.m.value, unit: h.m.unit, testId: h.t.id, reportName: h.t.reportName || h.t.uid, sampleUid: smp && smp.uid, date: h.t.testDate,
        pf: typeof _evalPassFail === 'function' ? _evalPassFail(h.m, h.t.templateId) : '', _i: i < 0 ? 99 : i, ...(conds.length > 1 ? { group: tags[i] || '' } : {}) };
    }).sort((a, b) => a._i - b._i);
  }
  if (series.length > 1) {
    const tags = _tcCondTags(series.map(s => s.cond));
    return series.flatMap((s, i) => s.readings.map(r => ({ ...r, group: tags[i] })));
  }
  if (series.length === 1) return series[0].readings;
  // Nothing numeric: list the raw readings as they were typed.
  return hits.map(h => {
    const smp = (db.samples || []).find(x => x.id === h.t.sampleId);
    return { value: h.m.value, unit: h.m.unit, testId: h.t.id, reportName: h.t.reportName || h.t.uid,
      sampleUid: smp && smp.uid, date: h.t.testDate, pf: (typeof _evalPassFail === 'function') ? _evalPassFail(h.m, h.t.templateId) : '' };
  });
}

function _testCompareRenderRaw(m, templateId) {
  const rawV = (m.value != null ? String(m.value) : '').trim();
  // A time_series / distribution shows (and charts) its representative — final
  // point / D50 — with a small reduction tag, matching Stability / search. Its
  // m.value is a count ("12 points"), which this used to show and chart (12v).
  // An ordinal or text result shows its label and gives the charts NO number
  // (num NaN): "4B" is not 4. A scalar is shown exactly as typed.
  const type = (typeof flMeasType === 'function') ? flMeasType(m) : 'scalar';
  const num = (typeof flMeasNum === 'function') ? flMeasNum(m).value : parseFloat(rawV);
  let valHtml, compareKey;
  if (type === 'time_series' || type === 'distribution') {
    valHtml = (typeof _measScalarCellHtml === 'function') ? _measScalarCellHtml(m) : '';
    compareKey = Number.isFinite(num) ? String(num) : '';
    // No representative (a distribution without a D50 bin, e.g. gloss at 20° /
    // 60° / 85°): show its bins rather than a blank cell.
    if (!valHtml && type === 'distribution' && Array.isArray(m.bins) && m.bins.length) {
      const bins = m.bins.slice(0, 4).map(b => `${esc(String(b.label == null ? '' : b.label))} ${esc(String(b.value == null ? '' : b.value))}`).join(' · ');
      valHtml = `<span title="${flMsg('ui.tcmp.no_d50_tip', null, "No D50 bin, so no single value to chart")}">${bins}${m.bins.length > 4 ? ' …' : ''}</span>`;
      compareKey = m.bins.map(b => `${b.label}=${b.value}`).join(';');
    }
  } else if (rawV !== '') {
    valHtml = esc(rawV);
    compareKey = rawV;
  } else {
    valHtml = '';
    compareKey = '';
  }
  const pf = _resolveSpec(m, templateId).spec ? _evalPassFail(m, templateId) : null;
  const pfIcon = pf === 'pass' ? '<span style="color:var(--dk-green-fg, #16a34a);font-weight:700;margin-left:4px" title="pass"><span class="fl-check" aria-hidden="true"></span></span>'
               : pf === 'fail' ? '<span style="color:var(--dk-red-fg, #dc2626);font-weight:700;margin-left:4px" title="fail"><span class="fl-cross" aria-hidden="true"></span></span>'
               : pf === 'untested' ? '<span style="color:var(--dk-faint, #94a3b8);margin-left:4px" title="untested">○</span>'
               : '';
  const unitHtml = (valHtml && m.unit) ? ' ' + esc(type === 'time_series' || type === 'distribution' ? m.unit : flCountUnit(rawV, m.unit)) : '';
  const html = `<span style="font-variant-numeric:tabular-nums">${valHtml}${unitHtml}${pfIcon}</span>`;
  return { html, compareKey, num: Number.isFinite(num) ? num : NaN };
}

// A count unit agrees with its number (DF-1216 C4): "1 cycle", "5 cycles". Only whole words that count things
// change; an abbreviation ("cps", "hrs") or a compound unit ("mg / 1000 cycles") is left as typed. text is the number
// as shown: only an exact "1" takes the singular ("1.00 cycles" stays plural, as written English has it).
const _TC_COUNT_UNITS = ['cycle', 'day', 'week', 'month', 'year', 'hour', 'minute', 'second', 'time', 'pass', 'rub',
  'double rub', 'drop', 'stroke', 'turn', 'revolution', 'count', 'colony', 'layer', 'coat', 'wash', 'point', 'piece', 'unit'];
const _tcPluralOf = w => /(ss|sh|ch|x)$/.test(w) ? w + 'es' : /[^aeiou]y$/.test(w) ? w.slice(0, -1) + 'ies' : w + 's';
function flCountUnit(text, unit) {
  const u = String(unit == null ? '' : unit);
  const k = u.trim().toLowerCase();
  if (!k) return u;
  const one = String(text == null ? '' : text).trim().replace(/^[+]/, '') === '1';
  for (const w of _TC_COUNT_UNITS) {
    const pl = _tcPluralOf(w);
    if (k !== w && k !== pl) continue;
    const want = one ? w : pl;
    if (k === want) return u;
    // Keep the typed case of the first letter ("Cycles" → "Cycle").
    const out = /^[A-Z]/.test(u.trim()) ? want.charAt(0).toUpperCase() + want.slice(1) : want;
    return out;
  }
  return u;
}

// The index a design's runs were made at (a soap's superfat, an epoxy's A:H), read from the run: { name, unit, level }.
function _doeRunIndex(d, f) {
  const lvls = ((d && d.settings) || {}).followLevels || [];
  if (lvls.length < 2 || !f || typeof _asmRecordRx !== 'function') return null;
  for (const o of _asmRecordRx(f)) {
    // Superfat is kept as the lye's share (97 = 3% superfat).
    const level = lvls.map(l => (o.name === 'Superfat' ? 100 - l : l)).reduce((a, l) => (Math.abs(l - o.value) < Math.abs(a - o.value) ? l : a));
    if (Math.abs(level - o.value) <= 0.02 * Math.max(1, Math.abs(o.value))) return { name: o.name, unit: o.unit || '', level };
  }
  return null;
}
// That index as a factor of the design: { name, unit, low, high, levels }, or null.
function flDoeIndexFactor(d) {
  for (const id of (d && d.formulationIds) || []) {
    const ix = _doeRunIndex(d, (db.formulations || []).find(x => x && x.id === id));
    if (!ix) continue;
    const levels = d.settings.followLevels.map(l => (ix.name === 'Superfat' ? 100 - l : l)).sort((a, b) => a - b);
    return { name: ix.name, unit: ix.unit, low: levels[0], high: levels[levels.length - 1], levels };
  }
  return null;
}

// A DOE run's settings, for the pickers and column heads (DF-1216 C3): "Glyceryl stearate 1% · Xanthan gum 0.1%",
// read from its design record (formula.doeDesignId → db.doeDesigns, the run's row in design.runs by its place in
// formulationIds). Only the factors the design varied; the balance (water to 100%) is left out. '' for anything else.
function flDoeRunSettings(fid) {
  const f = (db.formulations || []).find(x => x && x.id === fid);
  if (!f || !f.doeDesignId) return '';
  const d = (db.doeDesigns || []).find(x => x && x.id === f.doeDesignId);
  if (!d || !Array.isArray(d.factors) || (!d.factors.length && !((d.settings && d.settings.followLevels) || []).length)) return '';
  const idx = (d.formulationIds || []).indexOf(fid);
  const run = idx >= 0 && Array.isArray(d.runs) ? d.runs[idx] : null;
  const st = d.settings || {}, byWeight = st.basis && st.basis !== 'wt';   // typed in grams or parts: the row says it as typed
  const bal = new Set([d.balanceFactorId, st.baseBalanceId].filter(Boolean));
  const num = v => String(+Number(v).toFixed(3));
  const parts = [];
  d.factors.forEach(fc => {
    const id = fc && (fc.ingredientId || fc.formulationId);
    if (!id || bal.has(id)) return;
    const lo = Number(fc.low), hi = Number(fc.high);
    if (Number.isFinite(lo) && Number.isFinite(hi) && lo === hi) return;   // held, not varied
    let v = run && run[id] != null && !byWeight ? Number(run[id]) : NaN;
    let unit = fc.unit || '%';
    if (!Number.isFinite(v)) {   // no matrix row (an older design): the run formula's own row
      const row = (f.composition || []).find(c => c && (c.ingredientId === id || c.formulationId === id));
      v = row ? Number(row.amount) : NaN;
      unit = row && row.unit && row.unit !== 'wt%' ? row.unit : '%';
    }
    if (!Number.isFinite(v)) return;
    const ing = (db.ingredients || []).find(x => x && x.id === id) || (db.formulations || []).find(x => x && x.id === id);
    const name = (ing && ing.name) || fc.name || '';
    if (!name) return;
    parts.push(`${name} ${num(v)}${unit === '%' || unit === 'wt%' ? '%' : ' ' + unit}`);
  });
  // Made at several levels of an index (a soap's superfat): that is part of what tells two runs apart (25 Dec).
  const ix = _doeRunIndex(d, f);
  if (ix) parts.push(`${ix.name} ${num(ix.level)}${ix.unit === '%' ? '%' : ix.unit ? ' ' + ix.unit : ''}`);
  return parts.join(' · ');
}

function _testCompareFmt(v) {
  if (!isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a === 0) return '0';
  if (a >= 100) return v.toFixed(1);
  if (a >= 1)   return v.toFixed(2);
  return v.toPrecision(3);
}

