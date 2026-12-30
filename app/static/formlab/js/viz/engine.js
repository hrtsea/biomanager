var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// VIZ ENGINE — reusable visualization panel
// ============================================================
// Host-agnostic visualization workspace. One engine instance, one
// adapter at a time. Switching hosts (Compare → Stability → …)
// remounts the engine with a different adapter.
//
//   vizEngine.mount(targetEl, adapter);
//   vizEngine.refresh();        // data changed → redraw items + plot
//   vizEngine.refreshPlot();    // just redraw the plot (cheaper)
//   vizEngine.getState();       // snapshot (for export / saved views)
//   vizEngine.setState(state);  // restore
//   vizEngine.destroy();        // cleanup listeners
//   vizEngine.PLOTS             // stock plot registry (Compare's 18)
//   vizEngine.helpers           // shared utilities for customPlots:
//                                 { color, alpha, fmt, axisColors,
//                                   chartBase, mountCanvas, paramRange,
//                                   norm, cellNumeric, textColorFor,
//                                   makeBins, Chart, getState, trackChart }
//
// ============================================================
// DataAdapter contract (the thing hosts pass to mount)
// ============================================================
//
// Identity + namespacing (REQUIRED):
//   adapter.stateKey  : string   — localStorage namespace ('compare',
//                                  'stability', 'formulations'…). Two
//                                  hosts sharing a stateKey would clobber
//                                  each other's viz prefs.
//   adapter.modeLabel : string   — banner label ('Tests' | 'Stability' | …)
//   adapter.modeColor : string   — accent hex ('#2563eb')
//   adapter.itemNoun  : string   — plural label for items ('tests',
//                                  'formulations', 'samples')
//
// Core data accessors (REQUIRED):
//   adapter.getItems()           → [{ id, label, sub1?, sub2?, status?,
//                                    tests? }]
//                                  `tests` is only consumed by the
//                                  hasReplicates fallback; supply
//                                  getReplicates() instead if you can.
//   adapter.getParams()          → ['pH', 'Viscosity', …]
//                                  Authoritative; what shows in the
//                                  param filter + drives plot axes.
//   adapter.getCell(item, param) → { html, compareKey, value?, unit? }
//                                  `compareKey` is the numeric or string
//                                  value used for heatmap normalization,
//                                  sorting, and z-score plots.
//
// Optional accessors (engine degrades gracefully when missing):
//   adapter.getReplicates(item, param) → [v1, v2, …]
//                                  Powers box plot, errorbars, histogram.
//                                  If absent, plots that require it show
//                                  an empty-state hint.
//   adapter.getSpec(param)       → { min?, max? }
//                                  Powers spec-compliance plot + pass/fail.
//   adapter.getTimeSeries(item, param) → [{date, value}]
//                                  Powers trend-over-time + Stability's
//                                  custom Trend/Control/Histogram/Drift.
//   adapter.getPassFail(item, p) → 'pass'|'fail'|'untested'|'no-criteria'
//                                  Powers pass/fail tiles + pareto + pass rate.
//   adapter.hasReplicates(items) → bool
//                                  Override for plots gated by
//                                  `requiresReplicates`. Default falls
//                                  back to `items.some(it=>(it.tests||[]).length>=2)`.
//   adapter.readingsFor(item, param) → [{value, testId, reportName, …}]
//                                  Readings behind a value; bars / points /
//                                  heatmap cells then open the readings menu.
//   adapter.onPlotChange(plotId) → ()
//                                  Called after the user picks another plot type.
//   adapter.onItemRemove(itemId) → ()
//                                  Selected-items strip hook (not viz-side).
//
// Customisation knobs:
//   adapter.plots       : string[]   — subset of stock plot ids to include.
//                                      Pass `[]` to disable all stock plots
//                                      (Stability does this, since it
//                                      ships its own customPlots).
//   adapter.customPlots : CustomPlot[]
//   adapter.minItems    : number     — empty-state threshold. Compare's
//                                      default is 2 ("Select 2+ items").
//                                      Stability sets 1 (single-formulation
//                                      trend is valid).
//   adapter.onRefreshRequest()       — called when the engine needs the
//                                      host to rebuild its surrounding
//                                      page (e.g. selected-items strip).
//   adapter.headerControlsHtml       — optional string OR ()→string of extra
//                                      controls rendered in the VISUALIZE header
//                                      row (e.g. the CB-safe palette toggle), so
//                                      host-specific buttons live in the chart
//                                      card instead of a separate row.
//
// CustomPlot shape:
//   {
//     id              : string,      // unique within this adapter
//     label           : string,      // shown in plot chip strip
//     group?          : string,      // _VIZ_GROUPS id (chip strip group + active colour)
//     requiresReplicates? : bool,    // gates render via hasReplicates()
//     render          : (items, params, cellGrid, body) => void,
//                                    // Mount your chart/table into `body`.
//                                    // body.innerHTML = …  is safe.
//     controls?       : (state) => string,
//                                    // Optional. Returns HTML for a row
//                                    // docked ABOVE the body. Click
//                                    // handlers should call back into
//                                    // host state setters that then call
//                                    // vizEngine.refresh() — the
//                                    // controls row is re-rendered every
//                                    // refresh, so active-pill highlights
//                                    // stay in sync for free.
//   }
//
// State persistence:
//   All filter / transpose / annotation / per-plot state is stored under
//   `localStorage['formlab_viz_<stateKey>']`. A one-time migration reads
//   the legacy `formlab_test_compare_viz_state` key for stateKey='compare'.
//
// Naming note:
//   JS identifiers use the `_viz*` prefix (host-agnostic). DOM IDs and
//   CSS classes still carry the legacy `tc-viz-*` prefix from the
//   test-compare-viz origin — those are persistent contracts (CSS
//   selectors, localStorage keys like `formlab_tc_viz_scope_hint_dismissed`)
//   and renaming them would break user state on existing installs.
// ============================================================

// ---- Adapter + state ------------------------------------------------
// Module-level singletons (the engine is mounted on ONE target at a
// time; switching hosts triggers a remount which swaps both slots).
let _vizAdapter = null;
let _vizMountTarget = null;

// State for the currently-mounted adapter. Loaded from localStorage
// using adapter.stateKey as the namespace. Backwards-compatible with
// the pre-extraction `formlab_test_compare_viz_state` key (read once
// then migrated).
let _vizState = null;

function _vizStateKey() {
  return 'formlab_viz_' + (_vizAdapter && _vizAdapter.stateKey || 'default');
}

// ---- Chart output gate (shared analyze.export) --------------------
// The plots themselves are FREE on every host (Compare, formula Compare,
// Stability) — looking at your own data is never gated. Taking the chart
// OUT as an image, or annotating it for that hand-off, is the Pro "act"
// step, the same line the CSV export already draws (2026-09-12). Existing
// notes stay visible / editable / deletable for Free; only NEW notes and
// the PNG download route to the upsell. Never a silent no-op.
function _vizChartOutLocked() {
  return (typeof hasFeature === 'function') && !hasFeature('analyze.export');
}
function _vizChartOutGate(fmt) {
  if (!_vizChartOutLocked()) return false;
  if (typeof proUpsell === 'function') proUpsell('analyze.export');
  return true;
}
function _vizLoadState() {
  const DEFAULTS = {
    type:            null,         // resolved to first available plot on mount
    paramFilter:     [],           // empty = all
    itemFilter:      [],           // empty = all
    yScale:          'linear',     // 'linear' | 'log' | 'normalized'
    yRanges:         {},           // typed Y range per plot (+ parameter): { [_vizYKey]: { min, max } }
    yZero:           false,        // Box plot / Trend: the Y axis takes in 0 (Jun, 10 Dec); a typed range wins, log skips it
    transpose:       false,
    showValues:      false,        // print value labels on bar/trend points
    collapsed:       false,
    plotAnnotations: {},
  };
  const key = _vizStateKey();
  try {
    let raw = localStorage.getItem(key);
    // One-time migration from the legacy Compare-specific key
    if (!raw && key === 'formlab_viz_compare') {
      raw = localStorage.getItem('formlab_test_compare_viz_state');
    }
    // Synced settings (another device / the cloud) win over this device's copy.
    const synced = (_vizReadSyncedPrefs()[(_vizAdapter && _vizAdapter.stateKey) || 'default']) || {};
    if (raw) {
      const p = JSON.parse(raw);
      return _vizCleanState({ ...DEFAULTS, ...p, ...synced,
        plotAnnotations: { ...DEFAULTS.plotAnnotations, ...(p.plotAnnotations || {}) } });
    }
    return _vizCleanState({ ...DEFAULTS, ...synced });
  } catch (_) {}
  return DEFAULTS;
}
// Saved state can come back the wrong shape (a damaged browser store, an older
// build's synced copy): a filter that is not a list threw on the next redraw and
// took the whole page with it (QA, 18 Nov). Wrong shapes fall back to empty.
function _vizCleanState(st) {
  const obj = (x) => x && typeof x === 'object' && !Array.isArray(x);
  ['paramFilter', 'itemFilter'].forEach(k => { st[k] = Array.isArray(st[k]) ? st[k].filter(x => typeof x === 'string' || typeof x === 'number') : []; });
  ['yRanges', 'plotAnnotations'].forEach(k => { if (!obj(st[k])) st[k] = {}; });
  if (!['linear', 'log', 'normalized'].includes(st.yScale)) st.yScale = 'linear';
  if (st.type != null && typeof st.type !== 'string') st.type = null;
  return st;
}

// Prune stale entries from paramFilter / itemFilter when the selection
// or aggregation changes. Called from the table renderer after it
// computes the live param + item lists.
function _vizPruneFilters(currentParams, currentItemIds) {
  // The table HTML is built synchronously on first navigation, before the
  // engine mounts and initialises _vizState in the next animation frame.
  // No state yet → no filters to prune (matches the null-guards on the
  // sibling _vizParamIncluded / _vizItemIncluded / _vizHasFilter helpers).
  if (!_vizState) return;
  const paramSet = new Set(currentParams);
  _vizState.paramFilter = (_vizState.paramFilter || []).filter(p => paramSet.has(p));
  const itemSet = new Set(currentItemIds);
  _vizState.itemFilter = (_vizState.itemFilter || []).filter(id => itemSet.has(id));
}

// Toggle a parameter in the viz row filter. Clicking a row header
// includes it (if it wasn't) or removes it (if it was). An empty
// filter means "all" — so once the user clicks any row, the filter
// activates and only ticked rows show in the chart.
function _vizToggleRowFilter(param) {
  const arr = _vizState.paramFilter || [];
  const i = arr.indexOf(param);
  if (i >= 0) arr.splice(i, 1); else arr.push(param);
  _vizState.paramFilter = arr;
  _vizPersist();
  // Re-render the table (to update header highlights) AND the viz panel
  // (to apply the new filter). Use refreshPage for the simplest sync.
  _vizHostRefresh();
}

function _vizToggleColFilter(itemId) {
  const arr = _vizState.itemFilter || [];
  const i = arr.indexOf(itemId);
  if (i >= 0) arr.splice(i, 1); else arr.push(itemId);
  _vizState.itemFilter = arr;
  _vizPersist();
  _vizHostRefresh();
}

function _vizResetScope() {
  _vizState.paramFilter = [];
  _vizState.itemFilter  = [];
  _vizPersist();
  _vizHostRefresh();
}

// One-time onboarding tip: "click headers to focus the chart". The
// user dismisses it with the × button and we never show it again
// (per-browser via localStorage). Power users get a clean table; new
// users get explicit guidance the first time.
function _vizScopeHintDismissed() {
  try { return localStorage.getItem('formlab_tc_viz_scope_hint_dismissed') === '1'; }
  catch (_) { return false; }
}
function _vizDismissScopeHint() {
  try { localStorage.setItem('formlab_tc_viz_scope_hint_dismissed', '1'); } catch (_) {}
  const el = document.getElementById('tc-viz-scope-hint');
  if (el) el.style.display = 'none';
}
function _vizScopeHintBannerHtml() {
  // Called from host page HTML (testing.js) BEFORE the engine has
  // mounted on a fresh page load. _vizState may still be null —
  // _vizScopeIsCustom() guards for that and returns false, so we
  // fall through to the onboarding tip path.
  // When viz scope is CURRENTLY custom, show a status banner (not the
  // dismissable tip) — the banner explains why rows / cols are marked
  // with the blue dots, and gives a one-click Clear right there so the
  // user doesn't have to hunt for the small chip up in the viz header.
  if (_vizScopeIsCustom()) {
    const ic = (_vizState.itemFilter  || []).length;
    const pc = (_vizState.paramFilter || []).length;
    const bits = [];
    if (pc) bits.push(`<strong>${pc}</strong> ${pc===1 ? flMsg('ui.viz.scope_param_one', null, "parameter") : flMsg('ui.viz.scope_param', null, "parameters")}`);
    if (ic) bits.push(`<strong>${ic}</strong> ${ic===1 ? flMsg('ui.viz.scope_item_one', null, "item") : flMsg('ui.viz.scope_item', null, "items")}`);
    return `
      <div class="fl-note" style="margin-bottom:8px">
        <span>${flMsg('ui.viz.scope_banner_pre', { p0: bits.join(' × ') }, "The chart plots only the {{p0}} you clicked, marked")} <span style="display:inline-block;width:8px;height:8px;border-radius:9999px;background:var(--primary);vertical-align:middle"></span>${flMsg('ui.viz.scope_banner_suf', null, ". The table still shows everything.")}</span>
        <button type="button" class="btn btn-secondary btn-sm" onclick="_vizResetScope()"><span class="fl-ar fl-undo"></span> ${flMsg('ui.common.clear', null, "Clear")}</button>
      </div>`;
  }
  // Otherwise show the one-time onboarding tip
  if (_vizScopeHintDismissed()) return '';
  return `
    <div id="tc-viz-scope-hint" class="fl-note" style="margin-bottom:8px">
      <span>${flMsg('ui.viz.scope_hint', null, "Click a row label or column header to plot only that; click again to clear.")}</span>
      <button type="button" class="fl-note-x" onclick="_vizDismissScopeHint()" aria-label="${flMsg('ui.ob.hero.dismiss_aria', null, "Dismiss")}"><span class="fl-cross" aria-hidden="true"></span></button>
    </div>`;
}

function _vizIsColSelected(itemId) {
  if (!_vizState) return true;
  const arr = _vizState.itemFilter || [];
  return arr.length === 0 ? true : arr.includes(itemId);
}

// Whether the user has narrowed the viz scope from "all"
function _vizScopeIsCustom() {
  if (!_vizState) return false;
  return (_vizState.paramFilter || []).length > 0
      || (_vizState.itemFilter  || []).length > 0;
}
// Chart SETTINGS (not selections or notes) follow a Pro user across devices:
// they ride the per-user view-prefs sync as one blob keyed by host
// (compare / stability / …). Item + parameter filters and plot notes stay
// device-local — they describe this analysis, not how the person likes charts.
const _VIZ_PREFS_KEY = 'formlab_viz_prefs';
const _VIZ_SYNC_FIELDS = ['type', 'yScale', 'yZero', 'yRanges', 'transpose', 'showValues', 'hideGrid', 'hideLabels', 'hideArrows', 'prefV', 'barSort', 'hideSpecLimits', 'hideFill'];
function _vizReadSyncedPrefs() {
  try { return JSON.parse(localStorage.getItem(_VIZ_PREFS_KEY) || '{}') || {}; } catch (_) { return {}; }
}
function _vizPersist() {
  if (!_vizState) return;
  try { localStorage.setItem(_vizStateKey(), JSON.stringify(_vizState)); } catch (_) {}
  try {
    const host = (_vizAdapter && _vizAdapter.stateKey) || 'default';
    const all = _vizReadSyncedPrefs();
    const mine = {};
    _VIZ_SYNC_FIELDS.forEach(k => { if (_vizState[k] !== undefined) mine[k] = _vizState[k]; });
    all[host] = mine;
    if (typeof saveViewPref === 'function') saveViewPref(_VIZ_PREFS_KEY, JSON.stringify(all));
  } catch (_) {}
}
// After a cloud pull: overlay this host's synced settings and repaint if mounted.
try {
  if (typeof registerViewPrefRehydrator === 'function') registerViewPrefRehydrator(function () {
    if (!_vizState || !_vizAdapter) return;
    const mine = _vizReadSyncedPrefs()[(_vizAdapter.stateKey) || 'default'];
    if (!mine) return;
    let changed = false;
    // By value: yRanges is an object, and a reference compare called every pull a change.
    _VIZ_SYNC_FIELDS.forEach(k => { if (k in mine && JSON.stringify(mine[k]) !== JSON.stringify(_vizState[k])) { _vizState[k] = mine[k]; changed = true; } });
    if (!changed) return;
    _vizCleanState(_vizState);
    try { localStorage.setItem(_vizStateKey(), JSON.stringify(_vizState)); } catch (_) {}
    const wrap = document.getElementById('test-compare-viz-wrap');
    if (wrap) { _vizCarryHeight(() => { wrap.outerHTML = _vizPanelHtml(); }); requestAnimationFrame(() => _vizRender()); }
  });
} catch (_) {}
function _vizSet(key, val) {
  _vizState[key] = val;
  _vizPersist();
}

// Active Chart.js instance (so we can destroy + replace on re-render).
// Multi-chart plots (scatter matrix, histogram grid) use _vizChartList instead.
let _vizChart = null;
let _vizChartList = [];
function _vizDestroyCharts() {
  // The shared HTML tooltip (_vizExternalTip) lives on <body>; a chart destroyed
  // while hovered (e.g. click-to-enlarge) never sends its "hide", so hide it here.
  try { const tip = document.getElementById('viz-ext-tip'); if (tip) tip.style.opacity = '0'; } catch (_) {}
  if (_vizChart) { try { _vizChart.destroy(); } catch (_) {} _vizChart = null; }
  _vizChartList.forEach(c => { try { c.destroy(); } catch (_) {} });
  _vizChartList = [];
}

// ---- Plot registry --------------------------------------------------
// Each entry: id, label (chip), icon, requiresReplicates (some plots
// need multi-test items), render(items, params, cellGrid, ctx) →
// renders into #tc-viz-canvas-wrap.
// Plots are grouped by the question they answer and listed in the order a
// comparison usually runs: how do they differ → do they pass → how consistent
// → what moves together / drifts. Simplest plot first within each group.
const _VIZ_GROUPS = [
  // Ordered by the question a lab asks first (Jun, 23 Oct): does it pass, how do they differ, how consistent, what
  // drives it and how it changes.
  { id: 'spec',      label: flMsg('ui.col.spec', null, "Spec"),             color: '#16a34a', fg: 'var(--dk-green-fg, #16a34a)',  tip: flMsg('ui.viz.group_spec_tip', null, "Do they meet spec?") },
  { id: 'compare',   label: flMsg('ui.tpl.compare_btn', null, "Compare"),          color: '#2563eb', fg: 'var(--dk-blue-fg, #2563eb)',   tip: flMsg('ui.viz.group_compare_tip', null, "How do the items differ?") },
  { id: 'spread',    label: flMsg('ui.viz.group_spread', null, "Spread"),           color: '#7c3aed', fg: 'var(--dk-violet-fg, #7c3aed)', tip: flMsg('ui.viz.group_spread_tip', null, "How consistent are the measurements?") },
  { id: 'relations', label: flMsg('ui.viz.group_relations', null, "Relations & time"), color: '#0891b2', fg: 'var(--dk-sky-fg, #0891b2)',    tip: flMsg('ui.viz.group_relations_tip', null, "What moves together, and what drifts?") },
];
// numericOnly: the plot draws a value on a numeric axis/scale (position,
// radius, color-normalized range, distribution) — a categorical parameter
// (Appearance: "Pass"/"Hazy") has nothing meaningful to contribute and used
// to draw as a fabricated 0 (Radar's radius, Z-score's bar) or an all-dash
// column (Heatmap) rather than being left out. The 'spec' group plots are
// exactly the opposite — pass/fail IS what a categorical measurement has —
// so those, and only those, are left unmarked.
const _VIZ_PLOTS = [
  // Within each group: the everyday plot first, the power tools (and the Pro ones) last (Jun, 23 Oct).
  { id: 'spec',       label: flMsg('ui.viz.plot_spec', null, "Spec compliance"),    icon: '⫷',  tier: 1, group: 'spec', render: _vizRenderSpecCompliance },
  { id: 'passfail',   label: flMsg('ui.viz.plot_passfail', null, "Pass/fail tiles"),    icon: '✓✕', tier: 4, group: 'spec', render: _vizRenderPassFail },
  { id: 'passrate',   label: flMsg('ui.test.pass_rate', null, "Pass rate"),          icon: '%',  tier: 4, group: 'spec', render: _vizRenderPassRate },
  { id: 'pareto',     label: flMsg('ui.viz.plot_pareto', null, "Pareto failures"),    icon: '⌐',  tier: 4, group: 'spec', render: _vizRenderPareto },
  { id: 'desirability', label: flMsg('ui.viz.plot_desirability', null, "Desirability"),     icon: 'D',  tier: 4, group: 'spec', proLocked: _vizCompareProLocked, proKey: 'compare.proPlots', render: _vizRenderDesirability },
  { id: 'bar',        label: flMsg('ui.viz.plot_bar', null, "Grouped bar"),        icon: '▌▌▌', tier: 1, group: 'compare', numericOnly: true, render: _vizRenderBar },
  // minItems: how many items a plot needs to mean anything (it scales items against each other); bestUpTo: past it the
  // plot crowds, so a note says so (Jun, 1 Nov: Compare Results opens with one item, and Find by Results hands it 20).
  { id: 'heatmap',    label: flMsg('ui.viz.plot_heatmap', null, "Heatmap"),            icon: '▦',  tier: 1, group: 'compare', numericOnly: true, minItems: 2, render: _vizRenderHeatmap },
  { id: 'radar',      label: flMsg('ui.viz.plot_radar', null, "Radar"),              icon: '◆',  tier: 1, group: 'compare', numericOnly: true, minItems: 2, bestUpTo: 8, render: _vizRenderRadar },
  { id: 'zscore',     label: flMsg('ui.viz.plot_zscore', null, "Z-score deviation"),  icon: 'Z',  tier: 3, group: 'compare', numericOnly: true, minItems: 2, render: _vizRenderZScore },
  { id: 'parallel',   label: flMsg('ui.viz.plot_parallel', null, "Parallel coords"),    icon: '∥',  tier: 3, group: 'compare', numericOnly: true, minItems: 2, bestUpTo: 8, render: _vizRenderParallel },
  { id: 'delta',      label: flMsg('ui.viz.plot_delta', null, "Δ vs control"),       icon: 'Δ',  tier: 3, group: 'compare', numericOnly: true, minItems: 2, proLocked: _vizCompareProLocked, proKey: 'compare.proPlots', render: _vizRenderDelta },
  { id: 'errorbars',  label: flMsg('ui.viz.plot_errorbars', null, "Mean ± σ"),           icon: 'μ±σ', tier: 2, group: 'spread', requiresReplicates: true, numericOnly: true, render: _vizRenderErrorBars },
  { id: 'box',        label: flMsg('ui.viz.plot_box', null, "Box plot"),           icon: '◫',  tier: 2, group: 'spread', requiresReplicates: true, numericOnly: true, render: _vizRenderBox },
  { id: 'histogram',  label: flMsg('ui.viz.plot_histogram', null, "Histogram"),          icon: '▁▃▅▃▁', tier: 5, group: 'spread', numericOnly: true, render: _vizRenderHistogram },
  { id: 'cpk',        label: flMsg('ui.viz.plot_cpk', null, "Capability (Cpk)"),   icon: 'Cpk', tier: 2, group: 'spread', requiresReplicates: true, numericOnly: true, proLocked: _vizCompareProLocked, proKey: 'compare.proPlots', render: _vizRenderCpk },
  { id: 'trend',      label: flMsg('ui.viz.plot_trend', null, "Trend over time"),    icon: '∿', tier: 2, group: 'relations', requiresReplicates: true, numericOnly: true, render: _vizRenderTrend },
  { id: 'scatterMx',  label: flMsg('ui.viz.plot_scatterMx', null, "Scatter matrix"),     icon: '<span class="fl-columns" aria-hidden="true"></span>',  tier: 3, group: 'relations', numericOnly: true, render: _vizRenderScatterMatrix },
  { id: 'pca',        label: flMsg('ui.viz.plot_pca', null, "PCA map"),            icon: '⊹', tier: 3, group: 'relations', numericOnly: true, minItems: 3, proLocked: _vizCompareProLocked, proKey: 'compare.proPlots', render: _vizRenderPca },
];

// Do the items carry any spec (for the first plot's choice)?
function _vizHasSpecs() {
  try {
    if (!_vizAdapter || typeof _vizAdapter.getSpec !== 'function' || typeof _vizAdapter.getParams !== 'function') return false;
    return (_vizAdapter.getParams() || []).some(p => { const c = _vizAdapter.getSpec(p); return !!(c && typeof c === 'object' && Object.keys(c).length); });
  } catch (_) { return false; }
}
// Resolve the visible plot list for the currently-mounted adapter.
//   adapter.plots       — array of stock-plot IDs to include
//                         (default = all 14; pass [] to disable stock plots)
//   adapter.customPlots — array of {
//                           id, label, tier, requiresReplicates,
//                           render(items, params, cellGrid, body),
//                           controls?(state) -> htmlString
//                         }
//                         host-provided plots (always added to the chip strip).
//                         If `controls` is present, the engine renders the
//                         returned HTML in a docked row ABOVE the plot body
//                         and passes the body sub-element to `render`. The
//                         controls row re-renders on every refresh, so
//                         click-handlers that mutate state + call
//                         vizEngine.refresh() will see active-pill updates
//                         for free.
// Custom plots appear AFTER stock plots in the chip strip.
function _vizVisiblePlots() {
  if (!_vizAdapter) return _VIZ_PLOTS;
  const allowed = Array.isArray(_vizAdapter.plots) ? _vizAdapter.plots : null;
  const stock = allowed
    ? _VIZ_PLOTS.filter(p => allowed.includes(p.id))
    : _VIZ_PLOTS;
  const custom = Array.isArray(_vizAdapter.customPlots) ? _vizAdapter.customPlots : [];
  // A custom plot marked `lead: true` goes FIRST (Formula Compare's Composition,
  // build 29l); the rest follow the stock plots as before.
  return [...custom.filter(p => p.lead), ...stock, ...custom.filter(p => !p.lead)];
}

// Is this plot Pro-gated for the current tier? A CustomPlot opts in with
// `proLocked: () => bool` (read fresh, so an upgrade mid-session reflects
// without a remount) and names the feature key to upsell via `proKey`.
// Stock plots carry it too since 2026-10-22: Desirability and Δ vs control (compare.proPlots).
function _vizCompareProLocked() { return (typeof hasFeature === 'function') && !hasFeature('compare.proPlots'); }
function _vizPlotLocked(p) {
  return !!(p && typeof p.proLocked === 'function' && p.proLocked());
}
// Chip click for a locked plot: show the upsell instead of switching to it
// (the chip stays visible so Free sees what's there, but clicking never
// reveals the real chart — same "teaser, not a wall" shape as analyze.export).
function _vizPlotUpsell(id) {
  const p = _vizVisiblePlots().find(pp => pp.id === id);
  if (p && p.proKey && typeof proUpsell === 'function') proUpsell(p.proKey, p.proCopy ? { copy: p.proCopy } : undefined);
}

// Is the ACTIVE plot a host custom plot (drawn by the adapter's own render,
// not the engine's _vizChart)? A host can give a custom plot the same id as a
// stock plot (e.g. Stability's 'trend' shadows the stock trend), so match by id
// against the adapter's customPlots. Stock-plot options (Transpose / Values /
// Grid lines / Y axis rows) don't apply to a custom plot and hide when true.
function _vizActivePlotIsCustom() {
  const cp = (_vizAdapter && Array.isArray(_vizAdapter.customPlots)) ? _vizAdapter.customPlots : [];
  return cp.some(p => p && p.id === _vizState.type);
}

// ---- Public entry point: render the whole viz panel ----------------

// ---- PNG / Add note: a corner the plot leaves clear (Jun, 22 Oct) -------------------------------------
// The tools sit top-right, but some plots fill that corner (a heatmap's header row, a legend, a dot). After each
// draw we look at what is drawn there, and take the first clear corner of top-right, top-left, bottom-right,
// bottom-left. With none clear, the empty right end of a controls bar in the plot (bottom one first); with none of
// those either, the plot gets a thin strip on top and the tools sit in it, above the plot.
// "Drawn" = text, table cells, coloured tiles, SVG marks, a chart's legend / axes / bars / points, and the user's
// notes; grid lines, backgrounds and a controls bar's shading (.viz-ctl-row) don't count.
function _vizInkBoxes(wrap) {
  const W = wrap.getBoundingClientRect(), area = Math.max(1, W.width * W.height), out = [];
  const add = (r) => {
    if (!r || r.width <= 0 || r.height <= 0) return;
    const x0 = Math.max(r.left, W.left), x1 = Math.min(r.right, W.right), y0 = Math.max(r.top, W.top), y1 = Math.min(r.bottom, W.bottom);
    if (x1 > x0 && y1 > y0) out.push({ x0, x1, y0, y1 });
  };
  const big = (r) => r.width * r.height > area * 0.4;
  const gridLine = (r) => Math.min(r.width, r.height) <= 2 && (r.width > W.width * 0.5 || r.height > W.height * 0.5);
  // Text: every non-blank text node, by its own line boxes.
  try {
    const tw = document.createTreeWalker(wrap, NodeFilter.SHOW_TEXT, { acceptNode: n => (/\S/.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
    const rg = document.createRange();
    for (let n = tw.nextNode(); n; n = tw.nextNode()) { rg.selectNodeContents(n); [...rg.getClientRects()].forEach(add); }
  } catch (_) {}
  // Cells, tiles, controls and SVG marks.
  wrap.querySelectorAll('td, th, button, input, select, img, circle, ellipse, polygon, polyline, path, line, rect, .tc-viz-annot, [style*="background"]').forEach(el => {
    const r = el.getBoundingClientRect();
    if (big(r) || gridLine(r)) return;
    // A plot's controls bar: its buttons and words count, its shading doesn't, so the tools can take its empty end
    // instead of a strip of their own (Jun, 31 Oct).
    if (el.classList && el.classList.contains('viz-ctl-row')) return;
    if (el.matches('[style*="background"]') && !el.matches('td, th, .tc-viz-annot')) {
      const bg = getComputedStyle(el).backgroundColor;
      if (!bg || bg === 'transparent' || /rgba\(.*,\s*0\)$/.test(bg)) return;
    }
    add(r);
  });
  // Chart.js canvases: legend, title, axes, and each bar / point where it ends up.
  wrap.querySelectorAll('canvas').forEach(cv => {
    const ch = (typeof Chart !== 'undefined' && Chart.getChart) ? Chart.getChart(cv) : null;
    if (!ch) return;
    const C = cv.getBoundingClientRect();
    const box = (b) => b && add({ left: C.left + b.left, right: C.left + b.right, top: C.top + b.top, bottom: C.top + b.bottom, width: b.right - b.left, height: b.bottom - b.top });
    // The legend by its items (its block spans the whole width, though the items sit centred).
    if (ch.legend && ch.legend.options && ch.legend.options.display !== false) {
      const hb = ch.legend.legendHitBoxes;
      if (Array.isArray(hb) && hb.length) hb.forEach(b => box({ left: b.left, right: b.left + b.width, top: b.top, bottom: b.top + b.height }));
      else box(ch.legend);
    }
    if (ch.titleBlock && ch.titleBlock.options && ch.titleBlock.options.display) box(ch.titleBlock);
    Object.values(ch.scales || {}).forEach(sc => { if (sc.options && sc.options.display !== false) box(sc); });
    (ch.data.datasets || []).forEach((_, di) => {
      const meta = ch.getDatasetMeta(di);
      if (!meta || meta.hidden) return;
      (meta.data || []).forEach(el => {
        let p; try { p = el.getProps(['x', 'y', 'base', 'width', 'height', 'horizontal'], true); } catch (_) { p = el; }
        if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
        if (Number.isFinite(p.base) && (Number.isFinite(p.width) || Number.isFinite(p.height))) {
          const hz = !!p.horizontal, half = ((hz ? p.height : p.width) || 0) / 2;
          box(hz ? { left: Math.min(p.x, p.base), right: Math.max(p.x, p.base), top: p.y - half, bottom: p.y + half }
                 : { left: p.x - half, right: p.x + half, top: Math.min(p.y, p.base), bottom: Math.max(p.y, p.base) });
        } else box({ left: p.x - 6, right: p.x + 6, top: p.y - 6, bottom: p.y + 6 });
      });
    });
  });
  return out;
}
function _vizPlaceTools() {
  if (typeof document === 'undefined') return;
  const host = document.querySelector('.viz-canvas-host'), wrap = document.getElementById('tc-viz-canvas-wrap');
  const tools = host && host.querySelector('.viz-plot-tools'), dock = tools && tools.parentElement;
  if (!tools || !wrap || !wrap.getBoundingClientRect) return;
  // The dock is sticky (Jun, 23 Oct: on a tall plot the corner scrolled away): first in the host for a top corner,
  // last for a bottom one, so the tools stay on screen while any of the plot is.
  // The page's own sticky header (Compare's selection bar + table head, Stability's control bar) covers the top of
  // the scroll area: a top dock sticks just below it, not under it (Jun, 23 Oct).
  if (dock && dock.style) dock.style.top = (_vizStickyHeadClear(host) + 8) + 'px';
  const dockAt = (k) => {
    if (!dock || !dock.classList || !dock.classList.contains('viz-tools-dock')) return;
    const bottom = k === 'br' || k === 'bl';
    dock.classList.toggle('at-bottom', bottom);
    dock.classList.toggle('at-bar', k === 'bar');
    if (bottom) { if (host.lastElementChild !== dock) host.appendChild(dock); }
    else if (host.firstElementChild !== dock) host.insertBefore(dock, host.firstElementChild);
  };
  // Within one draw the strip only gets added (each draw starts without it, _vizPlaceToolsSoon): measuring a chart
  // laid out for the strip without it would flip back and forth.
  if (host.classList.contains('viz-tools-gutter')) return;
  tools.dataset.corner = 'tr';
  tools.style.top = tools.style.right = '';
  wrap.querySelectorAll('[data-tools-room]').forEach(b => { b.style.paddingRight = b.dataset.toolsRoom; delete b.dataset.toolsRoom; });
  const H = host.getBoundingClientRect(), tw = tools.offsetWidth, th = tools.offsetHeight;
  if (!H.width || !tw) return;
  const ink = _vizInkBoxes(wrap), m = 8, pad = 3;   // 8px off the plot's edges (Jun, 23 Oct: more room from the border)
  const at = { tr: [H.right - m - tw, H.top + m], tl: [H.left + m, H.top + m], br: [H.right - m - tw, H.bottom - m - th], bl: [H.left + m, H.bottom - m - th] };
  // They start where the plot starts (Jun, 23 Oct): a bottom corner only when the whole plot fits on screen; a taller
  // one (a long Grouped bar) keeps them at the top, in a clear top corner or the strip above.
  const sc = document.getElementById('content');
  const room = sc ? sc.clientHeight - _vizStickyHeadClear(host) - 16 : Infinity;
  const corners = H.height <= room ? ['tr', 'tl', 'br', 'bl'] : ['tr', 'tl'];
  for (const k of corners) {
    const [x, y] = at[k], r = { x0: x - pad, x1: x + tw + pad, y0: y - pad, y1: y + th + pad };
    if (!ink.some(b => b.x0 < r.x1 && b.x1 > r.x0 && b.y0 < r.y1 && b.y1 > r.y0)) { tools.dataset.corner = k; dockAt(k); return; }
  }
  // No clear corner: the empty right end of one of the plot's controls bars, the bottom one first, before a strip of
  // their own (Jun, 1 Nov: a long top bar cost a whole row). Centred on the bar's content; on screen at the start.
  // A bar's controls sit centred, so a full-looking end can still make room: they re-centre in the rest, kept only
  // when the bar stays one height (no extra line).
  const bars = [...wrap.querySelectorAll('.viz-ctl-row, [data-viz-bar]')].reverse();
  const spot = (bar) => {
    const R = bar.getBoundingClientRect(), cs = getComputedStyle(bar), pt = parseFloat(cs.paddingTop) || 0, pb = parseFloat(cs.paddingBottom) || 0;
    const x = R.right - m - tw, y = R.top + pt + Math.max(0, (R.height - pt - pb - th) / 2);
    return { R, x, y, r: { x0: x - pad, x1: x + tw + pad, y0: y - pad, y1: y + th + pad } };
  };
  const clear = (q, boxes) => q.x - pad >= q.R.left && !boxes.some(b => b.x0 < q.r.x1 && b.x1 > q.r.x0 && b.y0 < q.r.y1 && b.y1 > q.r.y0);
  for (const bar of bars) {
    let q = spot(bar);
    if (!q.R.height || q.R.bottom - H.top > room) continue;
    if (!clear(q, ink)) {
      const h0 = q.R.height, old = bar.style.paddingRight;
      bar.style.paddingRight = (tw + 2 * m) + 'px';
      q = spot(bar);
      if (q.R.height === h0 && clear(q, _vizInkBoxes(wrap))) bar.dataset.toolsRoom = old;
      else { bar.style.paddingRight = old; continue; }
    }
    const { x, y, R } = q;
    tools.dataset.corner = 'bar'; dockAt('bar');
    tools.style.top = Math.round(y - H.top) + 'px'; tools.style.right = Math.round(H.right - R.right + m) + 'px';
    return;
  }
  dockAt('tr');
  host.classList.add('viz-tools-gutter');
  // The strip reflows the plot; a table or SVG follows by layout, a chart on the resize it hears.
  if (typeof window !== 'undefined' && window.dispatchEvent) { try { window.dispatchEvent(new Event('resize')); } catch (_) {} }
}
// How far down the scroll area a sticky page header reaches once stuck (its top, often negative, plus its height).
const _VIZ_STICKY_HEADS = '#content .tc-sticky-head, #content .fl-ctlbar';
function _vizStickyHeadClear(host) {
  let y = 0;
  try {
    document.querySelectorAll(_VIZ_STICKY_HEADS).forEach(el => {
      if (host && el.contains(host)) return;
      const cs = getComputedStyle(el);
      if (cs.position !== 'sticky' || cs.display === 'none') return;
      y = Math.max(y, (parseFloat(cs.top) || 0) + el.offsetHeight);
    });
  } catch (_) {}
  return Math.max(0, Math.round(y));
}
let _vizToolsT = null, _vizToolsRO = null;
function _vizPlaceToolsSoon() {
  if (typeof requestAnimationFrame !== 'function' || typeof setTimeout !== 'function') return;
  try {   // a new draw starts at top-right, without the strip
    const host = document.querySelector('.viz-canvas-host'), tools = host && host.querySelector('.viz-plot-tools');
    if (host) host.classList.remove('viz-tools-gutter');
    if (tools) { tools.dataset.corner = 'tr'; tools.style.top = tools.style.right = ''; const dock = tools.parentElement; if (dock && dock.classList.contains('viz-tools-dock')) { dock.classList.remove('at-bottom', 'at-bar'); if (host.firstElementChild !== dock) host.insertBefore(dock, host.firstElementChild); } }
  } catch (_) {}
  requestAnimationFrame(() => _vizPlaceTools());
  // Again once a chart's entry animation and late layout have settled.
  if (_vizToolsT) clearTimeout(_vizToolsT);
  _vizToolsT = setTimeout(() => { _vizToolsT = null; _vizPlaceTools(); }, 450);
  // And when the plot box changes size (window, divider, a strip).
  try {
    const wrap = document.getElementById('tc-viz-canvas-wrap');
    if (wrap && typeof ResizeObserver === 'function' && (!_vizToolsRO || _vizToolsRO._el !== wrap)) {
      if (_vizToolsRO) _vizToolsRO.disconnect();
      let rt = null;
      _vizToolsRO = new ResizeObserver(() => { if (rt) clearTimeout(rt); rt = setTimeout(() => _vizPlaceTools(), 150); });
      _vizToolsRO._el = wrap; _vizToolsRO.observe(wrap);
      // and when a sticky page header grows or shrinks (Show controls, a wrapped bar), so the dock clears it.
      document.querySelectorAll(_VIZ_STICKY_HEADS).forEach(el => _vizToolsRO.observe(el));
    }
  } catch (_) {}
}
function _vizPlotToolsHtml() {
  const lock = _vizChartOutLocked(), n = _vizPlotAnnotCount(_vizState.type);
  const pro = lock ? ' <span class="fl-pro" aria-hidden="true"></span>' : '';
  return `<div class="viz-plot-tools" role="toolbar" aria-label="${flMsg('ui.viz.plot_actions', null, "Plot actions")}" data-html2canvas-ignore>
    <button type="button" class="viz-tool" onclick="_vizDownloadPNG()" data-tip="${lock ? flMsg('ui.viz.png_pro', null, "PNG export is Pro. The plot is free") : flMsg('ui.viz.download_plot', null, "Download the plot")}"><img class="emoji-icon-sm" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> PNG${pro}</button>
    <button type="button" class="viz-tool${n ? ' has-notes' : ''}" onclick="_vizAddAnnotation()" data-tip="${lock ? flMsg('ui.viz.notes_pro', null, "Notes are Pro. The plot is free") : flMsg('ui.viz.note_drag', null, "Drag to place, double-click to edit")}"><img class="emoji-icon-sm" src="icns-svg/actions/add.svg?v=d4e567093c" alt=""> ${flMsg('ui.viz.add_note', null, "Add note")}${n ? ' (' + n + ')' : ''}${pro}</button>
  </div>`;
}
function _vizPanelHtml() {
  const collapsed = _vizState.collapsed;
  const _plots = _vizVisiblePlots();
  // A short plot list (Stability's 4) rides inline in the header; a long one
  // (Compare's ~15) keeps its own strip below, grouped.
  const chipsInline = _plots.length <= 6;
  const groupOf = id => _VIZ_GROUPS.find(g => g.id === id) || null;
  const chipHtml = p => {
    const isActive = p.id === _vizState.type;
    const locked = _vizPlotLocked(p);
    const c = (groupOf(p.group) || {}).color || '#2563eb';
    return `<button class="viz-plot-chip" data-plot="${esc(p.id)}"${p.requiresReplicates ? ' data-needs-rep="1"' : ''}${p.minItems > 1 ? ` data-min-items="${p.minItems}"` : ''} onclick="${locked ? `_vizPlotUpsell('${escJsAttr(p.id)}')` : `_vizSelectPlot('${escJsAttr(p.id)}')`}"
       ${locked ? `data-tip="${flMsg('ui.viz.pro_feature', null, "A Pro feature")}"` : p.requiresReplicates ? `data-tip="${flMsg('ui.viz.need_replicates', null, "Needs items with 2+ tests")}"` : p.minItems > 1 ? `data-tip="${flMsg('ui.viz.need_items', { p0: p.minItems }, "Needs {{p0}}+ items")}"` : p.tip ? `data-tip="${esc(p.tip)}"` : ''} aria-pressed="${isActive}"
       style="display:inline-flex;align-items:center;padding:2px 8px;border-radius:9999px;
              border:1px solid ${isActive ? c : 'var(--border)'};
              background:${isActive ? c : 'var(--dk-surface, #fff)'};
              color:${isActive ? '#fff' : 'var(--dk-text, #0f172a)'};
              font-size:10.5px;font-weight:${isActive ? '700' : '500'};
              cursor:pointer;white-space:nowrap;flex-shrink:0">
      <span class="viz-chip-lbl" data-label="${esc(p.label)}">${esc(p.label)}</span>${locked ? ' <span class="fl-pro" aria-hidden="true"></span>' : ''}
    </button>`;
  };
  const chips = _plots.map(chipHtml).join('');
  // Grouped strip: each group keeps its label with its chips when wrapping.
  // A host's `lead` plot (Formula Compare's Composition) opens the strip, ahead
  // of the question groups.
  const leadPlots = _plots.filter(p => p.lead && !groupOf(p.group));
  const stripChips = (leadPlots.length ? `<span class="viz-chip-group">${leadPlots.map(chipHtml).join('')}</span>` : '') + _VIZ_GROUPS.map(g => {
    const ps = _plots.filter(p => p.group === g.id);
    return ps.length ? `<span class="viz-chip-group"><span class="viz-chip-group-lbl" style="color:${g.fg}" title="${esc(g.tip)}">${esc(g.label)}</span>${ps.map(chipHtml).join('')}</span>` : '';
  }).join('') + (() => {
    const rest = _plots.filter(p => !groupOf(p.group) && !p.lead);
    return rest.length ? `<span class="viz-chip-group">${rest.map(chipHtml).join('')}</span>` : '';
  })();
  if (collapsed) {
    return `
      <div id="test-compare-viz-wrap" style="margin-top:10px;padding:8px 10px;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:12px">
        <button onclick="_vizToggleCollapse()" style="display:flex;align-items:center;gap:8px;width:100%;background:none;border:none;cursor:pointer;font-family:inherit;padding:0;text-align:left">
          <span style="font-size:13px;line-height:1"><span class="fl-tri fl-tri-right"></span></span>
          <span style="font-size:11.5px;font-weight:700;color:var(--dk-text, #0f172a);letter-spacing:0.03em;text-transform:uppercase"><img class="emoji-icon-sm" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt=""> ${flMsg('ui.viz.visualize', null, "Visualize")}</span>
          <span style="font-size:11.5px;color:var(--dk-muted, #64748b)">${flMsg('ui.viz.plot_types', { p0: _VIZ_PLOTS.length }, "{{p0}} plot types available")}</span>
          <span style="flex:1"></span>
        </button>
      </div>`;
  }
  return `
    <div id="test-compare-viz-wrap" style="margin-top:10px;padding:10px 12px;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:12px;display:flex;flex-direction:column;gap:8px;min-height:calc(380px - var(--fl-hint-gap, 0px))">
      <!-- Header row: collapse + title + PNG (primary action) + Notes toggle
           + scope status (if custom) on the left;
           Param / Y-scale controls pushed to the right with flex:1 spacer. -->
      <div class="fl-print-hide" style="display:flex;align-items:center;gap:6px 12px;flex-wrap:wrap">
        <button onclick="_vizToggleCollapse()" style="background:none;border:none;cursor:pointer;font-family:inherit;font-size:13px;line-height:1;padding:0;color:var(--dk-text-3, #475569)" aria-label="${flMsg('ui.test.collapse', null, "Collapse")}"><span class="fl-tri fl-tri-down"></span></button>
        <span style="font-size:11.5px;font-weight:700;color:var(--dk-text, #0f172a);letter-spacing:0.03em;text-transform:uppercase"><img class="emoji-icon-sm" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt=""> ${flMsg('ui.viz.visualize', null, "Visualize")}</span>
        <!-- Plot-type chips on the SAME wrapping row as the title (build 29w):
             a short list inline, a long one as its question groups, instead of
             a header row plus a strip that took two more rows. -->
        ${chipsInline ? `<span class="viz-plot-chips-inline" style="display:inline-flex;align-items:center;gap:5px;flex-wrap:wrap">${chips}</span>` : stripChips}
        ${(_vizAdapter && _vizAdapter.headerControlsHtml)
          ? (typeof _vizAdapter.headerControlsHtml === 'function' ? _vizAdapter.headerControlsHtml() : _vizAdapter.headerControlsHtml)
          : ''}
      </div>
      <div class="fl-print-hide" style="border-bottom:1px dashed var(--border)"></div>
      <div class="viz-print-title" style="display:none;font-weight:700">${esc((_vizVisiblePlots().find(p => p.id === _vizState.type) || {}).label || '')}</div>
      <!-- Canvas / SVG / HTML mount -->
      <!-- PNG / Add note sit INSIDE the plot's top-right corner (Jun, 22 Oct): they act on the plot. A host around the
           canvas box holds them, so a redraw (which rewrites the box) never touches them, and the PNG (which captures
           the box) never shows them. Faint until the plot is hovered; a plot with notes keeps its count bright. -->
      <div class="viz-canvas-host">
        <div class="viz-tools-dock">${_vizPlotToolsHtml()}</div>
        <div id="tc-viz-canvas-wrap" data-base-min="calc(340px - var(--fl-hint-gap, 0px))" style="flex:1;min-height:calc(340px - var(--fl-hint-gap, 0px));position:relative;display:flex;align-items:stretch;justify-content:stretch">
          <div id="tc-viz-empty" style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center">Select 2+ items to render the plot.</div>
        </div>
      </div>
      <!-- ONE row of chart options under the plot (build 29z): Sort | Transpose ·
           Values | axis scale · Grid lines. They were split above / below the
           chart, two rows for at most five controls. -->
      <div id="tc-viz-axis-row" style="display:${_vizCtlRowHtml() ? 'flex' : 'none'};justify-content:center;align-items:center;gap:6px 14px;flex-wrap:wrap">${_vizCtlRowHtml()}</div>
      <!-- Caption / explanation under the plot -->
      <div id="tc-viz-caption" style="font-size:11px;color:var(--dk-muted, #64748b);line-height:1.5;padding-top:6px;border-top:1px dashed var(--border);text-align:center"></div>
    </div>`;
}

// ---- On-plot annotations (DOE-Matrix-style) ------------------------
// Draggable rich-text overlays positioned directly on top of the
// chart. Per-plot state (each plot type keeps its own notes). Position
// in pixel coords relative to #tc-viz-canvas-wrap — simpler than data
// coords and works for every plot type (Chart.js, SVG, HTML table).
//
// Persistence + render lifecycle:
//   - State lives at _vizState.plotAnnotations[plotId]
//   - On each _vizRender, after the plot mounts, the annotation
//     layer is (re-)appended to #tc-viz-canvas-wrap and populated.
//   - Drag handlers are bound once per layer (won't double-bind).

let _vizAnnotQuill = null;

function _vizPlotAnnotCount(plotId) {
  return (_vizState.plotAnnotations?.[plotId] || []).length;
}
function _vizCurrentAnnots() {
  return _vizState.plotAnnotations[_vizState.type] || [];
}

function _vizAddAnnotation() {
  if (_vizChartOutGate('note')) return;
  _vizOpenAnnotationEditor({
    id: 'an_' + Math.random().toString(36).slice(2, 10),
    x: null, y: null, // null = drop at canvas center on save
    html: '', bg: true,
  }, /* isNew */ true);
}

function _vizEditAnnotation(id) {
  const annot = _vizCurrentAnnots().find(a => a.id === id);
  if (annot) _vizOpenAnnotationEditor({ ...annot }, false);
}

function _vizDeleteAnnotation(id) {
  const plotId = _vizState.type;
  const arr = _vizState.plotAnnotations[plotId] || [];
  _vizState.plotAnnotations[plotId] = arr.filter(a => a.id !== id);
  _vizPersist();
  _vizRefreshAnnotationsLayer();
  // Update the "Add note (N)" count chip in the header
  const wrap = document.getElementById('test-compare-viz-wrap');
  if (wrap) {
    _vizCarryHeight(() => { wrap.outerHTML = _vizPanelHtml(); });
    requestAnimationFrame(() => _vizRender());
  }
}

function _vizOpenAnnotationEditor(annot, isNew) {
  if (typeof showModal !== 'function') return;
  showModal(isNew ? flMsg('ui.viz.new_plot_note', null, "New plot note") : '<img class="svg-icon" src="icns-svg/actions/edit.svg?v=a518740d86" alt=""> ' + flMsg('ui.viz.edit_plot_note', null, "Edit plot note"), `
    <div class="tc-viz-annot-editor-host">
      <div id="tc-viz-annot-editor-mount" style="min-height:160px"></div>
    </div>
    <div style="margin-top:12px;display:flex;align-items:center;gap:14px;flex-wrap:wrap;font-size:12px">
      <label style="display:flex;align-items:center;gap:6px;cursor:pointer;text-transform:none;letter-spacing:0;font-weight:400">
        <input type="checkbox" id="tc-viz-annot-bg" ${annot.bg ? 'checked' : ''} style="width:14px;height:14px;cursor:pointer" />
        <span><strong style="font-weight:600">${flMsg('ui.viz.opaque_bg', null, "Opaque background")} <span style="color:var(--dk-faint, #94a3b8)">${flMsg('ui.viz.opaque_bg_hint', null, "(non-transparent labels)")}</span></span>
      </label>
      <span style="flex:1"></span>
      ${!isNew ? `<button type="button" class="btn btn-danger btn-sm" onclick="(function(){_vizDeleteAnnotation('${escJsAttr(annot.id)}');closeModal();})()" title="${flMsg('ui.viz.remove_note_title', null, "Remove this note from the plot")}">${flMsg('ui.docs.confirm_delete', null, "Delete")}</button>` : ''}
    </div>
  `, () => {
    if (!_vizAnnotQuill) return false;
    const html = _vizAnnotQuill.root.innerHTML.trim();
    if (!html || html === '<p><br></p>') { flRefuse(flMsg('ui.viz.note_empty', null, "Type something into the note first.")); return false; }
    annot.html = html;
    annot.bg = !!document.getElementById('tc-viz-annot-bg')?.checked;
    _vizSaveAnnotation(annot, isNew);
    return true;
  });
  // Mount Quill on next tick (modal needs to be in DOM first)
  requestAnimationFrame(() => {
    const mount = document.getElementById('tc-viz-annot-editor-mount');
    if (!mount || typeof Quill === 'undefined') return;
    _vizAnnotQuill = new Quill(mount, {
      theme: 'snow',
      bounds: flQuillBounds(mount),
      placeholder: flMsg('ui.viz.note_placeholder', null, "e.g. \"OOC point — investigate filter step\""),
      modules: {
        toolbar: [
          ['bold', 'italic', 'underline'],
          [{ list: 'ordered' }, { list: 'bullet' }],
          ['link'],
          ['clean'],
        ],
      },
    });
    flQuillTips(_vizAnnotQuill);
    if (annot.html) {
      _vizAnnotQuill.clipboard.dangerouslyPasteHTML(0, annot.html);
    }
    _vizAnnotQuill.focus();
    // Make the editor pane comfortable
    const ed = mount.querySelector('.ql-editor');
    if (ed) ed.style.minHeight = '120px';
  });
}

function _vizSaveAnnotation(annot, isNew) {
  const plotId = _vizState.type;
  if (!_vizState.plotAnnotations[plotId]) _vizState.plotAnnotations[plotId] = [];
  const arr = _vizState.plotAnnotations[plotId];
  // First-save: drop at center of the canvas wrap so the user can see it
  if (annot.x == null || annot.y == null) {
    const wrap = document.getElementById('tc-viz-canvas-wrap');
    if (wrap) {
      const r = wrap.getBoundingClientRect();
      annot.x = Math.round(r.width / 2);
      annot.y = Math.round(r.height / 2);
    } else {
      annot.x = 200; annot.y = 150;
    }
  }
  const idx = arr.findIndex(a => a.id === annot.id);
  if (idx >= 0) arr[idx] = annot; else arr.push(annot);
  _vizPersist();
  // Repaint just the layer; if this was a brand-new note also refresh
  // the panel header so the "(N)" count updates.
  _vizRefreshAnnotationsLayer();
  if (isNew) {
    const wrap = document.getElementById('test-compare-viz-wrap');
    if (wrap) {
      _vizCarryHeight(() => { wrap.outerHTML = _vizPanelHtml(); });
      requestAnimationFrame(() => _vizRender());
    }
  }
}

// (Re)mount the absolutely-positioned overlay layer on top of the
// canvas wrap. Layer is purely additive: chart's html/canvas stays
// untouched. pointer-events:none on the layer lets chart hover keep
// working; per-annot pointer-events:auto re-enables interaction on
// the notes themselves.
function _vizRefreshAnnotationsLayer() {
  const wrap = document.getElementById('tc-viz-canvas-wrap');
  if (!wrap) return;
  // Reuse existing layer if it survived an HTML rewrite; otherwise create
  let layer = wrap.querySelector(':scope > .tc-viz-annot-layer');
  if (!layer) {
    layer = document.createElement('div');
    layer.className = 'tc-viz-annot-layer';
    wrap.appendChild(layer);
  }
  const annots = _vizCurrentAnnots();
  layer.innerHTML = annots.map(a => `
    <div class="tc-viz-annot${a.bg === false ? ' tc-viz-annot-transparent' : ''}" data-id="${esc(a.id)}"
         style="left:${a.x}px;top:${a.y}px"
         title="${flMsg('ui.viz.annot_move_tip', null, "Drag to move · double-click to edit")}">
      <div class="tc-viz-annot-content">${a.html}</div>
      <button class="tc-viz-annot-del" onclick="event.stopPropagation();_vizDeleteAnnotation('${escJsAttr(a.id)}')" aria-label="${flMsg('ui.viz.remove_note', null, "Remove this note")}"><span class="fl-cross" aria-hidden="true"></span></button>
    </div>`).join('');
  _vizBindAnnotDrag(layer);
}

function _vizBindAnnotDrag(layer) {
  if (layer._tcDragBound) return;
  layer._tcDragBound = true;
  let dragging = null, ox = 0, oy = 0;
  layer.addEventListener('mousedown', (e) => {
    // Ignore mousedowns on the × delete button so click reaches it
    if (e.target.closest('.tc-viz-annot-del')) return;
    const el = e.target.closest('.tc-viz-annot');
    if (!el) return;
    if (e.button !== 0) return;
    dragging = el;
    const r = el.getBoundingClientRect();
    // We translate(-50%, -50%), so the left/top in style is the CENTER
    ox = e.clientX - r.left - r.width / 2;
    oy = e.clientY - r.top  - r.height / 2;
    el.classList.add('tc-viz-annot-dragging');
    e.preventDefault();
    e.stopPropagation();
  });
  layer.addEventListener('dblclick', (e) => {
    const el = e.target.closest('.tc-viz-annot');
    if (!el) return;
    _vizEditAnnotation(el.dataset.id);
  });
  // Move + release on document so the drag survives leaving the layer
  document.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const parent = dragging.parentElement; if (!parent) return;
    const pr = parent.getBoundingClientRect();
    const x = Math.max(0, Math.min(pr.width,  e.clientX - pr.left - ox));
    const y = Math.max(0, Math.min(pr.height, e.clientY - pr.top  - oy));
    dragging.style.left = x + 'px';
    dragging.style.top  = y + 'px';
  });
  document.addEventListener('mouseup', () => {
    if (!dragging) return;
    const el = dragging;
    const id = el.dataset.id;
    el.classList.remove('tc-viz-annot-dragging');
    dragging = null;
    // Persist the new pixel position
    const arr = _vizCurrentAnnots();
    const a = arr.find(x => x.id === id);
    if (a) {
      a.x = parseFloat(el.style.left);
      a.y = parseFloat(el.style.top);
      _vizPersist();
    }
  });
}


// ---- Stock-plot option rows ------------------------------------------
// Same treatment as the Stability charts: on/off settings are checkboxes in a
// centred row ABOVE the plot, the Y-axis choice is a segmented control in a
// row UNDER it, and each only appears on the plots it actually changes (the
// header's Transpose / Y select used to show on every plot, dead on most).
const _VIZ_Y_PLOTS = {
  bar:       [['linear', flMsg('ui.viz.linear', null, "Linear")], ['log', flMsg('ui.viz.log', null, "Log")], ['normalized', flMsg('ui.viz.normalized', null, "Normalized")]],
  errorbars: [['linear', flMsg('ui.viz.linear', null, "Linear")], ['log', flMsg('ui.viz.log', null, "Log")]],
  box:       [['linear', flMsg('ui.viz.linear', null, "Linear")], ['log', flMsg('ui.viz.log', null, "Log")]],
  trend:     [['linear', flMsg('ui.viz.linear', null, "Linear")], ['log', flMsg('ui.viz.log', null, "Log")]],
};
const _VIZ_TRANSPOSE_PLOTS = new Set(['bar', 'heatmap', 'radar', 'parallel', 'zscore', 'passfail', 'cpk']);   // errorbars: one panel per parameter since 29u, nothing to transpose
const _VIZ_VALUES_PLOTS    = new Set(['bar', 'trend', 'errorbars', 'box', 'histogram', 'zscore', 'passrate', 'pareto', 'spec', 'delta', 'desirability']);   // not radar / parallel / scatter matrix (a number per vertex / axis crossing is clutter), not heatmap / pass-fail tiles (they always show theirs)
const _VIZ_GRID_PLOTS      = new Set(['bar', 'errorbars', 'box', 'trend', 'zscore', 'histogram', 'pareto', 'passrate', 'delta', 'desirability', 'pca', 'radar']);
function _vizGridOn() { return !(_vizState && _vizState.hideGrid); }
const _VIZ_LABEL_PLOTS = new Set(['pca']);
function _vizLabelsOn() { return !(_vizState && _vizState.hideLabels); }
function _vizCheckHtml(key, label, title, on) {
  return `<label class="stab-check"${title ? ` data-tip="${esc(title)}"` : ''}><input type="checkbox" ${on ? 'checked' : ''} onchange="_vizSetOpt('${key}', this.checked)"><span>${esc(label)}</span></label>`;
}
// ---- Bar sort (build 29r) -------------------------------------------------
// Grouped bar (and a host plot that opts in with usesBarSort, e.g. Formula
// Compare's Composition) order their categories by: amount (largest first),
// difference (biggest gap between the items first) or name. A host lists what
// makes sense for its data in adapter.barSorts: amount only means something
// when every category shares a unit (Formula Compare's wt%), so Compare
// Results, whose rows mix pH and cP, offers A–Z and a RELATIVE difference.
// 'table' = the host's own order (Compare Results: the comparison table's), the
// order these charts always had, so it stays the default there.
const _VIZ_BAR_SORT_LABELS = { table: [flMsg('ui.toolbar.table', null, "Table"), ''], amount: [flMsg('ui.col.amount', null, "Amount"), ''], diff: [flMsg('ui.viz.difference', null, "Difference"), flMsg('ui.viz.diff_tip', null, "Biggest gap between them first")], az: ['A–Z', ''] };
function _vizBarSorts() { return (_vizAdapter && Array.isArray(_vizAdapter.barSorts) && _vizAdapter.barSorts.length) ? _vizAdapter.barSorts : ['table', 'diff', 'az']; }
function _vizBarSortKey() { const all = _vizBarSorts(); return all.includes(_vizState && _vizState.barSort) ? _vizState.barSort : all[0]; }
// Order of the param indices for the active sort. `vals(pi)` = the numbers for
// param pi across items (nulls allowed). Absolute difference when the host says
// its values share a unit (diffMode 'absolute'), else relative to the larger |value|.
function _vizBarOrder(params, vals) {
  const key = _vizBarSortKey();
  const idx = params.map((_, i) => i);
  if (key === 'table') return idx;
  if (key === 'az') return idx.sort((a, b) => String(params[a]).localeCompare(String(params[b]), undefined, { sensitivity: 'base', numeric: true }));
  const nullAsZero = !!(_vizAdapter && _vizAdapter.missingIsZero);
  const nums = pi => vals(pi).map(v => (v == null || !isFinite(v)) ? (nullAsZero ? 0 : null) : +v).filter(v => v != null);
  const score = pi => {
    const v = nums(pi); if (!v.length) return -Infinity;
    const hi = Math.max(...v), lo = Math.min(...v);
    if (key === 'amount') return hi;
    const d = hi - lo;
    if (_vizAdapter && _vizAdapter.diffMode === 'absolute') return d;
    const m = Math.max(Math.abs(hi), Math.abs(lo));
    return m ? d / m : 0;
  };
  return idx.sort((a, b) => score(b) - score(a) || String(params[a]).localeCompare(String(params[b])));
}
function _vizBarSortHtml() {
  const cur = _vizBarSortKey();
  return `<span style="display:inline-flex;align-items:center;gap:4px 6px"><span style="font-size:10.5px;font-weight:600;color:var(--dk-faint, #94a3b8);text-transform:uppercase;letter-spacing:.04em;margin-right:2px">${flMsg('ui.toolbar.sort', null, "Sort")}</span>
    <span class="fl-seg-group sm" role="group" aria-label="${flMsg('ui.toolbar.sort', null, "Sort")}">${_vizBarSorts().map(k => {
      const [l, tip] = _VIZ_BAR_SORT_LABELS[k] || [k, ''];
      return `<button class="fl-seg${k === cur ? ' on' : ''}" aria-pressed="${k === cur}" onclick="_vizSetOpt('barSort','${k}')"${tip ? ` data-tip="${esc(tip)}"` : ''}>${esc(l)}</button>`;
    }).join('')}</span></span>`;
}
function _vizOptsRowHtml() {
  if (!_vizState) return '';
  if (_vizActivePlotIsCustom()) {
    const cp = (_vizAdapter.customPlots || []).find(p => p && p.id === _vizState.type);
    return cp && cp.usesBarSort ? _vizBarSortHtml() : '';
  }
  const t = _vizState.type, bits = [];
  if (_VIZ_TRANSPOSE_PLOTS.has(t)) bits.push(_vizCheckHtml('transpose', flMsg('ui.viz.transpose', null, "Transpose"), flMsg('ui.viz.transpose_tip', null, "Swap categories ↔ series: items become the categories and parameters the colored series"), !!_vizState.transpose));
  if (_VIZ_VALUES_PLOTS.has(t)) bits.push(_vizCheckHtml('showValues', flMsg('ui.stab.values', null, "Values"), '', !!_vizState.showValues));
  // PCA writes each item's name beside its point; a dense cluster piles them up (Jun, 22 Oct). Off = the dots, their
  // hover tip and the colour key below. Stored inverted (as Grid lines is), so the names stay on until switched off.
  if (_VIZ_LABEL_PLOTS.has(t)) bits.push(_vizCheckHtml('hideLabels', flMsg('ui.viz.data_labels', null, "Data labels"), '', !_vizState.hideLabels));
  // The arrows (one per parameter) explain the map but crowd a dense one; off = the dots alone.
  if (t === 'pca') bits.push(_vizCheckHtml('hideArrows', flMsg('ui.viz.arrows', null, "Arrows"), flMsg('ui.viz.arrows_tip', null, "An arrow per parameter, pointing where it runs high"), !_vizState.hideArrows));
  // Radar's spec scaling (44z) is on by default; off = every axis scaled to the items picked, as before.
  if (t === 'radar' && _vizRadarHasSpec()) bits.push(_vizCheckHtml('hideSpecLimits', flMsg('ui.viz.spec_limits', null, "Spec limits"), flMsg('ui.viz.spec_limits_tip', null, "Scale each axis to its spec: in spec = between the dashed rings. Off = scaled to the items picked"), !_vizState.hideSpecLimits));
  if (t === 'radar') bits.push(_vizCheckHtml('hideFill', flMsg('ui.viz.shading', null, "Shading"), '', !_vizState.hideFill));
  const sort = (t === 'bar' || t === 'heatmap' || t === 'errorbars' || t === 'box' || t === 'delta') ? _vizBarSortHtml() : '';
  return [sort, bits.join('')].filter(Boolean).join(_VIZ_CTL_SEP);
}
const _VIZ_CTL_SEP = '<span aria-hidden="true" style="width:1px;height:16px;background:var(--border);flex-shrink:0"></span>';
// The whole options row: what is plotted, then how the axes are drawn.
function _vizCtlRowHtml() {
  return [_vizOptsRowHtml(), _vizAxisRowHtml(), _vizScopeRowHtml()].filter(Boolean).join(_VIZ_CTL_SEP);
}
// The chart's scope (narrowed by clicking table headers, or a box on the PCA map), with Reset scope: last in the row
// under the plot (Jun, 23 Oct: it sat in the header, away from the chart it changes).
function _vizScopeRowHtml() {
  if (!_vizState || !_vizScopeIsCustom()) return '';
  const ni = (_vizState.itemFilter || []).length, np = (_vizState.paramFilter || []).length;
  return `<span style="display:inline-flex;align-items:center;gap:6px">
    <span style="font-size:11px;color:var(--dk-blue-fg, #2563eb);background:var(--dk-blue-bg2, #dbeafe);padding:2px 8px;border-radius:9999px;font-weight:600" data-tip="${flMsg('ui.viz.scope_tip', null, "The chart shows only these: picked by clicking item / parameter headers in the table, or a box on the PCA map")}">${flMsg('ui.viz.scope_colon', null, "Scope:")} ${ni || flMsg('ui.viz.all', null, "all")} ${ni === 1 ? flMsg('ui.viz.item_singular', null, "item") : flMsg('ui.viz.item_plural', null, "items")} × ${np || flMsg('ui.viz.all', null, "all")} ${np === 1 ? flMsg('ui.viz.param_singular', null, "parameter") : flMsg('ui.tpl.ex_parameters', null, "parameters")}</span>
    <button type="button" onclick="_vizResetScope()" data-tip="${flMsg('ui.viz.reset_scope_tip', null, "Show every picked item and parameter again")}"
      style="padding:2px 8px;border:1px solid var(--border);background:var(--dk-surface, #fff);color:var(--dk-text-3, #475569);border-radius:6px;font-size:11px;cursor:pointer"><span class="fl-ar fl-undo"></span> ${flMsg('ui.viz.reset_scope', null, "Reset scope")}</button>
  </span>`;
}
// The row UNDER the chart: how the axes are drawn. Y axis scale, and Grid lines
// (moved down from the row above in build 29j, as on Stability — it changes how
// the axes look, not what is plotted). Each part shows only on plots it affects.
function _vizAxisRowHtml() {
  if (!_vizState || _vizActivePlotIsCustom()) return '';
  const t = _vizState.type, parts = [];
  const opts = _VIZ_Y_PLOTS[t];
  if (opts) {
    const cur = opts.some(([v]) => v === _vizState.yScale) ? _vizState.yScale : 'linear';
    const tips = { normalized: flMsg('ui.viz.normalized_tip', null, "Each parameter scaled 0–1 so mixed-scale parameters compare on equal footing") };   // only the one the label doesn't explain (Jun, 30 Oct)
    parts.push(`<span style="display:inline-flex;align-items:center;gap:4px 6px"><span style="font-size:10.5px;font-weight:600;color:var(--dk-faint, #94a3b8);text-transform:uppercase;letter-spacing:.04em;margin-right:2px">${_vizBarHorizontal() ? flMsg('ui.viz.x_axis', null, "X axis") : flMsg('ui.viz.y_axis', null, "Y axis")}</span>
    <span class="fl-seg-group sm" role="group">${opts.map(([v, l]) =>
      `<button class="fl-seg${v === cur ? ' on' : ''}" aria-pressed="${v === cur}" onclick="_vizSetOpt('yScale','${v}')"${tips[v] ? ` data-tip="${esc(tips[v])}"` : ''}>${esc(l)}</button>`).join('')}</span></span>`);
  }
  // Filled in by the renderer (_vizYTargetSet), which knows what is on screen.
  // Include 0 (Jun, 10 Dec; Stability's name): Box plot and Trend zoom to the readings; this takes the axis down to 0 to judge how big a gap is.
  if ((t === 'box' || t === 'trend') && _vizState.yScale !== 'log') parts.push(`<span class="viz-yzero">${_vizYZeroHtml()}</span>`);
  if (_VIZ_RANGE_PLOTS.has(t)) parts.push(`<span class="stab-yr" data-plot="viz">${_vizYRangeInner()}</span>`);
  if (_VIZ_GRID_PLOTS.has(t)) parts.push(_vizCheckHtml('hideGrid', flMsg('ui.viz.grid_lines', null, "Grid lines"), '', _vizGridOn()));
  return parts.join('');
}
function _vizRefreshOptRows() {
  const row = document.getElementById('tc-viz-axis-row');
  if (row) { const h = _vizCtlRowHtml(); row.innerHTML = h; row.style.display = h ? 'flex' : 'none'; }
}
// hideGrid is stored inverted (unset = grid shown), so the checkbox passes
// "checked" and we flip it here.
function _vizSetOpt(key, val) {
  if (key === 'hideGrid' || key === 'hideLabels' || key === 'hideArrows' || key === 'hideSpecLimits' || key === 'hideFill') val = !val;
  _vizSet(key, val);
  _vizKeepSteady(() => _vizRender());
}

// ---- Typed Y range (build 39o; the Stability charts have had it since 39n) --
// Set range types a Y min and max, the same control and rules as Stability:
// either end may be left blank (that end stays automatic), a set end is applied
// exactly, and the chip counts the readings that fall outside it, so a narrow
// range can't quietly cut off the one that matters.
// What a range belongs to follows the axis it sets:
//   • Grouped bar has ONE value axis for the whole chart → one range (kept
//     apart for Normalised, whose axis is 0–1, not the readings' units);
//   • Mean ± σ, Box and Trend draw one panel per PARAMETER, each on its own
//     axis and unit → one range per parameter, set from the enlarged panel
//     (a field per panel in the grid would be clutter). Grid panels still
//     honour their range and say "Y fixed".
const _VIZ_RANGE_PLOTS = new Set(['bar', 'errorbars', 'box', 'trend', 'delta']);
function _vizYKey(type, param) {
  return type === 'bar' ? `bar|${_vizState && _vizState.yScale === 'normalized' ? 'normalized' : 'raw'}` : `${type}|${param}`;
}
function _vizYRange(key) {
  const all = _vizState && _vizState.yRanges;
  const r = (all && typeof all === 'object') ? all[key] : null;
  if (!r || typeof r !== 'object') return null;
  const min = Number.isFinite(r.min) ? r.min : null;
  const max = Number.isFinite(r.max) ? r.max : null;
  if (min == null && max == null) return null;
  if (min != null && max != null && !(max > min)) return null;
  return { min, max };
}
// Set a range onto a Chart.js value scale. A hard min/max outranks the
// suggested ones, so the auto-fit can stay in place for an open end. A log
// axis can't start at or below 0, so such a min is left out there.
function _vizYApply(scale, range) {
  if (!scale || !range) return;
  const log = scale.type === 'logarithmic';
  if (range.min != null && !(log && range.min <= 0)) scale.min = range.min;
  if (range.max != null) scale.max = range.max;
}
function _vizYOutside(values, range) {
  if (!range) return 0;
  return (values || []).filter(v => v != null && isFinite(v)
    && ((range.min != null && v < range.min) || (range.max != null && v > range.max))).length;
}
// Small tag on a grid panel whose parameter has a range of its own.
function _vizYFixedTag(type, param) {
  const r = _vizYRange(_vizYKey(type, param));
  if (!r) return '';
  return `<span style="font-size:10px;color:var(--dk-blue-fg, #2563eb);font-weight:600;white-space:nowrap" data-tip="${flMsg('ui.viz.yfixed_tip', { p0: esc(_vizYRangeText(r)) }, "Y range set: {{p0}}. Enlarge to change it")}">${flMsg('ui.viz.yfixed', null, "Y fixed")}</span>`;
}
const _vizYRangeText = r => `${r.min != null ? _vizFmt(r.min) : 'auto'} – ${r.max != null ? _vizFmt(r.max) : 'auto'}`;
// What the control edits. Set by the renderer of the plot on screen:
//   { key, unit, outside, axis }  one axis on screen (bar, or one enlarged panel)
//   { grid: true }                several panels, nothing to edit directly
// null while nothing is drawn (empty state), and the control stays empty.
let _vizYTarget = null;
function _vizYTargetSet(t) {
  _vizYTarget = t;
  document.querySelectorAll('.stab-yr[data-plot="viz"]').forEach(el => { el.innerHTML = _vizYRangeInner(); });
  document.querySelectorAll('.viz-yzero').forEach(el => { el.innerHTML = _vizYZeroHtml(); });
}
// Include 0, grayed while the plot on screen has a typed Y range (it wins), as on Stability.
function _vizYZeroHtml() {
  const t = _vizYTarget, on = !!(_vizState && _vizState.yZero);
  if (t && !t.grid && _vizYRange(t.key)) return `<label class="stab-check is-off" data-tip="${flMsg('ui.viz.yzero_off', null, "Off while a Y range is set")}"><input type="checkbox" disabled ${on ? 'checked' : ''}><span>${flMsg('ui.viz.include_zero', null, "Include 0")}</span></label>`;
  return _vizCheckHtml('yZero', flMsg('ui.viz.include_zero', null, "Include 0"), '', on);
}
function _vizYChipTip(n) {
  return n ? `${n === 1 ? flMsg('ui.viz.youtside_one', { p0: n }, "{{p0}} value is outside this range. Click to edit, × for automatic") : flMsg('ui.viz.youtside_many', { p0: n }, "{{p0}} values are outside this range. Click to edit, × for automatic")}`
    : flMsg('ui.viz.yclick_edit', null, "Click to edit, × for automatic");
}
function _vizYRangeInner() {
  const t = _vizYTarget;
  if (!t) return '';
  if (t.grid) return `<button class="stab-yr-btn" disabled data-tip="${flMsg('ui.viz.set_range_grid_tip', null, "Each panel has its own axis. Click a panel’s title to enlarge it, then set its range")}">${flMsg('ui.viz.set_range', null, "Set range")}</button>`;
  const r = _vizYRange(t.key);
  if (!r) return `<button class="stab-yr-btn" onclick="_vizYRangeEdit()" data-tip="${flMsg('ui.viz.set_range_axis_tip', { p0: esc(t.axis || 'Y') }, "Type a min and max for the {{p0}} axis")}">${flMsg('ui.viz.set_range', null, "Set range")}</button>`;
  const n = t.outside || 0;
  return `<span class="stab-yr-chip" data-tip="${esc(_vizYChipTip(n))}">`
    + `<button onclick="_vizYRangeEdit()">${esc(t.axis || 'Y')} ${esc(_vizYRangeText(r))}<span class="stab-yr-hidden">${n ? ' · ' + flMsg('ui.viz.n_outside', { p0: n }, "{{p0}} outside") : ''}</span></button>`
    + `<button class="stab-yr-x" onclick="_vizSetYRange(null)" aria-label="${flMsg('ui.viz.auto_range', null, "Automatic range")}"><span class="fl-cross" aria-hidden="true"></span></button></span>`;
}
const _vizYNum = v => (v == null || !isFinite(v)) ? '' : String(Number(Number(v).toPrecision(6)));
// Two fields in place of the button, prefilled with the set range or else
// what the axis shows now.
function _vizYRangeEdit() {
  const host = document.querySelector('.stab-yr[data-plot="viz"]');
  const t = _vizYTarget;
  if (!host || !t || t.grid) return;
  const r = _vizYRange(t.key);
  const sc = _vizChart && _vizChart.scales && _vizChart.scales[t.scaleId || 'y'];
  const lo = r ? r.min : (t.shown ? t.shown.min : (sc ? sc.min : null));
  const hi = r ? r.max : (t.shown ? t.shown.max : (sc ? sc.max : null));
  host.innerHTML = `<input type="text" inputmode="decimal" class="stab-yr-min" placeholder="${flMsg('ui.find.agg_min', null, "min")}" aria-label="${flMsg('ui.viz.axis_min', { p0: esc(t.axis || 'Y') }, "{{p0}} min")}" value="${esc(_vizYNum(lo))}">`
    + `<span>–</span><input type="text" inputmode="decimal" class="stab-yr-max" placeholder="${flMsg('ui.find.agg_max', null, "max")}" aria-label="${flMsg('ui.viz.axis_max', { p0: esc(t.axis || 'Y') }, "{{p0}} max")}" value="${esc(_vizYNum(hi))}">`
    + (t.unit ? `<span class="stab-yr-unit">${esc(t.unit)}</span>` : '')
    + `<button class="stab-yr-btn" style="border-style:solid" onclick="_vizYRangeApply()">${flMsg('ui.ingf.class_apply', null, "Apply")}</button>`
    + `<button class="stab-yr-btn" style="border:0" onclick="_vizYRangeCancel()" aria-label="${flMsg('ui.tt.cancel', null, "Cancel")}">${flMsg('ui.tt.cancel', null, "Cancel")}</button>`;
  host.querySelectorAll('input').forEach(inp => inp.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); _vizYRangeApply(); }
    else if (e.key === 'Escape') { e.preventDefault(); _vizYRangeCancel(); }
  }));
  const first = host.querySelector('.stab-yr-min');
  if (first) { first.focus(); first.select(); }
}
function _vizYRangeCancel() {
  document.querySelectorAll('.stab-yr[data-plot="viz"]').forEach(el => { el.innerHTML = _vizYRangeInner(); });
}
// Blank = automatic. "6,500" is six thousand five hundred; "2,5" is 2.5.
function _vizYParse(s) {
  let t = String(s == null ? '' : s).trim().replace(/\s+/g, '');
  if (!t) return null;
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, '');
  else t = t.replace(',', '.');
  const v = Number(t);
  return Number.isFinite(v) ? v : NaN;
}
function _vizYRangeApply() {
  const host = document.querySelector('.stab-yr[data-plot="viz"]');
  if (!host || !_vizYTarget) return;
  const ax = _vizYTarget.axis || 'Y';
  const minEl = host.querySelector('.stab-yr-min'), maxEl = host.querySelector('.stab-yr-max');
  const min = _vizYParse(minEl && minEl.value), max = _vizYParse(maxEl && maxEl.value);
  const bad = (el, msg) => { if (el) { el.style.borderColor = '#dc2626'; el.focus(); } if (typeof toast === 'function') toast(msg); };
  if (Number.isNaN(min)) return bad(minEl, flMsg('ui.viz.err_min_nan', { p0: ax }, "{{p0}} min isn’t a number"));
  if (Number.isNaN(max)) return bad(maxEl, flMsg('ui.viz.err_max_nan', { p0: ax }, "{{p0}} max isn’t a number"));
  if (min != null && max != null && !(max > min)) return bad(maxEl, flMsg('ui.viz.err_max_above_min', { p0: ax }, "{{p0}} max has to be above {{p0}} min"));
  if (min != null && min <= 0 && _vizState.yScale === 'log') return bad(minEl, flMsg('ui.viz.err_log_zero', null, "A log axis has to start above 0"));
  _vizSetYRange((min == null && max == null) ? null : { min, max });
}
function _vizSetYRange(range) {
  const t = _vizYTarget;
  if (!t || t.grid) return;
  const all = { ...((_vizState.yRanges && typeof _vizState.yRanges === 'object') ? _vizState.yRanges : {}) };
  if (range) all[t.key] = range; else delete all[t.key];
  _vizSet('yRanges', all);
  _vizKeepSteady(() => _vizRender());
}


// Shared Chart.js plugin: draws each datum's value near its mark. Used by
// the bar and trend renderers when _vizState.showValues is on. Bars get
// the label above the bar top; line points above the point. Skips nulls.
// Hand-drawn (no chartjs-plugin-datalabels dependency), matching the
// stability plots' afterDatasetsDraw approach.
// o.fmt(v, i, ds) → text ('' skips); o.only(ds) → label this dataset?
// o.inside: white text just inside a horizontal bar's end (where a line
// marker sits past it, e.g. Pareto's cumulative %).
// o.thin: skip a label that would overlap one already drawn (dense lines).
// o.lastOnly: label only each dataset's last point (small trend panels).
// Negative bars get their label past the bar's end on the negative side.
function _vizValueLabelsPlugin(horiz, o) {
  const c = _vizAxisColors();
  o = o || {};
  return {
    id: 'vizValueLabels',
    // Reserve room on the side the labels go. They're drawn past the bar end /
    // above the point, and the auto-range ends exactly at the largest value, so
    // the label of the biggest one fell outside the canvas: Pass rate's "100%"
    // squeezed into the right edge, Z-score's top bars, Pareto's 100% marker.
    // Padding, not a bigger axis — a percentage axis must still end at 100%.
    // Set in beforeInit so the very first layout already has it.
    beforeInit(chart) {
      const opt = chart.config.options;
      opt.layout = opt.layout || {};
      const cur = opt.layout.padding;
      const pad = (typeof cur === 'number') ? { top: cur, right: cur, bottom: cur, left: cur } : Object.assign({}, cur || {});
      if (horiz) pad.right = Math.max(pad.right || 0, 34);
      else pad.top = Math.max(pad.top || 0, 14);
      opt.layout.padding = pad;
    },
    afterDatasetsDraw(chart) {
      const { ctx } = chart;
      const drawn = [];
      chart.data.datasets.forEach((ds, dsIdx) => {
        const meta = chart.getDatasetMeta(dsIdx);
        if (meta.hidden) return;
        if (o.only && !o.only(ds)) return;
        let last = -1;
        if (o.lastOnly) ds.data.forEach((v, i) => { if (v != null) last = i; });
        const ca = chart.chartArea;
        meta.data.forEach((pt, i) => {
          const v = ds.data[i];
          if (v == null || !pt) return;
          if (o.lastOnly && i !== last) return;
          // Past a typed axis range: the point isn't drawn (the bar is cut), so no label.
          if (ca && (horiz ? (pt.x < ca.left - 1 || pt.x > ca.right + 1) : (pt.y < ca.top - 1 || pt.y > ca.bottom + 1))) return;
          const t = o.fmt ? o.fmt(v, i, ds) : _vizFmt(v);
          if (!t) return;
          if (o.thin) {
            ctx.font = '9px sans-serif';
            const w = ctx.measureText(t).width + 4;
            const r = o.lastOnly ? { l: pt.x - w - 2, r: pt.x, t: pt.y - 15, b: pt.y - 3 } : { l: pt.x - w / 2, r: pt.x + w / 2, t: pt.y - 15, b: pt.y - 3 };
            if (drawn.some(d => r.l < d.r && r.r > d.l && r.t < d.b && r.b > d.t)) return;
            drawn.push(r);
          }
          const neg = typeof v === 'number' && v < 0;
          ctx.save();
          ctx.font = '9px sans-serif';
          ctx.fillStyle = c.text;
          // Horizontal bars: the value sits past the bar's end, not above it.
          ctx.textAlign = horiz ? (neg ? 'right' : 'left') : 'center';
          ctx.textBaseline = horiz ? 'middle' : (neg ? 'top' : 'bottom');
          if (o.lastOnly) {
            // End label: above-left of the last point (the plot's right edge),
            // in the series colour so it says whose reading it is.
            ctx.font = '600 9px sans-serif'; ctx.fillStyle = ds.borderColor || c.text; ctx.textAlign = 'right';
            ctx.strokeStyle = (typeof _testDarkMode !== 'undefined' && _testDarkMode ? flDk('#1f2937') : '#fff'); ctx.lineWidth = 3; ctx.lineJoin = 'round';   // halo over the lines
            ctx.strokeText(t, pt.x - 2, pt.y - 3);
            ctx.fillText(t, pt.x - 2, pt.y - 3);
          } else if (horiz && o.inside && Math.abs(pt.x - pt.base) > ctx.measureText(t).width + 16) {
            ctx.fillStyle = '#fff'; ctx.font = '600 10px sans-serif'; ctx.textAlign = 'right';   // inside the coloured bar
            ctx.fillText(t, pt.x - 11, pt.y);   // clear of a 4px line marker at the end
          } else if (horiz) ctx.fillText(t, pt.x + (neg ? -3 : 3), pt.y);
          else {
            if (o.thin) { ctx.strokeStyle = (typeof _testDarkMode !== 'undefined' && _testDarkMode ? flDk('#1f2937') : '#fff'); ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.strokeText(t, pt.x, pt.y + (neg ? 3 : -3)); }
            ctx.fillText(t, pt.x, pt.y + (neg ? 3 : -3));
          }
          ctx.restore();
        });
      });
    },
  };
}

// Keep the Visualize card where it is on screen while `fn` re-renders it
// (build 31a). A plot switch or option change replaces the panel; when the new
// plot is shorter and the page is scrolled near its end, the scroller clamps
// and the card slid DOWN (measured: up to 43px going Grouped bar → Radar).
// A bottom runway (#fl-viz-runway) gives the scroller room to hold the card's
// top; it trims itself away as the user scrolls up, so it never leaves more
// blank space than the current view needs.
function _vizScroller(el) {
  for (let p = el && el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return document.getElementById('content') || document.scrollingElement;
}
function _vizRunwayTrim(sc) {
  const sp = document.getElementById('fl-viz-runway');
  if (!sp || sp.parentElement !== sc) return;
  const h = sp.offsetHeight, contentBottom = sc.scrollHeight - h;
  const needed = Math.max(0, Math.ceil(sc.scrollTop + sc.clientHeight - contentBottom));
  if (needed < h) sp.style.height = needed + 'px';
}
// Room below the content, so a shorter plot never makes the browser pull the
// scroll back (which moves everything up the page). Trimmed again as the user
// scrolls (_vizRunwayTrim).
function _vizRunwayAdd(sc, px) {
  if (!sc || !(px > 0)) return;
  let sp = document.getElementById('fl-viz-runway');
  if (!sp || sp.parentElement !== sc) {
    if (sp) sp.remove();
    sp = document.createElement('div'); sp.id = 'fl-viz-runway'; sp.setAttribute('aria-hidden', 'true');
    sc.appendChild(sp);
    if (!sc._flVizRunwayTrim) { sc._flVizRunwayTrim = () => _vizRunwayTrim(sc); sc.addEventListener('scroll', sc._flVizRunwayTrim, { passive: true }); }
  }
  sp.style.height = (sp.offsetHeight + Math.ceil(px)) + 'px';
}
// The new plot can also come out shorter after the first frame (Chart.js lays out late; Scatter matrix → Trend
// measured 17 px), when the scroller clamps at the page's foot. A ResizeObserver holds the card for ~1.2 s more: its
// callback runs before paint, so nothing is seen to move. Any scroll, click or key of the user's ends it.
function _vizKeepSteady(fn) {
  const card = document.getElementById('test-compare-viz-wrap');
  if (!card) { fn(); return; }
  const sc = _vizScroller(card);
  const top0 = card.getBoundingClientRect().top;
  fn();
  const hold = () => {
    const c2 = document.getElementById('test-compare-viz-wrap');
    if (!c2 || !sc) return;
    const d = c2.getBoundingClientRect().top - top0;
    if (Math.abs(d) < 1) return;
    const room = sc.scrollHeight - sc.clientHeight - sc.scrollTop;
    if (d > room) _vizRunwayAdd(sc, Math.ceil(d - room));
    sc.scrollTop += d;
  };
  hold();
  requestAnimationFrame(() => { hold(); if (sc) _vizRunwayTrim(sc); });
  const c2 = document.getElementById('test-compare-viz-wrap');
  if (!c2 || typeof ResizeObserver !== 'function') return;
  let stop = false;
  const cancel = () => { stop = true; };
  const evs = ['wheel', 'touchstart', 'keydown', 'mousedown'];
  evs.forEach(ev => window.addEventListener(ev, cancel, { capture: true, passive: true, once: true }));
  const ro = new ResizeObserver(() => { if (!stop) hold(); });
  ro.observe(c2);
  setTimeout(() => { ro.disconnect(); evs.forEach(ev => window.removeEventListener(ev, cancel, { capture: true })); }, 1200);
}

function _vizSelectPlot(id) {
  _vizKeepSteady(() => _vizSelectPlotNow(id));
}
function _vizSelectPlotNow(id) {
  // Defense in depth: the chip already routes a locked plot to
  // _vizPlotUpsell instead of here, but any other caller (a saved link, a
  // future "show on chart" shortcut) gets the same redirect rather than
  // silently switching to a chart the tier doesn't allow.
  const target = _vizVisiblePlots().find(p => p.id === id);
  if (target && _vizPlotLocked(target)) { _vizPlotUpsell(id); return; }
  _vizState.type = id;
  _vizPersist();
  const wrap = document.getElementById('test-compare-viz-wrap');
  if (wrap) _vizCarryHeight(() => { wrap.outerHTML = _vizPanelHtml(); });
  _vizRender();
  // Optional host hook (Stability refreshes plot-dependent insight links).
  if (_vizAdapter && typeof _vizAdapter.onPlotChange === 'function') { try { _vizAdapter.onPlotChange(id); } catch (_) {} }
}

function _vizToggleCollapse() {
  _vizState.collapsed = !_vizState.collapsed;
  _vizPersist();
  const wrap = document.getElementById('test-compare-viz-wrap');
  if (wrap) wrap.outerHTML = _vizPanelHtml();
  if (!_vizState.collapsed) _vizRender();
}

// ---- Render dispatcher ---------------------------------------------

// Engine asks the adapter (or falls back to the it.tests heuristic for
// Compare's item shape) whether any item has 2+ underlying measurements.
function _vizHaveReplicates(items) {
  return (_vizAdapter && typeof _vizAdapter.hasReplicates === 'function')
    ? !!_vizAdapter.hasReplicates(items)
    : (items || []).some(it => (it.tests || []).length >= 2);
}
// Grey out (never hide) chips whose plot can't draw for the current items, so
// people still learn the plot exists. Re-run on every render: picks change
// without the chip strip being rebuilt.
function _vizMarkChipAvailability(items) {
  const ok = _vizHaveReplicates(items);
  document.querySelectorAll('#test-compare-viz-wrap .viz-plot-chip[data-needs-rep]').forEach(b => {
    b.classList.toggle('viz-plot-chip-na', !ok);
    b.setAttribute('data-tip', ok ? flMsg('ui.viz.need_replicates', null, "Needs items with 2+ tests") : flMsg('ui.viz.need_replicates_none', null, "Needs items tested more than once. None picked are"));
  });
  // A plot that compares items against each other, with fewer picked than it needs: dimmed, and says how many.
  const n = (items || []).length;
  document.querySelectorAll('#test-compare-viz-wrap .viz-plot-chip[data-min-items]').forEach(b => {
    const need = +b.getAttribute('data-min-items');
    b.classList.toggle('viz-plot-chip-na', n < need);
    b.setAttribute('data-tip', `${flMsg('ui.viz.need_items', { p0: need }, "Needs {{p0}}+ items")}`);
  });
}

// ---- A steady frame (13a) ---------------------------------------------------
// Every control click re-renders: the old chart is destroyed and the new one
// built, so for a frame the plot box had no height, the page reflowed and
// whatever sat below (or the scroll position) jumped. Now:
//   • while the plot, the items and the parameters stay the same (a control
//     toggled), the box keeps its height — it may grow, never shrink back —
//     so the frame does not move;
//   • switching to another plot (or other items / parameters) eases the box
//     from its old height to the new one instead of snapping;
//   • a panel rebuild (refresh, plot switch) carries the box's height to the
//     new box (_vizCarryHeight), and the scroll is held by _vizKeepSteady.
let _vizFrameKey = null, _vizFrameRelease = null;
// How far the content under `el` can shrink before a scrolled container
// around it has to pull its scroll back (which moves the page): the least
// room below the view across every SCROLLED ancestor. One that isn't scrolled
// can't be pulled back, so it doesn't limit anything.
function _vizRoomBelow(el) {
  let room = Infinity;
  const look = (p) => { if (p && p.scrollTop > 0) room = Math.min(room, Math.max(0, p.scrollHeight - p.clientHeight - p.scrollTop)); };
  for (let p = el && el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if (oy === 'auto' || oy === 'scroll') look(p);
  }
  look(document.scrollingElement || document.documentElement);
  return room;
}
// Rebuild the panel (fn) without the plot box falling back to its CSS minimum
// for a frame: the new box starts at the old box's height.
function _vizCarryHeight(fn) {
  const old = (typeof document !== 'undefined') ? document.getElementById('tc-viz-canvas-wrap') : null;
  const h = old ? old.offsetHeight : 0;
  fn();
  const nw = (typeof document !== 'undefined') ? document.getElementById('tc-viz-canvas-wrap') : null;
  if (nw && h > 0) nw.style.minHeight = h + 'px';
}
function _vizRender() {
  const wrap = (typeof document !== 'undefined') ? document.getElementById('tc-viz-canvas-wrap') : null;
  if (!wrap || _vizState.collapsed || typeof requestAnimationFrame !== 'function' || typeof setTimeout !== 'function' || !wrap.getBoundingClientRect) return _vizRenderNow();
  let key = '';
  try {
    const items = (_vizAdapter && typeof _vizAdapter.getItems === 'function') ? (_vizAdapter.getItems() || []) : [];
    const params = (_vizAdapter && typeof _vizAdapter.getParams === 'function') ? (_vizAdapter.getParams() || []) : [];
    key = [(_vizAdapter && _vizAdapter.stateKey) || '', _vizState.type, items.map(i => i && i.id).join(','), params.join('|')].join('\u0001');
  } catch (_) {}
  const same = key === _vizFrameKey;
  _vizFrameKey = key;
  const h0 = wrap.offsetHeight;
  if (_vizFrameRelease) { clearTimeout(_vizFrameRelease); _vizFrameRelease = null; }
  wrap.style.transition = 'none';
  if (h0 > 0) wrap.style.minHeight = h0 + 'px';
  const out = _vizRenderNow();
  if (same) return out;   // a control toggled: hold the frame
  // Another plot / selection: ease to the new height after it has laid out.
  // min-height can only hold a box up, so a taller plot simply grows; a
  // shorter one glides down. (Back to the CSS default after.)
  requestAnimationFrame(() => {
    const w = document.getElementById('tc-viz-canvas-wrap');
    if (w !== wrap) return;
    // How far it will shrink (measured before paint), and runway for that, so
    // a plot near the page bottom doesn't drag the page up as it glides down.
    // Back to the box's design minimum (340 px) — not to nothing, which let
    // short plots (pass/fail tiles) collapse below it.
    const base = (wrap.dataset && wrap.dataset.baseMin) || '';
    const held = wrap.style.minHeight;
    wrap.style.minHeight = base;
    const h1 = wrap.offsetHeight;
    wrap.style.minHeight = held;
    if (h1 >= h0) { wrap.style.minHeight = base; return; }   // same or taller: nothing to glide
    // Glide down only as far as the page has room below the view: at the
    // bottom of the page a shrink would pull the scroll (and so the whole
    // page) back. There the box keeps a little extra room at its foot until
    // the next switch, and nothing on screen moves.
    const target = h1 + Math.max(0, (h0 - h1) - _vizRoomBelow(wrap));
    wrap.style.transition = 'min-height 180ms ease';
    wrap.style.minHeight = target + 'px';
    _vizFrameRelease = setTimeout(() => {
      wrap.style.transition = ''; _vizFrameRelease = null;
      wrap.style.minHeight = target > h1 ? target + 'px' : base;
    }, 220);
  });
  return out;
}
function _vizRenderNow() {
  if (_vizState.collapsed) return;
  _vizPlaceToolsSoon();   // after this draw (whichever way it returns), find PNG / Add note a clear corner
  _vizYTarget = null;   // the renderer sets it again for what it draws
  _vizRefreshOptRows();
  _vizDestroyCharts();
  const wrap = document.getElementById('tc-viz-canvas-wrap');
  const cap  = document.getElementById('tc-viz-caption');
  if (!wrap) return;
  // Adapter provides the items already filtered down to what the host
  // wants visualised (e.g. Compare's selected test IDs, Stability's
  // picked formulations). Engine doesn't filter further at this stage.
  const selectedItems = (_vizAdapter && typeof _vizAdapter.getItems === 'function')
    ? (_vizAdapter.getItems() || []) : [];
  // Most plots want ≥ 2 items for comparison. Adapters that visualise
  // a single entity (e.g. Stability tracking one formulation over time)
  // can override via adapter.minItems = 1.
  const minItems = (_vizAdapter && Number.isFinite(_vizAdapter.minItems)) ? _vizAdapter.minItems : 2;
  if (selectedItems.length < minItems) {
    const noun = (_vizAdapter && _vizAdapter.itemNoun) || 'items';
    wrap.innerHTML = `<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center">Select ${minItems}+ ${esc(noun)} to render the plot.</div>`;
    if (cap) cap.textContent = '';
    return;
  }
  // Apply the user's row/column filters set by clicking table headers.
  // Empty filter = "all", non-empty = explicit subset.
  // Adapter.getParams() is authoritative — Compare's items happen to
  // carry .tests with measurements that _vizAllParams can mine, but
  // hosts like Stability supply params directly via getParams without
  // populating .tests on items.
  const allParams = (_vizAdapter && typeof _vizAdapter.getParams === 'function')
    ? (_vizAdapter.getParams() || [])
    : _vizAllParams(selectedItems);
  let params = _vizState.paramFilter.length
    ? allParams.filter(p => _vizState.paramFilter.includes(p))
    : allParams;
  const items = _vizState.itemFilter.length
    ? selectedItems.filter(it => _vizState.itemFilter.includes(it.id))
    : selectedItems;
  _vizMarkChipAvailability(items);
  if (!params.length || items.length < minItems) {
    const reason = items.length < minItems ? 'item' : 'parameter';
    wrap.innerHTML = `<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center;max-width:300px;line-height:1.5">
      ${reason === 'item' ? flMsg('ui.viz.no_items_scope', null, "No items in the current viz scope.") : flMsg('ui.viz.no_params_scope', null, "No parameters in the current viz scope.")}<br>
      <a onclick="_vizResetScope()" style="color:var(--dk-blue-fg, #2563eb);cursor:pointer;text-decoration:underline">${flMsg('ui.viz.reset_viz_scope', null, "Reset viz scope")}</a> ${flMsg('ui.viz.reset_scope_note', null, "to plot all selected items × all parameters.")}
    </div>`;
    if (cap) cap.textContent = '';
    return;
  }
  // Cell grid (items × params): { html, compareKey } — sourced through
  // the adapter so the engine never touches host-specific aggregation.
  let cellGrid = items.map(it => params.map(p =>
    (_vizAdapter && typeof _vizAdapter.getCell === 'function')
      ? (_vizAdapter.getCell(it, p) || { html: '—', compareKey: null })
      : { html: '—', compareKey: null }
  ));
  const visible = _vizVisiblePlots();
  let plot = visible.find(p => p.id === _vizState.type) || visible[0];
  // A remembered Pro plot on an account that isn't Pro (a downgrade, another device) never draws.
  if (plot && _vizPlotLocked(plot)) plot = visible.find(p => !_vizPlotLocked(p)) || null;
  if (!plot) {
    wrap.innerHTML = `<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center">${flMsg('ui.viz.no_plots', null, "No plots configured for this adapter.")}</div>`;
    return;
  }
  // A remembered replicate plot (Box, Mean ± σ) opened on single-reading items
  // drew only an empty-state message, on every visit, until the user thought to
  // switch plots — the Formula "Compare" pivot lands on two single reports. Draw
  // Grouped bar for this render instead and say why; _vizState.type is left
  // alone, so the chosen plot comes back as soon as the data supports it.
  let fallbackNote = '';
  let droppedParams = [];
  if (plot.requiresReplicates && !_vizHaveReplicates(items)) {
    const alt = visible.find(p => p.id === 'bar' && !_vizPlotLocked(p));
    if (alt) {
      fallbackNote = `<div class="viz-fallback-note" style="font-size:11.5px;color:var(--dk-text-3, #475569);text-align:center;padding:2px 8px 6px">
        ${flMsg('ui.viz.replicates_fallback', { p0: esc(plot.label), p1: esc(alt.label) }, "<strong>{{p0}}</strong> needs items with 2+ readings each, so this shows <strong>{{p1}}</strong>.")}
        <a onclick="_vizSelectPlot('${escJsAttr(alt.id)}')" style="color:var(--dk-blue-fg, #2563eb);cursor:pointer;text-decoration:underline">${flMsg('ui.viz.keep_plot', { p0: esc(alt.label) }, "Keep {{p0}}")}</a></div>`;
      plot = alt;
    }
  }
  // Fewer items than this plot compares: say so in its place (the chosen plot stays chosen for when more are picked).
  if (plot.minItems > items.length) {
    const noun = (_vizAdapter && _vizAdapter.itemNoun) || flMsg('ui.viz.items_word', null, "items");
    wrap.innerHTML = `<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center;max-width:320px;line-height:1.5">
      ${flMsg('ui.viz.compares_noun', { p0: esc(plot.label), p1: esc(noun), p2: plot.minItems }, "<strong>{{p0}}</strong> compares {{p1}} against each other: pick {{p2}}+ on the left.")}<br>
      ${items.length === 1 ? flMsg('ui.viz.try_with_one', null, "With one, try") : flMsg('ui.viz.try_with_n', { p0: items.length }, "With {{p0}}, try")} <a onclick="_vizSelectPlot('spec')" style="color:var(--dk-blue-fg, #2563eb);cursor:pointer;text-decoration:underline">${flMsg('ui.viz.plot_spec', null, "Spec compliance")}</a> ${flMsg('ui.sup.or_join', null, "or")} <a onclick="_vizSelectPlot('bar')" style="color:var(--dk-blue-fg, #2563eb);cursor:pointer;text-decoration:underline">${flMsg('ui.viz.plot_bar', null, "Grouped bar")}</a>.
    </div>`;
    if (cap) cap.textContent = '';
    return;
  }
  if (plot.bestUpTo && items.length > plot.bestUpTo) {
    fallbackNote += `<div class="viz-fallback-note" style="font-size:11.5px;color:var(--dk-text-3, #475569);text-align:center;padding:2px 8px 6px">${flMsg('ui.viz.reads_best', { p0: esc(plot.label), p1: plot.bestUpTo, p2: items.length }, "<strong>{{p0}}</strong> reads best with up to {{p1}}; {{p2}} are picked.")}</div>`;
  }
  // A numericOnly plot can't do anything useful with a parameter that has NO
  // numeric cell across every item (Appearance: "Pass"/"Hazy") — drop those
  // columns rather than let Radar draw a fabricated 0-radius vertex or
  // Z-score a fake z=0 bar for them (found live, 2026-09-22). A parameter
  // that's numeric for most items and missing/text for a couple (an
  // ungraded reading) keeps its column; only an ALL-categorical one is cut.
  if (plot.numericOnly) {
    const keepIdx = params.map((_, pi) => pi).filter(pi => cellGrid.some(row => _vizCellNumeric(row[pi]) != null));
    if (keepIdx.length < params.length) {
      // Say what was left out (12v): the bar chart's footer counted 5
      // parameters under a table of 6 with no word why. Shown in the caption.
      droppedParams = params.filter((_, pi) => !keepIdx.includes(pi));
      params = keepIdx.map(pi => params[pi]);
      cellGrid = keepIdx.length ? cellGrid.map(row => keepIdx.map(pi => row[pi])) : [];
    }
    if (!params.length) {
      wrap.innerHTML = `<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center;max-width:300px;line-height:1.5">
        ${flMsg('ui.viz.need_numeric_param', { p0: esc(plot.label) }, "<strong>{{p0}}</strong> needs at least one numeric parameter — every parameter in the current scope is categorical (pass/fail or text).")}<br>
        ${flMsg('ui.viz.try_instead', { p0: flMsg('ui.viz.plot_spec', null, "Spec compliance"), p1: flMsg('ui.viz.plot_passfail', null, "Pass/fail tiles"), p2: flMsg('ui.test.pass_rate', null, "Pass rate") }, "Try <strong>{{p0}}</strong>, <strong>{{p1}}</strong>, or <strong>{{p2}}</strong> instead.")}
      </div>`;
      if (cap) cap.textContent = '';
      return;
    }
  }
  _vizLastRender = { items, params };
  _vizMarks = [];
  if (plot.requiresReplicates) {
    // Engine asks the adapter (or falls back to the it.tests heuristic
    // for backwards compatibility with Compare's item shape).
    if (!_vizHaveReplicates(items)) {
      wrap.innerHTML = `<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center;max-width:320px;line-height:1.5">
        <div style="font-size:24px;margin-bottom:4px"><span class="fl-warn" aria-hidden="true"></span></div>
        ${flMsg('ui.viz.needs_2_measurements', { p0: esc(plot.label) }, "<strong>{{p0}}</strong> needs items with 2 or more underlying measurements each.")}
      </div>`;
      if (cap) cap.textContent = '';
      return;
    }
  }
  // CustomPlot controls hook: if the plot exposes `controls(state)`, the
  // engine reserves a row above the body for its returned HTML and passes
  // the body sub-element to the plot's `render`. Without controls the
  // plot owns the whole wrap as before (Compare's stock plots all take
  // this path, so their layout is unchanged).
  let plotBody = wrap;
  if (typeof plot.controls === 'function' || fallbackNote) {
    let controlsHtml = fallbackNote;
    try { if (typeof plot.controls === 'function') controlsHtml += plot.controls(_vizState) || ''; }
    catch (err) { console.error('Viz controls() failed for', plot.id, err); }
    wrap.style.flexDirection = 'column';
    wrap.innerHTML = `
      <div id="tc-viz-plot-controls" style="flex:0 0 auto;width:100%">${controlsHtml}</div>
      <div id="tc-viz-plot-body" style="flex:1;min-height:0;width:100%;position:relative;display:flex;align-items:stretch;justify-content:stretch"></div>
    `;
    plotBody = wrap.querySelector('#tc-viz-plot-body');
  } else {
    // Reset any column layout left over from a prior controls-bearing plot.
    wrap.style.flexDirection = '';
  }
  _vizBarTiny = '';
  try {
    plot.render(items, params, cellGrid, plotBody);
  } catch (err) {
    console.error('Viz render failed for', plot.id, err);
    plotBody.innerHTML = `<div style="margin:auto;color:var(--dk-red-fg, #dc2626);font-size:12px;text-align:center">${flMsg('ui.viz.plot_failed', { p0: esc(err.message || err) }, "Plot failed: {{p0}}")}</div>`;
  }
  if (cap) cap.innerHTML = _vizCaption(plot, items, params) + (_vizBarTiny ? ` <span class="viz-bar-scale-note">${flMsg('ui.viz.tiny_param', { p0: esc(_vizBarTiny) }, "{{p0}} is too small to see here:")} <a href="#" onclick="_vizSetOpt('yScale','normalized');return false">${flMsg('ui.viz.normalized', null, "Normalized")}</a>.</span>` : '') + (droppedParams.length
    ? ` <span class="viz-dropped-note" style="color:var(--dk-amber-fg, #b45309)" data-tip="${flMsg('ui.viz.dropped_tip', null, "No single number to plot: text, a ranked scale, or a curve or distribution without a representative value.")}">${flMsg('ui.viz.not_plotted', { p0: droppedParams.map(esc).join(', ') }, "· Not plotted: {{p0}} (not a single number).")} <a onclick="_vizSelectPlot('passfail')" style="color:var(--dk-blue-fg, #2563eb);cursor:pointer;text-decoration:underline">${flMsg('ui.viz.plot_passfail', null, "Pass/fail tiles")}</a> ${droppedParams.length === 1 ? flMsg('ui.viz.show_it', null, "show it") : flMsg('ui.viz.show_them', null, "show them")}.</span>`
    : '');
  // (Re)mount on-plot annotations on top of whatever the plot rendered.
  // Lives in #tc-viz-canvas-wrap as a sibling-after the chart contents,
  // so chart hover still works (pointer-events:none on the layer).
  _vizRefreshAnnotationsLayer();
  _vizPaintItemDots();
}

function _vizCaption(plot, items, params) {
  const itemNoun = (_vizAdapter && _vizAdapter.itemNoun) || 'items';
  const radarSpec = plot.id === 'radar' && !(_vizState && _vizState.hideSpecLimits) && _vizRadarHasSpec(items, params);
  const baseSummary = `<strong>${items.length}</strong> ${esc(items.length === 1 ? itemNoun.replace(/^batches$/, 'batch').replace(/s$/, '') : itemNoun)} × <strong>${params.length}</strong> parameter${params.length===1?'':'s'}`;
  // One row under the chart (Jun, 22 Oct: explainers cut short); the full explanation is the caption's tooltip.
  const explainShort = {
    bar: flMsg('ui.viz.cap_short_bar', null, "One bar per item, grouped by parameter."),
    heatmap: flMsg('ui.viz.cap_short_heatmap', null, "Colour shows each value within its parameter’s range: red higher, blue lower."),
    radar: radarSpec ? flMsg('ui.viz.cap_short_radar_spec', null, "One polygon per item; between the dashed rings = in spec.") : flMsg('ui.viz.cap_short_radar_norm', null, "One polygon per item; each parameter scaled 0–1."),
    spec: flMsg('ui.viz.cap_short_spec', null, "Green band = in spec; marker shape = item, colour = verdict."),
    box: flMsg('ui.viz.cap_short_box', null, "One chart per parameter: box = middle 50%, line = median, dots = readings."),
    errorbars: flMsg('ui.viz.cap_short_errorbars', null, "One chart per parameter: bar = mean, whisker = ±1 SD."),
    trend: flMsg('ui.viz.cap_short_trend', null, "Value over test date: one line per item, one chart per parameter."),
    parallel: flMsg('ui.viz.cap_short_parallel', null, "One line per item, across a scaled axis per parameter."),
    scatterMx: flMsg('ui.viz.cap_short_scatterMx', null, "Each parameter against each other; points coloured by formula."),
    zscore: flMsg('ui.viz.cap_short_zscore', null, "Distance from the mean in SDs; beyond ±2 is a likely outlier."),
    passfail: flMsg('ui.viz.cap_short_passfail', null, "One tile per item and parameter: green pass, red fail, amber untested."),
    pareto: flMsg('ui.viz.cap_short_pareto', null, "Failures per parameter, most first, with the running %."),
    passrate: flMsg('ui.viz.cap_short_passrate', null, "Share of each item’s parameters that pass spec."),
    histogram: flMsg('ui.viz.cap_short_histogram', null, "Every reading per parameter, binned and stacked by item."),
    desirability: flMsg('ui.viz.cap_short_desirability', null, "Items ranked by how well they meet all their specs together (0 to 1)."),
    delta: flMsg('ui.viz.cap_short_delta', null, "Each item’s difference from the reference, per parameter, in %."),
    pca: flMsg('ui.viz.cap_short_pca', null, "Items placed by all their results at once; close together = similar."),
    cpk: flMsg('ui.viz.cap_short_cpk', null, "How comfortably each item’s readings sit inside the spec (Cpk)."),
  };
  const explain = {   // the long form, shown on hover
    bar:        flMsg('ui.viz.cap_bar', null, "One bar per selected item, grouped by parameter. Use the Param filter when there are too many bars to read."),
    heatmap:    flMsg('ui.viz.cap_heatmap', null, "Color encodes each value relative to that parameter's range across the selected items. Stronger red = higher within the parameter's row; stronger blue = lower. Numbers show the raw value."),
    radar:      radarSpec
      ? flMsg('ui.viz.cap_radar_spec', null, "Each polygon is one item; vertices are parameters. A parameter with a numeric spec has its lower limit on the inner dashed ring and its upper limit on the outer one (≤ only: 0 at the center; ≥ only: 0 at the center, the limit on the inner ring), so distances are real. A parameter without a spec is scaled to the items picked: lowest near the center, highest near the edge. Hover a point for its value.")
      : flMsg('ui.viz.cap_radar_norm', null, "Each polygon is one item; vertices are parameters. Values are auto-normalized 0–1 per parameter so mixed-scale parameters can share an axis. Bigger polygon = higher values across the board."),
    spec:       flMsg('ui.viz.cap_spec', null, "For each parameter with a spec, a green band shows the in-spec range. Each item has its own marker shape (see the key above the plot); its colour is the verdict: green = in spec, amber = within 15% of an edge, red = out of spec. Parameters without specs are skipped."),
    box:        flMsg('ui.viz.cap_box', null, "One chart per parameter, each on its own axis: box = 25–75% of the readings, line = median, whiskers = extremes (no outlier rule), dots = the readings. Hover a box for its numbers; click a chart title to enlarge it."),
    errorbars:  flMsg('ui.viz.cap_errorbars', null, "One chart per parameter, each on its own axis: bar = mean, whisker = ±1 sample standard deviation per item. Needs ≥2 numeric values per item. Click a chart title to enlarge it; click a bar for its readings."),
    trend:      flMsg('ui.viz.cap_trend', null, "X axis = test date; Y axis = parameter value. One line per item (color) and one chart per parameter — click a chart to enlarge it."),
    parallel:   flMsg('ui.viz.cap_parallel', null, "Each line is one item, crossing a vertical axis per parameter. Crossing patterns reveal clusters or outliers. Values are auto-normalized per axis."),
    scatterMx:  flMsg('ui.viz.cap_scatterMx', null, "Grid of small scatters: row = Y parameter, column = X parameter; each point is one item, colored by its formula. Diagonal shows the histogram for that parameter."),
    zscore:     flMsg('ui.viz.cap_zscore', null, "For each parameter, compute mean + sample-σ across items. Each bar = (item value − mean) / σ. Bars beyond ±2 are likely outliers; ±3 = strong outliers."),
    passfail:   flMsg('ui.viz.cap_passfail', null, "Tile per (item, parameter): green = pass, red = fail, amber = untested, gray = no acceptance criteria. Hover for value + spec."),
    pareto:     flMsg('ui.viz.cap_pareto', null, "Bars: number of selected items failing each parameter (highest first), on a scale that runs to the total failure count. Line: cumulative % of total failures, read on the top axis. The \"vital few\" parameters causing most failures sit at the top."),
    passrate:   flMsg('ui.viz.cap_passrate', null, "Per item, the % of its parameters that pass spec. Items with no spec criteria show as N/A."),
    histogram:  flMsg('ui.viz.cap_histogram', null, "One histogram per parameter in scope (up to 8): every reading of the selected items, binned on the parameter's own axis and stacked by item (an item without replicate readings adds its one value). Click a title to enlarge it."),
    desirability: flMsg('ui.viz.cap_desirability', null, "Each parameter with a numeric spec scores 0 to 1: 1 at the centre of a two-sided spec (or the best value picked, for a one-sided one), 0.5 on the limit, falling to 0 half a spec width outside it. An item's overall score is the geometric mean, so one parameter far out of spec sinks it. Parameters without a spec are left out."),
    delta:      flMsg('ui.viz.cap_delta', null, "Pick the reference above the plot (a control sample is chosen first). Each bar is another item's value minus the reference's, as % of the reference. The pale bands mark ±5% and ±10%. Hover a bar for both values."),
    pca:        flMsg('ui.viz.cap_pca', null, "Principal component analysis: each parameter is standardised, then the two directions that hold most of the differences between the items become the axes. Each dot is an item; each arrow is a parameter, pointing where it is high. Missing values count as average. Needs 3+ items."),
    cpk:        flMsg('ui.viz.cap_cpk', null, "For each item and parameter with a numeric spec: Cpk = the distance from the mean of the item's readings to the nearer limit, divided by 3 SDs. 1.33 or more is capable, 1.0 to 1.33 marginal, under 1 not capable. Needs 2+ readings; under 10 is a rough guide."),
  };
  // A host's custom plot can bring its own caption (Stability's Histogram shares
  // the stock id but not its binning).
  const own = typeof plot.caption === 'function' ? plot.caption() : plot.caption;
  const ownTip = typeof plot.captionTip === 'function' ? plot.captionTip() : plot.captionTip;
  const text = own != null ? own : (explainShort[plot.id] || explain[plot.id] || '');
  const tip = own != null ? (ownTip || '') : (explainShort[plot.id] ? (explain[plot.id] || '') : '');
  if (!text) return baseSummary;   // a plot with nothing to say this time (Stability's Shelf life with no projection, 52c)
  return `${baseSummary} · ${tip ? `<span data-tip="${esc(tip)}" style="cursor:help">${esc(text)}</span>` : esc(text)}`;
}

// ---- Shared helpers --------------------------------------------------

// Distinct, perceptually-okay colours for up to 12+ series. Recycles
// after that with desaturated variants (good enough for an exploratory
// plot; nobody plots 30 series and expects to tell them apart).
//
// Order alternates hue families the way Excel's and Tableau's defaults do (Jun, 2026-10-22: "the bar colors
// are a bit non-primary and subdued, can we use more prominent colors like in Excel?"): TTLab blue first,
// then orange, green, red, purple, gold, so 2–6 series never put two near-identical colours side by side.
// The old order ran blue, violet, cyan, green, purple: the first three series read as one blue-ish family.
const _VIZ_PALETTE_DEFAULT = [
  '#2563eb', '#f97316', '#16a34a', '#dc2626', '#9333ea',
  '#eab308', '#0891b2', '#db2777', '#64748b', '#65a30d',
  '#92400e', '#4f46e5', '#0f766e', '#be123c', '#a16207',
];
// The same order for dark mode, one shade lighter where the light-mode colour drops under 3:1 on the dark card
// (#1f2937, the WCAG minimum for chart marks): blue 2.6 → 3.5, red 2.7 → 3.4, purple 2.4 → 3.3, pink 2.8 → 3.6,
// slate 2.8 → 4.9, and the deep tail (brown, indigo, teal, rose). Excel's dark theme does the same.
const _VIZ_PALETTE_DARK = [
  '#3b82f6', '#f97316', '#16a34a', '#ef4444', '#a855f7',
  '#eab308', '#0891b2', '#ec4899', '#94a3b8', '#65a30d',
  '#d97706', '#818cf8', '#14b8a6', '#f43f5e', '#ca8a04',
];
// Colorblind-safe alternative based on Wong's 8-color palette
// (Nature Methods 2011) — distinguishable for deuteranopia,
// protanopia, and tritanopia. About 8% of men have some form of
// red-green color deficiency; the default palette has multiple
// failure modes for them. Extended with 4 darker variants for
// series counts > 8.
const _VIZ_PALETTE_COLORBLIND = [
  '#0072b2', '#e69f00', '#009e73', '#cc79a7', '#56b4e9',
  '#d55e00', '#f0e442', '#000000', '#003c75', '#7a5400',
  '#005a3f', '#7c2d12', '#34719d', '#7f4040', '#404040',
];
function _vizColorblindEnabled() {
  try { return localStorage.getItem('formlab_viz_colorblind') === '1'; }
  catch { return false; }
}
function _vizColor(i) {
  const dark = typeof flIsDarkTheme === 'function' && flIsDarkTheme();
  const palette = _vizColorblindEnabled() ? _VIZ_PALETTE_COLORBLIND : dark ? _VIZ_PALETTE_DARK : _VIZ_PALETTE_DEFAULT;
  return palette[i % palette.length];
}
// Back-compat alias for any code still referencing the old name.
const _VIZ_PALETTE = _VIZ_PALETTE_DEFAULT;
// An item's colour in the chart: its place among the items drawn (the picks, narrowed by the header scope), so a
// host table can mark each item with it (Jun, 23 Oct). null = not drawn now.
function vizItemColor(id) {
  if (!_vizAdapter || !_vizState || typeof _vizAdapter.getItems !== 'function') return null;
  const all = _vizAdapter.getItems() || [];
  const f = _vizState.itemFilter || [];
  const list = f.length ? all.filter(it => f.includes(it.id)) : all;
  const i = list.findIndex(it => it && it.id === id);
  return i < 0 ? null : _vizColor(i);
}
// Paint every .viz-item-dot[data-item-id] with its item's colour: after each draw (palette, theme or scope may have
// moved them) and after a host redraws its table. A hollow ring: not in the chart now.
function _vizPaintItemDots() {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('.viz-item-dot[data-item-id]').forEach(el => {
    const c = vizItemColor(el.getAttribute('data-item-id'));
    el.style.background = c || 'transparent';
    el.style.borderColor = c || 'var(--dk-faint, #94a3b8)';
    el.setAttribute('data-tip', c ? flMsg('ui.viz.dot_in_chart', null, "Its color in the chart") : flMsg('ui.viz.dot_not_in_chart', null, "Not in the chart now"));
  });
}

// Toggle the colorblind-safe palette + refresh any visible Chart.js
// charts. Called from the toolbar control on whichever view exposes
// it (Formula Analysis Compare, Test Compare, Stability).
function toggleVizColorblind() {
  const next = !_vizColorblindEnabled();
  // Per-user accessibility pref: write through the Pro sync path (saveViewPref
  // pushes to the cloud; a pull re-applies via the rehydrator below) so the
  // colorblind-safe palette follows the user across devices. Falls back to plain
  // localStorage on Free / when list-shell isn't present.
  if (typeof saveViewPref === 'function') saveViewPref('formlab_viz_colorblind', next ? '1' : '0');
  else { try { localStorage.setItem('formlab_viz_colorblind', next ? '1' : '0'); } catch {} }
  _applyVizColorblindFromStorage();
}

// Repaint every Chart.js instance + any mounted viz engine so the current palette
// (read fresh from storage) shows immediately — no re-mount. Shared by the toggle
// and by the cross-device rehydrator (called after a cloud pull mirrors another
// device's choice in).
function _applyVizColorblindFromStorage() {
  document.querySelectorAll('canvas').forEach(c => {
    const chart = (typeof Chart !== 'undefined' && Chart.getChart) ? Chart.getChart(c) : null;
    if (!chart) return;
    chart.update();
  });
  if (typeof _vizState !== 'undefined' && _vizState && typeof _vizState.refresh === 'function') {
    try { _vizState.refresh(); } catch {}
  }
}
if (typeof registerViewPrefRehydrator === 'function') registerViewPrefRehydrator(_applyVizColorblindFromStorage);
// A solid tint: the colour mixed into the card's background at strength a. It looks like the see-through
// _vizAlpha fill on the card, but nothing behind shows through (Jun, 2026-10-20: in dark mode the grid
// lines seemed to sit on top of the bars; at 70% opacity a light line ran through every dark bar). For
// bars, boxes and histogram columns; areas meant to overlap (radar, trend bands) keep _vizAlpha.
function _vizTint(hex, a) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return _vizAlpha(hex, a);
  let bg = '';
  try { bg = getComputedStyle(document.documentElement).getPropertyValue('--dk-surface').trim(); } catch (_) {}
  const b = /^#?([0-9a-f]{6})$/i.exec(bg || '#ffffff');
  if (!b) return _vizAlpha(hex, a);
  const ch = (h, i) => parseInt(h.slice(i, i + 2), 16);
  const mix = i => Math.round(ch(m[1], i) * a + ch(b[1], i) * (1 - a));
  return `rgb(${mix(0)},${mix(2)},${mix(4)})`;
}

function _vizAlpha(hex, a) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const h = m[1];
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${a})`;
}

// Union of parameter names across items, preserving order.
function _vizAllParams(items) {
  if (typeof flParamOrder === 'function') return flParamOrder(items);   // grouped by type (13e)
  const out = []; const seen = new Set();
  items.forEach(it => it.tests.forEach(t => (t.measurements || []).forEach(m => {
    const p = (m.parameter || '').trim();
    if (p && !seen.has(p)) { seen.add(p); out.push(p); }
  })));
  return out;
}

// Get a numeric value from an aggregated cell (compareKey). Trend cells
// store "↗:5.2" — strip the arrow prefix.
//
// A host that knows the number states it as cell.num (12v — Compare Results
// does): the displayed text is then never re-parsed, so an ordinal "4B" is not
// read as 4, nor a curve's "12 points" as 12. NaN / null num = not a number.
function _vizCellNumeric(cell) {
  if (cell && Object.prototype.hasOwnProperty.call(cell, 'num')) return Number.isFinite(cell.num) ? cell.num : null;
  if (!cell || cell.compareKey == null) return null;
  const s = String(cell.compareKey).replace(/^[↗↘→]:/, '');
  const v = parseFloat(s);
  return Number.isFinite(v) ? v : null;
}

// Per-parameter min/max across items, used for normalised scaling.
function _vizParamRange(cellGrid, paramIdx) {
  let lo = Infinity, hi = -Infinity;
  cellGrid.forEach(row => {
    const v = _vizCellNumeric(row[paramIdx]);
    if (v == null) return;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  });
  if (lo === Infinity) return null;
  return { min: lo, max: hi };
}

// Normalise a value 0..1 within a min/max range.
function _vizNorm(v, range) {
  if (!range || range.max === range.min) return 0.5;
  return (v - range.min) / (range.max - range.min);
}

// Pad a min/max range so the smallest observed value lands at ~12.5%
// of the normalised [0,1] interval (instead of at 0 = origin) and the
// largest at ~95.8% (slight headroom from the outer edge). Used by
// plots whose "origin = absolute zero" visual convention would lie
// about a non-zero minimum:
//   - Radar:    min-at-origin reads as "this value is zero"
//   - Bar (normalized mode): min renders as zero-height, indistinguishable
//                            from missing data
// Plots like heatmap (diverging color) and parallel coords (axis labels
// show the actual min/max) deliberately keep the unpadded range so the
// min anchors at the conventional edge — don't apply this to them.
function _vizPaddedRange(range) {
  if (!range || range.max === range.min) return range;
  const span = range.max - range.min;
  return { min: range.min - span * 0.15, max: range.max + span * 0.05 };
}

// Pull all numeric measurements for one (item, paramName) combo. Used
// by box plot, error bars, etc. that need replicate-level data. Routes
// through the adapter so the engine doesn't need to know how the host
// stores its measurements.
function _vizReplicateValues(item, paramName) {
  if (_vizAdapter && typeof _vizAdapter.getReplicates === 'function') {
    const out = _vizAdapter.getReplicates(item, paramName);
    return Array.isArray(out) ? out : [];
  }
  return [];
}

// Spec for a parameter (looks at the most-recent measurement with criteria).
// Adapter-routed: hosts that don't grade specs return null and the
// spec-compliance plot shows its empty state for the parameter.
function _vizParamSpec(items, paramName) {
  if (_vizAdapter && typeof _vizAdapter.getSpec === 'function') {
    return _vizAdapter.getSpec(paramName) || null;
  }
  return null;
}

// Dark-mode aware Chart.js color trio for axes/grid/text.
function _vizAxisColors() {
  const dark = typeof _testDarkMode !== 'undefined' && _testDarkMode;
  return {
    text: dark ? '#e5e7eb' : '#1e293b',
    tick: dark ? flDk('#cbd5e1') : '#475569',
    grid: dark ? 'rgba(148,163,184,0.15)' : 'rgba(0,0,0,0.06)',
  };
}

// Boilerplate Chart.js options for any axis-based chart.
function _vizChartBase(xLabel, yLabel) {
  const c = _vizAxisColors();
  return {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { position: 'top', labels: { boxWidth: 12, color: c.text, font: { size: 11 } } },
      tooltip: { mode: 'index', intersect: false },
    },
    scales: {
      x: { title: { display: !!xLabel, text: xLabel, color: c.text },
           ticks: { color: c.tick }, grid: { color: c.grid, display: _vizGridOn() } },
      y: { title: { display: !!yLabel, text: yLabel, color: c.text },
           ticks: { color: c.tick }, grid: { color: c.grid, display: _vizGridOn() },
           type: _vizState.yScale === 'log' ? 'logarithmic' : 'linear' },
    },
  };
}

// Mount a fresh <canvas> in the wrap and return its 2d context.
function _vizMountCanvas(wrap, opts = {}) {
  wrap.innerHTML = `<div style="position:relative;width:100%;height:${opts.height || '100%'};min-height:${opts.minHeight || '340px'}"><canvas></canvas></div>`;
  return wrap.querySelector('canvas').getContext('2d');
}

// WCAG-contrast text color picker. Given a CSS background color
// (rgb(...) or #hex), return the text color that gives the best
// contrast — black-ish if the background is light, white if dark.
// Uses the WCAG relative-luminance formula (sRGB → linear → weighted).
// Threshold at ≈ 0.5 luminance (sometimes 0.179 by the contrast-ratio
// rule of thumb, but 0.5 reads better on the diverging palettes we use).
//
// Returned strings include !important so they survive any global
// dark-mode rule that would otherwise rewrite the text color.
function _vizTextColorFor(bg) {
  if (!bg) return '#0f172a !important';
  let r = 255, g = 255, b = 255;
  if (typeof bg === 'string') {
    const rgbMatch = bg.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
    if (rgbMatch) {
      r = +rgbMatch[1]; g = +rgbMatch[2]; b = +rgbMatch[3];
    } else if (bg[0] === '#') {
      const hex = bg.slice(1);
      if (hex.length === 6) {
        r = parseInt(hex.slice(0, 2), 16);
        g = parseInt(hex.slice(2, 4), 16);
        b = parseInt(hex.slice(4, 6), 16);
      } else if (hex.length === 3) {
        r = parseInt(hex[0] + hex[0], 16);
        g = parseInt(hex[1] + hex[1], 16);
        b = parseInt(hex[2] + hex[2], 16);
      }
    }
  }
  // Relative luminance via sRGB → linear
  const toLin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const L = 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
  // !important so the dark-mode CSS that rewrites #0f172a → light
  // doesn't override the calculated value (heatmap cells need to
  // stay dark on a light cell even when dark mode is on).
  return (L > 0.5 ? '#0f172a' : '#ffffff') + ' !important';
}

// Brief numeric formatter (3 sig figs without scientific notation when small)
// Trailing zeros dropped (build 29s): the heatmap read "104.0", "7.00", "44.00"
// right under a table showing 104, 7, 44. Same precision caps as before.
function _vizFmt(v) {
  if (!Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a === 0) return '0';
  if (a >= 100) return String(+v.toFixed(1));
  if (a >= 1)   return String(+v.toFixed(2));
  if (a >= 0.01) return String(+v.toFixed(3));
  return v.toPrecision(2);
}

// ---- Download as PNG -----------------------------------------------

function _vizDownloadPNG() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('image', flMsg('ui.viz.export_chart_image', null, "a chart image"), { records: typeof _tcPickedItems === 'function' && typeof flRecordsByIds === 'function' ? flRecordsByIds(_tcPickedItems().map(it => it.id)) : [], format: 'PNG' })) return;   // what members can take out (0114); EX1 (the Compare Results chart)
  if (_vizChartOutGate('png')) return;
  const wrap = document.getElementById('tc-viz-canvas-wrap');
  if (!wrap) return;
  if (typeof html2canvas !== 'function') {
    toast(flMsg('ui.viz.err_html2canvas', null, "PNG export needs the html2canvas library, which didn't load."));
    return;
  }
  const dark = typeof _testDarkMode !== 'undefined' && _testDarkMode;
  html2canvas(wrap, {
    backgroundColor: dark ? flDk('#1f2937') : '#ffffff',
    scale: 2,
    useCORS: true,
    onclone: (doc) => doc.querySelectorAll('.fl-freeze').forEach(n => { n.classList.remove('fl-freeze', 'fl-freeze-col'); n.querySelectorAll('th').forEach(th => th.style.removeProperty('transform')); }),   // the whole table, not the frozen box's window
  }).then(c => flBrandCanvas(c, 2, dark ? flDk('#1f2937') : '#ffffff')).then(canvas => {
    canvas.toBlob(blob => {
      if (!blob) { toast(flMsg('ui.viz.err_png_gen', null, "Couldn't generate PNG.")); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `compare-viz-${_vizState.type}-${flTodayIso()}.png`;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    }, 'image/png');
  }).catch(err => {
    console.error('Viz PNG export failed', err);
    toast(flMsg('ui.viz.err_png_failed', null, "PNG export failed — see console."));
  });
}

// ====================================================================
// PLOT 1 — Grouped bar chart
// ====================================================================
// X axis = parameters; one dataset per item (= one colored bar per
// parameter group). When yScale = 'normalized', values are scaled
// 0..1 per parameter so mixed-scale parameters can share an axis.
// Click a bar / point → the readings behind that item × parameter, via the
// host's adapter.readingsFor(item, param) and the shared readings menu
// (js/readings-menu.js). Plots lay data out as dataset = item, index = param,
// swapped when transposed. Hosts without readingsFor (e.g. Formula Compare,
// whose values are compositions) get no click.
// Back-navigation marker for a chart drill-down: the router's pending return
// hint carries WHICH bar / cell was clicked, and flVizBlinkReturn blinks it
// once the chart has redrawn on return (no scrolling — the view stays put).
function _vizMarkReturn(it, p, extra) {
  try { _pendingReturnHint = { viz: { host: (_vizAdapter && _vizAdapter.stateKey) || '', type: _vizState.type, itemId: it ? it.id : null, param: p, ...(extra || {}) } }; } catch (_) {}
}
// What is on screen. `find(hint)` is set by the render that drew it and returns
// the mark a return hint names: { ch, dsi, idx } for a Chart.js element or
// { el } for an HTML / SVG mark. Each render answers from ITS OWN order: the
// engine's lists are the unsorted ones, so a sorted chart flashed another bar.
let _vizLastRender = null;   // { items, params, find }
function _vizSetFind(fn) { if (_vizLastRender) _vizLastRender.find = fn; }
// The usual layout: dataset = item, index = parameter (swapped when transposed).
function _vizGridFind(items, params) {
  return (v) => {
    const ii = items.findIndex(x => x.id === v.itemId), pi = params.indexOf(v.param);
    if (ii < 0 || pi < 0) return null;
    return _vizState.transpose ? { ch: _vizChart, dsi: pi, idx: ii } : { ch: _vizChart, dsi: ii, idx: pi };
  };
}
// One chart per parameter (Mean ± σ, Trend over time): charts = Map(param → chart).
function _vizPanelFind(charts, at) {
  return (v) => { const ch = charts.get(v.param); const t = ch ? at(v, ch) : null; return t ? { ch, dsi: t[0], idx: t[1] } : null; };
}
// One clickable HTML / SVG mark = one item × parameter: the render registers
// it, a click lists its readings, Back rings it. `extra.mk` tells apart two
// marks of the same item × parameter (a histogram's bins); `extra.pick`
// narrows the readings to the mark's own.
let _vizMarks = [];
function _vizMark(it, p, extra) {
  if (!it || !_vizAdapter || typeof _vizAdapter.readingsFor !== 'function') return '';
  const k = _vizMarks.push({ it, p, ...(extra || {}) }) - 1;
  return ` data-viz-mark="${k}" onclick="_vizMarkReadings(${k},event)"`;
}
function _vizMarkReadings(k, evt) {
  const m = _vizMarks[k];
  if (!m || !_vizAdapter || typeof _vizAdapter.readingsFor !== 'function' || typeof flReadingsMenu !== 'function') return;
  let r = _vizAdapter.readingsFor(m.it, m.p) || [];
  if (typeof m.pick === 'function') r = m.pick(r);
  if (!r.length) return;
  if (evt && evt.stopPropagation) evt.stopPropagation();
  _vizMarkReturn(m.it, m.p, m.mk != null ? { mk: m.mk } : null);
  flReadingsMenu(evt && evt.currentTarget ? evt.currentTarget : evt, r, { title: esc(`${m.it.label} · ${m.p}${m.sub ? ' · ' + m.sub : ''}`) });
}
function _vizMarkFind(v) {
  const k = _vizMarks.findIndex(m => m.it.id === v.itemId && m.p === v.param && String(m.mk == null ? '' : m.mk) === String(v.mk == null ? '' : v.mk));
  const el = k < 0 ? null : document.querySelector(`#tc-viz-canvas-wrap [data-viz-mark="${k}"]`);
  return el ? { el } : null;
}
// The readings of the series a plot draws: the first run-condition group when
// the host splits them (primary arm first), else all of them.
function _vizPrimaryReadings(rs) {
  const g = rs.length ? rs[0].group : null;
  return g == null ? rs : rs.filter(r => r.group === g);
}
function flVizBlinkReturn(v) {
  if (!v) return;
  let tries = 0;
  const again = () => { if (tries < 30) setTimeout(attempt, 100); };
  const attempt = () => {
    tries++;
    const ok = _vizAdapter && (_vizAdapter.stateKey || '') === v.host && _vizState && _vizState.type === v.type && _vizLastRender;
    if (!ok) { again(); return; }
    if (v.type === 'pca') {   // the dot (or arrow) opened: blink it (Jun, 23 Oct)
      const g = v.arrow
        ? [...document.querySelectorAll('#tc-viz-canvas-wrap .viz-pca-arrow')].find(x => x.getAttribute('data-param') === String(v.param))
        : [...document.querySelectorAll('#tc-viz-canvas-wrap .viz-pca-pt')].find(x => x.getAttribute('data-item-id') === String(v.itemId));
      if (!g) { again(); return; }
      g.classList.remove('fl-blink'); void g.getBoundingClientRect(); g.classList.add('fl-blink');
      setTimeout(() => g.classList.remove('fl-blink'), 1800);
      return;
    }
    let t = null;
    try { t = (_vizLastRender.find || _vizMarkFind)(v); } catch (_) {}
    if (!t) { again(); return; }
    if (t.el) {
      const el = t.el;
      if (el.tagName !== 'TD') { flBlinkRingOver(el.querySelector('[data-viz-ring]') || el); return; }
      el.classList.remove('fl-blink'); void el.offsetWidth; el.classList.add('fl-blink');
      setTimeout(() => el.classList.remove('fl-blink'), 1800);
      return;
    }
    const el = t.ch && t.ch.getDatasetMeta(t.dsi) && t.ch.getDatasetMeta(t.dsi).data[t.idx];
    if (!el || el.x == null) { again(); return; }
    flChartBlinkElement(t.ch, t.dsi, t.idx);
  };
  setTimeout(attempt, 120);
}
// Ring + blink one Chart.js element (bar or point) in place. Shared by the
// viz engine's return blink and Stability's point return. Takes the element's
// dataset/index (not the element) and re-reads its SETTLED geometry every
// frame, because the canvas can still resize as controls lay out, so a one-shot
// read landed the ring off the point. It also used to have to wait out the
// entry animation (a point still rising from the axis); chart animation is off
// app-wide as of build 22v (see js/charts.js), so that half is moot, but the
// re-read stays for the layout half.
function flChartBlinkElement(ch, dsi, idx) {
  if (!ch || !ch.canvas) return;
  const wrap = ch.canvas.closest('#tc-viz-canvas-wrap') || ch.canvas.parentElement;
  if (!wrap) return;
  _flBlinkRing(wrap, () => {
    const meta = ch.getDatasetMeta && ch.getDatasetMeta(dsi);
    const el = meta && meta.data && meta.data[idx];
    if (!el || !ch.canvas.isConnected) return null;
    const g = el.getProps ? el.getProps(['x', 'y', 'base', 'width', 'height', 'horizontal'], true) : el;
    if (g.x == null || g.y == null) return null;
    const isBar = g.width != null && g.base != null && meta.type === 'bar';
    if (!isBar) return { from: ch.canvas, left: g.x - 11, top: g.y - 11, w: 22, h: 22, point: true };
    // A bar lying down (Grouped bar with long names, Pareto, Pass rate) runs
    // base → x along the value axis; it was ringed as if it stood up.
    if (g.horizontal) return { from: ch.canvas, left: Math.min(g.x, g.base) - 4, top: g.y - (g.height || 0) / 2 - 4, w: Math.max(Math.abs(g.x - g.base) + 8, 10), h: (g.height || 0) + 8 };
    return { from: ch.canvas, left: g.x - g.width / 2 - 4, top: Math.min(g.y, g.base) - 4, w: g.width + 8, h: Math.max(Math.abs(g.base - g.y) + 8, 10) };
  });
}
// Ring an HTML / SVG mark in place (a dot, a chip, a box, a bar segment).
function flBlinkRingOver(el) {
  if (!el) return;
  const wrap = el.closest('#tc-viz-canvas-wrap') || el.parentElement;
  if (!wrap) return;
  _flBlinkRing(wrap, () => {
    if (!el.isConnected) return null;
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) return null;
    return { abs: true, left: r.left - 4, top: r.top - 4, w: r.width + 8, h: r.height + 8, point: Math.max(r.width, r.height) <= 18 };
  });
}
// The ring itself. `geom()` gives the box, relative to `from` (a canvas) or in
// viewport pixels (`abs`), and is re-read every frame: the plot can still
// resize or scroll as controls lay out.
function _flBlinkRing(wrap, geom) {
  if (getComputedStyle(wrap).position === 'static') wrap.style.position = 'relative';
  const box = () => {
    const g = geom(); if (!g) return null;
    const wr = wrap.getBoundingClientRect(), ws = getComputedStyle(wrap);
    const fr = g.abs ? { left: 0, top: 0 } : g.from.getBoundingClientRect();
    // Absolute offsets are measured from the wrap's padding box: drop its border.
    const ox = fr.left - wr.left - (parseFloat(ws.borderLeftWidth) || 0) + wrap.scrollLeft;
    const oy = fr.top - wr.top - (parseFloat(ws.borderTopWidth) || 0) + wrap.scrollTop;
    return { left: ox + g.left, top: oy + g.top, w: g.w, h: g.h, point: !!g.point };
  };
  const first = box(); if (!first) return;
  const ring = document.createElement('div');
  ring.className = 'fl-blink-ring' + (first.point ? ' is-point' : '');
  const place = (g) => { ring.style.cssText = `left:${g.left}px;top:${g.top}px;width:${g.w}px;height:${g.h}px`; };
  place(first);
  wrap.appendChild(ring);
  const until = Date.now() + 1800;
  const tick = () => {
    if (Date.now() > until || !ring.isConnected) { ring.remove(); return; }
    const g = box(); if (g) place(g);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function _vizAttachReadings(opts, items, params, mapAt) {
  if (!_vizAdapter || typeof _vizAdapter.readingsFor !== 'function') return;
  // mapAt(datasetIndex, index) → {it, p} for layouts that aren't item×param
  // (a Mean ± σ panel: one parameter, the bar index IS the item).
  const at = mapAt || ((dsi, idx) => _vizState.transpose ? { it: items[idx], p: params[dsi] } : { it: items[dsi], p: params[idx] });
  const readingsAt = (dsi, idx) => { const { it, p } = at(dsi, idx); return (it && p) ? { it, p, r: _vizAdapter.readingsFor(it, p) || [] } : null; };
  // One interaction model (same as Stability): the tooltip, the pointer cursor
  // and the click all key off the bar/point UNDER the pointer, never its
  // column; and a click always opens the readings menu, even for one reading,
  // so nothing navigates away until the user picks a report there.
  opts.interaction = { mode: 'nearest', intersect: true };
  opts.onClick = (evt, els) => {
    if (!els || !els.length || typeof flReadingsMenu !== 'function') return;
    const hit = readingsAt(els[0].datasetIndex, els[0].index);
    if (!hit || !hit.r.length) return;
    _vizMarkReturn(hit.it, hit.p);
    flReadingsMenu(evt, hit.r, { title: esc(`${hit.it.label} · ${hit.p}`) });
  };
  opts.onHover = (evt, els) => {
    const c = evt && evt.native && evt.native.target; if (!c) return;
    const hit = els && els.length ? readingsAt(els[0].datasetIndex, els[0].index) : null;
    c.style.cursor = (hit && hit.r.length) ? 'pointer' : 'default';
  };
  opts.plugins = opts.plugins || {}; opts.plugins.tooltip = opts.plugins.tooltip || {};
  opts.plugins.tooltip.mode = 'nearest'; opts.plugins.tooltip.intersect = true;
  opts.plugins.tooltip.callbacks = opts.plugins.tooltip.callbacks || {};
  opts.plugins.tooltip.callbacks.footer = (tis) => {
    const t = tis && tis[0]; if (!t) return '';
    const hit = readingsAt(t.datasetIndex, t.dataIndex);
    const n = hit ? hit.r.length : 0;
    return n ? `${n === 1 ? flMsg('ui.viz.click_one_reading', null, "Click for the reading") : flMsg('ui.viz.click_n_readings', { p0: n }, "Click for {{p0}} readings")}` : '';
  };
}

// Grouped bar goes horizontal when the host opts in and a category name is long
// (see _vizRenderBar). `labels` = the category names; without them, derive them
// the way the bar render does (params, or item labels when transposed).
function _vizBarHorizontal(labels) {
  if (!_vizAdapter || !_vizAdapter.horizontalWhenLong || !_vizState || _vizState.type !== 'bar') return false;
  if (!labels) {
    try {
      labels = _vizState.transpose
        ? (_vizAdapter.getItems() || []).map(it => it.label)
        : (_vizAdapter.getParams() || []);
    } catch (_) { labels = []; }
  }
  return labels.some(l => String(l).length > 18);
}
function _vizRenderBar(items, params, cellGrid, wrap) {
  {
    const order = _vizBarOrder(params, pi => items.map((_, ii) => _vizCellNumeric(cellGrid[ii][pi])));
    params = order.map(i => params[i]);
    cellGrid = cellGrid.map(row => order.map(i => row[i]));
  }
  const normalize = _vizState.yScale === 'normalized';
  // In normalized mode, pad each per-param range so the smallest value
  // doesn't collapse to a zero-height (invisible) bar — same UX trap
  // that affected radar (see _vizPaddedRange). In raw-value mode this
  // doesn't matter: bars from real zero ARE meant to be zero-height.
  const ranges = params.map((_, pi) => {
    const r = _vizParamRange(cellGrid, pi);
    return normalize ? _vizPaddedRange(r) : r;
  });
  const transpose = !!_vizState.transpose;
  let labels, datasets, xLabel;
  if (!transpose) {
    // Default: X = parameters, one dataset per item (colored)
    labels = params;
    xLabel = (_vizAdapter && _vizAdapter.paramLabel) || flMsg('ui.col.parameter', null, "Parameter");
    datasets = items.map((it, ii) => ({
      label: it.label,
      data: params.map((_, pi) => {
        const v = _vizCellNumeric(cellGrid[ii][pi]);
        if (v == null) return null;
        return normalize ? _vizNorm(v, ranges[pi]) : v;
      }),
      backgroundColor: _vizTint(_vizColor(ii), 0.9),
      borderColor: _vizColor(ii),
      borderWidth: 1,
    }));
  } else {
    // Transposed: X = items, one dataset per parameter (colored)
    labels = items.map(it => it.label);
    xLabel = (_vizAdapter && _vizAdapter.itemLabel) || flMsg('ui.find.item', null, "Item");
    datasets = params.map((p, pi) => ({
      label: p,
      data: items.map((_, ii) => {
        const v = _vizCellNumeric(cellGrid[ii][pi]);
        if (v == null) return null;
        return normalize ? _vizNorm(v, ranges[pi]) : v;
      }),
      backgroundColor: _vizTint(_vizColor(pi), 0.9),
      borderColor: _vizColor(pi),
      borderWidth: 1,
    }));
  }
  // Long category names (Formula Compare's ingredients: "Tackifier Dispersion
  // (rosin ester, 50%)") were rotated and cut off under vertical bars. A host
  // that opts in with `horizontalWhenLong` gets horizontal bars once a name
  // passes 18 characters: names read left to right in full, and the chart
  // grows with the number of categories instead of squeezing them (build 29n).
  const horiz = _vizBarHorizontal(labels);
  const ctx = _vizMountCanvas(wrap, horiz ? { minHeight: Math.max(340, 70 + labels.length * (datasets.length * 13 + 14)) + 'px' } : {});
  const opts = _vizChartBase(xLabel, normalize ? flMsg('ui.viz.normalized_01', null, "Normalized (0–1)") : ((_vizAdapter && _vizAdapter.valueLabel) || flMsg('ui.col.value', null, "Value")));
  if (horiz) {
    opts.indexAxis = 'y';
    const cat = opts.scales.x, val = opts.scales.y;
    opts.scales = { x: val, y: { ...cat, grid: { ...(cat.grid || {}), display: false } } };
  }
  opts.plugins.tooltip.callbacks = {
    label: (ctx) => `${ctx.dataset.label}: ${_vizFmt(horiz ? ctx.parsed.x : ctx.parsed.y)}`,
  };
  // Room for a Values label past the longest bar, kept with Values off so
  // ticking it moves no bar.
  opts.layout = { padding: horiz ? { right: 36 } : { top: 14 } };
  // A typed range sets the VALUE axis, which is x once the bars lie down.
  const yKey = _vizYKey('bar'), yRange = _vizYRange(yKey);
  _vizYApply(horiz ? opts.scales.x : opts.scales.y, yRange);
  _vizAttachReadings(opts, items, params);
  _vizSetFind(_vizGridFind(items, params));
  _vizChart = new Chart(ctx, {
    type: 'bar',
    data: { labels, datasets },
    options: opts,
    plugins: _vizState.showValues ? [_vizValueLabelsPlugin(horiz)] : [],
  });
  _vizYTargetSet({ key: yKey, axis: horiz ? 'X' : 'Y', scaleId: horiz ? 'x' : 'y',
    unit: normalize ? '' : ((_vizAdapter && _vizAdapter.valueUnit) || ''),
    outside: _vizYOutside(datasets.flatMap(d => d.data), yRange) });
  // Read by the caption under the chart, which is written after this render.
  _vizBarTiny = normalize || _vizState.yScale === 'log' || yRange ? '' : _vizBarTinyParam(params, ranges);
}
let _vizBarTiny = '';
// A parameter whose largest value is under 1/50 of the largest on the chart (dogfood 11 Dec: pH 6 beside viscosity
// 3250 cP drew as nothing on a shared linear axis). Names the first such one, '' when every bar can be read.
function _vizBarTinyParam(params, ranges) {
  if (!params || params.length < 2) return '';
  const mag = (ranges || []).map(r => r ? Math.max(Math.abs(Number(r.min) || 0), Math.abs(Number(r.max) || 0)) : 0);
  const top = Math.max(0, ...mag);
  if (!(top > 0)) return '';
  const i = mag.findIndex(m => m > 0 && m < top / 50);
  return i < 0 ? '' : String(params[i]);
}

// ====================================================================
// PLOT 2 — Heatmap (item × parameter grid)
// ====================================================================
// Pure HTML table with cells colored on a diverging scale per parameter
// (each column normalized to its own 0..1 range). Numeric value shown
// inside each cell. Hover for tooltip with raw value + normalised.
let _vizHeatCtx = null;
function _vizHeatReadings(ii, pi, evt) {
  const c = _vizHeatCtx; if (!c || !_vizAdapter || typeof _vizAdapter.readingsFor !== 'function') return;
  const it = c.items[ii], p = c.params[pi]; if (!it || !p) return;
  const r = _vizAdapter.readingsFor(it, p) || [];
  if (!r.length) return;
  _vizMarkReturn(it, p);
  if (typeof flReadingsMenu === 'function') flReadingsMenu(evt && evt.currentTarget ? evt.currentTarget : evt, r, { title: esc(`${it.label} · ${p}`) });
}
function _vizRenderHeatmap(items, params, cellGrid, wrap) {
  // The chart's Sort orders the parameters here too (build 29s): Difference
  // puts the ones that vary most across the items first, which is what a
  // heatmap is scanned for.
  {
    const order = _vizBarOrder(params, pi => items.map((_, ii) => _vizCellNumeric(cellGrid[ii][pi])));
    params = order.map(i => params[i]);
    cellGrid = cellGrid.map(row => order.map(i => row[i]));
  }
  _vizHeatCtx = { items, params };
  _vizSetFind((v) => {
    const ii = items.findIndex(x => x.id === v.itemId), pi = params.indexOf(v.param);
    const el = ii < 0 || pi < 0 ? null : document.querySelector(`#tc-viz-canvas-wrap td[onclick^="_vizHeatReadings(${ii},${pi},"]`);
    return el ? { el } : null;
  });
  const unitOf = (p) => { try { return (_vizAdapter && typeof _vizAdapter.unitFor === 'function' && _vizAdapter.unitFor(p)) || ''; } catch (_) { return ''; } };
  const transpose = !!_vizState.transpose;
  // Effective rows / cols + value lookup. In default mode rows are items
  // and cols are parameters; transposed flips both so each row is a
  // parameter (its value scanned across items) and each col is an item.
  const rowAxis = transpose ? params : items;
  const colAxis = transpose ? items : params;
  const rowLabel = (i) => transpose ? params[i] : items[i].label;
  const colLabel = (j) => transpose ? items[j].label : params[j];
  const cellAt = (i, j) => transpose ? cellGrid[j][i] : cellGrid[i][j];
  // Normalisation range — always computed per parameter (so colors mean
  // the same thing regardless of orientation). When transposed, the
  // row index IS the parameter index; otherwise the col index is.
  const rangeAt = (i, j) => {
    const paramIdx = transpose ? i : j;
    return _vizParamRange(cellGrid, paramIdx);
  };
  const ranges = params.map((_, pi) => _vizParamRange(cellGrid, pi));
  // Color scale: low → blue, mid → white, high → red. Dark: blue → slate → red
  // (flDarkDiverge), with white numbers throughout.
  const dark = typeof flIsDarkTheme === 'function' && flIsDarkTheme() && typeof flDarkDiverge === 'function';
  const colorAt = (norm) => {
    if (norm == null || !Number.isFinite(norm)) return dark ? flDk('#18212f') : '#f1f5f9';
    if (dark) return flDarkDiverge(norm * 2 - 1, [37, 99, 235], [220, 38, 38], 0.85);
    if (norm < 0.5) {
      const t = norm / 0.5;
      const r = Math.round(220 - (220 - 255) * t);
      const g = Math.round(232 - (232 - 255) * t);
      const b = Math.round(255 - (255 - 255) * t);
      return `rgb(${r},${g},${b})`;
    } else {
      const t = (norm - 0.5) / 0.5;
      const r = Math.round(255 - (255 - 220) * t);
      const g = Math.round(255 - (255 - 38)  * t);
      const b = Math.round(255 - (255 - 38)  * t);
      return `rgb(${r},${g},${b})`;
    }
  };
  // Headers wrap (they forced the table ~90px wider than its panel, cutting
  // off the last column) and carry the unit on a second line, as the table does.
  const headerCells = colAxis.map((_, j) => {
    const u = transpose ? '' : unitOf(params[j]);
    return `
    <th style="padding:5px 6px;font-size:10.5px;color:var(--dk-text-3, #475569);font-weight:600;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);text-align:center;writing-mode:horizontal-tb;white-space:normal;min-width:56px;max-width:110px;line-height:1.2">
      ${esc(colLabel(j))}${u ? `<div style="font-weight:400;color:var(--dk-faint, #94a3b8);text-transform:none">${esc(u)}</div>` : ''}
    </th>`; }).join('');
  const rows = rowAxis.map((_, i) => {
    const cells = colAxis.map((_, j) => {
      const cell = cellAt(i, j);
      const v = _vizCellNumeric(cell);
      const range = rangeAt(i, j);
      const norm = v == null ? null : _vizNorm(v, range);
      const bg = colorAt(norm);
      // Auto-pick text color from background luminance (WCAG) — and
      // tag !important so dark-mode CSS doesn't override the choice.
      const textColor = _vizTextColorFor(bg);
      const tip = v != null ? `${_vizFmt(v)} (normalized ${(norm * 100).toFixed(0)}%)` : flMsg('ui.viz.no_data', null, "no data");
      // Clickable when the host can list the readings behind the value.
      const canDrill = v != null && _vizAdapter && typeof _vizAdapter.readingsFor === 'function';
      const ii = transpose ? j : i, pi = transpose ? i : j;
      return `<td style="padding:5px 8px;background:${bg};color:${textColor};border:1px solid var(--border);text-align:center;font-variant-numeric:tabular-nums;font-size:11px;font-weight:500${canDrill ? ';cursor:pointer' : ''}" title="${esc(tip + (canDrill ? flMsg('ui.viz.click_readings', null, " · click for the readings") : ''))}"${canDrill ? ` onclick="_vizHeatReadings(${ii},${pi},event)"` : ''}>${v == null ? '—' : _vizFmt(v)}</td>`;
    }).join('');
    // Row label uses the standard pattern (bg=#fff + dark text) — both
    // get flipped together in dark mode via the global CSS, so no
    // !important needed here. Only cells (with inline rgb() bg that
    // CSS can't catch) need the WCAG-contrast override.
    const label = rowLabel(i);
    const ru = transpose ? unitOf(params[i]) : '';
    const sub = transpose ? ru : (items[i] && items[i].vizSub) || '';
    return `<tr>
      ${_vizNameCell(label, sub, 'position:sticky;left:0;border:1px solid var(--border)')}
      ${cells}
    </tr>`;
  }).join('');
  const cornerLabel = transpose ? flMsg('ui.col.parameter', null, "Parameter") : flMsg('ui.find.item', null, "Item");
  wrap.innerHTML = `
    <div class="fl-freeze fl-freeze-col" style="width:100%">
      <table style="width:100%;border-collapse:collapse;font-size:11px;${_vizNameTableStyle()}">
        <thead><tr>
          ${_vizNameHead(cornerLabel, 'border:1px solid var(--border);position:sticky;left:0;z-index:3')}
          ${headerCells}
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

// ====================================================================
// PLOT 3 — Radar chart
// ====================================================================
// A parameter with a numeric spec is scaled to it, so the rings mean the same thing on every axis and the gap
// between two items is the real gap (sweep, 30 Oct). Scaled to the items picked, two items always sat at 12.5%
// and 96%, whether pH was 6.70 vs 6.92 or a count 3 vs 8.4.
//   min..max → lower limit on the 25% ring, upper on the 75% ring
//   ≤ max    → 0 at the center, the limit on the 75% ring (counts, impurities)
//   ≥ min    → 0 at the center, the limit on the 25% ring
// A one-sided limit at or below 0, or negative readings, and no spec at all keep the padded per-parameter range.
function _vizNumSpecLimits(spec) {
  if (!spec || typeof spec !== 'object') return null;
  const num = x => (x == null || x === '' || !Number.isFinite(Number(x))) ? null : Number(x);
  const lo = num(spec.min), hi = num(spec.max);
  return lo == null && hi == null ? null : { lo, hi };
}
// Whether the Spec limits switch shows: a parameter in scope has a numeric spec.
function _vizRadarHasSpec(items, params) {
  if (!_vizAdapter) return false;
  items = items || (typeof _vizAdapter.getItems === 'function' ? _vizAdapter.getItems() : []) || [];
  params = params || (typeof _vizAdapter.getParams === 'function' ? _vizAdapter.getParams() : []) || [];
  return params.some(p => !!_vizNumSpecLimits(_vizParamSpec(items, p)));
}
function _vizRadarAxis(spec, values) {
  const lim = _vizNumSpecLimits(spec);
  const vals = values.filter(v => v != null);
  const nonNeg = vals.every(v => v >= 0);
  const clamp = r => Math.max(0, Math.min(1, r));
  if (lim) {
    const { lo, hi } = lim;
    const text = lo != null && hi != null ? `${_vizFmt(lo)}–${_vizFmt(hi)}` : hi != null ? `≤ ${_vizFmt(hi)}` : `≥ ${_vizFmt(lo)}`;
    if (lo != null && hi != null && hi > lo) return { spec: true, lo, hi, text, r: v => clamp(0.25 + 0.5 * (v - lo) / (hi - lo)) };
    if (lo == null && hi > 0 && nonNeg) return { spec: true, lo, hi, text, r: v => clamp(0.75 * v / hi) };
    if (hi == null && lo > 0 && nonNeg) return { spec: true, lo, hi, text, r: v => clamp(0.25 * v / lo) };
  }
  let range = null;
  vals.forEach(v => { range = range ? { min: Math.min(range.min, v), max: Math.max(range.max, v) } : { min: v, max: v }; });
  // Padded so the smallest value lands at ~12% radius, not on the origin (which would read as "this value is zero").
  const padded = _vizPaddedRange(range);
  return { spec: false, r: v => _vizNorm(v, padded) };
}

function _vizRenderRadar(items, params, cellGrid, wrap) {
  const ctx = _vizMountCanvas(wrap);
  const useSpec = !_vizState.hideSpecLimits;
  const axes = params.map((p, pi) => _vizRadarAxis(useSpec ? _vizParamSpec(items, p) : null, items.map((_, ii) => _vizCellNumeric(cellGrid[ii][pi]))));
  const anySpec = axes.some(a => a.spec);
  const transpose = !!_vizState.transpose;
  const c = _vizAxisColors(), fill = !_vizState.hideFill, grid = _vizGridOn();
  // A missing reading is a gap, not a 0 at the center (which reads as "lowest", 12v).
  const rOf = (ii, pi) => { const v = _vizCellNumeric(cellGrid[ii][pi]); return v == null ? null : axes[pi].r(v); };
  let labels, datasets;
  if (!transpose) {
    // Default: vertices = parameters, one polygon per item; a spec axis carries its limits under the name
    labels = params.map((p, pi) => anySpec ? [p, axes[pi].spec ? axes[pi].text : flMsg('ui.viz.no_spec', null, "no spec")] : p);
    datasets = items.map((it, ii) => ({
      label: it.label,
      data: params.map((_, pi) => rOf(ii, pi)),
      borderColor: _vizColor(ii),
      backgroundColor: fill ? _vizAlpha(_vizColor(ii), 0.2) : 'transparent', fill,
      pointBackgroundColor: _vizColor(ii),
      borderWidth: 1.5,
    }));
  } else {
    // Transposed: vertices = items, one polygon per parameter — good for spotting which params vary most across items.
    labels = items.map(it => it.label);
    datasets = params.map((p, pi) => ({
      label: axes[pi].spec ? `${p} (${axes[pi].text})` : p,
      data: items.map((_, ii) => rOf(ii, pi)),
      borderColor: _vizColor(pi),
      backgroundColor: fill ? _vizAlpha(_vizColor(pi), 0.2) : 'transparent', fill,
      pointBackgroundColor: _vizColor(pi),
      borderWidth: 1.5,
    }));
  }
  // The spec limits as rings, told apart by the line alone (45b: ▲ / ▼ markers on them distracted): upper
  // = long dashes on the 75% ring, lower = round dots on the 25% ring, each with its own key entry.
  if (anySpec) {
    const ringColor = typeof _testDarkMode !== 'undefined' && _testDarkMode ? '#4ade80' : '#16a34a';
    // A limit with no neighbour on that ring draws no line, so it alone gets a short tick across its axis.
    const ring = (label, r, has, dash, cap) => {
      const data = transpose ? items.map(() => (axes.some(has) ? r : null)) : axes.map(a => (has(a) ? r : null));
      const n = data.length, alone = data.map((v, i) => v != null && data[(i + n - 1) % n] == null && data[(i + 1) % n] == null);
      return {
        label, _specRing: true, data,
        borderColor: ringColor, backgroundColor: 'transparent', borderDash: dash, borderCapStyle: cap, borderWidth: 1.75, fill: false,
        pointStyle: 'line', pointRotation: data.map((_, i) => i * 360 / n), pointBorderColor: ringColor, pointBorderWidth: 2,
        pointRadius: alone.map(a => (a ? 6 : 0)), pointHoverRadius: alone.map(a => (a ? 6 : 0)), pointHitRadius: 0,
      };
    };
    [ring(flMsg('ui.viz.upper_limit', null, "Upper limit"), 0.75, a => a.spec && a.hi != null, [8, 4], 'butt'), ring(flMsg('ui.viz.lower_limit', null, "Lower limit"), 0.25, a => a.spec && a.lo != null, [0.5, 4], 'round')]
      .filter(d => d.data.some(v => v != null)).forEach(d => datasets.push(d));
  }
  const opts = {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: 'top', labels: { boxWidth: 12, color: c.text, font: { size: 11 },
          // the limits key as a stretch of its own line (a dashed box barely shows its dashes); items keep a swatch
          usePointStyle: anySpec, pointStyleWidth: 22,
          generateLabels: (ch) => Chart.defaults.plugins.legend.labels.generateLabels(ch).map(li => {
            const d = ch.data.datasets[li.datasetIndex];
            return d && d._specRing ? { ...li, pointStyle: 'line', lineDash: d.borderDash, lineCap: d.borderCapStyle, lineWidth: 2, strokeStyle: d.borderColor }
              : { ...li, pointStyle: 'rect' };
          }) } },
        tooltip: {
          filter: (cx) => !cx.dataset._specRing,
          callbacks: {
            label: (cx) => {
              // dataset = item, label = param (or the other way round, transposed)
              const ii = transpose ? cx.dataIndex : cx.datasetIndex;
              const pi = transpose ? cx.datasetIndex : cx.dataIndex;
              const v = _vizCellNumeric(cellGrid[ii][pi]);
              const name = transpose ? params[pi] : cx.dataset.label;
              return axes[pi].spec
                ? `${name}: ${_vizFmt(v)} (spec ${axes[pi].text})`
                : `${name}: ${_vizFmt(v)} ${flMsg('ui.viz.pct_of_range', { p0: (cx.parsed.r * 100).toFixed(0) }, "{{p0}}% of the picked range")}`;
            },
          },
        },
      },
      scales: {
        r: {
          min: 0, max: 1,
          // percentages mean nothing once an axis is in spec units (the rings carry it), nor without the grid
          ticks: { display: !anySpec && grid, stepSize: 0.25, color: c.tick, backdropColor: 'transparent',
                   callback: (v) => `${(v * 100).toFixed(0)}%` },
          grid:  { display: grid, color: c.grid },
          angleLines: { color: c.grid },
          pointLabels: { color: c.text, font: { size: 10 } },
        },
      },
  };
  // A point opens its readings; the limit rings (datasets past the items / parameters) open nothing.
  const nLines = transpose ? params.length : items.length;
  _vizAttachReadings(opts, items, params, (dsi, idx) => dsi >= nLines ? {} : (transpose ? { it: items[idx], p: params[dsi] } : { it: items[dsi], p: params[idx] }));
  _vizSetFind(_vizGridFind(items, params));
  _vizChart = new Chart(ctx, { type: 'radar', data: { labels, datasets }, options: opts });
}

// ====================================================================
// PLOT 4 — Spec-compliance bars
// ====================================================================
// For each parameter with a spec: a horizontal band showing the spec
// range, with dots for each item placed at their value. Dots colored
// pass / spec-edge / fail. Parameters with no spec are skipped.
// A spec with no numeric range — an ordinal floor (">= 2H"), a required text
// value ("= Clear") or a single target — has no band to draw. Until 12v such a
// row drew a full-width green band and coloured every dot green "pass", failing
// readings included. It now shows each item's own verdict (the host's
// getPassFail, the same rule as the tiles) beside its value.
// One marker shape per item on the Spec compliance plot (Jun, 2026-10-20: "all series use the same shape,
// hard to tell apart"). The colour already says pass / edge / fail, so the shape says which item: circle,
// square, triangle, diamond, … in the order the items are picked, repeating after eight. A key above the
// plot names them; the text-result chips carry the same shape.
const _VIZ_SPEC_SHAPES = [
  '<circle cx="6" cy="6" r="5"/>',
  '<rect x="1.4" y="1.4" width="9.2" height="9.2" rx="0.6"/>',
  '<polygon points="6,0.6 11.4,10.6 0.6,10.6"/>',
  '<polygon points="6,0.4 11.6,6 6,11.6 0.4,6"/>',
  '<polygon points="0.6,1.4 11.4,1.4 6,11.4"/>',
  '<polygon points="6,0.5 10.8,3.25 10.8,8.75 6,11.5 1.2,8.75 1.2,3.25"/>',
  '<polygon points="6,0.3 7.6,4.2 11.8,4.5 8.6,7.2 9.6,11.4 6,9.1 2.4,11.4 3.4,7.2 0.2,4.5 4.4,4.2"/>',
  '<polygon points="4.1,0.6 7.9,0.6 7.9,4.1 11.4,4.1 11.4,7.9 7.9,7.9 7.9,11.4 4.1,11.4 4.1,7.9 0.6,7.9 0.6,4.1 4.1,4.1"/>',
];
function _vizSpecShapeSvg(ii, fill, size, ring) {
  const px = size || 12;
  return `<svg width="${px}" height="${px}" viewBox="0 0 12 12" aria-hidden="true" style="display:block;overflow:visible;fill:${fill};stroke:${ring ? 'var(--dk-surface, #fff)' : 'none'};stroke-width:${ring ? 1.6 : 0};stroke-linejoin:round">${_VIZ_SPEC_SHAPES[ii % _VIZ_SPEC_SHAPES.length]}</svg>`;
}

function _vizSpecVerdictRow(items, p, pi, cellGrid, spec) {
  if (!_vizAdapter || typeof _vizAdapter.getPassFail !== 'function') return null;
  const colour = { pass: '#16a34a', fail: '#dc2626', untested: '#d97706' };
  const chips = items.map((it, ii) => {
    const res = _vizAdapter.getPassFail(it, p) || {};
    const st = res.status || 'no-criteria';
    if (st === 'no-criteria' && !res.measurement) return '';
    const m = res.measurement;
    const shown = m && m.value != null && String(m.value).trim() !== '' && !Array.isArray(m.points) && !Array.isArray(m.bins)
      ? String(m.value).trim()
      : (() => { const v = _vizCellNumeric(cellGrid[ii][pi]); return v == null ? '—' : _vizFmt(v); })();
    const c = colour[st] || '#9ca3af';
    return `<span data-tip="${esc(it.label)}: ${esc(shown)} (${esc(st === 'no-criteria' ? flMsg('ui.viz.no_spec', null, "no spec") : st)})"${_vizMark(it, p)} style="display:inline-flex;align-items:center;gap:4px;margin:2px 6px 2px 0;padding:1px 7px;border-radius:9999px;border:1px solid ${c};color:${c};font-size:10.5px;font-weight:600;white-space:nowrap">${_vizSpecShapeSvg(ii, c, 9)}${st === 'pass' ? '✓' : st === 'fail' ? '✕' : '○'} ${esc(shown)}</span>`;
  }).join('');
  if (!chips) return null;
  const specLabel = spec.minValue != null ? `≥ ${spec.minValue}`
    : spec.minRank != null ? `${flMsg('ui.viz.ge_rank', { p0: spec.minRank + 1 }, "≥ rank {{p0}}")}`
    : spec.requiredValue != null ? `= ${spec.requiredValue}`
    : spec.target != null ? `= ${_vizFmt(spec.target)}` : '';
  return `
      <div style="display:grid;grid-template-columns:200px 1fr 100px;gap:10px;align-items:center;padding:11px 0;border-bottom:1px solid var(--dk-line-soft, #f1f5f9)">
        <div style="font-size:11.5px;font-weight:600;color:var(--dk-text, #0f172a);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(p)}">${esc(p)}</div>
        <div style="line-height:1.9" title="${flMsg('ui.viz.no_numeric_range', null, "No numeric range to plot: each item's verdict against the spec")}">${chips}</div>
        <div style="font-size:10.5px;color:var(--dk-text-3, #475569);text-align:right">${esc(specLabel)}</div>
      </div>`;
}

function _vizRenderSpecCompliance(items, params, cellGrid, wrap) {
  const rows = params.map((p, pi) => {
    const spec = _vizParamSpec(items, p);
    if (!spec) return null;
    if (spec.min == null && spec.max == null) return _vizSpecVerdictRow(items, p, pi, cellGrid, spec);
    // Compute the visible axis range: spec ± padding, expanded to include any item value
    const vals = items.map((_, ii) => _vizCellNumeric(cellGrid[ii][pi])).filter(v => v != null);
    if (!vals.length) return null;
    const lo = Math.min(spec.min != null ? spec.min : Infinity, ...vals);
    const hi = Math.max(spec.max != null ? spec.max : -Infinity, ...vals);
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
    const pad = (hi - lo) * 0.1 || 1;
    const axisLo = lo - pad, axisHi = hi + pad;
    const pct = (v) => ((v - axisLo) / (axisHi - axisLo)) * 100;
    // Spec band as a colored region
    let bandLeft = 0, bandWidth = 100;
    if (spec.min != null) bandLeft = pct(spec.min);
    if (spec.max != null) bandWidth = pct(spec.max) - bandLeft;
    const bandStyle = `left:${bandLeft}%;width:${bandWidth}%`;
    const range = spec.max != null && spec.min != null ? (spec.max - spec.min) : Math.abs((spec.max ?? spec.min ?? 1)) || 1;
    // Values: each dot's value above it, alternating above / below in value
    // order so neighbouring dots don't print on top of each other.
    const showV = !!_vizState.showValues;
    const rank = new Map(items.map((_, ii) => [ii, _vizCellNumeric(cellGrid[ii][pi])]).filter(e => e[1] != null)
      .sort((a, b) => a[1] - b[1]).map((e, k) => [e[0], k]));
    const dots = items.map((it, ii) => {
      const v = _vizCellNumeric(cellGrid[ii][pi]);
      if (v == null) return '';
      let color = '#9ca3af';
      let status = 'unknown';
      if (spec.min != null && v < spec.min) { color = '#dc2626'; status = flMsg('ui.viz.fail_below', null, "fail (below)"); }
      else if (spec.max != null && v > spec.max) { color = '#dc2626'; status = flMsg('ui.viz.fail_above', null, "fail (above)"); }
      else {
        const dMin = spec.min != null ? (v - spec.min) / range : Infinity;
        const dMax = spec.max != null ? (spec.max - v) / range : Infinity;
        const dEdge = Math.min(dMin, dMax);
        if (dEdge <= 0.15) { color = '#d97706'; status = 'edge'; }
        else { color = '#16a34a'; status = 'pass'; }
      }
      const up = rank.get(ii) % 2 === 0;
      const lbl = showV ? `<span style="position:absolute;left:${pct(v)}%;${up ? 'bottom:100%' : 'top:100%'};transform:translateX(-50%);font-size:9.5px;font-weight:600;color:${color};white-space:nowrap;line-height:12px;pointer-events:none">${_vizFmt(v)}</span>` : '';
      return `<div data-tip="${esc(it.label)}: ${_vizFmt(v)} (${status})"${_vizMark(it, p)}
        style="position:absolute;left:${pct(v)}%;top:50%;transform:translate(-50%,-50%);width:14px;height:14px;filter:drop-shadow(0 1px 1px rgba(0,0,0,0.35));z-index:${ii + 2}">${_vizSpecShapeSvg(ii, color, 14, true)}</div>${lbl}`;
    }).join('');
    const specLabel = [
      spec.min != null ? `≥${_vizFmt(spec.min)}` : '',
      spec.max != null ? `≤${_vizFmt(spec.max)}` : '',
    ].filter(Boolean).join(' · ');
    return `
      <div style="display:grid;grid-template-columns:200px 1fr 100px;gap:10px;align-items:center;padding:15px 0;border-bottom:1px solid var(--dk-line-soft, #f1f5f9)">
        <div style="font-size:11.5px;font-weight:600;color:var(--dk-text, #0f172a);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(p)}">${esc(p)}</div>
        <div style="position:relative;height:24px;background:var(--dk-raised, #f1f5f9);border-radius:3px">
          <div style="position:absolute;top:0;bottom:0;background:var(--dk-green-bg2, #dcfce7);border-left:1px dashed #16a34a;border-right:1px dashed #16a34a;${bandStyle}" title="${flMsg('ui.viz.in_spec_band', null, "In-spec band")}"></div>
          ${dots}
        </div>
        <div style="font-size:10.5px;color:var(--dk-text-3, #475569);text-align:right">${esc(specLabel)}</div>
      </div>`;
  }).filter(Boolean).join('');
  if (!rows) {
    wrap.innerHTML = `<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center;max-width:280px;line-height:1.5">${flMsg('ui.viz.no_specs_empty', null, "No parameters with acceptance criteria in the selected items.<br>Add specs (e.g. <code>1400..1600</code>) to measurements to enable this plot.")}</div>`;
    return;
  }
  // The key: which shape is which item.
  // Full names, wrapped at _ - / . (Jun, 30 Oct: cut at 260px, similar names read the same).
  const key = items.map((it, ii) => `<span title="${esc(it.label)}" style="display:inline-flex;align-items:center;gap:5px;max-width:360px;font-size:11px;color:var(--dk-text-2, #334155)">${_vizSpecShapeSvg(ii, 'var(--dk-muted, #64748b)', 11)}<span style="overflow-wrap:anywhere">${_vizWrapName(it.label)}${it.vizSub ? ` <span class="fl-val" translate="no" style="color:var(--dk-faint, #94a3b8)">${esc(it.vizSub)}</span>` : ''}</span></span>`).join('');
  wrap.innerHTML = `
    <div style="width:100%;overflow:auto">
      ${items.length > 1 ? `<div class="viz-spec-key" style="display:flex;flex-wrap:wrap;justify-content:center;gap:6px 16px;padding:0 0 10px">${key}</div>` : ''}
      <div style="display:grid;grid-template-columns:200px 1fr 100px;gap:10px;padding-bottom:6px;border-bottom:1px solid var(--border);font-size:10.5px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:0.05em;font-weight:600">
        <div>${flMsg('ui.col.parameter', null, "Parameter")}</div>
        <div style="text-align:center">${flMsg('ui.viz.position_in_spec', null, "Position in spec range")}</div>
        <div style="text-align:right">${flMsg('ui.col.spec', null, "Spec")}</div>
      </div>
      ${rows}
    </div>`;
}

// ====================================================================
// PLOT 5 — Box plot (custom SVG)
// ====================================================================
// Per item × parameter: compute Q1, median, Q3, min, max from replicate
// values. Rendered as grouped boxes by item along the X axis, one
// chart per parameter (or stacked vertically if multiple parameters).
// Box plot (build 29v): the Mean ± σ layout — one panel per parameter in a
// grid (up to 8; click a title to enlarge; "← All parameters"), each with its
// unit, a colour legend instead of rotated, truncated item names, round-number
// ticks (the old ones split the range into quarters: 3124.4 / 3919.2 / …), and
// the Sort / Log / Grid lines options. Box = quartiles, line = median,
// whiskers = extremes, dots = the readings; hover a box for its numbers.
let _vizBoxFocus = null;
function _vizBoxSetFocus(param) { _vizBoxFocus = param || null; _vizRender(); }
// Round-number ticks spanning [lo, hi]: 1-2-5 steps (linear) or 1-2-5 per
// decade (log, positive data only).
function _vizNiceTicks(lo, hi, log, count) {
  count = count || 4;
  if (log && lo > 0) {
    const out = [];
    for (let e = Math.floor(Math.log10(lo)) - 1; e <= Math.ceil(Math.log10(hi)) + 1; e++)
      [1, 2, 5].forEach(m => { const v = m * Math.pow(10, e); if (v >= lo * 0.999 && v <= hi * 1.001) out.push(v); });
    if (out.length >= 3) return { min: lo, max: hi, ticks: out };
    // Inside one decade (3,396–6,012 cP) the 1-2-5 grid offers one value at
    // most; round linear steps read better there, still on the log scale.
    const lin = _vizNiceTicks(lo, hi, false, count);
    const mn = lin.min > 0 ? lin.min : lo;
    return { min: mn, max: lin.max, ticks: lin.ticks.filter(v => v >= mn) };
  }
  if (!(hi > lo)) { const d = Math.abs(lo) * 0.1 || 1; lo -= d; hi += d; }
  const raw = (hi - lo) / count, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(st => st >= raw) || 10 * mag;
  const min = Math.floor(lo / step) * step, max = Math.ceil(hi / step) * step;
  const ticks = []; for (let v = min; v <= max + step / 2; v += step) ticks.push(+v.toPrecision(12));
  return { min, max, ticks };
}
let _vizBoxShown = null, _vizBoxClipN = 0;   // the enlarged box plot's frame (prefills Set range); clipPath ids
function _vizRenderBox(items, params, cellGrid, wrap) {
  {
    const order = _vizBarOrder(params, pi => items.map((_, ii) => _vizCellNumeric(cellGrid[ii][pi])));
    params = order.map(i => params[i]);
  }
  const quart = (sorted, q) => { const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos); return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo); };
  const statFor = (it, p) => {
    const vals = _vizReplicateValues(it, p);
    if (!vals.length) return null;
    const sorted = vals.slice().sort((a, b) => a - b);
    return { min: sorted[0], q1: quart(sorted, 0.25), median: quart(sorted, 0.5), q3: quart(sorted, 0.75), max: sorted[sorted.length - 1], n: sorted.length, vals };
  };
  const ps = params.filter(p => items.some(it => statFor(it, p))).slice(0, 8);
  if (!ps.length) {
    wrap.innerHTML = `<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center">${flMsg('ui.viz.no_replicates_empty', null, "No numeric replicate data in the selected items.")}</div>`;
    return;
  }
  if (_vizBoxFocus && !ps.includes(_vizBoxFocus)) _vizBoxFocus = null;
  const c = _vizAxisColors();
  const unitOf = (p) => { try { return (_vizAdapter && typeof _vizAdapter.unitFor === 'function' && _vizAdapter.unitFor(p)) || ''; } catch (_) { return ''; } };
  const log = _vizState.yScale === 'log';
  const legend = `<div style="display:flex;gap:10px 14px;flex-wrap:wrap;justify-content:center;margin-bottom:6px">${items.map((it, ii) =>
    `<span style="display:inline-flex;align-items:center;gap:5px;font-size:11px;color:${c.text};max-width:100%"><span style="width:10px;height:10px;border-radius:2px;background:${_vizColor(ii)};flex-shrink:0"></span>${_vizLegendName(it.label)}</span>`).join('')}</div>`;

  // One panel's SVG. W×H in px; `big` adds item names + n below.
  const svgFor = (p, W, H, big) => {
    const st = items.map(it => statFor(it, p));
    const live = st.filter(Boolean);
    const yr = _vizYRange(_vizYKey('box', p));
    let lo0 = Math.min(...live.map(s0 => s0.min)), hi0 = Math.max(...live.map(s0 => s0.max));
    const useLog = log && (yr && yr.min != null ? yr.min : lo0) > 0;
    if (_vizState.yZero && !useLog) { lo0 = Math.min(lo0, 0); hi0 = Math.max(hi0, 0); }   // Include 0; a typed range below still wins
    // A typed range is the frame exactly; the ticks are the nice ones inside it.
    if (yr) { if (yr.min != null && !(useLog && yr.min <= 0)) lo0 = yr.min; if (yr.max != null) hi0 = yr.max; if (!(hi0 > lo0)) hi0 = lo0 + (Math.abs(lo0) || 1); }
    const nt = _vizNiceTicks(lo0, hi0, useLog, big ? 6 : 4);
    if (yr) { nt.min = lo0; nt.max = hi0; nt.ticks = nt.ticks.filter(v => v >= lo0 - 1e-9 * Math.abs(lo0 || 1) && v <= hi0 + 1e-9 * Math.abs(hi0 || 1)); }
    if (big) _vizBoxShown = { min: nt.min, max: nt.max };
    const vals = _vizState.showValues;
    const M = { top: 16, right: 8, bottom: big ? 40 : 18, left: big ? 58 : 44 };   // label room kept with Values off: toggling moves no box
    const tf = v => useLog ? Math.log10(v) : v;
    const y = v => M.top + (H - M.top - M.bottom) * (1 - (tf(v) - tf(nt.min)) / ((tf(nt.max) - tf(nt.min)) || 1));
    const innerW = W - M.left - M.right, slot = innerW / items.length, boxW = Math.min(big ? 54 : 30, slot * 0.55);
    const grid = _vizGridOn();
    const ticks = nt.ticks.map(v => `<g>${grid ? `<line x1="${M.left}" y1="${y(v)}" x2="${W - M.right}" y2="${y(v)}" stroke="${c.grid}" stroke-width="0.6"/>` : ''}
      <text x="${M.left - 5}" y="${y(v) + 3}" font-size="${big ? 11 : 9}" fill="${c.tick}" text-anchor="end">${_vizFmt(v)}</text></g>`).join('');
    const u = unitOf(p);
    const head = _vizSharedHead(items.map(it => it.label));
    const boxes = items.map((it, ii) => {
      const s0 = st[ii]; if (!s0) return '';
      const x = M.left + (ii + 0.5) * slot, col = _vizColor(ii);
      const tip = `${it.label}\n${flMsg('ui.viz.box_tip', { p0: _vizFmt(s0.median) + (u ? ' ' + u : ''), p1: _vizFmt(s0.q1), p2: _vizFmt(s0.q3) }, "median {{p0}} · IQR {{p1}}–{{p2}}")}\n${flMsg('ui.viz.box_range', { p0: _vizFmt(s0.min), p1: _vizFmt(s0.max), p2: s0.n }, "range {{p0}}–{{p1}} · n={{p2}}")}`;
      return `<g data-tip="${esc(tip)}"${_vizMark(it, p)}>
        <rect x="${x - slot / 2}" y="${M.top}" width="${slot}" height="${H - M.top - M.bottom}" fill="transparent"/>
        <line x1="${x}" y1="${y(s0.min)}" x2="${x}" y2="${y(s0.q1)}" stroke="${col}" stroke-width="1"/>
        <line x1="${x}" y1="${y(s0.q3)}" x2="${x}" y2="${y(s0.max)}" stroke="${col}" stroke-width="1"/>
        <line x1="${x - boxW / 4}" y1="${y(s0.min)}" x2="${x + boxW / 4}" y2="${y(s0.min)}" stroke="${col}" stroke-width="1.5"/>
        <line x1="${x - boxW / 4}" y1="${y(s0.max)}" x2="${x + boxW / 4}" y2="${y(s0.max)}" stroke="${col}" stroke-width="1.5"/>
        <rect data-viz-ring x="${x - boxW / 2}" y="${y(s0.q3)}" width="${boxW}" height="${Math.max(1, y(s0.q1) - y(s0.q3))}" fill="${_vizTint(col, 0.3)}" stroke="${col}" stroke-width="1.5"/>
        <line x1="${x - boxW / 2}" y1="${y(s0.median)}" x2="${x + boxW / 2}" y2="${y(s0.median)}" stroke="${col}" stroke-width="2.5"/>
        ${s0.vals.map((v, vi) => `<circle cx="${x + (vi % 5 - 2) * (boxW / 8)}" cy="${y(v)}" r="${big ? 2.4 : 1.8}" fill="${col}" opacity="0.5"/>`).join('')}
        ${vals ? `<text x="${x}" y="${y(s0.max) - 4}" font-size="${big ? 10.5 : 9}" font-weight="600" fill="${c.text}" text-anchor="middle">${_vizFmt(s0.median)}</text>` : ''}
        ${big ? `<text x="${x}" y="${H - 22}" font-size="10.5" fill="${c.text}" text-anchor="middle">${esc(_vizShortName(it.label, Math.max(10, Math.floor(slot / 6.5)), head))}</text>
        <text x="${x}" y="${H - 8}" font-size="9.5" fill="${c.tick}" text-anchor="middle">n=${s0.n}</text>`
        : `<text x="${x}" y="${H - 5}" font-size="9" fill="${c.text}" text-anchor="middle">${esc(_vizShortName(it.label, Math.max(6, Math.floor(slot / 5.8)), head))}</text>`}
      </g>`;
    }).join('');
    // Clip to the plot so a typed range cuts whiskers and dots at its edge; the
    // item names under the plot (big) stay outside the clip.
    const clipId = `vizbox-clip-${++_vizBoxClipN}`;
    // Names are the <text> without font-weight 600 (that one is a Values label, which clips with its box).
    const NAME_RE = /<text(?![^>]*font-weight="600")[^>]*>[^<]*<\/text>/g;
    const clipped = yr ? boxes.replace(NAME_RE, '') : boxes;
    const names = yr ? (boxes.match(NAME_RE) || []).join('') : '';
    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:${H}px;display:block">${ticks}
      ${yr ? `<clipPath id="${clipId}"><rect x="0" y="${M.top - 1}" width="${W}" height="${H - M.top - M.bottom + 2}"/></clipPath>` : ''}
      <line x1="${M.left}" y1="${M.top}" x2="${M.left}" y2="${H - M.bottom}" stroke="${c.tick}" stroke-width="1"/>${yr ? `<g clip-path="url(#${clipId})">${clipped}</g>${names}` : boxes}</svg>`;
  };

  // ---- one parameter (only one, or focused) ----
  if (ps.length === 1 || _vizBoxFocus) {
    const p = _vizBoxFocus || ps[0], u = unitOf(p);
    const back = ps.length > 1 ? `<a onclick="_vizBoxSetFocus(null)" style="color:var(--primary,#2563eb);cursor:pointer;font-size:12px;white-space:nowrap">${flMsg('ui.viz.all_params_back', null, "← All parameters")}</a>` : '';
    const W = Math.max(360, (wrap.clientWidth || 700) - 24);
    wrap.innerHTML = `<div style="width:100%;padding:8px 10px;box-sizing:border-box">
      <div style="display:flex;align-items:baseline;gap:12px;margin-bottom:4px">${back}<strong style="font-size:13px;color:${c.text}">${esc(p)}</strong>${u ? `<span style="font-size:11px;color:var(--dk-faint, #94a3b8)">${esc(u)}</span>` : ''}</div>
      ${svgFor(p, W, 340, true)}
    </div>`;
    const key = _vizYKey('box', p);
    _vizYTargetSet({ key, unit: u, shown: _vizBoxShown, outside: _vizYOutside(items.flatMap(it => _vizReplicateValues(it, p)), _vizYRange(key)) });
    return;
  }

  // ---- grid of small multiples ----
  const cols = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(ps.length))));
  const gap = 10;
  const avail = Math.max(320, (wrap.clientWidth || 700) - 24);
  const cellW = Math.max(150, Math.floor((avail - (cols - 1) * gap) / cols));
  const lblChars = Math.max(10, Math.floor((cellW - 12) / 6.4));
  const cells = ps.map(p => {
    const u = unitOf(p);
    return `<div style="border:1px solid var(--border);border-radius:10px;padding:6px 6px 4px;background:var(--surface,#fff)">
      <div role="button" tabindex="0" onclick="_vizBoxSetFocus(${esc(JSON.stringify(p))})" onkeydown="if(event.key==='Enter')_vizBoxSetFocus(${esc(JSON.stringify(p))})" data-tip="${flMsg('ui.viz.enlarge', null, "Enlarge")}" style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px;min-height:28px;cursor:pointer">
        <div style="font-size:11px;font-weight:600;color:${c.text};line-height:1.25">${_vizTwoLineLabel(p, lblChars)}</div>
        <span style="display:inline-flex;gap:6px;font-size:10px;color:var(--dk-faint, #94a3b8);white-space:nowrap">${_vizYFixedTag('box', p)}${esc(u)}</span>
      </div>
      ${svgFor(p, cellW - 12, 140, false)}
    </div>`;
  }).join('');
  const more = params.length > 8 ? `<div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:8px">${flMsg('ui.viz.showing_first_n_param', { p0: 8, p1: params.length }, "Showing the first {{p0}} of {{p1}} parameters — use the Param filter to pick others.")}</div>` : '';
  wrap.innerHTML = `<div style="overflow:auto;padding:8px;width:100%;box-sizing:border-box">${legend}<div style="display:grid;grid-template-columns:repeat(${cols}, ${cellW}px);gap:${gap}px;justify-content:center">${cells}</div>${more}</div>`;
  _vizYTargetSet({ grid: true });
}

// ====================================================================
// PLOT 6 — Mean ± σ error bars (custom plugin on Chart.js bar)
// ====================================================================
// Mean ± σ (build 29u): ONE small chart per parameter, each on its own axis
// with its unit, one bar per item plus its ±σ whisker. On one shared axis
// viscosity (~4,000 cP) flattened pH, % actives and counts to invisible stubs,
// so the spread this chart exists to compare was only readable for one
// parameter. Same shape as Trend over time: up to 8 panels, click to focus,
// "← All parameters"; panels follow the Sort; bars open their readings.
let _vizEbFocus = null;
function _vizEbSetFocus(param) { _vizEbFocus = param || null; _vizRender(); }
function _vizRenderErrorBars(items, params, cellGrid, wrap) {
  if (!params.length) {
    wrap.innerHTML = `<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center">${flMsg('ui.viz.no_param_selected', null, "No parameter selected.")}</div>`;
    return;
  }
  {
    const order = _vizBarOrder(params, pi => items.map((_, ii) => _vizCellNumeric(cellGrid[ii][pi])));
    params = order.map(i => params[i]);
  }
  const MAX = 8;
  const ps = params.slice(0, MAX);
  if (_vizEbFocus && !ps.includes(_vizEbFocus)) _vizEbFocus = null;
  const c = _vizAxisColors();
  const unitOf = (p) => { try { return (_vizAdapter && typeof _vizAdapter.unitFor === 'function' && _vizAdapter.unitFor(p)) || ''; } catch (_) { return ''; } };
  const stat = (it, p) => {
    const vals = _vizReplicateValues(it, p);
    if (!vals.length) return null;
    const n = vals.length, mean = vals.reduce((a, b) => a + b, 0) / n;
    const sd = n > 1 ? Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
    return { mean, sd, n };
  };
  const legend = `<div style="display:flex;gap:10px 14px;flex-wrap:wrap;justify-content:center;margin-bottom:6px">${items.map((it, ii) =>
    `<span style="display:inline-flex;align-items:center;gap:5px;font-size:11px;color:${c.text};max-width:100%"><span style="width:10px;height:10px;border-radius:2px;background:${_vizColor(ii)};flex-shrink:0"></span>${_vizLegendName(it.label)}</span>`).join('')}</div>`;
  const whiskers = (st) => ({
    id: 'vizEbWhiskers',
    afterDatasetsDraw(chart) {
      const { ctx, scales: { y } } = chart;
      // Clipped to the plot: under a typed Y range a whisker can reach past it.
      const ca = chart.chartArea;
      ctx.save(); ctx.beginPath(); ctx.rect(ca.left, ca.top - 14, ca.right - ca.left, ca.bottom - ca.top + 14); ctx.clip();
      chart.getDatasetMeta(0).data.forEach((bar, i) => {
        const s0 = st[i]; if (!s0) return;
        const top = y.getPixelForValue(s0.mean + s0.sd), bot = y.getPixelForValue(s0.mean - s0.sd), w = 5;
        if (s0.sd > 0) {
          ctx.save(); ctx.strokeStyle = _vizColor(i); ctx.lineWidth = 1.5; ctx.beginPath();
          ctx.moveTo(bar.x, top); ctx.lineTo(bar.x, bot);
          ctx.moveTo(bar.x - w, top); ctx.lineTo(bar.x + w, top);
          ctx.moveTo(bar.x - w, bot); ctx.lineTo(bar.x + w, bot);
          ctx.stroke(); ctx.restore();
        }
        // Values: the mean above the whisker (or bar) top.
        if (_vizState.showValues) {
          ctx.save(); ctx.font = '600 9px sans-serif'; ctx.fillStyle = _vizAxisColors().text; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
          ctx.fillText(_vizFmt(s0.mean), bar.x, Math.min(top, bar.y) - 3); ctx.restore();
        }
      });
      ctx.restore();
    },
  });
  // Back rings the bar in its own panel: one chart per parameter, bar index = item.
  const ebCharts = new Map();
  _vizSetFind(_vizPanelFind(ebCharts, (v) => { const ii = items.findIndex(x => x.id === v.itemId); return ii < 0 ? null : [0, ii]; }));
  const chartFor = (canvas, p, small) => {
    const st = items.map(it => stat(it, p));
    const u = unitOf(p);
    const opts = _vizChartBase(small ? null : ((_vizAdapter && _vizAdapter.itemLabel) || 'Item'), small ? null : (u ? `${flMsg('ui.viz.mean_sd_unit', { p0: u }, "Mean ± σ ({{p0}})")}` : flMsg('ui.viz.plot_errorbars', null, "Mean ± σ")));
    opts.plugins.legend = { display: false };
    // Names under the bars, shortened to what a slot holds (full name in the
    // tooltip); the grid dropped them in 29u and left only the legend colours.
    const slotChars = Math.max(6, Math.floor((canvas.parentElement.clientWidth || 200) / Math.max(1, items.length) / 6.2));
    const head = _vizSharedHead(items.map(it => it.label));
    opts.scales.x.ticks = { ...(opts.scales.x.ticks || {}), display: true, autoSkip: false, maxRotation: 0, font: { size: small ? 9 : 11 },
      callback: (v, i) => _vizShortName(items[i] ? items[i].label : '', small ? slotChars : Math.max(slotChars, 24), head) };
    // The whisker must fit: pad the axis to mean ± sd, not just the bar top.
    const lo = Math.min(...st.filter(Boolean).map(s0 => s0.mean - s0.sd)), hi = Math.max(...st.filter(Boolean).map(s0 => s0.mean + s0.sd));
    if (isFinite(hi) && _vizState.yScale !== 'log') { opts.scales.y.suggestedMax = hi; if (lo < 0) opts.scales.y.suggestedMin = lo; }
    _vizYApply(opts.scales.y, _vizYRange(_vizYKey('errorbars', p)));
    // Room for the Values label ALWAYS, so ticking Values adds numbers and
    // moves nothing (it used to stretch the axis by 12%, shrinking every bar).
    opts.layout = { padding: { top: 14 } };
    if (small) opts.scales.y.ticks = { ...(opts.scales.y.ticks || {}), maxTicksLimit: 4, font: { size: 9 } };
    _vizAttachReadings(opts, items, [p], (dsi, idx) => ({ it: items[idx], p }));
    const readingsFooter = opts.plugins.tooltip.callbacks.footer;
    opts.plugins.tooltip.callbacks = {
      title: (tis) => tis && tis[0] ? items[tis[0].dataIndex].label : '',
      label: (cx) => { const s0 = st[cx.dataIndex]; return s0 ? `${_vizFmt(s0.mean)} ± ${_vizFmt(s0.sd)}${u ? ' ' + u : ''} (n=${s0.n})` : '—'; },
      footer: readingsFooter,
    };
    const ch = new Chart(canvas.getContext('2d'), {
      type: 'bar',
      data: { labels: items.map(it => _vizShortName(it.label, 24, head)), datasets: [{
        data: st.map(s0 => s0 ? s0.mean : null),
        backgroundColor: items.map((_, ii) => _vizTint(_vizColor(ii), 0.9)),
        borderColor: items.map((_, ii) => _vizColor(ii)), borderWidth: 1, maxBarThickness: 48,
      }] },
      options: opts,
      plugins: [whiskers(st)],
    });
    ebCharts.set(p, ch);
    return ch;
  };

  // ---- one parameter (only one, or focused) ----
  // Fills the plot area (Jun, 2026-10-20: "can we enlarge the plot to fill the whole canvas?"): the panel is
  // stretched by #tc-viz-canvas-wrap (align-items: stretch). It was height:100% of a box sized only by a
  // min-height, which resolves to nothing, so the chart fell back to Chart.js's 150 px canvas.
  if (ps.length === 1 || _vizEbFocus) {
    const p = _vizEbFocus || ps[0], u = unitOf(p);
    const back = ps.length > 1 ? `<a onclick="_vizEbSetFocus(null)" style="color:var(--primary,#2563eb);cursor:pointer;font-size:12px;white-space:nowrap">${flMsg('ui.viz.all_params_back', null, "← All parameters")}</a>` : '';
    wrap.innerHTML = `<div class="viz-one-panel" style="display:flex;flex-direction:column;width:100%;align-self:stretch;padding:8px 10px;box-sizing:border-box">
      <div style="display:flex;align-items:baseline;gap:12px;margin-bottom:4px">${back}<strong style="font-size:13px;color:${c.text}">${esc(p)}</strong>${u ? `<span style="font-size:11px;color:var(--dk-faint, #94a3b8)">${esc(u)}</span>` : ''}</div>
      <div style="position:relative;flex:1;min-height:0"><canvas></canvas></div>
    </div>`;
    _vizChart = chartFor(wrap.querySelector('canvas'), p, false);
    const key = _vizYKey('errorbars', p);
    _vizYTargetSet({ key, unit: u, outside: _vizYOutside(items.map(it => { const s0 = stat(it, p); return s0 ? s0.mean : null; }), _vizYRange(key)) });
    return;
  }

  // ---- grid of small multiples ----
  const cols = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(ps.length))));
  const gap = 10;
  const avail = Math.max(320, (wrap.clientWidth || 700) - 24);
  const cellW = Math.max(150, Math.floor((avail - (cols - 1) * gap) / cols));
  const chartH = 130;
  const lblChars = Math.max(10, Math.floor((cellW - 12) / 6.4));
  const cells = ps.map((p, i) => {
    const u = unitOf(p);
    return `<div role="button" tabindex="0" onclick="if(!event.target.closest('canvas'))_vizEbSetFocus(${esc(JSON.stringify(p))})" onkeydown="if(event.key==='Enter')_vizEbSetFocus(${esc(JSON.stringify(p))})" title="${flMsg('ui.viz.click_title_enlarge', { p0: esc(p) }, "{{p0}}: click the title to enlarge")}" style="border:1px solid var(--border);border-radius:10px;padding:6px 6px 4px;background:var(--surface,#fff);cursor:pointer">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px;min-height:28px">
        <div style="font-size:11px;font-weight:600;color:${c.text};line-height:1.25">${_vizTwoLineLabel(p, lblChars)}</div>
        <span style="display:inline-flex;gap:6px;font-size:10px;color:var(--dk-faint, #94a3b8);white-space:nowrap">${_vizYFixedTag('errorbars', p)}${esc(u)}</span>
      </div>
      <div style="position:relative;height:${chartH}px"><canvas id="tc-viz-eb-${i}"></canvas></div>
    </div>`;
  }).join('');
  const more = params.length > MAX ? `<div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:8px">${flMsg('ui.viz.showing_first_n_param', { p0: MAX, p1: params.length }, "Showing the first {{p0}} of {{p1}} parameters — use the Param filter to pick others.")}</div>` : '';
  wrap.innerHTML = `<div style="overflow:auto;padding:8px;width:100%;box-sizing:border-box">${legend}<div style="display:grid;grid-template-columns:repeat(${cols}, ${cellW}px);gap:${gap}px;justify-content:center">${cells}</div>${more}</div>`;
  ps.forEach((p, i) => {
    const cv = document.getElementById(`tc-viz-eb-${i}`);
    if (cv) _vizChartList.push(chartFor(cv, p, true));
  });
  _vizYTargetSet({ grid: true });
}

// ====================================================================
// PLOT 7 — Trend over time (one line per item, one chart per parameter)
// ====================================================================
let _vizTrendFocus = null;
function _vizTrendSetFocus(param) { _vizTrendFocus = param || null; _vizRender(); }
// One parameter's series per item: [{label, data aligned to `dates`, colors}].
function _vizTrendSeries(param, items) {
  const getTS = (_vizAdapter && typeof _vizAdapter.getTimeSeries === 'function')
    ? (it) => _vizAdapter.getTimeSeries(it, param) || []
    : () => [];
  const seriesByItem = items.map(it => {
    const points = getTS(it).map(pt => {
      const v = parseFloat(pt.value);
      if (!Number.isFinite(v)) return null;
      let d = pt.date;
      if (typeof d === 'string') d = new Date(d);
      if (!(d instanceof Date) || isNaN(d.getTime())) return null;
      return { x: d.toISOString().slice(0, 10), y: v, n: pt.n || 1 };
    }).filter(Boolean);
    points.sort((x, y) => x.x.localeCompare(y.x));
    return points;
  });
  const dates = [...new Set(seriesByItem.flat().map(pt => pt.x))].sort();
  const datasets = items.map((it, ii) => {
    const byDate = Object.fromEntries(seriesByItem[ii].map(pt => [pt.x, pt.y]));
    return {
      label: it.label,
      data: dates.map(d => byDate[d] ?? null),
      borderColor: _vizColor(ii),
      backgroundColor: _vizAlpha(_vizColor(ii), 0.2),
      pointRadius: 4,
      tension: 0.15,
      spanGaps: true,
    };
  });
  const n = seriesByItem.reduce((t, arr) => t + arr.reduce((k, pt) => k + pt.n, 0), 0);   // readings, not dates: a point is a day's mean
  return { dates, datasets, n };
}
function _vizTrendOptions(param, small) {
  const opts = _vizChartBase(small ? '' : flMsg('ui.test.test_date', null, "Test date"), small ? '' : `${param} ${flMsg('ui.viz.param_value', null, "value")}`);
  opts.plugins.legend = { display: false };   // the grid and the focus view share ONE legend above
  if (small) {
    opts.responsive = false;
    opts.animation = false;
    opts.plugins.legend = { display: false };
    opts.scales.x.ticks = { ...(opts.scales.x.ticks || {}), font: { size: 9 }, maxRotation: 0, autoSkip: true, maxTicksLimit: 3 };
    opts.scales.y.ticks = { ...(opts.scales.y.ticks || {}), font: { size: 9 }, maxTicksLimit: 4 };
    opts.elements = { point: { radius: 2 } };
  }
  opts.plugins.tooltip.callbacks = { label: (ctx) => `${ctx.dataset.label}: ${_vizFmt(ctx.parsed.y)}` };
  opts.layout = { padding: { top: 14, right: small ? 4 : 10 } };   // label room, kept with Values off so toggling moves no line
  if (_vizState.yZero && opts.scales.y.type !== 'logarithmic') opts.scales.y.beginAtZero = true;   // Include 0; a typed range wins
  _vizYApply(opts.scales.y, _vizYRange(_vizYKey('trend', param)));
  return opts;
}
// Trend over time: ONE CHART PER PARAMETER (units differ, so they can't share
// an axis) as small multiples, click one to focus — the same shape the
// histogram grid uses. It used to draw only params[0], while the footer
// promised a chart per parameter, so 7 of 8 parameters were invisible.
function _vizRenderTrend(items, params, cellGrid, wrap) {
  if (!params.length) {
    wrap.innerHTML = `<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center">${flMsg('ui.viz.no_param_selected', null, "No parameter selected.")}</div>`;
    return;
  }
  const MAX = 8;
  const ps = params.slice(0, MAX);
  if (_vizTrendFocus && !ps.includes(_vizTrendFocus)) _vizTrendFocus = null;
  const c = _vizAxisColors();
  const single = ps.length === 1 || _vizTrendFocus;
  const legend = `<div style="display:flex;gap:10px 14px;flex-wrap:wrap;justify-content:center;margin-bottom:6px">${items.map((it, ii) =>
    `<span style="display:inline-flex;align-items:center;gap:5px;font-size:11px;color:${c.text};max-width:100%"><span style="width:10px;height:10px;border-radius:2px;background:${_vizColor(ii)};flex-shrink:0"></span>${_vizLegendName(it.label)}</span>`).join('')}</div>`;

  // A point lists the readings behind it: that item, that day. Back rings it in its own panel.
  const trendCharts = new Map();
  const dayOf = (r) => {   // the day a reading plots on (a host's local-midnight date can read a day back as ISO)
    const d = new Date(r.date); if (isNaN(d.getTime())) return [];
    const k = d.toISOString().slice(0, 10);
    return [k, new Date(k + 'T00:00:00').toISOString().slice(0, 10)];
  };
  const wire = (opts, p, st, small) => {
    if (!_vizAdapter || typeof _vizAdapter.readingsFor !== 'function') return opts;
    const at = (dsi, idx) => {
      const it = items[dsi], day = st.dates[idx]; if (!it || !day) return null;
      return { it, day, r: _vizPrimaryReadings(_vizAdapter.readingsFor(it, p) || []).filter(x => dayOf(x).includes(day)) };
    };
    opts.interaction = { mode: 'nearest', intersect: true };
    if (small) opts.elements = { point: { radius: 2, hitRadius: 6 } };
    opts.onClick = (evt, els) => {
      const h = els && els.length && typeof flReadingsMenu === 'function' ? at(els[0].datasetIndex, els[0].index) : null;
      if (!h || !h.r.length) return;
      if (evt.native && evt.native.stopPropagation) evt.native.stopPropagation();   // a point is not "enlarge this panel"
      _vizMarkReturn(h.it, p, { day: h.day });
      flReadingsMenu(evt, h.r, { title: esc(`${h.it.label} · ${p} · ${h.day}`) });
    };
    opts.onHover = (evt, els) => {
      const cv = evt && evt.native && evt.native.target; if (!cv) return;
      const h = els && els.length ? at(els[0].datasetIndex, els[0].index) : null;
      cv.style.cursor = (h && h.r.length) ? 'pointer' : '';
    };
    return opts;
  };
  _vizSetFind(_vizPanelFind(trendCharts, (v, ch) => {
    const ii = items.findIndex(x => x.id === v.itemId), di = (ch.data.labels || []).indexOf(v.day);
    return ii < 0 || di < 0 ? null : [ii, di];
  }));

  // ---- one parameter (only one selected, or focused) ----
  if (single) {
    const param = _vizTrendFocus || ps[0];
    const st = _vizTrendSeries(param, items);
    const back = ps.length > 1 ? `<a onclick="_vizTrendSetFocus(null)" style="color:var(--primary,#2563eb);cursor:pointer;font-size:12px;white-space:nowrap">${flMsg('ui.viz.all_params_back', null, "← All parameters")}</a>` : '';
    if (!st.dates.length) {
      wrap.innerHTML = `<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center">${back} ${flMsg('ui.viz.no_dated_meas', { p0: esc(param) }, "No dated measurements for parameter \"{{p0}}\".")}</div>`;
      return;
    }
    wrap.innerHTML = `<div class="viz-one-panel" style="display:flex;flex-direction:column;width:100%;align-self:stretch;padding:8px 10px;box-sizing:border-box">
      <div style="display:flex;align-items:baseline;gap:12px;margin-bottom:4px">${back}${ps.length > 1 ? `<strong style="font-size:13px;color:${c.text}">${esc(param)}</strong>` : ''}<span style="font-size:11px;color:var(--dk-faint, #94a3b8)">${st.n === 1 ? flMsg('ui.viz.n_reading_one', { p0: st.n }, "{{p0}} reading") : flMsg('ui.viz.n_reading_many', { p0: st.n }, "{{p0}} readings")}</span></div>
      ${legend}
      <div style="position:relative;flex:1;min-height:320px"><canvas></canvas></div>
    </div>`;
    // min-height, not 0: the wrap's height comes from ITS min-height, so a
    // height:100% chain resolves to auto and Chart.js fell back to 150px.
    const ctx = wrap.querySelector('canvas').getContext('2d');
    _vizChart = new Chart(ctx, {
      type: 'line', data: { labels: st.dates, datasets: st.datasets },
      options: wire(_vizTrendOptions(param, false), param, st, false),
      // Values: every reading, minus any label that would print over another.
      plugins: _vizState.showValues ? [_vizValueLabelsPlugin(false, { thin: true })] : [],
    });
    trendCharts.set(param, _vizChart);
    const key = _vizYKey('trend', param);
    let unit = '';
    try { unit = (_vizAdapter && typeof _vizAdapter.unitFor === 'function' && _vizAdapter.unitFor(param)) || ''; } catch (_) {}
    _vizYTargetSet({ key, unit, outside: _vizYOutside(st.datasets.flatMap(d => d.data), _vizYRange(key)) });
    return;
  }

  // ---- grid of small multiples, one per parameter ----
  const cols = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(ps.length))));
  const gap = 10;
  const avail = Math.max(320, (wrap.clientWidth || 700) - 24);
  const cellW = Math.max(150, Math.floor((avail - (cols - 1) * gap) / cols));
  const chartH = 130;
  const lblChars = Math.max(10, Math.floor((cellW - 12) / 6.4));
  const series = ps.map(p => _vizTrendSeries(p, items));
  const cells = ps.map((p, i) => {
    const st = series[i];
    const body = st.dates.length
      ? `<canvas id="tc-viz-trend-${i}" width="${cellW - 12}" height="${chartH}" style="display:block"></canvas>`
      : `<div style="height:${chartH}px;display:flex;align-items:center;justify-content:center;color:var(--dk-faint, #94a3b8);font-size:11px;text-align:center">${flMsg('ui.viz.no_dated_readings', null, "No dated readings")}</div>`;
    return `<div role="button" tabindex="0" onclick="_vizTrendSetFocus(${esc(JSON.stringify(p))})" onkeydown="if(event.key==='Enter')_vizTrendSetFocus(${esc(JSON.stringify(p))})" title="${flMsg('ui.viz.click_to_enlarge', { p0: esc(p) }, "{{p0}} — click to enlarge")}" style="border:1px solid var(--border);border-radius:10px;padding:6px 6px 4px;background:var(--surface,#fff);cursor:pointer">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px;min-height:28px">
        <div style="font-size:11px;font-weight:600;color:${c.text};line-height:1.25">${_vizTwoLineLabel(p, lblChars)}</div>
        <span style="display:inline-flex;gap:6px;font-size:10px;color:var(--dk-faint, #94a3b8);white-space:nowrap">${_vizYFixedTag('trend', p)}n = ${st.n}</span>
      </div>
      ${body}
    </div>`;
  }).join('');
  const more = params.length > MAX ? `<div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:8px">${flMsg('ui.viz.showing_first_n_param', { p0: MAX, p1: params.length }, "Showing the first {{p0}} of {{p1}} parameters — use the Param filter to pick others.")}</div>` : '';
  wrap.innerHTML = `<div style="overflow:auto;padding:8px;width:100%;box-sizing:border-box">${legend}<div style="display:grid;grid-template-columns:repeat(${cols}, ${cellW}px);gap:${gap}px;justify-content:center">${cells}</div>${more}</div>`;
  ps.forEach((p, i) => {
    const st = series[i];
    if (!st.dates.length) return;
    const cv = document.getElementById(`tc-viz-trend-${i}`);
    if (!cv) return;
    const tch = new Chart(cv.getContext('2d'), {
      type: 'line', data: { labels: st.dates, datasets: st.datasets }, options: wire(_vizTrendOptions(p, true), p, st, true),
      // Values on a 130px panel: each item's latest reading (every point is
      // unreadable at this size; enlarge the panel for all of them). Was: no
      // plugin at all, so the Values box did nothing on the grid.
      plugins: _vizState.showValues ? [_vizValueLabelsPlugin(false, { lastOnly: true, thin: true })] : [],
    });
    trendCharts.set(p, tch);
    _vizChartList.push(tch);
  });
  _vizYTargetSet({ grid: true });
}

// ====================================================================
// PLOT 8 — Parallel coordinates (custom SVG)
// ====================================================================
function _vizRenderParallel(items, params, cellGrid, wrap) {
  const transpose = !!_vizState.transpose;
  const ranges = params.map((_, pi) => _vizParamRange(cellGrid, pi));
  const c = _vizAxisColors();
  const W = 800, H = 320;
  const MARGIN = { top: 40, right: 30, bottom: 30, left: 30 };
  const innerW = W - MARGIN.left - MARGIN.right;
  const innerH = H - MARGIN.top - MARGIN.bottom;
  // Axes = parameters (default) or items (transposed)
  const axisAxis = transpose ? items : params;
  const lineAxis = transpose ? params : items;
  const axisX = (i) => MARGIN.left + (i / Math.max(1, axisAxis.length - 1)) * innerW;
  const axisY = (norm) => MARGIN.top + (1 - norm) * innerH;
  // A title gets the room to its neighbours' titles, in up to two lines; the end ones sit inside the plot, flush
  // with the edge, so they aren't cut by it. 5.8 px per character at 9.5 px bold.
  const gap = axisAxis.length > 1 ? innerW / (axisAxis.length - 1) : innerW;
  const titleOf = (idx, x, name) => {
    const last = axisAxis.length > 1 && idx === axisAxis.length - 1;
    const first = idx === 0 && axisAxis.length > 1;
    const px = (first || last) ? gap / 2 + MARGIN.left - 10 : gap - 10;
    const lines = _vizWrapLines(name, Math.max(6, Math.floor(px / 5.8)));
    const anchor = first ? 'start' : last ? 'end' : 'middle';
    const tx = first ? x - MARGIN.left + 4 : last ? x + MARGIN.right - 4 : x;
    const y0 = MARGIN.top - (lines.length > 1 ? 22 : 12);
    return `<text x="${tx}" y="${y0}" font-size="9.5" fill="${c.text}" text-anchor="${anchor}" font-weight="600"><title>${esc(name)}</title>${lines.map((l, i) => `<tspan x="${tx}" dy="${i ? 11 : 0}">${esc(l)}</tspan>`).join('')}</text>`;
  };
  // Axis label + per-axis min/max strings
  const axes = axisAxis.map((entity, idx) => {
    const x = axisX(idx);
    let labelTop = '—', labelBot = '—', name;
    if (!transpose) {
      // entity is a parameter — use its normalised 0/1 range
      name = entity;
      const r = ranges[idx];
      labelTop = r ? _vizFmt(r.max) : '—';
      labelBot = r ? _vizFmt(r.min) : '—';
    } else {
      // entity is an item — axis spans nothing meaningful per item;
      // show the item label and "varies" markers
      name = entity.label;
    }
    return `<g>
      <line x1="${x}" y1="${MARGIN.top}" x2="${x}" y2="${H - MARGIN.bottom}" stroke="${c.tick}" stroke-width="0.8"/>
      ${titleOf(idx, x, String(name == null ? '' : name))}
      <text x="${x + 4}" y="${MARGIN.top + 4}" font-size="8.5" fill="${c.tick}" text-anchor="start">${esc(labelTop)}</text>
      <text x="${x + 4}" y="${H - MARGIN.bottom - 2}" font-size="8.5" fill="${c.tick}" text-anchor="start">${esc(labelBot)}</text>
    </g>`;
  }).join('');
  // Polylines — one per line entity. In default mode each line is an
  // item crossing the parameter axes. In transposed mode each line is
  // a parameter crossing the item axes (per-param normalisation keeps
  // each parameter's polyline visible on its own scale).
  const lines = lineAxis.map((line, lineIdx) => {
    const points = axisAxis.map((axisEntity, axisIdx) => {
      let v, rangeIdx;
      if (!transpose) {
        // axis = param, line = item → look up cellGrid[itemIdx][paramIdx]
        v = _vizCellNumeric(cellGrid[lineIdx][axisIdx]);
        rangeIdx = axisIdx;
      } else {
        // axis = item, line = param → look up cellGrid[itemIdx][paramIdx]
        v = _vizCellNumeric(cellGrid[axisIdx][lineIdx]);
        rangeIdx = lineIdx;
      }
      if (v == null) return null;
      return [axisX(axisIdx), axisY(_vizNorm(v, ranges[rangeIdx]))];
    });
    let d = '';
    let inPath = false;
    points.forEach(p => {
      if (p == null) { inPath = false; return; }
      if (!inPath) { d += `M${p[0]},${p[1]} `; inPath = true; }
      else        { d += `L${p[0]},${p[1]} `; }
    });
    // A dot where the line crosses an axis: that item × parameter, and its readings on a click.
    const dots = points.map((p, axisIdx) => {
      if (p == null) return '';
      const mk = transpose ? _vizMark(axisAxis[axisIdx], line) : _vizMark(line, axisAxis[axisIdx]);
      return `<circle${mk} cx="${p[0]}" cy="${p[1]}" r="3" fill="${_vizColor(lineIdx)}"/>`;
    }).join('');
    return `<path d="${d}" fill="none" stroke="${_vizColor(lineIdx)}" stroke-width="1.5" opacity="0.75"/>${dots}`;
  }).join('');
  // Legend reflects what the lines represent
  const legend = lineAxis.map((line, lineIdx) => {
    const label = transpose ? line : line.label;
    return `<span style="display:inline-flex;align-items:center;gap:4px;font-size:10.5px;margin-right:10px;max-width:100%">
      <span style="width:10px;height:2px;background:${_vizColor(lineIdx)};display:inline-block;flex:0 0 10px"></span>
      ${_vizLegendName(label)}
    </span>`;
  }).join('');
  wrap.innerHTML = `
    <div style="width:100%;overflow:auto;display:flex;flex-direction:column;gap:6px">
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;min-width:600px;height:${H}px">${axes}${lines}</svg>
      <div style="padding:6px 10px;font-size:11px;text-align:center">${legend}</div>
    </div>`;
}

// ====================================================================
// Shared HTML tooltip for small-canvas charts (scatter matrix cells).
// Chart.js draws its built-in tooltip INSIDE the canvas, so in a ~100px cell
// the box was cut off at the cell edge. This renders ONE fixed-position <div>
// on <body>, anchored at the hovered point and clamped to the viewport.
// Use as: tooltip: { enabled: false, external: _vizExternalTip, callbacks: {…} }
function _vizExternalTip(context) {
  if (typeof document === 'undefined') return;
  const t = context && context.tooltip;
  let el = document.getElementById('viz-ext-tip');
  if (!el) {
    el = document.createElement('div');
    el.id = 'viz-ext-tip';
    el.setAttribute('role', 'tooltip');
    // Surface (fill, text color, corners, shadow) comes from the shared tooltip look in styles.css.
    el.style.cssText = 'position:fixed;z-index:10000;pointer-events:none;font-size:11.5px;line-height:1.45;padding:6px 9px;max-width:280px;opacity:0;transition:opacity .08s;left:0;top:0';
    document.body.appendChild(el);
    // Hide on any scroll (the anchor moves) — Chart.js only hides on pointer leave.
    window.addEventListener('scroll', () => { el.style.opacity = '0'; }, true);
  }
  if (!t || t.opacity === 0 || !t.dataPoints || !t.dataPoints.length) { el.style.opacity = '0'; return; }
  if (typeof _flReadingsMenuOpen === 'function' && _flReadingsMenuOpen()) { el.style.opacity = '0'; return; }
  const e_ = (v) => (typeof esc === 'function') ? esc(String(v)) : String(v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const title = (t.title || []).filter(Boolean).join(' ');
  // A label's before / after lines too (the DOE scatter's pooled-readings note is an afterLabel). With more than one
  // series in the tip (an index tooltip), each line keeps its series color, as Chart.js's own box showed it.
  const body = t.body || [], many = body.length > 1;
  const sw = (i) => { const c = (t.labelColors || [])[i] || {}, col = c.borderColor || c.backgroundColor; return many && col && typeof col === 'string' ? `<span style="display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:6px;vertical-align:0;background:${e_(col)}"></span>` : ''; };
  const row = (l, i) => (l === '' || l == null ? '' : `<div>${i == null ? '' : sw(i)}${e_(l)}</div>`);
  el.innerHTML = (title ? `<div style="font-weight:600;margin-bottom:2px">${e_(title)}</div>` : '')
    + (t.beforeBody || []).map(l => row(l)).join('')
    + body.map((b, i) => [...(b.before || []).map(l => row(l)), ...(b.lines || []).map((l, j) => row(l, j === 0 ? i : null)), ...(b.after || []).map(l => row(l))].join('')).join('')
    + (t.afterBody || []).map(l => row(l)).join('')
    + ((t.footer || []).filter(Boolean).length ? `<div style="opacity:.7;margin-top:2px">${t.footer.filter(Boolean).map(e_).join('<br>')}</div>` : '');
  const r = context.chart.canvas.getBoundingClientRect();
  const px = r.left + t.caretX, py = r.top + t.caretY;
  el.style.opacity = '1';
  const w = el.offsetWidth, h = el.offsetHeight, pad = 8;
  let left = px + 12, top = py - h - 10;                        // above-right of the point
  if (left + w > window.innerWidth - pad) left = px - w - 12;   // flip left near the right edge
  if (left < pad) left = pad;
  if (top < pad) top = py + 14;                                 // flip below near the top
  if (top + h > window.innerHeight - pad) top = Math.max(pad, window.innerHeight - h - pad);
  el.style.left = Math.round(left) + 'px';
  el.style.top = Math.round(top) + 'px';
}

// Split a label into at most two lines of ~maxChars at word boundaries (hard
// break for one over-long word); ellipsis on line 2 only if it still overflows.
// Returns escaped HTML with a <br>.
function _vizTwoLineLabel(text, maxChars) {
  const e_ = (v) => (typeof esc === 'function') ? esc(String(v)) : String(v);
  return _vizWrapLines(text, maxChars).map(e_).join('<br>');
}
function _vizWrapLines(text, maxChars) {
  const t = String(text == null ? '' : text).trim();
  if (t.length <= maxChars) return [t];
  const words = t.split(/\s+/);
  let l1 = '';
  while (words.length && ((l1 ? l1 + ' ' : '') + words[0]).length <= maxChars) l1 = (l1 ? l1 + ' ' : '') + words.shift();
  if (!l1) { l1 = words[0].slice(0, maxChars); words[0] = words[0].slice(maxChars); }
  let l2 = words.join(' ');
  if (l2.length > maxChars) l2 = l2.slice(0, Math.max(1, maxChars - 1)).trimEnd() + '…';
  return l2 ? [l1, l2] : [l1];
}
// A legend entry's name: whole, with an ellipsis only when it is wider than the legend row, and whole on hover.
// Shorten a name from the MIDDLE. Names in a run often share a long start (SAMP-0221_2026-10-06_BeverageQC…) and
// differ only at the end, so cutting the end made them all read the same (Jun, 30 Oct). The tooltip has the full name.
function _vizMidTrunc(s, max) {
  s = String(s == null ? '' : s);
  if (s.length <= max) return s;
  if (max < 8) return s.slice(0, max - 1) + '…';
  const tail = Math.ceil((max - 1) * 0.55);
  return s.slice(0, max - 1 - tail) + '…' + s.slice(s.length - tail);
}

// Where a slot holds only a few letters, the start the names share says nothing: drop it. _vizSharedHead is how
// long that shared start is, cut back to a separator so no word is split (0 when under 6 or one name).
function _vizSharedHead(labels) {
  const L = (labels || []).map(l => String(l == null ? '' : l));
  if (L.length < 2) return 0;
  const a = L[0];
  let n = 0;
  while (n < a.length && L.every(l => l[n] === a[n])) n++;
  if (!n) return 0;
  const cut = Math.max(...['_', '-', ' ', '/', '.', '·', '—'].map(ch => a.lastIndexOf(ch, n - 1))) + 1;
  return cut >= 6 ? cut : 0;
}
function _vizShortName(label, max, head) {
  const t = String(label == null ? '' : label);
  if (t.length <= max) return t;
  if (head > 0 && head < t.length) { const rest = t.slice(head); return '…' + (rest.length <= max - 1 ? rest : _vizMidTrunc(rest, max - 1)); }
  return _vizMidTrunc(t, max);
}

// The item-name column of the table plots (Spec compliance key aside: Pass/fail tiles, Heatmap, Cpk): the full name,
// wrapped at _ - / . instead of cut, an optional grey second line (item.vizSub: a test report's date), and an edge the
// user drags to set the column's width, kept per browser (Jun, 30 Oct). A real width, not only a cap: with 19 parameters
// the table squeezed a max-width column to one letter a line and the drag could not widen it (Jun, 16 Dec).
const _VIZ_NAMECOL_KEY = 'formlab_viz_namecol_w';
function _vizNameColW() {
  try { const w = +localStorage.getItem(_VIZ_NAMECOL_KEY); return w >= 100 && w <= 640 ? w : 200; } catch (_) { return 200; }
}
function _vizWrapName(label) {
  return esc(String(label == null ? '' : label)).replace(/([_\-\/.])/g, '$1<wbr>');
}
function _vizNameCell(label, sub, style) {
  const t = String(label == null ? '' : label);
  return `<td class="viz-namecol" style="padding:5px 8px;font-size:11px;font-weight:600;color:var(--dk-text, #0f172a);background:var(--dk-surface, #fff);line-height:1.3;width:var(--viz-namecol, 200px);min-width:var(--viz-namecol, 200px);max-width:var(--viz-namecol, 200px);box-sizing:border-box;white-space:normal;overflow-wrap:anywhere;${style || ''}" title="${esc(t)}">${_vizWrapName(t)}${sub ? `<div class="fl-val" translate="no" style="font-size:10px;font-weight:400;color:var(--dk-faint, #94a3b8)">${esc(sub)}</div>` : ''}</td>`;
}
function _vizNameHead(text, style) {
  return `<th class="viz-namecol-h" style="position:relative;padding:5px 8px;width:var(--viz-namecol, 200px);min-width:var(--viz-namecol, 200px);box-sizing:border-box;background:var(--dk-subtle, #f8fafc);text-align:left;vertical-align:bottom;font-size:10.5px;color:var(--dk-text-3, #475569);${style || ''}">${esc(text)}<span class="viz-namecol-grip" onmousedown="_vizNameColDrag(event)" title="${flMsg('ui.dash.chrome.drag_resize', null, "Drag to resize")}" aria-hidden="true"></span></th>`;
}
function _vizNameTableStyle() { return `--viz-namecol:${_vizNameColW()}px`; }
function _vizNameColDrag(e) {
  const th = e.target.closest('th'), table = th && th.closest('table');
  if (!table) return;
  e.preventDefault(); e.stopPropagation();
  const x0 = e.clientX, w0 = th.getBoundingClientRect().width;
  let w = w0;
  const move = ev => { w = Math.round(Math.max(100, Math.min(640, w0 + ev.clientX - x0))); table.style.setProperty('--viz-namecol', w + 'px'); };
  const up = () => {
    document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up);
    document.body.classList.remove('viz-namecol-dragging');
    try { localStorage.setItem(_VIZ_NAMECOL_KEY, String(w)); } catch (_) {}
  };
  document.body.classList.add('viz-namecol-dragging');
  document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
}

function _vizLegendName(label) {
  const t = String(label == null ? '' : label);
  return `<span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(t)}">${esc(t)}</span>`;
}

// Formula grouping for plots that colour BY FORMULA (scatter matrix).
// Items are generic adapter rows (tests / samples / batches / formulas), so
// resolve each one's formula from the db: a formula is itself, a sample or
// batch points at one, a test report goes through its sample. An explicit
// item.formulationId wins. Returns { id, name } or null.
function _vizItemFormula(it) {
  if (!it || typeof db === 'undefined' || !db) return null;
  const F = (id) => { const f = id && (db.formulations || []).find(x => x.id === id); return f ? { id: f.id, name: f.name || f.uid || 'Formula' } : null; };
  const viaBatch = (bid) => { const b = bid && (db.batches || []).find(x => x.id === bid); return b ? F(b.formulationId) : null; };
  const viaSample = (s) => s ? (F(s.formulationId) || viaBatch(s.batchId)) : null;
  if (it.formulationId) return F(it.formulationId);
  const asFormula = F(it.id); if (asFormula) return asFormula;
  const s = (db.samples || []).find(x => x.id === it.id); if (s) return viaSample(s);
  const b = (db.batches || []).find(x => x.id === it.id); if (b) return F(b.formulationId);
  const t = (db.testResults || []).find(x => x.id === it.id); if (t) return viaSample((db.samples || []).find(x => x.id === t.sampleId));
  return null;
}
// Well-separated categorical colours for formula groups (the per-item palette
// has near-identical blues / greens / purples). Colourblind mode keeps its
// own palette.
const _VIZ_GROUP_PALETTE = ['#2563eb', '#ea580c', '#16a34a', '#9333ea', '#dc2626', '#0891b2', '#ca8a04', '#db2777', '#475569', '#65a30d', '#7c2d12', '#0f766e'];
function _vizGroupColor(i) {
  const pal = _vizColorblindEnabled() ? _VIZ_PALETTE_COLORBLIND : _VIZ_GROUP_PALETTE;
  return pal[i % pal.length];
}
// Group plotted items by formula (shared by the scatter matrix and histogram
// grid). hasValue(ii) says whether item ii has any value for the plotted
// parameters — a formula with none is dimmed in the legend.
function _vizFormulaGroups(items, hasValue) {
  const groupOf = items.map(it => _vizItemFormula(it));
  const keyOf = (ii) => groupOf[ii] ? groupOf[ii].id : '__none__';
  const groups = new Map();
  items.forEach((it, ii) => {
    const k = keyOf(ii);
    if (!groups.has(k)) groups.set(k, { key: k, name: groupOf[ii] ? groupOf[ii].name : flMsg('ui.viz.no_formula', null, "(no formula)"), idx: groups.size, count: 0, hasAny: false });
    const g = groups.get(k);
    g.count++;
    if (hasValue(ii)) g.hasAny = true;
  });
  const colorOfKey = (k) => k === '__none__' ? '#94a3b8' : _vizGroupColor(groups.get(k).idx);
  const legendHtml = (maxWidthPx) => `<div style="display:flex;flex-wrap:wrap;justify-content:center;gap:4px 14px;padding:0 2px 10px;${maxWidthPx ? `max-width:${maxWidthPx}px;margin:0 auto;` : ''}font-size:11px;color:var(--dk-text-3, #475569)">${[...groups.values()].map(g => {
    const tip = `${g.name} — ${flMsg('ui.viz.formula_count', { p0: g.count }, "{{p0}} items")}${g.hasAny ? '' : flMsg('ui.viz.formula_no_values', null, " (no values for these parameters)")}`;
    return `<span style="display:inline-flex;align-items:center;gap:5px;white-space:nowrap;${g.hasAny ? '' : 'opacity:.45'}" title="${esc(tip)}"><span style="width:9px;height:9px;border-radius:50%;background:${colorOfKey(g.key)};flex:0 0 9px"></span>${esc(_truncLabel(g.name, 34))}${g.count > 1 ? `<span style="color:var(--dk-faint, #94a3b8)">· ${g.count}</span>` : ''}</span>`;
  }).join('')}</div>`;
  return { groupOf, keyOf, groups, colorOfKey, colorOfItem: (ii) => colorOfKey(keyOf(ii)), legendHtml };
}

// PLOT 9 — Scatter matrix
// ====================================================================
// Grid of scatters: row i, col j = scatter of param[i] vs param[j].
// Diagonal shows a tiny histogram (we just leave it blank for brevity).
function _vizRenderScatterMatrix(items, params, cellGrid, wrap) {
  // Cap at 6 params to keep grid manageable; user can use Param filter
  const MAX = 6;
  const ps = params.slice(0, MAX);
  if (ps.length < 2) {
    wrap.innerHTML = `<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center">${flMsg('ui.viz.need_scatter_params', null, "Need at least 2 parameters for a scatter matrix.")}</div>`;
    return;
  }
  // Build grid of <canvas> elements
  const cellSize = Math.floor(Math.min(640, wrap.clientWidth - 40) / ps.length);
  const cells = [];
  for (let r = 0; r < ps.length; r++) {
    for (let c = 0; c < ps.length; c++) {
      cells.push(`<canvas id="tc-viz-sm-${r}-${c}" width="${cellSize}" height="${cellSize}" style="display:block;border:1px solid var(--dk-line-soft, #e2e8f0)"></canvas>`);
    }
  }
  // Axis labels: full name on up to TWO lines sized to the cell (was cut at 12
  // chars), ellipsis only if it still doesn't fit; full name in the title.
  const lblChars = Math.max(8, Math.floor((cellSize - 8) / 6));
  const headers = ps.map(p => `<div style="font-size:10.5px;font-weight:600;color:var(--dk-text-3, #475569);text-align:center;padding:4px 3px;overflow:hidden;width:${cellSize}px;line-height:1.2;align-self:end" title="${esc(p)}">${_vizTwoLineLabel(p, lblChars)}</div>`).join('');
  const rowLabel = (p) => `<div style="writing-mode:vertical-rl;transform:rotate(180deg);font-size:10.5px;font-weight:600;color:var(--dk-text-3, #475569);text-align:center;height:${cellSize}px;display:flex;align-items:center;justify-content:center;padding:0 3px" title="${esc(p)}"><span style="line-height:1.2">${_vizTwoLineLabel(p, lblChars)}</span></div>`;
  // Colour BY FORMULA: every report / sample / batch of one formula shares a
  // colour, so formulas separate at a glance; the legend names the formulas.
  // A formula whose items have no value for any plotted parameter is dimmed.
  const piAll = ps.map(p => params.indexOf(p));
  const fg = _vizFormulaGroups(items, (ii) => piAll.some(pi => _vizCellNumeric(cellGrid[ii][pi]) != null));
  const groupOf = fg.groupOf;
  const itemColor = fg.colorOfItem;
  const legend = fg.legendHtml(ps.length * cellSize + 40);
  let grid = `<div style="display:grid;grid-template-columns:auto repeat(${ps.length}, ${cellSize}px);gap:0;width:fit-content">`;
  grid += `<div></div>${headers}`;
  for (let r = 0; r < ps.length; r++) {
    grid += rowLabel(ps[r]);
    for (let c = 0; c < ps.length; c++) {
      grid += `<canvas id="tc-viz-sm-${r}-${c}" width="${cellSize}" height="${cellSize}" style="display:block;border:1px solid var(--dk-line-soft, #e2e8f0)"></canvas>`;
    }
  }
  grid += `</div>`;
  wrap.innerHTML = `<div style="overflow:auto;padding:8px">${legend}${grid}</div>`;
  // Render each scatter (Chart.js scatter; diagonal = simple histogram via bar)
  for (let r = 0; r < ps.length; r++) {
    for (let c = 0; c < ps.length; c++) {
      const canvas = document.getElementById(`tc-viz-sm-${r}-${c}`);
      if (!canvas) continue;
      const ctx = canvas.getContext('2d');
      if (r === c) {
        // Diagonal: histogram
        const piX = params.indexOf(ps[r]);
        const vals = items.map((_, ii) => _vizCellNumeric(cellGrid[ii][piX])).filter(v => v != null);
        const bins = _vizMakeBins(vals, 8);
        const chart = new Chart(ctx, {
          type: 'bar',
          data: {
            labels: bins.labels,
            datasets: [{ data: bins.counts, backgroundColor: '#2563eb', borderColor: '#1d4ed8', borderWidth: 1 }],
          },
          options: {
            responsive: false,
            maintainAspectRatio: false,
            plugins: {
              legend: { display: false },
              tooltip: {
                enabled: false,
                external: _vizExternalTip,
                callbacks: {
                  title: () => String(ps[r]),
                  label: (tctx) => { const n = bins.counts[tctx.dataIndex]; return `${bins.labels[tctx.dataIndex]}: ${n} item${n === 1 ? '' : 's'}`; },
                },
              },
            },
            scales: {
              x: { display: false }, y: { display: false },
            },
          },
        });
        _vizChartList.push(chart);
      } else {
        const piX = params.indexOf(ps[c]);
        const piY = params.indexOf(ps[r]);
        const pts = items.map((it, ii) => {
          const x = _vizCellNumeric(cellGrid[ii][piX]);
          const y = _vizCellNumeric(cellGrid[ii][piY]);
          if (x == null || y == null) return null;
          const g = groupOf[ii];
          return { x, y, _label: it.label, _color: itemColor(ii), _formula: (g && g.id !== it.id) ? g.name : '' };
        }).filter(Boolean);
        const chart = new Chart(ctx, {
          type: 'scatter',
          data: {
            datasets: [{
              data: pts,
              backgroundColor: pts.map(p => p._color),
              borderColor: pts.map(p => p._color),
              pointRadius: 4,
            }],
          },
          options: {
            responsive: false,
            maintainAspectRatio: false,
            plugins: {
              legend: { display: false },
              tooltip: {
                enabled: false,
                external: _vizExternalTip,   // HTML tooltip: not clipped by the small cell canvas
                callbacks: {
                  title: (tItems) => { const p = pts[tItems[0].dataIndex]; return p ? p._label : ''; },
                  label: (tctx) => {
                    const p = pts[tctx.dataIndex];
                    const lines = [`${ps[c]}: ${_vizFmt(p.x)}`, `${ps[r]}: ${_vizFmt(p.y)}`];
                    return p._formula ? [`Formula: ${p._formula}`, ...lines] : lines;
                  },
                },
              },
            },
            // grace: points at the extremes sat ON the cell's edge, half drawn.
            scales: { x: { display: false, grace: '6%' }, y: { display: false, grace: '6%' } },
          },
        });
        _vizChartList.push(chart);
      }
    }
  }
}

function _vizMakeBins(values, nBins) {
  if (!values.length) return { labels: [], counts: [] };
  const lo = Math.min(...values), hi = Math.max(...values);
  if (lo === hi) return { labels: [_vizFmt(lo)], counts: [values.length] };
  const w = (hi - lo) / nBins;
  const counts = new Array(nBins).fill(0);
  const labels = [];
  for (let i = 0; i < nBins; i++) labels.push(`${_vizFmt(lo + i * w)}`);
  values.forEach(v => {
    let idx = Math.floor((v - lo) / w);
    if (idx >= nBins) idx = nBins - 1;
    if (idx < 0) idx = 0;
    counts[idx]++;
  });
  return { labels, counts };
}

// ====================================================================
// PLOT 10 — Z-score deviation chart
// ====================================================================
function _vizRenderZScore(items, params, cellGrid, wrap) {
  const ctx = _vizMountCanvas(wrap);
  const transpose = !!_vizState.transpose;
  // Per-param mean + sd across items (orientation-independent)
  const stats = params.map((_, pi) => {
    const vals = items.map((_, ii) => _vizCellNumeric(cellGrid[ii][pi])).filter(v => v != null);
    if (vals.length < 2) return null;
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (vals.length - 1));
    return { mean, sd };
  });
  // Z-score lookup independent of orientation
  const zAt = (ii, pi) => {
    const s = stats[pi];
    const v = _vizCellNumeric(cellGrid[ii][pi]);
    if (v == null) return null;            // no value → no bar (was a 0 bar reading "on the mean")
    if (!s || s.sd === 0) return 0;
    return (v - s.mean) / s.sd;
  };
  let labels, datasets, xLabel;
  if (!transpose) {
    labels = params; xLabel = (_vizAdapter && _vizAdapter.paramLabel) || flMsg('ui.col.parameter', null, "Parameter");
    datasets = items.map((it, ii) => ({
      label: it.label,
      data: params.map((_, pi) => zAt(ii, pi)),
      backgroundColor: function (cx) {
        const z = cx.parsed?.y || 0; const az = Math.abs(z);
        if (az >= 3) return '#dc2626';
        if (az >= 2) return '#d97706';
        return _vizColor(ii);
      },
      borderColor: _vizColor(ii), borderWidth: 1,
    }));
  } else {
    labels = items.map(it => it.label); xLabel = (_vizAdapter && _vizAdapter.itemLabel) || flMsg('ui.find.item', null, "Item");
    datasets = params.map((p, pi) => ({
      label: p,
      data: items.map((_, ii) => zAt(ii, pi)),
      backgroundColor: function (cx) {
        const z = cx.parsed?.y || 0; const az = Math.abs(z);
        if (az >= 3) return '#dc2626';
        if (az >= 2) return '#d97706';
        return _vizColor(pi);
      },
      borderColor: _vizColor(pi), borderWidth: 1,
    }));
  }
  const opts = _vizChartBase(xLabel, flMsg('ui.viz.zscore_axis', null, "Z-score (σ from peer mean)"));
  opts.scales.y.suggestedMin = -3.5;
  opts.scales.y.suggestedMax = 3.5;
  // The 0 / ±2σ / ±3σ reference lines are drawn by zRefLines below, NOT as
  // coloured grid lines: they were the grid's colour function, so with Grid
  // lines off (the default) the peer mean and the outlier thresholds vanished
  // and the bars floated with nothing to deviate from.
  opts.plugins.tooltip.callbacks = {
    label: (ctx) => {
      const z = ctx.parsed.y;
      const sev = Math.abs(z) >= 3 ? flMsg('ui.viz.strong_outlier', null, " ⚠ strong outlier") : Math.abs(z) >= 2 ? flMsg('ui.viz.outlier', null, " ⚠ outlier") : '';
      return `${ctx.dataset.label}: z=${z.toFixed(2)}${sev}`;
    },
  };
  _vizAttachReadings(opts, items, params);
  _vizSetFind(_vizGridFind(items, params));
  // ±2σ amber and ±3σ red dashed behind the bars, labelled at the right edge;
  // the 0 line (the peer mean) solid and OVER the bars, as a bar baseline.
  const zRefLines = {
    id: 'vizZRefLines',
    beforeDatasetsDraw(chart) {
      const { ctx: zc, chartArea: a, scales: { y } } = chart;
      if (!a || !y) return;
      [[2, '#d97706'], [3, '#dc2626']].forEach(([k, col]) => [k, -k].forEach(v => {
        if (v < y.min || v > y.max) return;
        const py = Math.round(y.getPixelForValue(v)) + 0.5;
        zc.save(); zc.strokeStyle = col; zc.globalAlpha = 0.7; zc.lineWidth = 1; zc.setLineDash([4, 3]);
        zc.beginPath(); zc.moveTo(a.left, py); zc.lineTo(a.right, py); zc.stroke();
        zc.setLineDash([]); zc.globalAlpha = 1; zc.fillStyle = col; zc.font = '600 9px sans-serif';
        zc.textAlign = 'right'; zc.textBaseline = v > 0 ? 'bottom' : 'top';
        zc.fillText(`${v > 0 ? '+' : '−'}${k}σ`, a.right - 3, v > 0 ? py - 2 : py + 2);
        zc.restore();
      }));
    },
    afterDatasetsDraw(chart) {
      const { ctx: zc, chartArea: a, scales: { y } } = chart;
      if (!a || !y || 0 < y.min || 0 > y.max) return;
      const py = Math.round(y.getPixelForValue(0)) + 0.5;
      zc.save(); zc.strokeStyle = _vizAxisColors().tick; zc.lineWidth = 1;
      zc.beginPath(); zc.moveTo(a.left, py); zc.lineTo(a.right, py); zc.stroke(); zc.restore();
    },
  };
  _vizChart = new Chart(ctx, {
    type: 'bar',
    data: { labels, datasets },
    options: opts,
    plugins: [zRefLines].concat(_vizState.showValues ? [_vizValueLabelsPlugin(false, { fmt: v => (v > 0 ? '+' : '') + v.toFixed(1) })] : []),
  });
}

// ====================================================================
// PLOT 11 — Pass/fail tile grid
// ====================================================================
function _vizRenderPassFail(items, params, cellGrid, wrap) {
  // Pass/fail status comes from the adapter (host knows how to grade
  // its own measurements). Falls back to a no-data tile if the adapter
  // doesn't implement getPassFail — the plot then shows everything as
  // "no-criteria".
  const statusFor = (it, paramName) => {
    if (_vizAdapter && typeof _vizAdapter.getPassFail === 'function') {
      const res = _vizAdapter.getPassFail(it, paramName) || {};
      return { status: res.status || 'no-criteria', m: res.measurement || null };
    }
    return { status: 'no-criteria', m: null };
  };
  const tileFor = (st) => {
    const map = {
      pass: { bg:'var(--dk-green-bg2, #dcfce7)', bd:'var(--dk-green-line, #bbf7d0)', c:'var(--dk-green-fg, #15803d)', label:'✓' },
      fail: { bg:'var(--dk-red-bg2, #fee2e2)', bd:'var(--dk-red-line, #fecaca)', c:'var(--dk-red-fg, #b91c1c)', label:'✕' },
      untested: { bg:'var(--dk-amber-bg2, #fef3c7)', bd:'var(--dk-amber-line, #fde68a)', c:'var(--dk-amber-fg, #92400e)', label:'○' },
      'no-criteria': { bg:'var(--dk-raised, #f1f5f9)', bd:'var(--dk-line, #cbd5e1)', c:'var(--dk-faint, #94a3b8)', label:'—' },
    };
    return map[st] || map['no-criteria'];
  };
  const transpose = !!_vizState.transpose;
  const rowAxis = transpose ? params : items;
  const colAxis = transpose ? items : params;
  const rowLbl = (i) => transpose ? params[i] : items[i].label;
  const colLbl = (j) => transpose ? items[j].label : params[j];
  const lookupItem  = (i, j) => transpose ? items[j] : items[i];
  const lookupParam = (i, j) => transpose ? params[i] : params[j];
  const cornerLabel = transpose ? flMsg('ui.col.parameter', null, "Parameter") : flMsg('ui.find.item', null, "Item");
  const headerCells = colAxis.map((_, j) => `
    <th style="padding:5px 6px;font-size:10px;color:var(--dk-text-3, #475569);font-weight:600;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);text-align:center;vertical-align:bottom;line-height:1.25" title="${esc(colLbl(j))}"><div style="max-width:110px;margin:0 auto;white-space:normal;overflow-wrap:break-word">${esc(colLbl(j))}</div></th>`).join('');
  const rows = rowAxis.map((_, i) => {
    const cells = colAxis.map((_, j) => {
      const it = lookupItem(i, j);
      const p  = lookupParam(i, j);
      const { status, m } = statusFor(it, p);
      const t = tileFor(status);
      const tip = m ? `${it.label} · ${p}: ${esc(m.value || '—')}${m.unit ? ' ' + m.unit : ''} (${status})` : `${flMsg('ui.viz.item_param_no_data', { p0: it.label + ' · ' + p }, "{{p0}}: no data")}`;
      // Pass-fail uses *semantic* colors (green text on light green bg =
      // pass, etc.) which are already accessible AND carry meaning.
      return `<td style="padding:6px;background:${t.bg};color:${t.c} !important;border:1px solid var(--border);text-align:center;font-weight:700;font-size:14px;width:50px" title="${esc(tip)}"${m ? _vizMark(it, p) : ''}>${t.label}</td>`;
    }).join('');
    return `<tr>
      ${_vizNameCell(rowLbl(i), transpose ? '' : (items[i].vizSub || ''), 'border:1px solid var(--border)')}
      ${cells}
    </tr>`;
  }).join('');
  wrap.innerHTML = `
    <div style="width:100%">
      <div class="fl-freeze fl-freeze-col">
      <table style="border-collapse:collapse;width:auto;${_vizNameTableStyle()}">
        <thead><tr>
          ${_vizNameHead(cornerLabel, 'border:1px solid var(--border);position:sticky;left:0;z-index:3')}
          ${headerCells}
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      </div>
      <div style="margin-top:10px;display:flex;gap:14px;font-size:11px;color:var(--dk-text-3, #475569)">
        <span><span style="display:inline-block;width:10px;height:10px;background:var(--dk-green-bg2, #dcfce7);border:1px solid var(--dk-green-line, #bbf7d0);border-radius:2px;vertical-align:-1px"></span> pass</span>
        <span><span style="display:inline-block;width:10px;height:10px;background:var(--dk-red-bg2, #fee2e2);border:1px solid var(--dk-red-line, #fecaca);border-radius:2px;vertical-align:-1px"></span> fail</span>
        <span><span style="display:inline-block;width:10px;height:10px;background:var(--dk-amber-bg2, #fef3c7);border:1px solid var(--dk-amber-line, #fde68a);border-radius:2px;vertical-align:-1px"></span> untested</span>
        <span><span style="display:inline-block;width:10px;height:10px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--dk-line, #cbd5e1);border-radius:2px;vertical-align:-1px"></span> no spec</span>
      </div>
    </div>`;
}

// ====================================================================
// Desirability ranking (Pro, compare.proPlots)
// ====================================================================
// One parameter's desirability, 0..1. Two-sided spec: 1 at the centre, 0.5 on a limit, 0 half a spec width outside.
// One-sided: 0.5 on the limit, rising to 1 at the best value among the items picked (larger is better for a minimum,
// smaller for a maximum), and falling to 0 the same distance on the wrong side. null when there's nothing to score.
function _vizDesirabilityOf(v, spec, vals) {
  if (!spec || !Number.isFinite(v)) return null;
  const lo = Number.isFinite(Number(spec.min)) && spec.min !== '' && spec.min != null ? Number(spec.min) : null;
  const hi = Number.isFinite(Number(spec.max)) && spec.max !== '' && spec.max != null ? Number(spec.max) : null;
  if (lo == null && hi == null) return null;
  const clamp = x => Math.max(0, Math.min(1, x));
  if (lo != null && hi != null) {
    if (!(hi > lo)) return v === lo ? 1 : 0;
    const half = (hi - lo) / 2, c = (lo + hi) / 2;
    if (v >= lo && v <= hi) return clamp(1 - 0.5 * Math.abs(v - c) / half);
    const out = v < lo ? lo - v : v - hi;
    return clamp(0.5 * (1 - out / half));
  }
  const ok = (vals || []).filter(Number.isFinite);
  const best = lo != null ? Math.max(...ok, v) : Math.min(...ok, v);
  const lim = lo != null ? lo : hi;
  const span = Math.abs(best - lim) || Math.abs(lim) * 0.2 || 1;
  const past = lo != null ? v - lo : hi - v;            // > 0 on the good side
  return past >= 0 ? clamp(0.5 + 0.5 * past / span) : clamp(0.5 * (1 + past / span));
}
// The overall score: the geometric mean, 0 when any parameter is 0.
function _vizOverallDesirability(ds) {
  const xs = ds.filter(d => d != null);
  if (!xs.length) return null;
  if (xs.some(d => d <= 0)) return 0;
  return Math.exp(xs.reduce((s, d) => s + Math.log(d), 0) / xs.length);
}
function _vizDesirabilityColor(d) {
  return d >= 0.75 ? '#16a34a' : d >= 0.5 ? '#65a30d' : d > 0 ? '#d97706' : '#dc2626';
}
// Width in px of the widest of these names in the plot's own font, clamped to [lo, hi].
function _vizNamesWidth(names, weightSize, el, lo, hi) {
  let w = 0;
  try {
    const ctx = (_vizNamesWidth.c || (_vizNamesWidth.c = document.createElement('canvas'))).getContext('2d');
    ctx.font = weightSize + ' ' + ((el && getComputedStyle(el).fontFamily) || 'sans-serif');
    names.forEach(n => { w = Math.max(w, ctx.measureText(String(n || '')).width); });
  } catch (_) { w = hi; }
  return Math.max(lo, Math.min(hi, Math.ceil(w) + 4));
}
function _vizRenderDesirability(items, params, cellGrid, wrap) {
  const scored = params.map((p, pi) => ({ p, pi, spec: _vizParamSpec(items, p) }))
    .filter(x => x.spec && (Number.isFinite(Number(x.spec.min)) && x.spec.min != null && x.spec.min !== '' || Number.isFinite(Number(x.spec.max)) && x.spec.max != null && x.spec.max !== ''));
  if (!scored.length) {
    wrap.innerHTML = `<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center;max-width:300px;line-height:1.5">${flMsg('ui.viz.nothing_to_score', null, "No parameter of the items picked has a numeric spec, so there is nothing to score.<br>Add a spec (e.g. <code>1400..1600</code>) on the test method or panel.")}</div>`;
    return;
  }
  const rows = items.map((it, ii) => {
    const vals = scored.map(s => _vizCellNumeric(cellGrid[ii][s.pi]));
    const ds = scored.map((s, k) => _vizDesirabilityOf(vals[k], s.spec, items.map((_, jj) => _vizCellNumeric(cellGrid[jj][s.pi]))));
    return { it, ii, vals, ds, D: _vizOverallDesirability(ds) };
  });
  const ranked = rows.filter(r => r.D != null).sort((a, b) => b.D - a.D);
  const unscored = rows.filter(r => r.D == null);
  const specTxt = s => [s.min != null && s.min !== '' ? `≥${_vizFmt(Number(s.min))}` : '', s.max != null && s.max !== '' ? `≤${_vizFmt(Number(s.max))}` : ''].filter(Boolean).join(' ');
  const nOf = r => r.ds.filter(d => d != null).length;
  const showV = !!_vizState.showValues;
  const quarter = _vizGridOn() ? [25, 75].map(q => `<div style="position:absolute;left:${q}%;top:-2px;bottom:-2px;border-left:1px solid var(--dk-line, #cbd5e1);opacity:.6"></div>`).join('') : '';
  // The name column fits the longest name (24 Oct: a name a few characters past 240px was cut); clipped only past 40% of the plot.
  const nameW = _vizNamesWidth(rows.map(r => r.it.label), '600 11.5px', wrap, 120, Math.max(240, Math.floor((wrap.clientWidth || 900) * 0.4)));
  const line = (r, rank) => {
    const pct = Math.round(r.D * 100);
    const cells = scored.map((s, k) => {
      const d = r.ds[k];
      const tip = `${s.p}: ${r.vals[k] == null ? flMsg('ui.viz.no_value', null, "no value") : _vizFmt(r.vals[k])} (spec ${specTxt(s.spec)})${d == null ? '' : ' → ' + d.toFixed(2)}`;
      const mk = r.vals[k] == null ? '' : _vizMark(r.it, s.p);
      if (showV) return `<span data-tip="${esc(tip)}"${mk} class="fl-val" translate="no" style="display:inline-block;min-width:26px;padding:1px 3px;border-radius:3px;font-size:9.5px;font-weight:700;text-align:center;color:${d == null ? 'var(--dk-faint, #94a3b8)' : _vizDesirabilityColor(d)};border:1px solid ${d == null ? 'var(--dk-line, #cbd5e1)' : _vizDesirabilityColor(d)}">${d == null ? '—' : d.toFixed(2)}</span>`;
      return `<span data-tip="${esc(tip)}"${mk} style="display:inline-block;width:12px;height:12px;border-radius:2px;background:${d == null ? 'var(--dk-raised, #f1f5f9)' : _vizDesirabilityColor(d)};opacity:${d == null ? 1 : 0.35 + 0.65 * d}"></span>`;
    }).join('');
    return `<div class="viz-des-row" style="display:grid;grid-template-columns:22px ${nameW}px 1fr 44px auto;gap:10px;align-items:center;padding:7px 0;border-bottom:1px solid var(--dk-line-soft, #f1f5f9)">
      <div style="font-size:11px;color:var(--dk-muted, #64748b);text-align:right">${rank}</div>
      <div style="font-size:11.5px;font-weight:600;color:var(--dk-text, #0f172a);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(r.it.label)}">${esc(r.it.label)}</div>
      <div style="position:relative;height:14px;background:var(--dk-raised, #f1f5f9);border-radius:3px"><div style="height:100%;width:${pct}%;background:${_vizDesirabilityColor(r.D)};border-radius:3px"></div>${quarter}<div style="position:absolute;left:50%;top:-2px;bottom:-2px;border-left:1px dashed var(--dk-text-3, #475569);opacity:.7" title="${flMsg('ui.viz.half_on_limit', null, "0.5 = on a spec limit")}"></div></div>
      <div style="font-size:12px;font-weight:700;color:var(--dk-text, #0f172a);text-align:right" class="fl-val" translate="no"${nOf(r) < scored.length ? ` title="${flMsg('ui.viz.scored_note', { p0: nOf(r), p1: scored.length }, "Scored on {{p0}} of {{p1}} parameters: the others have no value")}"` : ''}>${r.D.toFixed(2)}${nOf(r) < scored.length ? `<div style="font-size:9.5px;font-weight:500;color:var(--dk-muted, #64748b)">${nOf(r)} of ${scored.length}</div>` : ''}</div>
      <div style="display:inline-flex;gap:3px;flex-wrap:wrap" aria-label="${flMsg('ui.viz.per_param_scores', null, "Per-parameter scores")}">${cells}</div>
    </div>`;
  };
  const left = params.length - scored.length;
  wrap.innerHTML = `
    <div style="width:100%;overflow:auto">
      <div style="font-size:11px;color:var(--dk-text-3, #475569);padding:0 0 8px">${flMsg('ui.viz.scored_header_pre', { p0: scored.length }, "Scored on <strong>{{p0}}</strong> parameters with a spec")}${left ? ` ${flMsg('ui.viz.without_left_out', { p0: left }, "({{p0}} without one left out)")}` : ''}${flMsg('ui.viz.scored_legend', null, "1 = centre of every spec, 0.5 = on a limit, 0 = well outside one. Hover a square for its parameter.")}</div>
      ${ranked.map((r, k) => line(r, k + 1)).join('')}
      ${unscored.length ? `<div style="font-size:11px;color:var(--dk-muted, #64748b);padding:8px 0 0">${flMsg('ui.viz.not_scored', { p0: unscored.map(r => esc(r.it.label)).join(', ') }, "Not scored (no value for a parameter with a spec): {{p0}}")}</div>` : ''}
    </div>`;
}

// ====================================================================
// Δ vs control (Pro, compare.proPlots)
// ====================================================================
// The reference: the one chosen (if still picked), else the first item holding a control sample, else the first.
function _vizDeltaRefIndex(items) {
  const chosen = _vizState && _vizState.deltaRef;
  let i = chosen ? items.findIndex(it => it && it.id === chosen) : -1;
  if (i < 0) i = items.findIndex(it => (it.tests || []).some(t => t && t.controlSample));
  return i < 0 ? 0 : i;
}
function _vizSetDeltaRef(id) {
  _vizState.deltaRef = id || null;
  _vizPersist();
  _vizKeepSteady(() => _vizRender());
}
function _vizRenderDelta(items, params, cellGrid, wrap) {
  const ri = _vizDeltaRefIndex(items);
  const isCtl = it => (it.tests || []).some(t => t && t.controlSample);
  const picker = `<label style="display:inline-flex;align-items:center;gap:6px;font-size:11.5px;color:var(--dk-text-3, #475569)">Reference
    <select onchange="_vizSetDeltaRef(this.value)" style="font-size:11.5px;max-width:320px">${items.map((it, ii) => `<option value="${esc(it.id)}"${ii === ri ? ' selected' : ''}>${esc(it.label)}${isCtl(it) ? flMsg('ui.viz.control_suffix', null, " (control)") : ''}</option>`).join('')}</select></label>`;
  const others = items.map((it, ii) => ({ it, ii })).filter(x => x.ii !== ri);
  const unit = p => (_vizAdapter && typeof _vizAdapter.unitFor === 'function') ? (_vizAdapter.unitFor(p) || '') : '';
  const noRef = [];
  let rowsData = params.map((p, pi) => {
    const rv = _vizCellNumeric(cellGrid[ri][pi]);
    if (rv == null || rv === 0) { noRef.push(p + (rv === 0 ? flMsg('ui.viz.ref_zero', null, " (reference is 0)") : '')); return null; }
    const bars = others.map(o => {
      const v = _vizCellNumeric(cellGrid[o.ii][pi]);
      return v == null ? null : { o, v, pct: (v - rv) / Math.abs(rv) * 100 };
    });
    return { p, rv, bars };
  }).filter(Boolean);
  if (!rowsData.length) {
    wrap.innerHTML = `<div style="width:100%"><div style="padding:0 0 8px">${picker}</div><div style="color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center;padding:30px 0">${flMsg('ui.viz.no_ref_compare', null, "The reference has no numeric value to compare against. Pick another reference.")}</div></div>`;
    return;
  }
  // Sort: the table's order, A–Z, or the parameter with the biggest difference from the reference first.
  const key = _vizBarSortKey();
  const big = r => Math.max(0, ...r.bars.filter(Boolean).map(b => Math.abs(b.pct)));
  if (key === 'diff') rowsData = rowsData.slice().sort((a, b) => big(b) - big(a));
  else if (key === 'az') rowsData = _vizBarOrder(rowsData.map(r => r.p), () => []).map(i => rowsData[i]);
  const all = rowsData.flatMap(r => r.bars.filter(Boolean).map(b => b.pct));
  const auto = Math.max(12, ...all.map(Math.abs)) * 1.25;
  const rkey = _vizYKey('delta', '%');
  const rng = _vizYRange(rkey);
  const lo = rng && rng.min != null ? rng.min : -auto, hi = rng && rng.max != null ? rng.max : auto;
  const x = pct => Math.max(0, Math.min(100, (pct - lo) / (hi - lo) * 100));
  const ticks = _vizNiceTicks(lo, hi, false, 6).ticks.filter(t => t >= lo - 1e-9 && t <= hi + 1e-9);
  const grid = _vizGridOn(), showV = !!_vizState.showValues;
  const band = (a, bg) => (a > lo && -a < hi) ? `<div style="position:absolute;top:0;bottom:0;left:${x(-a)}%;width:${x(a) - x(-a)}%;background:${bg}"></div>` : '';
  const gridLines = grid ? ticks.map(t => `<div style="position:absolute;top:0;bottom:0;left:${x(t)}%;border-left:1px solid var(--dk-line-soft, #e2e8f0);opacity:.7"></div>`).join('') : '';
  const zero = (0 >= lo && 0 <= hi) ? `<div style="position:absolute;top:0;bottom:0;left:${x(0)}%;border-left:1px solid var(--dk-text-3, #475569)"></div>` : '';
  const pW = _vizNamesWidth(rowsData.map(r => r.p), '600 11.5px', wrap, 110, Math.max(200, Math.floor((wrap.clientWidth || 900) * 0.4)));   // as Desirability's names
  const rows = rowsData.map(r => {
    const u = unit(r.p);
    const bars = r.bars.map(b => {
      if (!b) return `<div style="height:9px"></div>`;
      const z = x(0 >= lo && 0 <= hi ? 0 : (0 < lo ? lo : hi)), e = x(b.pct);
      const l = Math.min(z, e), w = Math.abs(e - z);
      const cut = b.pct < lo || b.pct > hi;
      const tip = `${b.o.it.label} · ${r.p}: ${_vizFmt(b.v)}${u ? ' ' + u : ''} ${flMsg('ui.sv.vs', null, "vs")} ${_vizFmt(r.rv)}${u ? ' ' + u : ''} (${b.pct >= 0 ? '+' : ''}${b.pct.toFixed(1)}%)${cut ? flMsg('ui.viz.outside_range', null, ", outside the range set") : ''}`;
      const txt = `${b.pct >= 0 ? '+' : ''}${Math.abs(b.pct) >= 10 ? b.pct.toFixed(0) : b.pct.toFixed(1)}%${cut ? (b.pct > hi ? ' ›' : ' ‹') : ''}`;
      const lblPos = e >= z ? `left:calc(${l + w}% + 4px)` : `right:calc(${100 - l}% + 4px)`;
      return `<div style="position:relative;height:9px" data-tip="${esc(tip)}"${_vizMark(b.o.it, r.p)}><div data-viz-ring style="position:absolute;top:0;bottom:0;left:${l}%;width:${Math.max(w, 0.4)}%;background:${_vizColor(b.o.ii)};border-radius:2px"></div>${showV || cut ? `<span style="position:absolute;${lblPos};top:-2px;font-size:9.5px;line-height:13px;color:var(--dk-text-3, #475569);white-space:nowrap" class="fl-val" translate="no">${txt}</span>` : ''}</div>`;
    }).join('');
    return `<div style="display:grid;grid-template-columns:${pW}px 1fr;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--dk-line-soft, #f1f5f9)">
      <div style="min-width:0"><div style="font-size:11.5px;font-weight:600;color:var(--dk-text, #0f172a);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(r.p)}">${esc(r.p)}</div><div style="font-size:10.5px;color:var(--dk-muted, #64748b)" class="fl-val" translate="no">ref ${_vizFmt(r.rv)}${u ? ' ' + esc(u) : ''}</div></div>
      <div style="position:relative;padding:4px 0;margin-right:36px">
        ${band(10, 'var(--dk-raised, #f1f5f9)')}${band(5, 'var(--dk-line-soft, #e2e8f0)')}${gridLines}${zero}
        <div style="position:relative;display:flex;flex-direction:column;gap:3px">${bars}</div>
      </div>
    </div>`;
  }).join('');
  const tickRow = ticks.map(t => `<span style="position:absolute;left:${x(t)}%;transform:translateX(-50%);white-space:nowrap" class="fl-val" translate="no">${t > 0 ? '+' : t < 0 ? '−' : ''}${_vizFmt(Math.abs(t))}%</span>`).join('');
  const legend = others.map(o => `<span style="display:inline-flex;align-items:center;gap:5px;font-size:11px;max-width:100%"><span style="width:10px;height:10px;border-radius:2px;background:${_vizColor(o.ii)};flex-shrink:0"></span>${_vizLegendName(o.it.label)}</span>`).join('');
  wrap.innerHTML = `
    <div style="width:100%;overflow:auto">
      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px 16px;padding:0 0 8px">${picker}<span style="display:flex;flex-wrap:wrap;justify-content:center;gap:6px 14px">${legend}</span></div>
      <div style="display:grid;grid-template-columns:${pW}px 1fr;gap:10px;font-size:10px;color:var(--dk-muted, #64748b);padding-bottom:4px;border-bottom:1px solid var(--border)"><div>PARAMETER</div><div style="position:relative;height:14px;margin-right:36px">${tickRow}</div></div>
      ${rows}
      ${noRef.length ? `<div style="font-size:11px;color:var(--dk-muted, #64748b);padding:8px 0 0">${flMsg('ui.viz.no_ref_value', { p0: noRef.map(esc).join(', ') }, "Left out, no reference value: {{p0}}")}</div>` : ''}
    </div>`;
  _vizYTargetSet({ key: rkey, unit: '%', axis: 'X', shown: { min: lo, max: hi }, outside: _vizYOutside(all, rng) });
}

// ====================================================================
// PCA map (Pro, compare.proPlots)
// ====================================================================
// Standardised PCA to two components (power iteration with deflation, as the DOE design space's): X is items ×
// parameters, null where an item has no value (filled with the parameter's mean, so it neither pulls nor pushes).
// Parameters that don't vary are dropped. null when there are fewer than 3 items or 2 varying parameters.
function _vizPca(X) {
  const m = X.length;
  if (m < 3) return null;
  const n0 = X[0].length;
  const cols = [];
  for (let j = 0; j < n0; j++) {
    const xs = X.map(r => r[j]).filter(Number.isFinite);
    if (xs.length < 2) continue;
    const mu = xs.reduce((s, v) => s + v, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((s, v) => s + (v - mu) ** 2, 0) / (xs.length - 1));
    if (sd > 0) cols.push({ j, mu, sd });
  }
  const n = cols.length;
  if (n < 2) return null;
  const Z = X.map(r => cols.map(c => (Number.isFinite(r[c.j]) ? (r[c.j] - c.mu) / c.sd : 0)));
  const C = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let a = 0; a < n; a++) for (let b = a; b < n; b++) {
    let s = 0; for (let i = 0; i < m; i++) s += Z[i][a] * Z[i][b];
    C[a][b] = C[b][a] = s / (m - 1);
  }
  const power = (M) => {
    let v = Array.from({ length: n }, (_, i) => Math.sin(i + 1.3)), lam = 0;
    for (let it = 0; it < 200; it++) {
      const w = M.map(row => row.reduce((s, e, k) => s + e * v[k], 0));
      const l = Math.sqrt(w.reduce((s, e) => s + e * e, 0)) || 1;
      const vn = w.map(e => e / l);
      const diff = vn.reduce((s, e, k) => s + Math.abs(e - v[k]), 0);
      v = vn; lam = l;
      if (diff < 1e-10) break;
    }
    // One sign per axis: its heaviest parameter points the positive way, so the map doesn't flip between renders.
    const big = v.reduce((bi, e, k) => (Math.abs(e) > Math.abs(v[bi]) ? k : bi), 0);
    if (v[big] < 0) v = v.map(e => -e);
    return { vec: v, val: lam };
  };
  const pc1 = power(C);
  const D = C.map((row, a) => row.map((e, b) => e - pc1.val * pc1.vec[a] * pc1.vec[b]));
  const pc2 = power(D);
  const trace = C.reduce((s, row, a) => s + row[a], 0) || 1;
  const scores = Z.map(z => [z.reduce((s, e, k) => s + e * pc1.vec[k], 0), z.reduce((s, e, k) => s + e * pc2.vec[k], 0)]);
  return { cols: cols.map(c => c.j), load1: pc1.vec, load2: pc2.vec, var1: Math.max(0, pc1.val) / trace, var2: Math.max(0, pc2.val) / trace, scores };
}
// Place one text label near (ax, ay): the first candidate offset [dx, dy, anchor] whose box stays inside `bounds`
// and clears every box in `placed`, else the one that overlaps least. The chosen box joins `placed` (not on a `dry`
// try, which only reports: `cost` 0 = clear, and `b` the box to add if it's kept).
function _vizPlaceLabel(ax, ay, text, fs, cands, placed, bounds, dry) {
  const w = String(text).length * fs * 0.56, h = fs + 2;
  const boxOf = ([dx, dy, anchor]) => {
    const x = ax + dx, y = ay + dy;
    const x0 = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2;
    return { x, y, anchor, b: { x0, x1: x0 + w, y0: y - fs, y1: y - fs + h } };
  };
  const over = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const outside = b => bounds ? Math.max(0, bounds.x0 - b.x0) + Math.max(0, b.x1 - bounds.x1) + Math.max(0, bounds.y0 - b.y0) + Math.max(0, b.y1 - bounds.y1) : 0;
  let best = null, bestCost = Infinity;
  for (const c of cands) {
    const o = boxOf(c);
    const cost = placed.reduce((s, p) => s + over(o.b, p), 0) + outside(o.b) * 50;
    if (cost < bestCost) { best = o; bestCost = cost; }
    if (cost === 0) break;
  }
  if (!dry) placed.push(best.b);
  return { x: Math.round(best.x * 10) / 10, y: Math.round(best.y * 10) / 10, anchor: best.anchor, cost: bestCost, b: best.b };
}
let _vizPcaItems = [], _vizPcaParams = [], _vizPcaDots = [];
// An arrow ranks the items by its parameter (Test Analytics → Rankings, scoped to these items' formulas); Back returns
// here and blinks it (Jun, 23 Oct).
function _vizPcaParam(q) {
  const p = _vizPcaParams[q];
  if (p == null || !_vizAdapter || typeof _vizAdapter.openParam !== 'function') return;
  try { _pendingReturnHint = { viz: { host: _vizAdapter.stateKey || '', type: 'pca', param: p, arrow: true } }; } catch (_) {}
  if (_vizAdapter.openParam(p, _vizPcaItems) === false) { try { _pendingReturnHint = null; } catch (_) {} }
}
// Drag a box around some dots: the chart's scope narrows to them (Reset scope puts it back), and the map is worked
// out again on just those, so a cluster's own differences spread out (Jun, 23 Oct). A drag starting on a dot is that
// dot's click instead; a short drag is no box.
let _vizPcaBox = null;
function _vizPcaBoxStart(ev) {
  if (!ev || ev.button !== 0 || (ev.target && ev.target.closest && ev.target.closest('.viz-pca-pt, .viz-pca-arrow'))) return;
  const svg = ev.currentTarget, ctm = svg && svg.getScreenCTM && svg.getScreenCTM();
  if (!ctm) return;
  const inv = ctm.inverse();
  const at = (e) => { const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY; const q = pt.matrixTransform(inv); return { x: q.x, y: q.y }; };
  const a = at(ev);
  const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  rect.setAttribute('class', 'viz-pca-box');
  svg.appendChild(rect);
  _vizPcaBox = { svg, a, b: a, rect, at, sx: ev.clientX, sy: ev.clientY };
  const move = (e) => {
    if (!_vizPcaBox) return;
    _vizPcaBox.b = at(e);
    const x0 = Math.min(a.x, _vizPcaBox.b.x), y0 = Math.min(a.y, _vizPcaBox.b.y);
    rect.setAttribute('x', x0); rect.setAttribute('y', y0);
    rect.setAttribute('width', Math.abs(_vizPcaBox.b.x - a.x)); rect.setAttribute('height', Math.abs(_vizPcaBox.b.y - a.y));
  };
  const up = (e) => {
    window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
    const bx = _vizPcaBox; _vizPcaBox = null;
    if (rect.parentNode) rect.parentNode.removeChild(rect);
    if (!bx || Math.hypot(e.clientX - bx.sx, e.clientY - bx.sy) < 6) return;
    _vizPcaZoom(bx.a, bx.b);
  };
  window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  ev.preventDefault();
}
function _vizPcaZoom(a, b) {
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
  const ids = _vizPcaDots.filter(d => d.x >= x0 && d.x <= x1 && d.y >= y0 && d.y <= y1).map(d => d.id);
  if (ids.length < 3) {
    if (typeof toast === 'function') toast(ids.length ? flMsg('ui.viz.pca_box_few', { p0: ids.length }, "Box 3 or more dots to zoom in (this one holds {{p0}}).") : flMsg('ui.viz.pca_no_dots', null, "No dots in that box."));
    return;
  }
  _vizState.itemFilter = ids;
  _vizPersist();
  _vizHostRefresh();
  if (typeof toast === 'function') toast(flMsg('ui.viz.pca_zoomed', { p0: ids.length }, "Zoomed in on {{p0}} items. Reset scope (under the chart) shows them all again."));
}
function _vizPcaOpen(ii) {
  const it = _vizPcaItems[ii];
  if (!it || !_vizAdapter || typeof _vizAdapter.openItem !== 'function') return;
  try { _pendingReturnHint = { viz: { host: _vizAdapter.stateKey || '', type: 'pca', itemId: it.id } }; } catch (_) {}
  if (_vizAdapter.openItem(it) === false) { try { _pendingReturnHint = null; } catch (_) {} }
}
function _vizPcaHover(ii) {
  if (typeof document === 'undefined') return;
  const it = ii >= 0 ? _vizPcaItems[ii] : null, id = it ? String(it.id) : '';
  const wrap = document.getElementById('tc-viz-canvas-wrap');
  if (wrap) wrap.classList.toggle('viz-pca-hovering', !!id);
  document.querySelectorAll('.viz-pca-pt, .viz-pca-key').forEach(el => el.classList.toggle('is-hl', !!id && el.getAttribute('data-item-id') === id));
  // Its column (or row) in the comparison table, found by the colour dot there.
  document.querySelectorAll('.viz-item-hl').forEach(el => el.classList.remove('viz-item-hl'));
  if (id) document.querySelectorAll('.viz-item-dot[data-item-id]').forEach(d => { if (d.getAttribute('data-item-id') === id) { const c = d.closest('th, td'); if (c) c.classList.add('viz-item-hl'); } });
}
function _vizRenderPca(items, params, cellGrid, wrap) {
  const X = items.map((_, ii) => params.map((_, pi) => { const v = _vizCellNumeric(cellGrid[ii][pi]); return v == null ? null : v; }));
  const pca = _vizPca(X);
  if (!pca) {
    wrap.innerHTML = `<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center;max-width:300px;line-height:1.5">${flMsg('ui.viz.pca_needs', null, "A PCA map needs 3 or more items and at least 2 parameters whose values differ between them.")}</div>`;
    return;
  }
  const W = 800, H = 450, P = 46;
  const R = Math.max(1e-9, ...pca.scores.flatMap(s => [Math.abs(s[0]), Math.abs(s[1])])) * 1.2;
  const sx = v => P + (v + R) / (2 * R) * (W - 2 * P), sy = v => H - P - (v + R) / (2 * R) * (H - 2 * P);
  const c = _vizAxisColors();
  const tk = _vizNiceTicks(-R, R, false, 6).ticks.filter(t => t > -R && t < R);
  const gridSvg = tk.map(t => `${_vizGridOn() ? `<line x1="${sx(t)}" y1="${P}" x2="${sx(t)}" y2="${H - P}" stroke="${c.grid}"/><line x1="${P}" y1="${sy(t)}" x2="${W - P}" y2="${sy(t)}" stroke="${c.grid}"/>` : ''}
      <text x="${sx(t)}" y="${H - P + 14}" font-size="9" fill="${c.tick}" text-anchor="middle">${_vizFmt(t)}</text><text x="${P - 6}" y="${sy(t) + 3}" font-size="9" fill="${c.tick}" text-anchor="end">${_vizFmt(t)}</text>`).join('');
  // Labels: the dots' first, then the arrows', each at the first of a few spots around its anchor that clears the
  // dots and the labels already placed (else the spot that overlaps least). Text width estimated per character.
  const dots = pca.scores.map(s => ({ x: sx(s[0]), y: sy(s[1]) }));
  const placed = dots.map(d => ({ x0: d.x - 7, x1: d.x + 7, y0: d.y - 7, y1: d.y + 7 }));
  // Labels may run into the right margin (nothing is drawn there), not over the tick labels left and below.
  const box = { x0: P + 2, x1: W - 4, y0: P + 2, y1: H - P - 2 };
  const labelsOn = _vizLabelsOn();   // Data labels off: no names beside the dots, so the arrows' names get the room
  // The full name wherever it fits clear of the other labels and the dots; shortened only where it would overlap
  // (Jun, 23 Oct: a name was cut though there was room). The dot's hover tip always has the whole name.
  const PT_SPOTS = [[9, 4, 'start'], [-9, 4, 'end'], [0, -10, 'middle'], [0, 18, 'middle'], [8, -8, 'start'], [8, 15, 'start'], [-8, -8, 'end'], [-8, 15, 'end']];
  const ptHead = _vizSharedHead(items.map(it => it.label));
  const ptLabels = !labelsOn ? [] : pca.scores.map((_, ii) => {
    const full = String(items[ii].label || ''), short = _vizShortName(full, 30, ptHead), d = dots[ii];
    if (full !== short) {
      const tryFull = _vizPlaceLabel(d.x, d.y, full, 10.5, PT_SPOTS, placed, box, true);
      if (tryFull.cost === 0) { placed.push(tryFull.b); return { t: full, at: tryFull }; }
    }
    return { t: short, at: _vizPlaceLabel(d.x, d.y, short, 10.5, PT_SPOTS, placed, box) };
  });
  const maxLoad = Math.max(...pca.cols.map((_, q) => Math.hypot(pca.load1[q], pca.load2[q]))) || 1;
  const k = 0.85 * R / maxLoad;
  const arrowsOn = !(_vizState && _vizState.hideArrows);
  const arrows = !arrowsOn ? '' : pca.cols.map((j, q) => {
    const x2 = sx(pca.load1[q] * k), y2 = sy(pca.load2[q] * k), name = params[j];
    const len = Math.hypot(x2 - sx(0), y2 - sy(0)) || 1, ux = (x2 - sx(0)) / len, uy = (y2 - sy(0)) / len;
    const side = ux >= 0 ? 'start' : 'end';
    // A real arrowhead (Jun, 23 Oct): a sharp tip with swept-back barbs and a notch, drawn per arrow so it takes the
    // shaft's colour on hover; the shaft stops at the notch. A short arrow gets a smaller head.
    const HL = Math.min(13, len * 0.45), HW = HL * 0.42, NOTCH = HL * 0.3, px = -uy, py = ux;
    const pt = (a, b) => `${Math.round(a * 10) / 10},${Math.round(b * 10) / 10}`;
    const bx = x2 - ux * HL, by = y2 - uy * HL;
    const head = [pt(x2, y2), pt(bx + px * HW, by + py * HW), pt(x2 - ux * (HL - NOTCH), y2 - uy * (HL - NOTCH)), pt(bx - px * HW, by - py * HW)].join(' ');
    const nx = x2 - ux * (HL - NOTCH), ny = y2 - uy * (HL - NOTCH);
    const t = _truncLabel(name, 26);
    const at = _vizPlaceLabel(x2, y2, t, 10, [[ux * 7, uy * 7 + 4, side], [ux * 7, uy * 7 - 8, side], [ux * 7, uy * 7 + 15, side], [0, -9, 'middle'], [0, 16, 'middle'], [ux >= 0 ? -6 : 6, -9, ux >= 0 ? 'end' : 'start']], placed, box);
    const canRank = !!(_vizAdapter && typeof _vizAdapter.openParam === 'function');
    return `<g class="viz-pca-arrow" data-param="${esc(name)}"${canRank ? ` onclick="_vizPcaParam(${q})" style="cursor:pointer"` : ''}><title>${esc(name)}: PC1 ${pca.load1[q].toFixed(2)}, PC2 ${pca.load2[q].toFixed(2)}${canRank ? flMsg('ui.viz.pca_rank_tip', null, " · click to rank the items by it") : ''}</title>
      <line class="viz-pca-hit" x1="${sx(0)}" y1="${sy(0)}" x2="${x2}" y2="${y2}"/>
      <line class="viz-pca-shaft" x1="${sx(0)}" y1="${sy(0)}" x2="${nx}" y2="${ny}" stroke="${c.tick}"/>
      <polygon class="viz-pca-head" points="${head}" fill="${c.tick}"/>
      <text x="${at.x}" y="${at.y}" font-size="10" fill="${c.tick}" text-anchor="${at.anchor}" font-style="italic">${esc(t)}</text></g>`;
  }).join('');
  // A dot opens its item; Back returns here and blinks it (flVizBlinkReturn). Pointing at one lights it, its key
  // and its table column, and fades the rest (Jun, 23 Oct).
  const canOpen = !!(_vizAdapter && typeof _vizAdapter.openItem === 'function');
  _vizPcaItems = items;
  _vizPcaParams = pca.cols.map(j => params[j]);
  _vizPcaDots = dots.map((d, ii) => ({ ...d, id: items[ii].id }));
  const pts = pca.scores.map((s, ii) => `<g class="viz-pca-pt" data-item-id="${esc(items[ii].id)}" data-tip="${esc(items[ii].label)} · PC1 ${s[0].toFixed(2)}, PC2 ${s[1].toFixed(2)}${canOpen ? flMsg('ui.viz.pca_open_tip', null, " · click to open") : ''}"
      onmouseenter="_vizPcaHover(${ii})" onmouseleave="_vizPcaHover(-1)"${canOpen ? ` onclick="_vizPcaOpen(${ii})" style="cursor:pointer"` : ''}>
      <circle cx="${dots[ii].x}" cy="${dots[ii].y}" r="6.5" fill="${_vizColor(ii)}" stroke="#fff" stroke-width="1.5"/>
      ${labelsOn ? `<text x="${ptLabels[ii].at.x}" y="${ptLabels[ii].at.y}" font-size="10.5" fill="${c.text}" text-anchor="${ptLabels[ii].at.anchor}">${esc(ptLabels[ii].t)}</text>` : ''}</g>`).join('');
  const p1 = Math.round(pca.var1 * 100), p2 = Math.round(pca.var2 * 100);
  const dropped = params.length - pca.cols.length;
  const legend = items.map((it, ii) => `<span class="viz-pca-key" data-item-id="${esc(it.id)}" onmouseenter="_vizPcaHover(${ii})" onmouseleave="_vizPcaHover(-1)" style="display:inline-flex;align-items:center;gap:5px;font-size:11px;max-width:100%"><span style="width:10px;height:10px;border-radius:50%;background:${_vizColor(ii)};flex-shrink:0"></span>${_vizLegendName(it.label)}</span>`).join('');
  wrap.innerHTML = `
    <div style="width:100%;overflow:auto;display:flex;flex-direction:column;gap:6px">
      <svg class="viz-pca-svg" viewBox="0 0 ${W} ${H}" onmousedown="_vizPcaBoxStart(event)" style="width:100%;min-width:560px;height:auto;max-height:${H}px">
        ${gridSvg}
        <rect x="${P}" y="${P}" width="${W - 2 * P}" height="${H - 2 * P}" fill="none" stroke="${c.grid}"/>
        <line x1="${P}" y1="${sy(0)}" x2="${W - P}" y2="${sy(0)}" stroke="${c.tick}" stroke-opacity=".5" stroke-dasharray="4 4"/>
        <line x1="${sx(0)}" y1="${P}" x2="${sx(0)}" y2="${H - P}" stroke="${c.tick}" stroke-opacity=".5" stroke-dasharray="4 4"/>
        <text x="${W - P}" y="${H - P + 30}" font-size="10.5" fill="${c.tick}" text-anchor="end" font-weight="600">PC1 (${p1}%) →</text>
        <text x="${P}" y="${P - 12}" font-size="10.5" fill="${c.tick}" text-anchor="start" font-weight="600">↑ PC2 (${p2}%)</text>
        ${arrows}${pts}
      </svg>
      <div style="display:flex;flex-wrap:wrap;justify-content:center;gap:6px 14px;padding:0 8px">${legend}</div>
      <div style="font-size:11px;color:var(--dk-text-3, #475569);padding:0 8px;text-align:center">${flMsg('ui.viz.pca_axes_pre', { p0: p1 + p2, p1: pca.cols.length }, "The two axes hold <strong>{{p0}}%</strong> of the differences between the items, across {{p1}} parameters")}${dropped ? ` ${flMsg('ui.viz.pca_dropped', { p0: dropped }, "({{p0}} that don't vary or have too few values left out)")}` : ''}${flMsg('ui.viz.pca_hint', null, "Items close together have similar results; an arrow points to where that parameter is high.")}${items.length > 3 ? flMsg('ui.viz.pca_drag_hint', null, " Drag a box round some dots to zoom in on them.") : ''}</div>
    </div>`;
}

// ====================================================================
// Capability, Cpk (Pro, compare.proPlots)
// ====================================================================
// Cpk from an item's readings against a spec: the distance from the mean to the nearer limit in units of 3 sample
// SDs (one-sided: that limit only). null below 2 readings or without a numeric limit; Infinity when the readings
// don't vary.
function _vizCpk(readings, spec) {
  const xs = (readings || []).filter(Number.isFinite);
  if (xs.length < 2 || !spec) return null;
  const num = v => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
  const lo = num(spec.min), hi = num(spec.max);
  if (lo == null && hi == null) return null;
  const mean = xs.reduce((s, v) => s + v, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((s, v) => s + (v - mean) ** 2, 0) / (xs.length - 1));
  const cpu = hi != null ? (sd > 0 ? (hi - mean) / (3 * sd) : (mean <= hi ? Infinity : -Infinity)) : null;
  const cpl = lo != null ? (sd > 0 ? (mean - lo) / (3 * sd) : (mean >= lo ? Infinity : -Infinity)) : null;
  const cpk = Math.min(cpu == null ? Infinity : cpu, cpl == null ? Infinity : cpl);
  return { cpk, cpu, cpl, mean, sd, n: xs.length };
}
function _vizRenderCpk(items, params, cellGrid, wrap) {
  const num = v => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
  const cols = params.map(p => ({ p, spec: _vizParamSpec(items, p) })).filter(x => x.spec && (num(x.spec.min) != null || num(x.spec.max) != null));
  if (!cols.length) {
    wrap.innerHTML = `<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center;max-width:300px;line-height:1.5">${flMsg('ui.viz.cap_needs_spec', null, "Capability needs a numeric spec. None of the parameters picked has one.")}</div>`;
    return;
  }
  const tile = r => {
    if (!r) return { bg: 'var(--dk-raised, #f1f5f9)', fg: 'var(--dk-faint, #94a3b8)', t: '—' };
    const v = r.cpk;
    const t = !Number.isFinite(v) ? (v > 0 ? flMsg('ui.viz.no_spread', null, "no spread") : 'out') : v.toFixed(2);
    if (v >= 1.33) return { bg: 'var(--dk-green-bg2, #dcfce7)', fg: 'var(--dk-green-fg, #15803d)', t };
    if (v >= 1) return { bg: 'var(--dk-amber-bg2, #fef3c7)', fg: 'var(--dk-amber-fg, #92400e)', t };
    return { bg: 'var(--dk-red-bg2, #fee2e2)', fg: 'var(--dk-red-fg, #b91c1c)', t };
  };
  const specTxt = s => [num(s.min) != null ? `≥${_vizFmt(num(s.min))}` : '', num(s.max) != null ? `≤${_vizFmt(num(s.max))}` : ''].filter(Boolean).join(' ');
  let few = 0;
  const cell = (it, col) => {
    const r = _vizCpk(_vizReplicateValues(it, col.p), col.spec);
    if (r && r.n < 10) few++;
    const tl = tile(r);
    const tip = r ? flMsg('ui.viz.cpk_tip', { p0: it.label + ' · ' + col.p, p1: tl.t, p2: r.n, p3: _vizFmt(r.mean), p4: _vizFmt(r.sd), p5: specTxt(col.spec) }, "{{p0}}: Cpk {{p1}} from {{p2}} readings, mean {{p3}}, SD {{p4}} (spec {{p5}})") : flMsg('ui.viz.cpk_need_readings', { p0: it.label + ' · ' + col.p }, "{{p0}}: needs 2+ readings");
    return `<td style="padding:6px 8px;background:${tl.bg};color:${tl.fg} !important;border:1px solid var(--border);text-align:center;font-weight:700;font-size:12px;min-width:58px" title="${esc(tip)}"${r ? _vizMark(it, col.p) : ''}><span class="fl-val" translate="no">${tl.t}</span>${r ? `<div style="font-size:9.5px;font-weight:500;opacity:.8">n ${r.n}</div>` : ''}</td>`;
  };
  const rowHead = (label, sub) => _vizNameCell(label, sub, 'border:1px solid var(--border)');
  const colHead = (label, sub) => `<th style="padding:5px 6px;font-size:10px;color:var(--dk-text-3, #475569);font-weight:600;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);text-align:center;vertical-align:bottom;line-height:1.25" title="${esc(label)}"><div style="max-width:110px;margin:0 auto;white-space:normal;overflow-wrap:break-word">${esc(label)}</div>${sub ? `<div style="font-weight:500;color:var(--dk-muted, #64748b)" class="fl-val" translate="no">${esc(sub)}</div>` : ''}</th>`;
  const transpose = !!_vizState.transpose;
  const corner = transpose ? 'Parameter' : 'Item';
  const head = transpose ? items.map(it => colHead(it.label)).join('') : cols.map(col => colHead(col.p, specTxt(col.spec))).join('');
  const rows = transpose
    ? cols.map(col => `<tr>${rowHead(col.p, specTxt(col.spec))}${items.map(it => cell(it, col)).join('')}</tr>`).join('')
    : items.map(it => `<tr>${rowHead(it.label, it.vizSub)}${cols.map(col => cell(it, col)).join('')}</tr>`).join('');
  wrap.innerHTML = `
    <div style="width:100%">
      <div class="fl-freeze fl-freeze-col">
      <table style="border-collapse:collapse;width:auto;${_vizNameTableStyle()}">
        <thead><tr>
          ${_vizNameHead(corner, 'border:1px solid var(--border);position:sticky;left:0;z-index:3')}
          ${head}
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      </div>
      <div style="margin-top:10px;font-size:11px;color:var(--dk-text-3, #475569);line-height:1.5">${flMsg('ui.viz.cpk_explain', null, "Cpk: distance from the mean to the nearer spec limit, in units of 3 SDs of the item's readings. <strong>≥ 1.33</strong> capable, <strong>1.0 to 1.33</strong> marginal, <strong>&lt; 1</strong> not capable.")}${few ? flMsg('ui.viz.cpk_few', null, " Cells from fewer than 10 readings are a rough guide.") : ''}</div>
    </div>`;
}

// ====================================================================
// PLOT 12 — Pareto chart of failures
// ====================================================================
function _vizRenderPareto(items, params, cellGrid, wrap) {
  // Count failing items per parameter — via adapter's getPassFail so
  // the engine doesn't reach into host-specific test/measurement
  // structures. Hosts without grading return no failures here.
  const getPF = (_vizAdapter && typeof _vizAdapter.getPassFail === 'function')
    ? (it, p) => (_vizAdapter.getPassFail(it, p) || {}).status
    : () => 'no-criteria';
  const failCounts = params.map(p => {
    let count = 0;
    items.forEach(it => {
      if (getPF(it, p) === 'fail') count++;
    });
    return { param: p, count };
  }).filter(x => x.count > 0).sort((a, b) => b.count - a.count);
  if (!failCounts.length) {
    wrap.innerHTML = `<div style="margin:auto;color:var(--dk-green-fg, #16a34a);font-size:13px;text-align:center"><div style="font-size:36px;margin-bottom:6px">✦</div>${flMsg('ui.viz.no_failures', null, "No failures in the selected items.")}</div>`;
    return;
  }
  // Horizontal (build 29t): a ranked list of parameter names reads best
  // top-down, worst first, with the names in full. Counts run along the bottom,
  // the cumulative % along the top; the chart grows with the parameters.
  const ctx = _vizMountCanvas(wrap, { minHeight: Math.max(300, 90 + failCounts.length * 30) + 'px' });
  const total = failCounts.reduce((a, x) => a + x.count, 0);
  let cum = 0;
  const cumPct = failCounts.map(x => { cum += x.count; return (cum / total) * 100; });
  const c = _vizAxisColors();
  _vizChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: failCounts.map(x => x.param),
      datasets: [
        {
          type: 'bar',
          label: flMsg('ui.viz.items_failing', null, "Items failing"),
          data: failCounts.map(x => x.count),
          backgroundColor: '#dc2626',
          borderColor: '#b91c1c',
          borderWidth: 1,
          maxBarThickness: 26,
          xAxisID: 'x',
          order: 2,
        },
        {
          // order 1 draws the line OVER the bars (Chart.js paints higher order first).
          type: 'line',
          label: flMsg('ui.viz.cumulative_pct', null, "Cumulative %"),
          data: cumPct,
          borderColor: flInk('#0f172a'),
          backgroundColor: flInk('#fff'),
          borderWidth: 2,
          pointRadius: 4,
          pointBorderWidth: 2,
          tension: 0.0,
          xAxisID: 'x2',
          order: 1,
          clip: false,  // keep the 100% end point whole at the chart's edge
        },
      ],
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { labels: { color: c.text, sort: (a, b) => a.datasetIndex - b.datasetIndex } },
        tooltip: { callbacks: { label: t => t.dataset.xAxisID === 'x2'
          ? flMsg('ui.viz.pareto_cum_tip', { p0: Math.round(t.parsed.x), p1: total }, "Cumulative: {{p0}}% of {{p1}} failures")
          : flMsg('ui.viz.pareto_fail_tip', { p0: t.parsed.x, p1: items.length }, "Failing: {{p0}} of {{p1}} items") } },
      },
      scales: {
        y: { ticks: { color: c.tick }, grid: { display: false } },
        // Classic Pareto: the count axis runs to the TOTAL failure count so a bar
        // and the cumulative line share one scale (a bar of half the failures = 50%).
        x:  { position: 'bottom', title: { display: true, text: flMsg('ui.viz.items_failing', null, "Items failing"), color: c.text },
              ticks: { color: c.tick, precision: 0, ...(total <= 20 ? { stepSize: 1 } : {}) }, grid: { color: c.grid, display: _vizGridOn() },
              min: 0, max: total },
        x2: { position: 'top', title: { display: true, text: flMsg('ui.viz.cumulative_pct', null, "Cumulative %"), color: c.text },
              ticks: { color: c.tick, callback: v => v + '%' }, grid: { drawOnChartArea: false },
              min: 0, max: 100 },
      },
    },
    plugins: _vizState.showValues ? [_vizValueLabelsPlugin(true, { only: ds => ds.type === 'bar', inside: true })] : [],
  });
  // A bar lists the readings of the items failing that parameter, by item.
  if (_vizAdapter && typeof _vizAdapter.readingsFor === 'function') {
    const failing = (p) => items.filter(it => getPF(it, p) === 'fail')
      .flatMap(it => _vizPrimaryReadings(_vizAdapter.readingsFor(it, p) || []).map(r => ({ ...r, group: it.label })));
    const o = _vizChart.options;
    o.onClick = (evt, els) => {
      const x = els && els.length ? failCounts[els[0].index] : null;
      const r = x && typeof flReadingsMenu === 'function' ? failing(x.param) : [];
      if (!r.length) return;
      _vizMarkReturn(null, x.param);
      flReadingsMenu(evt, r, { title: esc(`${flMsg('ui.viz.param_failing', { p0: x.param }, "{{p0}} · failing")}`) });
    };
    o.onHover = (evt, els) => { const cv = evt && evt.native && evt.native.target; if (cv) cv.style.cursor = els && els.length ? 'pointer' : 'default'; };
    _vizSetFind((v) => { const i = failCounts.findIndex(x => x.param === v.param); return i < 0 ? null : { ch: _vizChart, dsi: 0, idx: i }; });
  }
}

// ====================================================================
// PLOT 13 — Cumulative pass rate per item
// ====================================================================
function _vizRenderPassRate(items, params, cellGrid, wrap) {
  const ctx = _vizMountCanvas(wrap);
  // Pass rate per item — adapter-routed. Hosts without grading return
  // null (which renders as "—" / grey bar via the existing logic).
  const getPF = (_vizAdapter && typeof _vizAdapter.getPassFail === 'function')
    ? (it, p) => (_vizAdapter.getPassFail(it, p) || {}).status
    : () => 'no-criteria';
  const rates = items.map(it => {
    let pass = 0, total = 0;
    params.forEach(p => {
      const st = getPF(it, p);
      if (st === 'no-criteria') return;
      total++;
      if (st === 'pass') pass++;
    });
    return total ? (pass / total) * 100 : null;
  });
  const c = _vizAxisColors();
  const colors = rates.map(r => r == null ? '#cbd5e1' : r >= 95 ? '#16a34a' : r >= 80 ? '#d97706' : '#dc2626');
  _vizChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: items.map(it => it.label),
      datasets: [{
        label: flMsg('ui.viz.pass_rate_pct', null, "Pass rate %"),
        data: rates.map(r => r == null ? 0 : r),
        backgroundColor: colors,
        borderColor: colors,
        borderWidth: 1,
      }],
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (ctx) => rates[ctx.dataIndex] == null ? flMsg('ui.viz.no_graded', null, "no graded measurements") : flMsg('ui.viz.pct_pass', { p0: rates[ctx.dataIndex].toFixed(1) }, "{{p0}}% pass") } },
      },
      layout: { padding: { right: 34 } },   // % label room, kept with Values off so toggling moves no bar
      scales: {
        x: { min: 0, max: 100, ticks: { color: c.tick, callback: v => v + '%' }, grid: { color: c.grid, display: _vizGridOn() } },
        y: { ticks: { color: c.tick }, grid: { color: c.grid, display: _vizGridOn() } },
      },
    },
    plugins: _vizState.showValues ? [_vizValueLabelsPlugin(true, { fmt: (_, i) => rates[i] == null ? 'n/a' : `${+rates[i].toFixed(1)}%` })] : [],
  });
  // A bar lists the graded readings behind its rate, by parameter.
  if (_vizAdapter && typeof _vizAdapter.readingsFor === 'function') {
    const graded = (it) => params.filter(p => getPF(it, p) !== 'no-criteria')
      .flatMap(p => _vizPrimaryReadings(_vizAdapter.readingsFor(it, p) || []).map(r => ({ ...r, group: p })));
    const o = _vizChart.options;
    o.onClick = (evt, els) => {
      const it = els && els.length ? items[els[0].index] : null;
      const r = it && typeof flReadingsMenu === 'function' ? graded(it) : [];
      if (!r.length) return;
      _vizMarkReturn(it, null);
      flReadingsMenu(evt, r, { title: esc(flMsg('ui.viz.graded', { p0: it.label }, "{{p0}} · graded")) });
    };
    o.onHover = (evt, els) => { const cv = evt && evt.native && evt.native.target; if (cv) cv.style.cursor = els && els.length ? 'pointer' : 'default'; };
    _vizSetFind((v) => { const i = items.findIndex(x => x.id === v.itemId); return i < 0 ? null : { ch: _vizChart, dsi: 0, idx: i }; });
  }
}

// ====================================================================
// PLOT 14 — Histogram
// ====================================================================
// Small multiples: one histogram per parameter in scope (up to 8), each on
// its own axis with its unit. Since build 29x it bins every READING (the
// same replicates Box plot and Mean ± σ use; an item without replicates
// adds its one cell value), stacked by item in the item colours the other
// Spread plots use. It used to bin one averaged value per item, so three
// picked formulas made a "histogram" of three numbers, and its category
// ticks named lower bin edges that did not line up with the bars. Bins are
// round 1-2-5 widths on a real value axis, so ticks sit on bin edges.
// Values prints each bin's count; click a title to enlarge.
// Spec limits (build 29y): dashed red lines where the host grades the
// parameter (adapter.getSpec). A limit outside the readings' range is NOT
// pulled into view (that squashed the bars when Stability's spec band did it);
// it shows as an edge marker ("◂ min 5.5") instead, and the panel title counts
// the readings outside spec.
let _vizHistFocus = null;
function _vizHistSetFocus(param) { _vizHistFocus = param || null; _vizRender(); }
// Per item: its readings for p, else its cell value, else [].
function _vizHistValues(items, params, cellGrid, p) {
  const pi = params.indexOf(p);
  return items.map((it, ii) => {
    const reps = _vizReplicateValues(it, p).filter(Number.isFinite);
    if (reps.length) return reps;
    const v = _vizCellNumeric(cellGrid[ii][pi]);
    return v == null ? [] : [v];
  });
}
// Round-width bins covering [lo, hi]: ~√n bins (4–16) or the caller's target,
// width a 1-2-2.5-5 step. Also used by Stability's Histogram.
function _vizHistBins(all, target) {
  const lo = Math.min(...all), hi = Math.max(...all);
  target = target || Math.max(4, Math.min(16, Math.ceil(Math.sqrt(all.length))));
  let span = hi - lo;
  if (!(span > 0)) span = Math.abs(lo) * 0.1 || 1;
  const raw = span / target, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(st => st >= raw * 0.999) || 10 * mag;
  let start = Math.floor(lo / step + 1e-9) * step;
  if (hi === lo) start = lo - step / 2;
  const nb = Math.max(1, Math.floor((hi - start) / step + 1e-9) + 1);
  const edge = (i) => +(start + i * step).toPrecision(12);
  const binOf = (v) => Math.min(nb - 1, Math.max(0, Math.floor((v - start) / step + 1e-9)));
  return { nb, step, edge, binOf, lo: edge(0), hi: edge(nb) };
}
// Which bin edges get a tick label: those on a round multiple of the bin width
// (1-2-2.5-5), at most `lim` of them. Returns edge indices.
function _vizHistLabelEdges(b, lim) {
  const isNice = (v) => { const m = +(v / Math.pow(10, Math.floor(Math.log10(v)))).toPrecision(6); return [1, 2, 2.5, 5].includes(m); };
  const k = [1, 2, 4, 5, 10, 20, 40, 50, 100].find(kk => isNice(kk * b.step) && Math.ceil((b.nb + 1) / kk) <= lim) || Math.ceil((b.nb + 1) / lim);
  const onStep = (i) => { const r = b.edge(i) / (k * b.step); return Math.abs(r - Math.round(r)) < 1e-6; };
  const onIdx = new Array(b.nb + 1).fill(0).map((_, i) => i).filter(onStep);
  return onIdx.length >= 2 ? onIdx : [0, b.nb];
}
function _vizRenderHistogram(items, params, cellGrid, wrap) {
  if (!params.length) {
    wrap.innerHTML = `<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center">${flMsg('ui.viz.no_param_plot', null, "No parameter to plot.")}</div>`;
    return;
  }
  const c = _vizAxisColors();
  const unitOf = (p) => { try { return (_vizAdapter && typeof _vizAdapter.unitFor === 'function' && _vizAdapter.unitFor(p)) || ''; } catch (_) { return ''; } };
  const per = new Map(params.map(p => [p, _vizHistValues(items, params, cellGrid, p)]));
  const nOf = (p) => per.get(p).reduce((a, v) => a + v.length, 0);
  const num = (x) => (x == null || x === '' || !Number.isFinite(+x)) ? null : +x;
  const specOf = (p) => {
    const sp = _vizParamSpec(items, p);
    if (!sp) return null;
    const min = num(sp.min), max = num(sp.max);
    if (min == null && max == null) return null;
    const out = per.get(p).flat().filter(v => (min != null && v < min) || (max != null && v > max)).length;
    return { min, max, out };
  };
  const specs = new Map(params.map(p => [p, specOf(p)]));
  const outLbl = (p) => { const sp = specs.get(p); return sp && sp.out ? ` · <span style="color:var(--dk-red-fg, #dc2626);font-weight:600">${flMsg('ui.viz.out_of_spec_count', { p0: sp.out }, "{{p0}} out of spec")}</span>` : ''; };
  // Readings too far apart to bin (±1e308: the span overflows) are left out, not a failed draw.
  const spanOk = (p) => { const all = per.get(p).flat(); return Number.isFinite(Math.max(...all) - Math.min(...all)); };
  const ps = params.filter(p => nOf(p) >= 2 && spanOk(p)).slice(0, 8);
  if (!ps.length) {
    wrap.innerHTML = `<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center">${flMsg('ui.viz.hist_needs_2', null, "Need at least 2 numeric values in a parameter to make a histogram.")}</div>`;
    return;
  }
  if (_vizHistFocus && !ps.includes(_vizHistFocus)) _vizHistFocus = null;
  const legend = `<div style="display:flex;gap:10px 14px;flex-wrap:wrap;justify-content:center;margin-bottom:6px">${items.map((it, ii) =>
    `<span style="display:inline-flex;align-items:center;gap:5px;font-size:11px;color:${c.text};max-width:100%"><span style="width:10px;height:10px;border-radius:2px;background:${_vizColor(ii)};flex-shrink:0"></span>${_vizLegendName(it.label)}</span>`).join('')}</div>`;

  // One panel's SVG. W×H in px; `big` = the enlarged single chart.
  const svgFor = (p, W, H, big) => {
    const vals = per.get(p), all = vals.flat(), u = unitOf(p);
    const b = _vizHistBins(all);
    const counts = vals.map(vs => { const a = new Array(b.nb).fill(0); vs.forEach(v => a[b.binOf(v)]++); return a; });
    const tot = new Array(b.nb).fill(0).map((_, bi) => counts.reduce((a, cs) => a + cs[bi], 0));
    const maxC = Math.max(1, ...tot);
    const showV = !!_vizState.showValues;
    const sp = specs.get(p);
    const M = { top: 16 + (sp ? 13 : 0), right: 10, bottom: big ? 36 : 20, left: big ? 44 : 30 };   // label room kept with Values off: toggling moves no bar
    const iw = W - M.left - M.right, ih = H - M.top - M.bottom;
    const x = v => M.left + iw * (v - b.lo) / ((b.hi - b.lo) || 1);
    const yStep = Math.max(1, _vizNiceTicks(0, maxC, false, big ? 5 : 3).ticks[1] || 1);
    const yMax = Math.ceil(maxC / yStep) * yStep;
    const y = n => M.top + ih * (1 - n / yMax);
    const grid = _vizGridOn();
    const yTicks = [];
    for (let n = 0; n <= yMax + 1e-9; n += yStep) yTicks.push(Math.round(n));
    const yAxis = yTicks.map(n => `${grid && n > 0 ? `<line x1="${M.left}" y1="${y(n)}" x2="${W - M.right}" y2="${y(n)}" stroke="${c.grid}" stroke-width="0.6"/>` : ''}
      <text x="${M.left - 5}" y="${y(n) + 3}" font-size="${big ? 11 : 9}" fill="${c.tick}" text-anchor="end">${n}</text>`).join('');
    // Label the edges on a round multiple of the bin width (1-2-2.5-5), few
    // enough to fit: ~4 on a small panel, ~9 enlarged. 135 / 140 / 145, never
    // 135 / 142.5 / 150 from labelling every third 2.5-wide edge.
    const xAxis = _vizHistLabelEdges(b, big ? 9 : 4).map(i =>
      `<line x1="${x(b.edge(i))}" y1="${H - M.bottom}" x2="${x(b.edge(i))}" y2="${H - M.bottom + 3}" stroke="${c.tick}" stroke-width="1"/>
      <text x="${x(b.edge(i))}" y="${H - M.bottom + (big ? 14 : 12)}" font-size="${big ? 11 : 9}" fill="${c.tick}" text-anchor="middle">${_vizFmt(b.edge(i))}</text>`).join('');
    const bars = new Array(b.nb).fill(0).map((_, bi) => {
      if (!tot[bi]) return '';
      const x0 = x(b.edge(bi)) + 0.5, bw = Math.max(1, x(b.edge(bi + 1)) - x(b.edge(bi)) - 1);
      let acc = 0;
      const segs = counts.map((cs, ii) => {
        if (!cs[bi]) return '';
        const yTop = y(acc + cs[bi]), yBot = y(acc); acc += cs[bi];
        // A segment lists the item's readings in this bin (all of its readings if none can be matched).
        const mk = _vizMark(items[ii], p, { mk: 'bin' + bi, sub: `${_vizFmt(b.edge(bi))} – ${_vizFmt(b.edge(bi + 1))}`,
          pick: (rs) => { const pr = _vizPrimaryReadings(rs), inBin = pr.filter(x => Number.isFinite(+x.value) && b.binOf(+x.value) === bi); return inBin.length ? inBin : pr; } });
        return `<rect${mk} x="${x0}" y="${yTop}" width="${bw}" height="${Math.max(0.5, yBot - yTop)}" fill="${_vizTint(_vizColor(ii), 0.9)}" stroke="${_vizColor(ii)}" stroke-width="0.8"/>`;
      }).join('');
      const tip = `${p}: ${_vizFmt(b.edge(bi))} – ${_vizFmt(b.edge(bi + 1))}${u ? ' ' + u : ''}\n` +
        items.map((it, ii) => counts[ii][bi] ? `${_vizMidTrunc(it.label, 40)}: ${counts[ii][bi]}` : '').filter(Boolean).join('\n');
      return `<g data-tip="${esc(tip)}">
        <rect x="${x0}" y="${M.top}" width="${bw}" height="${ih}" fill="transparent"/>${segs}
        ${showV ? `<text x="${x0 + bw / 2}" y="${y(tot[bi]) - 4}" font-size="${big ? 10.5 : 9}" font-weight="600" fill="${c.text}" text-anchor="middle">${tot[bi]}</text>` : ''}
      </g>`;
    }).join('');
    const xTitle = big ? `<text x="${M.left + iw / 2}" y="${H - 4}" font-size="11" fill="${c.text}" text-anchor="middle">${esc(p)}${u ? ` (${esc(u)})` : ''}</text>` : '';
    // Spec limits: a line inside the range, an edge marker outside it.
    const fsS = big ? 10.5 : 9, ly = M.top - 16 + 1;
    const specSvg = !sp ? '' : [['min', sp.min], ['max', sp.max]].filter(e => e[1] != null).map(([k, v]) => {
      const tip = `${flMsg('ui.viz.spec_limit_tip', { p0: k, p1: _vizFmt(v) + (u ? ' ' + u : '') }, "Spec {{p0}} {{p1}}")}`;
      if (v >= b.lo && v <= b.hi) {
        const xv = x(v), anchor = xv < M.left + 30 ? 'start' : xv > W - M.right - 30 ? 'end' : 'middle';
        return `<g data-tip="${esc(tip)}"><line x1="${xv}" y1="${ly + 11}" x2="${xv}" y2="${H - M.bottom}" stroke="#fff" stroke-width="3.5" opacity="0.85"/>
          <line x1="${xv}" y1="${ly + 11}" x2="${xv}" y2="${H - M.bottom}" stroke="#dc2626" stroke-width="1.5" stroke-dasharray="4 3"/>
          <text x="${xv}" y="${ly + 8}" font-size="${fsS}" font-weight="600" fill="#dc2626" text-anchor="${anchor}">${k} ${_vizFmt(v)}</text></g>`;
      }
      const left = v < b.lo;
      return `<text data-tip="${esc(tip + flMsg('ui.viz.outside_plotted', null, " (outside the plotted range)"))}" x="${left ? M.left : W - M.right}" y="${ly + 8}" font-size="${fsS}" fill="#dc2626" opacity="0.8" text-anchor="${left ? 'start' : 'end'}">${left ? '◂ ' : ''}${k} ${_vizFmt(v)}${left ? '' : ' ▸'}</text>`;
    }).join('');
    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:${H}px;display:block">${yAxis}${bars}
      <line x1="${M.left}" y1="${H - M.bottom}" x2="${W - M.right}" y2="${H - M.bottom}" stroke="${c.tick}" stroke-width="1"/>${xAxis}${xTitle}${specSvg}</svg>`;
  };
  const nLbl = (p) => { const n = nOf(p); return `n = ${n}`; };

  // ---- one parameter (only one, or focused) ----
  if (ps.length === 1 || _vizHistFocus) {
    const p = _vizHistFocus || ps[0], u = unitOf(p);
    const back = ps.length > 1 ? `<a onclick="_vizHistSetFocus(null)" style="color:var(--primary,#2563eb);cursor:pointer;font-size:12px;white-space:nowrap">${flMsg('ui.viz.all_params_back', null, "← All parameters")}</a>` : '';
    const W = Math.max(360, (wrap.clientWidth || 700) - 24);
    wrap.innerHTML = `<div style="width:100%;padding:8px 10px;box-sizing:border-box">
      <div style="display:flex;align-items:baseline;gap:12px;margin-bottom:4px">${back}<strong style="font-size:13px;color:${c.text}">${esc(p)}</strong>${u ? `<span style="font-size:11px;color:var(--dk-faint, #94a3b8)">${esc(u)}</span>` : ''}<span style="font-size:11px;color:var(--dk-faint, #94a3b8)">${nLbl(p)}${outLbl(p)}</span></div>
      ${legend}${svgFor(p, W, 340, true)}
    </div>`;
    return;
  }

  // ---- grid of small multiples ----
  const cols = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(ps.length))));
  const gap = 10;
  const avail = Math.max(320, (wrap.clientWidth || 700) - 24);
  const cellW = Math.max(150, Math.floor((avail - (cols - 1) * gap) / cols));
  const lblChars = Math.max(10, Math.floor((cellW - 12) / 6.4));
  const cells = ps.map(p => {
    const u = unitOf(p);
    return `<div style="border:1px solid var(--border);border-radius:10px;padding:6px 6px 4px;background:var(--surface,#fff)">
      <div role="button" tabindex="0" onclick="_vizHistSetFocus(${esc(JSON.stringify(p))})" onkeydown="if(event.key==='Enter')_vizHistSetFocus(${esc(JSON.stringify(p))})" data-tip="${flMsg('ui.viz.enlarge', null, "Enlarge")}" style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px;min-height:28px;cursor:pointer">
        <div style="font-size:11px;font-weight:600;color:${c.text};line-height:1.25">${_vizTwoLineLabel(p, lblChars)}</div>
        <span style="font-size:10px;color:var(--dk-faint, #94a3b8);white-space:nowrap">${u ? esc(u) + ' · ' : ''}${nLbl(p)}${outLbl(p)}</span>
      </div>
      ${svgFor(p, cellW - 12, 140, false)}
    </div>`;
  }).join('');
  const more = params.length > 8 ? `<div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:8px">${flMsg('ui.viz.showing_first_n_narrow', { p0: params.length }, "Showing the first 8 of {{p0}} parameters — narrow the scope (click table row headers) to pick others.")}</div>` : '';
  wrap.innerHTML = `<div style="overflow:auto;padding:8px;width:100%;box-sizing:border-box">${legend}<div style="display:grid;grid-template-columns:repeat(${cols}, ${cellW}px);gap:${gap}px;justify-content:center">${cells}</div>${more}</div>`;
}

// ====================================================================
// PUBLIC API — vizEngine
// ====================================================================
// Hosts use this small surface; everything above is engine-private.
//
//   vizEngine.mount(targetEl, adapter)
//     Mount the viz panel into targetEl. Loads state via
//     adapter.stateKey, renders the panel + initial plot. The host
//     can call vizEngine.refresh() any time data changes.
//
//   vizEngine.refresh()
//     Data may have changed (selection swapped, aggregation updated,
//     filter narrowed). Re-renders the whole panel via the same
//     adapter — state preserved.
//
//   vizEngine.getState() / setState(s)
//     For saved-view snapshots that travel across the network. State
//     is the small plain object that drives plot type / scope / etc.
//
//   vizEngine.destroy()
//     Detach Chart.js instances, drop annotation drag listeners.
//
// Host-refresh callback: the engine sometimes needs to re-render the
// HOST page (e.g. when a viz-scope toggle changes table-header
// highlights). The host sets this once at mount time via the
// adapter.onRefreshRequest(cb) hook; the engine calls cb() to ping
// the host. Falls back to a no-op when the host doesn't provide one.
//
// Scroll-preservation: hosts typically refresh by wholesale-replacing
// #content.innerHTML, which resets that container's scrollTop to 0.
// When the user is scrolled down looking at the viz panel and toggles
// row/column scope (or clears scope), that scroll-jump is jarring —
// they get snapped back to the top of the table. We capture scrollTop
// before the callback fires and restore it after, including a tail
// rAF restore to cover any layout settling (chart resize, etc.) that
// happens in the next animation frame.
//
// NOTE: TTLab's scroll container is `#content`, not window — the
// app is full-viewport with overflow:hidden on the outer shell and
// overflow-y:auto only on #content. Falling back to window.scrollY
// in case the engine ever runs in a host without that layout.
let _vizHostRefreshCb = null;
function _vizHostRefresh() {
  if (typeof _vizHostRefreshCb !== 'function') return;
  const scroller = document.getElementById('content') || document.scrollingElement || document.documentElement;
  const y = scroller.scrollTop;
  _vizHostRefreshCb();
  scroller.scrollTop = y;
  // Re-assert after the next paint — chart mounts via requestAnimationFrame
  // (see _vizPanelHtml + the customPlot.render path) and can shift layout
  // one frame later, sometimes capping scrollTop to a smaller maximum.
  requestAnimationFrame(() => { scroller.scrollTop = y; });
}

window.vizEngine = {
  mount(targetEl, adapter) {
    if (!targetEl) { console.error('vizEngine.mount: targetEl required'); return; }
    if (!adapter)  { console.error('vizEngine.mount: adapter required');  return; }
    // Tear down any prior instance — engine is currently a singleton
    // (one mounted at a time; switching hosts triggers re-mount).
    try { _vizDestroyCharts(); } catch (_) {}
    _vizAdapter     = adapter;
    _vizMountTarget = targetEl;
    _vizHostRefreshCb = (adapter.onRefreshRequest && typeof adapter.onRefreshRequest === 'function')
      ? adapter.onRefreshRequest
      : null;
    _vizState = _vizLoadState();
    // Resolve default plot type from the visible plot list (stock + custom).
    // Also falls back off a persisted type that is now Pro-locked — e.g. a
    // Free account that had Control chart active before this gate shipped —
    // so a stale localStorage value never re-opens a plot behind a lock.
    if (!_vizState.type || !_vizVisiblePlots().find(p => p.id === _vizState.type && !_vizPlotLocked(p))) {
      const v = _vizVisiblePlots();
      let first = v.find(p => !_vizPlotLocked(p)) || v[0];
      // Spec compliance leads the strip, but it says nothing without specs: then the Grouped bar (Jun, 23 Oct).
      if (first && first.id === 'spec' && !_vizHasSpecs()) first = v.find(p => p.id === 'bar' && !_vizPlotLocked(p)) || first;
      _vizState.type = first?.id || 'bar';
    }
    // A host can promote a new default ONCE: `preferPlot: { id, v }` switches
    // everyone to it the first time version v is seen (a stored type was often
    // just the old default, not a choice), then leaves later picks alone.
    const pp = adapter.preferPlot;
    if (pp && pp.id && _vizState.prefV !== pp.v && _vizVisiblePlots().some(p => p.id === pp.id)) {
      _vizState.type = pp.id; _vizState.prefV = pp.v; _vizPersist();
    }
    // Prune any stale filter entries from a previous mount with a
    // different host (e.g. Compare's paramFilter still listing 'pH'
    // and 'Tinting strength' shouldn't apply when remounted under
    // Stability where those params aren't in the data).
    try {
      const liveItems  = (adapter.getItems && adapter.getItems()) || [];
      const liveParams = (adapter.getParams && adapter.getParams()) || [];
      _vizPruneFilters(liveParams, liveItems.map(it => it.id));
    } catch (_) {}
    // A remount of the same host (Stability re-mounts on a plot / page refresh)
    // carries the plot box's height and holds the scroll, like refresh (13a).
    _vizKeepSteady(() => _vizCarryHeight(() => { targetEl.innerHTML = _vizPanelHtml(); }));
    requestAnimationFrame(() => _vizRender());
  },

  refresh() {
    if (!_vizMountTarget) return;
    // Re-render panel HTML (controls reflect current state) + render the plot.
    // Height carried and scroll held, so a control click doesn't jump (13a).
    _vizKeepSteady(() => _vizCarryHeight(() => { _vizMountTarget.innerHTML = _vizPanelHtml(); }));
    requestAnimationFrame(() => _vizRender());
  },

  // Lighter refresh — just the plot canvas, keeps the panel chrome intact
  refreshPlot() { _vizRender(); },

  getState() {
    return _vizState ? JSON.parse(JSON.stringify(_vizState)) : null;
  },

  setState(s) {
    if (!s || typeof s !== 'object') return;
    _vizState = _vizCleanState({ ..._vizState, ...s });   // a saved view can come from anyone
    _vizPersist();
    this.refresh();
  },

  destroy() {
    try { _vizDestroyCharts(); } catch (_) {}
    if (_vizMountTarget) _vizMountTarget.innerHTML = '';
    _vizAdapter = null;
    _vizMountTarget = null;
    _vizHostRefreshCb = null;
    _vizState = null;
  },

  // Surface the plot registry so hosts can list / filter / extend it.
  PLOTS: _VIZ_PLOTS,

  // Engine helpers exposed for custom plots in adapter.customPlots.
  // Letting host plots reuse the engine's color palette, axis-color
  // conventions, Chart.js options scaffolding, and other niceties keeps
  // custom plots visually consistent with stock ones for free.
  helpers: {
    color:          (i) => _vizColor(i),
    alpha:          (hex, a) => _vizAlpha(hex, a),
    fmt:            (v) => _vizFmt(v),
    axisColors:     () => _vizAxisColors(),
    chartBase:      (xLabel, yLabel) => _vizChartBase(xLabel, yLabel),
    mountCanvas:    (wrap, opts) => _vizMountCanvas(wrap, opts),
    paramRange:     (cellGrid, pi) => _vizParamRange(cellGrid, pi),
    norm:           (v, range) => _vizNorm(v, range),
    cellNumeric:    (cell) => _vizCellNumeric(cell),
    textColorFor:   (bg) => _vizTextColorFor(bg),
    makeBins:       (values, n) => _vizMakeBins(values, n),
    // Chart.js global (so adapters don't need to depend on window.Chart)
    Chart:          (typeof Chart !== 'undefined') ? Chart : null,
    // Read engine state (read-only snapshot — for custom plots that
    // want to honor transpose / yScale flags).
    getState:       () => _vizState ? { ..._vizState } : null,
    // The host's category order for the active Sort (see _vizBarOrder).
    barOrder:       (names, vals) => _vizBarOrder(names, vals),
    // Re-track a Chart.js instance the custom plot creates so the
    // engine can destroy it on next render (prevents memory leaks).
    trackChart:     (chart) => { _vizChart = chart; },
    // A second chart in the same plot (Stability's moving range under its control chart): destroyed with it.
    trackExtraChart: (chart) => { if (chart) _vizChartList.push(chart); },
  },
};
