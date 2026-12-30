var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// STABILITY VIEW — routed workspace
// ============================================================
// Lifted from the original modal-based Stability view (which still
// exists as openStabilityView in testing.js as a legacy path) into
// a full routed page with the same UI vocabulary as Test Compare:
//
//   - Topbar with Back / Export / Dark
//   - Controls bar (parameter, date range, overlays, smoothing)
//     with ▴ Hide controls
//   - Picker rail (multi-select formulations — pick one or many
//     to overlay on the trend chart) with ‹ collapse + resize
//   - Insights panel (drift slope, OOC points, spec-edge warnings)
//   - Chart card with chip strip of plot types:
//        Trend · Shelf life · Drift table · Control chart · Histogram
//   - Export: PNG full · PDF (print)
//   - All sections collapsible, all state persisted to localStorage
//
// Reuses helpers from testing.js:
//   _stabilityFormulationOptions, _stabilityParameterOptions,
//   _stabilityDataFor, _computeIChart, _testDarkMode (CSS only)
// ============================================================

let _stabState = (function () {
  const DEFAULTS = {
    level:             'formulation', // 'formulation' | 'sample' | 'batch'
    formulationIds:    [],      // ACTIVE selection ids (meaning set by `level`)
    _stash:            {},      // per-level selection stash (survives level switches)
    parameter:         '',
    dateRange:         'all',   // 'all' | '30d' | '90d' | '1y' | 'custom'
    // 'custom' window, inclusive yyyy-mm-dd. Set by "Use this window" on a
    // zoomed chart (see _stabZoomUseWindow): a visual zoom alone would leave
    // the insight panel describing a wider range than the picture.
    dateFrom:          '',
    dateTo:            '',
    // Reduction policy for non-scalar measurements (same shape as the
    // DOE Matrix's reduction system). Each test report can have a
    // time-series or distribution shape for the chosen parameter; the
    // reduction collapses that to a single scalar so it can be plotted
    // on the long-term stability chart at the test's date.
    reduceTS:          'final', // 'final' | 'initial' | 'peak' | 'auc'
    reduceDist:        'D50',   // 'D50' | 'D90' | 'peak-bin' | 'mean-bins'
    // Spec band is opt-in: forcing the limits into the y-range fights
    // 'Y from 0' and zooms out series that sit well inside spec. A
    // Needs Attention spec risk turns it on for that visit only.
    showSpec:          false,
    specV:             2,
    showControl:       true,
    showTrend:         true,
    smoothing:         'none',  // 'none' | 'ma3' | 'ma5'
    plot:              'trend', // 'trend' | 'timepoints' | 'control' | 'histogram' | 'drift' | 'shelf' | 'arrhenius'
    controlsCollapsed: false,
    pickerCollapsed:   false,
    chartCollapsed:    false,
    insightsCollapsed: false,
    pickerWidth:       320,
    // Per-plot preferences — survive across plot switches so e.g.
    // your preferred bin count is remembered when you flip back to
    // the histogram.
    plotPrefs: {
      trend: {
        xMode:        'date',    // 'date' (calendar) | 'elapsed' (months from each series' T0)
        yScale:       'linear',  // 'linear' | 'log'
        yMode:        'value',   // 'value' | 'pct' (% change from each series' T₀) | 'delta' (change, in the unit)
        pointSize:    'medium',  // 'small' | 'medium' | 'large'
        pointLabels:  'off',     // 'off' | 'value' | 'date'
        ciBand:       false,     // 95% CI band around trend line
        lockYToSpec:  false,     // auto-zoom Y axis to spec range
        yZero:        false,     // extend Y axis to include 0 (zoom out)
        yRanges:      {},        // typed Y range per parameter: { [param]: { min, max } } (see _stabYRange)
        byCondition:  false,     // split each series into one line per storage condition
        showProjection: true,    // shelf-life projection (dotted trend → spec + crossing diamond)
        ordinalY:     'fit',     // ranked scales (12z): 'fit' the readings | 'full' scale
      },
      control: {
        rules:        ['1','2','3'],   // Nelson rules subset
        centerLine:   'mean',          // 'mean' | 'median'
        sigmaBands:   ['2','3'],       // which σ bands to draw
        pointLabels:  'off',           // 'off' | 'value' | 'date'
        yZero:        false,           // extend Y axis to include 0
        yRanges:      {},              // typed Y range per parameter, as on the trend
        mrChart:      true,            // the moving range chart under it (I-MR)
      },
      allparams: {
        controlLimits: false,          // each tile's control limits and out-of-control marks (Pro)
      },
      histogram: {
        bins:         'auto',          // 'auto' | '5' | '10' | '15' | '20' | '30'
        showMean:     true,
        showMedian:   true,
        showSigma:    false,
        byForm:       false,           // stacked by formulation vs pooled
        showValues:   false,           // count above each bin
      },
      drift: {
        sortBy:       'slope',         // 'name' | 'slope' | 'r2' | 'ooc'
        predictDays:  0,               // 0 | 30 | 90 | 365
      },
      timepoints: {
        cells:        'marks',         // 'marks' (✓ / ✗) | 'values'
        sortBy:       'item',          // 'item' | 'next' (next pull first)
        nameW:        180,             // frozen columns' widths (px), dragged on their header edge
        condW:        170,
        nextW:        150,
      },
      shelf: {
        sortBy:       'short',         // 'short' (shortest first) | 'name'
        xUnit:        'mo',            // 'mo' | 'yr'
      },
      arrhenius: {
        at:           '25',            // predict at: '5' | '25' | '30' (°C)
        order:        'zero',          // kinetics: 'zero' (steady change) | 'first' (steady % change)
        ciBand:       true,            // 95% CI band around the fit
        yScale:       'log',           // 'log' (Arrhenius is a straight line) | 'linear' (the curve)
        yZero:        false,           // linear only: extend Y to 0
        xMode:        'invT',          // 'invT' (1/T scale) | 'c' (°C, evenly spaced)
      },
    },
  };
  try {
    const raw = localStorage.getItem('formlab_stability_state');
    if (raw) {
      const stored = JSON.parse(raw);
      // Deep-merge plotPrefs so new pref keys in defaults survive
      const merged = { ...DEFAULTS, ...stored };
      // specV 2: Spec band became opt-in; a stored `true` was the old default.
      if (stored.specV !== 2) { merged.showSpec = false; merged.specV = 2; }
      merged.plotPrefs = { ...DEFAULTS.plotPrefs };
      Object.keys(DEFAULTS.plotPrefs).forEach(plotId => {
        merged.plotPrefs[plotId] = { ...DEFAULTS.plotPrefs[plotId], ...(stored.plotPrefs?.[plotId] || {}) };
      });
      return merged;
    }
  } catch (_) {}
  return DEFAULTS;
})();

// ---- Per-plot preference accessors ---------------------------------
// Each customPlot's controls() builds its HTML from these reads; each
// click-handler writes back via _stabSetPref / _stabTogglePrefSet and
// triggers a vizEngine.refresh(), which rebuilds the controls row
// (so active-pill highlights stay in sync) and the chart body.

// The one way this view computes an I-chart: honours the Control chart's
// centre-line choice everywhere (plot, trend overlay, insights, drift table,
// AI context), so the insight's OOC count always matches the dots drawn.
// A center can be named to compare the two (_stabMedianHintCount).
function _stabIChart(ys, center) {
  if (typeof _computeIChart !== 'function') return null;
  return _computeIChart(ys, { center: center || (_stabPref('control', 'centerLine') === 'median' ? 'median' : 'mean') });
}
function _stabPref(plotId, key) {
  const prefs = _stabState.plotPrefs && _stabState.plotPrefs[plotId];
  return prefs ? prefs[key] : undefined;
}

function _stabSetPref(plotId, key, val) {
  if (!_stabState.plotPrefs) _stabState.plotPrefs = {};
  if (!_stabState.plotPrefs[plotId]) _stabState.plotPrefs[plotId] = {};
  // Coerce string-ish values back to numbers/bools when they round-trip
  // through onclick attributes (engine pills serialize state to strings).
  let v = val;
  if (v === 'true')  v = true;
  else if (v === 'false') v = false;
  _stabState.plotPrefs[plotId][key] = v;
  _stabPersist();
  if (typeof vizEngine !== 'undefined' && vizEngine.refresh) vizEngine.refresh();
  // The shelf-life insight's Show / Hide link reflects these, so keep it current.
  if (((plotId === 'trend' && (key === 'showProjection' || key === 'xMode' || key === 'yMode')) || (plotId === 'arrhenius' && (key === 'at' || key === 'order'))) && typeof _stabRefreshInsights === 'function') _stabRefreshInsights();
}
// The Trend's change-from-T₀ mode (Y axis: % change / Change), or null for the values themselves.
function _stabTrendRel() {
  const m = _stabPref('trend', 'yMode');
  return m === 'pct' || m === 'delta' ? m : null;
}
// A change from T₀, signed: "+4.2%" / "−180".
function _stabRelFmt(v, rel) {
  if (v == null || !isFinite(v)) return '—';
  const s = _stabFmt(Math.abs(v));
  return (v > 0 ? '+' : v < 0 ? '−' : '') + s + (rel === 'pct' ? '%' : '');
}
// Is the shelf-life projection on the chart right now? Needs the Trend plot,
// the Trend line overlay, the Elapsed axis and the Projection option.
function _stabProjectionVisible() {
  const tp = (_stabState.plotPrefs && _stabState.plotPrefs.trend) || {};
  return !!_stabState.showTrend && tp.xMode === 'elapsed' && tp.showProjection !== false && !_stabTrendRel()
    && (typeof _vizState === 'undefined' || !_vizState || _vizState.type === 'trend');
}

function _stabTogglePrefSet(plotId, key, val) {
  if (!_stabState.plotPrefs) _stabState.plotPrefs = {};
  if (!_stabState.plotPrefs[plotId]) _stabState.plotPrefs[plotId] = {};
  const arr = Array.isArray(_stabState.plotPrefs[plotId][key])
    ? _stabState.plotPrefs[plotId][key].slice()
    : [];
  const i = arr.indexOf(val);
  if (i >= 0) arr.splice(i, 1); else arr.push(val);
  _stabState.plotPrefs[plotId][key] = arr;
  _stabPersist();
  if (typeof vizEngine !== 'undefined' && vizEngine.refresh) vizEngine.refresh();
}

// Chart SETTINGS follow a Pro user across devices via the per-user view-prefs
// sync; the selection (formulas, parameter, dates) and panel collapse state stay
// on this device — they describe the current analysis, not a preference.
const _STAB_PREFS_KEY = 'formlab_stab_chart_prefs';
const _STAB_SYNC_FIELDS = ['plotPrefs', 'specV', 'ctlV', 'showSpec', 'showControl', 'showTrend', 'smoothing', 'reduceTS', 'reduceDist'];
function _stabPersist() {
  try { localStorage.setItem('formlab_stability_state', JSON.stringify(_stabState)); } catch (_) {}
  try {
    const pick = {};
    _STAB_SYNC_FIELDS.forEach(k => { if (_stabState[k] !== undefined) pick[k] = _stabState[k]; });
    if (typeof saveViewPref === 'function') saveViewPref(_STAB_PREFS_KEY, JSON.stringify(pick));
  } catch (_) {}
}
// Overlay synced settings onto the in-memory state (load + after a cloud pull).
function _stabApplySyncedPrefs() {
  let p = null;
  try { p = JSON.parse(localStorage.getItem(_STAB_PREFS_KEY) || 'null'); } catch (_) {}
  if (!p || typeof p !== 'object') return false;
  let changed = false;
  // A blob from before ctlV 2 brings back its old ±3σ ticks, so run the
  // Control-limits migration over it again (_stabMigrateCtlLimits).
  if (p.ctlV !== 2 && p.plotPrefs) delete _stabState.ctlV;
  _STAB_SYNC_FIELDS.forEach(k => {
    if (!(k in p)) return;
    if (k === 'showSpec' && p.specV !== 2) return;   // pre-opt-in blob: ignore its old default
    if (k === 'plotPrefs' && p.plotPrefs && typeof p.plotPrefs === 'object') {
      Object.keys(p.plotPrefs).forEach(id => {
        const next = { ...(_stabState.plotPrefs[id] || {}), ...p.plotPrefs[id] };
        if (JSON.stringify(next) !== JSON.stringify(_stabState.plotPrefs[id])) { _stabState.plotPrefs[id] = next; changed = true; }
      });
    } else if (JSON.stringify(p[k]) !== JSON.stringify(_stabState[k])) { _stabState[k] = p[k]; changed = true; }
  });
  return changed;
}
// ctlV 2 (build 28m): the Control chart stopped drawing UCL/LCL from the Trend
// chart's "Control limits" overlay; its own ±3σ band is the one switch. Anyone
// who had the overlay on with ±3σ unticked was seeing UCL/LCL through the
// overlay, so tick ±3σ for them once and the chart looks the same as before.
// Returns true only when it changed the bands.
function _stabMigrateCtlLimits() {
  if (_stabState.ctlV === 2) return false;
  _stabState.ctlV = 2;
  const bands = _stabPref('control', 'sigmaBands') || [];
  if (!_stabState.showControl || bands.includes('3')) return false;
  _stabSetPrefRaw('control', 'sigmaBands', [...bands, '3']);
  return true;
}
function _stabSetPrefRaw(plotId, key, val) {
  if (!_stabState.plotPrefs) _stabState.plotPrefs = {};
  _stabState.plotPrefs[plotId] = { ...(_stabState.plotPrefs[plotId] || {}), [key]: val };
}
try { _stabApplySyncedPrefs(); } catch (_) {}
// Local write only: pushing the synced blob at load could beat the first pull
// and overwrite the cloud copy. The next deliberate change pushes ctlV with it.
try { if (_stabMigrateCtlLimits()) localStorage.setItem('formlab_stability_state', JSON.stringify(_stabState)); } catch (_) {}
try {
  if (typeof registerViewPrefRehydrator === 'function') registerViewPrefRehydrator(function () {
    const changed = _stabApplySyncedPrefs();
    // Migrated over a just-pulled blob → push it, or every pull would bring the
    // old ticks back and repaint (see the 60s pull loop in per-user sync).
    const migrated = _stabMigrateCtlLimits();
    if (migrated) _stabPersist();
    if (!changed && !migrated) return;
    try { localStorage.setItem('formlab_stability_state', JSON.stringify(_stabState)); } catch (_) {}
    if (typeof currentView !== 'undefined' && currentView === 'stability' && typeof renderStability === 'function') renderStability();
  });
} catch (_) {}
// Needs Attention opens a spec risk with the band shown for that visit, without
// flipping the saved preference. Cleared by the Spec band checkbox or a new
// parameter / a plain perfOpenTrend.
let _stabSpecForced = false;
function _stabSpecOn() { return !!(_stabState.showSpec || _stabSpecForced); }
// Same idea for the DATE WINDOW, and for the same reason the spec band has one.
// dateRange is persisted AND synced, so a "last 90 d" left from another task
// follows you into a deep link: opening a sparkline for a two-year QC series
// showed 3 of its 24 readings (measured 2026-09-20), and 3 dated points is
// exactly where drift is still reported — so a leftover window does not just
// shorten the chart, it lets the view fit a trend to 90 days of a 24-month
// study. A deep link whose target has NOTHING in the window widens it for the
// visit rather than opening on an empty or misleading chart. Cleared the moment
// the user picks a window, a parameter or another item, so it never sticks.
let _stabDateForced = false;
function _stabDateRangeEff() { return _stabDateForced ? 'all' : _stabState.dateRange; }
// How the window reads in a control, a toast and the export header.
function _stabDateRangeLabel() {
  const r = _stabDateRangeEff();
  if (r === 'custom') return `${_stabState.dateFrom || '…'} → ${_stabState.dateTo || '…'}`;
  return { all: 'all', '30d': 'last 30 d', '90d': 'last 90 d', '1y': 'last 1 y' }[r] || r;
}
// Picking a preset window drops any custom one, so the two can never disagree.
function _stabSetDateRange(v) {
  _stabDateForced = false;
  if (v !== 'custom') { _stabState.dateFrom = ''; _stabState.dateTo = ''; }
  _stabSet('dateRange', v);
  _stabRenderChart();
  _stabRefreshInsights();
  _stabRefreshControls();   // the control must read the window it is on
  _stabRefreshWindowChip();
}
// Third of the same kind, and the one that changes a NUMBER rather than a view.
//
// A date pooling several readings plots as their mean, so a selection spanning
// two storage arms averages them: measured 2026-09-20 on the QC Clarifying
// Shampoo at formula level, the last 9 monthly points were means of the 25 °C
// and 40 °C retains (2026-08-01 plotted 3561 = mean(3483, 3639)) with nothing
// on screen saying so. The mean of an ambient and an accelerated arm is not a
// quantity anyone wants: the whole point of the hot arm is that it is NOT
// comparable. So a selection with 2+ conditions splits whether or not the
// preference is on, and _stabCondNote says why, with a link to pool anyway for
// the rare case where that is deliberate. Cleared by any deliberate choice.
let _stabCondPooled = false;   // the user asked to pool despite the mixture
function _stabCondCount() {
  const set = new Set();
  (_stabState.formulationIds || []).forEach(fid => {
    const d = _stabFilteredDataFor(fid);
    (d.points || []).concat(d.texts || []).forEach(p => { if (p.cond && p.cond.trim()) set.add(p.cond.trim()); });
  });
  return set.size;
}
// True when the selection mixes conditions and the preference would pool them.
function _stabCondAutoSplit() {
  return !_stabCondPooled && !_stabPref('trend', 'byCondition') && _stabCondCount() >= 2;
}
// A split series' name carries its condition, a lone one too: ticking By condition on a one-condition study changed
// nothing on screen (dogfood 28 Dec, round 17). Only a lone series with no condition keeps the bare name.
function _stabArmName(item, cond, n) { return n > 1 || cond !== '(no condition)' ? `${item} · ${cond}` : item; }
function _stabByConditionEff() { return !!_stabPref('trend', 'byCondition') || _stabCondAutoSplit(); }
function _stabPoolConditions() {
  _stabCondPooled = true;
  _stabRenderChart();
  _stabRefreshInsights();
  const bar = document.querySelector('[data-stab-controls]');
  if (bar) bar.outerHTML = _stabControlsHtml();
}
function _stabSet(key, val) {
  _stabState[key] = val;
  _stabPersist();
}

// Chart.js instance — destroyed on re-render to avoid leaks. These custom
// plots create their own Chart.js instance (the engine doesn't, for a custom
// plot), so we hand each one to the engine via helpers.trackChart: the engine
// stores it as its _vizChart and calls .destroy() on it at the top of the next
// render (_vizDestroyCharts). Without this every re-render orphaned the prior
// chart along with its window-resize listener.
let _stabChart = null;
function _stabTrackChart() {
  try {
    if (typeof vizEngine !== 'undefined' && vizEngine.helpers && vizEngine.helpers.trackChart) {
      vizEngine.helpers.trackChart(_stabChart);
    }
  } catch (_) {}
}

// ---- Level abstraction (Formulation / Sample / Batch) --------------
// The picker can plot stability at three levels. `_stabState.formulationIds`
// holds the ACTIVE selection regardless of level — its ids are formulation,
// sample, or batch ids depending on `_stabState.level` — so the chart /
// insights / export code stays level-agnostic. Only the OPTIONS, DATA, and
// NAME lookups branch on the level, via the helpers below. Switching levels
// stashes the current selection so each level remembers its own picks.
function _stabLevel() { return _stabState.level || 'formulation'; }
function _stabItemNoun(plural) { const n = _stabLevel(); return !plural ? n : n === 'batch' ? 'batches' : n + 's'; }

// The record behind a pick (51c): its page, or the list with just these. Level → collection / detail / list view.
const _STAB_REC = {
  formulation: { coll: 'formulations', detail: 'formulation-detail', list: 'formulas', listName: 'Formulas' },
  batch: { coll: 'batches', detail: 'batch-detail', list: 'batches', listName: 'Batches' },
  sample: { coll: 'samples', detail: 'sample-detail', list: 'samples', listName: 'Samples' },
};
function _stabOpenRecord(id, ev) {
  if (ev) { ev.preventDefault(); ev.stopPropagation(); }   // the row is a label: never tick it
  const r = _STAB_REC[_stabLevel()];
  if (r && id && typeof navigate === 'function') navigate(r.detail, id);
}
function _stabOpenPicks() {
  const r = _STAB_REC[_stabLevel()], ids = _stabState.formulationIds || [];
  if (!r || !ids.length) { if (typeof toast === 'function') toast(`Pick ${_stabItemNoun(true)} first.`); return; }
  if (ids.length === 1) return _stabOpenRecord(ids[0]);
  const uids = ids.map(id => ((db[r.coll] || []).find(x => x.id === id) || {}).uid).filter(Boolean);
  if (typeof openRecordsInList === 'function') openRecordsInList(r.list, uids);
}
// Open in's first row follows the picks: one opens its page, several the list with just them.
function _stabOpenPicksItem() {
  const r = _STAB_REC[_stabLevel()], ids = _stabState.formulationIds || [];
  const n = ids.length;
  const label = n === 1 ? esc(_stabItemName(ids[0])) : `${r ? r.listName : 'List'}`;
  const sub = !n ? `${flMsg('ui.stab.pick_noun_first', { noun: esc(_stabItemNoun(true)) }, "Pick {{noun}} first")}` : n === 1 ? `${flMsg('ui.stab.its_noun_page', { noun: esc(_stabItemNoun(false)) }, "Its {{noun}} page")}` : `${flMsg('ui.stab.just_these', { n, list: r ? r.listName : '' }, "Just these {{n}}, in the {{list}} list")}`;
  return flMenuItemHtml({ onclick: '_stabOpenPicks()', label, tag: n > 1 ? String(n) : '', sub });
}

function _stabItemName(id, level) {
  const l = level || _stabLevel();
  if (l === 'sample') { const s = (db.samples || []).find(x => x.id === id); return s ? (s.uid || s.name || id) : id; }
  if (l === 'batch')  { const b = (db.batches || []).find(x => x.id === id); return b ? (b.uid || id) : id; }
  const f = (db.formulations || []).find(x => x.id === id); return f ? (f.name || f.uid || id) : id;
}

// Eligible pickable items at the current level (≥2 dated test reports), or at
// `level` when a hand-off asks before switching (stabOpenWithCheck).
function _stabItemOptions(level) {
  const l = level || _stabLevel();
  if (l === 'formulation') return _stabilityFormulationOptions();
  const out = [];
  if (l === 'sample') {
    (db.samples || []).forEach(s => {
      const testCount = (db.testResults || []).filter(t => t.sampleId === s.id).length;
      if (testCount < 2) return;
      const f = (db.formulations || []).find(x => x.id === s.formulationId);
      out.push({ id: s.id, name: s.uid || s.name || '—', sub: f ? (f.name || f.uid) : '—', testCount });
    });
  } else { // batch — series pools every sample drawn from the batch
    (db.batches || []).forEach(b => {
      const sids = new Set((db.samples || []).filter(s => s.batchId === b.id).map(s => s.id));
      if (!sids.size) return;
      const testCount = (db.testResults || []).filter(t => sids.has(t.sampleId)).length;
      if (testCount < 2) return;
      const f = (db.formulations || []).find(x => x.id === b.formulationId);
      out.push({ id: b.id, name: b.uid || '—', sub: f ? (f.name || f.uid) : '—', testCount });
    });
  }
  return out.sort((a, b) => b.testCount - a.testCount);
}

// Unfiltered point series for one item at the current level, with each
// sample's storage condition standing in for readings that carry none, and
// T₀ shared by every arm when the series split by condition (_stabArmsData).
function _stabDataForItem(id, parameter) {
  const l = _stabLevel();
  let raw;
  if (l === 'sample') raw = _stabilityDataForSamples(new Set([id]), parameter);
  else if (l === 'batch')  { const sids = new Set((db.samples || []).filter(s => s.batchId === id).map(s => s.id)); raw = _stabilityDataForSamples(sids, parameter); }
  else raw = _stabilityDataFor(id, parameter);
  return _stabArmsData(raw);
}

// Storage condition on a pull (11 Dec): a reading with no run condition of its
// own takes its sample's storageCondition ("Storage 40 °C"). id → label, per call.
function _stabCondOfTestFn() {
  if (!(db.samples || []).some(s => s && s.storageCondition)) return null;
  const memo = new Map();
  return id => {
    if (memo.has(id)) return memo.get(id);
    const t = (db.testResults || []).find(x => x && x.id === id);
    const s = t && t.sampleId ? (db.samples || []).find(x => x && x.id === t.sampleId) : null;
    const c = (typeof flStorageCondLabel === 'function') ? flStorageCondLabel(s) : '';
    memo.set(id, c);
    return c;
  };
}
// The storage fallback, then T₀ shared by every arm (flStabShareT0). Sharing only
// when the arms are drawn apart: the "By condition" preference, or the item mixing
// 2+ conditions while the user has not chosen to pool (_stabCondAutoSplit, decided
// per item here since the selection-wide count reads this very data). A pooled
// series keeps its single T₀, so T₀ is never counted twice in one series.
// always: the caller splits by condition regardless (Stability Watch).
// Day 0 of the study (sample.studyStart) on each point, as `start` in ms, when a sample names one (dogfood 25 Dec: weeks 1
// to 4 of a cure read T₀ to 3 wk, since the first test was taken for day 0).
function _stabWithStart(d) {
  const by = new Map((db.samples || []).filter(s => s && s.studyStart).map(s => [s.id, Date.parse(String(s.studyStart).slice(0, 10))]));
  if (!by.size) return d;
  const ofTest = new Map((db.testResults || []).filter(t => t && by.has(t.sampleId)).map(t => [t.id, by.get(t.sampleId)]));
  const add = p => {
    const st = (Array.isArray(p.readings) && p.readings.length ? p.readings : [p]).map(r => ofTest.get(r.testId)).filter(Number.isFinite);
    return st.length ? { ...p, start: Math.min(...st) } : p;
  };
  return { ...d, points: d.points.map(add), ...(d.texts ? { texts: d.texts.map(add) } : {}) };
}
function _stabArmsData(raw, always) {
  if (!raw || !Array.isArray(raw.points)) return raw;
  raw = _stabWithStart(raw);
  const condOf = _stabCondOfTestFn();
  const d = condOf && typeof flStabApplyStorageConds === 'function' ? flStabApplyStorageConds(raw, condOf) : raw;
  if (typeof flStabShareT0 !== 'function') return d;
  // Words ("separated") take their sample's storage condition too, and count as that arm's readings.
  const texts = (d.texts || []).map(t => t.cond || !condOf ? t : { ...t, cond: condOf(t.testId) || '' });
  const all = texts.length ? d.points.concat(texts) : d.points, base = texts.length ? { ...d, texts } : d;
  const conds = new Set(all.map(p => String(p.cond || '').trim()).filter(Boolean));
  if (!conds.size) return base;
  const split = always || !!_stabPref('trend', 'byCondition') || (!_stabCondPooled && conds.size >= 2);
  if (!split) return base;
  const points = flStabShareT0(all);
  return points === all ? base : { ...base, points: points.filter(p => !p.text), ...(texts.length ? { texts: points.filter(p => p.text) } : {}) };
}

function _stabParamOptionsForItem(id) {
  const l = _stabLevel();
  if (l === 'formulation') return _stabilityParameterOptions(id);
  const sids = l === 'sample' ? new Set([id]) : new Set((db.samples || []).filter(s => s.batchId === id).map(s => s.id));
  return _stabilityParameterOptionsForSamples(sids);
}

// The picker's scroll position per grain lives in js/picker-tools.js
// (flPickScrollSave / flPickScrollRestore / flPickScrollForget), shared with
// Compare Results, which loses its own picker position on a mode switch for the
// same reason. Host key 'stability', kind = the level, list = #stab-picker-list.

// An outside entry point (a detail-view sparkline, a formula compare, Needs
// Attention) seeds ONE level. The other levels' stashed picks then belong to an
// earlier task, and resurrecting them silently is the "I opened this from a
// formula compare, why are last week's samples still selected?" surprise.
//
// This used to be answered by wiping the whole stash, which fixed the surprise
// by DELETING picks the user never discarded, with no notice and no undo (the
// level stash is not on the back-stack, unlike Compare's buckets). Mark them
// instead: the picks survive, and the picker says whose they are with a one
// click Clear. Same shape as Compare's jump notice.
function _stabMarkOtherLevelsStale(seeded) {
  // A seed is a fresh entry, so every saved picker offset is now about a list
  // that no longer means the same thing; keeping one could scroll the seeded
  // pick off screen. Dropping them makes the next visit to a level fall back to
  // "show me my pick" (see _stabRestorePickScroll).
  if (typeof flPickScrollForget === 'function') flPickScrollForget('stability');
  if (!_stabState._stash) _stabState._stash = {};
  const stale = {};
  ['formulation', 'sample', 'batch'].forEach(l => {
    if (l !== seeded && (_stabState._stash[l] || []).length) stale[l] = true;
  });
  _stabState._stale = stale;
}
// One line in the picker when the level you are on holds picks from before the
// view was opened this way. Nothing when they are yours.
function _stabStaleNoticeHtml() {
  const lvl = _stabLevel();
  if (!_stabState._stale || !_stabState._stale[lvl]) return '';
  const n = (_stabState.formulationIds || []).length;
  if (!n) return '';
  return `<div class="fl-note warn" style="margin-bottom:8px">
    <span><strong>${n}</strong> ${flMsg('ui.stab.stale_pre', null, "picked before this view was opened.")}</span>
    <button type="button" class="btn btn-secondary btn-sm" onclick="_stabClearStalePicks()">${flMsg('ui.stab.clear_them', null, "Clear them")}</button>
  </div>`;
}
function _stabClearStalePicks() {
  const lvl = _stabLevel();
  if (_stabState._stale) delete _stabState._stale[lvl];
  if (_stabState._stash) _stabState._stash[lvl] = [];
  _stabState.formulationIds = [];
  _stabState._touched = { ...(_stabState._touched || {}), [lvl]: true };
  _stabPersist();
  renderStability();
}

// Switch level. Guards against a dead-end (a level with no eligible items)
// by reverting + toasting, and stashes each level's selection so picks
// survive a round trip.
function _stabSetLevel(newLevel) {
  const cur = _stabLevel();
  if (cur === newLevel) return;
  _stabState.level = newLevel;
  if (!_stabItemOptions().length) {
    _stabState.level = cur;   // revert — nothing to show at that level
    if (typeof toast === 'function') toast(newLevel === 'sample' ? flMsg('ui.stab.no_samples_yet', null, "No samples with 2+ dated tests yet.") : flMsg('ui.stab.no_batches_yet', null, "No batches with 2+ dated tests yet."));
    return;
  }
  if (!_stabState._stash) _stabState._stash = {};
  _stabState._stash[cur] = (_stabState.formulationIds || []).slice();
  _stabState.formulationIds = (_stabState._stash[newLevel] || []).slice();
  _stabDateForced = false;   // a level switch is a new question; don't carry a forced window
  _stabCondPooled = false;
  // Remember where the outgoing level's list was, before the re-render drops it.
  if (typeof flPickScrollSave === 'function') flPickScrollSave('stability', cur, 'stab-picker-list');
  // The level just switched TO carries its own pick over from the stash — often
  // from much earlier in the session, so it can land anywhere in a
  // project-grouped list. Scroll to and flash the first one, same one-shot cue a
  // fresh pivot entry gets (Jun, 2026-09-22: reproduced no cue at all switching
  // Sample -> Batch). Empty stash: renderStability() below auto-picks forms[0],
  // which is already the top of the list, so no scroll is needed for it — the
  // raw offset restore just after covers plain browsing instead.
  _stabPickerScrollTo = _stabState.formulationIds[0] || null;
  _stabPersist();
  // Full re-render: renderStability drops stale ids, auto-picks the top item
  // if the new level's stash is empty, and re-validates the parameter.
  renderStability();
  if (!_stabPickerScrollTo && typeof flPickScrollRestore === 'function') flPickScrollRestore('stability', newLevel, 'stab-picker-list');
}

// External entry point: seed the picker at a given level (formulation by
// default — the only level every existing caller has ever wanted) with an
// explicit id set, entering FRESH. Wipes the per-level stash + touched flags so
// that switching levels afterwards does NOT resurrect a PRIOR session's
// picks — the "I opened this from a formula compare, why are last week's samples
// still selected?" bug. Only the seeded level is marked touched, so
// an empty set (nothing plottable) stays empty instead of auto-seeding a
// default. Forcing the level also stops an id from stranding at a leftover
// level. Callers pass already-eligible ids (or the raw set); this does not
// re-filter. Persists but does NOT render — the caller controls render
// timing (navigate / _stabRefreshPage).
// Which picker row to scroll to + flash on the NEXT render, then forget —
// set by a fresh entry point (a Test Performance pivot, a sparkline drill-in)
// so the picker (grouped by project, often long) doesn't land the just-made
// selection off-screen with no cue it worked (Jun, 2026-09-22). One-shot —
// consumed by _stabMountViz() and cleared immediately, so it never fights a
// later unrelated re-render (parameter/date change etc. call
// _stabRefreshPage() constantly and must NOT re-scroll the picker each time).
let _stabPickerScrollTo = null;
// Hand-off guard for every "open in Stability" from outside (Jun, 2026-09-24:
// "if there is no stability data, it should prompt user"). Items Stability can't
// plot (fewer than 2 dated test reports, its own picker rule) used to land on an
// empty or thinner chart with no word why. All plottable → straight through.
// None → say so; "Open anyway" is still offered. Some → open just the plottable
// ones (primary) or all of them. `go(ids)` does the caller's own seed + navigate.
function stabOpenWithCheck(ids, level, go) {
  const lvl = (level === 'sample' || level === 'batch') ? level : 'formulation';
  const ok = new Set(_stabItemOptions(lvl).map(o => o.id));
  const ready = ids.filter(id => ok.has(id)), missing = ids.filter(id => !ok.has(id));
  if (!missing.length || typeof confirmDataAction !== 'function') { go(ids); return; }
  const noun = { formulation: flMsg('ui.tc.noun_formulas', null, "formulas"), batch: flMsg('ui.tc.noun_batches', null, "batches"), sample: flMsg('ui.tc.noun_samples', null, "samples") }[lvl];
  const names = list => {
    const n = list.map(id => '<strong>' + esc(_stabItemName(id, lvl)) + '</strong>');
    return n.length > 4 ? n.slice(0, 4).join(', ') + ` +${n.length - 4} more` : n.join(', ');
  };
  const why = flMsg('ui.stab.why_two_reports', null, "Stability plots a value over time, so it needs 2 or more test reports per item.");
  if (!ready.length) {
    confirmDataAction({
      title: flMsg('ui.stab.no_data_title', null, "No stability data yet"),
      message: (ids.length === 1 ? `${flMsg('ui.stab.has_no_trend', { names: names(ids) }, "{{names}} has no trend to plot yet.")}` : `${flMsg('ui.stab.none_trend', { n: ids.length, noun, names: names(ids) }, "None of these {{n}} {{noun}} has a trend to plot yet: {{names}}.")}`)
        + flMsg('ui.stab.log_again', { why }, "\n\n{{why}} Log tests over time, then open it again."),
      confirmLabel: flMsg('ui.stab.open_anyway', null, "Open anyway"),
      cancelLabel: flMsg('ui.fma.stay_here', null, "Stay here"),
      quiet: true,
      onConfirm: () => go(ids),
    });
    return;
  }
  confirmDataAction({
    title: flMsg('ui.stab.some_no_data', null, "Some have no stability data"),
    message: `${flMsg('ui.stab.some_no_trend', { missing: missing.length, total: ids.length, noun, names: names(missing) }, "{{missing}} of {{total}} {{noun}} without a trend to plot yet: {{names}}.")}\n\n${why}`,
    confirmLabel: flMsg('ui.stab.open_ready', { n: ready.length }, "Open the {{n}} with data"),
    onConfirm: () => go(ready),
    secondaryLabel: flMsg('ui.stab.open_all_n', { n: ids.length }, "Open all {{n}}"),
    onSecondary: () => go(ids),
  });
}

function _stabSeedFormulation(ids, level) {
  if (typeof _stabState === 'undefined') return;
  const lvl = (level === 'sample' || level === 'batch') ? level : 'formulation';
  _stabState.level = lvl;
  _stabMarkOtherLevelsStale(lvl);
  _stabState._touched = { [lvl]: true };
  _stabState.formulationIds = Array.isArray(ids) ? ids.slice() : [];
  // A new selection needs a parameter it actually draws (14i): see
  // _stabPickEntryParameter. Callers that pass their own parameter set it after.
  _stabPickEntryParameter();
  _stabPersist();
  _stabPickerScrollTo = _stabState.formulationIds[0] || null;
}

// ---- Pivot into Compare Results, carrying the selection + Date window over
// (Jun, 2026-09-22 — the reverse trip of _tcOpenInStability in
// testing-compare.js). One-directional, lossy on purpose: Compare's
// Project/Status/Control filters have no Stability equivalent to carry FROM.
function _stabDateRangeForCompare() {
  // Stability's 1y/custom have no Compare equivalent; fall back to "all"
  // rather than narrowing to 90d and silently hiding data the window meant
  // to include. _stabDateRangeEff() (not the raw stored preference) so a
  // visit-scoped override (a Needs Attention deep link) travels too.
  return { all: 'all', '30d': '30d', '90d': '90d' }[_stabDateRangeEff()] || 'all';
}
function _stabOpenInCompare() {
  const ids = (_stabState.formulationIds || []).slice();
  if (!ids.length) { if (typeof toast === 'function') toast(flMsg('ui.stab.pick_one_compare', null, "Pick at least one item to open in Compare.")); return; }
  // Compare puts items side by side; with one it opens on "Pick at least 2" and
  // an empty chart (Jun, 2026-09-24: the mirror of the Compare → Stability
  // prompt). Say so first; opening anyway is still a normal path (pick more
  // there), so it stays the primary button.
  if (ids.length === 1 && typeof confirmDataAction === 'function') {
    confirmDataAction({
      title: flMsg('ui.stab.compare_two', null, "Compare needs 2 or more"),
      message: `${flMsg('ui.stab.compare_one_msg', { name: esc(_stabItemName(ids[0])) }, "Compare puts items side by side, and only <strong>{{name}}</strong> is picked here.")}\n\n${flMsg('ui.stab.compare_add_more', { kind: ({ formulation: flMsg('ui.rv.noun_formula', null, "formula"), batch: flMsg('ui.stk.batch_word', null, "batch"), sample: flMsg('ui.aplt.noun_sample', null, "sample") }[_stabLevel()] || flMsg('ui.viz.item_singular', null, "item")) }, "Open Compare with it and pick more there, or add another {{kind}} here first.")}`,
      confirmLabel: flMsg('ui.stab.open_compare', null, "Open Compare"),
      cancelLabel: flMsg('ui.fma.stay_here', null, "Stay here"),
      onConfirm: () => _stabGoCompare(ids),
    });
    return;
  }
  _stabGoCompare(ids);
}
// Stability → Formula Compare (build 28y): what the plotted formulas are MADE of.
// Batch / sample picks roll up to their formulas (two batches of one formula
// compare that formula with itself, so the opener dedupes and asks under 2).
function _stabFormulaIdsOf(ids, level) {
  if (level === 'batch') return ids.map(id => ((db.batches || []).find(b => b.id === id) || {}).formulationId).filter(Boolean);
  if (level === 'sample') return ids.map(id => ((db.samples || []).find(s => s.id === id) || {}).formulationId).filter(Boolean);
  return ids.slice();
}
function _stabOpenRecipes() {
  const ids = (_stabState.formulationIds || []).slice();
  if (!ids.length) { if (typeof toast === 'function') toast(flMsg('ui.fma.pick2_recipes', null, "Pick at least 2 formulas to compare recipes.")); return; }
  if (typeof openFormulaCompareWith === 'function') openFormulaCompareWith(_stabFormulaIdsOf(ids, _stabLevel()));
}
function _stabGoCompare(ids) {
  const mode = _stabLevel() === 'batch' ? 'batches' : _stabLevel() === 'sample' ? 'samples' : 'formulations';
  const dateRange = _stabDateRangeForCompare();
  if (typeof openTestCompareWith !== 'function') return;
  // Carry the parameter on screen: Compare lists every parameter, so it scrolls
  // to and flashes this one (_tcConsumeFocusParam).
  if (typeof _tcFocusParamPending !== 'undefined') _tcFocusParamPending = _stabState.parameter || null;
  openTestCompareWith(mode, ids);
  // openTestCompareWith resets Compare's own filters to defaults on a fresh
  // seed (same "a derived pick always wins over a stale filter" rule); apply
  // the carried-over Date window after, so it isn't wiped by that reset.
  if (typeof _testCompareFilters !== 'undefined') {
    _testCompareFilters.dateRange = dateRange;
    if (typeof _testCompareRefreshPage === 'function') _testCompareRefreshPage();
  }
}

// Deep-link from a detail-view trend sparkline into the full Stability View,
// scoped to ONE entity (a formulation OR a sample) and pre-selected to ONE
// parameter — so a compact sparkline becomes a zoomable, overlay-rich chart
// (spec band, control limits, elapsed / log axes, drift table, and the
// by-condition split) without cluttering the detail view itself. by-condition
// is auto-enabled when this entity's readings carry storage conditions.
// Click/keyboard handler for the trend sparkline — reads the entity + parameter
// from the element's data-* attributes (set HTML-safely) and opens the view.
function perfOpenTrendFromEl(el) {
  if (!el) return;
  perfOpenTrend(el.getAttribute('data-tl-level'), el.getAttribute('data-tl-id'), el.getAttribute('data-tl-param'));
}

function perfOpenTrend(level, entityId, parameter, opts) {
  if (typeof _stabState === 'undefined' || !entityId) return;
  // Opened for a spec risk (Needs Attention): show the band, or the breach has
  // nothing to be measured against.
  _stabSpecForced = !!(opts && opts.spec);
  const lvl = (level === 'sample' || level === 'batch') ? level : 'formulation';
  _stabState.level = lvl;
  _stabMarkOtherLevelsStale(lvl);
  _stabState._touched = { [lvl]: true };
  _stabState.formulationIds = [entityId];   // active-level ids live in this field
  _stabPickerScrollTo = entityId;   // scroll the (possibly long) picker to it on next render
  if (parameter) _stabState.parameter = parameter;
  else _stabPickEntryParameter();
  // A persisted "last 90 d" from another task would open this deep link on an
  // empty or truncated chart (see _stabDateForced). Widen for the visit only
  // when the window hides EVERYTHING; a window that still contains some of the
  // series is left alone, since narrowing on purpose is a legitimate thing to
  // have done.
  _stabDateForced = false;
  try {
    if (_stabState.dateRange !== 'all') {
      const _all = (typeof _stabDataForItem === 'function') ? (_stabDataForItem(entityId, _stabState.parameter).points || []) : [];
      const _in = (typeof _stabFilteredDataFor === 'function') ? (_stabFilteredDataFor(entityId).points || []) : _all;
      if (_all.length && !_in.length) {
        _stabDateForced = true;
        if (typeof toast === 'function') toast(flMsg('ui.stab.all_dates_empty', { win: _stabDateRangeLabel(), n: _all.length }, "Showing all dates: the \"{{win}}\" window has none of this series' {{n}} readings."));
      }
    }
  } catch (_) {}
  // Auto-split by condition when the data has any (25 °C vs 40 °C etc.).
  try {
    const pts = (typeof _stabDataForItem === 'function') ? (_stabDataForItem(entityId, parameter).points || []) : [];
    if (pts.some(p => p.cond && p.cond.trim()) && typeof _stabSetPref === 'function') _stabSetPref('trend', 'byCondition', true);
  } catch (_) {}
  if (typeof _stabPersist === 'function') _stabPersist();
  if (typeof navigate === 'function') navigate('stability');
}

// ---- Routed entry point --------------------------------------------

function renderStability() {
  document.getElementById('page-title').textContent = flMsg('ui.stab.title', null, "Stability & Trends");
  // Re-apply dark mode body class from stored preference. This view
  // hosts the dark toggle in its topbar, so it's safe (and consistent
  // with Compare) to honor _testDarkMode here. renderTesting() and
  // renderTestDetail() strip the class so they're always light.
  if (typeof _testDarkMode !== 'undefined') {
    document.body.classList.toggle('testing-dark', !!_testDarkMode);
  }
  document.getElementById('topbar-actions').innerHTML = _stabTopbarHtml();

  const forms = _stabItemOptions();
  if (!forms.length) {
    // Formulation level is the universal fallback — if even it is empty there's
    // simply no test data yet. (Sample/Batch levels can't dead-end here: the
    // level toggle guards against switching into an empty level.)
    const noun = _stabItemNoun(true);
    document.getElementById('content').innerHTML = `
      <div class="card" style="margin-top:16px;padding:30px;text-align:center;color:var(--dk-muted, #64748b)">
        <div style="margin-bottom:10px"><img src="icns-svg/menu-bar/sine-wave.svg?v=6b4bf12c00" alt="" style="width:32px;height:32px;object-fit:contain;opacity:0.7"></div>
        <strong style="color:var(--dk-text, #0f172a)">${flMsg('ui.stab.no_eligible', { noun: esc(noun) }, "No eligible {{noun}} yet")}</strong>
        <div style="margin-top:6px;font-size:13px">${flMsg('ui.stab.need_two_reports', { noun: esc(_stabItemNoun(false)) }, "Need at least one {{noun}} with 2+ test reports to build a stability view. Log a few tests first.")}</div>
        <button class="btn btn-secondary btn-sm" onclick="navigate('testing')" style="margin-top:16px" title="${flMsg('ui.stab.go_tests_tip', null, "Go to the Test Reports list to log tests")}">${flMsg('ui.stab.go_tests', null, "≣ Go to Test Reports")}</button>
      </div>`;
    return;
  }

  // Drop stale selection ids (level switch / data change)
  const validIds = new Set(forms.map(f => f.id));
  _stabState.formulationIds = _stabState.formulationIds.filter(id => validIds.has(id));
  // Auto-pick a sensible default (top item) ONLY the first time a level is
  // visited. Once the user has picked or explicitly Cleared at this level,
  // respect their selection — including an empty one — so Clear sticks.
  if (!_stabState.formulationIds.length && !(_stabState._touched || {})[_stabLevel()]) {
    _stabState.formulationIds = [forms[0].id];
  }
  // If parameter doesn't exist for current selection, pick first available
  _stabEnsureValidParameter();
  _stabPersist();

  document.getElementById('content').innerHTML = _stabPageHtml();
  requestAnimationFrame(() => _stabMountViz());
}

// The test reports behind the chart on screen: the selected items × the
// chosen parameter, inside the active date range — exactly the points the
// plot draws (each point carries its report id). Empty when nothing is picked.
function _stabReportUids() {
  const ids = new Set();
  (_stabState.formulationIds || []).forEach(fid => {
    if (!_stabState.parameter) return;
    let d = null;
    try { d = _stabFilteredDataFor(fid); } catch (_) { d = null; }
    ((d && d.points) || []).forEach(pt => { if (pt && pt.testId) ids.add(pt.testId); });
  });
  const byId = new Map((db.testResults || []).map(t => [t.id, t]));
  return [...ids].map(id => (byId.get(id) || {}).uid).filter(Boolean);
}
// Open the Test Reports list scoped to those reports (uid-membership search, so
// the list can be sorted / compared / column-configured from there). Replaces
// the old unscoped "≣ Test Reports" pill — a pre-Back-button way home that
// dropped the very filter you came in with.
function _stabOpenReports() {
  const uids = _stabReportUids();
  if (!uids.length) { if (typeof toast === 'function') toast(flMsg('ui.stab.no_reports_to_open', null, "Pick an item and a parameter first — the chart has no reports to open yet.")); return; }
  if (typeof openRecordsInList === 'function') openRecordsInList('test', uids);
  else navigate('testing');
}
// ---- Saved views (js/saved-views.js; SV2) ----
// A view is the analysis: what's picked (level + ids), the parameter, the date window, the chart settings and
// the plot. Collapsed panels and the picker width stay this device's. Re-applied like a hand-off (seed, then
// the rest), and the plot type through the engine once it has mounted.
const _STAB_SV_ENUMS = { level: ['formulation', 'sample', 'batch'], dateRange: ['all', '30d', '90d', '1y', 'custom'], smoothing: ['none', 'ma3', 'ma5'],
  reduceTS: ['final', 'initial', 'peak', 'auc'], reduceDist: ['D50', 'D90', 'peak-bin', 'mean-bins'] };
function _stabSvCapture() {
  const st = _stabState, out = { level: _stabLevel(), formulationIds: (st.formulationIds || []).slice(), parameter: st.parameter || '',
    dateRange: st.dateRange || 'all', dateFrom: st.dateFrom || '', dateTo: st.dateTo || '' };
  _STAB_SYNC_FIELDS.forEach(k => { if (st[k] !== undefined) out[k] = JSON.parse(JSON.stringify(st[k])); });
  try { const v = typeof vizEngine !== 'undefined' && vizEngine.getState ? vizEngine.getState() : null; if (v && v.type) out.plotType = v.type; } catch (_) {}
  return out;
}
// Only what Stability knows, in the shape it expects (a shared view is someone else's).
function _stabSvApply(sv, shared) {
  const v = sv || {}, st = _stabState;
  const lvl = _STAB_SV_ENUMS.level.includes(v.level) ? v.level : 'formulation';
  const pool = lvl === 'sample' ? db.samples : lvl === 'batch' ? db.batches : db.formulations;
  const live = new Set((pool || []).map(x => x.id));
  const ids = (Array.isArray(v.formulationIds) ? v.formulationIds : []).filter(id => typeof id === 'string' && live.has(id));
  _stabSeedFormulation(ids, lvl);
  if (typeof v.parameter === 'string' && v.parameter) st.parameter = v.parameter;
  ['dateRange', 'smoothing', 'reduceTS', 'reduceDist'].forEach(k => { if (_STAB_SV_ENUMS[k].includes(v[k])) st[k] = v[k]; });
  ['dateFrom', 'dateTo'].forEach(k => { st[k] = /^\d{4}-\d{2}-\d{2}$/.test(v[k] || '') ? v[k] : ''; });
  if (st.dateRange === 'custom' && !(st.dateFrom && st.dateTo)) st.dateRange = 'all';
  ['showSpec', 'showControl', 'showTrend'].forEach(k => { if (typeof v[k] === 'boolean') st[k] = v[k]; });
  // Plot settings: each known key of each known plot, when the type matches.
  if (v.plotPrefs && typeof v.plotPrefs === 'object') {
    Object.keys(st.plotPrefs || {}).forEach(pid => {
      const cur = st.plotPrefs[pid], inc = v.plotPrefs[pid];
      if (!cur || !inc || typeof inc !== 'object') return;
      Object.keys(cur).forEach(k => {
        const a = cur[k], b = inc[k];
        // A segment button stores its value as text ("90"), a default is a number (0): the same setting, so it applies
        // (Jun, 13 Nov: the drift table's +90d never came back as shared, and "your screen differs" never cleared).
        const num = (x) => typeof x === 'number' || (typeof x === 'string' && /^-?\d+(\.\d+)?$/.test(x));
        if (b === undefined || Array.isArray(a) !== Array.isArray(b) || (typeof a !== typeof b && !(num(a) && num(b)))) return;
        cur[k] = JSON.parse(JSON.stringify(b));
      });
    });
  }
  _stabPersist();
  if (typeof currentView !== 'undefined' && currentView === 'stability') renderStability(); else navigate('stability');
  const type = v.plotType;
  if (typeof type === 'string' && type) {
    // After the engine mounts (one frame for the page, one for the chart); a plot this tier can't show is skipped.
    const tries = [120, 400];
    const pick = () => { try {
      const cur = vizEngine.getState();
      if (!cur || cur.type === type) return true;
      const p = (typeof _vizVisiblePlots === 'function' ? _vizVisiblePlots() : []).find(x => x.id === type);
      if (p && !(typeof _vizPlotLocked === 'function' && _vizPlotLocked(p))) { _vizSelectPlot(type); return true; }
    } catch (_) {} return false; };
    tries.forEach(ms => setTimeout(pick, ms));
  }
}
if (typeof flSvRegister === 'function') flSvRegister('stability', {
  label: 'Stability', field: 'state',
  saveSub: flMsg('ui.stab.save_sub', null, "Picks, parameter, dates and plot"),
  mine: () => { db.analyzeViews ||= {}; return (db.analyzeViews.stability ||= []); },
  setMine: (list) => { db.analyzeViews ||= {}; db.analyzeViews.stability = list; },
  capture: () => {
    if (!(_stabState.formulationIds || []).length) { toast(flMsg('ui.stab.pick_one_save', null, "Pick at least one item first: a view keeps what you're looking at.")); return null; }
    return _stabSvCapture();
  },
  apply: (sv, o) => _stabSvApply(sv, o.shared),
  ids: (sv) => sv.formulationIds || [],
  sub: (sv) => { const n = (sv.formulationIds || []).length; return [sv.parameter, `${n} ${sv.level || 'formulation'}${n === 1 ? '' : 's'}`].filter(Boolean).join(' · '); },
  suggest: (sv) => {
    const pool = sv.level === 'sample' ? db.samples : sv.level === 'batch' ? db.batches : db.formulations;
    const byId = new Map((pool || []).map(x => [x.id, x]));
    // Whole words only (no "…"): the picks side by side when they fit, else the first ones + N.
    const { names, tail } = flSvPickNames(flSvOpenIds(sv.formulationIds || []).map(id => byId.get(id)).filter(Boolean).map(x => x.name || x.uid || ''));   // open records only (SV3)
    const first = names.length ? flSvListNames(names, 40, ' & ') + (tail ? ` (${tail})` : '') : '', more = '';
    const win = { '30d': flMsg('ui.date.last_30d', null, "Last 30 days"), '90d': flMsg('ui.test.last_90d', null, "Last 90 days"), '1y': flMsg('ui.stab.last_year', null, "last year") }[sv.dateRange] || (sv.dateRange === 'custom' && sv.dateFrom ? `${sv.dateFrom} to ${sv.dateTo}` : '');
    const plot = { trend: flMsg('ui.stab.plot_trend_lc', null, "trend"), control: flMsg('ui.stab.control_chart_lc', null, "control chart"), histogram: flMsg('ui.stab.distribution', null, "distribution"), drift: flMsg('ui.stab.drift_lc', null, "drift"), shelf: flMsg('ui.stab.shelf_life_lc', null, "shelf life"), arrhenius: flMsg('ui.stab.plot_arrhenius', null, "Arrhenius"), timepoints: flMsg('ui.stab.time_points_lc', null, "time points") }[sv.plotType] || '';
    const P = sv.parameter || 'Stability', out = [];
    if (first) out.push(`${P} — ${first}${more}`);
    if (first && plot) out.push(`${first}${more}: ${P} ${plot}`);
    if (win) out.push(`${P}, ${win}${first ? ` — ${first}${more}` : ''}`);
    out.push(flMsg('ui.stab.p_over_time', { p: P }, "{{p}} over time"));
    return out;
  },
  summary: (sv) => {
    const n = (sv.formulationIds || []).length;
    const win = { all: flMsg('ui.ta.all_dates', null, "All dates"), '30d': flMsg('ui.date.last_30d', null, "Last 30 days"), '90d': flMsg('ui.test.last_90d', null, "Last 90 days"), '1y': flMsg('ui.stab.last_year_cap', null, "Last year") }[sv.dateRange] || flMsg('ui.stab.date_span', { from: sv.dateFrom || '…', to: sv.dateTo || '…' }, "{{from}} to {{to}}");
    return [[flMsg('ui.col.items', null, "Items"), `${n} ${sv.level || 'formulation'}${n === 1 ? '' : 's'}`], [flMsg('ui.col.parameter', null, "Parameter"), sv.parameter || flMsg('ui.stab.not_set', null, "(not set)")], [flMsg('ui.stab.dates_word', null, "Dates"), win],
      [flMsg('ui.stab.chart_word', null, "Chart"), [sv.plotType, sv.showSpec ? flMsg('ui.stab.spec_band', null, "spec band") : '', sv.showTrend ? flMsg('ui.stab.trend_line', null, "trend line") : '', sv.smoothing && sv.smoothing !== 'none' ? sv.smoothing : ''].filter(Boolean).join(' · ') || flMsg('ui.stab.as_now', null, "As now")]];
  },
});

// The page's ⓘ: each mark drawn as the chart draws it, beside what it means (Jun, 24 Dec: "more compact and add real
// dots examples"). Same colors as _stabDotColors and the limit lines in _stabRenderTrend.
function _stabMarkSvg(name, inner) {
  return `<svg width="22" height="12" viewBox="0 0 22 12" role="img" aria-label="${name}">${inner}</svg>`;
}
function _stabKeyRows() {
  const c = _stabColor(0);
  const dot = (attrs) => `<path d="M1 6H21" stroke="${c}" stroke-width="2"/><circle cx="11" cy="6" r="4" ${attrs}/>`;
  const line = (color, dash) => `<path d="M1 6H21" stroke="${color}" stroke-width="2" stroke-dasharray="${dash}"/>`;
  const surf = 'var(--dk-blue-bg, #eff6ff)';
  return [
    [_stabMarkSvg('Dot', `${dot(`fill="${surf}"`)}<circle cx="11" cy="6" r="4" fill="${_stabAlpha(c, 0.15)}" stroke="${c}"/>`), flMsg('ui.stab.legend_avg', null, "One test date, its readings averaged")],
    [_stabMarkSvg(flMsg('ui.stab.mark_red_dot', null, "Red dot"), dot('fill="#dc2626"')), flMsg('ui.test.out_of_spec_label', null, "Out of spec")],
    [_stabMarkSvg(flMsg('ui.stab.mark_orange_ring', null, "Orange ring"), dot(`fill="${surf}" stroke="#d97706" stroke-width="2.5"`)), flMsg('ui.stab.legend_doubt', null, "In doubt: failed or out-of-service instrument")],
    [_stabMarkSvg(flMsg('ui.stab.mark_triangle', null, "Triangle"), `<path d="M1 6H21" stroke="${c}" stroke-width="2"/><path d="M11 0.5L16.5 10.5H5.5Z" fill="${c}"/>`), flMsg('ui.stab.legend_batches', null, "Averages 2 or more batches")],
    [_stabMarkSvg(flMsg('ui.stab.mark_red_dash', null, "Red dashed line"), line('#dc2626', '4 3')), flMsg('ui.viz.spec_limits', null, "Spec limits")],
    [_stabMarkSvg(flMsg('ui.stab.mark_purple_dot', null, "Purple dotted line"), line('#8b5cf6', '2 2.5')), flMsg('ui.stab.control_limits', null, "Control limits")],
  ];
}
function _stabTopbarHtml() {
  const n = _stabReportUids().length;
  return `
    ${flInfoKeyBtnHtml('About Stability & Trends', _stabKeyRows(), '', true)}
    ${flOpenInHtml('stab-open-dd', [
      `<div id="stab-open-picks">${_stabOpenPicksItem()}</div>`,
      flMenuItemHtml({ onclick: '_stabOpenReports()', label: flMsg('ui.rpt.col_test_reports', null, "Test reports"), sep: true, tag: `<span id="stab-open-reports-n">${n || ''}</span>`, sub: n ? flMsg('ui.stab.open_reports_sub', null, "The reports behind this chart, in the Test Reports list") : flMsg('ui.stab.pick_item_param', null, "Pick an item and a parameter first") }),
      flMenuItemHtml({ onclick: '_stabOpenInCompare()', label: 'Compare Results', sep: true, sub: `${flMsg('ui.stab.compare_sub', { noun: esc(_stabItemNoun(true)) }, "These {{noun}} side by side")}` }),
      flMenuItemHtml({ onclick: '_stabOpenRecipes()', label: 'Formula Compare', sep: true, sub: _stabLevel() === 'formulation' ? flMsg('ui.stab.their_recipes', null, "Their recipes side by side") : flMsg('ui.stab.recipes_behind', { noun: esc(_stabItemNoun(true)) }, "The recipes behind these {{noun}}, side by side") }),
    ].join(''), flMsg('ui.stab.picks_other_view', null, "These picks in another view: their own pages, their reports, Compare Results, or their recipes"))}
    ${typeof flSvTriggerHtml === 'function' ? flSvTriggerHtml('stability', { tip: flMsg('ui.stab.save_view_tip', null, "Save these picks, parameter, dates and chart under a name, load one, or share it with the workspace") }) : ''}
    <button type="button" class="btn btn-secondary btn-sm" aria-haspopup="true" aria-expanded="false" onclick="flMenuToggle('stab-export-dd', event)"><img class="dl-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt="">${flMsg('ui.find.export', null, "Export")}<span class="fl-dd-chev fl-menu-chev" aria-hidden="true"></span></button>
    <div id="stab-export-dd" class="fl-menu tc-dropdown">
      ${flMenuItemHtml({ onclick: '_stabExportPNG()', icon: '<img class="emoji-icon-sm" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> ', label: 'PNG', pro: ((typeof hasFeature === 'function') && !hasFeature('analyze.export')) ? flMsg('ui.stab.png_pro', null, "Chart image export is a Pro feature — the chart is free") : false })}
      ${flMenuItemHtml({ onclick: '_stabBrandedReport()', icon: '<img class="emoji-icon-sm" src="icns-svg/actions/report.svg?v=2a4ccf44a0" alt=""> ', label: flMsg('ui.stab.branded_report', null, "Branded report"), tag: 'PDF', sep: true, pro: (typeof hasFeature === 'function' && !hasFeature('export.brandedReport')) ? flMsg('ui.ta.export_report_pro', null, "A branded report is a Pro feature. Print / PDF is free") : false, sub: flMsg('ui.stab.branded_sub', null, "Your logo, the picks, insights and chart") })}
      ${flMenuItemHtml({ onclick: '_stabExportPDF()', icon: '<img class="emoji-icon-sm" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> ', label: flMsg('ui.ppiv.print_btn', null, "Print / PDF"), sep: true })}
      ${flMenuItemHtml({ onclick: '_stabExportCSV()', icon: '<img class="emoji-icon-sm" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt=""> ', label: 'CSV', sep: true, pro: ((typeof hasFeature === 'function') && !hasFeature('analyze.export')) ? flMsg('ui.stab.csv_pro', null, "CSV export is a Pro feature. The chart is free") : false })}
    </div>
    ${(typeof hasFeature !== 'function' || hasFeature('ai.analysis'))
      ? `<button class="btn btn-ai btn-sm" onclick="_stabAskAI()" aria-label="Ask AI" data-tip="Ask AI">✦<span class="tb-cta-label">&nbsp;${flMsg('ui.ai.ask', null, "Ask AI")}</span></button>`
      : `<button class="btn btn-ai btn-sm" onclick="proUpsell('ai.analysis')" data-tip="AI trend interpretation is a Pro feature">${flMsg('ui.ai.ask', null, "Ask AI")} <span class="fl-pro" aria-hidden="true"></span></button>`}
  `;
}

function _stabAskAI() {
  if (typeof hasFeature === 'function' && !hasFeature('ai.analysis')) { if (typeof proUpsell === 'function') proUpsell('ai.analysis'); return; }
  if (typeof getGeminiKey === 'function' && !getGeminiKey()) {
    if (typeof promptGeminiKey === 'function') promptGeminiKey();
    else if (typeof toast === 'function') toast(flMsg('ui.stab.ai_key_toast', null, "Set an AI key first. Open the AI assistant and click the settings icon."));
    return;
  }
  const param = _stabState.parameter;
  if (!param || !_stabState.formulationIds?.length) { if (typeof toast === 'function') toast(flMsg('ui.stab.ai_select_toast', null, "Select a parameter and formula first.")); return; }

  const fmtN = (v) => (v == null || !Number.isFinite(v)) ? '—' : Number(v).toPrecision(4).replace(/\.?0+$/, '');
  const nounCap = _stabItemNoun(false).replace(/^./, c => c.toUpperCase());
  const splitCond = _stabByConditionEff();
  const sections = [];
  // A ranked scale or text parameter (13s): its points are grades / values per
  // test date and condition, not numbers — "not enough data" was all Ask AI said.
  const _gk = (typeof _stabGradedKind === 'function') ? _stabGradedKind() : null;
  if (_gk) {
    _stabState.formulationIds.forEach(fid => {
      const g = (typeof _stabGradedForItem === 'function') ? _stabGradedForItem(fid) : null;
      if (!g || !(g.points || []).length) return;
      const byC = new Map();
      g.points.forEach(p => { const k = p.cond || ''; if (!byC.has(k)) byC.set(k, []); byC.get(k).push(p); });
      [...byC.keys()].sort((x, y) => ((x ? 1 : 0) - (y ? 1 : 0)) || x.localeCompare(y)).forEach(k => {
        const pts = byC.get(k);
        const name = `${_stabItemName(fid)}${k ? ' · ' + k : ''}`;
        const lines = [flMsg('ui.stab.ai_lines_head', { noun: nounCap, name, n: pts.length }, "{{noun}}: \"{{name}}\" — {{n}} test dates")];
        lines.push(`  ${flMsg('ui.stab.ai_by_date', { what: _gk === 'ordinal' ? flMsg('ui.stab.grades', null, "Grades") : flMsg('ui.stab.values', null, "Values"), list: pts.map(p => `${p.day} ${p.label}${p.n > 1 ? flMsg('ui.stab.ai_readings', { n: p.n }, "({{n}} readings)") : ''}${p.pf === 'fail' ? ' ' + flMsg('ui.rpt.flag_fail', null, "FAIL") : p.pf === 'pass' ? ' ' + flMsg('ui.stab.pass_lc', null, "pass") : ''}`).join(', ') }, "{{what}} by date: {{list}}")}`);
        const ff = pts.find(p => p.pf === 'fail');
        if (ff) lines.push(`  ${flMsg('ui.stab.ai_first_fail', { day: ff.day, label: ff.label }, "First failing date: {{day}} ({{label}})")}`);
        if (_gk === 'ordinal') {
          const rk = pts.filter(p => Number.isFinite(p.rank));
          if (rk.length >= 2) { const d = rk[rk.length - 1].rank - rk[0].rank; lines.push(`  ${flMsg('ui.stab.ai_scale_change', { from: rk[0].label, to: rk[rk.length - 1].label, d, step: flMsg('ui.stab.step_word', null, "steps") }, "Change on the scale: {{from}} → {{to}} ({{d}} {{step}})")}`); }
          if (g.spec && g.spec.floorLabel) lines.push(`  ${flMsg('ui.stab.ai_spec_floor', { label: g.spec.floorLabel, latest: pts[pts.length - 1].pf === 'fail' ? flMsg('ui.stab.fails_cap', null, "FAILS") : flMsg('ui.stab.passes', null, "passes") }, "Spec: at least {{label}}; latest {{latest}}")}`);
        } else if (g.spec && g.spec.required != null) lines.push(`  Spec: = ${g.spec.required}; latest ${pts[pts.length - 1].pf === 'fail' ? 'FAILS' : 'passes'}`);
        sections.push(lines.join('\n'));
      });
    });
  }
  if (!_gk) _stabState.formulationIds.forEach(fid => {
    const itemName = _stabItemName(fid);
    const data = _stabFilteredDataFor(fid);
    if (!(data.points || []).length) return;
    // Match the chart: when "By condition" is on, analyze each storage
    // condition as its own series (25 °C vs 40 °C) rather than a pooled trend.
    const useSplit = splitCond && data.points.some(p => p.cond && p.cond.trim());
    const groups = [];
    if (!useSplit) groups.push({ name: itemName, points: data.points });
    else {
      const byC = new Map();
      data.points.forEach(p => { const k = (p.cond && p.cond.trim()) ? p.cond.trim() : flMsg('ui.find.cond_none', null, "(no condition)"); if (!byC.has(k)) byC.set(k, []); byC.get(k).push(p); });
      [...byC.keys()].sort().forEach(k => groups.push({ name: _stabArmName(itemName, k, byC.size), points: byC.get(k) }));
    }
    groups.forEach(g => {
      const pts = g.points;
      if (pts.length < 2) return;
      const fname = g.name;
      const ys = pts.map(p => p.value);
      const dates = pts.map(p => new Date(p.date).toISOString().slice(0, 10));
      const cc = _stabIChart(ys);
      const oocs = cc ? (cc.rules || []).map((hits, i) => hits.length ? `${dates[i]}(${hits.map(h => (_STAB_NELSON[h.r] || {}).code || h.r).join('+')})` : '').filter(Boolean) : [];
      // Drift on real elapsed months (not point order), matching the view.
      const _t0 = new Date(pts[0].date).getTime();
      const days = pts.length > 1 ? (new Date(pts[pts.length - 1].date).getTime() - _t0) / 86400000 : 0;
      const nDays = new Set(pts.map(p => new Date(p.date).toISOString().slice(0, 10))).size;
      const drift = (typeof _stabOLS === 'function' && days > 0 && nDays >= 3) ? _stabOLS(pts.map(p => (new Date(p.date).getTime() - _t0) / 86400000 / 30.4375), ys) : null;
      const perMonth = drift ? drift.slope : null;
      const unit = data.unit ? ` ${data.unit}` : '';
      let lines = [`${nounCap}: "${fname}" — ${pts.length} pts, ${dates[0]} to ${dates[dates.length - 1]}`];
      lines.push(`  Values: ${ys.map(fmtN).join(', ')}${unit}`);
      if (cc) lines.push(`  I-chart: mean=${fmtN(cc.mean)}, UCL=${fmtN(cc.ucl)}, LCL=${fmtN(cc.lcl)}, σ=${fmtN(cc.sigma)}${unit}`);
      if (cc) { const mr = _stabMR(ys), big = mr.over.map((o, i) => o ? `${dates[i]}(${fmtN(mr.mr[i])})` : '').filter(Boolean);
        lines.push(`  Moving range: MR̄=${fmtN(mr.bar)}, UCL=${fmtN(mr.ucl)}${unit} (σ = MR̄ ÷ 1.128); jumps above it: ${big.length ? big.join(', ') : 'none'}`); }
      if (oocs.length) lines.push(`  OOC signals: ${oocs.join(', ')}`);
      else if (cc) lines.push(`  OOC signals: none`);
      if (perMonth != null && drift.r2 > 0.1) lines.push(`  Drift: ${perMonth > 0 ? '+' : ''}${fmtN(perMonth)}${unit}/month (R²=${drift.r2.toFixed(2)})`);
      if (data.spec?.min != null || data.spec?.max != null) {
        const last = ys[ys.length - 1];
        const specStr = [data.spec.min != null ? `min=${fmtN(data.spec.min)}` : '', data.spec.max != null ? `max=${fmtN(data.spec.max)}` : ''].filter(Boolean).join(', ');
        const inSpec = (data.spec.min == null || last >= data.spec.min) && (data.spec.max == null || last <= data.spec.max);
        lines.push(`  ${flMsg('ui.stab.ai_spec_latest', { spec: specStr, unit, status: inSpec ? flMsg('ui.stab.in_spec', null, "in spec") : flMsg('ui.rpt.flag_out_of_spec', null, "OUT OF SPEC") }, "Spec ({{spec}}){{unit}}: latest value {{status}}")}`);
      }
      if (data.specVaries) {
        const ls = data.latestSpec, last = ys[ys.length - 1];
        const inL = ls ? ((ls.min == null || last >= ls.min) && (ls.max == null || last <= ls.max)) : null;
        lines.push(`  ${flMsg('ui.stab.ai_specs_vary', { list: data.specVaries.map(v => `${v.labels.join(' / ')} ${_stabSpecRangeText(v)} ${flMsg('ui.stab.ai_readings', { n: v.n }, "({{n}} readings)")}`).join('; '), tail: inL == null ? '' : flMsg('ui.stab.ai_own_panel', { status: inL ? flMsg('ui.stab.in_spec', null, "in spec") : flMsg('ui.rpt.flag_out_of_spec', null, "OUT OF SPEC") }, " Latest value {{status}} against its own panel's spec.") }, "Specs differ by panel (no single band; each reading is judged by its own): {{list}}.{{tail}}")}`);
      }
      // Shelf-life projection (ICH-style): trend extrapolated to the spec.
      const sl = (typeof _stabShelfLife === 'function') ? _stabShelfLife(pts, data.spec, data.unit) : null;
      // Same verdict rule the app shows (stabShelfLifeAssess), months from T₀.
      const tgt = stabTargetShelfLife(_stabItemFormulaId(fid));
      const as = sl ? stabShelfLifeAssess(sl, tgt) : null;
      if (as) {
        const ci = as.ciTotal != null ? `, 95% CI ~${_stabFmtMonths(as.ciTotal)} (conservative/ICH)` : '';
        const vs = as.verdict ? flMsg('ui.stab.ai_vs_target', { verdict: as.verdict.toUpperCase(), target: _stabFmtMonths(as.target), src: as.targetSource === 'workspace' ? flMsg('ui.stab.workspace_default', null, "(workspace default)") : '' }, " → {{verdict}} vs target shelf life {{target}}{{src}}") : flMsg('ui.stab.ai_no_target', null, " (no target shelf life set)");
        lines.push(`  ${flMsg('ui.stab.ai_projected', { point: _stabFmtMonths(as.pointTotal), edge: sl.edge, ci, rem: _stabFmtMonths(sl.remainingMonths), r2: sl.r2.toFixed(2), vs, overdue: as.overdue ? flMsg('ui.stab.ai_overdue', { date: as.crossDate }, " OVERDUE: the projected crossing (~{{date}}) is already past today — the sample is probably out of spec now; recommend a re-test.") : '' }, "Projected shelf life: ~{{point}} from T0 to the {{edge}} spec (point estimate){{ci}}; ~{{rem}} after the last test; R²={{r2}}, linear extrapolation{{vs}}.{{overdue}}")}`);
      } else if (data.spec && (data.spec.min != null || data.spec.max != null)) {
        const why = stabShelfLifeWhyNot(pts, data.spec, tgt);
        if (why) lines.push(`  ${flMsg('ui.stab.ai_no_projection', { why }, "No shelf-life projection: {{why}}.")}`);
      }
      sections.push(lines.join('\n'));
    });
  });

  if (!sections.length) { if (typeof toast === 'function') toast(_gk ? flMsg('ui.stab.ai_no_dated', null, "No dated readings of this parameter to send to AI.") : flMsg('ui.stab.ai_not_enough', null, "Not enough data to send to AI (need ≥ 2 points).")); return; }

  const splitNote = splitCond ? flMsg('ui.stab.ai_split_note', null, " Series are split by storage condition where captured (e.g. 25 °C vs 40 °C accelerated).") : '';
  // The chart on screen sets the question: Arrhenius, Time points and All parameters have their own lines in the
  // Current screen section, and asking those about OOC signals missed the point.
  const _plot = (typeof _vizState !== 'undefined' && _vizState && _vizState.type) || 'trend';
  const _plotAsk = {
    arrhenius: 'I have the Arrhenius chart open. Using the Arrhenius predictions in the Current screen section: (1) say what each item\'s predicted shelf life at the chosen temperature is and how sure it is (the 95% CI, how many temperatures it rests on); (2) say whether each meets its target; (3) compare with the real-time projection where there is one; (4) recommend what to test or do next. Be concise and practical.',
    timepoints: 'I have the Time points chart open. Using the time points in the Current screen section: (1) say which pulls are overdue or due soon, and for which item and condition; (2) point out any missed or skipped time point; (3) say what the readings so far suggest for the next pull. Be concise and practical.',
    allparams: 'I have All parameters open. Using the Current screen section: (1) name the parameter that limits shelf life and when it is projected to cross its spec; (2) list any parameter out of spec now or with out-of-control points; (3) recommend what to watch or do next. Be concise and practical.',
  }[_plot];
  const prompt =
    `${flMsg('ui.stab.ai_prompt_head_pre', null, "I'm reviewing a Stability & Trends chart in")} TTLab${flMsg('ui.stab.ai_prompt_head_tail', { param, n: sections.length, level: _stabLevel(), splitNote }, ' for the parameter \"{{param}}\" across {{n}} series at the {{level}} level.{{splitNote}}\n\n')}` +
    sections.join('\n\n') + '\n\n' +
    ((_plotAsk && !_gk) ? _plotAsk : _gk ? flMsg('ui.stab.ai_prompt_nonnum', { kind: _gk === 'ordinal' ? flMsg('ui.stab.ai_ranked_scale', null, "ranked scale (grades in order; a date with several readings is their middle grade)") : flMsg('ui.stab.ai_text_result', null, "text result (a date with several differing readings is the most frequent value, a tie going to a failing one)") }, "This is a {{kind}} — there are no numbers, control limits or drift %. Please: (1) describe how it changed over time in each series; (2) compare the storage conditions (how much sooner the accelerated one fails, if it does); (3) say when it first failed and whether the latest result passes; (4) recommend what to investigate or do next. Be concise and practical.") :
    `Please: (1) explain any OOC (out-of-control) signals in plain language — what they mean statistically and what likely caused them; (2) assess whether any drift is meaningful or within natural variation; (3) compare stability across the series, including across storage conditions if split (e.g. how much faster the accelerated condition degrades); (4) flag any spec-edge risk and interpret the projected shelf life — note the 95% CI figure is the conservative ICH-style estimate (where the confidence bound crosses spec), the point estimate is the central projection; (5) recommend what to investigate or do next. Be concise and practical.`);

  if (typeof openAiDrawer === 'function') openAiDrawer();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const inp = document.getElementById('gemini-input');
    if (!inp) { if (typeof toast === 'function') toast(flMsg('ui.stab.ai_unavailable', null, "AI assistant unavailable.")); return; }
    inp.value = prompt;
    if (typeof handleGeminiSearch === 'function') handleGeminiSearch();
  }));
}

// ---- Viz engine adapter --------------------------------------------
// Stability has its OWN 4 plots (Trend with control overlays, I-chart,
// Histogram with mean/median lines, Drift table). They don't fit the
// generic items × params cellGrid shape because Stability is single-
// parameter, multi-formulation, time-series — so we pass [] for the
// stock plot list and provide 4 customPlots.
//
// The plot render functions reuse the engine's helpers (color palette,
// chart axis colors, dark-mode awareness, etc.) via vizEngine.helpers
// so they look + behave consistently with Compare's stock plots.

function _stabBuildAdapter() {
  const selectedFormulations = () => {
    return (_stabItemOptions() || [])
      .filter(f => _stabState.formulationIds.includes(f.id))
      .map(f => ({
        id: f.id,
        label: f.name,
        sub1: f.sub || '',   // formula name for sample/batch levels; blank for formulation
        sub2: `${f.testCount} test${f.testCount === 1 ? '' : 's'}`,
        tests: [], // stability plots don't need the .tests grid (they use getTimeSeries)
      }));
  };
  return {
    stateKey:  'stability',
    onPlotChange: () => { if (typeof _stabRefreshInsights === 'function') _stabRefreshInsights(); },
    modeLabel: 'Stability',
    modeColor: '#2563eb',
    itemNoun:  _stabItemNoun(true),
    minItems:  1, // Stability is valid with a single item
    plots:     [], // disable all 14 stock plots — Stability supplies its own
    customPlots: _STAB_CUSTOM_PLOTS,

    // Spec band / Control limits / Trend line used to sit in the filter bar
    // above the whole panel, a scroll away from the chart they draw on
    // (Jun, 2026-09-21). They ride in the VISUALIZE header instead, next to
    // the plot title — same spot as Compare's CB-safe toggle. Only shown on
    // the two plots they actually affect (Trend, Control chart); Histogram
    // and Drift table have their own, unrelated overlay controls. Function
    // form so the checked state is read fresh on every header re-render.
    headerControlsHtml: () => {
      const type = (typeof _vizState !== 'undefined' && _vizState) ? _vizState.type : null;
      if (type !== 'trend' && type !== 'control') return '';
      // A ranked scale (12z): Spec band draws its floor line; there are no
      // control limits. A text result has neither.
      const _gk = _stabGradedKind();
      if (_gk === 'categorical' || (_gk && type !== 'trend')) return '';
      if (_gk === 'ordinal') return `<span style="width:1px;height:18px;background:var(--border);flex-shrink:0;margin:0 2px"></span>
        <span style="font-size:11.5px;color:var(--dk-muted, #64748b);font-weight:600;white-space:nowrap">Overlays:</span>
        ${_stabOverlayToggle('showSpec', flMsg('ui.stab.spec_band_cap', null, "Spec band"), flMsg('ui.stab.spec_floor_tip', null, "The spec floor (≥ a label on the scale)"))}`;
      // Trend line sits in the row above the Trend chart, beside 95% CI band
      // and Projection, which both need it (build 28m). Control limits is
      // Trend-only: on the Control chart the ±3σ band draws the same UCL/LCL,
      // and two switches for one pair of lines disagreed.
      return `<span style="width:1px;height:18px;background:var(--border);flex-shrink:0;margin:0 2px"></span>
        <span style="font-size:11.5px;color:var(--dk-muted, #64748b);font-weight:600;white-space:nowrap">Overlays:</span>
        ${_stabOverlayToggle('showSpec',   flMsg('ui.stab.spec_band_cap', null, "Spec band"),    flMsg('ui.stab.accept_lines_tip', null, "Lines at the acceptance limits"))}
        ${type === 'trend' ? _stabOverlayToggle('showControl',flMsg('ui.stab.control_limits', null, "Control limits"),flMsg('ui.stab.ucl_lcl_tip', null, "UCL / LCL at ±3σ")) : ''}`;
    },
    getItems:  () => selectedFormulations(),
    getParams: () => _stabState.parameter ? [_stabState.parameter] : [],
    getCell: (item, param) => {
      // Latest numeric value for this formulation × parameter
      const data = _stabFilteredDataFor(item.id);
      if (!data.points.length) return { html: '—', compareKey: null };
      const last = data.points[data.points.length - 1];
      return {
        html: _stabFmt(last.value) + (data.unit ? ' ' + esc(data.unit) : ''),
        compareKey: _stabFmt(last.value),
        value: last.value,
        unit: data.unit,
      };
    },
    getTimeSeries: (item, param) => {
      const data = _stabFilteredDataFor(item.id);
      return data.points.map(p => ({ date: p.date, value: p.value }));
    },
    getSpec: (param) => {
      // Most-restrictive spec across selected formulations
      let lo = null, hi = null;
      _stabState.formulationIds.forEach(fid => {
        const d = _stabFilteredDataFor(fid);
        if (Number.isFinite(d.spec.min)) lo = lo == null ? d.spec.min : Math.max(lo, d.spec.min);
        if (Number.isFinite(d.spec.max)) hi = hi == null ? d.spec.max : Math.min(hi, d.spec.max);
      });
      return (lo != null || hi != null) ? { min: lo, max: hi } : null;
    },
    getReplicates: (item, param) => {
      const data = _stabFilteredDataFor(item.id);
      return data.points.map(p => p.value);
    },
    hasReplicates: (items) => items.every(it => {
      const d = _stabFilteredDataFor(it.id);
      return d.points.length >= 2;
    }),
    onRefreshRequest: () => _stabRefreshPage(),
  };
}

function _stabMountViz() {
  const slot = document.getElementById('stab-viz-mount');
  if (slot && typeof vizEngine !== 'undefined' && vizEngine.mount) {
    vizEngine.mount(slot, _stabBuildAdapter());
    // The engine builds the Chart.js chart one frame later (mount → rAF →
    // _vizRender → new Chart). Kick a resize the frame AFTER that so a chart
    // born before the flex layout settled re-reads its now-correct size. See
    // _stabKickResize — this is the fix for "first visit shows a blank chart,
    // going back and returning renders it."
    _stabKickResize();
  }
  // The host is part of the page HTML, so a fresh render leaves it empty.
  _stabRefreshWindowChip();
  _stabFitPickerHeight();
  _stabConsumePickerScroll();
}

// The picker runs to the bottom of the window, like Compare's. Both used a
// fixed calc(100vh - 280px), which is Compare's header height; Stability's
// header is ~140px shorter, so its picker stopped well short of the window
// bottom. Measure where the card actually starts instead, so "Hide controls"
// and a wrapping controls bar are both right. The calc() in the page HTML is
// only the first-paint value.
const _STAB_PICKER_BOTTOM_GAP = 24;   // #content's bottom padding: fills the window without scrolling the page
function _stabFitPickerHeight() {
  const card = document.getElementById('stab-picker-card');
  if (!card || !card.isConnected) return;
  // Where it sits now: the page top at rest, its sticky place once the page scrolls under it.
  const top = card.getBoundingClientRect().top;
  card.style.maxHeight = Math.max(240, Math.round(window.innerHeight - top - _STAB_PICKER_BOTTOM_GAP)) + 'px';
}
let _stabFitRaf = 0;
const _stabFitSoon = () => {
  if (_stabFitRaf) return;
  _stabFitRaf = requestAnimationFrame(() => { _stabFitRaf = 0; _stabFitPickerHeight(); });
};
window.addEventListener('resize', _stabFitSoon);
// The picker is sticky (as Compare's): the chart side scrolls with the page, the picker stays put and scrolls its own
// list (Jun, 28 Oct: "left and right can scroll independently"). Pinned higher up the window it has more room, so it
// refits as the page scrolls: always from where it sits to the window's foot.
document.addEventListener('scroll', (e) => { if (e.target && e.target.id === 'content' && document.getElementById('stab-picker-card')) _stabFitSoon(); }, true);

// Scroll (+ flash) the picker row a fresh entry point selected, if one is
// pending — see _stabPickerScrollTo. Collapsed picker or a stale id (the
// entity isn't eligible at this level/filter) silently no-ops.
function _stabConsumePickerScroll() {
  if (!_stabPickerScrollTo) return;
  const id = _stabPickerScrollTo;
  _stabPickerScrollTo = null;
  if (_stabState.pickerCollapsed) return;
  const row = document.querySelector(`#stab-picker-list [data-fl-pick-row="${CSS.escape(id)}"]`);
  if (!row) return;
  if (typeof flPickReveal === 'function') flPickReveal(row, 'center');
  if (typeof flPaintRowFlash === 'function' && typeof FL_RETURN_FLASH !== 'undefined') {
    flPaintRowFlash(row, FL_RETURN_FLASH, 'background-color 0.6s', 1800);
  }
}

// ---- Page HTML ------------------------------------------------------

function _stabPageHtml() {
  const accent = '#2563eb'; // resizer grip colour (--tc-accent); no card strip (see testing-compare.js)
  const cardBaseStyle = `flex-direction:column;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:12px;padding:10px`;
  const collapsed = _stabState.pickerCollapsed;
  const pickerWidth = _stabState.pickerWidth;
  const pickerStyle = collapsed
    ? `flex:0 0 22px;display:flex;min-height:0;min-width:0;max-height:calc(var(--fl-vh, 100vh) - 280px);align-items:flex-start`
    : `flex:0 0 ${pickerWidth}px;max-width:45%;display:flex;min-height:0;min-width:0;overflow:hidden;max-height:calc(var(--fl-vh, 100vh) - 280px);${cardBaseStyle}`;
  const ctrlCollapsed = _stabState.controlsCollapsed;
  const rowMaxHeight = ctrlCollapsed ? 'calc(var(--fl-vh, 100vh) - 160px)' : 'calc(var(--fl-vh, 100vh) - 280px)';

  const pickerContent = collapsed
    ? `<button class="asm-sidebar-toggle stab-picker-rail" onclick="_stabToggleCollapse('picker')" aria-label="${flMsg('ui.stab.expand_picker', null, "Expand picker")}" aria-expanded="false"><span class="asm-sidebar-tablbl stab-picker-rail-lbl">Picker · ${_stabState.formulationIds.length}</span></button>`
    : _stabPickerInnerHtml();

  return `
    <div id="stability-workspace" style="display:flex;flex-direction:column;gap:12px;min-height:calc(var(--fl-vh, 100vh) - 130px);--tc-accent:${accent}">
      <div id="stab-print-header" style="display:none">${_stabPrintHeaderHtml()}</div>
      ${ctrlCollapsed ? _stabCollapsedSummaryHtml() : _stabControlsHtml()}
      <div id="stab-row" style="display:flex;gap:0;align-items:flex-start;flex:0 0 auto;min-height:0">
        <div id="stab-picker-card" class="${collapsed ? 'is-collapsed' : ''}" style="${pickerStyle.replace('calc(var(--fl-vh, 100vh) - 280px)', rowMaxHeight)}">
          ${pickerContent}
        </div>
        ${collapsed
          ? '<div class="stab-row-gap" style="width:14px"></div>'
          : `<div class="test-compare-resizer" onmousedown="_stabResizeStart(event)" title="Drag to resize the picker"></div>`}
        <div style="flex:1;min-width:120px;display:flex;${_stabState.chartCollapsed ? 'overflow:hidden;' : ''}${cardBaseStyle}">
          <!-- Chart card header with collapse toggle -->
          <div style="display:flex;align-items:center;gap:8px;padding-bottom:6px;border-bottom:1px dashed var(--border);margin-bottom:8px;flex-shrink:0">
            <span style="font-size:11.5px;font-weight:700;color:var(--dk-text, #0f172a);text-transform:uppercase;letter-spacing:0.04em"><img class="emoji-icon-sm" src="icns-svg/menu-bar/sine-wave.svg?v=6b4bf12c00" alt=""> ${flMsg('ui.stab.chart_title', null, "Stability Chart")}</span>
            <span style="flex:1"></span>
            <button type="button" class="btn btn-secondary btn-sm fl-print-hide" onclick="_stabToggleCollapse('chart')">
              ${_stabState.chartCollapsed ? '<span class="fl-tri fl-tri-right"></span>' + flMsg('ui.stab.show_chart', null, "Show chart") : '<span class="fl-tri fl-tri-down"></span>' + flMsg('ui.stab.hide_chart', null, "Hide chart")}
            </button>
          </div>
          ${_stabState.chartCollapsed
            ? `<div class="fl-note">${flMsg('ui.stab.chart_hidden', null, "Chart hidden.")}</div>`
            : `<div id="stab-picks-strip">${_stabPicksStripHtml()}</div>
               ${_stabInsightsHtml()}
               <!-- Viz engine mount: chip strip + canvas + annotations all from engine.
                    Stability's 4 plots live in stabilityAdapter.customPlots.
                    Per-plot controls (point size, CI band, etc.) deferred — will
                    be added back as custom-plot-internal controls in a follow-up. -->
               <!-- The window chip sits OUTSIDE the engine's mount on purpose:
                    every plot replaces that mount, and several replace it with
                    an empty-state message and stop ("No dated measurements…"),
                    which a two-day window is the likeliest cause of. Out here
                    the way back is on screen even then. Above the plot (14j),
                    so "3 of 18 test dates" is read before the chart is. -->
               <div id="stab-window-chip" style="text-align:center;padding:0 8px 6px"></div>
               <div id="stab-viz-mount" style="flex:1;min-height:340px;display:flex;flex-direction:column"></div>`}
        </div>
      </div>
    </div>`;
}

// ---- Controls bar ---------------------------------------------------

// Aggregate type-presence diagnostics across the currently-selected
// formulations for the current parameter. Used by _stabControlsHtml
// to decide which reduction dropdowns to expose, and by the mixed-
// types banner to surface what's been silently transformed.
function _stabAggregateDiagnostics() {
  const out = {
    types: { scalar: 0, time_series: 0, distribution: 0, ordinal: 0, categorical: 0, unknown: 0 },
    reduced: { time_series: 0, distribution: 0, bySpec: {} },
    dropped: 0,
  };
  if (!_stabState.parameter || !_stabState.formulationIds?.length) return out;
  _stabState.formulationIds.forEach(fid => {
    // The ids are samples or batches at those levels (12v): reading them as
    // formulations found nothing, so the banner and the reduction controls
    // vanished while the chart still reduced every series.
    const d = _stabDataForItem(fid, _stabState.parameter);
    Object.keys(out.types).forEach(k => { out.types[k] += (d.types?.[k] || 0); });
    out.reduced.time_series += (d.reduced?.time_series || 0);
    out.reduced.distribution += (d.reduced?.distribution || 0);
    Object.entries(d.reduced?.bySpec || {}).forEach(([k, n]) => { out.reduced.bySpec[k] = (out.reduced.bySpec[k] || 0) + n; });
    out.dropped += (d.dropped || 0);
  });
  return out;
}

// Banner shown under the controls when non-scalar measurements were
// reduced or dropped. Tells the user what's happening so the chart's
// "missing" or "transformed" points aren't a silent surprise.
function _stabMixedTypesBannerHtml(diag) {
  const tsR   = diag.reduced.time_series;
  const distR = diag.reduced.distribution;
  const ord   = diag.types.ordinal;
  const cat   = diag.types.categorical;
  const droppedNonScalar = Math.max(0, diag.dropped - ord - cat);  // ts/dist that couldn't reduce
  if (!tsR && !distR && !ord && !cat && !droppedNonScalar) return '';
  const parts = [];
  if (tsR)   parts.push(`<strong>${tsR}</strong> time-series <span class="fl-ar fl-ar-e"></span> scalar (${esc(_stabState.reduceTS)})`);
  if (distR) {
    // Name the statistic actually plotted: a spec that names one (D90 ≤ 35)
    // wins over the dropdown for its readings (12y).
    const bySpec = diag.reduced.bySpec || {};
    const specN = Object.values(bySpec).reduce((a, b) => a + b, 0);
    const bits = Object.entries(bySpec).map(([st, n]) => `${esc(st)} ${flMsg('ui.stab.its_spec_stat', null, "(its spec's statistic)")}${Object.keys(bySpec).length > 1 || specN < distR ? ' × ' + n : ''}`);
    if (distR - specN > 0) bits.push(`${esc(_stabState.reduceDist)}${specN ? ' × ' + (distR - specN) : ''}`);
    parts.push(`<strong>${distR}</strong> distribution <span class="fl-ar fl-ar-e"></span> ${bits.join(', ')}`);
  }
  if (ord)   parts.push(`<strong>${ord}</strong> ordinal skipped`);
  if (droppedNonScalar) parts.push(`<strong>${droppedNonScalar}</strong> empty/invalid dropped`);
  // Words are results, not a type to reduce: say what they are. The Reduce dropdowns are named only when they show.
  const said = cat ? [...new Set((_stabState.formulationIds || []).flatMap(f => (_stabFilteredDataFor(f).texts || []).map(t => t.label)))] : [];
  const words = cat ? `<strong>${cat}</strong> result${cat === 1 ? ' is' : 's are'} words, not a number${said.length ? ` (${said.slice(0, 3).map(esc).join(', ')}${said.length > 3 ? ', …' : ''})` : ''}: in Insights and Time points, not on the line.` : '';
  if (!parts.length) return `<div class="fl-note" style="margin:0 0 8px"><span>${words}</span></div>`;
  // First thing in the controls box: space BELOW it, off the dropdown row
  // (it had 8 px above and none below, so it sat on the row).
  return `<div class="fl-note" style="margin:0 0 8px">
    ${flMsg('ui.stab.mixed_note', { parts: parts.join(' · ') }, "This parameter has mixed measurement types: {{parts}}.")} ${tsR || distR ? `${flMsg('ui.stab.reduce_note', null, "The Reduce dropdowns below choose how each curve or distribution becomes one plotted value")}${distR ? flMsg('ui.stab.reduce_dist', null, '; a distribution whose spec names a statistic is plotted on it') : ''}.` : ''} ${words}
  </div>`;
}

function _stabGradedBannerHtml(kind) {
  return `<div class="fl-note" style="margin:0 0 8px">
    <strong>${esc(_stabState.parameter)}</strong> is ${kind === 'ordinal' ? flMsg('ui.stab.graded_ordinal', null, "a ranked scale: Trend plots it as steps on the scale, one series per storage condition") : flMsg('ui.stab.graded_text', null, "a text result: Trend shows a pass/fail strip, one row per storage condition")}. The control chart, histogram and drift table need numbers.
  </div>`;
}

// The parameter dropdown (13i): sections by measurement type — Numbers,
// Curves, Distributions, Ranked scales, Text results — A–Z within each, as
// the other parameter pickers (FL_PICKER_ORDER, 14 Nov). It was numbers first, then
// by reading count, with curves and distributions mixed among the numbers.
// The default pick is unchanged: params[0], the one with the most data.
function _stabParamOptsHtml(params) {
  const opt = (p) => `<option value="${esc(p.name)}" ${p.name === _stabState.parameter ? 'selected' : ''}>${esc(p.name)} (${p.n} pts${p.kind === 'ordinal' ? flMsg('ui.stab.ranked_scale_short', null, " · ranked scale") : p.kind === 'categorical' ? flMsg('ui.stab.text_short', null, " · text") : ''}${p.items < p.of ? ` ${flMsg('ui.stab.items_of', { a: p.items, b: p.of }, "· {{a}} of {{b}}")}` : ''})</option>`;
  if (typeof flParamGroupsOf !== 'function') return params.map(opt).join('');
  const l = _stabLevel();
  const sids = new Set();
  _stabState.formulationIds.forEach(id => (db.samples || []).forEach(s => {
    if (l === 'formulation' ? s.formulationId === id : l === 'batch' ? s.batchId === id : s.id === id) sids.add(s.id);
  }));
  const pairs = [];
  (db.testResults || []).forEach(t => { if (sids.has(t.sampleId)) (t.measurements || []).forEach(m => pairs.push({ m, t })); });
  const byName = new Map(params.map(p => [p.name, p]));
  const placed = new Set();
  const html = flParamGroupsOf(pairs, FL_PICKER_ORDER).map(g => {
    const ps = g.params.map(n => byName.get(n)).filter(Boolean);
    ps.forEach(p => placed.add(p.name));
    return ps.length ? `<optgroup label="${esc(g.label)}">${ps.map(opt).join('')}</optgroup>` : '';
  }).join('');
  return html + params.filter(p => !placed.has(p.name)).map(opt).join('');
}

function _stabControlsHtml() {
  // Available parameters: union across selected formulations
  const params = _stabAvailableParameters();
  // Blank counts as invalid too: an empty selection leaves parameter '' and the
  // next selection must still get one.
  if (!params.find(p => p.name === _stabState.parameter)) {
    _stabState.parameter = params[0]?.name || '';
  }
  const paramOpts = params.length
    ? _stabParamOptsHtml(params)
    : '<option value="">' + flMsg('ui.stab.no_params', null, "— no parameters with ≥ 2 measurements —") + '</option>';
  const dateOpts = [
    { value: 'all', label: flMsg('ui.stab.date_all', null, "Date: all") },
    { value: '30d', label: flMsg('ui.stab.date_30d', null, "Date: last 30 d") },
    { value: '90d', label: flMsg('ui.stab.date_90d', null, "Date: last 90 d") },
    { value: '1y',  label: flMsg('ui.stab.date_1y', null, "Date: last 1 y") },
    // Only offered while one is set — a custom window comes from the chart
    // ("Use this window"), not from this list.
    ...(_stabDateRangeEff() === 'custom' ? [{ value: 'custom', label: 'Date: ' + _stabDateRangeLabel() }] : []),
  ].map(o => `<option value="${o.value}" ${_stabDateRangeEff() === o.value ? 'selected' : ''}>${o.label}</option>`).join('');
  // A toggle row (Jun, 21 Nov): three fixed, short choices flipped often. Was a select.
  const smoothSeg = `<span class="fl-seg-group sm" role="group" aria-label="Smoothing">${[['none', 'None'], ['ma3', 'MA-3'], ['ma5', 'MA-5']].map(([v, label]) => {
    const on = (_stabState.smoothing || 'none') === v;
    return `<button type="button" class="fl-seg${on ? ' on' : ''}" aria-pressed="${on}" onclick="_stabSetSmoothing('${v}', this)">${label}</button>`;
  }).join('')}</span>`;

  // Aggregate diagnostics across selected formulations for the current
  // parameter — drives the reduction dropdowns and the mixed-types
  // banner. Done at render time (cheap; the data scan was already
  // running for the chart).
  const diag = _stabAggregateDiagnostics();
  const hasTS   = diag.types.time_series > 0;
  const hasDist = diag.types.distribution > 0;
  const reduceTSOpts = [
    { value: 'final',   label: flMsg('ui.stab.final_value', null, "final value") },
    { value: 'initial', label: 'initial' },
    { value: 'peak',    label: 'peak' },
    { value: 'auc',     label: 'AUC' },
  ].map(o => `<option value="${o.value}" ${_stabState.reduceTS === o.value ? 'selected' : ''}>${o.label}</option>`).join('');
  const reduceDistOpts = [
    { value: 'D50',       label: 'D50' },
    { value: 'D10',       label: 'D10' },
    { value: 'D90',       label: 'D90' },
    { value: 'peak-bin',  label: flMsg('ui.stab.peak_bin', null, "peak bin") },
    { value: 'mean-bins', label: flMsg('ui.stab.mean_bins', null, "mean of bins") },
  ].map(o => `<option value="${o.value}" ${_stabState.reduceDist === o.value ? 'selected' : ''}>${o.label}</option>`).join('');

  return `
    <div data-stab-controls class="fl-ctlbar">
      ${_stabGradedKind() ? _stabGradedBannerHtml(_stabGradedKind()) : _stabMixedTypesBannerHtml(diag)}
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
        <span class="fl-ctlbar-title">Parameter</span>
        ${flParamPickHtml('stab-param-pick', paramOpts, { onpick: '_stabSetParam', style: 'min-width:160px;max-width:340px;font-size:12px', tip: '' })}
        <select data-fl-form-dd="asis" onchange="_stabSetDateRange(this.value)"${_stabDateRangeEff() !== 'all' ? ' class="is-set"' : ''} style="width:auto;padding:5px 8px;border:1px solid var(--border);border-radius:10px;font-size:12px;background:var(--dk-surface, #fff);color:var(--dk-text-2, #334155);cursor:pointer" data-tip="Applies to every number on this page">${dateOpts}</select>
        <span style="font-size:11.5px;color:var(--dk-muted, #64748b)">${flMsg('ui.stab.smoothing', null, "Smoothing")}</span>${smoothSeg}
        ${hasTS ? `<span style="font-size:11.5px;color:var(--dk-muted, #64748b)">⏱︎ Reduce TS:</span><select data-fl-form-dd="asis" onchange="_stabSet('reduceTS', this.value);_stabRefreshPage()" style="width:auto;padding:5px 8px;border:1px solid var(--border);border-radius:10px;font-size:12px;background:var(--dk-surface, #fff);color:var(--dk-text-2, #334155);cursor:pointer" data-tip="One value per test from each time series">${reduceTSOpts}</select>` : ''}
        ${hasDist ? `<span style="font-size:11.5px;color:var(--dk-muted, #64748b)"><img class="svg-icon" src="icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e" alt=""> Reduce dist:</span><select data-fl-form-dd="asis" onchange="_stabSet('reduceDist', this.value);_stabRefreshPage()" style="width:auto;padding:5px 8px;border:1px solid var(--border);border-radius:10px;font-size:12px;background:var(--dk-surface, #fff);color:var(--dk-text-2, #334155);cursor:pointer" data-tip="One value per test from each distribution">${reduceDistOpts}</select>` : ''}
        <span style="flex:1;min-width:12px"></span>
        <button type="button" class="btn btn-secondary btn-sm" style="flex-shrink:0" onclick="_stabToggleCollapse('controls')">
          <span class="fl-tri fl-tri-up"></span>${flMsg('ui.stab.hide_controls', null, "Hide controls")}
        </button>
      </div>
    </div>`;
}

// Free sees a Pro overlay as a locked checkbox that opens the upsell; the saved
// on/off stays as it is, so it is back after an upgrade.
function _stabProCheckHtml(label, tip) {
  return `<label class="stab-check" role="button" tabindex="0"${_stabTip(tip)} onclick="event.preventDefault();proUpsell('stability.spcPlots')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();proUpsell('stability.spcPlots')}"><input type="checkbox" disabled tabindex="-1" style="pointer-events:none"><span>${esc(label)} <span class="fl-pro" aria-hidden="true"></span></span></label>`;
}
function _stabProLinkHtml(label) {
  return `<a onclick="proUpsell('stability.spcPlots',{copy:'stability.shelfLife'})" style="color:var(--dk-blue-fg, #2563eb);cursor:pointer;text-decoration:underline;white-space:nowrap">${esc(label)} <span class="fl-pro" aria-hidden="true"></span></a>`;
}
function _stabOverlayToggle(key, label, title) {
  if (key === 'showControl' && _stabSpcLocked()) return _stabProCheckHtml(label, title);
  // On/off overlay → checkbox + label (house convention for independent
  // switches; the old blue pills read like a pick-one group). `label` may
  // carry an icon <img>, so it is inserted as trusted HTML (callers are static).
  const on = key === 'showSpec' ? _stabSpecOn() : !!_stabState[key];
  return `<label class="stab-check"${_stabTip(title)}><input type="checkbox" ${on ? 'checked' : ''} onchange="_stabToggleOverlay('${key}')"><span>${label}</span></label>`;
}

// "Show on chart" on a shelf-life insight: the projection only draws with the
// Trend line overlay on the Elapsed axis (a future date has no slot on the
// categorical Date axis), so switch both on, open the Trend plot, and bring
// the chart into view with a brief ring.
// `reveal: false` skips the scroll + ring: the Projection checkbox sits beside
// the chart, so yanking it into view would be motion for nothing.
function _stabShowProjection(opts) {
  const reveal = !(opts && opts.reveal === false);
  if (_stabSpcLocked()) { if (typeof proUpsell === 'function') proUpsell('stability.spcPlots'); return; }
  if (!_stabState.plotPrefs.trend) _stabState.plotPrefs.trend = {};
  _stabState.plotPrefs.trend.xMode = 'elapsed';
  _stabState.plotPrefs.trend.showProjection = true;
  // A projection runs to the spec, which is a value: back to Value from a change from T₀.
  _stabState.plotPrefs.trend.yMode = 'value';
  _stabSet('showTrend', true);
  const bar = document.querySelector('[data-stab-controls]');
  if (bar) bar.outerHTML = _stabControlsHtml();
  if (typeof _vizState !== 'undefined' && _vizState && _vizState.type !== 'trend' && typeof _vizSelectPlot === 'function') _vizSelectPlot('trend');
  else _stabRenderChart();
  _stabRefreshInsights();
  if (!reveal) return;
  requestAnimationFrame(() => {
    const w = document.getElementById('tc-viz-canvas-wrap') || document.getElementById('test-compare-viz-wrap');
    if (!w) return;
    w.scrollIntoView({ behavior: 'smooth', block: 'center' });
    w.style.transition = 'box-shadow .3s';
    w.style.boxShadow = '0 0 0 3px #fde68a';
    setTimeout(() => { w.style.boxShadow = ''; }, 1400);
  });
}

// The Projection checkbox, ALWAYS offered, arranging its own preconditions.
//
// A projection draws past the last test date, which the categorical Date axis
// has no slot for, and it continues the trend line — so it needs the Elapsed
// axis and the Trend line overlay. Those used to be expressed by HIDING the
// control: it rendered in exactly one of the four (trend on/off x date/elapsed)
// combinations and silently vanished in the other three, saying nothing about
// why. That left _stabShowProjection's "Show on chart" link, behind a shelf-life
// insight, as the only thing in the app that set all three at once — so the
// projection looked like a feature you could only reach from Insights (Jun,
// 2026-09-20). Ticking the box now does exactly what that link does. Unticking
// only turns the projection off; it leaves the axis and the trend line alone.
function _stabProjCheckHtml() {
  if (_stabSpcLocked()) return _stabProCheckHtml(flMsg('ui.stab.projection', null, "Projection"), flMsg('ui.stab.proj_tip', null, "Trend continued to where it crosses spec"));
  const ready = !!_stabState.showTrend && _stabPref('trend', 'xMode') === 'elapsed' && !_stabTrendRel();
  const on = ready && _stabPref('trend', 'showProjection') !== false;
  const tip = flMsg('ui.stab.proj_tip', null, "Trend continued to where it crosses spec")
    + (ready ? '' : _stabTrendRel() ? flMsg('ui.stab.also_y_value', null, ". Also switches the Y axis to Value") : flMsg('ui.stab.also_trend_elapsed', null, ". Also turns on Trend line and Elapsed"));
  return `<label class="stab-check"${_stabTip(tip)}><input type="checkbox" ${on ? 'checked' : ''} onchange="_stabProjToggle(this.checked)"><span>Projection</span></label>`;
}
function _stabProjToggle(on) {
  if (!on) { _stabSetPref('trend', 'showProjection', false); return; }
  const needTrend = !_stabState.showTrend;
  const needElapsed = _stabPref('trend', 'xMode') !== 'elapsed';
  const needValue = !!_stabTrendRel();
  _stabShowProjection({ reveal: false });
  // Never change two other controls silently.
  if ((needTrend || needElapsed || needValue) && typeof toast === 'function') {
    const bits = [needTrend ? flMsg('ui.stab.bit_trend', null, "the trend line") : null, needElapsed ? flMsg('ui.stab.bit_elapsed', null, "the Elapsed axis") : null, needValue ? flMsg('ui.stab.bit_value', null, "Value on the Y axis") : null].filter(Boolean);
    toast(flMsg('ui.stab.proj_on_toast', { bits: bits.join(' and ') }, "Projection on. Also switched on {{bits}}: a projection runs past the last test date, which the Date axis has no slot for."));
  }
}

function _stabToggleOverlay(key) {
  if (key === 'showSpec') { const cur = _stabSpecOn(); _stabSpecForced = false; _stabSet(key, !cur); }
  else _stabSet(key, !_stabState[key]);
  // Overlays now render in the VISUALIZE header (see headerControlsHtml in
  // _stabBuildAdapter), which vizEngine.refresh() already rebuilds — no
  // separate top-bar repaint needed.
  _stabRenderChart();
  _stabRefreshInsights();
}

// Toggle the Insights panel collapsed/expanded state. Same pattern as
// _stabToggleOverlay — reads state fresh at click time and lets
// _stabRefreshInsights rebuild the panel HTML.
function _stabToggleInsights() {
  _stabSet('insightsCollapsed', !_stabState.insightsCollapsed);
  _stabRefreshInsights();
}

function _stabCollapsedSummaryHtml() {
  const accent = '#2563eb';
  const dateLabel = _stabDateRangeEff() === 'all' ? flMsg('ui.stab.all_dates_lc', null, "all dates") : flMsg('ui.stab.last_range', { r: _stabDateRangeEff() }, "last {{r}}");
  const overlays = [
    _stabSpecOn()    && 'spec',
    _stabState.showControl && !_stabSpcLocked() && 'control',
    _stabState.showTrend   && 'trend',
  ].filter(Boolean).join(' + ') || 'none';
  return `
    <div style="display:flex;align-items:center;gap:10px;padding:6px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-left:3px solid ${accent};border-radius:12px;font-size:11.5px;flex-wrap:wrap">
      <span style="color:var(--dk-text, #0f172a)"><strong><img class="emoji-icon-sm" src="icns-svg/menu-bar/sine-wave.svg?v=6b4bf12c00" alt=""> Stability</strong> · <span style="color:var(--dk-text-3, #475569)">${_stabState.formulationIds.length} ${_stabItemNoun(_stabState.formulationIds.length!==1)}</span> · <span style="color:var(--dk-text-3, #475569)">${esc(_stabState.parameter || '—')}</span> · <span style="color:var(--dk-text-3, #475569)">${esc(dateLabel)}</span> · <span style="color:var(--dk-text-3, #475569)">overlays: ${esc(overlays)}</span></span>
      <span style="flex:1"></span>
      <button onclick="_stabToggleCollapse('controls')"
              style="display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border:1px solid var(--border);background:var(--dk-surface, #fff);color:var(--dk-text-3, #475569);border-radius:6px;font-size:11px;cursor:pointer">
        <span class="fl-tri fl-tri-down"></span>${flMsg('ui.stab.show_controls', null, "Show controls")}
      </button>
    </div>`;
}

// ---- Roll up / drill down between levels (Jun, 3 Nov: "see if it makes sense for Stability") ----
// A formula's line pools all its samples; drilling to its batches or samples draws each as its own line, which is
// where one batch drifting shows. Rolling up goes the other way. Only items Stability can plot (2+ dated reports,
// _stabItemOptions); down, at most _STAB_DRILL_MAX lines (most reports first), said in the toast. The level left
// keeps its picks for when you switch back, as the level switch does.
const _STAB_GRAIN_ORDER = ['sample', 'batch', 'formulation'];
const _STAB_DRILL_MAX = 12;
const _STAB_LEVEL_LABEL = { formulation: 'Formulas', batch: 'Batches', sample: 'Samples' };
function _stabGrainIds(toLevel) {
  const cur = _stabLevel(), picks = _stabState.formulationIds || [];
  if (!picks.length || toLevel === cur) return [];
  const bById = new Map((db.batches || []).map(b => [b.id, b]));
  const formOfS = (smp) => smp.formulationId || ((bById.get(smp.batchId) || {}).formulationId) || null;
  const picked = new Set(picks), out = new Set();
  if (_STAB_GRAIN_ORDER.indexOf(toLevel) > _STAB_GRAIN_ORDER.indexOf(cur)) {
    picks.forEach(id => {
      if (cur === 'sample') { const smp = (db.samples || []).find(x => x.id === id); if (smp) out.add(toLevel === 'batch' ? smp.batchId : formOfS(smp)); }
      else { const b = bById.get(id); if (b) out.add(b.formulationId); }
    });
  } else {
    (db.samples || []).forEach(smp => {
      if (cur === 'formulation' ? picked.has(formOfS(smp)) : picked.has(smp.batchId)) out.add(toLevel === 'sample' ? smp.id : smp.batchId);
    });
  }
  return _stabItemOptions(toLevel).map(o => o.id).filter(id => out.has(id));
}
function _stabGrainTo(toLevel) {
  const cur = _stabLevel(), all = _stabGrainIds(toLevel);
  if (!all.length) { if (typeof toast === 'function') toast(flMsg('ui.stab.no_dated_there', { noun: _STAB_LEVEL_LABEL[toLevel].toLowerCase() }, "No {{noun}} with 2+ dated tests there.")); return; }
  const down = _STAB_GRAIN_ORDER.indexOf(toLevel) < _STAB_GRAIN_ORDER.indexOf(cur);
  const ids = down ? all.slice(0, _STAB_DRILL_MAX) : all;
  if (typeof flPickScrollSave === 'function') flPickScrollSave('stability', cur, 'stab-picker-list');
  if (!_stabState._stash) _stabState._stash = {};
  _stabState._stash[cur] = (_stabState.formulationIds || []).slice();
  _stabState.level = toLevel;
  _stabState.formulationIds = ids.slice();
  if (!_stabState._touched) _stabState._touched = {};
  _stabState._touched[toLevel] = true;
  if (_stabState._stale) delete _stabState._stale[toLevel];
  _stabDateForced = false; _stabCondPooled = false;
  _stabPickerScrollTo = ids[0] || null;
  _stabPersist();
  const to = _STAB_LEVEL_LABEL[toLevel].toLowerCase();
  if (typeof toast === 'function') toast(down
    ? (all.length > ids.length ? flMsg('ui.stab.drilled_top', { level: toLevel, n: ids.length, total: all.length }, "Drilled in: one line per {{level}}, the {{n}} with the most reports of {{total}}.") : flMsg('ui.stab.drilled_all', { level: toLevel, n: ids.length, to }, "Drilled in: one line per {{level}} ({{n}} {{to}})."))
    : flMsg('ui.stab.rolled_up', { n: ids.length, to }, "Rolled up to {{n}} {{to}}."));
  renderStability();
}
function _stabGrainRowHtml() {
  if (typeof flGrainRowHtml !== 'function') return '';   // always drawn, greyed until a pick (52b)
  const any = (_stabState.formulationIds || []).length > 0;
  const cur = _stabLevel(), ci = _STAB_GRAIN_ORDER.indexOf(cur), noun = _stabItemNoun(true);
  const g = (lvl, up) => {
    const n = any ? _stabGrainIds(lvl).length : 0;
    return n ? { label: _STAB_LEVEL_LABEL[lvl], count: n, onclick: `_stabGrainTo('${lvl}')`,
      title: up ? flMsg('ui.stab.drill_up_tip', { lvl, noun, n }, "One line per {{lvl}} the selected {{noun}} belong to ({{n}}).") : flMsg('ui.stab.drill_down_tip', { lvl, noun, n, tail: n > _STAB_DRILL_MAX ? flMsg('ui.stab.drill_max', { n: _STAB_DRILL_MAX }, "; the {{n}} with the most reports open") : '' }, "One line per {{lvl}} under the selected {{noun}} ({{n}}{{tail}}), to see which one drifts.") } : { label: _STAB_LEVEL_LABEL[lvl], count: 0 };
  };
  const up = _STAB_GRAIN_ORDER.slice(ci + 1).map(l => g(l, true));
  const down = _STAB_GRAIN_ORDER.slice(0, ci).reverse().map(l => g(l, false));
  return flGrainRowHtml(up, down);
}
function _stabRefreshGrainRow() { const el = document.getElementById('stab-grain'); if (el) el.innerHTML = _stabGrainRowHtml(); }

// ---- Picker ---------------------------------------------------------

function _stabLevelToggleHtml() {
  const cur = _stabLevel();
  // Shared pick-one toggle (Dan, 11 Dec: the inline one was the old slider). Order follows the topbar
  // workflow strip (Formulas → Batches → Samples), the physical lineage.
  const seg = (lvl, label, tip) => `<button type="button" class="fl-seg${cur === lvl ? ' on' : ''}" aria-pressed="${cur === lvl}" onclick="_stabSetLevel('${lvl}')" data-tip="${esc(tip)}">${esc(label)}</button>`;
  return `<div class="fl-seg-group sm stab-level" role="group" aria-label="${flMsg('ui.stab.pick_by', null, "Pick by")}">
    ${seg('formulation', 'Formula', flMsg('ui.stab.level_formula_tip', null, "All of a formula’s samples, pooled"))}
    ${seg('batch', 'Batch', flMsg('ui.stab.level_batch_tip', null, "One batch’s samples, pooled"))}
    ${seg('sample', 'Sample', flMsg('ui.stab.level_sample_tip', null, "One sample over time, a formal study"))}
  </div>`;
}

// The item's test reports at the current level (for picker sort / status).
function _stabItemTests(id) {
  const l = _stabLevel();
  let sids;
  if (l === 'sample') sids = new Set([id]);
  else if (l === 'batch') sids = new Set((db.samples || []).filter(s => s.batchId === id).map(s => s.id));
  else sids = new Set((db.samples || []).filter(s => s.formulationId === id).map(s => s.id));
  return (db.testResults || []).filter(t => sids.has(t.sampleId));
}
const _STAB_FAIL_RANK = { fail: 0, untested: 1, 'no-criteria': 2, pass: 3 };
function _stabPickOf(f) {
  const l = _stabLevel();
  const tests = _stabItemTests(f.id);
  const formId = l === 'formulation' ? f.id
    : l === 'sample' ? ((db.samples || []).find(s => s.id === f.id) || {}).formulationId
    : ((db.batches || []).find(b => b.id === f.id) || {}).formulationId;
  const form = (db.formulations || []).find(x => x.id === formId);
  const project = form ? (((db.projects || []).find(p => p.id === form.projectId)) || {}).name || '' : '';
  let latest = 0;
  tests.forEach(t => { const ms = t.testDate ? new Date(t.testDate).getTime() : 0; if (isFinite(ms) && ms > latest) latest = ms; });
  const status = (typeof _combinedItemStatus === 'function') ? _combinedItemStatus(tests) : 'no-criteria';
  return {
    name: f.name, latest, tests: f.testCount, fail: _STAB_FAIL_RANK[status] ?? 2, project,
    search: [f.name, f.sub, form && form.name, form && form.uid, project, form && typeof flDoeRunSettings === 'function' ? flDoeRunSettings(form.id) : '', tests.map(t => t.uid).filter(Boolean).join(' ')].filter(Boolean).join(' ').toLowerCase(),
    _project: project,
  };
}
// The picker narrowed to one project, as Compare's filter does (17 Nov: a new project's formulas sat far down the
// list). Only the list narrows; what is already picked stays on the chart. Not remembered between visits.
let _stabPickProject = '';
function _stabPickProjectSet(v) { _stabPickProject = v || ''; const el = document.getElementById('stab-pick-project'); if (el) el.classList.toggle('is-set', !!_stabPickProject); _stabRefreshPickerList(); }
function _stabPickProjectHtml() {
  // At the formula level every project with formulas is offered, so a new project whose formulas can't be charted yet
  // still shows up and says why (the note above the list).
  const withForms = _stabLevel() === 'formulation' ? (db.projects || []).filter(p => (db.formulations || []).some(x => x && x.projectId === p.id && !x._trashed && !x.deletedAt)).map(p => p.name) : [];
  const names = [...new Set(_stabItemOptions().map(f => _stabPickOf(f).project).concat(withForms).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  if (_stabPickProject && !names.includes(_stabPickProject)) _stabPickProject = '';
  if (names.length < 2) return '';
  // The app's own list (Jun, 17 Nov): every project on a click, narrowed as you type, each with its count. An emptied
  // field is "any". The list is set once the field is on the page.
  const count = {};
  _stabItemOptions().forEach(f => { const p = _stabPickOf(f).project; if (p) count[p] = (count[p] || 0) + 1; });
  const noun = n => `${n} ${_stabItemNoun(n !== 1)}`;
  const options = [{ key: '', value: '', label: flMsg('ui.stab.any_project', null, "Any project") }].concat(names.map(n => ({ key: n, value: n, sub: count[n] ? noun(count[n]) : flMsg('ui.stab.none_chart_yet', null, "none to chart yet") })));
  setTimeout(() => {
    if (typeof flComboSet !== 'function' || !document.getElementById('stab-pick-project')) return;
    flComboSet('stab-pick-project', {
      options,
      onPick: o => { const el = document.getElementById('stab-pick-project'); if (el && !o.key) el.value = ''; _stabPickProjectSet(o.key || ''); },
      onInput: e => { if (!String(e.target.value || '').trim() && _stabPickProject) _stabPickProjectSet(''); },
    });
  }, 0);
  return `<div class="stab-pick-project">${flComboHtml('stab-pick-project', { value: _stabPickProject, placeholder: 'Project: any', attrs: `aria-label="Show one project"${_stabPickProject ? ' class="is-set"' : ''}` })}</div>`;
}
function _stabPickerListHtml() {
  const isForm = _stabLevel() === 'formulation';
  const noun = _stabItemNoun(true);
  const offered = _stabItemOptions().map(f => ({ item: f, pick: _stabPickOf(f) })).filter(r => !_stabPickProject || r.pick.project === _stabPickProject);
  const rows = flPickApply('stability', offered, 'tests');
  // A project picked whose formulas aren't all here says why (17 Nov: a shake with one test date just wasn't listed).
  let why = '';
  if (_stabPickProject && isForm) {
    const p = (db.projects || []).find(x => x.name === _stabPickProject);
    const all = p ? (db.formulations || []).filter(x => x && x.projectId === p.id && !x._trashed && !x.deletedAt).length : 0;
    const gone = all - offered.length;
    const what = offered.length ? flMsg('ui.stab.more_formulas', { n: gone }, "{{n}} more formulas in this project") : gone === 1 ? flMsg('ui.stab.this_formula', null, "This project’s formula") : flMsg('ui.stab.this_formulas', { n: gone }, "This project’s {{n}} formulas");
    if (gone > 0) why = `<div class="stab-pick-why">${flMsg('ui.stab.why_not_listed', { what, verb: gone === 1 ? flMsg('ui.stab.isnt', null, "isn’t") : flMsg('ui.stab.arent', null, "aren’t") }, "{{what}} {{verb}} listed: a trend needs a parameter measured at least twice.")}</div>`;
  }
  if (!rows.length) return why + flPickEmptyHtml('stability', '_stabRefreshPickerList', `<div style="padding:30px 12px;text-align:center;color:var(--dk-faint, #94a3b8);font-size:12px">No eligible ${esc(noun)}.</div>`);
  // Each project's header + its own rows are wrapped in one block so the
  // header's `position:sticky` is bounded by ITS OWN group's height, not the
  // whole scrollable list — without this, a short group's header stays stuck
  // past its own rows until the NEXT group's header physically scrolls up to
  // replace it, so both are visible at once mid-scroll (Jun, 2026-09-22, seen
  // on both this picker and Compare's — a 1-row "Pharmaceutical" group left
  // its header pinned above "QC Time Series Demo"'s).
  let html = why, open = false;   // the note, when there is one, sits above the list
  rows.forEach(({ item: f, pick, group }) => {
    if (group) {
      if (open) html += '</div>';
      html += `<div class="fl-pick-group-wrap">${flPickGroupHeaderHtml(group)}`;
      open = true;
    }
    const checked = _stabState.formulationIds.includes(f.id);
    // Secondary line: project (formulation level) or the parent formula (sample/batch level).
    const sub = isForm ? (pick._project || '—') : (f.sub || '—');
    // A DOE run's levels, so DOE-001..004 can be told apart (DF-1216 C3).
    const doe = isForm && typeof flDoeRunSettings === 'function' ? flDoeRunSettings(f.id) : '';
    html += `
      <label data-fl-pick-row="${esc(f.id)}" data-row-id="${esc(f.id)}" style="display:flex;align-items:center;gap:8px;padding:7px 14px 7px 10px;cursor:pointer;border-bottom:1px solid var(--dk-line-soft, #f1f5f9);font-size:12px${checked ? ';background:var(--dk-blue-bg, #eff6ff)' : ''}">
        <input type="checkbox" data-fid="${esc(f.id)}" ${checked?'checked':''} onchange="_stabToggleFormulation('${escJsAttr(f.id)}', this.checked)" style="cursor:pointer;width:14px;height:14px" />
        <div style="flex:1;min-width:0">
          <div style="font-weight:600;color:var(--dk-text, #0f172a);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(f.name)}</div>
          <div style="font-size:10.5px;color:var(--dk-muted, #64748b);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(sub)} · ${f.testCount} test${f.testCount===1?'':'s'}</div>
          ${doe ? `<div class="stab-doe-line fl-val" translate="no" style="font-size:10.5px;color:var(--dk-faint, #94a3b8);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(doe)}">${esc(doe)}</div>` : ''}
        </div>
        ${typeof flPickOpenBtnHtml === 'function' ? flPickOpenBtnHtml((_STAB_REC[_stabLevel()] || {}).detail, f.id, f.name) : ''}
      </label>`;
  });
  if (open) html += '</div>';
  return html;
}
// Search / sort change: rebuild only the list, so the search box keeps focus.
function _stabRefreshPickerList() {
  const el = document.getElementById('stab-picker-list');
  if (el) el.innerHTML = _stabPickerListHtml();
}

function _stabPickerInnerHtml() {
  const list = _stabPickerListHtml();
  const noun = _stabItemNoun(true);
  return `
    <div data-fl-pick style="display:flex;flex-direction:column;width:100%;height:100%;min-height:0">
      ${_stabLevelToggleHtml()}
      ${_stabStaleNoticeHtml()}
      ${_stabPickProjectHtml()}
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:6px">
        <label style="font-weight:700;font-size:12.5px;flex:1;min-width:0">${flMsg('ui.stab.pick_list', { noun: esc(noun) }, "Pick {{noun}}")} (<span id="stab-pick-count">${_stabState.formulationIds.length}</span>)</label>
        ${flPickFocusBtnHtml('stability', 'stab-picker-list')}
        <button class="btn btn-secondary btn-sm btn-mini" onclick="_stabClearPicks()" style="padding:2px 8px;font-size:11px">Clear</button>
        <button class="asm-sidebar-close" onclick="_stabToggleCollapse('picker')" aria-label="${flMsg('ui.stab.collapse_picker', null, "Collapse picker")}">\u2039</button>
      </div>
      <div id="stab-grain">${_stabGrainRowHtml()}</div>
      ${flPickToolsHtml('stability', 'tests', '_stabRefreshPickerList', noun)}
      <div id="stab-picker-list" style="flex:1;overflow-y:auto;border:1px solid var(--border);border-radius:12px;background:var(--dk-surface, #fff);min-height:0">
        ${list}
      </div>
      <div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:8px;line-height:1.4;cursor:help" data-tip="One draws its own line. Several share the chart, one line each.">${flMsg('ui.stab.picker_foot', null, "Pick one, or several to overlay.")}</div>
    </div>`;
}

// What's on the chart, above it (52c): the picks could sit 40 rows down the list, named only in the legend. Same
// strip as Compare's "Comparing:", × takes one off.
function _stabPicksStripHtml() {
  const ids = (_stabState.formulationIds || []);
  if (!ids.length) return '';
  const MAX = 8, shown = ids.slice(0, MAX), more = ids.length - shown.length;
  const chips = shown.map(id => {
    const name = _stabItemName(id);
    return `<span class="stab-pick-chip" title="${esc(name)}">${typeof flMidNameHtml === 'function' ? flMidNameHtml(name) : esc(name)}<button type="button" onclick="_stabToggleFormulation('${escJsAttr(id)}', false)" aria-label="${flMsg('ui.stab.remove_item', { name: esc(name) }, "Remove {{name}}")}">×</button></span>`;
  }).join('');
  return `<div class="stab-picks"><span class="stab-picks-lbl">${flMsg('ui.stab.showing', null, "Showing:")}</span>${chips}${more > 0 ? `<span class="stab-picks-more">+ ${more} more</span>` : ''}</div>`;
}
function _stabRefreshPicksStrip() {
  const el = document.getElementById('stab-picks-strip');
  if (el) el.innerHTML = _stabPicksStripHtml();
}

function _stabToggleFormulation(id, on) {
  if (on) {
    if (!_stabState.formulationIds.includes(id)) _stabState.formulationIds.push(id);
  } else {
    _stabState.formulationIds = _stabState.formulationIds.filter(x => x !== id);
  }
  if (!_stabState._touched) _stabState._touched = {};
  _stabState._touched[_stabLevel()] = true;   // user has curated this level's picks
  if (_stabState._stale) delete _stabState._stale[_stabLevel()];   // curated by hand → not leftovers
  _stabDateForced = false;
  _stabCondPooled = false;   // a different selection is a different mixture
  // Adding an item that lacks the current parameter would draw nothing for it
  // (the list is a union, so the parameter stays "valid"). Move to one the
  // whole selection shares, when there is one, and say so.
  if (on && _stabState.parameter && !_stabParamOptionsForItem(id).some(p => p.name === _stabState.parameter)) {
    const shared = _stabAvailableParameters().find(p => p.items === p.of);
    if (shared && typeof toast === 'function') {
      toast(flMsg('ui.stab.switched_no_readings', { shared: shared.name, item: _stabItemName(id), param: _stabState.parameter }, "Switched to {{shared}}: {{item}} has no {{param}} readings."));
    }
    if (shared) { _stabState.parameter = shared.name; _stabSpecForced = false; }
  }
  _stabEnsureValidParameter();
  _stabPersist();
  const cnt = document.getElementById('stab-pick-count');
  if (cnt) cnt.textContent = _stabState.formulationIds.length;
  _stabRefreshGrainRow();
  _stabRefreshPicksStrip();
  document.querySelectorAll('#stab-picker-list label').forEach(lbl => {
    const cb = lbl.querySelector('input[type="checkbox"]');
    if (!cb) return;
    if (cb.getAttribute('data-fid') === id) cb.checked = on;   // × on the strip unticks its row (52c)
    lbl.style.background = cb.checked ? 'var(--dk-blue-bg, #eff6ff)' : '';
  });
  _stabRefreshControls();   // parameter dropdown must reflect the new selection's params
  _stabRenderChart();
  _stabRefreshInsights();
}

function _stabClearPicks() {
  _stabState.formulationIds = [];
  if (!_stabState._touched) _stabState._touched = {};
  _stabState._touched[_stabLevel()] = true;   // Clear sticks — no auto-repick
  if (_stabState._stale) delete _stabState._stale[_stabLevel()];
  _stabPersist();
  _stabRefreshPage();
}

// Re-render the controls bar in place so the parameter dropdown (and its
// option list) reflect the current selection's available parameters. Called
// after a pick/unpick, which can change which parameters exist.
function _stabRefreshControls() {
  const el = document.querySelector('[data-stab-controls]');
  if (el) el.outerHTML = _stabControlsHtml();
  _stabFitPickerHeight();   // a mixed-type note can change the bar's height
}

// ---- Insights -------------------------------------------------------

function _stabInsightsHtml() {
  // Nothing picked, nothing to judge: it read "looks stable" over an empty chart (28 Dec). Kept as a placeholder, since
  // a refresh swaps this element.
  if (!_stabState.parameter) return '<div id="stab-insights" hidden></div>';
  const all = _stabDetectInsights();
  const notes = all.filter(f => f.note);
  const findings = all.filter(f => !f.note);
  const notesHtml = notes.filter(n => n.html).map(n => `<div style="font-size:11px;line-height:1.45;margin-top:6px">${n.html}</div>`).join('');
  if (!findings.length) {
    // Two pulls can't show a trend, so they don't "look stable" (dogfood 28 Dec, round 17).
    const few = (notes.find(n => n.fewPulls) || {}).fewPulls || [];
    const line = few.length ? flMsg('ui.stab.insights_few_pulls', { p0: few.map(esc).join(', ') }, `No spec findings. Too few pulls to judge drift (needs 3): ${few.map(esc).join(', ')}.`)
      : flMsg('ui.stab.insights_ok', null, "No drift / OOC / spec-edge findings — looks stable.");
    return `
      <div id="stab-insights" style="margin-bottom:10px;padding:8px 10px;background:var(--dk-subtle, #f8fafc);border-radius:12px">
        <span style="font-size:11.5px;font-weight:700;color:${few.length ? 'var(--dk-muted, #64748b)' : 'var(--dk-green-fg, #16a34a)'};letter-spacing:0.03em;text-transform:uppercase"><span class="fl-info" aria-hidden="true"></span> Insights</span>
        <span style="font-size:11.5px;color:var(--dk-text-3, #475569);margin-left:8px">${line}</span>
        ${notesHtml}
      </div>`;
  }
  const high = findings.filter(f => f.severity === 0).length;
  const med  = findings.filter(f => f.severity === 1).length;
  const low  = findings.filter(f => f.severity === 2).length;
  // Respect the user's collapse choice regardless of severity — the prior
  // `&& high === 0` override forced the panel open whenever there were
  // high-severity findings, which made the "click to collapse" button
  // appear to do nothing in that case (state DID flip but the body was
  // recomputed expanded). If you want auto-expand on initial render with
  // new high-severity findings, do it via a one-time effect, not by
  // overriding state on every render.
  const collapsed = !!_stabState.insightsCollapsed;
  const summaryBits = [
    high && `<span style="color:var(--dk-red-fg, #dc2626);font-weight:700">${high} high</span>`,
    med  && `<span style="color:var(--dk-amber-fg, #b45309);font-weight:700">${med} med</span>`,
    low  && `<span style="color:var(--dk-muted, #64748b)">${low} info</span>`,
  ].filter(Boolean);
  const headerColor = high > 0 ? 'var(--dk-red-fg, #dc2626)' : med > 0 ? 'var(--dk-amber-fg, #b45309)' : 'var(--dk-muted, #64748b)';
  const body = collapsed ? '' : `
    <ul style="list-style:none;padding:0;margin:6px 0 0 0;display:flex;flex-direction:column;gap:5px">
      ${_stabFoldFindings(findings).map(f => `
        <li style="font-size:11.5px;line-height:1.45;padding:6px 10px;background:${f.severity===0?'var(--dk-red-bg, #fef2f2)':f.severity===1?'var(--dk-amber-bg, #fef3c7)':'var(--dk-raised, #f1f5f9)'};border-radius:8px;display:flex;align-items:flex-start;gap:8px">
          <span style="font-size:14px;line-height:1;flex-shrink:0;margin-top:1px">${f.icon}</span>
          <span style="flex:1;min-width:0">${f.html}</span>
        </li>`).join('')}
    </ul>${notesHtml}`;
  return `
    <div id="stab-insights" style="margin-bottom:10px;padding:8px 10px;background:var(--dk-subtle, #f8fafc);border-radius:12px">
      <button onclick="_stabToggleInsights()"
              style="display:flex;align-items:center;gap:8px;width:100%;background:none;border:none;cursor:pointer;font-family:inherit;padding:0;text-align:left">
        <span style="font-size:13px;line-height:1">${collapsed ? '<span class="fl-tri fl-tri-right"></span>' : '<span class="fl-tri fl-tri-down"></span>'}</span>
        <span style="font-size:11.5px;font-weight:700;color:${headerColor};letter-spacing:0.03em;text-transform:uppercase"><span class="fl-info" aria-hidden="true"></span> Insights</span>
        <span style="font-size:11.5px;color:var(--dk-text-3, #475569)">${summaryBits.join(' · ')}</span>
        <span style="flex:1"></span>
      </button>
      ${body}
    </div>`;
}

function _stabRefreshInsights() {
  const wrap = document.getElementById('stab-insights');
  if (wrap) wrap.outerHTML = _stabInsightsHtml();
}

// Formula behind a picker item (formula / sample / batch level) — for the target.
function _stabItemFormulaId(id) {
  const l = _stabLevel();
  if (l === 'sample') return ((db.samples || []).find(s => s.id === id) || {}).formulationId || null;
  if (l === 'batch') return ((db.batches || []).find(b => b.id === id) || {}).formulationId || null;
  return id;
}
function _stabTargetText(a) {
  if (!a || !a.target) return '';
  return `target ${_stabFmtMonths(a.target)}${a.targetSource === 'workspace' ? flMsg('ui.stab.workspace_default', null, "(workspace default)") : ''}`;
}

function _stabDetectInsights() {
  const out = [];
  const noProj = [];    // series with no shelf-life projection, and why
  const stableNoProj = [];   // ... because every reading is in spec with no drift (said as good news)
  const fewPulls = [];   // series under 3 test dates: too few to call stable
  const specVar = [];   // formulas whose readings were judged against different specs
  const param = _stabState.parameter;
  if (!param) return out;
  // Other parameters of the picked items whose latest reading failed (DF-1216 C1): the panel is about one
  // parameter, but "looks stable" over a failed Appearance one tab away is wrong.
  const others = _stabOtherFailFindings(param);
  // A ranked scale or a text result (12w): when each series first failed, and
  // how far a ranked series moved down its scale. (The numeric findings below
  // need numbers; without this the panel said "looks stable" over a failure.)
  const _gk = _stabGradedKind();
  if (_gk) {
    _stabGradedGroups().forEach(g => {
      const pts = g.points;
      if (!pts.length) return;
      // A text result with no spec still fails when it says so ("Fail" on Centrifuge, DF-1216 C1).
      const failed = p => p.pf === 'fail' || (p.pf !== 'pass' && (_stabFailWord(p.label) || (Array.isArray(p.readings) && p.readings.some(r => r && _stabFailWord(r.label)))));
      const firstFail = pts.find(failed);
      const last = pts[pts.length - 1];
      const lastFail = failed(last);
      if (firstFail) {
        out.push({ severity: lastFail ? 0 : 1, kind: 'graded-fail', icon: '⚠',
          html: `${flMsg('ui.stab.graded_fail', { name: esc(g.name), param: esc(param), status: lastFail ? (last.pf === 'fail' ? flMsg('ui.test.out_of_spec_plain', null, "out of spec") : flMsg('ui.stab.failed_lc', null, "failed")) : flMsg('ui.stab.failed_once', null, "failed once"), day: esc(firstFail.day), label: esc(firstFail.label), tail: lastFail ? flMsg('ui.stab.latest_on', { label: esc(last.label), day: esc(last.day) }, "latest {{label}} on {{day}}") : flMsg('ui.stab.back_in_spec', { day: esc(last.day) }, "back in spec by {{day}}") }, "<strong>{{name}}</strong>: {{param}} {{status}} — first on {{day}} ({{label}}){{tail}}.")}` });
      }
      if (_gk === 'ordinal' && pts.length >= 2) {
        const a = pts[0], b = last;
        if (Number.isFinite(a.rank) && Number.isFinite(b.rank) && Math.abs(b.rank - a.rank) >= 2) {
          out.push({ severity: 1, kind: 'graded-shift', icon: b.rank < a.rank ? '↘' : '↗',
            html: `${flMsg('ui.stab.graded_shift', { name: esc(g.name), param: esc(param), n: Math.abs(b.rank - a.rank), dir: b.rank < a.rank ? flMsg('ui.stab.down_lc', null, "down") : flMsg('ui.stab.up_lc', null, "up"), from: esc(a.label), to: esc(b.label), day1: esc(a.day), day2: esc(b.day) }, "<strong>{{name}}</strong>: {{param}} moved {{n}} steps {{dir}} the scale, {{from}} → {{to}} ({{day1}} → {{day2}}).")}` });
        }
      }
    });
    return out.concat(others);
  }
  const splitCond = _stabByConditionEff();
  _stabState.formulationIds.forEach(fid => {
    const data = _stabFilteredDataFor(fid);
    out.push(..._stabWordFindings(fid, data, param));
    if (!data.points.length) return;
    const itemName = _stabItemName(fid);
    // When "By condition" is on, split each item's insights per storage
    // condition too — so the drift / shelf-life / OOC callouts match the split
    // lines on the chart instead of a muddled pooled-across-conditions trend.
    const useSplit = splitCond && data.points.some(p => p.cond && p.cond.trim());
    const groups = [];
    if (!useSplit) groups.push({ name: itemName, points: data.points });
    else {
      const byC = new Map();
      data.points.forEach(p => { const k = (p.cond && p.cond.trim()) ? p.cond.trim() : flMsg('ui.find.cond_none', null, "(no condition)"); if (!byC.has(k)) byC.set(k, []); byC.get(k).push(p); });
      [...byC.keys()].sort().forEach(k => groups.push({ name: _stabArmName(itemName, k, byC.size), points: byC.get(k) }));
    }
    const target = stabTargetShelfLife(_stabItemFormulaId(fid));
    const hasSpec = !!(data.spec && (data.spec.min != null || data.spec.max != null));
    // Readings judged against different specs (e.g. two panels): no band, and
    // "is the latest value in spec" uses the spec THAT reading was judged by.
    const eff = data.specVaries ? (data.latestSpec || { min: null, max: null }) : data.spec;
    if (data.specVaries) specVar.push(`${_stabItemName(fid)}: ${data.specVaries.map(v => `${v.labels.join(' / ')} ${_stabSpecRangeText(v)}`).join(' · ')}`);
    groups.forEach(g => {
      const pts = g.points;
      if (hasSpec) { const why = stabShelfLifeWhyNot(pts, data.spec, target); if (why && /^stable:/.test(why)) stableNoProj.push(`${g.name} (${why.replace(/^stable:\s*/, '')})`); else if (why) noProj.push(`${g.name} (${why})`); }
      else if (data.specVaries) noProj.push(`${flMsg('ui.stab.specs_differ_short', { name: g.name }, "{{name}} (specs differ by panel)")}`);
      // Under 3 dates there is no trend, but the latest value is still judged against spec (dogfooding 7 Dec: a paint at
      // 104 KU after its 1-week 40 °C pull, limit 105, read "looks stable"). Only OOC, drift and the shelf-life row need 3.
      const few = pts.length < 3;
      if (few) fewPulls.push(g.name);
      if (pts.length < 2) return;
      const fname = g.name;
      // Units typed two ways: the points are drawn as typed, so 36 Pa.s and 18.5 cP would read as a small move.
      const units = [...new Map(pts.flatMap(p => p.readings || [p]).map(r => String(r.unit || '').trim()).filter(Boolean).map(u => [u.toLowerCase().replace(/[·⋅. ]/g, '').replace(/^mpas$/, 'cp'), u])).values()];
      if (units.length > 1) out.push({ severity: 0, kind: 'units', rank: -1, icon: '⚠',
        html: `<strong>${esc(fname)}:</strong> readings in <strong>${units.map(u => esc(u)).join('</strong> and <strong>')}</strong>, drawn as typed. Check the units before reading the trend.` });
      // A big move from T₀ with no spec to judge it (DF-1216 C1: viscosity 6000 → 2500 cP at 40 °C read "looks
      // stable"). Worded as a change, not a fail: nothing says where the limit is. Per condition, like the chart.
      if (!hasSpec && !data.specVaries) {
        const p0 = pts[0], pN = pts[pts.length - 1];
        const chg = (Number.isFinite(p0.value) && Number.isFinite(pN.value) && p0.value !== 0) ? (pN.value - p0.value) / Math.abs(p0.value) * 100 : 0;
        if (Math.abs(chg) >= _STAB_T0_CHANGE_PCT) {
          const u = data.unit ? ' ' + esc(data.unit) : '';
          out.push({ severity: 1, kind: 't0-change', rank: -Math.abs(chg), icon: chg < 0 ? '↘' : '↗',
            html: `<strong>${esc(fname)}:</strong> <em>${esc(param)}</em> ${chg < 0 ? 'fell' : 'rose'} <strong>${Math.abs(chg).toFixed(0)}%</strong> from ${p0.date.getTime() - _stabT0(pts) > 3 * 86400000 ? 'the first test' : 'T₀'} (${_stabFmt(p0.value)} → ${_stabFmt(pN.value)}${u}, ${p0.date.toISOString().slice(0, 10)} → ${pN.date.toISOString().slice(0, 10)}). <span style="color:var(--dk-faint, #94a3b8)">No spec set, so this is a change, not a fail.</span>` });
        }
      }
      // Drift: fitted on real elapsed months (like the shelf-life projection,
      // so both always agree; a point-index fit misread uneven ICH schedules
      // such as 0/1/3/6/12 months). It is NOT pushed here: a series with a
      // spec crossing reports its trend inside the shelf-life row (one row,
      // judged by the target); the rest get a drift row judged by risk below.
      const ys = pts.map(p => p.value);
      const _t0 = pts[0].date.getTime();
      const fit = _stabOLS(pts.map(p => (p.date.getTime() - _t0) / _STAB_MS_PER_MONTH), ys);
      const spanMo = (pts[pts.length - 1].date.getTime() - _t0) / _STAB_MS_PER_MONTH;
      // A trend needs 3+ distinct test DATES (the shelf-life rule): same-day
      // repeats span hours, and dividing by that turned a re-test into
      // "-710/month".
      const nDays = new Set(pts.map(p => p.date.toISOString().slice(0, 10))).size;
      // And a span of at least two weeks: a per-month rate from release retests five days apart read
      // "−4489.531 cP/month" on Shampoo base B (dogfooding 14 Dec, DF-1214 #4). Three significant figures, not 3 dp.
      const drift = (nDays >= 3 && fit && Math.abs(fit.slope) > 0 && fit.r2 > 0.2 && spanMo >= _STAB_DRIFT_MIN_MONTHS) ? { perMonth: fit.slope, r2: fit.r2 } : null;
      const driftTxt = drift ? `${drift.perMonth > 0 ? '+' : ''}${_stabRateFmt(drift.perMonth)}${data.unit ? ' ' + data.unit : ''}/month` : '';
      // OOC via Nelson rules
      if (!few && typeof _computeIChart === 'function') {
        const cc = _stabIChart(ys);
        if (cc) {
          const oocs = cc.flags.map((f, i) => ({ f, i })).filter(x => x.f);
          if (oocs.length && _stabSpcLocked()) {
            out.push({ severity: 2, kind: 'ooc', rank: 0, icon: '⌖',
              html: `${flMsg('ui.stab.ooc_found', { name: esc(fname), link: _stabProLinkHtml(flMsg('ui.stab.plot_control', null, "Control chart")) }, "<strong>{{name}}:</strong> out-of-control points found. {{link}}")}` });
          } else if (oocs.length) {
            const example = oocs[0];
            const exHits = ((cc.rules && cc.rules[example.i]) || []).map(h => _stabNelsonText(h, 'long')).join(' + ');
            out.push({
              severity: 1,   // a control-chart signal, not a spec failure
              kind: 'ooc', rank: -oocs.length,
              icon: '⌖',
              html: `<strong>${esc(fname)}:</strong> <strong style="color:var(--dk-red-fg, #dc2626)">${oocs.length} OOC point${oocs.length===1?'':'s'}</strong> on Nelson rules (${oocs.length === 1 ? `${pts[example.i].date.toISOString().slice(0,10)} = ${_stabFmt(ys[example.i])} — ${esc(exHits)}` : flMsg('ui.stab.see_ooc_list', null, "see the list under the control chart")}).`,
            });
          }
        }
      }
      // Contradictory band: the spec is the most restrictive across the reports'
      // panels / methods, so two panels with non-overlapping limits (pH >= 6.5 on
      // one, <= 4 on another) leave min > max, which nothing can pass. Say so
      // instead of calling every value out of spec.
      const specConflict = eff.min != null && eff.max != null && eff.min > eff.max;
      if (specConflict) {
        out.push({
          severity: 1,
          kind: 'spec-conflict', rank: 0,
          icon: '⚠',
          html: `<strong>${esc(fname)}:</strong> conflicting spec for <em>${esc(param)}</em>: it requires ≥ ${_stabFmt(eff.min)} and ≤ ${_stabFmt(eff.max)}${data.unit ? ' ' + esc(data.unit) : ''}, which no value can meet. <span style="color:var(--dk-faint, #94a3b8)">Check which spec applies (panel or method Edit); spec checks and the shelf-life projection are skipped until then.</span>`,
        });
      }
      // Spec-edge: how close is the most-recent to spec
      let latestOos = false;   // the drift row's tail must not call an OOS series risk-free
      if (!specConflict && (eff.min != null || eff.max != null)) {
        const last = ys[ys.length - 1];
        const lastU = (pts[pts.length - 1].unit || data.unit) ? ' ' + esc(pts[pts.length - 1].unit || data.unit) : '';
        const range = (eff.min != null && eff.max != null)
          ? (eff.max - eff.min)
          : Math.abs(eff.max ?? eff.min ?? last) || 1;
        // Signed distance to each limit as a fraction of the range: negative =
        // already past it. (Skipping negatives here meant an out-of-spec latest
        // value was never reported.)
        let bestFrac = Infinity, bestEdge = '', edgeVal = null;
        if (eff.min != null) {
          const f = (last - eff.min) / range;
          if (f < bestFrac) { bestFrac = f; bestEdge = 'lower'; edgeVal = eff.min; }
        }
        if (eff.max != null) {
          const f = (eff.max - last) / range;
          if (f < bestFrac) { bestFrac = f; bestEdge = 'upper'; edgeVal = eff.max; }
        }
        if (bestFrac < 0) {
          latestOos = true;
          out.push({
            severity: 0,
            kind: 'oos', rank: 0,
            icon: '⚠',
            html: `<strong style="color:var(--dk-red-fg, #dc2626)">${esc(fname)}:</strong> latest value <strong>${_stabFmt(last)}${lastU}</strong> is OUT OF SPEC (${esc(bestEdge)} limit ${_stabFmt(edgeVal)}${lastU}).`,
          });
        } else if (bestFrac <= 0.15) {
          // Still passing, so never high: medium, or info when the trend is
          // heading AWAY from that limit. Toward it, the shelf-life row gives the timing.
          const toward = fit && Math.abs(fit.slope) > 0 && nDays >= 3 ? ((fit.slope > 0) === (bestEdge === 'upper')) : null;
          out.push({
            severity: toward === false ? 2 : 1,
            kind: 'spec-edge', rank: bestFrac,
            icon: '⚠',
            html: `<strong>${esc(fname)}:</strong> latest value <strong>${_stabFmt(last)}${lastU}</strong> within <strong>${(bestFrac * 100).toFixed(1)}%</strong> of ${esc(bestEdge)} spec (${_stabFmt(edgeVal)}${lastU})${toward === true ? flMsg('ui.stab.toward_spec', null, ", trending toward it") : toward === false ? flMsg('ui.stab.away_spec', null, ', <span style="color:var(--dk-green-fg, #15803d)">trending away from it</span>') : ''}.`,
          });
        }
        // An earlier reading out of spec, the latest back in: say so (stability sim, 27 Nov: a 6.6 pH at 3 weeks, its
        // retest 5.3, read "No drift / OOC / spec-edge findings — looks stable").
        if (!latestOos) {
          // A day's point is the mean of its readings, so judge each reading (6.6 and 5.3 averaged to 5.95).
          const outside = v => (eff.min != null && v < eff.min) || (eff.max != null && v > eff.max);
          const firstOut = pts.slice(0, -1).find(p => p.pf === 'fail' || outside(p.value));
          const bad = firstOut && ((Array.isArray(firstOut.readings) ? firstOut.readings : []).find(r => r && Number.isFinite(r.value) && outside(r.value)) || (outside(firstOut.value) ? firstOut : null));
          if (firstOut) out.push({ severity: 1, kind: 'earlier-oos', rank: 0, icon: '⚠',
            html: `<strong>${esc(fname)}:</strong> ${flMsg('ui.stab.was_oos', { param: esc(param), day: firstOut.date.toISOString().slice(0, 10), bad: bad ? ` (<strong>${_stabFmt(bad.value)}${data.unit ? ' ' + esc(data.unit) : ''}</strong>)` : '' }, "{{param}} was out of spec on {{day}}{{bad}}; the latest reading is back in spec.")}` });
        }
      }
      // Shelf-life: extrapolate the trend to the spec crossing and judge it
      // against the target (stabShelfLifeAssess — same rule as the chart,
      // Dashboard and reports). Months are from T₀, like the target.
      const sl = (specConflict || few) ? null : _stabShelfLife(pts, data.spec, data.unit);
      const a = stabShelfLifeAssess(sl, target);
      if (a && _stabSpcLocked()) {
        out.push({ severity: 2, kind: 'shelf', rank: 0, icon: '⌛',
          html: `${flMsg('ui.stab.shelf_ready', { name: esc(fname), link: _stabProLinkHtml(flMsg('ui.stab.plot_shelf', null, "Shelf life")) }, "<strong>{{name}}:</strong> shelf-life projection ready. {{link}}")}` });
      } else if (a) {
        const u = data.unit ? ' ' + esc(data.unit) : '';
        const projDate = new Date(sl.lastDate.getTime() + sl.remainingMonths * _STAB_MS_PER_MONTH).toISOString().slice(0, 10);
        const consv = a.ciTotal != null
          ? ` · <span title="Conservative estimate: where the 95% confidence bound crosses spec (ICH Q1E)">95% CI ~${_stabFmtMonths(a.ciTotal)}</span>`
          : '';
        const verdict = a.verdict === 'short' ? ` — <strong style="color:var(--dk-amber-fg, #b45309)">short of ${_stabTargetText(a)}</strong>`
          : a.verdict === 'marginal' ? ` — <strong style="color:var(--dk-amber-fg, #b45309)">marginal vs ${_stabTargetText(a)}</strong> <span style="color:var(--dk-faint, #94a3b8)">(trend clears it, the 95% bound doesn't)</span>`
          : a.verdict === 'meets' ? ` — <span style="color:var(--dk-green-fg, #15803d)">meets ${_stabTargetText(a)}</span>`
          : ` <span style="color:var(--dk-faint, #94a3b8)" title="Set a shelf life on the formula (or a workspace default in Settings → Lab defaults) to judge this against the claim">· no target set</span>`;
        const od = a.overdue ? ` <strong style="color:var(--dk-amber-fg, #b45309)" title="The projected crossing date is already past: time left runs from the last test, so the study sample is probably out of spec by now">⚠ ${esc(stabOverdueText(a))}.</strong>` : '';
        const _dd = (sl.doubtDays || []).filter(Boolean);
        const doubtNote = _dd.length ? ` <strong style="color:var(--dk-amber-fg, #b45309)">${flMsg('ui.stab.doubt_note', { what: _dd.length === 1 ? flMsg('ui.stab.one_reading', null, "One reading") : flMsg('ui.stab.n_readings', { n: _dd.length }, "{{n}} readings"), days: esc(_dd.join(', ')) }, "{{what}} in doubt ({{days}}): retest before relying on it.")}</strong>` : '';
        out.push({
          severity: a.level,
          kind: 'shelf', rank: a.pointTotal,
          icon: a.overdue ? '⚠' : '⌛',
          html: `<strong>${esc(fname)}:</strong> projected shelf life by <em>${esc(param)}</em> <strong>~${_stabFmtMonths(a.pointTotal)}</strong> from T₀${consv}${verdict}.${od}${doubtNote} <em>${esc(param)}</em> reaches the ${sl.edge} spec (${_stabFmt(sl.limit)}${u}) around <strong>${projDate}</strong>, ~${_stabFmtMonths(sl.remainingMonths)} after the last test. <span style="color:var(--dk-faint, #94a3b8)">Linear extrapolation${drift ? ` of a ${esc(driftTxt)} trend` : ''}, R²=${sl.r2.toFixed(2)}.</span> ${_stabProjectionVisible()
            ? `<a onclick="_stabSetPref('trend','showProjection',false)" style="color:var(--dk-blue-fg, #2563eb);cursor:pointer;text-decoration:underline;white-space:nowrap" title="Remove the projection from the chart (the axis fits your data again)">Hide from chart</a>`
            : `<a onclick="_stabShowProjection()" style="color:var(--dk-blue-fg, #2563eb);cursor:pointer;text-decoration:underline;white-space:nowrap" title="Draws the projection and its spec crossing on the Trend chart">Show on chart</a>`}`,
        });
      }
      // Drift row, judged by RISK not by fit quality. With a spec crossing it's
      // already in the shelf-life row above. With a spec but no crossing within
      // the horizon (moving away, or very slow) it's info. Without a spec the
      // risk can't be judged: medium only for a clean fit AND a meaningful
      // change (>= 8% over the study, the reports' threshold), else info.
      if (drift && (!a || _stabSpcLocked())) {
        // Of the first test, as the reports and the % change axis have it. Against the mean, a peel that fell 6.8 → 4.4
        // read "42%", not 35% (dogfood 28 Dec, round 17). A first value of 0 has no percent: the mean stands in.
        const base = ys[0] || ys.reduce((x, y) => x + y, 0) / ys.length;
        const pct = base ? Math.abs(drift.perMonth * spanMo / base) * 100 : 0;
        // On Free the shelf-life row is a teaser, so this row carries the risk the Dashboard already flags, without the
        // projected time (dogfood 20 Dec, round 13: at risk there, plain info here).
        const atRisk = !!a && a.level < 2;
        const sev = atRisk ? 1 : hasSpec ? 2 : (drift.r2 > 0.7 && pct >= 8 ? 1 : 2);
        const note = a ? flMsg('ui.stab.heading_spec', { edge: sl.edge, limit: _stabFmt(sl.limit), unit: data.unit ? ' ' + esc(data.unit) : '' }, "heading toward the {{edge}} spec ({{limit}}{{unit}})") : _stabDriftNote(a, hasSpec, latestOos, data.specVaries, !!(sl && !(sl.remainingMonths > 0.05)));
        out.push({
          severity: sev,
          kind: 'drift', rank: -pct,
          icon: atRisk ? '⚠' : '∿',
          html: `<strong>${esc(fname)}:</strong> <em>${esc(param)}</em> drift <strong>${esc(driftTxt)}</strong> (R²=${drift.r2.toFixed(2)}, ${drift.perMonth > 0 ? flMsg('ui.stab.increasing', null, "increasing") : flMsg('ui.stab.decreasing', null, "decreasing")}, ${flMsg('ui.stab.pct_over_study', { n: pct.toFixed(0) }, "{{n}}% over the study")}${note ? ` <span style="color:var(--dk-faint, #94a3b8)">· ${note}</span>` : ''}.`,
        });
      }
    });
  });
  // Arrhenius (Pro): what the accelerated temperatures predict at Predict at, one line per item with a fit.
  out.push(..._stabArrInsights());
  out.push(...others);
  // No text of its own: the empty panel's line reads it, so two pulls are never called stable.
  if (fewPulls.length) out.push({ severity: 3, note: true, fewPulls, html: '' });
  // Quiet footnote: formulas whose readings were judged against different specs.
  if (specVar.length) out.push({ severity: 3, note: true, icon: 'ⓘ',
    html: `<span style="color:var(--dk-muted, #64748b)">Specs differ by panel, so no spec band is drawn; each reading keeps its own pass / fail. ${specVar.map(esc).join(' · ')}.</span>` });
  // A quiet footnote, not a finding: which series have no projection, and why.
  if (noProj.length && !_stabSpcLocked()) out.push({ severity: 3, note: true, icon: 'ⓘ',
    html: `<span style="color:var(--dk-muted, #64748b)">No shelf-life projection for ${noProj.map(esc).join(' · ')}.</span>` });
  if (stableNoProj.length && !_stabSpcLocked()) out.push({ severity: 3, note: true, icon: '✓',
    html: `<span style="color:var(--dk-muted, #64748b)">Stable: ${stableNoProj.map(esc).join(' · ')}.</span>` });
  // Worst first within a level (steepest drift, nearest the edge, shortest
  // shelf life), so a folded group's list also leads with what matters.
  return out.sort((a, b) => a.severity - b.severity || (a.rank || 0) - (b.rank || 0));
}

// The drift row's grey tail. A latest value already past a limit has no
// shelf-life projection ("already at or past the limit"), so without this it
// fell through to "no spec risk within 5 years" right under the OUT OF SPEC row.
// lineAtLimit: the fitted line is already at the limit while the latest reading is in spec (one bad reading pulls it
// there): that is risk, not none (stability sim, 27 Nov: pH 5.76 vs ≤ 5.8 read "no spec risk within 5 years").
const _STAB_DRIFT_MIN_MONTHS = 14 / 30.4375;   // two weeks
// A change from T₀ this large, with no spec, is worth a row (DF-1216 C1; a common "drift from T₀ ≤ 20%" rule).
const _STAB_T0_CHANGE_PCT = 20;
// A text result that says it failed, spec or no spec.
const _STAB_FAIL_RE = /^(fail(ed|s)?|does not conform|not conform(ing)?|non-?conform(ing|ance)?|rejected?|not ok)$/i;
// Conditions whose latest pull gave words, not a number ("separated"): the line ends early there, which is not stable.
function _stabWordFindings(fid, data, param) {
  const by = new Map();
  (data.texts || []).filter(t => !t.sharedT0).forEach(t => { const k = String(t.cond || '').trim(); if (!by.has(k)) by.set(k, []); by.get(k).push(t); });
  return [...by.entries()].map(([cond, ts]) => {
    const nums = data.points.filter(p => String(p.cond || '').trim() === cond && !p.sharedT0), numDay = nums.map(p => String(p.day)).sort().pop() || '', z = ts[ts.length - 1];
    if (numDay >= z.day) return null;
    const since = ts.find(t => t.day > numDay) || z, prev = nums[nums.length - 1];
    return { severity: 0, kind: 'words', rank: -2, icon: '⚠',
      html: `<strong>${esc(_stabItemName(fid))}${cond ? ` · ${esc(cond)}` : ''}:</strong> <em>${esc(param)}</em> reads <strong>${esc(z.label)}</strong> since ${esc(since.day)}${prev ? `, last number ${_stabFmt(prev.value)}${data.unit ? ' ' + esc(data.unit) : ''}` : ', never a number'}.` };
  }).filter(Boolean);
}
function _stabFailWord(v) { return _STAB_FAIL_RE.test(String(v == null ? '' : v).trim()); }
// One reading failed: by its spec, or (no spec) a text result that says "Fail".
function _stabReadingFailed(m, templateId) {
  const pf = typeof _evalPassFail === 'function' ? _evalPassFail(m, templateId) : '';
  if (pf === 'fail') return true;
  if (pf === 'pass') return false;
  return _stabFailWord(m && m.value);   // a number never matches
}
// Each picked item's other parameters (not the one charted) whose latest reading, per storage condition, failed:
// one high row per item, each parameter a link that charts it. Readings in the date window only.
function _stabOtherFailFindings(param) {
  const out = [];
  const condOf = _stabCondOfTestFn();
  const range = _stabDateRangeEff();
  const now = Date.now();
  const inWindow = day => {
    if (range === 'all') return true;
    if (range === 'custom') return (!_stabState.dateFrom || day >= _stabState.dateFrom) && (!_stabState.dateTo || day <= _stabState.dateTo);
    const days = range === '30d' ? 30 : range === '90d' ? 90 : 365;
    return new Date(day + 'T12:00:00').getTime() >= now - days * 86400000;
  };
  const avail = new Set((typeof _stabAvailableParameters === 'function' ? _stabAvailableParameters() : []).map(p => p.name));
  const _retested = typeof _stabRetestedKeys === 'function' ? _stabRetestedKeys() : new Set();
  const _specOf = r => (_resolveSpec(r.m, r.t.templateId) || {}).spec;
  (_stabState.formulationIds || []).forEach(fid => {
    const latest = new Map();   // parameter + condition → { day, rs: [{ m, t }] }
    _stabItemTests(fid).forEach(t => {
      const day = typeof flLocalDay === 'function' ? flLocalDay(t.testDate || t.createdAt) : String(t.testDate || '');
      if (!day || !inWindow(day)) return;
      const cond = condOf ? (condOf(t.id) || '') : '';
      (t.measurements || []).forEach(m => {
        const p = String((m && m.parameter) || '').trim();
        if (!p || p === param) return;
        if (_retested.size && _stabIsRetested(_retested, t, m)) return;   // its retest answers
        const k = p + '\u0000' + cond;
        const cur = latest.get(k);
        if (!cur || day > cur.day) latest.set(k, { p, cond, day, rs: [{ m, t }] });
        else if (day === cur.day) cur.rs.push({ m, t });
      });
    });
    const fails = [];
    latest.forEach(e => {
      const bad = flSameDayOneSpec(e.rs, _specOf, r => r.t).find(r => _stabReadingFailed(r.m, r.t.templateId));
      if (bad) fails.push({ ...e, value: String(bad.m.value == null ? '' : bad.m.value).trim(), unit: bad.m.unit || '' });
    });
    if (!fails.length) return;
    fails.sort((a, b) => a.p.localeCompare(b.p) || a.cond.localeCompare(b.cond));
    const bits = fails.map(x => {
      const name = avail.has(x.p)
        ? `<a onclick="_stabSetParam('${escJsAttr(x.p)}')" style="color:var(--dk-blue-fg, #2563eb);cursor:pointer;text-decoration:underline">${esc(x.p)}</a>`
        : esc(x.p);
      const val = x.value ? `${esc(x.value)}${x.unit && /^[-+]?\.?\d/.test(x.value) ? ' ' + esc(typeof flCountUnit === 'function' ? flCountUnit(x.value, x.unit) : x.unit) : ''}` : '';   // "1 cycle" (C4)
      return `${name}${x.cond ? ` at ${esc(x.cond)}` : ''} (${val ? val + ', ' : ''}${esc(x.day)})`;
    });
    out.push({ severity: 0, kind: 'other-fail', rank: -fails.length, icon: '⚠',
      html: `<strong style="color:var(--dk-red-fg, #dc2626)">${esc(_stabItemName(fid))}:</strong> other results failed: ${bits.join(', ')}.` });
  });
  return out;
}
// A rate to three significant figures: 4490, 12.3, 0.0451 (never 4489.531).
function _stabRateFmt(v) {
  if (!isFinite(v)) return String(v);
  const a = Math.abs(v);
  if (a >= 100) return String(Math.round(v));
  return String(parseFloat(v.toPrecision(3)));
}
function _stabDriftNote(a, hasSpec, latestOos, specVaries, lineAtLimit) {
  if (a) return '';
  if (hasSpec) return latestOos ? flMsg('ui.stab.already_oos', null, "already out of spec") : lineAtLimit ? flMsg('ui.stab.line_at_limit', null, "the trend line is already at the limit") : flMsg('ui.stab.no_risk_5y', null, "no spec risk within 5 years");
  return specVaries ? flMsg('ui.stab.specs_differ_panel', null, "specs differ by panel") : flMsg('ui.stab.no_spec_judge', null, "no spec to judge it against");
}

// With many series selected, medium / info findings of one kind fold into a
// single expandable row once there are 3+ of them ("∿ Drift: 7 series …");
// high findings always stay individual. Mirrors Compare's coverage fold.
// One finding per item with an Arrhenius fit (Jun, 31 Oct): short of the target is medium, the rest info.
function _stabArrInsights() {
  if (_stabSpcLocked() || _stabGradedKind()) return [];
  const atC = parseFloat(_stabPref('arrhenius', 'at')) || 25, order = _stabArrOrder();
  const onPlot = typeof vizEngine !== 'undefined' && vizEngine.getState && (vizEngine.getState() || {}).type === 'arrhenius';
  return _stabArrRows(atC, order).filter(r => r.fit && r.shelf != null).map(r => {
    const ci = r.shelfLo > 120 ? '' : ` <span style="color:var(--dk-faint, #94a3b8)">(95% CI ${esc(_stabFmtMonthsRange(r.shelfLo, r.shelfHi))})</span>`;
    const verdict = r.verdict === 'short' ? ` — <strong style="color:var(--dk-amber-fg, #b45309)">short of ${_stabFmtMonths(r.target)}</strong>`
      : r.verdict === 'marginal' ? ` — <strong style="color:var(--dk-amber-fg, #b45309)">marginal vs ${_stabFmtMonths(r.target)}</strong>`
      : r.verdict === 'meets' ? ` — <span style="color:var(--dk-green-fg, #15803d)">meets ${_stabFmtMonths(r.target)}</span>` : '';
    const from = r.used.map(t => _stabFmtC(t.tC)).join(', ');
    return { severity: r.verdict === 'short' ? 1 : 2, kind: 'arrhenius', rank: r.shelf, icon: '℃',
      html: `<strong>${esc(r.name)}:</strong> Arrhenius predicts <strong>${esc(_stabFmtShelf(r.shelf))}</strong> at ${esc(_stabFmtC(atC))}${ci}${verdict}. <span style="color:var(--dk-faint, #94a3b8)">From ${esc(from)}, ${order} order, Ea ${Number(r.eaKJ.toFixed(0))} kJ/mol.</span>${onPlot ? '' : ` <a onclick="_vizSelectPlot('arrhenius')" style="color:var(--dk-blue-fg, #2563eb);cursor:pointer;text-decoration:underline;white-space:nowrap">Show plot</a>`}` };
  });
}
// The same predictions for Ask AI's context (Pro, as the plot): plain text, numbers the assistant can quote.
function _stabArrAiLines() {
  if (_stabSpcLocked() || _stabGradedKind()) return [];
  const atC = parseFloat(_stabPref('arrhenius', 'at')) || 25, order = _stabArrOrder();
  const rows = _stabArrRows(atC, order).filter(r => r.fit);
  if (!rows.length) return [];
  return [flMsg('ui.stab.ai_arr_head', { temp: _stabFmtC(atC), param: _stabState.parameter, order }, "Arrhenius predictions at {{temp}} for {{param}} ({{order}}-order kinetics, rates fitted per storage temperature, ln k against 1/T, 95% CIs from each rate's scatter): ")
    + rows.map(r => {
      const sl = r.shelf == null ? flMsg('ui.stab.ai_no_shelf', { why: r.slWhy }, "no shelf life ({{why}})")
        : `${flMsg('ui.stab.ai_shelf_life', { shelf: _stabFmtShelf(r.shelf), ci: r.shelfLo > 120 ? '' : flMsg('ui.stab.ai_95ci_range', { range: _stabFmtMonthsRange(r.shelfLo, r.shelfHi) }, " (95% CI {{range}})") }, "shelf life {{shelf}}{{ci}}")}${r.verdict ? flMsg('ui.stab.ai_vs_shelf', { verdict: r.verdict === 'meets' ? flMsg('ui.stab.meets_word', null, "meets") : r.verdict === 'marginal' ? flMsg('ui.stab.marginal_vs', null, "marginal vs") : flMsg('ui.stab.short_of', null, "short of"), target: _stabFmtMonths(r.target) }, ", {{verdict}} the {{target}} target") : ''}`;
      const rt = r.realTime != null ? flMsg('ui.stab.ai_realtime_proj', { temp: _stabFmtC(atC), months: _stabFmtMonths(r.realTime) }, "; real-time projection at {{temp}} ~{{months}}") : '';
      return `${r.name}: from ${r.used.map(t => `${_stabFmtC(t.tC)} ${_stabFmtRate(Math.abs(t.fit.slope), order, r.unit)}`).join(', ')}${r.exact ? flMsg('ui.stab.ai_exact_line', null, " (2 temperatures, an exact line)") : `, R² ${r.fit.r2.toFixed(2)}`}; ${flMsg('ui.stab.ai_arr_metrics', { ea: Number(r.eaKJ.toFixed(0)), q10: r.q10.toFixed(1), t1: _stabFmtC(atC), t2: _stabFmtC(atC + 10), at: _stabFmtC(atC), rate: _stabFmtRate(r.kAt, order, r.unit), sl, rt }, "Ea {{ea}} kJ/mol, Q10 {{q10}} ({{t1}} to {{t2}}); rate at {{at}} {{rate}}; {{sl}}{{rt}}.")}`;
    }).join(' ')];
}
const _STAB_FOLD_LABEL = {
  drift: (n) => `${flMsg('ui.stab.fold_drift', { n }, "<strong>Drift:</strong> {{n}} series trending")}`,
  't0-change': (n) => `${flMsg('ui.stab.fold_t0', { n }, "<strong>Change from T₀:</strong> {{n}} series moved 20% or more")}`,
  'spec-edge': (n) => `${flMsg('ui.stab.fold_edge', { n }, "<strong>Near spec:</strong> {{n}} series with the latest value within 15% of a limit")}`,
  shelf: (n) => `${flMsg('ui.stab.fold_shelf', { n }, "<strong>Shelf life:</strong> {{n}} series with a projected spec crossing")}`,
  arrhenius: (n) => `${flMsg('ui.stab.fold_arr', { n }, "<strong>Arrhenius:</strong> {{n}} predictions from the storage temperatures")}`,
};
const _stabFoldOpen = {};
function _stabFoldFindings(findings) {
  const groups = new Map();
  findings.forEach(f => {
    if (f.severity === 0 || !_STAB_FOLD_LABEL[f.kind]) return;
    const k = f.kind + ':' + f.severity;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(f);
  });
  const out = [], done = new Set();
  findings.forEach(f => {
    const k = f.kind + ':' + f.severity, g = groups.get(k);
    if (!g || g.length < 3 || f.severity === 0) { out.push(f); return; }
    if (done.has(k)) return;
    done.add(k);
    const lvl = f.severity === 1 ? 'medium' : 'info';
    out.push({ severity: f.severity, kind: f.kind + '-group', icon: f.kind === 'shelf' ? '⌛' : f.icon,
      html: `<details class="tc-cov"${_stabFoldOpen[k] ? ' open' : ''} ontoggle="_stabFoldOpen['${k}']=this.open" style="margin:0">
        <summary style="cursor:pointer;list-style:none">${_STAB_FOLD_LABEL[f.kind](g.length)} <span style="color:var(--dk-faint, #94a3b8)">(${lvl})</span> <span class="tc-cov-toggle" style="color:var(--primary);white-space:nowrap"><span class="fl-tri fl-tri-right"></span> <span class="tc-cov-more">show which</span><span class="tc-cov-less">hide</span></span></summary>
        <ul style="margin:6px 0 2px;padding-left:18px;display:flex;flex-direction:column;gap:4px;color:var(--dk-text-3, #475569)">${g.map(x => `<li>${x.html}</li>`).join('')}</ul>
      </details>` });
  });
  return out;
}

// ---- Per-plot control row builders ---------------------------------
// Rendered by the engine in a docked row above each customPlot body
// (via the engine's plot.controls hook). All pill clicks call
// _stabSetPref / _stabTogglePrefSet, which save state and refresh the
// viz panel — so active-pill highlights stay in sync automatically.

// Pill helpers (compact buttons used by every control row).
function _stabPlotInSet(plotId, key, val) {
  const arr = _stabPref(plotId, key) || [];
  return arr.includes(val);
}

// A plot's controls row above the chart: plain and centred, as on the Trend (Jun, 31 Oct; it was a shaded,
// left-aligned bar, so the plots looked like two families).
function _stabControlsRow(inner) {
  return `<div class="viz-ctl-row" style="display:flex;align-items:center;justify-content:center;gap:6px 12px;flex-wrap:wrap;padding:2px 2px 6px;font-size:11.5px">
    ${inner}
  </div>`;
}

// ---- Control primitives ------------------------------------------------
// Two kinds of control, drawn two different ways (house convention, as in DOE
// Analyze and Test Analytics):
//   • pick ONE of several → a segmented control (fl-seg-group sm), exactly one
//     segment lit;
//   • turn a thing ON / OFF → a checkbox with its label.
// They used to share one pill style, so "Include 0" read like a third option of
// "Linear | Log" and nothing said which pills were independent switches.
// One styled tip per control, and none when it would only echo the label.
// The Smoothing toggle: the chart redraws, the controls bar does not, so light the pressed button here.
function _stabSetSmoothing(v, btn) {
  _stabSet('smoothing', v);
  if (btn && btn.parentElement) btn.parentElement.querySelectorAll('.fl-seg').forEach(b => {
    b.classList.toggle('on', b === btn); b.setAttribute('aria-pressed', String(b === btn));
  });
  _stabRenderChart();
}
const _stabTip = t => t ? ` data-tip="${esc(t)}"` : '';
function _stabSeg(plotId, key, opts) {
  const cur = String(_stabPref(plotId, key));
  return `<span class="fl-seg-group sm" role="group">${opts.map(([v, label, title]) => {
    const on = String(v) === cur;
    return `<button class="fl-seg${on ? ' on' : ''}" aria-pressed="${on}" onclick="_stabSetPref('${plotId}', '${key}', '${v}')"${_stabTip(title)}>${esc(label)}</button>`;
  }).join('')}</span>`;
}
// `offTip`: greyed out with that reason (another control is overriding it); the
// stored value is kept, so it comes back as it was.
function _stabCheck(plotId, key, label, title, offTip) {
  const on = !!_stabPref(plotId, key);
  if (offTip) return `<label class="stab-check is-off"${_stabTip(offTip)}><input type="checkbox" disabled ${on ? 'checked' : ''}><span>${esc(label)}</span></label>`;
  return `<label class="stab-check"${_stabTip(title)}><input type="checkbox" ${on ? 'checked' : ''} onchange="_stabSetPref('${plotId}', '${key}', this.checked)"><span>${esc(label)}</span></label>`;
}
// Checkbox for membership in a multi-select set (Nelson rules, σ bands, …).
function _stabSetCheck(plotId, key, val, label, title) {
  const on = _stabPlotInSet(plotId, key, val);
  return `<label class="stab-check"${_stabTip(title)}><input type="checkbox" ${on ? 'checked' : ''} onchange="_stabTogglePrefSet('${plotId}', '${key}', '${val}')"><span>${esc(label)}</span></label>`;
}
const _stabLbl = t => `<span style="${_STAB_CTL_LBL}">${esc(t)}</span>`;
// Grid lines: stored as hideGrid (unset = shown) so every existing saved
// preference keeps its grid; the checkbox reads "Grid lines" (checked = on).
function _stabGridOn(plotId) { return !_stabPref(plotId, 'hideGrid'); }
function _stabGridCheck(plotId) {
  const on = _stabGridOn(plotId);
  return `<label class="stab-check"><input type="checkbox" ${on ? 'checked' : ''} onchange="_stabSetPref('${plotId}', 'hideGrid', !this.checked)"><span>Grid lines</span></label>`;
}

// --- Trend plot controls ---
// Placed AROUND the chart, next to what each one changes, instead of one long
// strip above it: line/marker options centred above the legend, and both axis
// groups (Y then X) on the row under the chart.
// The engine's controls row stays empty for this plot (see _stabRenderTrend).
function _stabTrendControlsHtml() { return ''; }
const _STAB_CTL_LBL = 'font-size:10.5px;font-weight:600;color:var(--dk-faint, #94a3b8);text-transform:uppercase;letter-spacing:.04em;margin-right:2px';
// A label and its buttons wrap as ONE unit, so a narrow screen never leaves
// "LABELS" stranded at the end of a line with its buttons on the next.
// It still moves to a new line as a unit; only a group wider than the whole row
// (Nelson rules on a phone) wraps inside itself instead of spilling out.
const _stabGrp = inner => `<span style="display:inline-flex;align-items:center;gap:4px 6px;flex-wrap:wrap;max-width:100%">${inner}</span>`;
// Value, or the change from each series' own first test (Jun, 31 Oct): formulas that start at 3,200 and 4,100 cP
// share one scale, and "lost 12%" reads straight off it. A change has no spec, log scale or typed range, so those
// controls step aside while it's on.
function _stabTrendYCtlHtml() {
  const rel = _stabTrendRel();
  const off = _stabYRange('trend') ? flMsg('ui.stab.y_range_off', null, "Off while a Y range is set") : '';
  return _stabGrp(_stabLbl('Y axis') + _stabSeg('trend', 'yMode', [
      ['value', 'Value', ''],
      ['pct', '% change', flMsg('ui.stab.pct_tip', null, "Change from each series’ first test (T₀), in %")],
      ['delta', 'Change', flMsg('ui.stab.delta_tip', null, "Change from each series’ first test (T₀), in its unit")]]))
    + (rel ? '' : _stabGrp(_stabSeg('trend', 'yScale', [
      ['linear', 'Linear', ''],
      ['log', 'Log', flMsg('ui.stab.log_tip', null, "For values spanning orders of magnitude")]])))
    + _stabGrp(_stabCheck('trend', 'yZero', 'Include 0', rel ? 'Off = fit to the data; 0 is T₀' : 'Off = fit to the data', rel ? '' : off)
      + (rel ? '' : _stabCheck('trend', 'lockYToSpec', flMsg('ui.stab.lock_y_spec', null, "Lock Y to spec"), flMsg('ui.stab.lock_y_spec_tip', null, "Zoom Y to the spec range"), off)
      + _stabYRangeHtml('trend')));
}

// ---- Typed Y range ------------------------------------------------------
// The axis auto-fits the readings, which is right most of the time and wrong
// in two cases: comparing charts by eye (each one re-fits, so a 2 % drift and a
// 20 % drift fill the same height) and reading a value against a fixed frame
// (pH on 0–14). So the min and max can be typed in.
// Kept per plot AND per parameter, since pH 0–14 means nothing for a viscosity
// in cP. Either end may be left blank: that end stays automatic. A set range
// overrides Include 0, Lock Y to spec and the headroom, and is applied exactly.
// The hard part is honesty: a range can hide readings, including the one out
// of spec, so the chip counts what it hides and says so in amber.
function _stabYRange(plotId) {
  const all = _stabPref(plotId, 'yRanges');
  const r = (all && typeof all === 'object') ? all[_stabState.parameter] : null;
  if (!r || typeof r !== 'object') return null;
  const min = Number.isFinite(r.min) ? r.min : null;
  const max = Number.isFinite(r.max) ? r.max : null;
  if (min == null && max == null) return null;
  if (min != null && max != null && !(max > min)) return null;
  return { min, max };
}
// Chart.js scale bounds for a set range: a set end is a hard min / max, an open
// end keeps the automatic suggestion. A log axis can't start at 0 or below, so
// such a min is dropped there (the editor refuses it on log anyway).
function _stabYBounds(range, autoMin, autoMax, log) {
  const out = {};
  if (range && range.min != null && !(log && range.min <= 0)) out.min = range.min;
  else if (autoMin != null) out.suggestedMin = autoMin;
  if (range && range.max != null) out.max = range.max;
  else if (autoMax != null) out.suggestedMax = autoMax;
  return out;
}
// How many plotted readings fall outside the range. Written on each render;
// the chip reads it (and is patched in place when it was drawn first).
const _stabYHidden = {};
function _stabYCountHidden(plotId, values, range) {
  const n = !range ? 0 : (values || []).filter(v => v != null && isFinite(v)
    && ((range.min != null && v < range.min) || (range.max != null && v > range.max))).length;
  _stabYHidden[plotId] = n;
  document.querySelectorAll(`.stab-yr[data-plot="${plotId}"] .stab-yr-hidden`).forEach(el => {
    el.textContent = n ? ` · ${n} hidden` : '';
    el.closest('.stab-yr-chip')?.setAttribute('data-tip', _stabYChipTip(n));
  });
}
function _stabYChipTip(n) {
  return n ? flMsg('ui.stab.y_out_note', { n, verb: n === 1 ? flMsg('ui.stab.is_word', null, "is") : flMsg('ui.stab.are_word', null, "are"), edit: flMsg('ui.viz.yclick_edit', null, "Click to edit, × for automatic") }, "{{n}} reading{{verb}} outside this range and not drawn. {{edit}}")
    : flMsg('ui.viz.yclick_edit', null, "Click to edit, × for automatic");
}
const _stabYNum = v => (v == null) ? '' : String(Number(Number(v).toPrecision(6)));
function _stabYRangeHtml(plotId) {
  const r = _stabYRange(plotId);
  if (!r) return `<span class="stab-yr" data-plot="${plotId}"><button class="stab-yr-btn" onclick="_stabYRangeEdit('${plotId}')" data-tip="Type a Y min and max">Set range</button></span>`;
  const txt = `${r.min != null ? _stabFmt(r.min) : 'auto'} – ${r.max != null ? _stabFmt(r.max) : 'auto'}`;
  const n = _stabYHidden[plotId] || 0;
  return `<span class="stab-yr" data-plot="${plotId}"><span class="stab-yr-chip"${_stabTip(_stabYChipTip(n))}>`
    + `<button onclick="_stabYRangeEdit('${plotId}')">Y ${esc(txt)}<span class="stab-yr-hidden">${n ? ` · ${n} hidden` : ''}</span></button>`
    + `<button class="stab-yr-x" onclick="_stabSetYRange('${plotId}', null)" aria-label="Automatic Y range">×</button></span></span>`;
}
// Swap the button / chip for two fields IN PLACE (a refresh would rebuild the
// chart under the cursor). Prefilled with the set range, else with what the
// axis shows now, so a small nudge is a small edit.
function _stabYRangeEdit(plotId) {
  const host = document.querySelector(`.stab-yr[data-plot="${plotId}"]`);
  if (!host) return;
  const r = _stabYRange(plotId);
  const sc = (_stabChart && _stabChart.scales && _stabChart.scales.y) || null;
  const lo = r ? r.min : (sc ? sc.min : null), hi = r ? r.max : (sc ? sc.max : null);
  const unit = _stabYUnit[plotId] || '';
  host.innerHTML = `<input type="text" inputmode="decimal" class="stab-yr-min" placeholder="min" aria-label="Y min" value="${esc(_stabYNum(lo))}">`
    + `<span>–</span><input type="text" inputmode="decimal" class="stab-yr-max" placeholder="max" aria-label="Y max" value="${esc(_stabYNum(hi))}">`
    + (unit ? `<span class="stab-yr-unit">${esc(unit)}</span>` : '')
    + `<button class="stab-yr-btn" style="border-style:solid" onclick="_stabYRangeApply('${plotId}')">Apply</button>`
    + `<button class="stab-yr-btn" style="border:0" onclick="vizEngine.refresh()" aria-label="Cancel">Cancel</button>`;
  host.querySelectorAll('input').forEach(inp => inp.addEventListener('keydown', e => {
    // Esc also resets the box zoom (js/charts.js); here it only closes the fields.
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); _stabYRangeApply(plotId); }
    else if (e.key === 'Escape') { e.preventDefault(); vizEngine.refresh(); }
  }));
  const first = host.querySelector('.stab-yr-min');
  if (first) { first.focus(); first.select(); }
}
// Blank = automatic for that end. Commas are thousands separators unless the
// value only makes sense as a decimal comma ("2,5").
function _stabYParse(s) {
  let t = String(s == null ? '' : s).trim().replace(/\s+/g, '');
  if (!t) return null;
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, '');
  else t = t.replace(',', '.');
  const v = Number(t);
  return Number.isFinite(v) ? v : NaN;
}
function _stabYRangeApply(plotId) {
  const host = document.querySelector(`.stab-yr[data-plot="${plotId}"]`);
  if (!host) return;
  const minEl = host.querySelector('.stab-yr-min'), maxEl = host.querySelector('.stab-yr-max');
  const min = _stabYParse(minEl && minEl.value), max = _stabYParse(maxEl && maxEl.value);
  const bad = (el, msg) => { if (el) { el.style.borderColor = '#dc2626'; el.focus(); } if (typeof toast === 'function') toast(msg); };
  if (Number.isNaN(min)) return bad(minEl, flMsg('ui.stab.y_min_bad', null, "Y min isn’t a number"));
  if (Number.isNaN(max)) return bad(maxEl, flMsg('ui.stab.y_max_bad', null, "Y max isn’t a number"));
  if (min != null && max != null && !(max > min)) return bad(maxEl, flMsg('ui.stab.y_order_bad', null, "Y max has to be above Y min"));
  if (min != null && min <= 0 && plotId === 'trend' && _stabPref('trend', 'yScale') === 'log') return bad(minEl, flMsg('ui.stab.y_log_bad', null, "A log axis has to start above 0"));
  _stabSetYRange(plotId, (min == null && max == null) ? null : { min, max });
}
function _stabSetYRange(plotId, range) {
  const all = { ...((_stabPref(plotId, 'yRanges') && typeof _stabPref(plotId, 'yRanges') === 'object') ? _stabPref(plotId, 'yRanges') : {}) };
  if (range) all[_stabState.parameter] = range; else delete all[_stabState.parameter];
  _stabSetPref(plotId, 'yRanges', all);
}
// The unit shown beside the fields, captured at render.
const _stabYUnit = {};
function _stabTrendSeriesCtlHtml() {
  return _stabGrp(_stabLbl('Points') + _stabSeg('trend', 'pointSize', [
      ['small', 'sm', flMsg('ui.stab.small_markers', null, "Small markers")], ['medium', 'md', flMsg('ui.stab.medium_markers', null, "Medium markers")], ['large', 'lg', flMsg('ui.stab.large_markers', null, "Large markers")]]))
    + _stabGrp(_stabLbl('Labels') + _stabSeg('trend', 'pointLabels', [
      ['off', 'off', ''], ['value', 'value', ''], ['date', 'date', '']]))
    + _stabGrp(_stabOverlayToggle('showTrend', flMsg('ui.stab.trend_line_cap', null, "Trend line"), flMsg('ui.stab.linear_fit_tip', null, "Linear fit, slope in Insights"))
      + _stabCheck('trend', 'ciBand', '95% CI band', flMsg('ui.stab.around_trend', null, "Around the trend line"))
      // Always offered: ticking it switches on whatever it needs (see _stabProjCheckHtml).
      + _stabProjCheckHtml()
      + (_stabTrendHasConditions() ? _stabCondCheckHtml() : ''));
}
// Grid lines sits with the axes under the chart (build 29j, Jun): it changes how
// the axes are drawn, not what is plotted, so it belongs in the bottom row.
function _stabTrendXCtlHtml() {
  return _stabGrp(_stabLbl('X axis') + _stabSeg('trend', 'xMode', [
    ['date', 'Date', ''],
    ['elapsed', 'Elapsed', flMsg('ui.stab.months_since_t0', null, "Time since each series’ T₀: its study day 0, else its first test")]]))
    + _stabGrp(_stabGridCheck('trend'));
}

// The By-condition checkbox. Ticked whenever the split is in EFFECT, including
// when the mixture forced it, so the control never disagrees with the chart.
function _stabCondCheckHtml() {
  const forced = _stabCondAutoSplit();
  const on = _stabByConditionEff();
  const tip = forced
    ? flMsg('ui.stab.cond_forced_tip', { n: _stabCondCount() }, "{{n}} storage conditions, so split. Untick to pool")
    : flMsg('ui.stab.one_per_cond', null, "One line per storage condition");
  return `<label class="stab-check"${_stabTip(tip)}><input type="checkbox" ${on ? 'checked' : ''} onchange="${forced ? '_stabPoolConditions()' : `_stabSetPref('trend', 'byCondition', this.checked)`}"><span>${flMsg('ui.stab.by_condition', null, "By condition")}${forced ? ' <span style="color:var(--dk-amber-fg, #b45309)">·</span>' : ''}</span></label>`;
}
// One line under the chart when the split was forced, so the reason is on screen
// and not only in a tooltip.
function _stabCondNoteHtml() {
  if (!_stabCondAutoSplit()) return '';
  return `<div class="fl-note warn" style="margin-top:6px">
    <span>${flMsg('ui.stab.cond_note_pre', null, "Split by condition: this selection mixes")} <strong>${_stabCondCount()}</strong> ${flMsg('ui.stab.cond_note_suf', null, "storage conditions, and pooling them would average the arms on every shared date.")}</span>
    <button type="button" class="btn btn-secondary btn-sm" onclick="_stabPoolConditions()" data-tip="The mean of the conditions on each date">${flMsg('ui.stab.pool_anyway', null, "Pool anyway")}</button>
  </div>`;
}

// True when the current selection's points carry any captured run condition —
// gates the "By condition" toggle so it only appears when it can do something.
function _stabTrendHasConditions() {
  return _stabState.formulationIds.some(fid =>
    (_stabFilteredDataFor(fid).points || []).some(p => p.cond && p.cond.trim()));
}

// --- Control chart controls ---
function _stabControlControlsHtml() {
  return _stabControlsRow(
    _stabGrp(_stabLbl(flMsg('ui.stab.nelson_rules', null, "Nelson rules"))
      + _stabSetCheck('control', 'rules', '1', 'R1 ±3σ',     flMsg('ui.stab.nelson_r1', null, "Any point beyond ±3σ"))
      + _stabSetCheck('control', 'rules', '2', 'R2 run-9',   flMsg('ui.stab.nelson_r2', null, "9 in a row on one side of center"))
      + _stabSetCheck('control', 'rules', '3', 'R3 trend-6', flMsg('ui.stab.nelson_r3', null, "6 in a row rising or falling")))
    + _stabGrp(_stabLbl('Center') + _stabSeg('control', 'centerLine', [
      ['mean', 'X̄ mean', ''],
      ['median', 'median', flMsg('ui.stab.robust_outliers', null, "Robust to outliers")]]))
    + _stabGrp(_stabLbl('σ bands')
      + _stabSetCheck('control', 'sigmaBands', '1', '±1σ', flMsg('ui.stab.inner_zone', null, "Inner zone"))
      + _stabSetCheck('control', 'sigmaBands', '2', '±2σ', flMsg('ui.stab.warning_lines', null, "Warning lines"))
      + _stabSetCheck('control', 'sigmaBands', '3', '±3σ', flMsg('ui.stab.control_limits_full', null, "Control limits (UCL / LCL)")))
    + _stabGrp(_stabLbl('Labels') + _stabSeg('control', 'pointLabels', [
      ['off', 'off', ''], ['value', 'value', ''], ['date', 'date', '']])));
}
// The axis controls sit UNDER the chart, as on the trend plot (build 39r): Y
// axis and Grid lines change how the axes are drawn, not what is plotted, so
// they belong beside the axes. Rendered by _stabRenderControl, not the row above.
// No Log here: control limits are mean ± kσ on the raw scale, and drawn on a
// log axis they'd look lopsided around a centre line that isn't centred.
function _stabControlAxesCtlHtml() {
  return _stabGrp(_stabLbl('Y axis')
      + _stabCheck('control', 'yZero', flMsg('ui.viz.include_zero', null, "Include 0"), flMsg('ui.stab.off_fit_data', null, 'Off = fit to the data'), _stabYRange('control') ? flMsg('ui.stab.y_range_off', null, "Off while a Y range is set") : '')
      + _stabYRangeHtml('control'))
    + _stabGrp(_stabGridCheck('control'))
    + _stabGrp(_stabCheck('control', 'mrChart', flMsg('ui.stab.moving_range', null, "Moving range"), flMsg('ui.stab.mr_tip', null, "Each jump from the point before; σ is their mean ÷ 1.128")));
}

// --- Histogram controls ---
function _stabHistogramControlsHtml() {
  return _stabControlsRow(
    _stabGrp(_stabLbl('Bins') + _stabSeg('histogram', 'bins', [
      ['auto', 'auto', '2√n bins'], ['5', '5', ''], ['10', '10', ''],
      ['15', '15', ''], ['20', '20', ''], ['30', '30', flMsg('ui.stab.only_large_n', null, "Only when n is large")]]))
    + _stabGrp(_stabLbl('Overlays')
      + _stabCheck('histogram', 'showMean',   'Mean',       '')
      + _stabCheck('histogram', 'showMedian', 'Median',     '')
      + _stabCheck('histogram', 'showSigma',  '±1σ',        'Mean ± 1σ'))
    + _stabGrp(_stabCheck('histogram', 'byForm', flMsg('ui.stab.stack_formula', null, "Stack by formula"), flMsg('ui.stab.bin_share_tip', null, "Each formula's share of each bin"))
      + _stabCheck('histogram', 'showValues', flMsg('ui.stab.values', null, "Values"), flMsg('ui.stab.bin_count_tip', null, "Each bin's count"))
      + _stabGridCheck('histogram')));
}

// --- Drift table controls ---
function _stabDriftControlsHtml() {
  return _stabControlsRow(
    _stabGrp(_stabLbl(flMsg('ui.stab.sort_by', null, "Sort by")) + _stabSeg('drift', 'sortBy', [
      ['name', 'name', ''], ['slope', '|drift|', flMsg('ui.stab.largest_drift', null, "Largest monthly drift first")],
      ['r2', 'R²', flMsg('ui.stab.best_fit_first', null, "Best fit first")], ['ooc', 'OOC count', flMsg('ui.stab.most_ooc_first', null, "Most out-of-control points first")]]))
    + _stabGrp(_stabLbl('Project') + _stabSeg('drift', 'predictDays', [
      ['0', 'off', ''], ['30', '+30d', flMsg('ui.stab.extrap_30d', null, "Trend extrapolated 30 days")],
      ['90', '+90d', flMsg('ui.stab.extrap_90d', null, "Trend extrapolated 90 days")], ['365', '+1y', flMsg('ui.stab.extrap_1y', null, "Trend extrapolated 1 year")]])));
}

// --- Arrhenius controls ---
function _stabArrControlsHtml() {
  return _stabControlsRow(
    _stabGrp(_stabLbl(flMsg('ui.stab.predict_at', null, "Predict at")) + _stabSeg('arrhenius', 'at', [
      ['5', '5 °C', 'Refrigerated'], ['25', '25 °C', flMsg('ui.stab.zone_i_ii', null, "Long-term, climatic zones I–II")], ['30', '30 °C', flMsg('ui.stab.zone_iii_iv', null, "Long-term, climatic zones III–IV")]]))
    + _stabGrp(_stabLbl('Order') + _stabSeg('arrhenius', 'order', [
      ['zero', 'Zero', flMsg('ui.stab.zero_order_tip', null, "A steady change per month")], ['first', 'First', flMsg('ui.stab.first_order_tip', null, "A steady % change per month")]]))
    + _stabGrp(_stabCheck('arrhenius', 'ciBand', '95% CI band', flMsg('ui.stab.around_fit', null, "Around the fit"))));
}
// Under the chart, as on the trend: Log keeps Arrhenius a straight line, Linear shows the curve; 1/T or plain °C.
function _stabArrAxesCtlHtml() {
  const lin = _stabPref('arrhenius', 'yScale') === 'linear';
  return _stabGrp(_stabLbl('Y axis') + _stabSeg('arrhenius', 'yScale', [
      ['log', 'Log', flMsg('ui.stab.fit_straight', null, "The fit is a straight line")], ['linear', 'Linear', flMsg('ui.stab.fit_curve', null, "The fit as the curve it is")]])
      + _stabCheck('arrhenius', 'yZero', 'Include 0', 'Off = fit to the data', lin ? '' : flMsg('ui.stab.linear_only', null, "Linear only")))
    + _stabGrp(_stabLbl('X axis') + _stabSeg('arrhenius', 'xMode', [
      ['invT', '1/T', flMsg('ui.stab.invt_tip', null, "Temperature on a 1/T scale: the fit is a straight line")], ['c', '°C', flMsg('ui.stab.even_temp_tip', null, "Temperatures evenly spaced")]]))
    + _stabGrp(_stabGridCheck('arrhenius'));
}
// Shelf life's axis, under the bars.
function _stabShelfAxesCtlHtml() {
  return _stabGrp(_stabLbl('X axis') + _stabSeg('shelf', 'xUnit', [['mo', 'Months', ''], ['yr', 'Years', '']]))
    + _stabGrp(_stabGridCheck('shelf'));
}
const _STAB_AXES_ROW = 'display:flex;justify-content:center;align-items:center;gap:6px 18px;flex-wrap:wrap;padding-top:6px';

// --- Time points controls ---
function _stabTpControlsHtml() {
  return _stabControlsRow(
    _stabGrp(_stabLbl(flMsg('ui.stab.cells', null, "Cells")) + _stabSeg('timepoints', 'cells', [['marks', flMsg('ui.stab.pass_fail', null, "Pass / fail"), ''], ['values', flMsg('ui.stab.values', null, "Values"), flMsg('ui.stab.values_tip', null, "Each time point’s value")]]))
    + _stabGrp(_stabLbl(flMsg('ui.stab.sort_by', null, "Sort by")) + _stabSeg('timepoints', 'sortBy', [['item', 'item', ''], ['next', flMsg('ui.stab.next_pull', null, "next pull"), flMsg('ui.stab.overdue_soonest', null, "Overdue and soonest first")]]))
    + `<span style="display:inline-flex;gap:6px;flex-wrap:nowrap">`
    + `<button type="button" class="btn btn-secondary btn-sm btn-mini" onclick="openStabPullScheduleModal()" data-tip="${flMsg('ui.stab.pull_schedule_tip', null, "Each formula’s pull months; blank keeps the standard schedule")}" style="font-size:11.5px;padding:2px 10px">${flMsg('ui.stab.pull_schedule', null, "Pull schedule")}</button>`
    + `<button type="button" class="btn btn-secondary btn-sm btn-mini" onclick="stabPrintPullList(_stabState.formulationIds.map(_stabItemFormulaId))" data-tip="Print the pulls overdue or due in the next ${_STAB_PULL_LIST_D} days, with sample barcodes" style="font-size:11.5px;padding:2px 10px">Pull list${_stabPullsLocked() ? ' <span class="fl-pro" aria-hidden="true"></span>' : ''}</button>`
    + `<button type="button" class="btn btn-secondary btn-sm btn-mini" onclick="stabExportPullCalendar(_stabState.formulationIds.map(_stabItemFormulaId))" data-tip="Every pull still ahead as a calendar file (.ics) for Outlook, Google or Apple Calendar" style="font-size:11.5px;padding:2px 10px">Calendar${_stabPullsLocked() ? ' <span class="fl-pro" aria-hidden="true"></span>' : ''}</button>`
    + `</span>`);
}
// Each shown formula's pull months, long-term and 35 °C and up; blank = the standard schedule. Saved on the formula.
function openStabPullScheduleModal() {
  const ids = [...new Set((_stabState.formulationIds || []).map(_stabItemFormulaId).filter(Boolean))];
  const forms = ids.map(id => (db.formulations || []).find(f => f && f.id === id)).filter(Boolean);
  if (!forms.length) { toast(flMsg('ui.stab.pick_formula_first', null, "Pick a formula first.")); return; }
  const join = a => a.join(', ');
  const IN = 'width:100%;box-sizing:border-box;font-variant-numeric:tabular-nums';
  const rowsHtml = forms.map((f, i) => {
    const plan = _stabTpPlanOf(f.id), t = stabTargetShelfLife(f.id);
    return `<tr>
      <td style="padding:4px 8px 4px 0;font-weight:600;font-size:13px">${esc(f.name || f.uid || 'Formula')}</td>
      <td style="padding:4px 6px"><input id="stab-pl-long-${i}" value="${esc(_stabPullsText(plan.long))}" placeholder="${esc(join(_stabTpLadder(25, t ? t.months : null)))}" style="${IN}"></td>
      <td style="padding:4px 0 4px 6px"><input id="stab-pl-acc-${i}" value="${esc(_stabPullsText(plan.accel))}" placeholder="${esc(join(_STAB_PULLS_ACCEL))}" style="${IN}"></td>
    </tr>`;
  }).join('');
  const TH = 'text-align:left;font-size:11px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em;padding:0 6px 4px';
  const onSave = () => {
    const next = [];
    for (let i = 0; i < forms.length; i++) {
      const pick = (k) => _stabTpParsePulls((document.getElementById(`stab-pl-${k}-${i}`) || {}).value);
      const long = pick('long'), accel = pick('acc');
      const bad = long.error || accel.error;
      if (bad) { flRefuse(flMsg('ui.stab.bad_pull_num', { bad }, "“{{bad}}” isn’t a number of months or weeks (e.g. 3, 6, 12 or 2 wk)."), long.error ? `stab-pl-long-${i}` : `stab-pl-acc-${i}`); return false; }
      next.push([forms[i], long.pulls, accel.pulls]);
    }
    const todo = [];
    next.forEach(([f, long, accel]) => {
      const was = _stabTpPlanOf(f.id);
      if (_stabPullsText(was.long) === _stabPullsText(long) && _stabPullsText(was.accel) === _stabPullsText(accel)) return;
      todo.push([f, (long.length || accel.length) ? { ...(long.length ? { long } : {}), ...(accel.length ? { accel } : {}) } : null]);
    });
    const save = (reason) => {
      let changed = 0;
      todo.forEach(([f, val]) => {
        try {
          if (reason && needs.some(([x]) => x === f)) window.__pro.setReason('formulation', f.id, reason);
          updateFormulation(f.id, { stabilityPulls: val, versionNote: val ? flMsg('ui.stab.schedule_set', null, "Stability pull schedule set") : flMsg('ui.stab.schedule_cleared', null, "Stability pull schedule cleared") });
          changed++;
        } catch (e) { console.warn('[pull schedule]', e); }
      });
      try { if (typeof vizEngine !== 'undefined') vizEngine.refresh(); } catch (_) {}
      toast(changed ? flMsg('ui.stab.schedule_saved', { n: changed }, "✓ Pull schedule saved on {{n}} formulas.") : flMsg('ui.stab.nothing_changed', null, "Nothing changed."), changed ? 'success' : undefined);
    };
    // 3C-6 (Part 11 on, Team): approved or released formulas need a reason. Asked here, once, before anything is saved,
    // and passed to each save (Change spec's way), so "saved" is said only once it is (the Pro session's point, 1 Nov).
    const needs = todo.filter(([f]) => typeof flReasonNeeded === 'function' && flReasonNeeded('formulation', f));
    if (!needs.length || !(window.__pro && window.__pro.setReason)) { save(''); return; }
    const f0 = needs[0][0], more = needs.length > 1 ? ` and ${needs.length - 1} more` : '';
    setTimeout(() => promptModal({
      title: flMsg('ui.test.reason_for_change', null, "Reason for change"),
      message: `${flMsg('ui.stab.reason_msg', { what: `${esc(f0.uid || '')}${f0.name ? ' · ' + esc(f0.name) : ''}${more}`, verb: needs.length === 1 ? flMsg('ui.stab.is_word', null, "is") : flMsg('ui.stab.are_word', null, "are") }, "{{what}} {{verb}} approved or released. Saving the pull schedule is recorded in the audit trail with your reason (Part 11 controls). An approved formula keeps its approval.")}`,
      placeholder: flMsg('ui.stab.reason_ph', null, "e.g. accelerated study adds 1 and 2 week pulls"),
      confirmLabel: flMsg('ui.pro.save_change', null, "Save change"),
      onSubmit: (v) => save(v),
      onCancel: () => toast(flMsg('ui.stab.reason_required', null, "Nothing saved: changing approved work needs a reason.")),
    }), 0);
  };
  showModal(flMsg('ui.stab.pull_schedule', null, "Pull schedule"), `
    <div style="font-size:12.5px;color:var(--text-muted);margin-bottom:10px">Months from T₀, comma-separated; weeks as 1, 2, 4 wk. Blank keeps the standard schedule shown.</div>
    <table style="width:100%;border-collapse:collapse"><thead><tr>
      <th style="${TH};padding-left:0">Formula</th><th style="${TH}">Long-term</th><th style="${TH}">35 °C and up</th>
    </tr></thead><tbody>${rowsHtml}</tbody></table>`, onSave, forms.length > 1, null, 'Save');
  setTimeout(() => { const el = document.getElementById('stab-pl-long-0'); if (el) el.focus(); }, 30);
}

// --- Shelf life controls ---
function _stabShelfControlsHtml() {
  return _stabControlsRow(
    _stabGrp(_stabLbl(flMsg('ui.stab.sort_by', null, "Sort by")) + _stabSeg('shelf', 'sortBy', [
      ['short', 'shortest', flMsg('ui.stab.shortest_shelf', null, "Shortest shelf life first")], ['name', 'name', '']])));
}

// ---- Render dispatcher + plot implementations -----------------------

// Engine-compatible customPlots wrapping the existing _stabRender*
// implementations. Each plot exposes:
//   - render(items, params, cellGrid, body)  — chart/table goes here
//   - controls(state) -> htmlString          — pill row docked above body
//
// Formal SPC tooling (I-MR control charts + Nelson rules, histograms, drift /
// shelf-life projection) is Pro — the buyer running these is a lab paying for
// QC software already (Minitab, JMP, InfinityQS…); Trend over time is the
// table-stakes "watch a value over time" view every user gets (Jun,
// 2026-09-21 — reverses the 2026-06-04 "keep it free" call in js/features.js,
// see the comment there for the full history).
function _stabSpcLocked() { return (typeof hasFeature === 'function') && !hasFeature('stability.spcPlots'); }
function _stabPullsLocked() { return (typeof hasFeature === 'function') && !hasFeature('stability.pullTools'); }
// Stability first (how it moves, where the study stands, when it fails, the numbers), SPC after (Jun, 31 Oct).
const _STAB_CUSTOM_PLOTS = [
  { id: 'trend',     label: flMsg('ui.stab.plot_trend', null, "Trend over time"),   tier: 2,
    controls: () => _stabTrendControlsHtml(),
    render: (_i,_p,_g, wrap) => { _stabRenderTrend(wrap); _stabBackMount(wrap); } },
  { id: 'allparams', label: flMsg('ui.stab.plot_allparams', null, "All parameters"),    tier: 2,
    caption: 'Every parameter at once, by storage condition; the one that crosses spec first limits shelf life.',
    captionTip: 'One trend per parameter, by storage condition; spec band shaded, failing readings red. Order: out of spec now, then soonest to cross spec (Pro), then the rest. Click a tile for its full trend.',
    render: (_i,_p,_g, wrap) => _stabRenderAllParams(wrap) },
  { id: 'timepoints', label: flMsg('ui.stab.plot_timepoints', null, "Time points"),     tier: 2,
    controls: () => _stabTpControlsHtml(),
    caption: flMsg('ui.stab.tp_caption', null, "Each storage condition’s tests by time point from T₀, gaps, and the next pull with its date."),
    captionTip: flMsg('ui.stab.tp_caption_tip', null, "One row per item and storage condition, one column per time point (weeks, then months, from the item’s first test). Skipped: a later time point was tested but not this one. Next: the next pull on the formula’s own Pull schedule, else a standard one, 1, 2, 3 and 6 months at 35 °C and above, else 1, 2, 3, 6, 9, 12, 18, 24 and 36 months up to the target shelf life. Click a cell for its readings."),
    render: (_i,_p,_g, wrap) => _stabRenderTimepoints(wrap) },
  { id: 'shelf',     label: flMsg('ui.stab.plot_shelf', null, "Shelf life"),        tier: 2,
    proLocked: _stabSpcLocked, proKey: 'stability.spcPlots', proCopy: 'stability.shelfLife',
    // Nothing projects: no Sort by and no key for bars that aren't drawn; the message says why (52c).
    controls: () => _stabShelfAny() ? _stabShelfControlsHtml() : '',
    caption: () => _stabShelfAny() ? flMsg('ui.stab.shelf_caption', null, "Months from T₀ to the spec crossing: solid to the 95% bound, pale to the trend’s estimate; dashes mark the target.") + ` ${flMsg('ui.stab.shelf_by_one', { p: _stabState.parameter || flMsg('ui.stab.sel_param', null, "the selected parameter") }, "By {{p}} alone; All parameters shows which one limits shelf life.")}` : '',
    captionTip: flMsg('ui.stab.shelf_caption_tip', null, "The shelf-life projection from Insights, one bar per series: the solid part ends where the conservative 95% bound crosses spec (ICH Q1E), the pale part where the trend line does. The dashed tick is the formula’s target shelf life. Click a bar to see it on the trend."),
    render: (_i,_p,_g, wrap) => _stabRenderShelf(wrap) },
  { id: 'arrhenius', label: flMsg('ui.stab.plot_arrhenius', null, "Arrhenius"),         tier: 2,
    proLocked: _stabSpcLocked, proKey: 'stability.spcPlots', proCopy: 'stability.shelfLife',
    controls: () => _stabArrControlsHtml(),
    caption: flMsg('ui.stab.arr_caption', null, "Rate of change at each storage temperature, fitted to predict the rate and shelf life at a cooler one, with a 95% CI."),
    captionTip: flMsg('ui.stab.arr_caption_tip', null, "Each storage condition with a temperature in its name and 3+ test dates gives a rate (the slope per month). ln(rate) against 1/T is a straight line (Arrhenius), extended to the temperature picked under Predict at. The shaded band is the 95% confidence interval: each rate’s own scatter carried through the fit, or the rates’ scatter about the line when that is wider. The table gives the activation energy, Q10, the predicted rate and shelf life there with their 95% CI, and the real-time projection when that temperature was tested too."),
    render: (_i,_p,_g, wrap) => _stabRenderArrhenius(wrap) },
  { id: 'drift',     label: flMsg('ui.stab.plot_drift', null, "Drift table"),       tier: 2,
    proLocked: _stabSpcLocked, proKey: 'stability.spcPlots',
    controls: () => _stabDriftControlsHtml(),
    render: (_i,_p,_g, wrap) => _stabRenderDriftTable(wrap) },
  { id: 'control',   label: flMsg('ui.stab.plot_control', null, "Control chart"), tier: 2, tip: flMsg('ui.stab.individuals_tip', null, "Individuals chart: one value per test date"),
    proLocked: _stabSpcLocked, proKey: 'stability.spcPlots',
    controls: () => _stabControlControlsHtml(),
    render: (_i,_p,_g, wrap) => { _stabRenderControl(wrap); _stabBackMount(wrap); } },
  { id: 'histogram', label: flMsg('ui.stab.plot_histogram', null, "Histogram"),         tier: 2,
    proLocked: _stabSpcLocked, proKey: 'stability.spcPlots',
    controls: () => _stabHistogramControlsHtml(),
    caption: 'Every reading in the date window, binned; overlays mark mean, median and ±1σ.',
    captionTip: 'Every reading of the parameter in the date window, binned (Bins sets how many); Stack by formula splits each bar by formula, and the overlays mark the mean, median and ±1σ.',
    render: (_i,_p,_g, wrap) => _stabRenderHistogram(wrap) },
];

// Backwards-compatible shim — the old code path was
// _stabRenderChart() rebuilds the chart canvas directly. Now the
// viz engine owns the chart card, so we just ask it to refresh.
// (Many event handlers in this file still call _stabRenderChart;
// keeping the name avoids touching all of them.)
// Keep Open in → Test reports' count in step with the picks / parameter /
// date range (every change funnels through _stabRenderChart).
function _stabRefreshOpenBtn() {
  const p = document.getElementById('stab-open-picks'); if (p) p.innerHTML = _stabOpenPicksItem();
  const b = document.getElementById('stab-open-reports-n'); if (!b) return;
  b.textContent = String(_stabReportUids().length || '');
}
function _stabRenderChart() {
  _stabRefreshOpenBtn();
  if (_stabState.chartCollapsed) return;
  // Insights and the window chip sit above the plot, so they change size FIRST: the engine holds the Visualize card
  // where it is on screen while it redraws (_vizKeepSteady), and a box growing above it during that hold was read as
  // the card sliding down, so the page scrolled to follow it and the picker jumped up (Jun, 28 Oct: ticking the
  // first item "refocuses" the picker). Callers refreshing insights again after this redraw the same box.
  _stabRefreshInsights();
  // A new parameter or item changes what the window hides (14j).
  _stabRefreshWindowChip();
  if (typeof vizEngine !== 'undefined' && vizEngine.refresh) {
    vizEngine.refresh();
  }
}

// Chart.js measures its container at creation time. On the FIRST navigation
// into the view the flex layout can still be resolving when the chart is built,
// so it occasionally mounts at the wrong (or zero) size — and because the
// container size never CHANGES afterwards, Chart.js's own ResizeObserver never
// fires to correct it. The chart then stays blank until you leave and come back
// (a warm layout). Forcing a resize on the next couple of frames re-reads the
// now-settled container size and repaints. It's a cheap no-op when the size was
// already right, so it's safe to call after every chart build.
function _stabKickResize() {
  const kick = () => { try { if (_stabChart && typeof _stabChart.resize === 'function') _stabChart.resize(); } catch (_) {} };
  // ~2 frames out: lands just after the engine builds the chart (mount → rAF →
  // new Chart), so it corrects a chart born before the flex layout settled.
  requestAnimationFrame(() => requestAnimationFrame(kick));
  // Belt-and-suspenders for a slow first layout or a late font reflow that the
  // frame-based kick could still miss. resize() is idempotent, so a second call
  // is just a repaint.
  setTimeout(kick, 150);
}

// Delegate to the engine's shared visual helpers so customPlots match
// stock plots' palette, axis colors, and number formatting. The _stab*
// names are kept (renaming all call sites adds noise for zero value).
// vizEngine is loaded before stability.js per index.html order, so
// `vizEngine.helpers.*` is always defined by the time these run.
function _stabColor(i)      { return vizEngine.helpers.color(i); }
function _stabAlpha(hex, a) { return vizEngine.helpers.alpha(hex, a); }
function _stabFmt(v)        { return vizEngine.helpers.fmt(v); }
function _stabAxisColors()  { return vizEngine.helpers.axisColors(); }

// ---- PLOT 1: Trend over time ---------------------------------------

// Keep the spec limits on screen whenever the Spec band is on. Chart.js
// auto-ranges to the data, so a series sitting inside its band drew with the
// limits off-screen: you couldn't see how near the edge it runs, and a breach
// opened from Needs Attention showed no limit to breach. Returns the widened
// {yMin, yMax} (suggested bounds, so data outside the spec still shows).
function _stabSpecInView(yVals, specMin, specMax, yMin, yMax, logScale) {
  if (!_stabSpecOn() || (specMin == null && specMax == null)) return { yMin, yMax };
  const vals = (yVals || []).filter(v => v != null && isFinite(v));
  const lo = Math.min(...vals, specMin != null ? specMin : Infinity, specMax != null ? specMax : Infinity);
  const hi = Math.max(...vals, specMin != null ? specMin : -Infinity, specMax != null ? specMax : -Infinity);
  if (!isFinite(lo) || !isFinite(hi)) return { yMin, yMax };
  // Span data AND limits on whichever side they fall: a failing series sits
  // BELOW its minimum, so that limit needs the axis extended upward.
  const pad = (hi - lo) * 0.06 || Math.abs(hi) * 0.02 || 1;
  const newMin = lo - pad, newMax = hi + pad;
  if (!(logScale && newMin <= 0)) yMin = (yMin != null) ? Math.min(yMin, newMin) : newMin;
  yMax = (yMax != null) ? Math.max(yMax, newMax) : newMax;
  return { yMin, yMax };
}

// Chooser for an averaged point: one row per reading (opens its report) plus
// "Compare these N" (Compare Results, Tests mode, those reports ticked).
// Back from a point's report: blink that point once the trend has redrawn.
function flStabBlinkReturn(h) {
  if (!h) return;
  let tries = 0;
  // A Drift table row (its N readings), by its data-ret-key.
  if (h.ret) { _stabFlashRet(h.ret); return; }
  // A Histogram bar: dataset and bin.
  if (h.hist) {
    const bar = () => {
      tries++;
      const ch = _stabChart;
      const el = ch && ch.canvas && ch.canvas.isConnected && ch.config.type === 'bar' ? (ch.getDatasetMeta(h.hist.di).data || [])[h.hist.i] : null;
      if (!el || el.x == null) { if (tries < 30) setTimeout(bar, 100); return; }
      if (typeof flChartBlinkElement === 'function') flChartBlinkElement(ch, h.hist.di, h.hist.i);
    };
    setTimeout(bar, 150);
    return;
  }
  // A Time points cell (18 Nov): its table cell blinks, as an n= badge's does.
  if (h.tp) {
    const cell = () => {
      tries++;
      const b = [...document.querySelectorAll('button[data-tp-key]')].find(x => x.getAttribute('data-tp-key') === h.tp);
      if (!b) { if (tries < 30) setTimeout(cell, 100); return; }
      const td = b.closest('td') || b;
      if (td.scrollIntoView) td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      td.classList.remove('fl-blink'); void td.offsetWidth; td.classList.add('fl-blink');
      setTimeout(() => td.classList.remove('fl-blink'), 1800);
    };
    setTimeout(cell, 150);
    return;
  }
  const attempt = () => {
    tries++;
    // _retMeta: the control chart's and the moving range's points (18 Nov), dated like Trend's _pointMeta.
    const dated = d => d._pointMeta || d._retMeta;
    const ch = Object.values((typeof Chart !== 'undefined' && Chart.instances) || {}).find(c => c && c.canvas && c.canvas.isConnected && c.data && c.data.datasets.some(d => d.label === h.label && dated(d)));
    const di = ch ? ch.data.datasets.findIndex(d => d.label === h.label && dated(d)) : -1;
    const idx = di >= 0 ? dated(ch.data.datasets[di]).findIndex(m => m && m.date && m.date.toISOString().slice(0, 10) === h.date) : -1;
    const el = idx >= 0 ? ch.getDatasetMeta(di).data[idx] : null;
    if (!el || el.x == null) { if (tries < 30) setTimeout(attempt, 100); return; }
    if (typeof flChartBlinkElement === 'function') flChartBlinkElement(ch, di, idx);
  };
  setTimeout(attempt, 150);
}

function _stabPointChooser(evt, all, seriesLabel, unit, more) {
  // Shared readings menu (js/readings-menu.js) — same one Compare Results and
  // the DOE Matrix open from their n= badges.
  const day = (d) => (d && d.toISOString) ? d.toISOString().slice(0, 10) : '';
  if (typeof flReadingsMenu === 'function') flReadingsMenu(evt, all.map(r => ({ value: r.value, testId: r.testId, reportName: r.reportName, sampleUid: r.sampleUid, pf: r.pf, date: day(r.date), ...(r._grp ? { group: r._grp } : {}) })), { title: esc(seriesLabel || ''), unit, ...(more || {}) });
}

// ---- Nelson rules, in words ---------------------------------------------
// The pills over the control chart read "R1 ±3σ · R2 run-9 · R3 trend-6", so a
// flagged point says the same thing back, with the direction that broke it. A
// tooltip reading "Nelson rule 3" made the reader remember the numbering; "R3 ·
// six falling in a row" does not.
const _STAB_NELSON = {
  '1': { code: 'R1',
         short: (d) => d === 'below' ? flMsg('ui.stab.below_m3s', null, "below −3σ") : flMsg('ui.stab.above_p3s', null, "above +3σ"),
         long:  (d) => d === 'below' ? flMsg('ui.stab.nelson_below', null, "one point below the lower control limit (−3σ)") : flMsg('ui.stab.nelson_above', null, "one point beyond the upper control limit (+3σ)") },
  '2': { code: 'R2',
         short: (d) => `9 ${d === 'below' ? 'below' : 'above'} CL`,
         long:  (d) => `${flMsg('ui.stab.nine_row', { side: d === 'below' ? flMsg('ui.stab.below_lc', null, "below") : flMsg('ui.stab.above_lc', null, "above") }, "nine in a row {{side}} the center line")}` },
  '3': { code: 'R3',
         short: (d) => `6 ${d === 'down' ? 'falling' : 'rising'}`,
         long:  (d) => `${flMsg('ui.stab.six_row', { dir: d === 'down' ? flMsg('ui.stab.falling', null, "falling") : flMsg('ui.stab.rising', null, "rising") }, "six in a row all {{dir}}")}` },
};

// `long` in the tooltip, which has room; `short` in the list, which has sixteen
// of them to fit.
function _stabNelsonText(h, form) {
  const def = h && _STAB_NELSON[h.r];
  if (!def) return '';
  return `${def.code} ${(form === 'long' ? def.long : def.short)(h.dir)}`;
}

// The rules a point breaks, minus the ones switched off in the pills.
function _stabNelsonHits(cc, i) {
  const enabled = new Set((_stabState.plotPrefs.control.rules) || []);
  const list = (cc && cc.rules && cc.rules[i]) || [];
  return list.filter(h => enabled.has(String(h.r)));
}

// The list under the chart: every red dot, its date, its value and what broke,
// so the answer to "which rule went?" does not require hovering sixteen points.
// Each entry is a pill — the rule text has its own punctuation, so a separator
// between entries would read as part of it. Folded past six.
function _stabNelsonListHtml(cc, labels, values, unit) {
  const rows = [];
  (cc.rules || []).forEach((_, i) => {
    const hits = _stabNelsonHits(cc, i);
    if (!hits.length) return;
    // The control chart POOLS the selected series, so two arms measured on the
    // same day give two entries with the same date; the value tells them apart.
    const val = (values && values[i] != null) ? `${_stabFmt(values[i])}${unit ? ' ' + unit : ''}` : '';
    rows.push(`<span class="fl-ooc-item"><strong>${esc(labels[i] || '#' + (i + 1))}</strong>${val ? ' ' + esc(val) : ''} · ${esc(hits.map(h => _stabNelsonText(h)).join(' + '))}</span>`);
  });
  if (!rows.length) return '';
  // flMoreInlineHtml(restHtml, n): the visible part is whatever precedes it and
  // the rest expands IN PLACE — never a dead end (the +N more convention).
  const rest = rows.slice(6);
  const body = (rest.length && typeof flMoreInlineHtml === 'function')
    ? rows.slice(0, 6).join('') + flMoreInlineHtml(rest.join(''), rest.length)
    : rows.join('');
  return `<div style="font-size:11.5px;line-height:1.9;padding:4px 8px 0;text-align:center">
    <span data-tip="Against this series' own control limits. Spec is a separate check." style="color:var(--dk-muted, #64748b);white-space:nowrap"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#dc2626;vertical-align:1px;margin-right:4px"></span>red = control rule</span> · <span style="color:var(--dk-red-fg, #b91c1c);font-weight:600">⌖ Out of control (${rows.length}):</span> ${body}</div>`;
}
// Run flags an excursion makes (Jun, 5 Nov: a 3-test spike pulled the mean above every normal reading, so normal points
// went red for "9 in a row below center"): R2 points on the far side from an R1 point that clear on the median. Mean
// stays the default; this only offers the switch. 0 on the median, or with R2 off.
function _stabMedianHintCount(ys) {
  if (_stabPref('control', 'centerLine') === 'median' || !(_stabPref('control', 'rules') || []).includes('2')) return 0;
  const m = _stabIChart(ys, 'mean'), md = _stabIChart(ys, 'median');
  if (!m || !md) return 0;
  const hits = (l, r) => (l || []).filter(h => h.r === r);
  const dirs = new Set(m.rules.flatMap(l => hits(l, '1').map(h => h.dir)));
  return m.rules.filter((l, i) => hits(l, '2').some(h => dirs.has(h.dir === 'above' ? 'below' : 'above')) && !hits(md.rules[i], '2').length).length;
}
function _stabMedianHintHtml(ys) {
  const n = _stabMedianHintCount(ys);
  if (!n) return '';
  return `<div data-no-report style="font-size:11.5px;padding:2px 8px 0;text-align:center;color:var(--dk-muted, #64748b)"><span data-tip="High or low readings pull the mean, so normal points sit on one side of it.">${flMsg('ui.stab.run_flags', { n, verb: n === 1 ? flMsg('ui.stab.clears', null, "clears") : flMsg('ui.stab.clear_pl', null, "clear") }, "{{n}} run flag{{verb}} on the median.")}</span> <a onclick="_stabSetPref('control','centerLine','median')" style="color:var(--dk-blue-fg, #2563eb);cursor:pointer;text-decoration:underline">${flMsg('ui.stab.try_median', null, "Try median")}</a></div>`;
}

// ---- Box zoom (js/charts.js flChartBoxZoom) ------------------------------
// Drag a region on the trend or control chart to magnify it. The zoom is
// VISUAL: every number on the page (drift per month, projected crossing, the
// control limits, the OOC count) is computed over the selected DATE WINDOW, not
// over what happens to be on screen. So a zoomed chart says so, and offers to
// turn the region it is showing into the real window — one click, and the
// insight panel is describing the same stretch of time as the picture.
function _stabZoomChipHtml() {
  const win = (typeof flChartZoomState === 'function') ? flChartZoomState(_stabChart) : null;
  if (!win) return '';
  const span = _stabZoomDateSpan(win);
  const use = span
    ? `<button class="btn btn-secondary btn-sm" onclick="_stabZoomUseWindow()" title="Narrow the date window to ${esc(span.from)} → ${esc(span.to)} and recompute drift, projections and control limits over it">${flMsg('ui.stab.use_window', null, "Use this window")}</button>`
    : '';
  return `<span class="fl-zoom-chip"><span>Zoomed region${span ? ` · ${esc(span.from)} → ${esc(span.to)}` : ''} · numbers still cover <strong>${esc(_stabDateRangeLabel())}</strong></span>${use}<button class="btn btn-secondary btn-sm" onclick="_stabZoomReset()" title="Back to the full range (double-click the chart or press Esc)">${flMsg('ui.stab.zoom_reset', null, "Reset zoom")}</button></span>`;
}

// The x-extent of a zoom as dates — only meaningful on a date axis. The trend
// chart in "elapsed" x-mode plots months from each series' own T₀, so there is
// no single calendar window to hand back; that zoom stays purely visual.
// The trend chart's Date mode is a linear ms axis; the window it hands back is
// the first and last TEST DATE inside the region, like the category axis gave.
function _stabZoomDateSpan(win) {
  try {
    const x = win && win.x;
    if (!x) return null;
    let from, to;
    if (x.type === 'category') {
      const labels = (_stabChart && _stabChart.data && _stabChart.data.labels) || [];
      from = labels[Math.max(0, Math.round(x.min))];
      to = labels[Math.min(labels.length - 1, Math.round(x.max))];
    } else if (x.type === 'linear' && _stabChart && _stabChart.$stabDateAxis) {
      const days = [];
      ((_stabChart && _stabChart.data && _stabChart.data.datasets) || []).forEach(ds => {
        if (!ds._pointMeta) return;
        ds.data.forEach(pt => { if (pt && pt.x >= x.min && pt.x <= x.max) days.push(new Date(pt.x).toISOString().slice(0, 10)); });
      });
      if (!days.length) return null;
      days.sort();
      from = days[0]; to = days[days.length - 1];
    } else return null;
    if (!from || !to || !/^\d{4}-\d{2}-\d{2}$/.test(String(from)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(to))) return null;
    return { from: String(from), to: String(to) };
  } catch (_) { return null; }
}

// Date-mode x extent: first to last test date, padded 3% (at least a day) so
// the end points don't sit on the frame.
function _stabDateAxisRange(dayStrs) {
  const ms = (dayStrs || []).map(d => Date.parse(d + 'T00:00:00Z')).filter(isFinite);
  if (!ms.length) return {};
  const lo = Math.min(...ms), hi = Math.max(...ms);
  const pad = Math.max((hi - lo) * 0.03, 86400000);
  return { min: lo - pad, max: hi + pad };
}

// Calendar-aligned ticks for a ms axis: the smallest step (days, weeks,
// months, years) that keeps it to ~8 labels, on day / month / year boundaries.
// width (px) caps it further, so a phone's labels never run together: room for
// one label each, a day's being the widest.
function _stabCalendarTicks(minMs, maxMs, width) {
  const DAY = 86400000, MAX = 8;
  const fit = (px) => width > 0 ? Math.max(1, Math.min(MAX, width / px)) : MAX;
  const DAYS = fit(72), MONTHS = fit(56);
  if (!(isFinite(minMs) && isFinite(maxMs) && maxMs > minMs)) return { unit: 'day', values: isFinite(minMs) ? [minMs] : [] };
  const spanDays = (maxMs - minMs) / DAY;
  for (const st of [1, 2, 7, 14]) {
    if (spanDays / st > DAYS) continue;
    const step = st * DAY, values = [];
    for (let v = Math.ceil(minMs / step) * step; v <= maxMs; v += step) values.push(v);
    return { unit: 'day', values };
  }
  for (const st of [1, 2, 3, 6, 12, 24, 60, 120]) {
    if (spanDays / (st * 30.4375) > MONTHS) continue;
    const d0 = new Date(minMs), values = [];
    for (let m = d0.getUTCFullYear() * 12 + d0.getUTCMonth(); ; m++) {
      const v = Date.UTC(Math.floor(m / 12), m % 12, 1);
      if (v > maxMs) break;
      if (v >= minMs && m % st === 0) values.push(v);
    }
    return { unit: st >= 12 ? 'year' : 'month', values };
  }
  return { unit: 'year', values: [] };
}

function _stabCalendarTickLabel(v, unit) {
  const iso = new Date(v).toISOString();
  return unit === 'year' ? iso.slice(0, 4) : unit === 'month' ? iso.slice(0, 7) : iso.slice(0, 10);
}

// A custom window came from a button on the chart ("Use this window"), so the
// way back belongs there too — not only in the Date control, which is the one
// place that named it and is hidden whenever the controls are collapsed. It
// also persists between visits, and a silent window is how a drift line ends up
// fitted to two of twenty-four readings (the trap _stabDateForced exists for).
//
// Presets are deliberately not chipped: "last 90 d" is chosen in the very
// control that displays it.
// Test dates of the current parameter on the picked items: inside the window,
// and in all (14j). A remembered "last 90 d" showed 3 of a sample's 18 pulls
// with only the toolbar's "Date: last 90 d" to say so.
function _stabWindowCounts() {
  let shown = 0, total = 0;
  const graded = _stabGradedKind();
  (_stabState.formulationIds || []).forEach(id => {
    if (graded) {
      const raw = _stabGradedRawForItem(id).points || [];
      total += raw.length; shown += _stabInDateWindow(raw).length;
    } else {
      const raw = _stabDataForItem(id, _stabState.parameter) || {};
      total += (raw.points || []).length;
      shown += ((_stabFilteredDataFor(id, raw) || {}).points || []).length;
    }
  });
  return { shown, total };
}
// Shown for a custom window always, and for a preset one (30 d / 90 d / 1 y)
// whenever it hides some of the selection's test dates (14j).
function _stabWindowChipHtml() {
  const r = _stabDateRangeEff();
  if (r === 'all') return '';
  let c = { shown: 0, total: 0 };
  try { c = _stabWindowCounts(); } catch (_) {}
  const hides = c.total > 0 && c.shown < c.total;
  if (r !== 'custom' && !hides) return '';
  const counts = c.total ? flMsg('ui.stab.showing_dates', { shown: c.shown, total: c.total }, " · showing <strong>{{shown}}</strong> of {{total}} test dates") : '';
  return `<span class="fl-zoom-chip"><span>Window <strong>${esc(_stabDateRangeLabel())}</strong>${counts} · every number on this page covers it</span><button class="btn btn-secondary btn-sm" onclick="_stabWindowFullRange()" title="Back to every test date for this selection">${flMsg('ui.stab.window_show_all', null, "Show all dates")}</button></span>`;
}

function _stabRefreshWindowChip() {
  const host = document.getElementById('stab-window-chip');
  if (host) host.innerHTML = _stabWindowChipHtml();
}

function _stabWindowFullRange() {
  _stabSetDateRange('all');
}

function _stabZoomChanged() {
  const host = document.getElementById('stab-zoom-chip');
  if (host) host.innerHTML = _stabZoomChipHtml();
  // The moving range follows the control chart's dates.
  try {
    if (_stabMrChart && _stabMrChart.canvas && _stabMrChart.canvas.isConnected && _stabChart) {
      const xo = _stabChart.options.scales.x, mx = _stabMrChart.options.scales.x;
      mx.min = xo.min; mx.max = xo.max; _stabMrChart.update('none');
    }
  } catch (_) {}
}

function _stabZoomReset() {
  if (typeof flChartZoomReset === 'function') flChartZoomReset(_stabChart);
}

function _stabZoomUseWindow() {
  const win = (typeof flChartZoomState === 'function') ? flChartZoomState(_stabChart) : null;
  const span = _stabZoomDateSpan(win);
  if (!span) return;
  _stabState.dateFrom = span.from;
  _stabState.dateTo = span.to;
  // Goes through the same setter the Date control uses, so the window is
  // persisted and every consumer (_stabFilteredDataFor) picks it up. The chart
  // is rebuilt from the narrowed data, which is what clears the visual zoom.
  _stabSetDateRange('custom');
  if (typeof toast === 'function') toast(flMsg('ui.stab.window_toast', { from: span.from, to: span.to }, "Date window: {{from}} → {{to}}. Drift, projections and control limits now cover it."));
}

// Trend + control only. The histogram is bins and the drift plot is one bar per
// series, so there is nothing to magnify.
function _stabArmZoom() {
  if (typeof flChartBoxZoom !== 'function' || !_stabChart) return;
  flChartBoxZoom(_stabChart, { axes: 'xy', onChange: _stabZoomChanged });
  _stabZoomChanged();
}

// Months mode puts T₀ exactly on the left edge of the plot, where Chart.js clips
// a point in half (an explicit x min allows no overflow). Let points spill 12px
// left while the axis starts at 0; once the box zoom moves the start, clip as
// usual so points outside the zoom window stay hidden (36u).
const _stabT0ClipPlugin = {
  id: 'stabT0Clip',
  beforeUpdate(chart) {
    const xo = chart.options && chart.options.scales && chart.options.scales.x;
    const atOrigin = !xo || xo.min === undefined || +xo.min <= 0;
    (chart.data.datasets || []).forEach(ds => {
      if (atOrigin) ds.clip = { left: 12, right: 2, top: 2, bottom: 2 };
      else delete ds.clip;
    });
  },
};

// Point labels placed greedily so neighbours never overprint: each tries its
// home side first (value above, date below), then the other side, then one row
// further out, and is skipped only if all four collide. On the calendar axis a
// same-week retest puts two points a few px apart; on the control chart a long
// run packs them tight. A skipped label is still in the point's tooltip.
// items: [{ x, y, text }] in canvas px.
// `lines`: the plotted series as polylines ([{x,y}, …] in canvas px). A label
// may not sit on ANY of them (build 29i). It used to dodge only other labels,
// so in a crowded plot one series' labels landed on another series' line and
// buried it, while that series' own labels were bumped far above it: Jun saw
// "a row of 6.5 values with no line". A label with no clear spot is dropped —
// better missing than attached to the wrong line.
// `adjacentOnly`: with several series, a label bumped to the second row sits a
// full row away from its point, nearer another series than its own; drop it.
function _stabDrawPointLabels(ctx, area, items, isDate, color, gap, lines, adjacentOnly) {
  const H = 11, PAD = 2, GAP = gap || 6;
  const placed = [];
  const hits = (b) => placed.some(o => b.x < o.x + o.w + PAD && o.x < b.x + b.w + PAD && b.y < o.y + o.h + PAD && o.y < b.y + b.h + PAD);
  // Does any polyline pass through box b (padded by 1px)? For each segment that
  // overlaps the box's x-span, take the line's y range across that overlap.
  const onLine = (b) => (lines || []).some(pl => {
    for (let k = 0; k < pl.length - 1; k++) {
      const p = pl[k], q = pl[k + 1];
      if (!p || !q || p.x == null || q.x == null) continue;
      const x0 = Math.max(Math.min(p.x, q.x), b.x - 1), x1 = Math.min(Math.max(p.x, q.x), b.x + b.w + 1);
      if (x0 > x1) continue;
      const yAt = (x) => (q.x === p.x) ? p.y : p.y + (q.y - p.y) * (x - p.x) / (q.x - p.x);
      const ya = q.x === p.x ? Math.min(p.y, q.y) : Math.min(yAt(x0), yAt(x1));
      const yb = q.x === p.x ? Math.max(p.y, q.y) : Math.max(yAt(x0), yAt(x1));
      if (yb >= b.y - 1 && ya <= b.y + b.h + 1) return true;
    }
    return false;
  });
  ctx.save();
  ctx.font = '10px sans-serif';
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  items.forEach(it => {
    const w = ctx.measureText(it.text).width;
    const above = it.y - GAP - H, below = it.y + GAP;
    const tops = (isDate
      ? [below, above, below + H + PAD, above - H - PAD]
      : [above, below, above - H - PAD, below + H + PAD]).slice(0, adjacentOnly ? 2 : 4);
    for (const top of tops) {
      // Kept inside the plot so an end point's label isn't cut off at the edge.
      const b = { x: Math.max(area.left, Math.min(it.x - w / 2, area.right - w)), y: top, w, h: H };
      if (top < area.top - 2 || top + H > area.bottom + 2 || hits(b) || onLine(b)) continue;
      placed.push(b);
      ctx.fillText(it.text, b.x, b.y);
      break;
    }
  });
  ctx.restore();
}

// Short INWARD tick marks at each x label, drawn whether or not Grid lines is
// on, so a label's exact spot is readable. Chart.js only draws tick marks
// outward, hence a plugin; pair it with the x grid's drawTicks: false.
function _stabXTickPlugin(color) {
  return {
    id: 'stabXTicks',
    afterDraw(chart) {
      const { ctx: tx, chartArea: a, scales: { x } } = chart;
      if (!x || !a) return;
      tx.save(); tx.strokeStyle = color; tx.lineWidth = 1;
      tx.beginPath();
      x.ticks.forEach(t => {
        const px = Math.round(x.getPixelForValue(t.value)) + 0.5;
        if (px < a.left - 0.5 || px > a.right + 0.5) return;
        tx.moveTo(px, a.bottom); tx.lineTo(px, a.bottom - 5);
      });
      tx.stroke(); tx.restore();
    },
  };
}

// The batches behind one plotted point (14n): a formula-level date point
// averages every reading of that date, so two batches tested the same day read
// as one ordinary point. A point drawing on 2+ batches is drawn as a triangle,
// named in its tooltip, and keyed under the trend.
function _stabPointBatches(readings) {
  return [...new Set((readings || []).map(r => r && r.batchUid).filter(Boolean))];
}
const _STAB_POOL_STYLE = 'triangle';
function _stabTrendHeight(nLines) { return Math.min(620, 360 + 36 * Math.max(0, (nLines || 1) - 2)); }
// The text strip's plot area (14h): a panel like the charts', not a thin table
// row — one series stood ~40 px tall under a 360 px ranked or numeric trend.
// Grows with the rows, up to the trend's own height.
function _stabTextStripHeight(nRows) { return Math.min(360, 200 + 48 * Math.max(0, (nRows || 1) - 1)); }
// ---- Ranked scales and text results over time (12w) -----------------------
// A parameter with no number — pencil hardness, adhesion, appearance — used to
// be left out of Stability altogether ("2 ordinal skipped"). It now trends:
//   ordinal     → steps on its own scale (6B … 2H up the y axis), the spec
//                 floor as a dashed line, each pull's dot green / red, every
//                 replicate a small ring when a pull has several;
//   categorical → a pass/fail strip: one row per series, one chip per pull.
// One series per picked item × storage condition (arms are never pooled).
// Click a pull for its readings, as everywhere else.
function _stabGradedGroups() {
  const groups = [];
  _stabState.formulationIds.forEach((fid, ii) => {
    const d = _stabGradedForItem(fid);
    const byC = new Map();
    (d.points || []).forEach(p => { const k = p.cond || ''; if (!byC.has(k)) byC.set(k, []); byC.get(k).push(p); });
    const name = _stabItemName(fid);
    [...byC.keys()].sort().forEach((k, ci) => groups.push({
      fid, ii, cond: k, name: (k && byC.size > 1) || k ? `${name} · ${k}` : name,
      points: byC.get(k), scale: d.scale, spec: d.spec, kind: d.kind, color: _stabColor(groups.length),
    }));
  });
  return groups;
}
// Readings of one pull → the shared readings menu.
const _stabGradedPulls = new Map();
function _stabGradedOpen(key, anchor) {
  const p = _stabGradedPulls.get(key);
  if (!p || typeof flReadingsMenu !== 'function') return;
  flReadingsMenu(anchor, p.point.readings.map(r => ({ value: r.label, label: r.label, pf: r.pf || '', testId: r.testId,
    reportName: r.reportName, sampleUid: r.sampleUid, date: r.day })), { title: esc(`${p.group} · ${_stabState.parameter} · ${p.point.day}`) });
}
// The trend's own controls, where they mean something for a result with no
// number (12z): point size, point labels, by-condition (always split), X axis
// Date / Elapsed and grid lines — the same switches, stored in the same trend
// prefs, so flipping between a numeric and a ranked parameter keeps them. A
// ranked scale's Y axis is Fit / Full scale (no log, no zero, no typed range);
// the trend line, CI band and projection need numbers and are not offered.
function _stabGradedCtlRows(kind, hasConds) {
  const _row = 'display:flex;align-items:center;gap:6px 12px;flex-wrap:wrap';
  const series = kind === 'ordinal'
    ? _stabGrp(_stabLbl('Points') + _stabSeg('trend', 'pointSize', [['small', 'sm', flMsg('ui.stab.small_markers', null, "Small markers")], ['medium', 'md', flMsg('ui.stab.medium_markers', null, "Medium markers")], ['large', 'lg', flMsg('ui.stab.large_markers', null, "Large markers")]]))
      + _stabGrp(_stabLbl('Labels') + _stabSeg('trend', 'pointLabels', [['off', 'off', ''], ['value', 'value', ''], ['date', 'date', '']]))
    : '';
  const cond = hasConds ? `<label class="stab-check is-off"${_stabTip(flMsg('ui.stab.graded_always_split', null, "Ranked and text results always stay split by storage condition"))}><input type="checkbox" disabled checked><span>By condition</span></label>` : '';
  const y = kind === 'ordinal' ? _stabGrp(_stabLbl('Y axis') + _stabSeg('trend', 'ordinalY', [['fit', 'Fit', flMsg('ui.stab.span_floor_tip', null, "The span of the readings and the spec floor")], ['full', flMsg('ui.stab.full_scale', null, "Full scale"), flMsg('ui.stab.every_label', null, "Every label on the scale")]])) : '';
  const x = _stabGrp(_stabLbl('X axis') + _stabSeg('trend', 'xMode', [['date', 'Date', ''], ['elapsed', 'Elapsed', flMsg('ui.stab.months_since_t0', null, "Time since each series’ T₀: its study day 0, else its first test")]]))
    + (kind === 'ordinal' ? _stabGrp(_stabGridCheck('trend')) : '');
  return {
    top: (series || cond) ? `<div class="stab-ctl-series" style="${_row};justify-content:center;padding:2px 2px 6px">${series}${cond ? _stabGrp(cond) : ''}</div>` : '',
    bottom: `<div class="stab-ctl-axes" data-no-report data-viz-bar style="display:flex;justify-content:center;align-items:center;gap:6px 18px;flex-wrap:wrap;padding-top:6px">
        ${y ? `<div class="stab-ctl-y" style="${_row};justify-content:center">${y}</div>` : ''}
        <div class="stab-ctl-x" style="${_row};justify-content:center">${x}</div>
      </div>`,
  };
}
const _STAB_MONTH_MS = 30.4375 * 86400000;
// The Elapsed axis's unit for a span in months: days up to two weeks, weeks up to three months, else months. The points
// stay in months; only the ticks and labels change. per = months in one unit.
function _stabElapsedUnit(maxMonths) {
  const d = maxMonths * 30.4375;
  const u = d <= 14.5 ? ['Day', 1] : d <= 92 ? ['Week', 7] : ['Month', 30.4375];
  const per = u[1] / 30.4375;
  return { name: u[0], per, title: flMsg('ui.stab.elapsed_axis_title', { unit: u[0] }, `${u[0]}s from each series’ T₀`), short: (x, dp = 1) => u[0][0] + (u[0] === 'Month' ? Number(x).toFixed(dp) : +(x / per).toFixed(1)) };
}
// Its ticks: whole days or weeks; months keep Chart.js's own, their decimals following the step (a 0.05-month tick
// doesn't print "0.1, 0.1").
function _stabElapsedTicks(u, color) {
  if (u.name === 'Month') return { ticks: { color, callback: (v, i, ts) => { const st = ts && ts.length > 1 ? Math.abs(ts[1].value - ts[0].value) : 1; const d = st >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(st) - 1e-9)); return Number(v).toFixed(d); } } };
  return { afterBuildTicks: (sc) => { const n = Math.floor(sc.max / u.per + 1e-6), st = Math.max(1, Math.ceil(n / 14)), t = []; for (let i = 0; i <= n; i += st) t.push({ value: i * u.per }); sc.ticks = t; },
    ticks: { color, autoSkip: true, callback: (v) => String(Math.round(v / u.per)) } };
}
function _stabRenderGraded(mount, kind) {
  const groups = _stabGradedGroups();
  _stabGradedPulls.clear();
  if (!groups.some(g => g.points.length)) {
    mount.innerHTML = '<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center">No dated readings of this parameter on the selected items.</div>';
    return;
  }
  const prefs = _stabState.plotPrefs.trend;
  const elapsed = prefs.xMode === 'elapsed';
  const hasConds = groups.some(g => g.cond);
  const ctl = _stabGradedCtlRows(kind, hasConds);
  const days = [...new Set(groups.flatMap(g => g.points.map(p => p.day)))].sort();
  const ms = (d) => Date.parse(d + 'T00:00:00Z');
  const fail = '#dc2626', pass = '#16a34a';
  if (kind === 'categorical') {
    const req = (groups.find(g => g.spec && g.spec.required != null) || {}).spec;
    // Elapsed: months since the earliest pull in view (one shared column per date).
    const t0 = _stabT0(groups.flatMap(g => g.points)), eu = _stabElapsedUnit((ms(days[days.length - 1]) - t0) / _STAB_MONTH_MS);
    const colLabel = (d) => elapsed ? eu.short((ms(d) - t0) / _STAB_MONTH_MS) : d;
    const head = days.map(d => `<th title="${esc(d)}" style="padding:6px 6px 8px;font-size:10.5px;font-weight:600;color:var(--dk-muted, #64748b);white-space:nowrap;border-bottom:1px solid var(--border)">${esc(colLabel(d))}</th>`).join('');
    const rows = groups.map((g, gi) => {
      const byDay = new Map(g.points.map(p => [p.day, p]));
      const cells = days.map((d, di) => {
        const p = byDay.get(d);
        if (!p) return '<td></td>';
        const key = `c${gi}:${di}`; _stabGradedPulls.set(key, { point: p, group: g.name });
        const col = p.pf === 'fail' ? fail : p.pf === 'pass' ? pass : '#64748b';
        return `<td style="padding:10px 5px;text-align:center"><span role="button" tabindex="0" onclick="_stabGradedOpen('${key}', this)" title="${esc(p.day)}: ${esc(p.label)}${p.n > 1 ? ' · ' + p.n + ' readings' : ''}${p.pf ? ' · ' + p.pf : ''} — click for the readings" style="display:inline-block;max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:4px 10px;border-radius:9999px;border:1px solid ${col};color:${col};font-size:11.5px;font-weight:600;cursor:pointer;background:var(--bg)">${p.pf === 'fail' ? '✕ ' : p.pf === 'pass' ? '✓ ' : ''}${esc(p.label)}</span></td>`;
      }).join('');
      return `<tr style="${gi ? 'border-top:1px solid var(--surface-raised)' : ''}"><th style="padding:10px 12px 10px 4px;text-align:left;font-size:11.5px;font-weight:600;white-space:nowrap"><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${g.color};margin-right:6px;vertical-align:middle"></span>${esc(g.name)}</th>${cells}</tr>`;
    }).join('');
    mount.innerHTML = `<div class="stab-trend-frame" style="display:flex;flex-direction:column;width:100%;min-height:0;flex:1">
        ${ctl.top}
        <div class="stab-text-strip" style="width:100%;box-sizing:border-box;min-height:${_stabTextStripHeight(groups.length)}px;display:flex;align-items:center;overflow:auto;padding:16px 14px;background:var(--surface-subtle);border:1px solid var(--border);border-radius:8px">
          <table style="border-collapse:collapse;margin:0 auto"><thead><tr><th style="font-size:10.5px;color:var(--dk-faint, #94a3b8);font-weight:600;text-align:left;padding:6px 12px 8px 4px;border-bottom:1px solid var(--border)">${elapsed ? flMsg('ui.stab.months_first_pull', { unit: eu.name }, "{{unit}}s from T₀") : flMsg('ui.test.test_date', null, "Test date")}</th>${head}</tr></thead><tbody>${rows}</tbody></table>
        </div>
        <div style="font-size:11px;color:var(--dk-faint, #94a3b8);text-align:center;padding-top:6px">Text result: one chip per pull${req && req.required != null ? `, judged against “= ${esc(req.required)}”` : ''}. Green passes, red fails; a pull with several readings fails when any fails.</div>
        ${ctl.bottom}
      </div>`;
    return;
  }
  // Ordinal: steps on the scale, on the same time axis as the numeric trend.
  const scale = (groups.find(g => g.scale) || {}).scale || [];
  const floor = (groups.find(g => g.spec && g.spec.floorRank) || {}).spec || null;
  const ranks = groups.flatMap(g => g.points.flatMap(p => [p.rank, ...p.readings.map(r => r.rank)])).filter(Number.isFinite);
  if (floor && floor.floorRank) ranks.push(floor.floorRank);
  const full = prefs.ordinalY === 'full' && scale.length;
  const yMin = full ? 1 : Math.max(1, Math.min(...ranks) - 1);
  const yMax = full ? scale.length : Math.min(scale.length || Math.max(...ranks) + 1, Math.max(...ranks) + 1);
  mount.innerHTML = `<div class="stab-trend-frame" style="display:flex;flex-direction:column;width:100%;min-height:0;flex:1">
      ${ctl.top}
      <div class="stab-trend-canvas" style="position:relative;flex:1;min-height:${_stabTrendHeight(groups.length)}px"><canvas id="stab-chart-canvas"></canvas></div>
      <div style="font-size:11px;color:var(--dk-faint, #94a3b8);text-align:center;padding:4px 8px 0">Ranked scale (${esc(scale.length ? scale[0] + ' … ' + scale[scale.length - 1] : 'ordinal')}): each pull is the median of its readings, plotted on the scale; a ring is one replicate.${floor && floor.floorLabel ? (_stabSpecOn() ? flMsg('ui.stab.ordinal_shaded', { label: esc(floor.floorLabel) }, " Shaded = below the spec floor ≥ {{label}} (fails); {{label}} itself passes. A dot takes the color of the value it sits at; a red ring is a failing replicate.") : flMsg('ui.stab.ordinal_floor', { label: esc(floor.floorLabel) }, " Spec floor ≥ {{label}} (turn on Spec band to draw it).")) : ''} ${flMsg('ui.stab.pull_fail_any', null, "A pull fails when any reading fails.")}</div>
      ${ctl.bottom}
    </div>`;
  const ctx = mount.querySelector('canvas').getContext('2d');
  const c = _stabAxisColors();
  const pointR = prefs.pointSize === 'small' ? 3 : prefs.pointSize === 'large' ? 7 : 5;
  const xOf = (g, day) => elapsed ? (ms(day) - _stabT0(g.points)) / _STAB_MONTH_MS : ms(day);
  const datasets = [];
  let xLo = Infinity, xHi = -Infinity;
  // A dot is coloured by the value it sits at — its median against the floor —
  // so it matches the shading (13d). The pull can still fail on one replicate:
  // that replicate's ring is red and the tooltip says so. (A green-zone dot
  // drawn red read as a wrong verdict.)
  const _own = (g, p) => (g.spec && g.spec.floorRank && Number.isFinite(p.rank)) ? (p.rank >= g.spec.floorRank ? 'pass' : 'fail') : p.pf;
  const _pfTip = (g, p) => {
    const k = p.readings.filter(r => r.pf === 'fail').length;
    if (p.pf === 'fail' && _own(g, p) === 'pass') return flMsg('ui.stab.pull_fails_n', { k, n: p.n }, " · pull fails: {{k}} of {{n}} readings below the floor");
    return p.pf ? ' · ' + p.pf : '';
  };
  groups.forEach((g, gi) => {
    const pts = g.points.filter(p => Number.isFinite(p.rank));
    const data = pts.map(p => ({ x: xOf(g, p.day), y: p.rank, _p: p }));
    data.forEach(q => { xLo = Math.min(xLo, q.x); xHi = Math.max(xHi, q.x); });
    datasets.push({
      label: g.name, _pointMeta: true, _gi: gi, data,
      borderColor: g.color, backgroundColor: g.color, stepped: 'before', spanGaps: true, borderWidth: 2,
      pointRadius: pointR, pointHoverRadius: pointR + 2,
      pointBackgroundColor: pts.map(p => { const v = _own(g, p); return v === 'fail' ? fail : v === 'pass' ? pass : g.color; }),
      pointBorderColor: pts.map(p => { const v = _own(g, p); return v === 'fail' ? fail : v === 'pass' ? pass : g.color; }),
    });
    const reps = pts.filter(p => p.n > 1).flatMap(p => p.readings.filter(r => Number.isFinite(r.rank)).map(r => ({ x: xOf(g, p.day), y: r.rank, _r: r })));
    if (reps.length) datasets.push({ label: g.name + ' · replicates', type: 'scatter', data: reps, showLine: false,
      pointRadius: Math.max(3, pointR - 1), pointStyle: 'circle', backgroundColor: 'transparent', borderColor: reps.map(q => q._r.pf === 'fail' ? fail : g.color), borderWidth: 1.5 });
  });
  const xu = _stabElapsedUnit(xHi);
  const xRange = elapsed ? { min: 0, max: Math.max(xHi, xu.per) * 1.03 } : _stabDateAxisRange(days);
  // The floor is drawn half a step under its label and the failing side is
  // tinted (13c): on a ranked scale a line through HB can't say whether HB
  // itself passes; an edge between HB and the next label down, with the
  // shade below it, reads as "HB and up pass".
  if (floor && floor.floorRank && _stabSpecOn()) { const fy = floor.floorRank - 0.5; datasets.push({ label: `Spec ≥ ${floor.floorLabel}`, data: [{ x: xRange.min, y: fy }, { x: xRange.max, y: fy }],
    borderColor: fail, borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0, pointHitRadius: 0, fill: 'start', backgroundColor: 'rgba(220,38,38,0.07)' }); }
  const _xGrid = { color: c.grid, display: _stabGridOn('trend'), drawTicks: false };
  // Point labels, as the numeric trend draws them: the scale label or the date.
  const labelsPlugin = prefs.pointLabels && prefs.pointLabels !== 'off' ? {
    id: 'stabGradedLabels',
    afterDatasetsDraw(chart) {
      const isDate = prefs.pointLabels === 'date';
      const items = [];
      chart.data.datasets.forEach((ds, di) => {
        if (!ds._pointMeta) return;
        const meta = chart.getDatasetMeta(di);
        meta.data.forEach((el, i) => { const p = ds.data[i] && ds.data[i]._p; if (p) items.push({ x: el.x, y: el.y, text: isDate ? (elapsed ? xu.short(ds.data[i].x) : p.day.slice(5)) : p.label }); });
      });
      _stabDrawPointLabels(chart.ctx, chart.chartArea, items, isDate, c.text, undefined, [], groups.length > 1);
    },
  } : null;
  _stabChart = new Chart(ctx, {
    type: 'line', data: { datasets },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: 'point', intersect: true },
      onClick: (evt, els, chart) => {
        const hit = (els || []).find(e => chart.data.datasets[e.datasetIndex]?._pointMeta);
        if (!hit) return;
        const ds = chart.data.datasets[hit.datasetIndex], pt = ds.data[hit.index];
        const key = `o${ds._gi}:${hit.index}`; _stabGradedPulls.set(key, { point: pt._p, group: ds.label });
        _stabGradedOpen(key, evt);
      },
      plugins: {
        legend: { position: 'top', labels: { boxWidth: 12, color: c.text, font: { size: 11 }, filter: (it) => !/ · replicates$/.test(it.text) } },
        tooltip: { callbacks: {
          title: (items) => { const r = items.length && items[0].raw; const p = r && (r._p || (r._r && r._r)); return p ? (p.day || '') : ''; },
          label: (it) => {
            if (it.raw._p) { const p = it.raw._p; return `${it.dataset.label}: ${p.label}${p.n > 1 ? flMsg('ui.stab.median_of', { n: p.n, list: p.readings.map(r => r.label).join(', ') }, "(median of {{n}}: {{list}})") : ''}${_pfTip(groups[it.dataset._gi], p)}${elapsed ? ` · ${xu.name.toLowerCase()} ${xu.short(it.raw.x).slice(1)}` : ''}`; }
            if (it.raw._r) return `replicate: ${it.raw._r.label}${it.raw._r.pf ? ' · ' + it.raw._r.pf : ''}`;
            return it.dataset.label;
          },
        } },
      },
      scales: {
        x: elapsed
          ? { type: 'linear', min: 0, max: xRange.max, offset: false, title: { display: true, text: xu.title, color: c.text }, ..._stabElapsedTicks(xu, c.tick), grid: _xGrid }
          : { type: 'linear', ...xRange, title: { display: true, text: flMsg('ui.test.test_date', null, "Test date"), color: c.text },
              afterBuildTicks: (sc) => { const t = _stabCalendarTicks(sc.min, sc.max, sc.width); sc.$stabTickUnit = t.unit; sc.ticks = t.values.map(value => ({ value })); },
              ticks: { color: c.tick, autoSkip: false, maxRotation: 0, callback: function (v) { return _stabCalendarTickLabel(v, this.$stabTickUnit); } },
              grid: _xGrid },
        // Ticks pinned to the scale's labels (the padded min put them between).
        y: { type: 'linear', min: yMin - 0.4, max: yMax + 0.4, grid: { color: c.grid, display: _stabGridOn('trend') }, title: { display: true, text: _stabState.parameter, color: c.text },
          afterBuildTicks: (ax) => { const t = []; for (let r = yMin; r <= yMax; r++) t.push({ value: r }); ax.ticks = t; },
          ticks: { color: c.tick, autoSkip: false, callback: (v) => scale[v - 1] || '' } },
      },
    },
    plugins: [_stabXTickPlugin(c.tick), ...(labelsPlugin ? [labelsPlugin] : [])],
  });
  _stabTrackChart();
}

// Control chart, histogram and drift table need numbers.
function _stabGradedNoNumbersHtml(kind, what) {
  return `<div style="margin:auto;color:var(--dk-muted, #64748b);font-size:12px;text-align:center;max-width:340px;line-height:1.5">
      <strong style="color:var(--dk-text-2, #334155)">${esc(what)}</strong> needs numbers, and <strong>${esc(_stabState.parameter)}</strong> is ${kind === 'ordinal' ? flMsg('ui.stab.ranked_scale_phrase', null, "a ranked scale") : flMsg('ui.stab.text_result_phrase', null, "a text result")}.<br>
      <a onclick="_vizSelectPlot('trend')" style="color:var(--dk-blue-fg, #2563eb);cursor:pointer;text-decoration:underline">${flMsg('ui.stab.plot_trend', null, "Trend over time")}</a> ${flMsg('ui.stab.shows_it_as', { shape: kind === 'ordinal' ? flMsg('ui.stab.as_steps', null, "as steps on its scale") : flMsg('ui.stab.as_pass_fail', null, "as a pass/fail strip") }, "shows it {{shape}}")}.
    </div>`;
}

// A numeric Trend dot is red when the value it sits at is outside its own spec,
// as a ranked Trend's dot is against its floor. The tooltip still counts the
// replicates, so a date whose mean passes can say one reading failed. A spec
// with no limits (a target) has only the readings' verdicts: all failing = red.
function _stabDotFails(value, readings) {
  const all = readings || [];
  const sp = (all.find(r => r && r.spec) || {}).spec;
  if (!sp) return all.length > 0 && all.every(r => r && r.pf === 'fail');
  if (!Number.isFinite(value)) return false;
  const v = Number(value.toPrecision(12));   // a mean of 6.4s must not land under 6.4
  return (sp.min != null && v < sp.min) || (sp.max != null && v > sp.max);
}
function _stabDotColors(color, values, aggPts, on) {
  const bad = aggPts.map((a, i) => on && _stabDotFails(values[i], a.all));
  const red = '#dc2626', amber = '#d97706';
  // A reading in doubt draws hollow with an amber ring (dogfood 17 Dec, round 10).
  const doubt = aggPts.map(a => (a.all || []).some(r => r && r.doubt));
  const surf = (typeof _testDarkMode !== 'undefined' && _testDarkMode) ? '#1f2937' : '#fff';
  return {
    pointBackgroundColor: bad.map((b, i) => b ? red : doubt[i] ? surf : _stabAlpha(color, 0.15)),
    pointBorderColor: bad.map((b, i) => b ? red : doubt[i] ? amber : color),
    pointBorderWidth: doubt.map(d => d ? 2.5 : 1),
  };
}
// Hover: why a point is in doubt, each reason once.
function _stabDoubtText(all) {
  const d = (all || []).filter(r => r && r.doubt);
  if (!d.length) return '';
  const why = [...new Set(d.map(r => r.doubtWhy).filter(Boolean))];
  return `In doubt${why.length ? ': ' + why.join('; ') : ''}`;
}
// Legend: an amber ring named In doubt while the chart draws one (Jun, 24 Dec: "what do orange hollow dots mean?").
// Drawn in the canvas, so a saved PNG carries it. It names a mark, not a series: a click on it does nothing.
function _stabTrendLegend(chart) {
  const items = Chart.defaults.plugins.legend.labels.generateLabels(chart);
  const amber = '#d97706';
  const on = chart.data.datasets.some((d, i) => Array.isArray(d.pointBorderColor) && d.pointBorderColor.includes(amber) && chart.isDatasetVisible(i));
  if (on) items.push({ text: 'In doubt', fillStyle: 'transparent', strokeStyle: amber, lineWidth: 2.5, borderRadius: 6, fontColor: (items[0] || {}).fontColor, hidden: false });
  return items;
}
function _stabRenderTrend(mount) {
  const _gk = _stabGradedKind();
  if (_gk) return _stabRenderGraded(mount, _gk);
  const _row = 'display:flex;align-items:center;gap:6px 12px;flex-wrap:wrap';
  // Series options centred above the (centred) legend; both axis groups share the row
  // under the chart (Y left of X), centred and wrapping as whole groups on a
  // narrow screen.
  mount.innerHTML = `<div class="stab-trend-frame" style="display:flex;flex-direction:column;width:100%;min-height:0;flex:1">
      <div class="stab-ctl-series" style="${_row};justify-content:center;padding:2px 2px 6px">${_stabTrendSeriesCtlHtml()}</div>
      <div class="stab-trend-canvas" style="position:relative;flex:1;min-height:0"><canvas id="stab-chart-canvas"></canvas></div>
      <div id="stab-spec-note" style="font-size:11px;color:var(--dk-faint, #94a3b8);text-align:center;padding:2px 8px 0"></div>
      ${_stabCondNoteHtml()}
      <div id="stab-pool-note" style="font-size:11px;color:var(--dk-muted, #64748b);text-align:center;padding:2px 8px 0"></div>
      <div id="stab-zoom-chip" style="text-align:center;padding:4px 8px 0"></div>
      <div class="stab-ctl-axes" data-no-report data-viz-bar style="display:flex;justify-content:center;align-items:center;gap:6px 18px;flex-wrap:wrap;padding-top:6px">
        <div class="stab-ctl-y" style="${_row};justify-content:center">${_stabTrendYCtlHtml()}</div>
        <div class="stab-ctl-x" style="${_row};justify-content:center">${_stabTrendXCtlHtml()}</div>
      </div>
    </div>`;
  const ctx = mount.querySelector('canvas').getContext('2d');
  const c = _stabAxisColors();
  const prefs = _stabState.plotPrefs.trend;
  // Change from T₀ (null = the values): no spec band, projection, control limits, log scale or typed range.
  const rel = _stabTrendRel();
  const logY = prefs.yScale === 'log' && !rel;
  const dotRed = _stabSpecOn() && !rel;   // red follows the limits on the chart
  const pointR = prefs.pointSize === 'small' ? 2.5 : prefs.pointSize === 'large' ? 6 : 4;
  // Collect all dates across formulations
  const seriesByForm = _stabState.formulationIds.map(fid => _stabFilteredDataFor(fid));
  const allDateStrs = [...new Set(seriesByForm.flatMap(s => s.points.map(p => p.date.toISOString().slice(0,10))))].sort();
  if (!allDateStrs.length) {
    mount.innerHTML = '<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center">No dated measurements for this parameter on the selected formulas.</div>';
    return;
  }
  const datasets = [];
  // ONE spec band only when every selected series shares the same limits.
  // Intersecting different products' specs (paint pH 6.5..8.5 with serum
  // 4.5..5.5) produced an impossible band (min 6.5, max 5.5) that also broke
  // each series' shelf-life crossing. Different specs → no band + a note;
  // every series still keeps its own spec for pass/fail and its projection.
  const _specKeys = [...new Set(seriesByForm
    .filter(s => s.spec && (s.spec.min != null || s.spec.max != null))
    .map(s => `${s.spec.min}|${s.spec.max}`))];
  const specDiffers = _specKeys.length > 1;
  let specMin = null, specMax = null;
  if (!specDiffers) {
    seriesByForm.forEach(s => {
      if (Number.isFinite(s.spec.min)) specMin = s.spec.min;
      if (Number.isFinite(s.spec.max)) specMax = s.spec.max;
    });
  }
  // Lock Y / "keep the spec in view" then frame the UNION of the series' limits.
  const _specLo = specDiffers ? Math.min(...seriesByForm.map(s => (s.spec && s.spec.min != null) ? s.spec.min : Infinity)) : specMin;
  const _specHi = specDiffers ? Math.max(...seriesByForm.map(s => (s.spec && s.spec.max != null) ? s.spec.max : -Infinity)) : specMax;
  const specViewLo = Number.isFinite(_specLo) ? _specLo : null;
  const specViewHi = Number.isFinite(_specHi) ? _specHi : null;
  // Say why no band is drawn, so "Spec band" looking like a no-op has a reason.
  try {
    const _noteEl = document.getElementById('stab-spec-note');
    // A selected item with no readings of this parameter draws nothing and has
    // no legend entry, so without this it just looks like it failed to add.
    const _missing = _stabState.formulationIds.filter((fid, i) => !(seriesByForm[i].points || []).length).map(fid => esc(_stabItemName(fid)));
    const _notes = [];
    if (_missing.length) _notes.push(`<span style="color:var(--dk-amber-fg, #b45309)">${flMsg('ui.stab.no_shared_param', { param: esc(_stabState.parameter), items: _missing.join(', '), verb: _missing.length === 1 ? flMsg('ui.stab.isnt', null, "isn’t") : flMsg('ui.stab.arent', null, "aren’t") }, "No {{param}} readings for {{items}}, so {{verb}} drawn. Pick a parameter they share to overlay them.")}</span>`);
    if (specDiffers && !rel) _notes.push(`${flMsg('ui.stab.specs_differ_note', { list: _stabState.formulationIds.map((fid, i) => ({ fid, s: seriesByForm[i] })).filter(({ s }) => s.spec && (s.spec.min != null || s.spec.max != null)).map(({ fid, s }) => `${esc(_stabItemName(fid))} ${esc(_stabSpecRangeText(s.spec))}`).join(' · ') }, "Specs differ between the selected series ({{list}}), so no single band is drawn — each series keeps its own spec for pass/fail and for its projection.")}`);
    if (_noteEl) _noteEl.innerHTML = _notes.join('<br>');
  } catch (_) {}
  let unit = seriesByForm.find(s => s.unit)?.unit || '';
  // Build render groups: one per selected item, or one per (item × storage
  // condition) when "By condition" is on and any point carries a condition.
  // Each group becomes its own colored line (value + trend + optional CI),
  // so a batch tested at 25 °C and 40 °C plots as two comparable series.
  const splitCond = _stabByConditionEff()
    && seriesByForm.some(s => (s.points || []).some(p => p.cond && p.cond.trim()));
  const groups = [];
  _stabState.formulationIds.forEach((fid, ii) => {
    const s0 = seriesByForm[ii];
    const itemName = _stabItemName(fid);
    if (!splitCond) { groups.push({ name: itemName, points: s0.points, fid }); return; }
    const byCond = new Map();
    s0.points.forEach(p => {
      const k = (p.cond && p.cond.trim()) ? p.cond.trim() : flMsg('ui.find.cond_none', null, "(no condition)");
      if (!byCond.has(k)) byCond.set(k, []);
      byCond.get(k).push(p);
    });
    const keys = [...byCond.keys()].sort();
    keys.forEach(k => groups.push({ name: _stabArmName(itemName, k, keys.length), points: byCond.get(k), fid }));
  });
  const elapsed = _stabPref('trend', 'xMode') === 'elapsed';
  const MS_PER_MONTH = 30.4375 * 86400000;   // average month length
  // DATE axis: calendar time on a linear x scale (ms at each test day's UTC
  // midnight), so an uneven 0/1/3/6/12-month schedule is spaced as tested and
  // the trend + CI are fitted on elapsed days, the same x the Insights drift,
  // the Drift table and the shelf-life projection use. It was a category axis
  // fitted on the slot index, so the dashed line only matched the stated
  // "/month" slope when tests happened to be evenly spaced.
  if (!elapsed) groups.forEach((g, ii) => {
    const fname = g.name;
    const dayMs = (p) => Date.parse((p.day || p.date.toISOString().slice(0, 10)) + 'T00:00:00Z');
    // One point per test date, its readings behind the error bar, the
    // tooltip's "mean of n" and the readings menu. OLS / CI below run on the
    // date points, one observation per pull: fitting every replicate counted a
    // triplicate as three time points (pseudo-replication).
    const _agg = new Map();
    g.points.forEach(p => { const t = dayMs(p); if (!_agg.has(t)) _agg.set(t, { t, vals: [], meta: p, all: [] }); const a = _agg.get(t); (p.readings || [p]).forEach(r => { a.vals.push(r.value); a.all.push(r); }); });
    const aggPts = [..._agg.values()].sort((a, b) => a.t - b.t).map(gp => {
      const n = gp.vals.length, m = gp.vals.reduce((x, y) => x + y, 0) / n;
      const sd = n >= 2 ? Math.sqrt(gp.vals.reduce((s, v) => s + (v - m) ** 2, 0) / (n - 1)) : 0;
      return { x: gp.t, mean: m, sd, n, meta: gp.meta, all: gp.all };
    });
    if (!aggPts.length) return;
    let means = aggPts.map(a => a.mean);
    if (_stabState.smoothing === 'ma3') means = _stabMovingAvg(means, 3);
    if (_stabState.smoothing === 'ma5') means = _stabMovingAvg(means, 5);
    datasets.push({
      label: fname,
      data: aggPts.map((a, i) => ({ x: a.x, y: means[i] })),
      _pointMeta: aggPts.map(a => a.meta), _pointAll: aggPts.map(a => a.all),
      _sdArr: aggPts.map(a => a.sd), _nArr: aggPts.map(a => a.n), _t0Mean: aggPts[0].mean,
      _batchesArr: aggPts.map(a => _stabPointBatches(a.all)),
      borderColor: _stabColor(ii),
      backgroundColor: _stabAlpha(_stabColor(ii), 0.15),
      pointStyle: aggPts.map(a => _stabPointBatches(a.all).length > 1 ? _STAB_POOL_STYLE : 'circle'),
      ..._stabDotColors(_stabColor(ii), means, aggPts, dotRed),
      pointRadius: aggPts.map(a => _stabPointBatches(a.all).length > 1 ? pointR + 2 : pointR), pointHoverRadius: pointR + 3, pointHitRadius: 6,
      tension: 0.15, spanGaps: true,
    });
    if (_stabState.showTrend && g.points.length >= 3) {
      const t0 = aggPts[0].x;
      const toDay = (ms) => (ms - t0) / 86400000;
      const xs = g.points.map(p => toDay(dayMs(p)));
      const ys = g.points.map(p => p.value);
      const fit = _stabOLS(xs, ys);
      const xMin = Math.min(...xs), xMax = Math.max(...xs);
      if (fit && xMax > xMin) {
        const at = (d) => ({ x: t0 + d * 86400000, y: fit.intercept + fit.slope * d });
        datasets.push({
          label: `${fname} · trend`,
          data: [at(xMin), at(xMax)],
          borderColor: _stabAlpha(_stabColor(ii), 0.55),
          borderDash: [6,4], borderWidth: 1.5,
          pointRadius: 0, fill: false,
        });
        // 95% CI band from the standard error of prediction,
        // SE(ŷ) = σ_resid × √(1/n + (x − x̄)²/Σ(x − x̄)²), sampled across the
        // fitted span so its waist curves smoothly between uneven test dates.
        if (prefs.ciBand) {
          const n = xs.length;
          const mx = xs.reduce((a, b) => a + b, 0) / n;
          const ssX = xs.reduce((a, b) => a + (b - mx) ** 2, 0);
          let ssR = 0;
          xs.forEach((x, i) => { const pred = fit.intercept + fit.slope * x; ssR += (ys[i] - pred) ** 2; });
          const sResid = Math.sqrt(ssR / Math.max(1, n - 2));
          // The ICH one-sided 95% bound on each side (22t), the same t as the shelf-life
          // estimate, so the band crosses spec exactly where the reported 95% figure says.
          const t = _stabT95(n - 2);
          const upper = [], lower = [];
          const STEPS = 24;
          for (let k = 0; k <= STEPS; k++) {
            const d = xMin + (xMax - xMin) * k / STEPS;
            const pred = fit.intercept + fit.slope * d;
            const seY = sResid * Math.sqrt(1/n + ((d - mx) ** 2) / Math.max(1e-9, ssX));
            upper.push({ x: t0 + d * 86400000, y: pred + t * seY });
            lower.push({ x: t0 + d * 86400000, y: pred - t * seY });
          }
          datasets.push({
            label: `${fname} · CI`, data: upper,
            borderColor: 'rgba(0,0,0,0)', pointRadius: 0, fill: '+1',
            backgroundColor: _stabAlpha(_stabColor(ii), 0.12),
          });
          datasets.push({
            label: `${fname} · CI-low`, data: lower,
            borderColor: 'rgba(0,0,0,0)', pointRadius: 0, fill: false,
          });
        }
      }
    }
  });
  else groups.forEach((g, ii) => {
    // ELAPSED axis: months from THIS series' own T0, on a linear x scale.
    // Per-series T0 aligns every series at Month 0 (the ICH way), with points
    // spaced by real elapsed time rather than by test occurrence.
    const pts = g.points.slice().sort((a, b) => a.date - b.date);
    if (!pts.length) return;
    const t0 = _stabT0(pts);
    // One point per test date (see the date-mode branch); its readings give
    // the error bar and the readings menu. OLS / CI below run on these date
    // points, one observation per pull.
    const _aggMap = new Map();
    pts.forEach(p => { const k = p.date.getTime(); if (!_aggMap.has(k)) _aggMap.set(k, { t: k, vals: [], meta: p, all: [] }); (p.readings || [p]).forEach(r => { _aggMap.get(k).vals.push(r.value); _aggMap.get(k).all.push(r); }); });
    const aggPts = [..._aggMap.values()].sort((a, b) => a.t - b.t).map(gp => {
      const n = gp.vals.length, m = gp.vals.reduce((x, y) => x + y, 0) / n;
      const sd = n >= 2 ? Math.sqrt(gp.vals.reduce((s, v) => s + (v - m) ** 2, 0) / (n - 1)) : 0;
      return { x: (gp.t - t0) / MS_PER_MONTH, mean: m, sd, n, meta: gp.meta, all: gp.all };
    });
    let aggMeans = aggPts.map(a => a.mean);
    if (_stabState.smoothing === 'ma3') aggMeans = _stabMovingAvg(aggMeans, 3);
    if (_stabState.smoothing === 'ma5') aggMeans = _stabMovingAvg(aggMeans, 5);
    const xy = aggPts.map((a, i) => ({ x: a.x, y: aggMeans[i] }));
    datasets.push({
      label: g.name, data: xy, _pointMeta: aggPts.map(a => a.meta), _pointAll: aggPts.map(a => a.all),
      _sdArr: aggPts.map(a => a.sd), _nArr: aggPts.map(a => a.n), _t0Mean: aggPts.length ? aggPts[0].mean : null,
      _batchesArr: aggPts.map(a => _stabPointBatches(a.all)),
      borderColor: _stabColor(ii), backgroundColor: _stabAlpha(_stabColor(ii), 0.15),
      pointStyle: aggPts.map(a => _stabPointBatches(a.all).length > 1 ? _STAB_POOL_STYLE : 'circle'),
      ..._stabDotColors(_stabColor(ii), aggMeans, aggPts, dotRed),
      pointRadius: aggPts.map(a => _stabPointBatches(a.all).length > 1 ? pointR + 2 : pointR), pointHoverRadius: pointR + 3, pointHitRadius: 6, tension: 0.15, spanGaps: true,
    });
    if (_stabState.showTrend && pts.length >= 3) {
      const xs = pts.map(p => (p.date.getTime() - t0) / MS_PER_MONTH), yv = pts.map(p => p.value);
      const fit = _stabOLS(xs, yv);
      if (fit) {
        const xMin = Math.min(...xs), xMax = Math.max(...xs);
        datasets.push({
          label: `${g.name} · trend`,
          data: [{ x: xMin, y: fit.intercept + fit.slope * xMin }, { x: xMax, y: fit.intercept + fit.slope * xMax }],
          borderColor: _stabAlpha(_stabColor(ii), 0.55), borderDash: [6, 4], borderWidth: 1.5,
          pointRadius: 0, fill: false,
        });
        // Shelf-life projection: dotted continuation of the trend from the last
        // point out to where it meets the spec, + a diamond marker at the
        // crossing labelled with the remaining shelf life. Elapsed-axis only
        // (a future crossing has no place on the categorical date axis).
        // Same rule as Insights / Dashboard / reports (stabShelfLifeAssess):
        // drawn when the projection is reportable; the diamond reads months
        // from T₀ (the Elapsed axis) and takes the verdict's colour.
        const _tgt = (typeof stabTargetShelfLife === 'function') ? stabTargetShelfLife(_stabItemFormulaId(g.fid)) : null;
        // THIS series' own spec (not the pooled band): with two products
        // selected the pooled band can be empty, which used to drop the
        // projection for one of them even though Insights reported it.
        const _own = (seriesByForm[_stabState.formulationIds.indexOf(g.fid)] || {}).spec || { min: null, max: null };
        const _sl = _stabShelfLife(pts, _own, '');
        const _as = _sl ? stabShelfLifeAssess(_sl, _tgt) : null;
        if (_as && prefs.showProjection !== false && !rel && !_stabSpcLocked()) {
          const _limit = _sl.limit;
          const tCross = (_limit - fit.intercept) / fit.slope;
          if (isFinite(tCross) && tCross > xMax) {
            const vColor = (_as.verdict === 'short' || (_as.overdue && _as.verdict !== 'meets')) ? '#dc2626' : _as.verdict === 'marginal' ? '#d97706' : _stabColor(ii);
            datasets.push({
              label: `${g.name} · projection`,
              data: [{ x: xMax, y: fit.intercept + fit.slope * xMax }, { x: tCross, y: _limit }],
              borderColor: _stabAlpha(_stabColor(ii), 0.5), borderDash: [2, 3], borderWidth: 1.5,
              pointRadius: 0, fill: false,
            });
            datasets.push({
              label: `${g.name} · crossing`,
              data: [{ x: tCross, y: _limit }],
              borderColor: vColor, backgroundColor: flInk('#fff'),
              pointStyle: 'rectRot', pointRadius: 6, pointBorderWidth: 2, showLine: false,
              _shelfLifeMonths: tCross, _overdue: _as.overdue,
            });
            // Target shelf life: a dashed vertical marker, once per value.
            if (_as.target && !datasets.some(d => d._targetMonths === _as.target)) {
              const yv = pts.map(p => p.value).concat([_own.min, _own.max].filter(v => v != null));
              datasets.push({
                label: `Target ${_stabFmtMonths(_as.target)}`,
                data: [{ x: _as.target, y: Math.min(...yv) }, { x: _as.target, y: Math.max(...yv) }],
                borderColor: flInk('#475569'), borderDash: [5, 4], borderWidth: 1.25, pointRadius: 0, fill: false,
                _targetMonths: _as.target,
              });
            }
          }
        }
        if (prefs.ciBand && xs.length >= 3) {
          const n = xs.length, mx = xs.reduce((a, b) => a + b, 0) / n;
          const ssX = xs.reduce((a, b) => a + (b - mx) ** 2, 0);
          let ssR = 0; xs.forEach((x, i) => { const pr = fit.intercept + fit.slope * x; ssR += (yv[i] - pr) ** 2; });
          const sResid = Math.sqrt(ssR / Math.max(1, n - 2));
          const tv = _stabT95(n - 2);   // as the band above (22t)
          const upper = [], lower = [];
          xs.slice().sort((a, b) => a - b).forEach(x => {
            const pred = fit.intercept + fit.slope * x;
            const seY = sResid * Math.sqrt(1 / n + ((x - mx) ** 2) / Math.max(1e-9, ssX));
            upper.push({ x, y: pred + tv * seY }); lower.push({ x, y: pred - tv * seY });
          });
          datasets.push({ label: `${g.name} · CI`, data: upper, borderColor: 'rgba(0,0,0,0)', pointRadius: 0, fill: '+1', backgroundColor: _stabAlpha(_stabColor(ii), 0.12) });
          datasets.push({ label: `${g.name} · CI-low`, data: lower, borderColor: 'rgba(0,0,0,0)', pointRadius: 0, fill: false });
        }
      }
    }
  });
  const xu = _stabElapsedUnit(Math.max(0, ...datasets.flatMap(d => elapsed ? d.data.map(p => (p && Number.isFinite(p.x) ? p.x : 0)) : [])));
  // Change from T₀: each series from the mean of its own first test date. Applied after the fit: the change is linear
  // in the value, so the trend line and its CI band move with the points. % change needs a first reading other than 0.
  const relDropped = [];
  if (rel) {
    const base = new Map();
    datasets.forEach(d => { if (d._pointMeta) base.set(d.label, d._t0Mean); });
    const chg = (t0, y) => rel === 'pct' ? (y - t0) / Math.abs(t0) * 100 : y - t0;
    for (let i = datasets.length - 1; i >= 0; i--) {
      const d = datasets[i];
      const name = d._pointMeta ? d.label : String(d.label || '').replace(/ · (trend|CI|CI-low)$/, '');
      const t0 = base.get(name);
      if (t0 == null || !isFinite(t0) || (rel === 'pct' && !t0)) { if (d._pointMeta) relDropped.unshift(name); datasets.splice(i, 1); continue; }
      if (d._pointMeta) {
        d._rawY = d.data.map(pt => pt.y); d._t0 = t0;
        if (rel === 'pct' && d._sdArr) d._sdArr = d._sdArr.map(sd => sd / Math.abs(t0) * 100);
      }
      d.data = d.data.map(pt => ({ x: pt.x, y: chg(t0, pt.y) }));
    }
    if (relDropped.length) {
      const _ne = document.getElementById('stab-spec-note');
      if (_ne) _ne.innerHTML += `${_ne.innerHTML ? '<br>' : ''}<span style="color:var(--dk-amber-fg, #b45309)">% change needs a first reading other than 0: ${relDropped.map(esc).join(', ')} not drawn.</span>`;
    }
  }
  // Control limits + spec band drawn via afterDatasetsDraw
  const allValues = seriesByForm.flatMap(s => s.points.map(p => p.value));
  let cc = null;
  if (_stabState.showControl && !_stabSpcLocked() && !rel && allValues.length >= 2 && typeof _computeIChart === 'function') {
    cc = _stabIChart(allValues);
  }
  const hLines = [];
  // The T₀ line: no change.
  if (rel) hLines.push({ y: 0, color: 'rgba(100,116,139,0.6)', dash: [], label: 'T₀' });
  if (_stabSpecOn() && !rel) {
    if (specMin != null) hLines.push({ y: specMin, color: 'rgba(220,38,38,0.55)', dash: [4,4], label: `spec ≥ ${_stabFmt(specMin)}` });
    if (specMax != null) hLines.push({ y: specMax, color: 'rgba(220,38,38,0.55)', dash: [4,4], label: `spec ≤ ${_stabFmt(specMax)}` });
  }
  if (cc) {
    hLines.push({ y: cc.ucl, color:'rgba(124,58,237,0.65)', dash:[2,4], label:`UCL ${_stabFmt(cc.ucl)}` });
    hLines.push({ y: cc.ucl2s, color:'rgba(124,58,237,0.35)', dash:[1,3], label:`+2σ` });
    hLines.push({ y: cc.mean,  color:'rgba(124,58,237,0.55)', dash:[],    label:`X̄ ${_stabFmt(cc.mean)}` });
    hLines.push({ y: cc.lcl2s, color:'rgba(124,58,237,0.35)', dash:[1,3], label:`−2σ` });
    hLines.push({ y: cc.lcl,   color:'rgba(124,58,237,0.65)', dash:[2,4], label:`LCL ${_stabFmt(cc.lcl)}` });
  }
  const linesPlugin = {
    id: 'stabLines',
    // The out-of-spec side of each limit is shaded under the data (13d), as
    // the ranked-scale trend shades below its floor.
    beforeDatasetsDraw(chart) {
      if (rel || !_stabSpecOn() || (specMin == null && specMax == null)) return;
      const { ctx, chartArea: a, scales } = chart;
      const shade = (y0, y1) => { const t = Math.max(a.top, Math.min(y0, y1)), b = Math.min(a.bottom, Math.max(y0, y1)); if (b > t) ctx.fillRect(a.left, t, a.right - a.left, b - t); };
      ctx.save(); ctx.fillStyle = 'rgba(220,38,38,0.07)';
      if (specMin != null) shade(scales.y.getPixelForValue(specMin), a.bottom);
      if (specMax != null) shade(a.top, scales.y.getPixelForValue(specMax));
      ctx.restore();
    },
    afterDatasetsDraw(chart) {
      if (!hLines.length) return;
      const { ctx, chartArea, scales } = chart;
      hLines.forEach(line => {
        const y = scales.y.getPixelForValue(line.y);
        if (y < chartArea.top || y > chartArea.bottom) return;
        ctx.save();
        ctx.strokeStyle = line.color; ctx.setLineDash(line.dash || []); ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(chartArea.left, y); ctx.lineTo(chartArea.right, y); ctx.stroke();
        ctx.fillStyle = line.color; ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
        ctx.fillText(line.label, chartArea.right - 6, y - 3);
        ctx.restore();
      });
    },
  };
  // A typed range (Set range) wins over Include 0 and Lock Y to spec; the auto
  // range below still runs, for whichever end was left blank.
  const yRange = rel ? null : _stabYRange('trend');
  const lockY = prefs.lockYToSpec && !yRange && !rel;
  const yZero = prefs.yZero && !yRange;
  // Compute Y axis range when "lock Y to spec" is on
  let yMin, yMax;
  if (lockY && (specViewLo != null || specViewHi != null)) {
    const sp = (specViewHi != null && specViewLo != null) ? (specViewHi - specViewLo) : Math.abs((specViewHi ?? specViewLo) || 1);
    const pad = sp * 0.10;
    // Data cells are plain numbers (date mode) or {x,y} points (elapsed) — read y from both.
    const yVals = datasets.flatMap(d => d.data).map(v => (v && typeof v === 'object') ? v.y : v).filter(v => v != null);
    yMin = (specViewLo != null ? specViewLo : Math.min(...yVals)) - pad;
    yMax = (specViewHi != null ? specViewHi : Math.max(...yVals)) + pad;
  }
  // "Include 0": extend the axis down to zero (zoom out). suggestedMin never
  // clips real data (Chart.js keeps the lower of the two). Skipped on a log
  // scale, where 0 is undefined.
  if (yZero && !logY) yMin = (yMin != null) ? Math.min(0, yMin) : 0;
  if (!lockY) {
    const _yv = datasets.flatMap(d => d.data).map(v => (v && typeof v === 'object') ? v.y : v);
    ({ yMin, yMax } = _stabSpecInView(_yv, rel ? null : specViewLo, rel ? null : specViewHi, yMin, yMax, logY));
  }
  // Make sure ±SD error-bar whiskers aren't clipped: the auto-range fits the
  // means, so extend it (with a little pad) to cover mean ± SD where present.
  if (!lockY) {
    const _eb = [];
    datasets.forEach(ds => { if (Array.isArray(ds._sdArr)) ds._sdArr.forEach((sd, i) => { const raw = ds.data[i]; const v = (raw && typeof raw === 'object') ? raw.y : raw; if (v != null && sd > 0) _eb.push(v + sd, v - sd); }); });
    if (_eb.length) {
      const lo = Math.min(..._eb), hi = Math.max(..._eb), pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.02 || 1;
      yMin = (yMin != null) ? Math.min(yMin, lo - pad) : lo - pad;
      yMax = (yMax != null) ? Math.max(yMax, hi + pad) : hi + pad;
    }
  }
  // Headroom above the highest (and below the lowest) thing drawn. The auto-range ends exactly at the
  // data maximum, and the projection line runs right up to the spec limit it
  // crosses: its end marker and the "~23.6 mo" shelf-life label sit ABOVE that
  // point and were cut off by the top edge (as were point labels near the top).
  // Every dataset counts — values, trend, CI and projection alike.
  if (!lockY) {
    const _all = datasets.flatMap(d => d.data).map(v => (v && typeof v === 'object') ? v.y : v).filter(v => v != null && isFinite(v));
    if (_all.length) {
      const lo = Math.min(..._all), hi = Math.max(..._all);
      // …and BELOW the lowest, for the mirror case: a falling projection runs
      // DOWN to a lower spec (Viscosity to 3000 cP) and its crossing marker sat
      // on the bottom edge. Never below 0 when every value is non-negative.
      if (logY) {
        if (hi > 0) yMax = Math.max(yMax != null ? yMax : -Infinity, hi * 1.25);
        if (lo > 0) yMin = Math.min(yMin != null ? yMin : Infinity, lo / 1.25);
      } else {
        const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.05 || 1;
        yMax = Math.max(yMax != null ? yMax : -Infinity, hi + pad);
        const floor = (lo >= 0 && !rel) ? Math.max(0, lo - pad) : lo - pad;
        yMin = Math.min(yMin != null ? yMin : Infinity, floor);
      }
    }
  }
  // Point-label plugin (optional, off by default).
  const labelsPlugin = prefs.pointLabels === 'off' ? null : {
    id: 'stabPointLabels',
    afterDatasetsDraw(chart) {
      const isDate = prefs.pointLabels === 'date';
      const items = [], lines = [];
      chart.data.datasets.forEach((ds, dsIdx) => {
        const meta = chart.getDatasetMeta(dsIdx);
        if (meta.hidden) return;
        // Every drawn line is an obstacle, trend lines included; CI edges are
        // borderless (fill only), so they are not.
        const drawn = ds.borderColor && ds.borderColor !== 'rgba(0,0,0,0)' && ds.showLine !== false;
        if (drawn) lines.push(meta.data.filter(p => p && p.x != null && !p.skip).map(p => ({ x: p.x, y: p.y })));
        // Only label the value series — not trend / CI overlays
        if (/· (trend|CI|CI-low|projection|crossing)$/.test(ds.label || '') || ds._targetMonths != null) return;
        meta.data.forEach((pt, i) => {
          const raw = ds.data[i];
          const yVal = (raw && typeof raw === 'object') ? raw.y : raw;   // {x,y} in elapsed mode
          if (yVal == null || pt.x == null) return;
          const text = !isDate ? (rel ? _stabRelFmt(yVal, rel) : _stabFmt(yVal))
            : elapsed ? xu.short(raw.x, raw.x >= 10 ? 0 : 1)
            : new Date(raw.x).toISOString().slice(5, 10);
          // A reading outside a typed Y range isn't drawn, so neither is its label.
          if (pt.y < chart.chartArea.top - 1 || pt.y > chart.chartArea.bottom + 1) return;
          items.push({ x: pt.x, y: pt.y, text, ds: dsIdx });
        });
      });
      const series = new Set(items.map(it => it.ds)).size;
      _stabDrawPointLabels(chart.ctx, chart.chartArea, items, isDate, c.text, undefined, lines, series > 1);
    },
  };

  // Error bars: ±SD whiskers at dates where same-date replicates were averaged
  // into one point. Only the value datasets carry _sdArr (category / date mode);
  // trend / CI / elapsed datasets don't, so they're skipped. A no-op wherever
  // sd is 0 (single reading), so non-replicated series look exactly as before.
  const errBarPlugin = {
    id: 'stabErrBars',
    afterDatasetsDraw(chart) {
      const { ctx: ex, scales } = chart;
      chart.data.datasets.forEach((ds, dsIdx) => {
        if (!Array.isArray(ds._sdArr)) return;
        const meta = chart.getDatasetMeta(dsIdx);
        ex.save(); ex.strokeStyle = ds.borderColor; ex.lineWidth = 1;
        // Clipped to the plot: with a typed Y range a whisker can reach past it.
        const ca = chart.chartArea; ex.beginPath(); ex.rect(ca.left, ca.top, ca.right - ca.left, ca.bottom - ca.top); ex.clip();
        ds._sdArr.forEach((sd, i) => {
          if (!(sd > 0)) return;
          const raw = ds.data[i]; if (raw == null) return;
          const v = (raw && typeof raw === 'object') ? raw.y : raw;   // {x,y} in elapsed mode
          if (v == null) return;
          const pt = meta.data[i]; if (!pt) return;
          const yTop = scales.y.getPixelForValue(v + sd), yBot = scales.y.getPixelForValue(v - sd);
          ex.beginPath();
          ex.moveTo(pt.x, yTop); ex.lineTo(pt.x, yBot);
          ex.moveTo(pt.x - 3, yTop); ex.lineTo(pt.x + 3, yTop);
          ex.moveTo(pt.x - 3, yBot); ex.lineTo(pt.x + 3, yBot);
          ex.stroke();
        });
        ex.restore();
      });
    },
  };

  // Shelf-life marker label: "~N mo" beside each crossing diamond (elapsed mode).
  const shelfPlugin = {
    id: 'stabShelf',
    afterDatasetsDraw(chart) {
      const { ctx: cx2 } = chart;
      chart.data.datasets.forEach((ds, dsIdx) => {
        if (ds._targetMonths != null) {
          // Label sits LEFT of the line at mid-height: the plot's corners
          // already carry the spec labels.
          const [p0, p1] = chart.getDatasetMeta(dsIdx).data;
          if (!p0 || !p1) return;
          cx2.save(); cx2.font = '600 10px sans-serif'; cx2.fillStyle = flInk('#475569');
          cx2.textAlign = 'right'; cx2.textBaseline = 'middle';
          cx2.fillText('target ' + _stabFmtMonths(ds._targetMonths), p0.x - 5, (p0.y + p1.y) / 2);
          cx2.restore();
          return;
        }
        if (ds._shelfLifeMonths == null) return;
        const pt = chart.getDatasetMeta(dsIdx).data[0];
        if (!pt) return;
        // A crossing outside a typed Y range isn't drawn; nor is its label.
        if (pt.y < chart.chartArea.top - 1 || pt.y > chart.chartArea.bottom + 1) return;
        cx2.save();
        cx2.font = 'bold 10px sans-serif';
        cx2.fillStyle = ds.borderColor;
        cx2.textAlign = 'center'; cx2.textBaseline = 'bottom';
        cx2.fillText('~' + _stabFmtMonths(ds._shelfLifeMonths) + (ds._overdue ? ' · overdue' : ''), pt.x, pt.y - 9);
        cx2.restore();
      });
    },
  };

  const _xGrid = { color: c.grid, display: _stabGridOn('trend'), drawTicks: false };
  const xTickPlugin = _stabXTickPlugin(c.tick);
  // Chart height grows with the lines it has to separate (Jun, 2026-09-24): the
  // in-canvas legend takes a row per ~3 series and each line needs room for its
  // labels, so a fixed height left 5 series × 2 conditions a 116px plot where
  // lines and labels piled up. 360px up to two lines, +36px per extra, max 620.
  const _nLines = datasets.filter(d => !/· (trend|CI|CI-low|projection|crossing)$/.test(d.label || '') && d._targetMonths == null).length;
  const _canvasBox = mount.querySelector('.stab-trend-canvas');
  if (_canvasBox) _canvasBox.style.minHeight = _stabTrendHeight(_nLines) + 'px';
  const _poolN = datasets.reduce((n, d) => n + ((d._batchesArr || []).filter(b => b.length > 1).length), 0);
  const _poolNote = mount.querySelector('#stab-pool-note');
  if (_poolNote) _poolNote.innerHTML = _poolN
    ? `<span style="color:var(--dk-text-3, #475569)">▲</span> ${flMsg('ui.stab.pool_note', { n: _poolN }, "{{n}} dates average readings from 2+ batches (hover for which). The Batch level draws each batch on its own.")}`
    : '';
  _stabChart = new Chart(ctx, {
    type: 'line',
    // Both x modes plot {x,y} points on a linear axis (no shared labels).
    data: { datasets },
    options: {
      responsive: true, maintainAspectRatio: false,
      // Hover to look, click a point to act: the tooltip, the pointer cursor
      // and the click all key off the value point UNDER the pointer (never
      // its date column, never a trend/CI line), and a click always opens the
      // readings menu, even for one reading, so the page never changes until
      // the user picks a report there.
      interaction: { mode: 'point', intersect: true },
      onClick: (evt, els, chart) => {
        const hit = (els || []).find(e => chart.data.datasets[e.datasetIndex]?._pointMeta);
        if (!hit) return;
        const ds = chart.data.datasets[hit.datasetIndex];
        const all = ds && ds._pointAll && ds._pointAll[hit.index];
        // Arm a return hint so Back blinks this point (series + test date).
        try {
          const pm = ds && ds._pointMeta && ds._pointMeta[hit.index];
          if (pm && pm.date) _pendingReturnHint = { stab: { label: ds.label, date: pm.date.toISOString().slice(0, 10) } };
        } catch (_) {}
        const meta = ds && ds._pointMeta && ds._pointMeta[hit.index];
        const list = (all && all.length) ? all : (meta ? [meta] : []);
        if (list.length) _stabPointChooser(evt, list, ds.label, unit);
      },
      onHover: (evt, els, chart) => {
        const overPoint = els && els.some(e => chart.data.datasets[e.datasetIndex]?._pointMeta);
        if (chart.canvas) chart.canvas.style.cursor = overPoint ? 'pointer' : 'default';
      },
      scales: {
        x: elapsed
          // Month 0 sits ON the Y axis (36u): it is the time origin, and a
          // stability plot reads slope and starting value from there. offset
          // used to pad both ends, which put T₀ ~27px in from the axis. The
          // right end keeps 3% room (grace); T₀ points draw over the axis line
          // instead of being cut in half (t0Clip below). Date mode keeps its pad.
          ? { type: 'linear', min: 0, offset: false, grace: '3%', title: { display: true, text: xu.title, color: c.text }, ..._stabElapsedTicks(xu, c.tick), grid: _xGrid }
          : { type: 'linear', ..._stabDateAxisRange(allDateStrs), title: { display: true, text: flMsg('ui.test.test_date', null, "Test date"), color: c.text },
              afterBuildTicks: (sc) => { const t = _stabCalendarTicks(sc.min, sc.max, sc.width); sc.$stabTickUnit = t.unit; sc.ticks = t.values.map(value => ({ value })); },
              ticks: { color: c.tick, autoSkip: false, maxRotation: 0, callback: function (v) { return _stabCalendarTickLabel(v, this.$stabTickUnit); } },
              grid: _xGrid },
        y: {
          type: logY ? 'logarithmic' : 'linear',
          title: { display: true, text: rel === 'pct' ? flMsg('ui.stab.axis_pct_change', { param: _stabState.parameter }, "{{param}}, % change from T₀")
            : rel === 'delta' ? flMsg('ui.stab.axis_delta_change', { param: _stabState.parameter, unit: unit ? ` (${unit})` : '' }, "{{param}}, change from T₀{{unit}}")
            : _stabState.parameter + (unit ? ` (${unit})` : ''), color: c.text },
          ticks: { color: c.tick, ...(rel ? { callback: (v) => _stabRelFmt(v, rel) } : {}) }, grid: { color: c.grid, display: _stabGridOn('trend') },
          ..._stabYBounds(yRange, yMin, yMax, logY),
        },
      },
      plugins: {
        legend: { position: 'top', onClick: (e, it, lg) => { if (it.datasetIndex != null) Chart.defaults.plugins.legend.onClick.call(lg, e, it, lg); },
                  labels: { boxWidth: 12, color: c.text, font: { size: 11 }, generateLabels: _stabTrendLegend,
                  filter: (it) => !/· (trend|CI|CI-low|projection|crossing)$/.test(it.text) && !/^Target \d/.test(it.text) } },
        tooltip: { mode: 'point', intersect: true,
          // Only value points get a tooltip; trend / CI / projection overlays
          // are read from the legend and the shelf-life label.
          filter: (cx) => !!(cx.dataset && cx.dataset._pointMeta),
          callbacks: {
          // Date mode's x is a timestamp; without this the title prints the raw ms.
          ...(elapsed ? {} : { title: (items) => (items && items[0] && items[0].parsed) ? new Date(items[0].parsed.x).toISOString().slice(0, 10) : '' }),
          // A short summary: value (or mean ± SD of n), month on stability,
          // result. The readings themselves live in the click menu.
          label: (cx) => {
            const lines = [rel ? `${cx.dataset.label}: ${_stabRelFmt(cx.parsed.y, rel)}${rel === 'delta' && unit ? ' ' + unit : ''} from T₀`
              : `${cx.dataset.label}: ${_stabFmt(cx.parsed.y)}${unit ? ' ' + unit : ''}`];
            const _n = cx.dataset._nArr && cx.dataset._nArr[cx.dataIndex];
            const _sd = cx.dataset._sdArr && cx.dataset._sdArr[cx.dataIndex];
            if (_n > 1) lines[0] += ` ± ${_stabFmt(_sd)}${rel === 'pct' ? '%' : ''} ${flMsg('ui.stab.mean_of_n', { n: _n }, '(mean of {{n}})')}`;
            const _raw = rel && cx.dataset._rawY ? cx.dataset._rawY[cx.dataIndex] : null;
            if (_raw != null) lines.push(`${_stabFmt(_raw)}${unit ? ' ' + unit : ''} (T₀ ${_stabFmt(cx.dataset._t0)})`);
            const _bs = cx.dataset._batchesArr && cx.dataset._batchesArr[cx.dataIndex];
            if (_bs && _bs.length > 1) lines.push(`▲ Pools ${_bs.length} batches: ${_bs.slice(0, 4).join(', ')}${_bs.length > 4 ? ', …' : ''}`);
            if (elapsed && cx.parsed.x != null) lines.push(flMsg('ui.stab.month_on_stability', { unit: xu.name, n: xu.short(cx.parsed.x).slice(1) }, '{{unit}} {{n}} from T₀'));
            const _m0 = cx.dataset._pointMeta && cx.dataset._pointMeta[cx.dataIndex];
            if (_m0 && _m0.sharedT0) lines.push(flMsg('ui.stab.shared_t0', { from: _m0.sharedFrom ? flMsg('ui.stab.tested_under', { from: _m0.sharedFrom }, ', tested under {{from}}') : '' }, 'Shared T₀{{from}}'));
            const all = cx.dataset._pointAll && cx.dataset._pointAll[cx.dataIndex];
            const _doubt = _stabDoubtText(all);
            if (all && all.length > 1) {
              const nf = all.filter(r => r.pf === 'fail').length, np = all.filter(r => r.pf === 'pass').length;
              if (nf || np) lines.push(`${all.length} readings: ${[np ? `${np} pass` : '', nf ? `${nf} fail` : ''].filter(Boolean).join(', ')}`);
              if (_doubt) lines.push(_doubt);
              return lines;
            }
            const meta = cx.dataset._pointMeta && cx.dataset._pointMeta[cx.dataIndex];
            if (meta) {
              const res = meta.pf === 'pass' ? '✓ Pass' : meta.pf === 'fail' ? '✕ Fail' : '';
              const src = meta.sampleUid || meta.batchUid || '';
              if (res || src) lines.push([res, src].filter(Boolean).join(' · '));
            }
            if (_doubt) lines.push(_doubt);
            return lines;
          },
          footer: (items) => {
            const cx = items && items[0];
            const all = cx && cx.dataset._pointAll && cx.dataset._pointAll[cx.dataIndex];
            const n = (all && all.length) || (cx && cx.dataset._pointMeta && cx.dataset._pointMeta[cx.dataIndex] ? 1 : 0);
            return n ? flMsg('ui.stab.click_for', { what: n === 1 ? flMsg('ui.stab.the_reading', null, 'the reading') : flMsg('ui.stab.the_n_readings', { n }, 'the {{n}} readings') }, 'Click for {{what}}') : '';
          },
        } },
      },
    },
    plugins: [linesPlugin, shelfPlugin, errBarPlugin, xTickPlugin, ...(labelsPlugin ? [labelsPlugin] : []), ...(elapsed ? [_stabT0ClipPlugin] : [])],
  });
  _stabChart.$stabDateAxis = !elapsed;
  _stabYUnit.trend = unit;
  _stabYCountHidden('trend', datasets.filter(d => d._pointMeta).flatMap(d => d.data)
    .map(v => (v && typeof v === 'object') ? v.y : v), yRange);
  _stabTrackChart();
  _stabArmZoom();
}

// ---- PLOT 2: Control chart -------------------------------------

// The series the control chart can show: one per selected item × run
// condition, never pooled. An individuals chart describes ONE process — it
// used to pool every selected item and both storage arms into one line, so its
// sigma measured the gap between products or between 25 °C and 40 °C, not the
// process's own variation.
function _stabControlSeries() {
  const out = [];
  _stabState.formulationIds.forEach(fid => {
    const data = _stabFilteredDataFor(fid);
    const byC = new Map();
    (data.points || []).forEach(p => { const k = (p.cond || '').trim(); if (!byC.has(k)) byC.set(k, []); byC.get(k).push(p); });
    const conds = [...byC.keys()].sort();
    const tags = (typeof flCondTags === 'function') ? flCondTags(conds) : conds;
    conds.forEach((c, i) => out.push({
      // NOT '\u0000' — this key round-trips through an HTML <option value>
      // (_stabRenderControl below), and the HTML5 tokenizer replaces every
      // literal NUL with U+FFFD while parsing, so the value read back from
      // the DOM on change would never match a freshly-built key again — the
      // Series picker looked like it worked (the <select> visually showed
      // the pick) but every change silently fell through to the "longest
      // record" fallback, so it always snapped back to the same series
      // (Jun, 2026-09-22). U+241F is never going to appear in a formulation
      // id or a condition string, and isn't NUL, so it survives HTML intact.
      key: fid + '\u241F' + c, fid, cond: c, points: byC.get(c), data,
      label: _stabItemName(fid) + (conds.length > 1 ? ' · ' + tags[i] : ''),
    }));
  });
  return out;
}
function _stabSetControlSeries(key) {
  _stabState.controlSeries = key;
  _stabPersist();
  _stabRenderChart();
}

// ---- Time gaps on the control chart (build 39t) -------------------------
// The control chart plots one slot per test, oldest → newest — the order the
// Nelson rules count in, and the standard individuals-chart layout. The cost:
// an uneven schedule is invisible, so six months without a test looked the
// same as one, and a jump across it read as process noise instead of "nobody
// tested for half a year". So an UNUSUAL gap is marked: the line goes dashed
// across it, a faint divider and its length ("5 mo") sit at the bottom of the
// plot, and the tooltip of the test after it says how long it had been.
// Unusual = more than twice the typical (median) spacing AND at least two
// weeks longer than it: monthly pulls flag a 3-month hole, daily QC flags a
// two-week shutdown but not a weekend.
// Returns one entry per segment (i → i+1): the gap in days, or 0 when usual.
function _stabSeqGaps(dates) {
  const ms = (dates || []).map(d => (d instanceof Date ? d.getTime() : Date.parse(d)));
  const diffs = [];
  for (let i = 0; i < ms.length - 1; i++) diffs.push(isFinite(ms[i]) && isFinite(ms[i + 1]) ? (ms[i + 1] - ms[i]) / 86400000 : NaN);
  const ok = diffs.filter(d => isFinite(d) && d > 0).sort((a, b) => a - b);
  if (ok.length < 2) return diffs.map(() => 0);
  const med = ok.length % 2 ? ok[(ok.length - 1) / 2] : (ok[ok.length / 2 - 1] + ok[ok.length / 2]) / 2;
  return diffs.map(d => (isFinite(d) && d > 2 * med && d - med >= 14) ? d : 0);
}
// "10 d", "3 wk", "5 mo", "1.5 yr".
function _stabFmtGap(days) {
  if (!(days > 0)) return '';
  if (days < 21) return Math.round(days) + ' d';
  if (days < 61) return Math.round(days / 7) + ' wk';
  const mo = days / 30.4375;
  if (mo < 24) return (mo < 10 ? Math.round(mo * 2) / 2 : Math.round(mo)) + ' mo';
  return (Math.round(mo / 12 * 2) / 2) + ' yr';
}

function _stabRenderControl(mount) {
  { const _gk = _stabGradedKind(); if (_gk) { mount.innerHTML = _stabGradedNoNumbersHtml(_gk, flMsg('ui.stab.plot_control', null, "Control chart")); return; } }
  // Which series: the one the user picked, else the longest record, and on a
  // tie the one under the declared default condition (flCondDefaultScore).
  const series = _stabControlSeries();
  let cur = series.find(x => x.key === _stabState.controlSeries);
  if (!cur) cur = series.slice().sort((a, b) => (b.points.length - a.points.length)
    || (((b.points[0] || {}).isDefault || 0) - ((a.points[0] || {}).isDefault || 0)))[0];
  const picker = series.length > 1
    ? `<div style="display:flex;align-items:center;gap:6px;justify-content:center;padding:0 8px 6px;font-size:12px;color:var(--dk-text-3, #475569)">Series
        <select data-fl-form-dd="asis" onchange="_stabSetControlSeries(this.value)" style="width:auto;padding:3px 8px;border:1px solid var(--border);border-radius:10px;font-size:12px;background:var(--dk-surface, #fff)" data-tip="One process per chart: one item, one condition">
          ${series.map(x => `<option value="${esc(x.key)}"${x === cur ? ' selected' : ''}>${esc(x.label)} (${x.points.length} dates)</option>`).join('')}
        </select></div>`
    : '';
  // The engine's mount is a flex ROW, so a canvas and a chip dropped in as
  // siblings lay out side by side: the chip became a 272px column down the
  // right-hand edge with its text wrapped one word per line (seen 2026-09-21).
  // Everything therefore goes inside a COLUMN frame, the same shape the trend
  // plot builds. The canvas keeps its own positioned wrapper so the zoom
  // marquee has something to sit in.
  const mrOn = _stabPref('control', 'mrChart') !== false;
  mount.innerHTML = '<div class="stab-control-frame" style="display:flex;flex-direction:column;width:100%;min-height:0;flex:1">'
    + picker
    // The canvases sit absolute in boxes of their own height, as on the trend (Jun, 14 Dec: "keep pressing Include 0,
    // plot height increases"): in the flow, each redraw sized the chart to a box the chart itself had sized, a few px more each time.
    + '<div style="position:relative;flex:1;min-height:' + (mrOn ? 240 : 320) + 'px"><canvas id="stab-chart-canvas" style="position:absolute;left:0;top:0"></canvas></div>'
    + (mrOn ? '<div style="position:relative;flex:0 0 130px;margin-top:16px"><canvas id="stab-mr-canvas" style="position:absolute;left:0;top:0"></canvas></div>' : '')
    // Zoom chip, then the axis controls, right under the plot as on the trend;
    // the out-of-control list (which can run several lines) comes after them.
    + '<div id="stab-zoom-chip" style="text-align:center;padding:4px 8px 0"></div>'
    + `<div class="stab-ctl-axes" data-no-report data-viz-bar style="display:flex;justify-content:center;align-items:center;gap:6px 18px;flex-wrap:wrap;padding-top:6px">${_stabControlAxesCtlHtml()}</div>`
    + '<div id="stab-ooc-list"></div>'
    + '</div>';
  const ctx = mount.querySelector('canvas').getContext('2d');
  const c = _stabAxisColors();
  const prefs = _stabState.plotPrefs.control;
  // One point per test date of the chosen series (see _stabilityDataForSamples).
  const allPts = (cur ? cur.points : []).map(p => ({ x: p.date, y: p.value, fname: cur.label, batches: _stabPointBatches(p.readings || [p]), readings: (p.readings && p.readings.length) ? p.readings : [p] }))
    .sort((a, b) => a.x - b.x);
  if (allPts.length < 2) {
    mount.innerHTML = '<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px;text-align:center">Need ≥ 2 test dates for a control chart.</div>';
    return;
  }
  // The chosen series' own spec band (it is one item now, so there is nothing
  // to intersect), drawn under the global "Spec band" overlay like the Trend.
  let specMin = null, specMax = null;
  const _cd = cur && cur.data;
  if (_cd?.spec && Number.isFinite(_cd.spec.min)) specMin = _cd.spec.min;
  if (_cd?.spec && Number.isFinite(_cd.spec.max)) specMax = _cd.spec.max;
  const ys = allPts.map(p => p.y);
  const yRange = _stabYRange('control');
  let cc = _stabIChart(ys);
  if (!cc) { mount.innerHTML = '<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px">Cannot compute control limits.</div>'; return; }
  // Keep only the rules the user has switched on. A point can break more than
  // one, so this filters per RULE rather than per point: with R1 off, a point
  // that broke R1 and R2 is still out of control on R2.
  const enabled = new Set(prefs.rules || []);
  cc.rules = (cc.rules || []).map(list => (list || []).filter(h => enabled.has(String(h.r))));
  cc.flags = cc.rules.map(list => (list[0] ? list[0].r : ''));
  const labels = allPts.map(p => p.x.toISOString().slice(0,10));
  const gaps = _stabSeqGaps(allPts.map(p => p.x));
  const gapPlugin = !gaps.some(Boolean) ? null : {
    id: 'stabCtrlGaps',
    afterDatasetsDraw(chart) {
      const meta = chart.getDatasetMeta(0), a = chart.chartArea, gx = chart.ctx;
      gaps.forEach((g, i) => {
        const p0 = meta.data[i], p1 = meta.data[i + 1];
        if (!g || !p0 || !p1) return;
        const mx = Math.round((p0.x + p1.x) / 2) + 0.5;
        if (mx < a.left || mx > a.right) return;   // outside a box zoom
        gx.save();
        gx.strokeStyle = c.tick; gx.globalAlpha = 0.35; gx.lineWidth = 1; gx.setLineDash([2, 3]);
        gx.beginPath(); gx.moveTo(mx, a.top); gx.lineTo(mx, a.bottom - 14); gx.stroke();
        gx.globalAlpha = 1; gx.setLineDash([]);
        gx.font = '600 9.5px sans-serif'; gx.textAlign = 'center'; gx.textBaseline = 'bottom';
        const t = _stabFmtGap(g);
        gx.strokeStyle = (typeof _testDarkMode !== 'undefined' && _testDarkMode) ? '#1f2937' : '#fff';
        gx.lineWidth = 3; gx.lineJoin = 'round'; gx.strokeText(t, mx, a.bottom - 3);
        gx.fillStyle = c.tick; gx.fillText(t, mx, a.bottom - 3);
        gx.restore();
      });
    },
  };
  const pointBg  = cc.flags.map(f => f ? '#dc2626' : '#2563eb');
  const pointBd  = cc.flags.map(f => f ? '#dc2626' : '#2563eb');
  // Point labels (optional, off by default), placed like the Trend plot's.
  const ctrlLabelsPlugin = prefs.pointLabels === 'off' ? null : {
    id: 'stabCtrlPointLabels',
    afterDatasetsDraw(chart) {
      const isDate = prefs.pointLabels === 'date';
      const items = [];
      chart.getDatasetMeta(0).data.forEach((pt, i) => {
        const v = ys[i];
        if (v == null) return;
        if (pt.y < chart.chartArea.top - 1 || pt.y > chart.chartArea.bottom + 1) return;   // outside a typed Y range
        items.push({ x: pt.x, y: pt.y, text: isDate ? (labels[i] || '').slice(5) : _stabFmt(v) });
      });
      const line = chart.getDatasetMeta(0).data.filter(p => p && p.x != null).map(p => ({ x: p.x, y: p.y }));
      _stabDrawPointLabels(chart.ctx, chart.chartArea, items, isDate, c.text, 8, [line]);
    },
  };
  _stabChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: 'Value',
        data: ys,
        borderColor: '#2563eb',
        backgroundColor: 'rgba(37,99,235,0.10)',
        pointBackgroundColor: pointBg,
        pointBorderColor: pointBd,
        pointRadius: cc.flags.map((f, i) => f ? 6 : allPts[i].batches.length > 1 ? 6 : 4),
        pointBorderWidth: cc.flags.map(f => f ? 2.5 : 1),
        // A date pooling 2+ batches (14n): its value is their mean, so the
        // moving range across it mixes batch-to-batch with run-to-run.
        pointStyle: allPts.map(p => p.batches.length > 1 ? _STAB_POOL_STYLE : 'circle'),
        tension: 0,
        // Dashed across an unusual time gap (see _stabSeqGaps).
        segment: { borderDash: (sc) => gaps[sc.p0DataIndex] ? [5, 4] : undefined },
        _retMeta: allPts.map(p => ({ date: p.x })),   // Back from a point's report blinks it (flStabBlinkReturn)
      }],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      // A point opens its readings, as on Trend over time (Jun, 18 Nov: the control chart only showed the value):
      // each reading behind that test date, and from there its report.
      onClick: (evt, els) => {
        const hit = (els || []).find(e => e.datasetIndex === 0);
        const pt = hit ? allPts[hit.index] : null;
        if (!pt || !pt.readings.length) return;
        try { _pendingReturnHint = { stab: { label: 'Value', date: pt.x.toISOString().slice(0, 10) } }; } catch (_) {}
        _stabPointChooser(evt, pt.readings, cur.label, (cur.data && cur.data.unit) || '');
      },
      onHover: (evt, els, chart) => { if (chart.canvas) chart.canvas.style.cursor = (els || []).some(e => e.datasetIndex === 0) ? 'pointer' : 'default'; },
      scales: {
        x: { title: { display: true, text: 'Sequence (oldest → newest)', color: c.text }, ticks: { color: c.tick }, grid: { color: c.grid, display: _stabGridOn('control'), drawTicks: false } },
        y: { title: { display: true, text: _stabState.parameter, color: c.text }, ticks: { color: c.tick }, grid: { color: c.grid, display: _stabGridOn('control') },
             ...(() => {
               const r = _stabSpecInView(ys, specMin, specMax, prefs.yZero && !yRange ? 0 : null, null, false);
               // Headroom, as on the Trend chart: the auto-range ended at the
               // largest reading, so an out-of-control point at the top sat ON
               // the edge with its label squeezed beside it. Span the readings
               // AND the control limits (whose labels sit just above each line),
               // padded both ways — never below 0 for all-non-negative data.
               const vs = ys.filter(v => v != null && isFinite(v)).concat([cc.ucl, cc.lcl].filter(v => v != null && isFinite(v)));
               if (vs.length) {
                 const hi = Math.max(...vs), lo = Math.min(...vs), pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.05 || 1;
                 r.yMax = Math.max(r.yMax != null ? r.yMax : -Infinity, hi + pad);
                 const floor = ys.every(v => v == null || v >= 0) ? Math.max(0, lo - pad) : lo - pad;
                 r.yMin = Math.min(r.yMin != null ? r.yMin : Infinity, floor);
               }
               return _stabYBounds(yRange, r.yMin, r.yMax, false);
             })() },
      },
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: {
          // Every rule this point broke, in the pills' own words. Chart.js
          // renders an array as one line each.
          afterLabel: (cx) => {
            const hits = (cc.rules[cx.dataIndex] || []);
            const gap = cx.dataIndex > 0 ? gaps[cx.dataIndex - 1] : 0;
            const out = gap ? [flMsg('ui.stab.since_prev_test', { gap: _stabFmtGap(gap) }, '{{gap}} since the previous test')] : [];
            const _bs = allPts[cx.dataIndex] && allPts[cx.dataIndex].batches;
            if (_bs && _bs.length > 1) out.push(`▲ Pools ${_bs.length} batches: ${_bs.slice(0, 4).join(', ')}${_bs.length > 4 ? ', …' : ''}`);
            if (!hits.length) return out;
            return out.concat([flMsg('ui.stab.out_of_control_warn', null, '⚠ Out of control')], hits.map(h => '   ' + _stabNelsonText(h, 'long')));
          },
          // The same last line as Trend over time's tooltip.
          footer: (items) => {
            const cx = (items || [])[0], pt = cx && cx.datasetIndex === 0 ? allPts[cx.dataIndex] : null, n = pt ? pt.readings.length : 0;
            return n ? flMsg('ui.stab.click_for', { what: n === 1 ? flMsg('ui.stab.the_reading', null, 'the reading') : flMsg('ui.stab.the_n_readings', { n }, 'the {{n}} readings') }, 'Click for {{what}}') : '';
          },
        } },
      },
    },
    plugins: [{
      id: 'stabCtrlLimits',
      afterDatasetsDraw(chart) {
        const { ctx, chartArea, scales: { y } } = chart;
        const bands = new Set(prefs.sigmaBands || []);
        const cl = prefs.centerLine === 'median' ? 'Median' : 'X̄';
        // Build the line list. Center line is always drawn so the
        // chart has an anchor even with all σ bands off. Then add:
        //  - σ bands per the per-plot pills (±1σ / ±2σ / ±3σ)
        //  - UCL/LCL when the GLOBAL "Control limits" overlay is on
        //    (so the toolbar toggle has actual effect on this view,
        //    not just on the Trend view)
        //  - Spec lines when the GLOBAL "Spec band" overlay is on
        //    (red dashed lines at acceptance min/max)
        const lines = [
          { y: cc.mean,  color:'rgba(124,58,237,0.55)', dash:[],    label:`${cl} ${_stabFmt(cc.mean)}` },
        ];
        if (bands.has('1')) {
          lines.push({ y: cc.mean + cc.sigma, color:'rgba(124,58,237,0.25)', dash:[1,2], label:`+1σ` });
          lines.push({ y: cc.mean - cc.sigma, color:'rgba(124,58,237,0.25)', dash:[1,2], label:`−1σ` });
        }
        if (bands.has('2')) {
          lines.push({ y: cc.ucl2s, color:'rgba(124,58,237,0.35)', dash:[1,3], label:`+2σ` });
          lines.push({ y: cc.lcl2s, color:'rgba(124,58,237,0.35)', dash:[1,3], label:`−2σ` });
        }
        // UCL/LCL = the ±3σ band only. The Trend chart's "Control limits"
        // overlay is not offered here, so it must not draw here either.
        if (bands.has('3')) {
          lines.push({ y: cc.ucl, color: 'rgba(124,58,237,0.65)', dash: [2,4], label: `UCL ${_stabFmt(cc.ucl)}` });
          lines.push({ y: cc.lcl, color: 'rgba(124,58,237,0.65)', dash: [2,4], label: `LCL ${_stabFmt(cc.lcl)}` });
        }
        if (_stabSpecOn()) {
          if (specMin != null) lines.push({ y: specMin, color:'rgba(220,38,38,0.55)', dash:[4,4], label:`spec ≥ ${_stabFmt(specMin)}` });
          if (specMax != null) lines.push({ y: specMax, color:'rgba(220,38,38,0.55)', dash:[4,4], label:`spec ≤ ${_stabFmt(specMax)}` });
        }
        lines.forEach(line => {
          const yp = y.getPixelForValue(line.y);
          if (yp < chartArea.top || yp > chartArea.bottom) return;
          ctx.save(); ctx.strokeStyle = line.color; ctx.setLineDash(line.dash); ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(chartArea.left, yp); ctx.lineTo(chartArea.right, yp); ctx.stroke();
          ctx.fillStyle = line.color; ctx.font = 'bold 10px sans-serif';
          ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
          ctx.fillText(line.label, chartArea.right - 6, yp - 3); ctx.restore();
        });
      },
    }, _stabXTickPlugin(c.tick)].concat(gapPlugin ? [gapPlugin] : [], ctrlLabelsPlugin ? [ctrlLabelsPlugin] : []),
  });
  _stabTrackChart();
  const _ccUnit = (cur && cur.data && cur.data.unit) || '';
  _stabMrChart = mrOn ? _stabRenderMR(mount.querySelector('#stab-mr-canvas'), ys, labels, cc, _ccUnit, c, allPts, cur.label) : null;
  _stabArmZoom();
  // Which dots are red, and what broke — without hovering fifteen of them.
  const oocHost = document.getElementById('stab-ooc-list');
  if (oocHost) oocHost.innerHTML = _stabNelsonListHtml(cc, labels, ys, _ccUnit) + _stabMedianHintHtml(ys) + (mrOn ? _stabMRListHtml(ys, labels, cc, _ccUnit) : '');
  _stabYUnit.control = _ccUnit;
  _stabYCountHidden('control', ys, yRange);
}

// ---- Moving range under the control chart (I-MR, Jun 1 Nov) ---------------------------------------------------
// Each point's jump from the one before. The I-chart's σ is their mean ÷ 1.128, so one big jump that widens its limits
// shows here. Limit: UCL = 3.267 × MR̄ (D4 for ranges of 2); there is no lower one.
const _STAB_MR_D4 = 3.267;
let _stabMrChart = null;
function _stabMR(ys) {
  const mr = ys.map((v, i) => i ? Math.abs(v - ys[i - 1]) : null);
  const vals = mr.slice(1);
  const bar = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  const ucl = bar != null ? _STAB_MR_D4 * bar : null;
  return { mr, bar, ucl, over: mr.map(v => v != null && ucl != null && v > ucl + 1e-12) };
}
function _stabRenderMR(canvas, ys, labels, cc, unit, c, pts, seriesLabel) {
  if (!canvas || ys.length < 2) return null;
  const m = _stabMR(ys);
  const red = m.over.map(o => o ? '#dc2626' : '#2563eb');
  const top = Math.max(m.ucl || 0, ...m.mr.filter(v => v != null)) * 1.15 || 1;
  const u = unit ? ' ' + unit : '';
  const chart = new Chart(canvas.getContext('2d'), {
    type: 'line',
    data: { labels, datasets: [{ label: flMsg('ui.stab.moving_range', null, "Moving range"), data: m.mr, borderColor: '#2563eb', backgroundColor: 'rgba(37,99,235,0.10)',
      pointBackgroundColor: red, pointBorderColor: red, pointRadius: m.over.map(o => o ? 5 : 3), tension: 0, spanGaps: false,
      _retMeta: (pts || []).map(p => ({ date: p.x })) }] },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      // A jump is two tests: its point lists the readings of both, the earlier date first (Jun, 18 Nov).
      onClick: (evt, els) => {
        const hit = (els || [])[0], i = hit ? hit.index : -1;
        if (!pts || i < 1 || m.mr[i] == null || !pts[i] || !pts[i - 1]) return;
        try { _pendingReturnHint = { stab: { label: flMsg('ui.stab.moving_range', null, "Moving range"), date: pts[i].x.toISOString().slice(0, 10) } }; } catch (_) {}
        // The header says the jump (the point clicked), not a mean across both dates; each date heads its own readings
        // with the value the chart plots for it.
        const grp = (k) => pts[k].readings.map(r => ({ ...r, _grp: `${labels[k]} · ${_stabFmt(ys[k])}${u}` }));
        _stabPointChooser(evt, grp(i - 1).concat(grp(i)), `${seriesLabel || ''} · ${labels[i - 1]} → ${labels[i]}`, unit || '', { stat: { label: 'jump', value: m.mr[i] }, statOwn: true, compare: true });
      },
      onHover: (evt, els, chart) => { const i = (els || [])[0] ? els[0].index : -1; if (chart.canvas) chart.canvas.style.cursor = pts && i >= 1 && m.mr[i] != null ? 'pointer' : 'default'; },
      layout: { padding: { top: 4 } },
      scales: {
        // Under the control chart's own dates; the y axis takes its width so the points line up.
        x: { ticks: { display: false }, grid: { color: c.grid, display: _stabGridOn('control'), drawTicks: false } },
        // A little room under zero (Jun, 18 Nov): a jump of 0 sat on the bottom edge, half its point cut off. The
        // axis still starts its numbers at 0.
        y: { min: -top * 0.06, suggestedMax: top, title: { display: true, text: flMsg('ui.stab.moving_range', null, "Moving range"), color: c.text }, ticks: { color: c.tick, maxTicksLimit: 4 },
             afterBuildTicks: (sc) => { sc.ticks = sc.ticks.filter(t => t.value > 0); sc.ticks.unshift({ value: 0 }); },
             grid: { color: c.grid, display: _stabGridOn('control') },
             afterFit: (sc) => { const w = _stabChart && _stabChart.scales && _stabChart.scales.y && _stabChart.scales.y.width; if (w) sc.width = w; } },
      },
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: {
          label: (cx) => flMsg('ui.stab.mr_jump', { val: _stabFmt(cx.parsed.y) + u, from: labels[cx.dataIndex - 1] || '' }, 'Jump {{val}} from {{from}}'),
          afterLabel: (cx) => m.over[cx.dataIndex] ? flMsg('ui.stab.mr_above_limit', { ucl: _stabFmt(m.ucl) }, 'Above the limit {{ucl}}: a bigger jump than chance') : '',
          footer: (items) => { const i = (items || [])[0] ? items[0].dataIndex : -1; return pts && i >= 1 && m.mr[i] != null ? flMsg('ui.stab.click_both_readings', null, 'Click for both tests’ readings') : ''; },
        } },
      },
    },
    plugins: [{
      id: 'stabMrLimits',
      afterDatasetsDraw(ch) {
        const { ctx, chartArea, scales: { y } } = ch;
        [{ v: m.bar, color: 'rgba(124,58,237,0.55)', dash: [], label: `MR̄ ${_stabFmt(m.bar)}` },
         { v: m.ucl, color: 'rgba(124,58,237,0.65)', dash: [2, 4], label: `UCL ${_stabFmt(m.ucl)}` }].forEach(l => {
          if (l.v == null) return;
          const yp = y.getPixelForValue(l.v);
          if (yp < chartArea.top || yp > chartArea.bottom) return;
          ctx.save(); ctx.strokeStyle = l.color; ctx.setLineDash(l.dash); ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(chartArea.left, yp); ctx.lineTo(chartArea.right, yp); ctx.stroke();
          ctx.fillStyle = l.color; ctx.font = 'bold 10px sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
          ctx.fillText(l.label, chartArea.right - 6, yp - 3); ctx.restore();
        });
      },
    }],
  });
  try { if (typeof vizEngine !== 'undefined' && vizEngine.helpers && vizEngine.helpers.trackExtraChart) vizEngine.helpers.trackExtraChart(chart); } catch (_) {}
  return chart;
}
// Under the out-of-control list: the jumps above the moving range limit, by date.
function _stabMRListHtml(ys, labels, cc, unit) {
  const m = _stabMR(ys);
  const hits = m.over.map((o, i) => o ? `${esc(labels[i])} (${esc(_stabFmt(m.mr[i]))}${unit ? ' ' + esc(unit) : ''})` : '').filter(Boolean);
  return hits.length ? `<div style="text-align:center;font-size:11.5px;color:var(--dk-muted, #64748b);padding:2px 8px 4px">Moving range above ${esc(_stabFmt(m.ucl))}: ${hits.join(', ')}</div>` : '';
}

// ---- PLOT 3: Histogram ---------------------------------------------

function _stabRenderHistogram(mount) {
  { const _gk = _stabGradedKind(); if (_gk) { mount.innerHTML = _stabGradedNoNumbersHtml(_gk, 'Histogram'); return; } }
  mount.innerHTML = '<canvas id="stab-chart-canvas"></canvas>';
  const ctx = mount.querySelector('canvas').getContext('2d');
  const c = _stabAxisColors();
  const prefs = _stabState.plotPrefs.histogram;
  // Gather values per formulation so we can optionally stack-by-formulation
  const valuesByForm = _stabState.formulationIds.map(fid => { const pts = _stabFilteredDataFor(fid).points; return {
    fid,
    fname: _stabItemName(fid),
    pts,   // a bar opens the readings in its bin
    values: pts.map(p => p.value),
  }; });
  const allValues = valuesByForm.flatMap(v => v.values);
  const histUnit = _stabState.formulationIds.map(fid => _stabFilteredDataFor(fid).unit).find(Boolean) || '';
  if (allValues.length < 2) { mount.innerHTML = '<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px">Need ≥ 2 values.</div>'; return; }
  const lo = Math.min(...allValues), hi = Math.max(...allValues);
  if (lo === hi) { mount.innerHTML = '<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px">All values are identical — nothing to bin.</div>'; return; }
  // Bin count: explicit override or √n × 2 auto heuristic, as a TARGET: the
  // engine's round-width bins (build 29z) land near it with widths like 25 or
  // 0.05, on a real value axis whose ticks sit on bin edges. Was: raw
  // (hi − lo) / n widths, and category ticks naming each bin's lower edge
  // (5798 / 5845.8 / …) centred under the bars instead of at their edges.
  const target = prefs.bins === 'auto'
    ? Math.max(5, Math.min(20, Math.ceil(Math.sqrt(allValues.length) * 2)))
    : Math.max(2, parseInt(prefs.bins, 10) || 10);
  const B = _vizHistBins(allValues, target);
  const nBins = B.nb;
  const binFor = B.binOf;
  const centre = (i) => (B.edge(i) + B.edge(i + 1)) / 2;
  const labels = new Array(nBins).fill(0).map((_, i) => centre(i));
  const xy = (counts) => counts.map((n, i) => ({ x: centre(i), y: n }));
  let datasets;
  if (prefs.byForm && valuesByForm.length > 1) {
    // Stacked datasets — one per formulation
    datasets = valuesByForm.map((v, ii) => {
      const counts = new Array(nBins).fill(0);
      v.values.forEach(val => { counts[binFor(val)]++; });
      return {
        label: v.fname,
        data: xy(counts),
        backgroundColor: _stabAlpha(_stabColor(ii), 0.7),
        borderColor: _stabColor(ii),
        borderWidth: 1,
        stack: 'a',
      };
    });
  } else {
    const counts = new Array(nBins).fill(0);
    allValues.forEach(val => { counts[binFor(val)]++; });
    datasets = [{
      label: `${_stabState.parameter} (n=${allValues.length})`,
      data: xy(counts),
      backgroundColor: _stabAlpha('#2563eb', 0.7),
      borderColor: '#2563eb', borderWidth: 1,
    }];
  }
  // Stats overlays drawn on top of the histogram via a plugin
  const mean   = allValues.reduce((a, b) => a + b, 0) / allValues.length;
  const sorted = allValues.slice().sort((a, b) => a - b);
  const median = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length/2 - 1] + sorted[sorted.length/2]) / 2;
  const variance = allValues.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, allValues.length - 1);
  const sd = Math.sqrt(variance);
  const valueToX = (v) => v;   // real value axis
  // Overlay lines get a white halo so they read over the bars, and their labels
  // sit as white pills in a band ABOVE the plot (not coloured 10px text on a
  // blue bar). Labels that would collide (mean ≈ median) drop to a second row.
  const overlayDefs = [];
  if (prefs.showMean)   overlayDefs.push({ v: mean,   color: '#7c3aed', dash: [],     label: `Mean ${_stabFmt(mean)}` });
  if (prefs.showMedian) overlayDefs.push({ v: median, color: '#15803d', dash: [5, 4], label: `Median ${_stabFmt(median)}` });
  if (prefs.showSigma) {
    overlayDefs.push({ v: mean - sd, color: '#b45309', dash: [2, 3], label: `−1σ ${_stabFmt(mean - sd)}` });
    overlayDefs.push({ v: mean + sd, color: '#b45309', dash: [2, 3], label: `+1σ ${_stabFmt(mean + sd)}` });
  }
  const LABEL_H = 16, LABEL_GAP = 3;
  const overlaysPlugin = {
    id: 'stabHistOverlays',
    // Grow the legend box so the first label row has its own band above the plot.
    beforeInit(chart) {
      if (!overlayDefs.length || !chart.legend) return;
      const fit = chart.legend.fit;
      chart.legend.fit = function () { fit.call(this); this.height += LABEL_H + LABEL_GAP * 2; };
    },
    afterDatasetsDraw(chart) {
      if (!overlayDefs.length) return;
      const { ctx, chartArea, scales: { x } } = chart;
      ctx.save();
      ctx.font = '600 10.5px system-ui, sans-serif';
      const items = overlayDefs.map(d => {
        const xp = x.getPixelForValue(valueToX(d.v));
        return { ...d, xp, w: ctx.measureText(d.label).width + 12 };
      }).filter(d => d.xp >= chartArea.left - 0.5 && d.xp <= chartArea.right + 0.5)
        .sort((a, b) => a.xp - b.xp);
      // Lines first: white halo, then the coloured stroke.
      items.forEach(d => {
        ctx.setLineDash([]); ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 4.5;
        ctx.beginPath(); ctx.moveTo(d.xp, chartArea.top); ctx.lineTo(d.xp, chartArea.bottom); ctx.stroke();
        ctx.setLineDash(d.dash); ctx.strokeStyle = d.color; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(d.xp, chartArea.top); ctx.lineTo(d.xp, chartArea.bottom); ctx.stroke();
      });
      // Labels: centred on their line, clamped inside the plot width, stacked
      // into rows so none overlap. Row 0 sits in the band above the plot.
      const rowsRight = [];
      items.forEach(d => {
        let left = Math.min(Math.max(d.xp - d.w / 2, chartArea.left), chartArea.right - d.w);
        let row = rowsRight.findIndex(r => left >= r + 4);
        if (row < 0) { row = rowsRight.length; rowsRight.push(-Infinity); }
        rowsRight[row] = left + d.w;
        const top = chartArea.top - LABEL_GAP - LABEL_H + row * (LABEL_H + LABEL_GAP);
        ctx.setLineDash([]);
        ctx.fillStyle = flInk('#fff'); ctx.strokeStyle = d.color; ctx.lineWidth = 1;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(left + 0.5, top + 0.5, d.w - 1, LABEL_H - 1, 8); else ctx.rect(left + 0.5, top + 0.5, d.w - 1, LABEL_H - 1);
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = d.color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(d.label, left + d.w / 2, top + LABEL_H / 2 + 0.5);
      });
      ctx.restore();
    },
  };
  // Values: each bin's count (the stack's total) above the bar.
  const countsPlugin = !prefs.showValues ? null : {
    id: 'stabHistCounts',
    afterDatasetsDraw(chart) {
      const { ctx, scales: { x, y } } = chart;
      ctx.save();
      ctx.font = '600 10px system-ui, sans-serif'; ctx.fillStyle = c.text;
      ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      labels.forEach((_, i) => {
        const tot = datasets.reduce((a, ds) => a + ((ds.data[i] && ds.data[i].y) || 0), 0);
        if (tot > 0) ctx.fillText(String(tot), x.getPixelForValue(labels[i]), y.getPixelForValue(tot) - 3);
      });
      ctx.restore();
    },
  };
  // Softer bars while an overlay is on, so the lines stay the focus.
  if (overlayDefs.length) datasets.forEach(ds => {
    if (typeof ds.backgroundColor === 'string' && /rgba/.test(ds.backgroundColor)) ds.backgroundColor = ds.backgroundColor.replace(/[\d.]+\)$/, '0.45)');
  });
  _stabChart = new Chart(ctx, {
    type: 'bar',
    data: { labels, datasets },
    options: {
      responsive: true, maintainAspectRatio: false,
      scales: {
        x: { type: 'linear', min: B.lo, max: B.hi, offset: false,
             title: { display: true, text: `${_stabState.parameter}${histUnit ? ` (${histUnit})` : ''}`, color: c.text },
             ticks: { color: c.tick, callback: v => _stabFmt(v), maxRotation: 0 },
             afterBuildTicks: (sc) => { sc.ticks = _vizHistLabelEdges(B, 10).map(i => ({ value: B.edge(i) })); },
             grid: { color: c.grid, display: _stabGridOn('histogram') }, stacked: !!(prefs.byForm && valuesByForm.length > 1) },
        y: { title: { display: true, text: 'Count', color: c.text }, ticks: { color: c.tick, stepSize: 1 }, grid: { color: c.grid, display: _stabGridOn('histogram') }, beginAtZero: true, stacked: !!(prefs.byForm && valuesByForm.length > 1),
             grace: '8%' },   // count-label room, kept with Values off so toggling moves no bar
      },
      datasets: { bar: { barPercentage: 1, categoryPercentage: 1, grouped: false, maxBarThickness: Infinity } },   // bins touch: no 48 px cap (charts.js)
      plugins: { legend: { labels: { color: c.text } },
        tooltip: { callbacks: { title: (tis) => { const i = tis[0].dataIndex; return `${_stabFmt(B.edge(i))} – ${_stabFmt(B.edge(i + 1))}`; } } } },
    },
    plugins: [overlaysPlugin].concat(countsPlugin ? [countsPlugin] : []),
  });
  // A bar opens the readings binned in it (Jun, 18 Nov); Back from a report blinks the bar.
  const stacked = datasets.length > 1;
  _stabChart.options.onHover = (evt, els) => { if (evt.native && evt.native.target) evt.native.target.style.cursor = els.length ? 'pointer' : ''; };
  _stabChart.options.onClick = (evt, els) => {
    if (!els.length) return;
    const dsi = els[0].datasetIndex, i = els[0].index;
    const src = stacked ? [valuesByForm[dsi]] : valuesByForm;
    const rs = src.flatMap(v => v.pts.filter(p => binFor(p.value) === i).flatMap(p => (p.readings && p.readings.length ? p.readings : [p])));
    if (!rs.length) return;
    try { _pendingReturnHint = { stab: { hist: { di: dsi, i } } }; } catch (_) {}
    _stabPointChooser(evt, rs, `${stacked ? valuesByForm[dsi].fname + ' · ' : ''}${_stabFmt(B.edge(i))} – ${_stabFmt(B.edge(i + 1))}`, histUnit);
  };
  _stabTrackChart();
}

// ---- PLOT 4: Drift table -------------------------------------------

const _stabDriftReg = [];
function _stabDriftGo(i, to, anchor) {
  const r = _stabDriftReg[i];
  if (!r) return;
  const key = 'drift:' + r.key;
  if (to !== 'readings') { _stabGoFrom('drift', flMsg('ui.stab.plot_drift', null, "Drift table"), key, to, to === 'control' ? r.key : null); return; }
  try { _pendingReturnHint = { stab: { ret: key } }; } catch (_) {}
  _stabPointChooser(anchor, r.pts.flatMap(p => (p.readings && p.readings.length ? p.readings : [p])), r.fname, r.unit || '');
}
function _stabRenderDriftTable(mount) {
  { const _gk = _stabGradedKind(); if (_gk) { mount.innerHTML = _stabGradedNoNumbersHtml(_gk, flMsg('ui.stab.plot_drift', null, "Drift table")); return; } }
  const prefs = _stabState.plotPrefs.drift;
  const predictDays = parseInt(prefs.predictDays, 10) || 0;
  // One row per item × run condition (the control chart's series), never a
  // drift fitted across an ambient arm and a 40 °C arm interleaved by date.
  const _series = _stabControlSeries();
  let rows = _series.map(sr => {
    const data = sr.data;
    const pts = sr.points;
    const fname = sr.label;
    if (pts.length < 2) {
      return { fname, key: sr.key, pts, n: pts.length, slopeMo: null, r2: null, span: '—', oocs: 0, specStatus: '—', unit: data.unit, projection: null };
    }
    // Fitted on real elapsed days (not point order), same as the Insights
    // drift and the shelf-life projection, so uneven schedules read true.
    const _t0 = pts[0].date.getTime();
    const xs = pts.map(p => (p.date.getTime() - _t0) / 86400000);
    const ys = pts.map(p => p.value);
    const days = xs[xs.length - 1];
    const nDays = new Set(pts.map(p => p.date.toISOString().slice(0, 10))).size;
    const fit = (days > 0 && nDays >= 3) ? _stabOLS(xs, ys) : null;   // 3+ test dates, like shelf life
    const perDay   = fit ? fit.slope : null;
    const perMonth = fit ? fit.slope * 30.4375 : null;
    const cc = _stabIChart(ys);
    const oocs = cc ? cc.flags.filter(Boolean).length : 0;
    // Plain text (it is escaped on render); the arrow icon is swapped in there.
    const span = `${pts[0].date.toISOString().slice(0,10)} → ${pts[pts.length-1].date.toISOString().slice(0,10)}`;
    const last = ys[ys.length - 1];
    const _es = data.specVaries ? (data.latestSpec || { min: null, max: null }) : data.spec;   // latest reading's own spec when they vary
    let specStatus = flMsg('ui.viz.no_spec', null, "no spec");
    if (_es.min != null && last < _es.min) specStatus = flMsg('ui.stab.below_min', null, '✕ below min');
    else if (_es.max != null && last > _es.max) specStatus = flMsg('ui.stab.above_max', null, '✕ above max');
    else if (_es.min != null || _es.max != null) specStatus = data.specVaries ? flMsg('ui.stab.in_spec_panel', null, '✓ in spec (its panel)') : flMsg('ui.stab.in_spec_check', null, '✓ in spec');
    // Projection at +N days using OLS extrapolation
    let projection = null, projStatus = '';
    if (predictDays > 0 && perDay != null) {
      projection = last + perDay * predictDays;
      if (data.spec.min != null && projection < data.spec.min) projStatus = flMsg('ui.stab.below_min', null, '✕ below min');
      else if (data.spec.max != null && projection > data.spec.max) projStatus = flMsg('ui.stab.above_max', null, '✕ above max');
      else if (data.spec.min != null || data.spec.max != null) projStatus = flMsg('ui.stab.in_spec_check', null, '✓ in spec');
    }
    return { fname, key: sr.key, pts, n: pts.length, slopeMo: perMonth, r2: fit?.r2, span, oocs, specStatus, unit: data.unit, projection, projStatus, last };
  });
  // Items with no dated readings at all still get their row.
  const _covered = new Set(_series.map(sr => sr.fid));
  _stabState.formulationIds.filter(fid => !_covered.has(fid)).forEach(fid => {
    rows.push({ fname: _stabItemName(fid), n: 0, slopeMo: null, r2: null, span: '—', oocs: 0, specStatus: '—', unit: '', projection: null });
  });
  // Sort
  rows = rows.slice().sort((a, b) => {
    const sortBy = prefs.sortBy;
    if (sortBy === 'name')  return a.fname.localeCompare(b.fname);
    if (sortBy === 'slope') return Math.abs(b.slopeMo || 0) - Math.abs(a.slopeMo || 0);
    if (sortBy === 'r2')    return (b.r2 || -1) - (a.r2 || -1);
    if (sortBy === 'ooc')   return (b.oocs || 0) - (a.oocs || 0);
    return 0;
  });
  const projColHeader = predictDays > 0
    ? `<th style="padding:7px 10px;text-align:right;font-size:10.5px;color:var(--dk-muted, #64748b);font-weight:600;text-transform:uppercase;letter-spacing:0.05em;border-bottom:2px solid var(--border)">+${predictDays}d projection</th>`
    : '';
  // Each number leads to where it comes from (Jun, 18 Nov): N to its readings, the drift and R² to the Trend, OOC to
  // the Control chart on that series. Back flashes the row.
  _stabDriftReg.length = 0;
  const LK = 'color:inherit;cursor:pointer';   // no underline (Jun, 18 Nov); it shows on hover (.stab-lk)
  const tr = rows.map(r => {
    const di = r.key ? _stabDriftReg.push({ key: r.key, pts: r.pts || [], fname: r.fname, unit: r.unit }) - 1 : -1;
    const lk = (inner, to, tip) => di < 0 || inner === '—' ? inner : `<a role="button" tabindex="0" onclick="_stabDriftGo(${di},'${to}',this)" onkeydown="if(event.key==='Enter')_stabDriftGo(${di},'${to}',this)" data-tip="${tip}" class="stab-lk" style="${LK}">${inner}</a>`;
    const arrow = r.slopeMo == null ? '—' : Math.abs(r.slopeMo) < 1e-9 ? '<span class="fl-ar fl-ar-e"></span>' : r.slopeMo > 0 ? '<span class="fl-ar fl-ar-ne"></span>' : '<span class="fl-ar fl-ar-se"></span>';
    const arrowCol = r.slopeMo == null ? '#94a3b8' : Math.abs(r.slopeMo) < 1e-9 ? '#94a3b8' : r.slopeMo > 0 ? '#16a34a' : '#dc2626';
    const specCol = r.specStatus.startsWith('✕') ? 'var(--dk-red-fg, #dc2626)' : r.specStatus.startsWith('✓') ? 'var(--dk-green-fg, #16a34a)' : 'var(--dk-faint, #94a3b8)';
    const projCol = r.projStatus?.startsWith('✕') ? 'var(--dk-red-fg, #dc2626)' : r.projStatus?.startsWith('✓') ? 'var(--dk-green-fg, #16a34a)' : 'var(--dk-faint, #94a3b8)';
    const projCell = predictDays > 0
      ? `<td style="padding:6px 10px;text-align:right;font-variant-numeric:tabular-nums;border-bottom:1px solid var(--dk-line-soft, #f1f5f9);color:${projCol};font-weight:500" title="${esc(r.projStatus || '—')}">${r.projection == null ? '—' : _stabFmt(r.projection) + (r.unit ? ' ' + esc(r.unit) : '')}</td>`
      : '';
    return `<tr${di < 0 ? '' : ` data-ret-key="${esc('drift:' + r.key)}"`}>
      <td style="padding:6px 10px;font-weight:600;border-bottom:1px solid var(--dk-line-soft, #f1f5f9)">${esc(r.fname)}</td>
      <td style="padding:6px 10px;text-align:right;font-variant-numeric:tabular-nums;border-bottom:1px solid var(--dk-line-soft, #f1f5f9)">${r.n ? lk(String(r.n), 'readings', flMsg('ui.stab.its_readings', null, 'Its readings')) : r.n}</td>
      <td style="padding:6px 10px;text-align:right;font-variant-numeric:tabular-nums;border-bottom:1px solid var(--dk-line-soft, #f1f5f9)">
        <span style="color:${arrowCol};font-weight:700">${arrow}</span> ${lk(r.slopeMo == null ? '—' : (r.slopeMo > 0 ? '+' : '') + _stabFmt(r.slopeMo) + (r.unit ? ' ' + esc(r.unit) : '') + '/mo', 'trend', flMsg('ui.stab.open_trend', null, 'Open the trend'))}
      </td>
      <td style="padding:6px 10px;text-align:right;font-variant-numeric:tabular-nums;border-bottom:1px solid var(--dk-line-soft, #f1f5f9)">${lk(!Number.isFinite(r.r2) ? '—' : r.r2.toFixed(2), 'trend', flMsg('ui.stab.open_trend', null, 'Open the trend'))}</td>
      <td style="padding:6px 10px;font-size:11px;color:var(--dk-muted, #64748b);border-bottom:1px solid var(--dk-line-soft, #f1f5f9);white-space:nowrap">${esc(r.span).replace(' → ', ' <span class="fl-ar fl-ar-e"></span> ')}</td>
      <td style="padding:6px 10px;text-align:right;font-variant-numeric:tabular-nums;border-bottom:1px solid var(--dk-line-soft, #f1f5f9);${r.oocs > 0 ? 'color:var(--dk-red-fg, #dc2626);font-weight:700' : ''}">${r.n >= 2 ? lk(String(r.oocs), 'control', flMsg('ui.stab.open_control', null, 'Open its control chart')) : r.oocs}</td>
      <td style="padding:6px 10px;border-bottom:1px solid var(--dk-line-soft, #f1f5f9);color:${specCol};font-weight:500">${esc(r.specStatus)}</td>
      ${projCell}
    </tr>`;
  }).join('');
  mount.innerHTML = `
    <div class="fl-freeze fl-freeze-col" style="width:100%">
      <table class="fl-band" style="width:100%;border-collapse:collapse;font-size:12.5px">
        <thead><tr style="background:var(--dk-subtle, #f8fafc)">
          <th style="padding:7px 10px;text-align:left;font-size:10.5px;color:var(--dk-muted, #64748b);font-weight:600;text-transform:uppercase;letter-spacing:0.05em;border-bottom:2px solid var(--border)">Formula</th>
          <th style="padding:7px 10px;text-align:right;font-size:10.5px;color:var(--dk-muted, #64748b);font-weight:600;text-transform:uppercase;letter-spacing:0.05em;border-bottom:2px solid var(--border)">N</th>
          <th style="padding:7px 10px;text-align:right;font-size:10.5px;color:var(--dk-muted, #64748b);font-weight:600;text-transform:uppercase;letter-spacing:0.05em;border-bottom:2px solid var(--border)">Drift / month</th>
          <th style="padding:7px 10px;text-align:right;font-size:10.5px;color:var(--dk-muted, #64748b);font-weight:600;text-transform:uppercase;letter-spacing:0.05em;border-bottom:2px solid var(--border)">R²</th>
          <th style="padding:7px 10px;text-align:left;font-size:10.5px;color:var(--dk-muted, #64748b);font-weight:600;text-transform:uppercase;letter-spacing:0.05em;border-bottom:2px solid var(--border)">Date span</th>
          <th style="padding:7px 10px;text-align:right;font-size:10.5px;color:var(--dk-muted, #64748b);font-weight:600;text-transform:uppercase;letter-spacing:0.05em;border-bottom:2px solid var(--border)">OOC</th>
          <th style="padding:7px 10px;text-align:left;font-size:10.5px;color:var(--dk-muted, #64748b);font-weight:600;text-transform:uppercase;letter-spacing:0.05em;border-bottom:2px solid var(--border)">Latest vs spec</th>
          ${projColHeader}
        </tr></thead>
        <tbody>${tr}</tbody>
      </table>
    </div>`;
}

// ---- PLOT 5: Shelf life side by side (Pro, Jun 31 Oct) ----------------
// One bar per series (item, or item × storage condition when split), with the same projection and verdict as the
// shelf-life insight (_stabShelfLife + stabShelfLifeAssess): the series the Insights panel reports are the bars here.
function _stabShelfAny() {
  try { return !_stabGradedKind() && _stabShelfRows().some(r => r.a); } catch (_) { return true; }
}
function _stabShelfRows() {
  const rows = [];
  const splitCond = _stabByConditionEff();
  _stabState.formulationIds.forEach(fid => {
    const data = _stabFilteredDataFor(fid);
    const itemName = _stabItemName(fid);
    if (!data.points.length) { rows.push({ name: itemName, fid, a: null, why: flMsg('ui.stab.no_readings', null, 'no readings') }); return; }
    const useSplit = splitCond && data.points.some(p => p.cond && p.cond.trim());
    const groups = [];
    if (!useSplit) groups.push({ name: itemName, points: data.points });
    else {
      const byC = new Map();
      data.points.forEach(p => { const k = (p.cond && p.cond.trim()) ? p.cond.trim() : flMsg('ui.find.cond_none', null, "(no condition)"); if (!byC.has(k)) byC.set(k, []); byC.get(k).push(p); });
      [...byC.keys()].sort().forEach(k => groups.push({ name: _stabArmName(itemName, k, byC.size), points: byC.get(k) }));
    }
    const target = stabTargetShelfLife(_stabItemFormulaId(fid));
    const hasSpec = !!(data.spec && (data.spec.min != null || data.spec.max != null));
    const eff = data.specVaries ? (data.latestSpec || { min: null, max: null }) : data.spec;
    const specConflict = eff.min != null && eff.max != null && eff.min > eff.max;
    groups.forEach(g => {
      const sl = (g.points.length >= 3 && !specConflict) ? _stabShelfLife(g.points, data.spec, data.unit) : null;
      const a = stabShelfLifeAssess(sl, target);
      const why = a ? null : specConflict ? flMsg('ui.stab.conflicting_spec', null, 'conflicting spec')
        : (!hasSpec && data.specVaries) ? flMsg('ui.stab.specs_differ_panel', null, "specs differ by panel")
        : (stabShelfLifeWhyNot(g.points, data.spec, target) || flMsg('ui.stab.no_projection', null, 'no projection'));
      rows.push({ name: g.name, fid, a, sl, why });
    });
  });
  return rows;
}
// Axis step in months: the first that keeps the axis to 8 ticks or fewer.
function _stabShelfStep(max) {
  return [1, 2, 3, 6, 12, 24, 36, 60].find(st => max / st <= 8) || 120;
}
function _stabRenderShelf(mount) {
  { const _gk = _stabGradedKind(); if (_gk) { mount.innerHTML = _stabGradedNoNumbersHtml(_gk, flMsg('ui.dash.panel.stab_shelf_life', null, "Shelf life")); return; } }
  const rows = _stabShelfRows();
  const shown = rows.filter(r => r.a), none = rows.filter(r => !r.a);
  if (_stabPref('shelf', 'sortBy') === 'name') shown.sort((x, y) => x.name.localeCompare(y.name));
  else shown.sort((x, y) => x.a.pointTotal - y.a.pointTotal);
  const isStable = r => /^stable:/.test(r.why || '');
  const stable = none.filter(isStable), other = none.filter(r => !isStable(r));
  const stableHtml = stable.length
    ? `<div style="font-size:12px;color:var(--dk-green-fg, #166534);line-height:1.5;padding:8px 2px 0">${stable.map(r => `<strong>${esc(r.name)}</strong>: ${esc(r.why.replace(/^stable:\s*/, 'stable, '))}.`).join('<br>')}</div>`
    : '';
  const noneHtml = (other.length
    ? `<div style="font-size:11.5px;color:var(--dk-muted, #64748b);line-height:1.5;padding:8px 2px 0">No projection for ${other.map(r => `${esc(r.name)} <span style="color:var(--dk-faint, #94a3b8)">(${esc(r.why)})</span>`).join(' · ')}.</div>`
    : '') + stableHtml;
  if (!shown.length) {
    mount.innerHTML = `<div style="margin:auto;max-width:520px;text-align:center">
        ${other.length ? `<div style="color:var(--dk-faint, #94a3b8);font-size:12px">${flMsg('ui.stab.no_shelf_proj', { param: esc(_stabState.parameter || flMsg('ui.pt.this_parameter', null, 'this parameter')), items: esc(_stabItemNoun(true)) }, 'No shelf-life projection for {{param}} on the selected {{items}}.')}</div>` : ''}
        ${noneHtml}</div>`;
    return;
  }
  const yr = _stabPref('shelf', 'xUnit') === 'yr';
  const fmtT = (m) => yr ? `${(m / 12).toFixed(1)} yr` : `${m.toFixed(1)} mo`;
  const max = Math.max(...shown.flatMap(r => [r.a.pointTotal, r.a.ciTotal || 0, r.a.target || 0]));
  const step = yr ? ([6, 12, 24, 36, 60].find(st => max * 1.05 / st <= 8) || 120) : _stabShelfStep(max * 1.05);
  const top = Math.max(step, Math.ceil(max * 1.05 / step) * step);
  const pct = (m) => `${Math.max(0, Math.min(100, m / top * 100)).toFixed(2)}%`;
  const VERDICT = {
    short:    { color: '#dc2626', word: flMsg('ui.stab.short_of_target', null, 'short of target') },
    marginal: { color: '#d97706', word: flMsg('ui.stab.marginal_word', null, 'marginal') },
    meets:    { color: '#16a34a', word: flMsg('ui.stab.meets_target', null, 'meets target') },
  };
  const COLS = 'grid-template-columns:minmax(110px, 240px) minmax(160px, 1fr) auto';
  const rowHtml = (r) => {
    const a = r.a, v = VERDICT[a.verdict] || { color: '#2563eb', word: flMsg('ui.stab.no_target_set', null, 'no target set') };
    const ci = a.ciTotal != null ? Math.min(a.ciTotal, a.pointTotal) : a.pointTotal;
    const tip = `${r.name}: ~${fmtT(a.pointTotal)} from T₀ (trend)${a.ciTotal != null ? `, ~${fmtT(a.ciTotal)} (95% bound)` : ''}${a.target ? `; target ${fmtT(a.target)}` : ''}. Click to see it on the trend.`;
    return `<div class="stab-shelf-row" data-ret-key="${esc('shelf:' + r.name)}" onclick="_stabGoFrom('shelf','Shelf life',this.getAttribute('data-ret-key'),'projection')" data-tip="${esc(tip)}" style="display:grid;${COLS};gap:6px 12px;align-items:center;padding:5px 0;cursor:pointer">
        <div style="font-size:12.5px;font-weight:600;color:var(--dk-text, #0f172a);overflow-wrap:anywhere;line-height:1.3">${esc(r.name)}</div>
        <div style="position:relative;height:20px;background:var(--dk-subtle, #f8fafc);border-radius:4px">
          ${gridHtml}
          <div style="position:absolute;left:0;top:0;bottom:0;width:${pct(ci)};background:${v.color};border-radius:4px 0 0 4px"></div>
          <div style="position:absolute;left:${pct(ci)};top:0;bottom:0;width:calc(${pct(a.pointTotal)} - ${pct(ci)});background:${_stabAlpha(v.color, 0.3)};border-radius:0 4px 4px 0"></div>
          ${a.target ? `<div style="position:absolute;left:${pct(a.target)};top:-4px;bottom:-4px;border-left:2px dashed var(--dk-text-3, #475569)"></div>` : ''}
        </div>
        <div style="font-size:12px;white-space:nowrap;font-variant-numeric:tabular-nums">
          <strong>~${fmtT(a.pointTotal)}</strong>${a.ciTotal != null ? ` <span style="color:var(--dk-muted, #64748b)">· 95% ~${fmtT(a.ciTotal)}</span>` : ''}${a.target ? `<span data-rpt-only style="display:none;color:var(--dk-muted, #64748b)"> · target ${fmtT(a.target)}</span>` : ''}
          <span style="color:${v.color};font-weight:600;margin-left:4px">${esc(v.word)}</span>${a.overdue ? ' <span style="color:var(--dk-amber-fg, #b45309);font-weight:600" data-tip="The projected crossing date is already past: re-test">· overdue</span>' : ''}
        </div>
      </div>`;
  };
  const ticks = [];
  for (let m = 0; m <= top + 1e-9; m += step) ticks.push(m);
  // Grid lines at the ticks, under the bars and running through the gaps between rows.
  const gridHtml = _stabGridOn('shelf') ? ticks.slice(1).map(m => `<div style="position:absolute;left:${pct(m)};top:-5px;bottom:-5px;border-left:1px solid var(--dk-line-soft, #e2e8f0)"></div>`).join('') : '';
  const axis = `<div style="display:grid;${COLS};gap:6px 12px;padding-top:2px">
      <div></div>
      <div style="position:relative;height:16px;border-top:1px solid var(--border)">
        ${ticks.map(m => `<span style="position:absolute;left:${pct(m)};top:2px;transform:translateX(${m === 0 ? '0' : m >= top - 1e-9 ? '-100%' : '-50%'});font-size:10.5px;color:var(--dk-faint, #94a3b8)">${yr ? Number((m / 12).toFixed(1)) : m}</span>`).join('')}
      </div>
      <div style="font-size:10.5px;color:var(--dk-faint, #94a3b8)">${yr ? 'years' : 'months'} from T₀</div>
    </div>`;
  mount.innerHTML = `<div class="stab-shelf" style="width:100%;overflow:auto;padding:4px 2px">
      ${shown.map(rowHtml).join('')}
      ${axis}
      <div class="stab-ctl-axes" data-no-report data-viz-bar style="${_STAB_AXES_ROW}">${_stabShelfAxesCtlHtml()}</div>
      ${noneHtml}
    </div>`;
}

// ---- PLOT 8: All parameters (Jun, 1 Nov: "an all parameter plot in Stability") ----------------------------------
// A study is judged on every parameter at once, and its shelf life is set by whichever crosses spec first. One small
// trend per parameter (inline SVG: it prints and goes into the branded report as drawn), split by storage condition,
// one shared date axis so tiles line up; above them the parameter that limits shelf life (Pro, as the Shelf life plot).
function _stabWithParam(name, fn) {
  const was = _stabState.parameter;
  _stabState.parameter = name;
  try { return fn(); } finally { _stabState.parameter = was; }
}
// Control limits on the tiles (Jun, 18 Nov): Pro, as the Trend's Control limits overlay; the saved box stays as it is
// on Free.
function _stabApCtlOn() { return !_stabSpcLocked() && !!_stabPref('allparams', 'controlLimits'); }
// One series' I-chart with the Control chart's own center and rules, so a tile's rings match that chart's dots.
function _stabApControl(points) {
  const pts = points.filter(pt => Number.isFinite(pt.value));
  const cc = pts.length >= 2 ? _stabIChart(pts.map(pt => pt.value)) : null;
  // An absurd reading (1e308) gives limits no tile can place: no limits, no rings (QA 18 Nov).
  if (!cc || ![cc.mean, cc.ucl, cc.lcl].every(Number.isFinite)) return null;
  const on = new Set(_stabPref('control', 'rules') || []);
  const ooc = new Set();
  (cc.rules || []).forEach((list, i) => { if ((list || []).some(h => on.has(String(h.r)))) ooc.add(pts[i]); });
  return { mean: cc.mean, ucl: cc.ucl, lcl: cc.lcl, ooc };
}
function _stabAllParamsData() {
  const locked = _stabSpcLocked();
  const ctl = _stabApCtlOn();
  const keys = [];   // item × condition, one color each across every tile
  const keyOf = (fid, cond) => { const k = fid + '\u0000' + cond; if (!keys.includes(k)) keys.push(k); return keys.indexOf(k); };
  const tiles = _stabAvailableParameters().map(p => _stabWithParam(p.name, () => {
    const graded = p.kind === 'ordinal' || p.kind === 'categorical';
    let unit = '', spec = null;
    const series = [];
    _stabState.formulationIds.forEach(fid => {
      const d = graded ? _stabGradedForItem(fid) : _stabFilteredDataFor(fid);
      if (!graded) { unit = unit || d.unit || ''; if (!spec && d.spec && (d.spec.min != null || d.spec.max != null) && !d.specVaries) spec = d.spec; }
      const byC = new Map();
      // A test with an unreadable date has no place on the shared axis: it stopped every tile from drawing.
      (d.points || []).filter(pt => pt.date instanceof Date && isFinite(pt.date)).forEach(pt => { const c = (pt.cond || '').trim(); if (!byC.has(c)) byC.set(c, []); byC.get(c).push(pt); });
      byC.forEach((pts, cond) => series.push({ fid, cond, color: keyOf(fid, cond), points: pts.slice().sort((a, b) => a.date - b.date) }));
    });
    // Out of spec now: the latest test of any series failed.
    const failing = series.filter(se => { const last = se.points[se.points.length - 1]; return last && last.pf === 'fail'; });
    const fails = series.reduce((sum, se) => sum + se.points.filter(pt => pt.pf === 'fail').length, 0);
    const shelf = (graded || locked) ? [] : _stabShelfRows().filter(r => r.a).sort((a, b) => a.a.pointTotal - b.a.pointTotal);
    if (ctl && !graded) series.forEach(se => { se.cc = _stabApControl(se.points); });
    const ooc = series.reduce((sum, se) => sum + (se.cc ? se.cc.ooc.size : 0), 0);
    return { name: p.name, kind: p.kind, graded, unit, spec, series, failing, fails, ooc, shelf, first: shelf[0] || null };
  })).filter(t => t.series.some(se => se.points.length));
  // Control limits never reorder the tiles: ticking the box moved them under the pointer (Jun, 18 Nov).
  tiles.sort((a, b) => (b.failing.length > 0) - (a.failing.length > 0)
    || (a.first ? a.first.a.pointTotal : Infinity) - (b.first ? b.first.a.pointTotal : Infinity));
  return { tiles, keys, locked, ctl };
}
// One pick: its name is on the picker already, so a series is named by its storage condition alone.
function _stabApSeriesName(name) {
  const own = _stabState.formulationIds.length === 1 ? _stabItemName(_stabState.formulationIds[0]) + ' · ' : '';
  return own && name.startsWith(own) && name.length > own.length ? name.slice(own.length).replace(/^Storage\s+/i, '') : name;
}
// The parameter that limits shelf life, and the next ones (Pro); a teaser on Free.
function _stabAllParamsLimitHtml(d) {
  if (d.locked) return `<span style="color:var(--dk-muted, #64748b)">Which parameter limits shelf life?</span> <a onclick="proUpsell('stability.spcPlots',{copy:'stability.shelfLife'})" style="color:var(--dk-blue-fg, #2563eb);cursor:pointer;text-decoration:underline">See it</a> <span class="fl-pro" aria-hidden="true"></span>`;
  const ranked = d.tiles.filter(t => t.first).sort((a, b) => a.first.a.pointTotal - b.first.a.pointTotal);
  const out = d.tiles.filter(t => t.failing.length);
  const parts = [];
  if (out.length) parts.push(`<strong style="color:var(--dk-red-fg, #dc2626)">Out of spec now: ${out.map(t => esc(t.name)).join(', ')}</strong>`);
  if (ranked.length) {
    const r = ranked[0], a = r.first.a;
    const vs = a.verdict === 'short' ? ` · <strong style="color:var(--dk-amber-fg, #b45309)">short of ${_stabFmtMonths(a.target)}</strong>`
      : a.verdict === 'marginal' ? ` · <span style="color:var(--dk-amber-fg, #b45309)">marginal vs ${_stabFmtMonths(a.target)}</span>`
      : a.verdict === 'meets' ? ` · <span style="color:var(--dk-green-fg, #15803d)">meets ${_stabFmtMonths(a.target)}</span>` : '';
    const sname = _stabApSeriesName(r.first.name);
    parts.push(`Limits shelf life: <strong>${esc(r.name)}</strong> <span style="color:var(--dk-muted, #64748b)">(${esc(sname)})</span> ~${_stabFmtMonths(a.pointTotal)}${a.ciTotal != null ? ` <span style="color:var(--dk-muted, #64748b)">(95% ~${_stabFmtMonths(a.ciTotal)})</span>` : ''}${vs}`);
    if (ranked.length > 1) parts.push(`<span style="color:var(--dk-muted, #64748b)">then ${ranked.slice(1, 3).map(t => `${esc(t.name)} ~${_stabFmtMonths(t.first.a.pointTotal)}`).join(', ')}</span>`);
  } else if (!out.length) parts.push('<span style="color:var(--dk-muted, #64748b)">No parameter is projected to cross its spec within 5 years.</span>');
  return parts.join(' · ');
}
// One tile's trend: values against the shared dates, the spec band shaded, failing readings red; a ranked or text
// parameter as a pass / fail strip, a row per series.
function _stabAllParamsSvg(t, x0, x1, colorOf) {
  const W = 240, H = 64, P = 3;
  const X = ms => P + (x1 > x0 ? (ms - x0) / (x1 - x0) : 0.5) * (W - 2 * P);
  if (t.graded) {
    const rowH = Math.max(6, Math.min(12, (H - 2 * P) / Math.max(1, t.series.length)));
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(t.name)}: pass or fail by test date" style="display:block">${t.series.map((se, i) => se.points.map(pt =>
      `<rect x="${(X(pt.date.getTime()) - 2.5).toFixed(1)}" y="${(P + i * (rowH + 2)).toFixed(1)}" width="5" height="${rowH}" rx="1" fill="${pt.pf === 'fail' ? '#dc2626' : pt.pf === 'pass' ? '#16a34a' : '#94a3b8'}"><title>${esc(String(pt.label != null ? pt.label : ''))} · ${esc(pt.date.toISOString().slice(0, 10))}</title></rect>`).join('')).join('')}</svg>`;
  }
  const vals = t.series.flatMap(se => se.points.map(pt => pt.value)).filter(Number.isFinite);
  const lims = t.spec ? [t.spec.min, t.spec.max].filter(v => v != null && Number.isFinite(v)) : [];
  // Limits belong to one process: a tile with one series draws them, a tile with several only rings its points.
  const one = t.series.filter(se => se.points.length).length === 1 ? t.series.find(se => se.cc) : null;
  if (one) lims.push(one.cc.ucl, one.cc.lcl);
  let lo = Math.min(...vals, ...lims), hi = Math.max(...vals, ...lims);
  if (!(hi > lo)) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
  const Y = v => P + (1 - (v - lo) / (hi - lo)) * (H - 2 * P);
  const band = t.spec ? (() => {
    const top = t.spec.max != null ? Y(t.spec.max) : P, bot = t.spec.min != null ? Y(t.spec.min) : H - P;
    return `<rect x="${P}" y="${Math.max(P, top).toFixed(1)}" width="${W - 2 * P}" height="${Math.max(0, Math.min(H - P, bot) - Math.max(P, top)).toFixed(1)}" fill="var(--dk-green-bg, #f0fdf4)"/>`;
  })() : '';
  const lines = t.series.map(se => {
    const c = colorOf(se.color);
    const pts = se.points.filter(pt => Number.isFinite(pt.value));
    const path = pts.map((pt, i) => `${i ? 'L' : 'M'}${X(pt.date.getTime()).toFixed(1)},${Y(pt.value).toFixed(1)}`).join('');
    const isOoc = pt => !!(se.cc && se.cc.ooc.has(pt));
    const dots = pts.map(pt => `${isOoc(pt) ? `<circle class="stab-ap-ooc" cx="${X(pt.date.getTime()).toFixed(1)}" cy="${Y(pt.value).toFixed(1)}" r="4.4" fill="none" stroke="#d97706" stroke-width="1.3"/>` : ''}<circle cx="${X(pt.date.getTime()).toFixed(1)}" cy="${Y(pt.value).toFixed(1)}" r="${pt.pf === 'fail' ? 2.6 : 1.7}" fill="${pt.pf === 'fail' ? '#dc2626' : c}"><title>${esc(_stabFmt(pt.value))}${t.unit ? ' ' + esc(t.unit) : ''} · ${esc(pt.date.toISOString().slice(0, 10))}${pt.pf === 'fail' ? ' · fail' : ''}${isOoc(pt) ? flMsg('ui.stab.ooc_short', null, ' · out of control') : ''}</title></circle>`).join('');
    return `<path d="${path}" fill="none" stroke="${c}" stroke-width="1.4" stroke-linejoin="round"/>${dots}`;
  }).join('');
  const hl = (v, dash) => `<line x1="${P}" x2="${W - P}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="var(--dk-faint, #94a3b8)" stroke-width="0.8" stroke-dasharray="${dash}"/>`;
  const ctlLines = one ? `<g class="stab-ap-limits">${hl(one.cc.mean, '1 2')}${hl(one.cc.ucl, '4 3')}${hl(one.cc.lcl, '4 3')}</g>` : '';
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(t.name)} over time" style="display:block">${band}${ctlLines}${lines}</svg>`;
}
function _stabRenderAllParams(mount) {
  const d = _stabAllParamsData();
  if (!d.tiles.length) {
    mount.innerHTML = `<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px">No dated tests on the selected ${esc(_stabItemNoun(true))} in the date window.</div>`;
    return;
  }
  const all = d.tiles.flatMap(t => t.series.flatMap(se => se.points.map(pt => pt.date.getTime())));
  const x0 = Math.min(...all), x1 = Math.max(...all);
  const colorOf = i => _stabColor(i);
  const keyName = k => { const [fid, cond] = k.split('\u0000'); const many = _stabState.formulationIds.length > 1; return [many ? _stabItemName(fid) : '', cond.replace(/^Storage\s+/i, '') || flMsg('ui.find.cond_none', null, "(no condition)")].filter(Boolean).join(' · '); };
  // The key and the Control limits box share one row under the limiting line (Jun, 18 Nov: a row each looked busy).
  const ctlTip = flMsg('ui.stab.ap_ctl_tip', null, 'Center line and ±3σ per tile; rings mark out-of-control points');
  const ctlBox = `<span data-no-report style="font-size:11.5px">${d.locked ? _stabProCheckHtml(flMsg('ui.stab.control_limits', null, "Control limits"), ctlTip) : _stabCheck('allparams', 'controlLimits', flMsg('ui.stab.control_limits', null, "Control limits"), ctlTip)}</span>`;
  const legend = `<div class="stab-ap-key" style="display:flex;flex-wrap:wrap;align-items:center;gap:4px 14px;justify-content:center;font-size:11px;color:var(--dk-text-3, #475569);padding:0 2px 8px">${d.keys.length < 2 ? '' : d.keys.map((k, i) => `<span style="white-space:nowrap"><span style="display:inline-block;width:10px;height:2px;background:${colorOf(i)};vertical-align:middle;margin-right:4px"></span>${esc(keyName(k))}</span>`).join('')}${ctlBox}</div>`;
  const tile = t => {
    const last = t.failing.length ? '<span style="color:var(--dk-red-fg, #dc2626);font-weight:600">✗ out of spec</span>' : t.fails ? `<span style="color:var(--dk-green-fg, #15803d)">✓ in spec now</span> <span style="color:var(--dk-red-fg, #dc2626)">· ${t.fails} fail${t.fails === 1 ? '' : 's'}</span>` : (t.spec || t.graded) ? '<span style="color:var(--dk-green-fg, #15803d)">✓ in spec</span>' : '<span style="color:var(--dk-faint, #94a3b8)">no spec</span>';
    const foot = t.graded ? '' : d.locked ? '' : t.first
      ? `~${_stabFmtMonths(t.first.a.pointTotal)} to spec <span style="color:var(--dk-faint, #94a3b8)">(${esc(_stabApSeriesName(t.first.name))})</span>`
      : (t.spec ? '<span style="color:var(--dk-faint, #94a3b8)">no crossing projected</span>' : '');
    const oocTxt = t.ooc ? `<span style="color:var(--dk-amber-fg, #b45309)">${t.ooc} out of control</span>` : '';
    const footAll = [oocTxt, foot].filter(Boolean).join(' <span style="color:var(--dk-faint, #94a3b8)">·</span> ');
    // With Control limits on a numeric tile opens its Control chart, on the series with the most signals.
    const toCtl = d.ctl && !t.graded;
    const top = toCtl ? t.series.filter(se => se.cc).sort((a, b) => b.cc.ooc.size - a.cc.ooc.size || b.points.length - a.points.length)[0] : null;
    const open = `_stabOpenParam(${esc(JSON.stringify(t.name))}${toCtl ? `,'control',${esc(JSON.stringify(top ? top.fid + '\u241F' + top.cond : ''))}` : ''})`;
    return `<div class="stab-ap-tile" data-ap-name="${esc(t.name)}" data-ret-key="${esc('ap:' + t.name)}" role="button" tabindex="0" onclick="${open}" onkeydown="if(event.key==='Enter')${open}" data-tip="${toCtl ? flMsg('ui.stab.open_control', null, 'Open its control chart') : flMsg('ui.stab.open_trend', null, 'Open its trend')}" style="border:1px solid var(--border);border-radius:8px;padding:7px 9px 6px;cursor:pointer;background:var(--dk-surface, #fff)">
        <div style="display:flex;align-items:baseline;gap:6px;font-size:12px;margin-bottom:3px"><strong style="color:var(--dk-text, #0f172a);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t.name)}</strong>${t.unit ? `<span style="color:var(--dk-faint, #94a3b8);font-size:11px" translate="no">${esc(t.unit)}</span>` : ''}<span style="margin-left:auto;font-size:11px;white-space:nowrap">${last}</span></div>
        ${_stabAllParamsSvg(t, x0, x1, colorOf)}
        ${footAll ? `<div style="font-size:11px;color:var(--dk-text-3, #475569);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${footAll}</div>` : ''}
      </div>`;
  };
  const day = ms => new Date(ms).toISOString().slice(0, 10);
  mount.innerHTML = `<div class="stab-ap" style="width:100%;align-self:flex-start">
      <div style="font-size:12px;color:var(--dk-text-2, #334155);text-align:center;text-wrap:balance;padding:0 4px 6px;line-height:1.5">${_stabAllParamsLimitHtml(d)}</div>
      ${legend}
      <div style="display:grid;grid-template-columns:repeat(auto-fill, minmax(230px, 1fr));gap:10px">${d.tiles.map(tile).join('')}</div>
      <div style="font-size:11px;color:var(--dk-faint, #94a3b8);text-align:center;padding-top:6px">${d.tiles.length} parameter${d.tiles.length === 1 ? '' : 's'} · ${day(x0)} to ${day(x1)} on every tile · green = in spec · red = out of spec${d.ctl ? ' · ring = out of control' : ''}</div>
    </div>`;
}
// A tile opens its parameter on the Trend, the picks kept.
// A plot opened from another plot's tile, row or bar carries "← All parameters" / "← Drift table" / … while it shows
// that parameter (Jun, 18 Nov); back there the place it was opened from flashes. Not saved: a reload starts clean.
// { plot, label, key, param }; key matches the origin's data-ret-key.
let _stabFrom = null;
function _stabBackMount(wrap) {
  if (!wrap || !_stabFrom || _stabFrom.param !== _stabState.parameter) return;
  const host = wrap.firstElementChild || wrap;
  host.insertAdjacentHTML('afterbegin', `<div class="stab-ap-back" data-no-report style="align-self:flex-start;padding:0 4px 4px"><a role="button" tabindex="0" onclick="_stabBackFrom()" onkeydown="if(event.key==='Enter')_stabBackFrom()" style="color:var(--primary,#2563eb);cursor:pointer;font-size:12px;white-space:nowrap">← ${esc(_stabFrom.label)}</a></div>`);
}
// Flash whatever carries data-ret-key = key: a table row blinks cell by cell, anything else itself.
function _stabFlashRet(key) {
  let tries = 0;
  const attempt = () => {
    tries++;
    const t = [...document.querySelectorAll('[data-ret-key]')].find(el => el.getAttribute('data-ret-key') === key);
    if (!t) { if (tries < 30) setTimeout(attempt, 100); return; }
    if (t.scrollIntoView) t.scrollIntoView({ block: 'nearest' });
    const els = t.tagName === 'TR' ? [...t.children] : [t];
    els.forEach(el => { el.classList.remove('fl-blink'); void el.offsetWidth; el.classList.add('fl-blink'); });
    setTimeout(() => els.forEach(el => el.classList.remove('fl-blink')), 1800);
  };
  setTimeout(attempt, 120);
}
function _stabBackFrom() {
  const f = _stabFrom;
  _stabFrom = null;
  if (!f) return;
  if (typeof _vizSelectPlot === 'function') _vizSelectPlot(f.plot);
  _stabFlashRet(f.key);
}
// Leave a plot for the Trend or the Control chart of the same parameter, remembering where from.
function _stabGoFrom(plot, label, key, to, seriesKey) {
  _stabFrom = { plot, label, key, param: _stabState.parameter };
  if (seriesKey) { _stabState.controlSeries = seriesKey; _stabPersist(); }
  if (to === 'projection') { _stabShowProjection(); return; }
  if (typeof _vizSelectPlot === 'function') _vizSelectPlot(to || 'trend');
}
function _stabOpenParam(name, plot, seriesKey) {
  _stabFrom = { plot: 'allparams', label: flMsg('ui.stab.plot_allparams', null, "All parameters"), key: 'ap:' + name, param: name };
  if (seriesKey) _stabState.controlSeries = seriesKey;
  if (typeof _stabSetParam === 'function') _stabSetParam(name);
  if (typeof _vizSelectPlot === 'function') _vizSelectPlot(plot || 'trend');
}
// For Ask AI: the parameter that limits shelf life, and every parameter's standing (Pro, as the Shelf life plot).
function _stabAllParamsAiLines() {
  if (_stabSpcLocked()) return [];
  const d = _stabAllParamsData();
  if (!d.tiles.length) return [];
  const each = d.tiles.map(t => `${t.name}: ${t.failing.length ? flMsg('ui.stab.oos_now', null, 'OUT OF SPEC now') : t.fails ? flMsg('ui.stab.in_spec_earlier_fail', { n: t.fails }, 'in spec now, {{n}} earlier tests failed') : (t.spec || t.graded) ? flMsg('ui.stab.in_spec', null, 'in spec') : flMsg('ui.viz.no_spec', null, "no spec")}${t.ooc ? flMsg('ui.stab.ooc_points', { n: t.ooc }, ', {{n}} out-of-control points') : ''}${t.first ? flMsg('ui.stab.proj_cross_95', { months: _stabFmtMonths(t.first.a.pointTotal), ci: t.first.a.ciTotal != null ? flMsg('ui.stab.proj_ci95', { m: _stabFmtMonths(t.first.a.ciTotal) }, ' (95% ~{{m}})') : '', name: t.first.name }, ', projected to cross spec ~{{months}}{{ci}} ({{name}})') : ''}`);
  const lim = d.tiles.filter(t => t.first).sort((a, b) => a.first.a.pointTotal - b.first.a.pointTotal)[0];
  return [flMsg('ui.stab.ai_allparams_summary', { each: each.join('; '), tail: lim ? flMsg('ui.stab.limiting_param', { name: lim.name, cond: lim.first.name }, ' The limiting parameter is {{name}} ({{cond}}).') : '' }, 'Every parameter of the picked items (each judged on its own spec; shelf life is set by the first to cross): {{each}}.{{tail}}')];
}

// ---- PLOT 7: Time points, the study at a glance (Jun, 31 Oct) ---------------------------------------------------
// One row per item × storage condition, one column per time point from the item's T₀ (its first test under any
// condition, so a 40 °C arm's first pull lands at 1 mo, not at T₀): tested (pass / fail / no spec), skipped (a later
// time point was tested), and the next pull with its date. "Next" follows the formula's own pull months where it has
// them (Pull schedule, Jun 31 Oct), else a standard schedule (ICH-like) up to the target shelf life. Free: it is
// bookkeeping, not statistics.
const _STAB_PULLS_ACCEL = [1, 2, 3, 6];
const _STAB_PULLS_LONG = [1, 2, 3, 6, 9, 12, 18, 24, 36];
const _STAB_DAY = 86400000;
// A time point from days since T₀: T₀ (≤ 3 days), weeks under 3 weeks (or past the last week a schedule names), else
// whole months. key = days, for sorting.
function _stabTpBucket(days, weekDays = 21) {
  if (days <= 3) return { key: 0, label: 'T₀' };
  // A week key already made (20 days → 21, "3 wk") must label the same when bucketed again (skipped time points,
  // the column headers): it read "1 mo" beside the real 1 mo column, so the header said "1 mo" twice (12 Nov).
  if (days % 7 === 0 && days <= weekDays) return { key: days, label: `${days / 7} wk` };
  if (days < weekDays) { const w = Math.max(1, Math.round(days / 7)); return { key: w * 7, label: `${w} wk` }; }
  const m = Math.max(1, Math.round(days / 30.4375));
  return { key: Math.round(m * 30.4375), label: `${m} mo` };
}
// Pulls every week or two for up to six weeks (a soap's cure) read in weeks: day 28 is "4 wk" beside "3 wk", not "1 mo".
function _stabWeekly(days) {
  const d = [...new Set(days.map(Math.round))].filter(x => x > 3 && x <= 45).sort((a, b) => a - b);
  return d.length > 1 && d.every(x => Math.abs(x - 7 * Math.round(x / 7)) <= 1) && d.some((x, i) => i && x - d[i - 1] <= 15) ? 46 : 0;
}
// A pull on a schedule: a number of months, or "<n>w" for weeks (Jun, 1 Nov: short accelerated and freeze-thaw
// studies pull at 1, 2, 4 weeks).
function _stabPullWeeks(e) { const w = typeof e === 'string' && /^(\d*\.?\d+)w$/.exec(e); return w ? +w[1] : null; }
// Whole calendar days from today (the lab's local day) to a pull's due day. T₀ is a test day parsed as UTC midnight, so the
// due day is the UTC day of t0 + its days. A plain floor of the milliseconds read a pull due today as "overdue 1 d"
// by the afternoon (1-month pull from 3 Nov, dogfooding 3 Dec).
function _stabDaysUntil(due, now) {
  const n = new Date(now);
  const today = Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) / _STAB_DAY;
  return Math.floor(due / _STAB_DAY) - today;
}
function _stabPullDays(e) { const w = _stabPullWeeks(e); return w != null ? w * 7 : +e * 30.4375; }
// The day a pull falls due: whole months land on T₀'s day of the month (its last day when shorter), as a lab writes it,
// not 30.44 days each, which put 6 months after 20 Sep on 21 Mar (dogfood 20 Dec, round 13).
function _stabPullDue(t0, e) {
  const w = _stabPullWeeks(e), n = +e;
  if (w != null || !Number.isInteger(n)) return t0 + _stabPullDays(e) * _STAB_DAY;
  const d = new Date(t0), last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0)).getUTCDate();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, Math.min(d.getUTCDate(), last));
}
function _stabPullLabel(e) { const w = _stabPullWeeks(e); return w != null ? `${w} wk` : `${+e} mo`; }
// As typed back: "1 wk, 2 wk, 3, 6" (a bare number is months).
function _stabPullsText(list) { return (list || []).map(e => { const w = _stabPullWeeks(e); return w != null ? `${w} wk` : String(e); }).join(', '); }
// Valid pulls, one per day count, in time order.
function _stabPullsClean(a) {
  if (!Array.isArray(a)) return [];
  const seen = new Set();
  return a.map(e => _stabPullWeeks(e) != null ? e : Number(e)).filter(e => _stabPullDays(e) > 0)
    .sort((x, y) => _stabPullDays(x) - _stabPullDays(y)).filter(e => { const d = _stabPullDays(e); return !seen.has(d) && seen.add(d); });
}
// A formula's own pull schedule: stabilityPulls { long, accel } on the formula (accel = 35 °C and up); a list left
// out follows the standard schedule.
function _stabTpPlanOf(formulaId) {
  const f = formulaId ? (db.formulations || []).find(x => x.id === formulaId) : null;
  const p = f && f.stabilityPulls;
  return { long: p ? _stabPullsClean(p.long) : [], accel: p ? _stabPullsClean(p.accel) : [] };
}
function _stabTpOwnPulls(plan, tC) {
  const own = plan && plan[tC != null && tC >= 35 ? 'accel' : 'long'];
  return own && own.length ? own : null;
}
// "0, 3, 6, 12 mo" → [3, 6, 12] (T₀ is always there); "1, 2, 4 wk, 3, 6" → ['1w', '2w', '4w', 3, 6]: a bare number
// takes the unit written after it ("1, 2, 4 wk"), else months. { error: token } on anything else.
function _stabTpParsePulls(text) {
  const toks = [];
  for (const t of String(text || '').split(/[,;]+|\s+(?=[\d.])/).map(x => x.trim()).filter(Boolean)) {
    if (/^t[0₀]$/i.test(t)) continue;
    const u = /^(?:(w|wks?|weeks?)|(m|mos?|months?))$/i.exec(t);
    if (u) { toks.push({ unit: u[1] ? 'w' : 'm' }); continue; }
    const m = /^(\d*\.?\d+)\s*(?:(w|wks?|weeks?)|(m|mos?|months?))?$/i.exec(t);
    if (!m) return { error: t };
    toks.push({ n: +m[1], unit: m[2] ? 'w' : m[3] ? 'm' : null, t });
  }
  let unit = null;
  for (let i = toks.length - 1; i >= 0; i--) { if (toks[i].unit) unit = toks[i].unit; else toks[i].unit = unit || 'm'; }
  const out = [];
  for (const k of toks) {
    if (k.n == null) continue;
    if (k.unit === 'w' ? k.n > 2600 : k.n > 600) return { error: k.t };
    if (k.n > 0) out.push(k.unit === 'w' ? `${k.n}w` : k.n);
  }
  return { pulls: _stabPullsClean(out) };
}
// The months a condition is pulled at: the formula's own, else accelerated (35 °C and up) to 6 months and the rest
// to the target shelf life.
function _stabTpLadder(tC, targetMonths, plan) {
  const own = _stabTpOwnPulls(plan, tC);
  if (own) return own;
  if (tC != null && tC >= 35) return _STAB_PULLS_ACCEL;
  const end = targetMonths || 36;
  const l = _STAB_PULLS_LONG.filter(m => m <= end);
  if (targetMonths && !l.includes(targetMonths)) l.push(targetMonths);
  return l;
}
// One storage condition's time points from T₀ and its next pull, on the formula's schedule or the standard one.
// ps: points with .date (and .pf on a plot).
function _stabTpCond(ps, t0, tC, targetMonths, plan, now) {
  const ladder = _stabTpLadder(tC, targetMonths, plan);
  // A schedule in weeks keeps its time points in weeks up to its last week pull.
  const weekDays = Math.max(21, _stabWeekly(ps.map(p => (p.date.getTime() - t0) / _STAB_DAY)), ...ladder.filter(e => _stabPullWeeks(e) != null).map(e => _stabPullDays(e) + 4));
  const keyOf = e => _stabTpBucket(_stabPullDays(e), weekDays).key;
  const cells = new Map();
  ps.forEach(p => {
    const b = _stabTpBucket((p.date.getTime() - t0) / _STAB_DAY, weekDays);
    if (!cells.has(b.key)) cells.set(b.key, { ...b, points: [] });
    cells.get(b.key).points.push(p);
  });
  cells.forEach(c => { c.pf = c.points.some(p => p.pf === 'fail') ? 'fail' : c.points.some(p => p.pf === 'pass') ? 'pass' : null; });
  // A test dated after today (a typo, or entered ahead) shows, but doesn't count as pulled yet (QA sweep, Jun 1 Nov).
  const done = [...cells.values()].filter(c => c.points.some(p => p.date.getTime() <= now + _STAB_DAY)).map(c => c.key);
  const lastKey = done.length ? Math.max(...done) : -1;
  const nextE = ladder.find(e => keyOf(e) > lastKey);
  const next = nextE == null ? null : (() => {
    const due = _stabPullDue(t0, nextE);
    return { label: _stabPullLabel(nextE), due: new Date(due), days: _stabDaysUntil(due, now) };
  })();
  return { cells, lastKey, weekDays, ladderKeys: ladder.map(keyOf), own: !!_stabTpOwnPulls(plan, tC), next };
}
function _stabTpRows(now) {
  now = now != null ? +now : Date.now();
  const graded = _stabGradedKind();
  const rows = [];
  _stabState.formulationIds.forEach(fid => {
    const _d = graded ? null : _stabFilteredDataFor(fid);
    const pts = (graded ? _stabGradedForItem(fid).points : _d.points.concat(_d.texts || [])) || [];   // a pull that read "separated" was tested
    if (!pts.length) return;
    const name = _stabItemName(fid), unit = graded ? '' : (_stabFilteredDataFor(fid).unit || '');
    const t0 = _stabT0(pts), first = Math.min(...pts.map(p => p.date.getTime()));
    const formulaId = _stabItemFormulaId(fid), plan = _stabTpPlanOf(formulaId);
    const target = stabTargetShelfLife(formulaId);
    const byCond = new Map();
    pts.forEach(p => { const c = (p.cond || '').trim(); if (!byCond.has(c)) byCond.set(c, []); byCond.get(c).push(p); });
    [...byCond.entries()].map(([cond, ps]) => ({ cond, ps, tC: cond ? _stabCondTempC(cond) : null }))
      .sort((a, b) => (a.tC == null ? -Infinity : a.tC) - (b.tC == null ? -Infinity : b.tC) || a.cond.localeCompare(b.cond))
      .forEach(({ cond, ps, tC }) => {
        // A formula mixes batches. An arm none of whose batches was tested on the formula's first day started later,
        // with its own T₀: count its months from there (DF-1214b #2: BATCH-0230's day-0 reading sat under "2 MO").
        const bOf = p => { const s = new Set((Array.isArray(p.readings) ? p.readings : []).map(r => r && r.batchUid).filter(Boolean)); if (p.batchUid) s.add(p.batchUid); return s; };
        const t0B = new Set(); pts.filter(p => p.date.getTime() === first).forEach(p => bOf(p).forEach(b => t0B.add(b)));
        const armB = new Set(); ps.forEach(p => bOf(p).forEach(b => armB.add(b)));
        const ownT0 = t0B.size && armB.size && ![...armB].some(b => t0B.has(b)) && !ps.some(p => p.sharedT0);
        const rT0 = ownT0 ? _stabT0(ps) : t0;
        const tp = _stabTpCond(ps, rT0, tC, target ? target.months : null, plan, now);
        // No storage temperature, no chamber to pull from: the Pull list and Needs Attention leave such a series out, so
        // it shows no pull here either, not an "overdue" the Pull list then denies (DF-1214c #1).
        const noCond = tC == null;
        rows.push({ fid, formulaId, name, unit, cond, tC, t0: rT0, ...tp, next: noCond ? null : tp.next, noCond, graded: !!graded });
      });
  });
  // Skipped: a time point before this row's last test that its schedule, or (on the standard one) another row at its
  // temperature on the standard one, has.
  rows.forEach(r => {
    const peers = r.own ? [] : rows.filter(o => o !== r && !o.own && (o.tC != null ? o.tC === r.tC : o.cond === r.cond));
    const keys = new Set([...r.ladderKeys, ...peers.flatMap(o => [...o.cells.keys()])]);
    r.skipped = r.noCond ? [] : [...keys].filter(k => k > 0 && k < r.lastKey && !r.cells.has(k)).sort((a, b) => a - b);
  });
  return rows;
}
// ---- Pulls due across the workspace (Needs Attention, Jun 1 Nov) ------------------------------------------------
// Time points only shows a pull when its formula and parameter are on screen. Here every formula on a stability study
// gets its next pull per storage condition: a study = tests under a condition with a temperature in its name on 2+
// dates. A pull is done when a test of ANY parameter falls in that time point under that condition (what a lab means
// by "pulled"); T₀ is the formula's first such test. Exploration runs, archived and trashed formulas are left out, and
// a pull more than _STAB_PULL_STALE_D days late reads as a study that stopped, not one that's due.
const _STAB_PULL_STALE_D = 60;
// A condition key naming how a reading was measured, not where the sample was stored.
const _STAB_RUN_TEMP_KEY = /^(?:test|measur\w*|run|sample|bath|plate|probe|cell|oven)?\s*temp(?:erature)?$|^measured at$/i;
function _stabPullsDueScan(now, onlyFid) {
  now = now != null ? +now : Date.now();
  const out = [];
  const explore = typeof flIsExplorationFormula === 'function' ? flIsExplorationFormula : () => false;
  // The storage part of a reading's conditions: the first with a temperature whose key isn't a measurement setting
  // ("Temperature 25 °C" on a viscosity is how it was measured, not where it was kept); "RPM 50" beside it is left
  // out, so it doesn't split the study (QA sweep, Jun 1 Nov).
  const condOf = m => {
    const c = m && m.conditions;
    if (!c || typeof c !== 'object') return '';
    for (const [k, v] of Object.entries(c)) {
      if (v == null || v === '' || _STAB_RUN_TEMP_KEY.test(String(k).trim())) continue;
      const one = (typeof _condSummary === 'function' ? _condSummary({ ...m, conditions: { [k]: v } }) : `${k} ${v}`) || '';
      if (_stabCondTempC(one) != null) return one;
    }
    return '';
  };
  const samplesOf = new Map();
  const live = new Set();   // samples still on the shelf: a Discarded one is never named to pull
  (db.samples || []).forEach(x => { if (x && !x._trashed && x.formulationId) { if (!samplesOf.has(x.formulationId)) samplesOf.set(x.formulationId, new Set()); samplesOf.get(x.formulationId).add(x.id); if (x.status !== 'Discarded') live.add(x.id); } });
  const testsOf = new Map();
  (db.testResults || []).forEach(t => { if (t && !t._trashed && t.sampleId) { if (!testsOf.has(t.sampleId)) testsOf.set(t.sampleId, []); testsOf.get(t.sampleId).push(t); } });
  (db.formulations || []).forEach(f => {
    // A DOE run is left out of the lab-wide scan (Needs Attention), but not when you name it: Time points showed "2 due
    // in the next 14 days" on a DOE optimum while its Pull list said none were due (dogfood 17 Dec, round 8).
    const named = onlyFid instanceof Set ? onlyFid.has(f.id) : onlyFid ? f.id === onlyFid : null;
    if (!f || f._trashed || f.deletedAt || f.status === 'Archived' || named === false || (named == null && explore(f.id))) return;
    const sids = samplesOf.get(f.id);
    if (!sids) return;
    const byCond = new Map(), params = new Map(), condSamples = new Map();
    sids.forEach(sid => (testsOf.get(sid) || []).forEach(t => {
      const day = String(t.testDate || '').slice(0, 10), ms = Date.parse(day);
      if (!Number.isFinite(ms)) return;
      (t.measurements || []).forEach(m => {
        const cond = condOf(m).trim();
        if (!cond || _stabCondTempC(cond) == null) return;
        if (!byCond.has(cond)) { byCond.set(cond, new Map()); condSamples.set(cond, new Map()); }
        byCond.get(cond).set(day, ms);
        const cs = condSamples.get(cond);   // the containers stored under it (what the pull list names), with their test days
        if (!cs.has(sid)) cs.set(sid, new Set());
        cs.get(sid).add(ms);
        const p = String(m.parameter || '').trim(); if (p) params.set(p, (params.get(p) || 0) + 1);
      });
    }));
    // A study is a condition tested on two dates, or on one (T₀) when the formula has its own pull schedule: the lab
    // has said it is a study (stability drill, 29 Nov: T₀ at 25 and 40 °C with "1, 3, 6" set, and no pull was due).
    const _plan0 = _stabTpPlanOf(f.id), _hasPlan = !!(_plan0.long.length || _plan0.accel.length);
    const conds = [...byCond.entries()].filter(([, d]) => d.size >= 2 || (_hasPlan && d.size >= 1));
    if (!conds.length) return;
    // A container put in a chamber and not tested yet: its Storage names the chamber ("40 °C", "Chamber 40/75"), so
    // it joins that condition's study (the same temperature; a humidity it names picks between two). None named: no
    // way to tell which chamber, so it stays off (the formula page's tip says to set it).
    sids.forEach(sid => {
      if (testsOf.has(sid) || !live.has(sid)) return;
      const x = (db.samples || []).find(y => y && y.id === sid), loc = String((x && x.storageLocation) || '');
      const tC = loc ? _stabCondTempC(loc) : null;
      if (tC == null) return;
      const at = conds.filter(([c]) => _stabCondTempC(c) === tC);
      if (!at.length) return;
      const rh = (loc.match(/\/\s*(\d{2,3})|(\d{2,3})\s*%/) || []).slice(1).find(Boolean);
      const [cond] = (rh && at.find(([c]) => new RegExp(`(^|\\D)${rh}(\\D|$)`).test(c.replace(/-?\d+(?:\.\d+)?\s*°/, '')))) || at[0];
      condSamples.get(cond).set(sid, new Set());
    });
    const starts = (db.samples || []).filter(x => x && x.studyStart && sids.has(x.id) && testsOf.has(x.id)).map(x => Date.parse(String(x.studyStart).slice(0, 10))).filter(Number.isFinite);
    const t0 = Math.min(...starts, ...conds.flatMap(([, d]) => [...d.values()]));
    const plan = _stabTpPlanOf(f.id), target = stabTargetShelfLife(f.id);
    const param = [...params.entries()].sort((a, b) => b[1] - a[1])[0][0];   // the one Time points opens on
    conds.forEach(([cond, d]) => {
      const tC = _stabCondTempC(cond);
      const r = _stabTpCond([...d.values()].map(ms => ({ date: new Date(ms) })), t0, tC, target ? target.months : null, plan, now);
      if (!r.next || r.next.days < -_STAB_PULL_STALE_D) return;
      const sampleIds = [...condSamples.get(cond).keys()].filter(id => live.has(id));
      if (!sampleIds.length) return;   // every sample under it discarded: the study is over there
      // Each sample's time points tested so far (the formula page reads a container tested at one, past T₀, as pulled).
      const samplePoints = {};
      sampleIds.forEach(id => {
        const keys = new Map();
        condSamples.get(cond).get(id).forEach(ms => { if (ms <= now + _STAB_DAY) { const b = _stabTpBucket((ms - t0) / _STAB_DAY, r.weekDays); keys.set(b.key, b.label); } });
        samplePoints[id] = [...keys.entries()].sort((a, b) => a[0] - b[0]).map(([key, label]) => ({ key, label }));
      });
      // Every pull still ahead on this schedule, for the calendar: the next and each one after it.
      const ladder = _stabTpLadder(tC, target ? target.months : null, plan);
      const ahead = ladder.filter(e => _stabTpBucket(_stabPullDays(e), r.weekDays).key > r.lastKey)
        .map(e => { const due = _stabPullDue(t0, e); return { label: _stabPullLabel(e), due: new Date(due), days: _stabDaysUntil(due, now) }; });
      out.push({ fid: f.id, fname: f.name || f.uid || 'Formula', fuid: f.uid || '', cond, tC, param, own: r.own, next: r.next, ahead, sampleIds, samplePoints });
    });
  });
  return out.sort((a, b) => a.next.days - b.next.days);
}
// ---- Next pull per sample: the formula page's Samples table (Jun, 3 Nov) ----------------------------------------
// The same scan, one formula: a sample stored under a condition with a pull ahead gets that pull, soonest first when
// it sits under two. A sample tested at one time point past T₀ was the container pulled for it (Jun, 3 Nov: D6, D12,
// D18 beside the study's own sample): it carries `pulled` (that time point) and sorts after the ones still in the
// study. An empty map = no study with a pull ahead, and the table keeps its usual columns.
function stabNextPullsBySample(fid, now) {
  const out = new Map();
  if (!fid) return out;
  _stabPullsDueScan(now, fid).forEach(r => r.sampleIds.forEach(sid => {
    if (!out.has(sid)) out.set(sid, []);
    const pts = (r.samplePoints && r.samplePoints[sid]) || [];
    const pulled = pts.length === 1 && pts[0].key > 0 ? pts[0].label : '';
    out.get(sid).push({ label: r.next.label, due: r.next.due, days: r.next.days, cond: r.cond, param: r.param, own: r.own, pulled });
  }));
  out.forEach(list => list.sort((a, b) => (!!a.pulled - !!b.pulled) || a.days - b.days));
  return out;
}
// Worded and colored as Time points' Next: overdue amber, within 14 days blue, later the due date. Opens Time points.
function stabNextPullCellHtml(fid, list, sid) {
  if (!list || !list.length) {
    const untested = sid && !(db.testResults || []).some(t => t && !t._trashed && t.sampleId === sid);
    return `<span style="color:var(--dk-faint, #94a3b8)" data-tip="${untested ? flMsg('ui.stab.not_tested_yet', null, 'Not tested yet · set its Storage to the chamber (e.g. 40 °C) for its pulls') : flMsg('ui.stab.no_pull_sample', null, 'No pull ahead for this sample')}">—</span>`;
  }
  const p = list[0], day = d => d.toISOString().slice(0, 10);
  if (p.pulled) {
    const tip = flMsg('ui.stab.pulled_tip', { at: p.pulled, cond: p.cond.replace(/^Storage\s+/i, ''), label: p.label, due: day(p.due) }, 'Tested at {{at}} only: the container pulled for it\n{{cond}} · study\'s next pull {{label}} · due {{due}} · click for Time points');
    return `<a style="color:var(--dk-faint, #94a3b8);white-space:nowrap;cursor:pointer" data-tip="${esc(tip)}" onclick="stabOpenTimepoints('${escJsAttr(fid)}','${escJsAttr(p.param)}')">Pulled at ${esc(p.pulled)}</a>`;
  }
  const when = p.days < 0 ? `overdue ${-p.days} d` : p.days === 0 ? 'today' : p.days <= 14 ? `in ${p.days} d` : day(p.due);
  const color = p.days < 0 ? 'var(--dk-amber-fg, #b45309)' : p.days <= 14 ? 'var(--dk-blue-fg, #2563eb)' : 'var(--dk-text-3, #475569)';
  const tip = list.map(x => `${x.cond.replace(/^Storage\s+/i, '')} · ${x.label} · due ${day(x.due)}`).join('\n')
    + flMsg('ui.stab.next_pull_tip_tail', { src: p.own ? flMsg('ui.stab.formula_schedule', null, 'Formula’s schedule') : flMsg('ui.stab.standard_schedule', null, 'Standard schedule') }, '\n{{src}} · click for Time points');
  return `<a style="color:${color};font-weight:${p.days <= 14 ? 600 : 400};white-space:nowrap;cursor:pointer" data-tip="${esc(tip)}" onclick="stabOpenTimepoints('${escJsAttr(fid)}','${escJsAttr(p.param)}')">${esc(p.label)} · ${esc(when)}</a>`;
}
// ---- Pull list: the bench sheet for the pulls due (Jun, 1 Nov) -------------------------------------------------
// Overdue and due within _STAB_PULL_LIST_D days, one table per chamber (storage condition, coolest first): formula,
// time point, due date, the samples stored under that condition with their barcodes, a box to tick and a line to write
// who pulled it and when. fids narrows it to those formulas (Time points); none = every study (Needs Attention).
const _STAB_PULL_LIST_D = 14;
// Export class 'label': bench work, like a barcode label (Jun, 23 Nov: "Yes, both"). It was 'bulk', which refused the
// technician who pulls the samples (no Bulk export in the role) and every workspace set to single records only. Formula
// names, time points and sample IDs, no recipe and no results. Every level keeps it; a restricted project's wall still
// applies (EX1).
function stabPrintPullList(fids) {
  if (_stabPullsLocked()) { if (typeof proUpsell === 'function') proUpsell('stability.pullTools'); return; }
  const only = fids && [].concat(fids).length ? new Set([].concat(fids)) : null;
  const now = Date.now();
  const rows = _stabPullsDueScan(now, only).filter(r => r.next.days <= _STAB_PULL_LIST_D);
  if (!rows.length) { if (typeof toast === 'function') toast(flMsg('ui.stab.no_pulls_period', { d: _STAB_PULL_LIST_D }, 'No pulls overdue or due in the next {{d}} days.')); return; }
  const recs = (db.formulations || []).filter(f => f && rows.some(r => r.fid === f.id));
  if (typeof flExportAllowed === 'function' && !flExportAllowed('label', flMsg('ui.stab.exp_pull_print', null, 'a print of the stability pull list'), { records: recs, format: 'print' })) return;
  const day = d => new Date(d).toISOString().slice(0, 10);
  const byCond = new Map();
  rows.forEach(r => { if (!byCond.has(r.cond)) byCond.set(r.cond, []); byCond.get(r.cond).push(r); });
  const groups = [...byCond.entries()].sort((a, b) => (a[1][0].tC - b[1][0].tC) || a[0].localeCompare(b[0]));
  const sampleHtml = (sid) => {
    const x = (db.samples || []).find(y => y && y.id === sid);
    const uid = x ? (x.uid || x.id) : sid;
    const bc = typeof barcodeSvgString === 'function' ? barcodeSvgString(uid, { height: 26, barWidth: 1.2, margin: 2 }) : '';
    return `<div class="smp"><span class="uid">${esc(uid)}</span>${bc ? `<span class="bc">${bc}</span>` : ''}</div>`;
  };
  const when = d => d < 0 ? `<div class="late">overdue ${-d} d</div>` : d === 0 ? '<div class="soon">today</div>' : d <= 7 ? `<div class="soon">in ${d} d</div>` : '';
  const body = groups.map(([cond, rs]) => `<h2>${esc(cond.replace(/^Storage\s+/i, ''))} <span>${rs.length} pull${rs.length === 1 ? '' : 's'}</span></h2>
    <table><thead><tr><th class="box"></th><th class="fm">Formula</th><th>Pull</th><th>Due</th><th>Samples</th><th class="wr">Pulled by · date</th></tr></thead><tbody>
    ${rs.map(r => `<tr><td class="box">☐</td><td><strong>${esc(r.fname)}</strong>${r.fuid ? `<div class="sub">${esc(r.fuid)}</div>` : ''}</td>
      <td class="nw">${esc(r.next.label)}${r.own ? '<div class="sub">own schedule</div>' : ''}</td><td class="nw">${esc(day(r.next.due))}${when(r.next.days)}</td>
      <td>${(r.sampleIds || []).map(sampleHtml).join('') || '<span class="sub">no sample on record</span>'}</td><td class="wr"></td></tr>`).join('')}
    </tbody></table>`).join('');
  const org = typeof _reportOrgName === 'function' ? _reportOrgName() : '';
  const meta = [org, flMsg('ui.stab.overdue_due_by', { day: day(now + _STAB_PULL_LIST_D * _STAB_DAY) }, 'overdue and due by {{day}}'), flMsg('ui.stab.n_pulls', { n: rows.length }, '{{n}} pulls'), flMsg('ui.stab.printed_at', { when: new Date(now).toLocaleString() }, 'printed {{when}}')].filter(Boolean).join(' · ');
  const css = `body{font:12px -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;color:var(--dk-text, #0f172a);margin:24px}
    h1{font-size:18px;margin:0 0 2px}.meta{color:var(--dk-muted, #64748b);font-size:11px;margin-bottom:14px}
    h2{font-size:13.5px;margin:18px 0 6px}h2 span{font-weight:400;color:var(--dk-muted, #64748b);font-size:11.5px}
    table{width:100%;border-collapse:collapse;page-break-inside:auto}tr{page-break-inside:avoid}
    th{text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.04em;color:var(--dk-muted, #64748b);border-bottom:1.5px solid var(--dk-line, #cbd5e1);padding:4px 6px}
    td{border-bottom:1px solid var(--dk-line-soft, #e2e8f0);padding:6px;vertical-align:top}
    .box{width:18px;font-size:15px;text-align:center}.fm{width:30%}.nw{white-space:nowrap}.wr{width:150px;min-width:150px;white-space:nowrap}.sub{color:var(--dk-muted, #64748b);font-size:10.5px}
    .late{color:var(--dk-amber-fg, #b45309);font-weight:600;font-size:10.5px}.soon{color:var(--dk-blue-fg, #2563eb);font-size:10.5px}
    .smp{margin:0 0 6px}.uid{display:block;font-family:ui-monospace,Menlo,monospace;font-size:11px;margin:0 0 1px}
    .bc svg{height:26px;width:auto;display:block}
    ${typeof flPrintPageCss === 'function' ? flPrintPageCss() : ''}`;
  const win = typeof flOpenPrintWindow === 'function' ? flOpenPrintWindow('width=900,height=700') : null;
  if (!win) { if (typeof toast === 'function') toast(flMsg('ui.stab.print_open_failed', null, 'Couldn\u2019t open the print view. Try again.')); return; }
  win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Stability pull list</title><style>${css}</style></head><body>
    <h1>Stability pull list</h1><div class="meta">${esc(meta)}</div>${body}
    <script>window.onload=()=>setTimeout(()=>window.print(),250)<\/script></body></html>`);
  win.document.close();
  if (typeof flPreparePrintWindow === 'function') flPreparePrintWindow(win);
}
// ---- Pull calendar: every pull still ahead as an all-day event (Jun, 1 Nov) ---------------------------------------
// An .ics file for Outlook, Google or Apple Calendar: one event per formula × storage condition × pull, on its due date,
// with the samples to pull. A pull already late lands on today, marked overdue. Each event's UID is the formula,
// condition and pull, so importing again updates the events instead of doubling them. fids as stabPrintPullList.
// Export class 'single', like a bench sheet (Jun, 23 Nov): no Bulk export ability needed, kept under "single records
// only", refused when the owner turned exports off. One step stricter than the print, since the file usually ends up in
// a calendar outside the workspace. A restricted project's wall still applies (EX1).
function stabExportPullCalendar(fids) {
  if (_stabPullsLocked()) { if (typeof proUpsell === 'function') proUpsell('stability.pullTools'); return; }
  const only = fids && [].concat(fids).length ? new Set([].concat(fids)) : null;
  const now = Date.now();
  const rows = _stabPullsDueScan(now, only);
  if (!rows.length) { if (typeof toast === 'function') toast(flMsg('ui.stab.no_pulls_any', null, 'No pulls ahead on any stability study.')); return; }
  const recs = (db.formulations || []).filter(f => f && rows.some(r => r.fid === f.id));
  if (typeof flExportAllowed === 'function' && !flExportAllowed('single', flMsg('ui.stab.exp_pull_calendar', null, 'a calendar of stability pulls'), { records: recs, format: 'ics' })) return;
  const ics = _stabPullCalendarIcs(rows, now);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([ics.text], { type: 'text/calendar;charset=utf-8' }));
  a.download = `formlab-stability-pulls-${flTodayIso()}.ics`;
  a.click();
  setTimeout(() => { try { URL.revokeObjectURL(a.href); } catch (_) {} }, 1000);
  if (typeof toast === 'function') toast(flMsg('ui.stab.saved_calendar', { n: ics.count }, 'Saved {{n}} pulls as a calendar file. Open it to add them to your calendar.'));
}
// The .ics text (RFC 5545): CRLF lines, text escaped, lines folded at 75 bytes.
function _stabPullCalendarIcs(rows, now) {
  const day = ms => new Date(ms).toISOString().slice(0, 10);
  const ymd = ms => day(ms).replace(/-/g, '');
  // Today on the user's calendar, not UTC's (in the Americas' evening UTC is already tomorrow).
  const today = Date.parse(typeof flTodayIso === 'function' ? flTodayIso(new Date(now)) : day(now));
  const txt = v => String(v == null ? '' : v).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const fold = line => {
    const bytes = new TextEncoder().encode(line);
    if (bytes.length <= 75) return line;
    const out = []; let cur = '', n = 0;
    for (const ch of line) {
      const b = new TextEncoder().encode(ch).length;
      if (n + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; n = 0; }
      cur += ch; n += b;
    }
    out.push(cur);
    return out.join('\r\n ');
  };
  const uidOf = sid => { const x = (db.samples || []).find(y => y && y.id === sid); return x ? (x.uid || x.id) : sid; };
  const stamp = new Date(now).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//TTLab//Stability pulls//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Stability pulls'];
  let count = 0;
  rows.forEach(r => (r.ahead || [r.next]).forEach(p => {
    const late = p.due.getTime() < today;
    const on = late ? today : Date.parse(day(p.due.getTime()));
    const chamber = r.cond.replace(/^Storage\s+/i, '');
    const desc = [
      `${r.fname}${r.fuid ? ` (${r.fuid})` : ''} · ${chamber} · ${p.label} pull`,
      late ? flMsg('ui.stab.ics_overdue', { day: day(p.due.getTime()) }, 'Overdue: was due {{day}}') : flMsg('ui.stab.ics_due', { day: day(p.due.getTime()) }, 'Due {{day}}'),
      flMsg('ui.stab.ics_samples', { list: (r.sampleIds || []).map(uidOf).join(', ') || flMsg('ui.stab.none_on_record', null, 'none on record') }, 'Samples: {{list}}'),
      flMsg('ui.stab.ics_schedule', { src: r.own ? flMsg('ui.stab.formula_own', null, 'the formula’s own') : flMsg('ui.stab.standard_word', null, 'standard') }, 'Schedule: {{src}}'),
    ].join('\n');
    lines.push('BEGIN:VEVENT',
      `UID:${[r.fid, r.cond, p.label].map(v => String(v).replace(/[^A-Za-z0-9]+/g, '-')).join('.')}@formlab-stability`,
      `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${ymd(on)}`, `DTEND;VALUE=DATE:${ymd(on + _STAB_DAY)}`,
      `SUMMARY:${txt(`${late ? 'Overdue: ' : ''}Pull ${r.fname} · ${chamber} · ${p.label}`)}`,
      `DESCRIPTION:${txt(desc)}`, 'CATEGORIES:Stability', 'TRANSP:TRANSPARENT', 'END:VEVENT');
    count++;
  }));
  lines.push('END:VCALENDAR');
  return { text: lines.map(fold).join('\r\n') + '\r\n', count };
}
// Open Time points for these formulas (Needs Attention's pulls).
function stabOpenTimepoints(fids, param) {
  const ids = [].concat(fids || []).filter(Boolean);
  if (!ids.length) return;
  if (ids.length === 1) perfOpenTrend('formulation', ids[0], param);
  else {
    if (typeof _stabSeedFormulation === 'function') _stabSeedFormulation(ids, 'formulation');
    if (param) { _stabState.parameter = param; if (typeof _stabPersist === 'function') _stabPersist(); }
    if (typeof navigate === 'function') navigate('stability');
  }
  // The plot switch waits for the chart: right after navigate the engine may still be mounting.
  let tries = 0;
  const pick = () => {
    const st = (typeof vizEngine !== 'undefined' && vizEngine.getState) ? vizEngine.getState() : null;
    if (st && document.getElementById('test-compare-viz-wrap')) { if (st.type !== 'timepoints' && typeof _vizSelectPlot === 'function') _vizSelectPlot('timepoints'); }
    else if (tries++ < 30) setTimeout(pick, 100);
  };
  pick();
}
// For Ask AI: where each series stands and its next pull, so "what's due?" has an answer.
function _stabTpAiLines(now) {
  const rows = _stabTpRows(now);
  if (!rows.length) return [];
  const day = d => d.toISOString().slice(0, 10);
  return [flMsg('ui.stab.ai_tp_head', { param: _stabState.parameter }, "Stability time points for {{param}} (from each item's T₀; next pull on the formula's own pull schedule where marked \"own schedule\", else a standard one, 1/2/3/6 months at 35 °C and above, else 1/2/3/6/9/12/18/24/36 months up to the target shelf life): ")
    + rows.slice(0, 12).map(r => {
      const done = [...r.cells.values()].sort((a, b) => a.key - b.key).map(c => c.label + (c.points.some(p => p.text) ? ` ("${c.points.filter(p => p.text).pop().label}", no number)` : '') + (c.pf === 'fail' ? ' (fail)' : '')).join(', ');
      const next = r.noCond ? flMsg('ui.stab.no_storage_no_pull', null, 'no storage condition, so no pull scheduled') : !r.next ? flMsg('ui.stab.schedule_complete', null, 'schedule complete') : flMsg('ui.stab.next_due', { label: r.next.label, day: day(r.next.due), late: r.next.days < 0 ? flMsg('ui.stab.overdue_d', { d: -r.next.days }, ' (overdue {{d}} d)') : '' }, 'next {{label}} due {{day}}{{late}}');
      const sk = r.skipped.length ? `; skipped ${r.skipped.map(k => _stabTpBucket(k, r.weekDays).label).join(', ')}` : '';
      return flMsg('ui.stab.ai_tp_row', { name: r.name, cond: r.cond || flMsg('ui.find.cond_none', null, "(no condition)"), own: r.own ? flMsg('ui.stab.own_schedule', null, ' (own schedule)') : '', done, sk, next }, '{{name}} · {{cond}}{{own}}: tested {{done}}{{sk}}; {{next}}.');
    }).join(' ') + (rows.length > 12 ? flMsg('ui.stab.more_series', { n: rows.length - 12 }, ' ({{n}} more series.)') : '')];
}
// Formula, Condition and Next stay put while the time points scroll (Jun, 31 Oct); each takes a drag on its header's
// right edge, kept with the plot's settings.
const _STAB_TP_W = { nameW: 180, condW: 170, nextW: 150 }, _STAB_TP_W_MIN = 90, _STAB_TP_W_MAX = 400;
function _stabTpColW(key) {
  const v = parseInt(_stabPref('timepoints', key), 10);
  return Number.isFinite(v) ? Math.max(_STAB_TP_W_MIN, Math.min(_STAB_TP_W_MAX, v)) : _STAB_TP_W[key];
}
function _stabTpResizeStart(e, key) {
  e.preventDefault(); e.stopPropagation();
  const table = e.target.closest('table');
  if (!table) return;
  const startX = e.clientX, startW = _stabTpColW(key);
  let w = startW;
  const prev = { sel: document.body.style.userSelect, cur: document.body.style.cursor };
  document.body.style.userSelect = 'none'; document.body.style.cursor = 'col-resize';
  const apply = () => {
    const W = k => k === key ? w : _stabTpColW(k), nameW = W('nameW'), condW = W('condW');
    table.querySelectorAll(`[data-tpcol="${key}"]`).forEach(el => { el.style.width = el.style.minWidth = el.style.maxWidth = w + 'px'; });
    table.querySelectorAll('[data-tpcol="condW"]').forEach(el => { el.style.left = nameW + 'px'; });
    table.querySelectorAll('[data-tpcol="nextW"]').forEach(el => { el.style.left = (nameW + condW) + 'px'; });
  };
  const onMove = (ev) => { w = Math.max(_STAB_TP_W_MIN, Math.min(_STAB_TP_W_MAX, startW + ev.clientX - startX)); apply(); };
  const onUp = () => {
    document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp);
    document.body.style.userSelect = prev.sel; document.body.style.cursor = prev.cur;
    if (w !== startW) _stabSetPref('timepoints', key, w);
  };
  document.addEventListener('mousemove', onMove); document.addEventListener('mouseup', onUp);
}
const _stabTpCellReg = new Map();
function _stabTpOpen(key, anchor) {
  const c = _stabTpCellReg.get(key);
  if (!c || typeof flReadingsMenu !== 'function') return;
  try { _pendingReturnHint = { stab: { tp: key } }; } catch (_) {}   // Back from a reading's report blinks the cell
  const day = (d) => (d && d.toISOString) ? d.toISOString().slice(0, 10) : (d || '');
  const rs = c.points.flatMap(p => (p.readings && p.readings.length ? p.readings : [p]));
  flReadingsMenu(anchor, rs.map(r => c.graded || r.text
    ? { value: r.label, label: r.label, pf: r.pf || '', testId: r.testId, reportName: r.reportName, sampleUid: r.sampleUid, date: r.day }
    : { value: r.value, testId: r.testId, reportName: r.reportName, sampleUid: r.sampleUid, pf: r.pf, date: day(r.date) }),
    { title: esc(c.title), unit: c.unit });
}
// Narrowed, a name wraps between its words (Jun, 31 Oct); an ID has none, so it is cut in the middle and keeps its
// end (SAMP-…0001A), never broken mid-ID (52c).
function _stabTpNameHtml(name) {
  return /\s/.test(String(name).trim()) ? esc(name) : flMidNameHtml(name);
}
// A storage condition breaks only between its parts ("Storage 25 °C / 60% RH" → two lines at the "/"), never inside
// "25 °C" (52c). An ID never breaks: the name cell cuts it in the middle instead.
function _stabTpCondHtml(cond) {
  return String(cond).split(/\s+\/\s+/).map((p, i, a) => `<span style="white-space:nowrap">${esc(p)}${i < a.length - 1 ? ' /' : ''}</span>`).join(' ');
}
function _stabRenderTimepoints(mount) {
  const now = Date.now();
  const rows = _stabTpRows(now);
  if (!rows.length) {
    mount.innerHTML = `<div style="margin:auto;color:var(--dk-faint, #94a3b8);font-size:12px">${flMsg('ui.stab.no_dated_tests', { param: esc(_stabState.parameter || flMsg('ui.pt.this_parameter', null, 'this parameter')), items: esc(_stabItemNoun(true)) }, 'No dated tests of {{param}} on the selected {{items}}.')}</div>`;
    return;
  }
  const values = _stabPref('timepoints', 'cells') === 'values';
  if (_stabPref('timepoints', 'sortBy') === 'next') {
    const due = r => r.next ? r.next.days : Infinity;
    rows.sort((a, b) => due(a) - due(b));
  }
  // A column per time point tested, and per one skipped that nobody tested (a schedule's 1 and 2 weeks), so its – shows.
  const cols = [...new Map(rows.flatMap(r => [...r.skipped.map(k => [k, _stabTpBucket(k, r.weekDays).label]), ...[...r.cells.values()].map(c => [c.key, c.label])])).entries()].sort((a, b) => a[0] - b[0]);
  _stabTpCellReg.clear();
  // overflow-wrap normal: a report's wide table breaks anywhere, which squeezed "4680" to "46 / 80".
  const TH = 'padding:6px 8px;font-size:10.5px;color:var(--dk-muted, #64748b);font-weight:600;text-transform:uppercase;letter-spacing:0.05em;border-bottom:2px solid var(--border);white-space:nowrap;overflow-wrap:normal';
  const TD = 'padding:5px 8px;border-bottom:1px solid var(--dk-line-soft, #f1f5f9);font-variant-numeric:tabular-nums;overflow-wrap:normal';
  const nb = (t) => esc(t).replace(/ /g, '\u00a0');   // one piece that never breaks, on paper too
  const fmtDay = d => d.toISOString().slice(0, 10);
  const PF = {
    pass: { mark: '✓', fg: 'var(--dk-green-fg, #15803d)', bg: 'var(--dk-green-bg, #f0fdf4)' },
    fail: { mark: '✗', fg: 'var(--dk-red-fg, #dc2626)', bg: 'var(--dk-red-bg, #fef2f2)' },
    none: { mark: '●', fg: 'var(--dk-muted, #64748b)', bg: 'var(--dk-subtle, #f8fafc)' },
  };
  // Shown only in the branded report, where nothing can be hovered or switched (report-engine.js reveals them).
  const rptOnly = (h) => `<span data-rpt-only style="display:none">${h}</span>`;
  const cellHtml = (r, ri, key, label) => {
    const c = r.cells.get(key);
    if (!c) {
      if (r.skipped.includes(key)) return `<td style="${TD};text-align:center;color:${r.own ? 'var(--dk-amber-fg, #b45309)' : 'var(--dk-muted, #64748b)'};font-weight:600" data-tip="Not tested at ${esc(label)}; a later time point was">–</td>`;
      return `<td style="${TD}"></td>`;
    }
    const k = `${ri}|${key}`, st = PF[c.pf || 'none'];
    const last = c.points[c.points.length - 1];
    const nums = c.points.filter(p => !p.text), word = !r.graded && last.text;
    const val = r.graded || word ? String(last.label) : _stabFmt(nums.reduce((a, p) => a + p.value, 0) / nums.length);
    _stabTpCellReg.set(k, { points: c.points, graded: r.graded, unit: r.unit, title: `${r.name} · ${r.cond || flMsg('ui.find.cond_none', null, "(no condition)")} · ${label}` });
    const n = new Set(c.points.map(p => p.day)).size;
    const tip = `${label} · ${c.points.map(p => p.day).join(', ')} · ${val}${r.unit && !word ? ' ' + r.unit : ''}${c.pf ? ` · ${c.pf}` : ''}${n > 1 ? flMsg('ui.stab.n_test_dates', { n }, ' · {{n}} test dates') : ''}`;
    return `<td style="${TD};text-align:center;padding:3px 4px"><button type="button" onclick="_stabTpOpen('${k}', this)" data-tp-key="${k}" data-rpt-keep data-tip="${esc(tip)}" style="min-width:30px;padding:2px 6px;border:none;border-radius:4px;background:${st.bg};color:${st.fg};font-size:${values ? '11.5px' : '12.5px'};font-weight:600;cursor:pointer;white-space:nowrap;font-variant-numeric:tabular-nums">${values ? `${rptOnly(esc(st.mark) + ' ')}${esc(val)}` : word ? esc(val) : `${esc(st.mark)}${rptOnly(' ' + esc(val))}`}${n > 1 ? `<sup style="font-size:9px;opacity:.75">×${n}</sup>` : ''}</button></td>`;
  };
  const nextHtml = (r) => {
    if (r.noCond) return `<span style="color:var(--dk-faint, #94a3b8)" data-tip="No storage condition on these tests, so no pull is scheduled. Name one on the test (e.g. Storage 25 °C).">—</span>`;
    if (!r.next) return `<span style="color:var(--dk-faint, #94a3b8)" data-tip="Every time point on the schedule is tested">complete</span>`;
    const d = r.next.days, when = fmtDay(r.next.due);
    // Two whole pieces, so a narrow column wraps between them, never inside "overdue 2 d".
    const two = (a, b) => `<span style="white-space:nowrap">${nb(a)}\u00a0·</span> <span style="white-space:nowrap">${nb(b)}</span>`;
    const due = rptOnly(` <span style="white-space:nowrap">·\u00a0due\u00a0${esc(when)}</span>`);
    if (d < 0) return `<strong style="color:var(--dk-amber-fg, #b45309)">${two(r.next.label, `overdue ${-d} d`)}${due}</strong>`;
    if (d <= 14) return `<strong style="color:var(--dk-blue-fg, #2563eb)">${two(r.next.label, d === 0 ? 'today' : `in ${d} d`)}${due}</strong>`;
    return `<span style="color:var(--dk-text-3, #475569)">${two(r.next.label, when)}</span>`;
  };
  const overdue = rows.filter(r => r.next && r.next.days < 0).length;
  const soon = rows.filter(r => r.next && r.next.days >= 0 && r.next.days <= 14).length;
  const skipped = rows.reduce((a, r) => a + r.skipped.length, 0);
  // Amber only for a schedule the lab set. A gap in the standard one may just be another cadence (0/2/4/6/8 months), so
  // it reads quietly and opens Pull schedule (dogfood 28 Dec, round 17).
  const skipOwn = rows.some(r => r.own && r.skipped.length);
  const skipTip = `No test at ${[...new Set(rows.flatMap(r => r.skipped.map(k => _stabTpBucket(k, r.weekDays).label)))].join(', ')}, with a later one tested.${skipOwn ? '' : ' Counted on the standard schedule; set the study’s own if it differs.'}`;
  const shared = _stabPullsLocked() ? 0 : rows.reduce((a, r) => a + (r.own ? 0 : [...r.cells.values()].filter(c => new Set(c.points.map(p => p.day)).size > 1).length), 0);
  const summary = [`${rows.length} series`, overdue && `<strong style="color:var(--dk-amber-fg, #b45309)">${overdue} overdue</strong>`,
    soon && `<strong style="color:var(--dk-blue-fg, #2563eb)">${soon} due in the next 14 days</strong>`,
    skipped && (skipOwn
      ? `<span style="color:var(--dk-amber-fg, #b45309)" data-tip="${esc(skipTip)}">${skipped} skipped</span>`
      : `<a onclick="openStabPullScheduleModal()" style="color:var(--primary);cursor:pointer" data-tip="${esc(skipTip)}">${skipped} skipped</a>`),
    // Stability sim, 20 Nov: a 4 week and a 6 week pull both landed under "1 mo" and read as one time point tested twice.
    shared && `<a onclick="openStabPullScheduleModal()" style="color:var(--primary);cursor:pointer" data-tip="${flMsg('ui.stab.shared_tp_tip', null, 'Tests on different dates fell into one time point. A schedule of the study’s own gives each pull its column.')}">${flMsg('ui.stab.tp_hold_two', { n: shared }, '{{n}} time points hold two pulls: set a pull schedule')}</a>`].filter(Boolean).join(' · ');
  const byItem = _stabPref('timepoints', 'sortBy') !== 'next';
  const units = [...new Set(rows.map(r => r.unit).filter(Boolean))];
  const nameW = _stabTpColW('nameW'), condW = _stabTpColW('condW'), nextW = _stabTpColW('nextW');
  // Frozen: sticky with an opaque fill matching the row's band; the last one's edge drawn as a shadow (a collapsed
  // border doesn't travel with a sticky cell).
  const fix = (col, left, w, bg, z) => `position:sticky;left:${left}px;z-index:${z};background:${bg};${w ? `width:${w}px;min-width:${w}px;max-width:${w}px;box-sizing:border-box;` : ''}${col === 'nextW' ? `box-shadow:inset -1px 0 var(--border)${z === 3 ? ',inset 0 -2px 0 var(--border)' : ''};` : ''}" data-tpcol="${col}`;
  const rowBg = ri => ri % 2 ? 'var(--dk-band, #eef1f6)' : 'var(--dk-surface, #fff)';
  const handle = key => `<span data-no-report onmousedown="_stabTpResizeStart(event, '${key}')" onclick="event.stopPropagation()" data-tip="Drag to resize" style="position:absolute;top:0;right:0;bottom:0;width:8px;cursor:col-resize;display:flex;align-items:stretch"><span style="width:2px;margin:4px 2px 4px auto;background:var(--border);border-radius:1px"></span></span>`;
  // One tbody per item: a print keeps an item's conditions on one page, so no row lands on the next without its name.
  const body = rows.map((r, ri) => {
    const firstOfItem = !byItem || ri === 0 || rows[ri - 1].fid !== r.fid;
    const cond = r.cond || flMsg('ui.find.cond_none', null, "(no condition)");
    return `${byItem && firstOfItem && ri ? '</tbody><tbody>' : ''}<tr>
      <td style="${TD};font-weight:600;overflow:hidden;${fix('nameW', 0, nameW, rowBg(ri), 1)}"${firstOfItem ? ` title="${esc(r.name)}"` : ''}>${firstOfItem ? _stabTpNameHtml(r.name) : ''}</td>
      <td style="${TD};color:var(--dk-text-3, #475569);overflow:hidden;${fix('condW', nameW, condW, rowBg(ri), 1)}" title="${esc(cond)}">${_stabTpCondHtml(cond)}</td>
      <td style="${TD};${fix('nextW', nameW + condW, nextW, rowBg(ri), 1)}"${r.next ? ` data-tip="${esc(`${r.next.label} · due ${fmtDay(r.next.due)} · ${r.own ? flMsg('ui.stab.formula_schedule_lower', null, 'formula’s schedule') : flMsg('ui.stab.standard_schedule', null, 'Standard schedule')}`)}"` : ''}>${nextHtml(r)}</td>
      ${cols.map(([key, label]) => cellHtml(r, ri, key, label)).join('')}
    </tr>`;
  }).join('');
  const HBG = 'var(--dk-subtle, #f8fafc)';
  mount.innerHTML = `<div class="stab-tp" style="width:100%;align-self:flex-start">
      <div style="font-size:11.5px;color:var(--dk-muted, #64748b);padding:0 2px 6px">${summary}</div>
      <div data-rpt-only style="display:none;font-size:11px;color:var(--dk-muted, #64748b);padding:0 2px 6px">${flMsg('ui.stab.tp_report_legend', { units: units.length ? flMsg('ui.stab.tp_units', { list: esc(units.join(', ')) }, '; values in {{list}}') : '', next: rows.some(r => r.own) ? flMsg('ui.stab.tp_next_formula', null, 'the formula’s pull schedule where set, else ') : '' }, '✓ pass · ✗ fail · ● no spec{{units}} · – skipped (a later time point was tested) · ×n: n test dates. Next: {{next}}1, 2, 3, 6 mo at 35 °C and up; 1, 2, 3, 6, 9, 12, 18, 24, 36 mo up to the target shelf life.')}</div>
      <div class="fl-freeze" style="width:100%">
        <table class="fl-band" data-rpt-lead="3" style="width:100%;border-collapse:collapse;font-size:12.5px">
          <thead><tr style="background:var(--dk-subtle, #f8fafc)">
            <th style="${TH};text-align:left;${fix('nameW', 0, nameW, HBG, 3)}">${({ formulation: 'Formula', sample: 'Sample', batch: 'Batch' })[_stabLevel()] || 'Item'}${handle('nameW')}</th>
            <th style="${TH};text-align:left;${fix('condW', nameW, condW, HBG, 3)}">Condition${handle('condW')}</th>
            <th style="${TH};text-align:left;${fix('nextW', nameW + condW, nextW, HBG, 3)}" data-tip="On the formula’s Pull schedule, else 1, 2, 3, 6 months at 35 °C and above; 1, 2, 3, 6, 9, 12, 18, 24, 36 up to the target shelf life">Next${handle('nextW')}</th>
            ${cols.map(([, label]) => `<th style="${TH};text-align:center">${esc(label)}</th>`).join('')}
          </tr></thead>
          <tbody>${body}</tbody>
        </table>
      </div>
    </div>`;
}

// ---- PLOT 6: Arrhenius, accelerated → long-term (Pro, Jun 31 Oct) -------
// The rate a value changes at 40 and 50 °C predicts the rate at 25 °C before the real-time data is in. Each storage
// condition with a temperature in its name and 3+ test dates gives a rate: the slope per month, fitted like the drift
// and the shelf-life projection. ln(rate) against 1/T (kelvin) is a straight line when the change follows Arrhenius;
// its slope is −Ea/R. Zero-order (a steady change per month), which is what the trend line assumes everywhere else.
const _STAB_R = 8.314;   // J/(mol·K)
// A storage temperature in °C from a condition's name: "40 °C / 75% RH" → 40, "2–8 °C" → 5, "104F" → 40, else null.
// A bare number with no C or F (a humidity, a cycle count) is never a temperature.
function _stabCondTempC(label) {
  const s = String(label || '');
  const toC = (v, u) => /f/i.test(u) ? (v - 32) * 5 / 9 : v;
  const range = s.match(/(\d+(?:\.\d+)?)\s*(?:–|-|to)\s*(\d+(?:\.\d+)?)\s*(?:°|º|deg(?:rees)?\.?)?\s*([CF])\b/i);
  if (range) return toC((parseFloat(range[1]) + parseFloat(range[2])) / 2, range[3]);
  const one = s.match(/(^|[^\d.\-–])(-?\d+(?:\.\d+)?)\s*(?:°|º|deg(?:rees)?\.?)?\s*([CF])\b/i);
  if (one) return toC(parseFloat(one[2]), one[3]);
  // ICH shorthand, temperature / humidity: "40/75", "25/60 % RH" (QA sweep, Jun 1 Nov).
  const ich = s.match(/(^|[^\d.\/])(-?\d{1,2})\s*\/\s*(\d{2,3})\s*(?:%\s*(?:RH)?)?(?![\d.\/])/i);
  return ich && +ich[3] >= 10 && +ich[3] <= 100 && +ich[2] >= -40 && +ich[2] <= 70 ? +ich[2] : null;
}
const _stabFmtC = c => `${Number(c.toFixed(1))} °C`;
// A predicted shelf life, and its CI as one range ("18.2–23.6 mo", "1.3–2.2 yr", "6.1 yr to > 10 yr").
const _stabFmtShelf = m => m > 120 ? '> 10 yr' : '~' + _stabFmtMonths(m);
const _stabFmtMonthsRange = (lo, hi) => hi > 120 ? `${_stabFmtMonths(lo)} to > 10 yr`
  : (lo >= 24) === (hi >= 24) ? `${_stabFmtMonths(lo).replace(/ (mo|yr)$/, '')}–${_stabFmtMonths(hi)}` : `${_stabFmtMonths(lo)}–${_stabFmtMonths(hi)}`;
// A rate: in the unit per month (zero order) or % per month (first order, k × 100).
const _stabFmtRate = (k, order, unit) => order === 'first' ? `${_stabFmt(k * 100)}%/mo` : `${_stabFmt(k)}${unit ? ' ' + unit : ''}/mo`;
// One row per selected item: its rate at each temperature, the Arrhenius fit and what it predicts at `atC`.
// Zero order: a steady change per month (value against months). First order: a steady % change per month
// (ln value against months), the usual model for an assay or a viscosity that falls by a share of what is left.
function _stabArrOrder() { return _stabPref('arrhenius', 'order') === 'first' ? 'first' : 'zero'; }
function _stabArrRows(atC, order = _stabArrOrder()) {
  const rows = [];
  const firstOrder = order === 'first';
  _stabState.formulationIds.forEach(fid => {
    const data = _stabFilteredDataFor(fid);
    const name = _stabItemName(fid);
    const skipped = [];
    // Readings by temperature (two names for one temperature pool: "40C" and "40 °C / 75% RH").
    const byT = new Map();
    (data.points || []).forEach(p => {
      const cond = (p.cond || '').trim();
      const t = cond ? _stabCondTempC(cond) : null;
      if (t == null) { const k = cond || flMsg('ui.find.cond_none', null, "(no condition)"); if (!skipped.some(x => x.cond === k)) skipped.push({ cond: k, why: cond ? flMsg('ui.stab.no_temp_in_name', null, 'no temperature in the name') : flMsg('ui.stab.no_storage_cond', null, 'no storage condition') }); return; }
      const key = Number(t.toFixed(1));
      if (!byT.has(key)) byT.set(key, { tC: key, conds: new Set(), points: [] });
      byT.get(key).conds.add(cond); byT.get(key).points.push(p);
    });
    const temps = [...byT.values()].sort((a, b) => a.tC - b.tC).map(g => {
      const pts = g.points.slice().sort((a, b) => a.date - b.date);
      const t0 = pts[0].date.getTime();
      const days = new Set(pts.map(p => p.date.toISOString().slice(0, 10))).size;
      const mx = pts.map(p => (p.date.getTime() - t0) / _STAB_MS_PER_MONTH), my = pts.map(p => p.value);
      const fitOf = (ys) => { const f = days >= 3 ? _stabOLS(mx, ys) : null; if (f) { f.se = _stabSlopeSE(mx, ys, f) || 0; f.df = pts.length - 2; } return f; };
      const pos = my.every(v => v > 0);
      const fitZ = fitOf(my), fitF = pos ? fitOf(my.map(Math.log)) : null;
      const firstDay = pts[0].date.toISOString().slice(0, 10);
      const t0Vals = pts.filter(p => p.date.toISOString().slice(0, 10) === firstDay).map(p => p.value);
      return { tC: g.tC, label: [...g.conds].join(' / '), points: pts, days, fit: firstOrder ? fitF : fitZ, fitZ, fitF, pos,
        y0: t0Vals.reduce((a, b) => a + b, 0) / t0Vals.length };
    });
    // The direction is the hottest fitted temperature's (the most change); a temperature moving the other way, or not
    // at all, has no rate to put on the line.
    const fitted = temps.filter(t => t.fit && Math.abs(t.fit.slope) > 1e-12);
    temps.filter(t => !t.fit).forEach(t => skipped.push({ cond: t.label, why: t.days < 3 ? flMsg('ui.stab.n_test_dates', { n: t.days }, '{{n}} test dates') : firstOrder && !t.pos ? flMsg('ui.stab.nonpositive_value', null, 'a value ≤ 0') : flMsg('ui.stab.no_change', null, 'no change') }));
    const dir = fitted.length ? Math.sign(fitted[fitted.length - 1].fit.slope) : 0;
    const used = fitted.filter(t => Math.sign(t.fit.slope) === dir);
    fitted.filter(t => Math.sign(t.fit.slope) !== dir).forEach(t => skipped.push({ cond: t.label, why: flMsg('ui.stab.other_direction', null, 'changes the other way') }));
    const row = { fid, name, unit: data.unit || '', temps, used, skipped, dir, atC, spec: data.spec, order };
    // How straight each order's lines are at the temperatures used (mean R²), to compare the two.
    const both = used.filter(t => t.fitZ && t.fitF);
    if (both.length) row.r2 = { zero: both.reduce((a, t) => a + t.fitZ.r2, 0) / both.length, first: both.reduce((a, t) => a + t.fitF.r2, 0) / both.length };
    if (used.length < 2) { row.why = !(data.points || []).length ? flMsg('ui.stab.no_readings', null, 'no readings') : used.length ? flMsg('ui.stab.one_temp_rate', null, 'one temperature with a rate') : flMsg('ui.stab.no_temp_rate', null, 'no temperature with a rate'); rows.push(row); return; }
    const xs = used.map(t => 1 / (t.tC + 273.15)), ys = used.map(t => Math.log(Math.abs(t.fit.slope)));
    const arr = _stabOLS(xs, ys);
    if (!arr || !(arr.slope < 0)) { row.why = flMsg('ui.stab.rate_not_rising', null, 'the rate doesn’t rise with temperature'); rows.push(row); return; }
    const kAt = (c) => Math.exp(arr.intercept + arr.slope / (c + 273.15));
    row.fit = arr;
    row.eaKJ = -arr.slope * _STAB_R / 1000;
    row.q10 = kAt(atC + 10) / kAt(atC);
    row.kAt = kAt(atC);
    row.kAtC = kAt;
    row.exact = used.length === 2;
    // 95% CI on ln k at any temperature: each rate's own scatter carried through the fit (SE(ln k) = SE(k) / k), or,
    // with 3+ temperatures, the rates' scatter about the line when that is wider. Two temperatures still get a CI.
    const m = used.length, mx = xs.reduce((a, b) => a + b, 0) / m, sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
    const v = used.map(t => Math.max(1e-18, (t.fit.se / Math.abs(t.fit.slope)) ** 2));
    const tW = _stabT975(used.reduce((a, t) => a + t.fit.df, 0));
    const ssB = xs.reduce((a, x, i) => a + (ys[i] - (arr.intercept + arr.slope * x)) ** 2, 0);
    const tsB = m > 2 ? _stabT975(m - 2) * Math.sqrt(ssB / (m - 2)) : 0;
    const lnHalf = (c) => {
      const d = 1 / (c + 273.15) - mx;
      const lam = xs.map(x => 1 / m + d * (x - mx) / sxx);
      return Math.max(tW * Math.sqrt(lam.reduce((a, l, i) => a + l * l * v[i], 0)), tsB * Math.sqrt(1 / m + d * d / sxx));
    };
    row.kCI = (c) => { const h = lnHalf(c), k = kAt(c); return [k * Math.exp(-h), k * Math.exp(h)]; };
    [row.kLo, row.kHi] = row.kCI(atC);
    // Shelf life at atC: from the T₀ value (the first test date's mean, averaged over the temperatures used) to the spec
    // limit the change heads for, at the predicted rate; the CI from the rate's (a faster rate, a shorter life). First
    // order: ln(limit / T₀) ÷ k, and a fall toward a limit of 0 or below never gets there.
    const y0 = used.reduce((a, t) => a + t.y0, 0) / used.length;
    const limit = dir < 0 ? (data.spec && data.spec.min) : (data.spec && data.spec.max);
    row.y0 = y0; row.limit = limit;
    if (limit == null) row.slWhy = data.spec && (data.spec.min != null || data.spec.max != null) ? flMsg('ui.stab.no_bound_limit', { edge: dir < 0 ? flMsg('ui.stab.lower_word', null, 'lower') : flMsg('ui.stab.upper_word', null, 'upper') }, 'no {{edge}} limit') : flMsg('ui.viz.no_spec', null, "no spec");
    else if ((limit - y0) * dir <= 0) row.slWhy = flMsg('ui.stab.starts_outside_spec', null, 'starts outside spec');
    else if (firstOrder && !(limit > 0)) row.shelf = row.shelfLo = row.shelfHi = Infinity;
    else {
      const gap = firstOrder ? Math.abs(Math.log(limit / y0)) : Math.abs(limit - y0);
      row.shelf = gap / row.kAt; row.shelfLo = gap / row.kHi; row.shelfHi = gap / row.kLo;
    }
    // Real time, when atC was itself tested: its own projection, for comparison.
    const rt = temps.find(t => Math.abs(t.tC - atC) <= 1);
    if (rt) {
      const sl = _stabShelfLife(rt.points, data.spec, data.unit);
      const a = stabShelfLifeAssess(sl, null);
      row.realTime = a ? a.pointTotal : null;
      row.realTimeWhy = a ? null : (stabShelfLifeWhyNot(rt.points, data.spec, null) || flMsg('ui.stab.no_projection', null, 'no projection'));
    }
    const target = stabTargetShelfLife(_stabItemFormulaId(fid));
    row.target = target ? target.months : null;
    // As the shelf-life insight: marginal when the estimate meets the target and the CI's low end doesn't.
    if (row.shelf != null && row.target) row.verdict = row.shelf < row.target ? 'short' : row.shelfLo < row.target ? 'marginal' : 'meets';
    rows.push(row);
  });
  return rows;
}
function _stabRenderArrhenius(mount) {
  { const _gk = _stabGradedKind(); if (_gk) { mount.innerHTML = _stabGradedNoNumbersHtml(_gk, 'Arrhenius'); return; } }
  const atC = parseFloat(_stabPref('arrhenius', 'at')) || 25;
  const order = _stabArrOrder(), kSc = order === 'first' ? 100 : 1;   // first order plots k as % per month
  const rows = _stabArrRows(atC, order);
  const fitRows = rows.filter(r => r.fit);
  const notes = [];
  rows.filter(r => !r.fit).forEach(r => notes.push(`${esc(r.name)} <span style="color:var(--dk-faint, #94a3b8)">(${esc(r.why)})</span>`));
  const skippedHtml = rows.flatMap(r => (r.fit ? r.skipped : []).map(x => `${esc(r.name)} · ${esc(x.cond)} <span style="color:var(--dk-faint, #94a3b8)">(${esc(x.why)})</span>`));
  const notesHtml = (notes.length ? `<div>No fit for ${notes.join(' · ')}.</div>` : '')
    + (skippedHtml.length ? `<div>Not used: ${skippedHtml.join(' · ')}.</div>` : '');
  const foot = notesHtml ? `<div data-rpt-note style="font-size:11.5px;color:var(--dk-muted, #64748b);line-height:1.5;padding:8px 2px 0">${notesHtml}</div>` : '';
  if (!fitRows.length) {
    mount.innerHTML = `<div style="margin:auto;max-width:560px;text-align:center">
        <div style="color:var(--dk-faint, #94a3b8);font-size:12px;line-height:1.5">Arrhenius needs an item tested at two or more storage temperatures (such as 25 °C and 40 °C), each with 3+ test dates and the temperature in the condition’s name.</div>
        ${foot}</div>`;
    return;
  }
  const c = _stabAxisColors();
  const unit = fitRows.find(r => r.unit)?.unit || '';
  const logY = _stabPref('arrhenius', 'yScale') !== 'linear';
  const invT = _stabPref('arrhenius', 'xMode') !== 'c';
  const xOf = (tC) => invT ? 1000 / (tC + 273.15) : tC;
  const datasets = [];
  fitRows.forEach((r) => {
    const ii = _stabState.formulationIds.indexOf(r.fid);
    const col = _stabColor(ii < 0 ? 0 : ii);
    datasets.push({ label: r.name, type: 'scatter', showLine: false,
      data: r.used.map(t => ({ x: xOf(t.tC), y: Math.abs(t.fit.slope) * kSc, _t: t })),
      borderColor: col, backgroundColor: col, pointRadius: 5, pointHoverRadius: 7, _arr: r });
    const ends = [...r.used.map(t => t.tC), atC];
    const lo = Math.min(...ends), hi = Math.max(...ends);
    // Sampled, not two ends: on a linear Y or the °C axis the fit is a curve. The CI band widens away from the
    // temperatures tested.
    const temps = Array.from({ length: 25 }, (_, i) => 1 / (1 / (hi + 273.15) + i / 24 * (1 / (lo + 273.15) - 1 / (hi + 273.15))) - 273.15);
    datasets.push({ label: `${r.name} · fit`, type: 'line',
      data: temps.map(cc => ({ x: xOf(cc), y: r.kAtC(cc) * kSc })),
      borderColor: _stabAlpha(col, 0.6), borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0, fill: false });
    if (_stabPref('arrhenius', 'ciBand') !== false) {
      const ci = temps.map(cc => ({ x: xOf(cc), b: r.kCI(cc) }));
      datasets.push({ label: `${r.name} · CI`, type: 'line', data: ci.map(p => ({ x: p.x, y: p.b[1] * kSc })),
        borderColor: 'rgba(0,0,0,0)', pointRadius: 0, fill: '+1', backgroundColor: _stabAlpha(col, 0.12) });
      datasets.push({ label: `${r.name} · CI-low`, type: 'line', data: ci.map(p => ({ x: p.x, y: p.b[0] * kSc })),
        borderColor: 'rgba(0,0,0,0)', pointRadius: 0, fill: false });
    }
    datasets.push({ label: `${r.name} · predicted`, type: 'scatter', showLine: false,
      data: [{ x: xOf(atC), y: r.kAt * kSc }],
      borderColor: col, backgroundColor: flInk('#fff'), pointStyle: 'rectRot', pointRadius: 7, pointBorderWidth: 2, _pred: r });
  });
  const allTemps = [...new Set(fitRows.flatMap(r => [...r.used.map(t => t.tC), atC]))];
  const tMin = Math.min(...allTemps), tMax = Math.max(...allTemps);
  const TICK_C = invT ? [-20, 0, 5, 15, 25, 30, 35, 40, 45, 50, 55, 60, 70, 80] : Array.from({ length: 21 }, (_, i) => -20 + 5 * i);
  const fmtK = (k) => _stabFmtRate(k, order, unit);
  const ciLine = (txt) => `<div style="font-size:11px;color:var(--dk-faint, #94a3b8);font-weight:400;white-space:nowrap">95% CI ${txt}</div>`;
  // Mean R² of each order's lines at the temperatures used; the other order in amber when it is clearly straighter.
  const r2Line = (r) => {
    if (!r.r2) return '';
    const other = order === 'first' ? 'zero' : 'first', better = r.r2[other] - r.r2[order] >= 0.02;
    return `<div style="font-size:11px;color:var(--dk-faint, #94a3b8);white-space:nowrap" data-tip="Mean R² of the lines at each temperature: value (zero order) or ln value (first order) against months">R² ${order} ${r.r2[order].toFixed(2)} · <span style="${better ? 'color:var(--dk-amber-fg, #b45309);font-weight:600' : ''}">${other} ${r.r2[other].toFixed(2)}</span></div>`;
  };
  const NWS = ' style="white-space:nowrap"';
  const VERDICT = { meets: [flMsg('ui.stab.meets_word', null, "meets"), 'var(--dk-green-fg, #15803d)'], marginal: [flMsg('ui.stab.marginal_vs', null, "marginal vs"), 'var(--dk-amber-fg, #b45309)'], short: [flMsg('ui.stab.short_of', null, "short of"), 'var(--dk-red-fg, #dc2626)'] };
  const verdictHtml = (r) => {
    if (r.shelf == null) return `<span style="color:var(--dk-faint, #94a3b8)">${esc(r.slWhy || '—')}</span>`;
    const txt = _stabFmtShelf(r.shelf);
    const ci = r.shelfLo > 120 ? '' : ciLine(esc(_stabFmtMonthsRange(r.shelfLo, r.shelfHi)));
    if (!r.verdict) return `<strong${NWS}>${txt}</strong>${ci}`;
    const [word, color] = VERDICT[r.verdict];
    return `<strong${NWS}>${txt}</strong> <span style="color:${color};font-weight:600;white-space:nowrap">${word} ${_stabFmtMonths(r.target)}</span>${ci}`;
  };
  const TH = 'padding:7px 10px;font-size:10.5px;color:var(--dk-muted, #64748b);font-weight:600;text-transform:uppercase;letter-spacing:0.05em;border-bottom:2px solid var(--border);white-space:nowrap';
  const TD = 'padding:6px 10px;border-bottom:1px solid var(--dk-line-soft, #f1f5f9);font-variant-numeric:tabular-nums';
  const NW = ';white-space:nowrap';
  const atLbl = _stabFmtC(atC);
  const table = `<div class="fl-freeze fl-freeze-col" style="width:100%;margin-top:8px">
      <table class="fl-band" style="width:100%;border-collapse:collapse;font-size:12.5px">
        <thead><tr style="background:var(--dk-subtle, #f8fafc)">
          <th style="${TH};text-align:left">${({ formulation: 'Formula', sample: 'Sample', batch: 'Batch' })[_stabLevel()] || 'Item'}</th>
          <th style="${TH};text-align:left">Rates used</th>
          <th style="${TH};text-align:right" data-tip="Activation energy, from the slope of ln(rate) against 1/T">Ea</th>
          <th style="${TH};text-align:right" data-tip="How many times faster the change runs 10 °C warmer, at ${esc(atLbl)}">Q10</th>
          <th style="${TH};text-align:right" data-tip="Predicted from the fit, with its 95% confidence interval">Rate at ${esc(atLbl)}</th>
          <th style="${TH};text-align:left" data-tip="From the T₀ value to the spec limit the change heads for, at the predicted rate. Marginal: the estimate meets the target, the CI’s low end doesn’t">Shelf life at ${esc(atLbl)}</th>
          <th style="${TH};text-align:right" data-tip="The trend of the readings stored at ${esc(atLbl)} themselves, when there are any">Real time</th>
        </tr></thead>
        <tbody>${fitRows.map(r => `<tr data-ret-key="${esc('arr:' + r.name)}">
          <td style="${TD};font-weight:600">${esc(r.name)}</td>
          <td role="button" tabindex="0" onclick="_stabGoFrom('arrhenius','Arrhenius',this.parentElement.getAttribute('data-ret-key'),'trend')" onkeydown="if(event.key==='Enter')this.click()" data-tip="Open the trend these rates come from" class="stab-lk" style="${TD};font-size:11.5px;color:var(--dk-muted, #64748b);cursor:pointer">${r.used.map(t => `${esc(_stabFmtC(t.tC))}: ${esc(fmtK(Math.abs(t.fit.slope)))}`).join(' · ')}${r.exact ? ' <span data-tip="Two temperatures make an exact line: the 95% CI comes from each rate’s own scatter only" style="color:var(--dk-amber-fg, #b45309)">· 2 points</span>' : ` <span style="color:var(--dk-faint, #94a3b8)">· R² ${r.fit.r2.toFixed(2)}</span>`}${r2Line(r)}</td>
          <td style="${TD};text-align:right${NW}">${Number(r.eaKJ.toFixed(0))} kJ/mol</td>
          <td style="${TD};text-align:right">${r.q10.toFixed(1)}</td>
          <td style="${TD};text-align:right${NW}">${esc(fmtK(r.kAt))}${ciLine(`${esc(_stabFmt(r.kLo * kSc))}–${esc(_stabFmt(r.kHi * kSc))}`)}</td>
          <td style="${TD}">${verdictHtml(r)}</td>
          <td style="${TD};text-align:right">${r.realTime != null ? '~' + esc(_stabFmtMonths(r.realTime)) : r.realTimeWhy ? `<span style="color:var(--dk-faint, #94a3b8)" data-tip="${esc(r.realTimeWhy)}">none yet</span>` : '<span style="color:var(--dk-faint, #94a3b8)">not tested</span>'}</td>
        </tr>`).join('')}</tbody>
      </table>
    </div>`;
  mount.innerHTML = `<div style="display:flex;flex-direction:column;width:100%;min-height:0;flex:1">
      <div class="stab-arr-canvas" style="position:relative;min-height:320px;flex:1"><canvas id="stab-chart-canvas"></canvas></div>
      <div class="stab-ctl-axes" data-no-report data-viz-bar style="${_STAB_AXES_ROW}">${_stabArrAxesCtlHtml()}</div>
      ${table}
      ${foot}
    </div>`;
  const ctx = mount.querySelector('canvas').getContext('2d');
  // On 1/T, hot is on the LEFT; reversed, the warmest condition sits on the right like a temperature axis.
  const xLo = Math.min(xOf(tMax), xOf(tMin)), xHi = Math.max(xOf(tMax), xOf(tMin)), pad = (xHi - xLo) * 0.06 || (invT ? 0.05 : 2);
  _stabChart = new Chart(ctx, {
    type: 'scatter',
    data: { datasets },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: 'point', intersect: true },
      scales: {
        x: { type: 'linear', reverse: invT, min: xLo - pad, max: xHi + pad,
          title: { display: true, text: invT ? flMsg('ui.stab.temp_1t_scale', null, 'Storage temperature (on a 1/T scale)') : flMsg('ui.stab.storage_temp', null, 'Storage temperature'), color: c.text },
          afterBuildTicks: (sc) => { sc.ticks = TICK_C.map(cc => ({ value: xOf(cc), _c: cc })).filter(t => t.value >= sc.min && t.value <= sc.max); },
          ticks: { color: c.tick, autoSkip: false, maxRotation: 0, callback: (v) => `${Math.round(invT ? 1000 / v - 273.15 : v)} °C` },
          grid: { color: c.grid, display: _stabGridOn('arrhenius') } },
        y: { type: logY ? 'logarithmic' : 'linear', beginAtZero: !logY && !!_stabPref('arrhenius', 'yZero'),
          title: { display: true, text: `${_stabState.parameter}, ${order === 'first' ? flMsg('ui.stab.rate_const', null, 'rate constant (%/month)') : flMsg('ui.stab.rate_of_change', { unit: unit ? ` (${unit}/month)` : ' per month' }, 'rate of change{{unit}}')}${logY ? flMsg('ui.stab.log_scale_suffix', null, ', log scale') : ''}`, color: c.text },
          ticks: { color: c.tick, callback: (v) => { if (!logY) return _stabFmt(v); const l = Math.log10(v); return Math.abs(l - Math.round(l)) < 1e-9 || [2, 5].includes(Math.round(v / 10 ** Math.floor(l))) ? _stabFmt(v) : ''; } },
          grid: { color: c.grid, display: _stabGridOn('arrhenius') } },
      },
      plugins: {
        legend: { position: 'top', labels: { boxWidth: 12, color: c.text, font: { size: 11 }, filter: (it) => !/ · (fit|predicted|CI|CI-low)$/.test(it.text) } },
        tooltip: { filter: (cx) => !!(cx.dataset._arr || cx.dataset._pred),
          callbacks: { label: (cx) => {
            const d = cx.dataset, pt = d.data[cx.dataIndex];
            if (d._pred) return `${d._pred.name}: predicted ${fmtK(d._pred.kAt)} at ${atLbl} (95% CI ${_stabFmt(d._pred.kLo * kSc)}–${_stabFmt(d._pred.kHi * kSc)})`;
            return `${d.label} · ${pt._t.label}: ${fmtK(pt.y / kSc)} ${flMsg('ui.stab.r2_test_dates', { r2: pt._t.fit.r2.toFixed(2), n: pt._t.days }, '(R² {{r2}}, {{n}} test dates)')}`;
          } } },
      },
    },
  });
  _stabTrackChart();
}

// ---- Data helpers (parameter availability + filtering) -------------

// Union across the selection; `items` = how many selected items have it.
// Parameters every selected item shares sort first, so an overlay defaults to
// one that draws all of them.
function _stabAvailableParameters() {
  const counts = {}, items = {}, kinds = {};
  _stabState.formulationIds.forEach(fid => {
    const ps = _stabParamOptionsForItem(fid);
    ps.forEach(p => {
      counts[p.name] = (counts[p.name] || 0) + p.n; items[p.name] = (items[p.name] || 0) + 1;
      // Numeric anywhere wins: the numeric chart can draw it (12w).
      kinds[p.name] = (kinds[p.name] === 'numeric' || p.kind === 'numeric' || !p.kind) ? 'numeric' : (kinds[p.name] || p.kind);
    });
  });
  const all = _stabState.formulationIds.length;
  const graded = (n) => kinds[n] === 'ordinal' || kinds[n] === 'categorical';
  return Object.entries(counts)
    .sort((a, b) => (graded(a[0]) - graded(b[0])) || ((items[b[0]] === all) - (items[a[0]] === all)) || (b[1] - a[1]))
    .map(([name, n]) => ({ name, n, items: items[name], of: all, kind: kinds[name] || 'numeric' }));
}

// The current parameter's kind when it has no number (12w): 'ordinal' (a
// ranked scale, drawn as steps) or 'categorical' (text, a pass/fail strip);
// null for a numeric parameter.
function _stabGradedKind() {
  const p = _stabAvailableParameters().find(x => x.name === _stabState.parameter);
  return p && (p.kind === 'ordinal' || p.kind === 'categorical') ? p.kind : null;
}
// That parameter's graded points for one picked item, in the date window.
function _stabGradedRawForItem(id) {
  if (typeof _stabilityGradedForSamples !== 'function') return { kind: null, points: [], spec: null };
  const l = _stabLevel();
  const sids = l === 'sample' ? new Set([id])
    : l === 'batch' ? new Set((db.samples || []).filter(s => s.batchId === id).map(s => s.id))
    : new Set((db.samples || []).filter(s => s.formulationId === id).map(s => s.id));
  const raw = _stabilityGradedForSamples(sids, _stabState.parameter);
  if (raw && Array.isArray(raw.points)) raw.points = _stabWithStart(raw).points;
  // Storage condition on a pull, then T₀ shared by every arm (graded series are always split by condition).
  const condOf = _stabCondOfTestFn();
  const d = condOf && typeof flStabApplyStorageCondsGraded === 'function' ? flStabApplyStorageCondsGraded(raw, condOf) : raw;
  if (!d || !Array.isArray(d.points) || typeof flStabShareT0 !== 'function') return d;
  const points = flStabShareT0(d.points);
  return points === d.points ? d : { ...d, points };
}
function _stabGradedForItem(id) {
  const raw = _stabGradedRawForItem(id);
  return { ...raw, points: _stabInDateWindow(raw.points || []) };
}

// Does the current parameter draw anything for this item, in the date window?
function _stabItemPlots(id) {
  if (_stabGradedKind()) return (_stabGradedForItem(id).points || []).length > 0;
  return ((_stabFilteredDataFor(id) || {}).points || []).length > 0;
}
// The parameter for a FRESH entry (14i) — a pivot from a formula, batch, sample
// or project, not a pick made inside Stability. The last parameter used to
// carry over whenever the new item had it at all, so you could land on another
// task's text strip, or on a parameter only one of a project's formulas has
// (the rest drawing nothing). Keep it only when it's a number that draws for
// every item; else take the first that draws, in the dropdown's own order
// (numbers first, then the one most items share, then the most readings).
function _stabPickEntryParameter() {
  const params = _stabAvailableParameters();
  if (!params.length) { _stabState.parameter = ''; return; }
  const ids = _stabState.formulationIds || [];
  const saved = _stabState.parameter;
  const draws = (name, all) => {
    _stabState.parameter = name;
    try { return all ? ids.every(_stabItemPlots) : ids.some(_stabItemPlots); } catch (_) { return false; }
  };
  const cur = params.find(p => p.name === saved);
  if (cur && cur.kind === 'numeric' && draws(cur.name, true)) { _stabState.parameter = saved; return; }
  const best = params.find(p => draws(p.name, false)) || params[0];
  _stabState.parameter = best.name;
}
function _stabEnsureValidParameter() {
  const params = _stabAvailableParameters();
  if (!params.length) { _stabState.parameter = ''; return; }
  if (!params.find(p => p.name === _stabState.parameter)) {
    _stabState.parameter = params[0].name;
  }
}

// "6.5–7.5", "≥ 6.5", "≤ 4" for a {min, max} spec.
function _stabSpecRangeText(v) {
  if (!v) return '';
  if (v.min != null && v.max != null) return `${_stabFmt(v.min)}–${_stabFmt(v.max)}`;
  return v.min != null ? `≥ ${_stabFmt(v.min)}` : `≤ ${_stabFmt(v.max)}`;
}

// The date window applied to any dated points (numeric or graded).
function _stabInDateWindow(points) {
  return _stabFilteredDataFor(null, { points }).points;
}

function _stabFilteredDataFor(fid, _given) {
  const raw = _given || _stabDataForItem(fid, _stabState.parameter);
  const range = _stabDateRangeEff();
  if (range === 'all') return raw;
  if (range === 'custom') {
    // Inclusive, and compared as yyyy-mm-dd STRINGS. p.date is the UTC midnight
    // of the test day and the chart's labels are its toISOString().slice(0,10),
    // so a timestamp comparison against a LOCAL midnight dropped the window's
    // own first day west of Greenwich (measured in Central: a window opening on
    // 2025-06-01 started the chart at 2025-07-01).
    const from = _stabState.dateFrom || '';
    const to = _stabState.dateTo || '';
    const inR = p => {
      const d = p.date.toISOString().slice(0, 10);
      return (!from || d >= from) && (!to || d <= to);
    };
    return { ...raw, points: raw.points.filter(inR), ...(raw.texts ? { texts: raw.texts.filter(inR) } : {}) };
  }
  const now = Date.now();
  const cutoff = range === '30d' ? now - 30*86400000
               : range === '90d' ? now - 90*86400000
               : now - 365*86400000;
  return {
    ...raw,
    points: raw.points.filter(p => p.date.getTime() >= cutoff),
    ...(raw.texts ? { texts: raw.texts.filter(p => p.date.getTime() >= cutoff) } : {}),
  };
}

function _stabOLS(xs, ys) {
  if (xs.length !== ys.length || xs.length < 2) return null;
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0, ssTot = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
    ssTot += (ys[i] - my) ** 2;
  }
  if (den === 0) return null;
  const slope = num / den;
  const intercept = my - slope * mx;
  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    const pred = intercept + slope * xs[i];
    ssRes += (ys[i] - pred) ** 2;
  }
  const r2 = ssTot === 0 ? 1 : 1 - ssRes / ssTot;
  return { slope, intercept, r2 };
}

// Shelf-life estimate (ICH Q1E flavored): fit the parameter vs. ELAPSED time,
// then extrapolate to where it crosses the spec limit the trend is heading
// toward. Returns both the point-estimate crossing and the conservative
// crossing of the 95% confidence bound facing that limit (the ICH shelf life),
// as remaining time from the last observation. null when there's no spec on the
// relevant side, the trend is flat, or it's already out of spec.
const _STAB_MS_PER_MONTH = 30.4375 * 86400000;
// One-sided 95% Student t for df = n − 2: the ICH Q1E confidence bound (22t). Exact table to
// df 30 (3 decimals), then the Cornish–Fisher expansion (matches the table to ±0.001 from df 20)
// → 1.645. The old rough 2.5 / 2.1 / 1.96 sat nearer two-sided 95% values, so the bound was
// stricter than ICH (Clarifying 25 °C: 20.52 → 20.77 mo). mcp/tools/analytics.js keeps a copy;
// test/stability-ich-t.test.js holds them equal.
const _STAB_T95_TABLE = [null, 6.314, 2.920, 2.353, 2.132, 2.015, 1.943, 1.895, 1.860, 1.833, 1.812, 1.796, 1.782, 1.771, 1.761, 1.753, 1.746, 1.740, 1.734, 1.729, 1.725, 1.721, 1.717, 1.714, 1.711, 1.708, 1.706, 1.703, 1.701, 1.699, 1.697];
function _stabT95(df) {
  df = Math.floor(df);
  if (!(df >= 1)) return Infinity;
  if (df < _STAB_T95_TABLE.length) return _STAB_T95_TABLE[df];
  const z = 1.6448536;
  return z + (z ** 3 + z) / (4 * df) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df * df);
}
// Two-sided 95% Student t (t 0.975), for a confidence interval rather than a one-sided bound: the Arrhenius CI.
const _STAB_T975_TABLE = [null, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093, 2.086, 2.080, 2.074, 2.069, 2.064, 2.060, 2.056, 2.052, 2.048, 2.045, 2.042];
function _stabT975(df) {
  df = Math.floor(df);
  if (!(df >= 1)) return Infinity;
  if (df < _STAB_T975_TABLE.length) return _STAB_T975_TABLE[df];
  const z = 1.959964;
  return z + (z ** 3 + z) / (4 * df) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df * df);
}
// Standard error of an OLS slope; null with fewer than 3 points.
function _stabSlopeSE(xs, ys, fit) {
  const n = xs.length;
  if (!fit || n < 3) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const ssX = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  if (!(ssX > 0)) return null;
  let ssR = 0; xs.forEach((x, i) => { ssR += (ys[i] - (fit.intercept + fit.slope * x)) ** 2; });
  return Math.sqrt(ssR / (n - 2) / ssX);
}
// T₀ of some points: their study's day 0, else the first test.
function _stabT0(points) { return Math.min(...points.map(p => Math.min(p.date.getTime(), Number.isFinite(p.start) ? p.start : Infinity))); }
function _stabShelfLife(points, spec, unit) {
  if (!points || points.length < 3) return null;
  if (!spec || (spec.min == null && spec.max == null)) return null;
  const t0 = _stabT0(points);
  const xs = points.map(p => (p.date.getTime() - t0) / _STAB_MS_PER_MONTH);   // months
  const ys = points.map(p => p.value);
  const fit = _stabOLS(xs, ys);
  if (!fit || Math.abs(fit.slope) < 1e-9) return null;
  // Within noise: the fitted change over the study is under 3% of the spec range (or of the one limit). A 5 °C arm that
  // went 3900 → 3920 cP on a 2500–4000 range read "shelf life ~10 mo" (dogfood 17 Dec, round 10).
  const _span = (spec.min != null && spec.max != null) ? Math.abs(spec.max - spec.min) : Math.abs(spec.min != null ? spec.min : spec.max);
  if (_span > 0 && Math.abs(fit.slope * Math.max(...xs)) < 0.03 * _span) return null;
  // Heading toward the lower spec if decreasing, the upper spec if increasing.
  const limit = fit.slope < 0 ? spec.min : spec.max;
  if (limit == null) return null;   // trend moves away from the only spec present
  const edge = fit.slope < 0 ? 'lower' : 'upper';
  const lastX = Math.max(...xs);
  const tCross = (limit - fit.intercept) / fit.slope;           // months from T0
  const remaining = tCross - lastX;                             // months from last test
  // 95% confidence-bound crossing (conservative). SE(t) widens away from x̄.
  const n = xs.length, mx = xs.reduce((a, b) => a + b, 0) / n;
  const ssX = xs.reduce((a, b) => a + (b - mx) ** 2, 0);
  let ssR = 0; xs.forEach((x, i) => { const pr = fit.intercept + fit.slope * x; ssR += (ys[i] - pr) ** 2; });
  const sResid = Math.sqrt(ssR / Math.max(1, n - 2));
  const tcrit = _stabT95(n - 2);                                 // ICH Q1E one-sided 95%
  const boundSign = fit.slope < 0 ? -1 : 1;                     // bound facing the limit
  const bound = (tt) => fit.intercept + fit.slope * tt + boundSign * tcrit * sResid * Math.sqrt(1 / n + ((tt - mx) ** 2) / Math.max(1e-9, ssX));
  let ciRemaining = null;
  const HORIZON = lastX + 120;   // don't extrapolate past ~10 years
  for (let tt = lastX; tt <= HORIZON; tt += 0.25) {
    const crossed = fit.slope < 0 ? (bound(tt) <= limit) : (bound(tt) >= limit);
    if (crossed) { ciRemaining = tt - lastX; break; }
  }
  return {
    edge, limit, unit: unit || '', r2: fit.r2, slopePerMonth: fit.slope,
    remainingMonths: remaining, ciRemainingMonths: ciRemaining,
    elapsedMonths: lastX,                       // T₀ → last test
    doubtDays: points.filter(p => p.doubt || (p.readings || []).some(r => r && r.doubt)).map(p => p.day || ''),   // readings in doubt the fit stands on
    lastDate: points[points.length - 1].date,
  };
}

// ---- Shelf-life verdict: one rule for Insights, chart, Dashboard, reports ----
// Projections are judged against the product's TARGET shelf life (the claim it
// must last), measured from T₀ like the ICH shelf life itself:
//   short    — the trend line crosses spec before the target        → high
//   marginal — the trend clears the target, its 95% bound doesn't   → medium
//   meets    — both clear the target                               → info
// Without a target, fall back to time left from the last test (<3 mo high,
// <12 mo medium, else info). Nothing past the 5-year horizon is reported.
const _STAB_SL_HORIZON_MO = 60;
const _STAB_SL_MIN_R2 = 0.3;
function stabDefaultShelfLife() {
  const v = (typeof db !== 'undefined' && db) ? parseFloat(db.defaultShelfLifeMonths) : NaN;
  return (isFinite(v) && v > 0) ? v : null;
}
// Workspace default target — rides the settings blob for Pro like lotStrategy.
function setDefaultShelfLife(v) {
  if (typeof db === 'undefined' || !db) return;
  const n = parseFloat(v);
  db.defaultShelfLifeMonths = (isFinite(n) && n > 0) ? n : null;
  if (typeof saveDB === 'function') saveDB();
  // sync-exempt: workspace scalar, synced via the workspace_settings blob.
  try { if (window.__pro && typeof window.__pro.onSettingsChanged === 'function') window.__pro.onSettingsChanged(); } catch (_) {}
}
// The formula's own shelf life, else the workspace default.
function stabTargetShelfLife(formulaId) {
  const f = formulaId ? (db.formulations || []).find(x => x.id === formulaId) : null;
  const own = f ? parseFloat(f.shelfLifeMonths) : NaN;
  if (isFinite(own) && own > 0) return { months: own, source: 'formula' };
  const d = stabDefaultShelfLife();
  return d ? { months: d, source: 'workspace' } : null;
}
// OVERDUE: "time left" runs from the LAST TEST, so on older data the projected
// crossing can already be in the past — the study sample is probably out of
// spec by now and wants a re-test. That escalates to high, except under a
// "meets" verdict (the product only had to last to its target; a later
// crossing is expected), where it is flagged but stays info. `now` is
// injectable for tests.
function stabShelfLifeAssess(sl, target, now) {
  if (!sl || !(sl.r2 >= _STAB_SL_MIN_R2) || !(sl.remainingMonths > 0.05)) return null;
  const elapsed = sl.elapsedMonths || 0;
  const pointTotal = elapsed + sl.remainingMonths;
  const ciTotal = sl.ciRemainingMonths != null ? elapsed + sl.ciRemainingMonths : null;   // null: bound never crosses within 10 yr
  const crossMs = sl.lastDate ? sl.lastDate.getTime() + sl.remainingMonths * _STAB_MS_PER_MONTH : null;
  const nowMs = now != null ? +now : Date.now();
  const overdue = crossMs != null && crossMs < nowMs;
  const overdueMonths = overdue ? (nowMs - crossMs) / _STAB_MS_PER_MONTH : 0;
  const crossDate = crossMs != null ? new Date(crossMs).toISOString().slice(0, 10) : null;
  const T = target && target.months;
  const base = { pointTotal, ciTotal, crossDate, overdue, overdueMonths };
  if (T) {
    const verdict = pointTotal < T ? 'short' : (ciTotal != null && ciTotal < T) ? 'marginal' : 'meets';
    if (verdict === 'meets' && sl.remainingMonths > _STAB_SL_HORIZON_MO) return null;
    // Relaxed by design: a projection is not a measured failure, so it never
    // reaches high (0). High is reserved for a value actually out of spec.
    // Short / overdue → medium; marginal (only the 95% bound misses) → info.
    const level = (overdue && verdict !== 'meets') || verdict === 'short' ? 1 : 2;
    return { ...base, verdict, level, target: T, targetSource: target.source };
  }
  if (sl.remainingMonths > _STAB_SL_HORIZON_MO) return null;
  const level = (overdue || sl.remainingMonths < 3) ? 1 : 2;
  return { ...base, verdict: null, level, target: null, targetSource: null };
}
// "overdue — crossed ~2026-03-23 (5.9 mo ago), re-test" phrase, or ''.
function stabOverdueText(a) {
  return (a && a.overdue) ? flMsg('ui.stab.overdue_crossed', { day: a.crossDate, ago: _stabFmtMonths(a.overdueMonths) }, 'overdue — projected to have crossed spec ~{{day}} ({{ago}} ago), re-test') : '';
}
// Why a series gets NO projection (null when it does). Mirrors the gates above.
function stabShelfLifeWhyNot(points, spec, target) {
  if (!points || points.length < 3) return flMsg('ui.stab.fewer_3_dates', null, 'fewer than 3 test dates');
  if (!spec || (spec.min == null && spec.max == null)) return flMsg('ui.stab.no_spec_limits', null, 'no spec limits');
  const sl = _stabShelfLife(points, spec, '');
  if (!sl) {
    const t0 = Math.min(...points.map(p => p.date.getTime()));
    const fit = _stabOLS(points.map(p => (p.date.getTime() - t0) / _STAB_MS_PER_MONTH), points.map(p => p.value));
    if (!fit || Math.abs(fit.slope) < 1e-9) return flMsg('ui.stab.flat_trend', null, 'flat trend');
    const lim = fit.slope < 0 ? spec.min : spec.max;
    if (lim != null) return flMsg('ui.stab.within_noise', null, 'change within noise, under 3% of the spec range');   // the noise guard in _stabShelfLife
    return fit.slope < 0 ? flMsg('ui.stab.trending_down_no_lower', null, 'trending down, no lower limit') : flMsg('ui.stab.trending_up_no_upper', null, 'trending up, no upper limit');
  }
  if (!(sl.r2 >= _STAB_SL_MIN_R2)) {
    // Every reading in spec and no real trend is the good answer, not a failed fit (DF-1214b #5:
    // a stable shampoo read "trend too weak (R² 0.17)" and never said it was stable).
    const inSpec = points.every(p => Number.isFinite(p.value) && (spec.min == null || p.value >= spec.min) && (spec.max == null || p.value <= spec.max));
    if (inSpec) {
      const ts = points.map(p => p.date.getTime());
      return flMsg('ui.stab.stable_no_drift', { mo: _stabFmtMonths((Math.max(...ts) - Math.min(...ts)) / _STAB_MS_PER_MONTH) }, 'stable: in spec for {{mo}}, no drift to project');
    }
    return flMsg('ui.stab.trend_too_weak', { r2: Number.isFinite(sl.r2) ? sl.r2.toFixed(2) : '—' }, 'trend too weak (R² {{r2}})');
  }
  if (!(sl.remainingMonths > 0.05)) return flMsg('ui.stab.already_at_limit', null, 'the trend line is already at or past the limit');
  if (!stabShelfLifeAssess(sl, target)) return flMsg('ui.stab.cross_5y_out', null, 'crossing is more than 5 years out');
  return null;
}

// "8.3 mo" under 2 years, "1.4 yr" beyond — compact shelf-life duration.
function _stabFmtMonths(m) {
  if (m == null || !isFinite(m)) return '—';
  return m >= 24 ? (m / 12).toFixed(1) + ' yr' : m.toFixed(1) + ' mo';
}

// Standalone stability WATCH scan for the dashboard — independent of the
// Stability view's UI state. Sweeps every stability-eligible formulation ×
// parameter and flags two things: (a) a latest value already OUT OF SPEC, and
// (b) a real trend (R² ≥ 0.3) projected to cross a spec limit within a horizon
// (~2 yr default). Returns items ranked by urgency (OOS first, then soonest
// projected crossing). Pools across storage conditions — a compact summary, not
// the per-condition split the full Insights panel does. Guarded so it degrades
// to [] if any stability helper isn't loaded.
function _stabWatchScan(opts) {
  const out = [];
  if (typeof _stabilityFormulationOptions !== 'function' ||
      typeof _stabilityDataFor !== 'function' ||
      typeof _stabShelfLife !== 'function') return out;
  const only = opts && opts.formulaId;
  // A sweep (no formula named) leaves exploration runs out: DOE / screening
  // trends crossing specs are expected (12b). Asked about one formula, it answers.
  const skipExplore = !only && !(opts && opts.includeExploration) && typeof flIsExplorationFormula === 'function';
  _stabilityFormulationOptions().forEach(fo => {
    if (only && fo.id !== only) return;
    if (skipExplore && flIsExplorationFormula(fo.id)) return;
    const params = (typeof _stabilityParameterOptions === 'function') ? _stabilityParameterOptions(fo.id) : [];
    params.forEach(po => {
      const param = po.name;
      let data;
      try { data = _stabArmsData(_stabilityDataFor(fo.id, param), true); } catch (_) { return; }
      const allPts = (data && data.points) || [];
      // One watch row per run condition: "the latest value" and "the projected
      // crossing" belong to ONE arm. Interleaving an ambient and a 40 °C arm by
      // date made the latest value whichever arm was pulled last, and fitted
      // one trend through both.
      const byC = new Map();
      allPts.forEach(p => { const k = (p.cond || '').trim(); if (!byC.has(k)) byC.set(k, []); byC.get(k).push(p); });
      const conds = [...byC.keys()].sort();
      const tags = (typeof flCondTags === 'function') ? flCondTags(conds) : conds;
      conds.forEach((ck, ci) => {
      const pts = byC.get(ck);
      const fname = fo.name + (conds.length > 1 ? ' · ' + tags[ci] : '');
      // Out of spec counts from the second pull; a projection needs 3 dates (dogfooding 7 Dec).
      if (pts.length < 2) return;
      const _es = data.specVaries ? (data.latestSpec || { min: null, max: null }) : data.spec;
      if (_es.min == null && _es.max == null) return;   // no spec = nothing to breach
      const unit = data.unit ? ' ' + data.unit : '';
      const last = pts[pts.length - 1].value;
      // (a) Already out of spec (against the spec that reading was judged by)
      // — supersedes any projection for the series.
      let oos = null;
      if (_es.min != null && last < _es.min) oos = { edge: 'lower', limit: _es.min };
      else if (_es.max != null && last > _es.max) oos = { edge: 'upper', limit: _es.max };
      if (oos) {
        out.push({
          fid: fo.id, fname, cond: ck, param, unit, severity: 0, kind: 'oos',
          edge: oos.edge, limit: oos.limit, last,
          text: flMsg('ui.stab.oos_text', { last: _stabFmt(last) + unit, edge: oos.edge, limit: _stabFmt(oos.limit) + unit }, 'out of spec — {{last}} past {{edge}} limit {{limit}}'),
        });
        return;
      }
      // (b) Projected spec crossing, judged by the shared rule
      // (stabShelfLifeAssess): against the formula's target shelf life when
      // it has one, else by time left.
      if (pts.length < 3) return;
      const sl = _stabShelfLife(pts, data.spec, data.unit);
      const target = stabTargetShelfLife(fo.id);
      const a = stabShelfLifeAssess(sl, target);
      if (a) {
        const projDate = new Date(sl.lastDate.getTime() + sl.remainingMonths * _STAB_MS_PER_MONTH).toISOString().slice(0, 10);
        const vs = a.verdict === 'short' ? flMsg('ui.stab.vs_short', { mo: _stabFmtMonths(a.target) }, ' · short of {{mo}} target')
          : a.verdict === 'marginal' ? flMsg('ui.stab.vs_marginal', { mo: _stabFmtMonths(a.target) }, ' · marginal vs {{mo}} target')
          : a.verdict === 'meets' ? flMsg('ui.stab.vs_meets', { mo: _stabFmtMonths(a.target) }, ' · meets {{mo}} target') : '';
        const odTxt = a.overdue ? ` · OVERDUE: crossed ~${a.crossDate}, re-test` : '';
        out.push({
          fid: fo.id, fname, cond: ck, param, unit, severity: a.level, kind: 'projected', overdue: a.overdue, crossDate: a.crossDate,
          edge: sl.edge, limit: sl.limit, remainingMonths: sl.remainingMonths, projDate, r2: sl.r2,
          shelfLifeMonths: a.pointTotal, ci95Months: a.ciTotal, targetMonths: a.target, verdict: a.verdict,
          text: flMsg('ui.stab.shelf_life_text', { mo: _stabFmtMonths(a.pointTotal), edge: sl.edge, limit: _stabFmt(sl.limit) + unit, day: projDate, vs, odTxt }, 'shelf life ~{{mo}} ({{edge}} spec {{limit}} ~{{day}}){{vs}}{{odTxt}}'),
        });
      }
      });
    });
  });
  out.sort((a, b) => a.severity - b.severity || (a.remainingMonths ?? -1) - (b.remainingMonths ?? -1));
  return out;
}

function _stabMovingAvg(arr, k) {
  if (k <= 1) return arr;
  const out = arr.slice();
  for (let i = 0; i < arr.length; i++) {
    let sum = 0, cnt = 0;
    for (let j = Math.max(0, i - Math.floor(k / 2)); j <= Math.min(arr.length - 1, i + Math.floor(k / 2)); j++) {
      if (arr[j] != null) { sum += arr[j]; cnt++; }
    }
    out[i] = cnt ? sum / cnt : null;
  }
  return out;
}

// ---- Setters that fire side effects --------------------------------

function _stabSetParam(name) {
  _stabSpecForced = false;
  _stabDateForced = false;
  _stabCondPooled = false;
  _stabSet('parameter', name);
  // The banner and the Reduce dropdowns describe the parameter: redraw them
  // too (12y — they kept the previous parameter's note and options).
  _stabRefreshControls();
  _stabRenderChart();
  _stabRefreshInsights();
}

function _stabToggleCollapse(which) {
  const key = which + 'Collapsed';
  _stabState[key] = !_stabState[key];
  _stabPersist();
  _stabRefreshPage();
}

function _stabRefreshPage() {
  const root = document.getElementById('stability-workspace');
  if (root && root.parentNode) {
    root.outerHTML = _stabPageHtml();
    requestAnimationFrame(() => _stabMountViz());
  } else {
    renderStability();
  }
}

// ---- Picker resize (same pattern as Compare) -----------------------

function _stabResizeStart(e) {
  e.preventDefault();
  const picker = document.getElementById('stab-picker-card');
  if (!picker) return;
  const row = picker.parentElement;
  const rowWidth = row?.getBoundingClientRect().width || 0;
  const dragMax = Math.max(120, rowWidth - 20 - 120);
  const startX = e.clientX;
  const startW = _stabState.pickerWidth;
  const prevSel = document.body.style.userSelect;
  const prevCur = document.body.style.cursor;
  document.body.style.userSelect = 'none';
  document.body.style.cursor     = 'col-resize';
  const onMove = (e2) => {
    const newW = Math.max(60, Math.min(dragMax, startW + (e2.clientX - startX)));
    _stabState.pickerWidth = newW;
    picker.style.flex = `0 0 ${newW}px`;
  };
  const onUp = () => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    document.body.style.userSelect = prevSel;
    document.body.style.cursor = prevCur;
    _stabPersist();
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
}

// ---- Print header + Export -----------------------------------------

// The print header's time is set when printing, not drawn with the page: a time in the drawing made every redraw
// differ, so a teammate's unrelated change always redrew Stability (Jun, 9 Dec).
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('beforeprint', () => {
  const el = document.getElementById('stab-print-time');
  if (el) el.textContent = new Date().toLocaleString();
});
function _stabPrintHeaderHtml() {
  const forms = _stabState.formulationIds.map(fid => _stabItemName(fid)).join(' · ');
  return `
    <h1 style="font-size:22px;margin:0 0 6px 0;color:var(--dk-text, #0f172a)"><img class="emoji-icon-lg" src="icns-svg/menu-bar/sine-wave.svg?v=6b4bf12c00" alt=""> Stability &amp; Trends</h1>
    <div style="font-size:12px;color:var(--dk-text-3, #475569);line-height:1.6">
      <div><strong>Generated:</strong> <span id="stab-print-time"></span></div>
      <div><strong>Parameter:</strong> ${esc(_stabState.parameter || '—')} &nbsp;·&nbsp; <strong>Date range:</strong> ${esc(_stabDateRangeLabel())} &nbsp;·&nbsp; <strong>Smoothing:</strong> ${esc(_stabState.smoothing)}</div>
      <div><strong>Formulas:</strong> ${esc(forms)}</div>
      <div><strong>Overlays:</strong> ${[_stabSpecOn() && 'spec', _stabState.showControl && 'control', _stabState.showTrend && 'trend'].filter(Boolean).join(' + ') || 'none'}</div>
    </div>
    <hr style="margin:12px 0;border:0;border-top:1px solid #ccc">`;
}

// Branded report (Pro, 0205): the letterhead, the picks and settings, every insight, the chart and any table under it.
function _stabBrandedReport() {
  // Nothing picked: said before the gate, so no export is logged for it (dogfooding 26 Nov).
  if (!_stabState.formulationIds.length || !_stabState.parameter) { toast(flMsg('ui.stab.pick_item_param_exp', null, "Pick an item and a parameter first.")); return; }
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', flMsg('ui.stab.exp_report', null, 'a report of Stability'), { records: flRecordsByIds(_stabState.formulationIds), format: 'PDF report' })) return;   // what members can take out (0114); EX1
  if (typeof hasFeature === 'function' && !hasFeature('export.brandedReport')) { if (typeof proUpsell === 'function') proUpsell('export.brandedReport'); return; }
  flViewReportOpen(_stabReportArgs());
}
// What a Stability report or print holds: the picks and settings, the insights, the chart, its tables.
function _stabReportArgs() {
  const mount = document.getElementById('stab-viz-mount');
  const plotId = (typeof vizEngine !== 'undefined' && vizEngine.getState) ? vizEngine.getState().type : null;
  const plot = _STAB_CUSTOM_PLOTS.find(p => p.id === plotId) || null;
  // A chart goes in as an image, then its tables and notes; a plot drawn in HTML (Time points, Shelf life, Drift
  // table) goes in whole, bars, rows, summary and notes, as on screen.
  const canvasPlot = !!(mount && mount.querySelector('canvas'));
  const parts = mount ? [...mount.querySelectorAll('table, [data-rpt-note]')].map(t => flViewReportCloneHtml(t)).join('') : '';
  const body = _stabState.chartCollapsed || !mount ? '' : canvasPlot ? flViewReportChartHtml(mount)
    : flViewReportCloneHtml(mount.querySelector('.stab-tp, .stab-shelf') || mount.firstElementChild || mount);
  const cap = plot && typeof plot.caption === 'string' ? `<div style="font-size:11px;color:var(--dk-muted, #64748b);margin:0 0 6px">${esc(plot.caption)}</div>` : '';
  return {
    title: flMsg('ui.stab.report_title', null, "Stability Report"),
    subject: _stabState.parameter,
    records: flRecordsByIds(_stabState.formulationIds),
    meta: [
      [_stabItemNoun(true).replace(/^./, c => c.toUpperCase()), _stabState.formulationIds.map(fid => _stabItemName(fid)).join(' · ')],
      ['Parameter', _stabState.parameter],
      ['Plot', plot ? plot.label : ''],
      [flMsg('ui.stab.date_range', null, 'Date range'), String(_stabDateRangeLabel()).replace(/^all$/i, flMsg('ui.ta.all_dates', null, "All dates"))],
      // Overlays draw on the Trend, Control chart and Histogram only.
      ['Overlays', plot && !['trend', 'control', 'histogram'].includes(plot.id) ? ''
        : [_stabSpecOn() && 'spec', _stabState.showControl && 'control', _stabState.showTrend && 'trend'].filter(Boolean).join(' + ') || 'none'],
    ],
    sections: [
      { title: 'Insights', html: flViewReportInsightsHtml(_stabFoldFindings(_stabDetectInsights().filter(f => !f.note))) },
      { title: plot ? plot.label : 'Chart', html: body ? cap + body : '' },
      { title: 'Details', html: canvasPlot || _stabState.chartCollapsed ? parts : '' },
    ],
  };
}

function _stabExportPNG() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('image', flMsg('ui.stab.exp_image', null, 'a Stability image'), { records: flRecordsByIds(_stabState.formulationIds), format: 'PNG' })) return;   // what members can take out (0114); EX1
  // Chart image out = Pro (shared analyze.export gate, same as the viz panel's
  // PNG — see _vizChartOutGate). The chart, overlays and Print / PDF stay free.
  if (typeof hasFeature === 'function' && !hasFeature('analyze.export')) {
    if (typeof proUpsell === 'function') proUpsell('analyze.export');
    return;
  }
  if (typeof html2canvas !== 'function') { toast(flMsg('ui.stab.html2canvas_missing', null, 'html2canvas not loaded.')); return; }
  const target = document.getElementById('stability-workspace');
  if (!target) return;
  const dark = typeof _testDarkMode !== 'undefined' && _testDarkMode;
  html2canvas(target, {
    backgroundColor: dark ? flDk('#0f172a') : '#ffffff', scale: 2, useCORS: true,
    ignoreElements: (el) => el && el.matches && el.matches('#stab-picker-card, .test-compare-resizer, [data-stab-controls]'),
  }).then(c => flBrandCanvas(c, 2, dark ? flDk('#0f172a') : '#ffffff')).then(canvas => {
    canvas.toBlob(blob => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url;
      a.download = `stability-${(_stabState.parameter || 'chart').replace(/\W+/g,'-').toLowerCase()}-${flTodayIso()}.png`;
      document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
    }, 'image/png');
  });
}

function _stabExportPDF() {
  if (!_stabState.formulationIds.length || !_stabState.parameter) { toast(flMsg('ui.stab.pick_item_param_exp', null, "Pick an item and a parameter first.")); return; }
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', flMsg('ui.stab.exp_print', null, 'a print of Stability'), { records: flRecordsByIds(_stabState.formulationIds), format: 'print' })) return;   // what members can take out (0114); EX1
  // The branded report's content without the letterhead, from a hidden frame: the screen stays as it is (29 Nov).
  flPlainPrint(Object.assign(_stabReportArgs(), { title: 'Stability' }));
}

function _stabExportCSV() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a CSV of Stability', { records: flRecordsByIds(_stabState.formulationIds), format: 'CSV' })) return;   // what members can take out (0114); EX1
  // Data out = Pro (shared analyze.export gate, Jun 11-05); the chart stays free.
  if (typeof hasFeature === 'function' && !hasFeature('analyze.export')) {
    if (typeof proUpsell === 'function') proUpsell('analyze.export');
    return;
  }
  const param = _stabState.parameter;
  if (!param) { toast(flMsg('ui.stab.pick_param_first', null, 'Pick a parameter first.')); return; }
  // First column follows the picker level (it read "Formula" even for samples);
  // sample / batch rows also carry their parent formula, and every row its
  // storage condition + unit (25 °C vs 40 °C was only implied by report names).
  const lvl = _stabLevel();
  const noun = lvl === 'sample' ? 'Sample' : lvl === 'batch' ? 'Batch' : 'Formula';
  const parentFormula = (id) => {
    const fid = lvl === 'sample' ? ((db.samples || []).find(x => x.id === id) || {}).formulationId
      : lvl === 'batch' ? ((db.batches || []).find(x => x.id === id) || {}).formulationId : null;
    const f = fid ? (db.formulations || []).find(x => x.id === fid) : null;
    return f ? (f.name || f.uid || '') : '';
  };
  // A ranked scale / text parameter (13s): one row per test date and
  // condition with its grade or value, the readings behind it and pass/fail —
  // the export was header-only for these.
  const _gk = (typeof _stabGradedKind === 'function') ? _stabGradedKind() : null;
  const rows = _gk
    ? [[noun, ...(lvl === 'formulation' ? [] : [flMsg('ui.col.formula', null, "Formula")]), flMsg('ui.test.col_condition', null, "Condition"), flMsg('ui.col.date', null, "Date"), param, ...(_gk === 'ordinal' ? [flMsg('ui.stab.place_on_scale', null, 'Place on scale')] : []), flMsg('ui.tpl.readings', null, "Readings"), flMsg('ui.col.result', null, "Result")]]
    : [[noun, ...(lvl === 'formulation' ? [] : [flMsg('ui.col.formula', null, "Formula")]), flMsg('ui.test.col_condition', null, "Condition"), flMsg('ui.col.date', null, "Date"), param, flMsg('ui.col.unit', null, "Unit"), flMsg('ui.test.test_report_lc', null, "Test report")]];
  if (_gk) _stabState.formulationIds.forEach(fid => {
    const g = (typeof _stabGradedForItem === 'function') ? _stabGradedForItem(fid) : null;
    const parent = lvl === 'formulation' ? [] : [parentFormula(fid)];
    ((g && g.points) || []).forEach(p => rows.push([_stabItemName(fid), ...parent, p.cond || '', p.day, p.label,
      ...(_gk === 'ordinal' ? [Number.isFinite(p.rank) ? p.rank : ''] : []), (p.readings || []).map(r => r.label).join(' / '), p.pf || '']));
  });
  if (!_gk) _stabState.formulationIds.forEach(fid => {
    const fname = _stabItemName(fid);
    const data = _stabFilteredDataFor(fid);
    const parent = lvl === 'formulation' ? [] : [parentFormula(fid)];
    data.points.forEach(p => {
      rows.push([fname, ...parent, (p.cond || '').trim(), p.date.toISOString().slice(0,10), p.value, data.unit || '', (p.reportName || '') + (p.sharedT0 ? ' (shared T₀)' : '')]);
    });
  });
  // Shared csvCell: RFC 4180 quoting PLUS the formula-injection guard. A formula
  // name starting with = would otherwise execute when the export is opened.
  const esc = (typeof csvCell === 'function') ? csvCell : (v) => {
    if (v == null) return '';
    let s = String(v);
    // Formula-injection guard (see csvCell in js/utils.js). Quoting alone does
    // NOT protect — Excel strips the quotes, then evaluates the cell.
    if (/^[=+\-@\t\r\n]/.test(s)) s = "'" + s;
    if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  };
  const csv = rows.map(r => r.map(esc).join(',')).join('\r\n');
  const blob = new Blob(['\ufeff' + flTakeCsvMark() + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url;
  a.download = `stability-${param.replace(/\W+/g,'-').toLowerCase()}-${flTodayIso()}.csv`;
  document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}
