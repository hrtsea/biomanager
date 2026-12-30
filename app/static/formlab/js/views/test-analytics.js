var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// TEST ANALYTICS WORKSPACE — Tier 1 (Modes A · B · D)
// ============================================================
// A dedicated analysis surface for test reports. Three modes
// (Coverage Matrix, Parameter Rankings, Failure Analysis) sit
// behind a workspace-wide filter bar so the same cohort flows
// through every visualization without re-picking each time.
//
// Reuses, doesn't replace:
//   - Compare        — ad-hoc multi-record side-by-side
//   - Stability      — single-parameter time series + control charts
//   - DOE Matrix     — composition × measurement
//   - Dashboard      — at-a-glance widgets
// Workspace fills the "show me everything that's failing / which
// parameters have never been tested on which samples / which
// sample has the highest viscosity" gap none of the above own.
//
// Reuses from testing.js: _parseSpec, _evalPassFail, _passFailBadgeHtml,
//   _passFailRollupChip, _testRollupStatus. From utils.js: esc, shortDate.
// No new data model — pure derivation on db.testResults.
// ============================================================

// Workspace state. Persisted via LS_KEYS so the filters stick across
// reloads. Each filter is a permissive Set or value — empty/null means
// "no constraint." mode is the active tab ('coverage' | 'rankings' |
// 'failures').
let _taState = (function () {
  const fallback = {
    mode: 'coverage',
    dateFrom: '', dateTo: '',
    datePreset: '',           // '30' | '90' | '365': a rolling "Last…" window (both dates follow today)
    projectIds: [], formulationIds: [],
    labs: [], performers: [], panelIds: [],
    // Mode-specific selection state. Re-using one bag of state keeps
    // localStorage small and the filter bar re-render simple.
    coverageGrain: 'sample',
    cellAgg: 'latest',        // Coverage + Rankings cell: latest | mean | median | trend
    rankingsParam: '',
    rankingsGrain: 'sample',
    rankingsSort: 'value-desc',
    instrumentsParam: '',
    instrumentsBasis: 'auto',
    // Coverage order (14 Nov): rows A–Z | most tested, columns default | A–Z | most tested | custom (dragged);
    // covSort 'asc|<column>' sorts the rows by a column's values (__label, __tested, or a parameter); covOnly
    // keeps the rows tested for one parameter.
    covRowOrder: 'az', covColOrder: 'default', covColCustom: [], covSort: '', covOnly: '',
    // Σ Totals (14 Nov): the counts under the column heads, and an optional total row like Excel's
    // ('' off | count | pass | mean | median | min | max).
    covHeadCounts: true, covFoot: '',
  };
  try {
    const raw = localStorage.getItem('formlab_test_analytics_v1');
    if (!raw) return fallback;
    return { ...fallback, ...JSON.parse(raw) };
  } catch { return fallback; }
})();
// Settings follow a Pro user across devices through the per-user view-prefs sync, as Stability's chart settings do
// (14 Nov: a cleared browser lost the Coverage order, sort and totals for good). The filters and picks — dates,
// projects, formulas, panels, labs, people, the Rankings / Drift parameter, "only rows tested for" — describe the
// current analysis and name records, so they stay on this device (and reset on an account change, router.js).
const _TA_PREFS_KEY = 'formlab_ta_prefs';
const _TA_SYNC_FIELDS = ['mode', 'coverageGrain', 'cellAgg', 'rankingsGrain', 'rankingsSort', 'rankingsZoom', 'instrumentsBasis',
  'covRowOrder', 'covColOrder', 'covColCustom', 'covSort', 'covHeadCounts', 'covFoot'];
function _taPersist() {
  try { localStorage.setItem('formlab_test_analytics_v1', JSON.stringify(_taState)); } catch (_) {}
  try {
    const pick = {};
    _TA_SYNC_FIELDS.forEach(k => { if (_taState[k] !== undefined) pick[k] = _taState[k]; });
    if (typeof saveViewPref === 'function') saveViewPref(_TA_PREFS_KEY, JSON.stringify(pick));
  } catch (_) {}
}
// Overlay the synced settings (load + after a cloud pull). Only a value of the setting's own type is taken, as a
// saved view's (_taSvApply); a bad stored kind is caught later by its own reader (_taCovFootKind and the rest).
function _taApplySyncedPrefs() {
  let p = null;
  try { p = JSON.parse(localStorage.getItem(_TA_PREFS_KEY) || 'null'); } catch (_) {}
  if (!p || typeof p !== 'object' || Array.isArray(p)) return false;
  let changed = false;
  _TA_SYNC_FIELDS.forEach(k => {
    if (!Object.prototype.hasOwnProperty.call(p, k)) return;
    const cur = _taState[k], v = p[k];
    if (Array.isArray(cur) !== Array.isArray(v) || typeof cur !== typeof v) return;
    const next = Array.isArray(v) ? v.filter(x => typeof x === 'string') : v;
    if (JSON.stringify(next) !== JSON.stringify(cur)) { _taState[k] = next; changed = true; }
  });
  if (changed && !_taModeOk(_taState.mode)) _taState.mode = 'coverage';
  return changed;
}
// A function, not _TA_SV_MODES: that const is declared further down and is not ready when this runs at load.
function _taModeOk(m) { return ['coverage', 'rankings', 'failures', 'instruments'].includes(m); }
try { _taApplySyncedPrefs(); } catch (_) {}
// Local write only at load: pushing here could beat the first pull and overwrite the cloud copy.
try {
  if (typeof registerViewPrefRehydrator === 'function') registerViewPrefRehydrator(function () {
    if (!_taApplySyncedPrefs()) return;
    try { localStorage.setItem('formlab_test_analytics_v1', JSON.stringify(_taState)); } catch (_) {}
    if (typeof currentView !== 'undefined' && currentView === 'test-analytics' && typeof renderTestAnalytics === 'function') renderTestAnalytics();
  });
} catch (_) {}

// The filter state is ONE device-local key (formlab_test_analytics_v1), NOT
// namespaced by workspace — so signing in (or switching accounts) on the same
// browser carries the previous session's filters across. Harmless for view prefs
// (mode / grain / sort / dates), but the project / formula / panel selections,
// the lab / performer values, and the rankings / instrument PARAMETER reference
// entities that may not exist in the now-active workspace → "filters loaded" that
// silently match nothing. Drop any selection absent from the CURRENT db (a still-
// valid selection survives, so re-entering the same workspace keeps your filters).
// Called at the top of every renderTestAnalytics, after db is loaded.
function _taPruneStaleFilters() {
  const s = _taState;
  const sig = () => JSON.stringify([s.projectIds, s.formulationIds, s.panelIds, s.labs, s.performers, s.rankingsParam, s.instrumentsParam]);
  const before = sig();
  const has = (arr, key) => { const set = new Set((arr || []).map(x => x[key])); return set; };
  const projIds = has(db.projects, 'id'), formIds = has(db.formulations, 'id'), tmplIds = has(db.templates, 'id');
  const labs = new Set((db.testResults || []).map(t => t.lab).filter(Boolean));
  const perfs = new Set((db.testResults || []).map(t => t.performedBy).filter(Boolean));
  const params = new Set((db.testResults || []).flatMap(t => (t.measurements || []).map(m => (m.parameter || '').trim())).filter(Boolean));
  s.projectIds     = (s.projectIds || []).filter(id => projIds.has(id));
  s.formulationIds = (s.formulationIds || []).filter(id => formIds.has(id));
  s.panelIds       = (s.panelIds || []).filter(id => tmplIds.has(id));
  s.labs           = (s.labs || []).filter(v => labs.has(v));
  s.performers     = (s.performers || []).filter(v => perfs.has(v));
  if (s.rankingsParam && !params.has(s.rankingsParam)) s.rankingsParam = '';
  if (s.instrumentsParam && !params.has(s.instrumentsParam)) s.instrumentsParam = '';
  if (sig() !== before) _taPersist();
}

// ---- Saved views (js/saved-views.js; SV2) ----
// A view is the whole of _taState (the mode, its filters and the mode's own settings). Loading one takes only
// the keys Test Analytics has, in their types; then the usual prune drops whatever isn't in my data (someone
// else's projects, formulas, panels, labs, people, parameters), so nothing hidden from me shows.
const _TA_SV_MODES = { coverage: flMsg('ui.ta.mode_coverage', null, "Coverage"), rankings: flMsg('ui.ta.mode_rankings', null, "Rankings"), failures: flMsg('ui.ta.mode_failures', null, "Failures"), instruments: flMsg('ui.ta.mode_instruments', null, "Instruments") };
function _taSvApply(v) {
  const base = { mode: 'coverage', dateFrom: '', dateTo: '', datePreset: '', projectIds: [], formulationIds: [], labs: [], performers: [], panelIds: [],
    coverageGrain: 'sample', cellAgg: 'latest', rankingsParam: '', rankingsGrain: 'sample', rankingsSort: 'value-desc', rankingsZoom: false,
    instrumentsParam: '', instrumentsBasis: 'auto',
    covRowOrder: 'az', covColOrder: 'default', covColCustom: [], covSort: '', covOnly: '', covHeadCounts: true, covFoot: '' };
  const next = { ...base };
  Object.keys(base).forEach(k => {
    const a = base[k], b = v && v[k];
    if (b === undefined || Array.isArray(a) !== Array.isArray(b) || typeof a !== typeof b) return;
    next[k] = Array.isArray(b) ? b.filter(x => typeof x === 'string') : b;
  });
  if (!_TA_SV_MODES[next.mode]) next.mode = 'coverage';
  if (!['', '30', '90', '365'].includes(next.datePreset)) next.datePreset = '';
  ['dateFrom', 'dateTo'].forEach(k => { if (!/^\d{4}-\d{2}-\d{2}$/.test(next[k])) next[k] = ''; });
  Object.assign(_taState, next);
  _taPruneStaleFilters();
  _taPersist();
  if (typeof currentView !== 'undefined' && currentView === 'test-analytics') renderTestAnalytics(); else navigate('test-analytics');
}
if (typeof flSvRegister === 'function') flSvRegister('test-analytics', {
  label: flMsg("ui.page.test_analytics", null, "Test Analytics"), field: 'state',
  saveSub: flMsg('ui.ta.sv_save_sub', null, "Mode, filters and settings"),
  mine: () => { db.analyzeViews ||= {}; return (db.analyzeViews['test-analytics'] ||= []); },
  setMine: (list) => { db.analyzeViews ||= {}; db.analyzeViews['test-analytics'] = list; },
  capture: () => JSON.parse(JSON.stringify(_taState)),
  apply: (v) => _taSvApply(v),
  ids: (v) => [...(v.projectIds || []), ...(v.formulationIds || []), ...(v.panelIds || [])],
  sub: (v) => { const f = (v.projectIds || []).length + (v.formulationIds || []).length + (v.panelIds || []).length + (v.labs || []).length + (v.performers || []).length;
    return [_TA_SV_MODES[v.mode] || 'Coverage', v.mode === 'rankings' && v.rankingsParam, v.mode === 'instruments' && v.instrumentsParam, f ? `${flMsg('ui.ta.sv_filters', { n: f }, `${f} filter${f === 1 ? '' : 's'}`)}` : ''].filter(Boolean).join(' · '); },
  suggest: (v) => {
    const M = _TA_SV_MODES[v.mode] || 'Coverage';
    const proj = (v.projectIds || []).length === 1 ? flSvOpenProjectName(v.projectIds[0]) : '';   // never a restricted one's (SV3)
    const panel = (v.panelIds || []).length === 1 ? (((db.templates || []).find(t => t.id === v.panelIds[0]) || {}).name || '') : '';
    const param = v.mode === 'rankings' ? v.rankingsParam : v.mode === 'instruments' ? v.instrumentsParam : '';
    const win = v.datePreset ? flMsg('ui.ta.sv_last_days', { n: v.datePreset }, `last ${v.datePreset} days`) : '';
    const out = [];
    if (param) out.push(`${param} ${M.toLowerCase()}${proj ? ` — ${proj}` : ''}`);
    if (proj) out.push(`${proj} — ${M.toLowerCase()}`);
    if (panel) out.push(`${panel} ${M.toLowerCase()}`);
    if (win) out.push(`${M}, ${win}`);
    if (v.labs && v.labs.length === 1) out.push(`${M} — ${v.labs[0]}`);
    // The mode's own settings: "Sample coverage", "pH rankings by batch", "Coverage — mean of each day".
    const G = { formulation: flMsg('ui.col.formula', null, "Formula"), batch: flMsg('ui.col.batch', null, "Batch"), sample: flMsg('ui.col.sample', null, "Sample") };
    const grain = v.mode === 'coverage' ? G[v.coverageGrain] : v.mode === 'rankings' ? G[v.rankingsGrain] : '';
    if (grain && v.mode === 'coverage') out.push(`${flMsg('ui.ta.sv_grain_coverage', { grain }, `${grain} coverage`)}${proj ? ` — ${proj}` : ''}`);
    if (grain && param && v.mode === 'rankings') out.push(flMsg('ui.ta.sv_rankings_by', { param, grain: grain.toLowerCase() }, `${param} rankings by ${grain.toLowerCase()}`));
    const agg = { mean: flMsg('ui.ta.sv_agg_mean', null, "mean of each day"), median: flMsg('ui.ta.sv_agg_median', null, "median of each day"), trend: flMsg('ui.ta.sv_agg_trend', null, "trend") }[v.cellAgg];
    if (agg && (v.mode === 'coverage' || v.mode === 'rankings')) out.push(`${M} — ${agg}`);
    out.push(M);
    return out;
  },
  summary: (v) => {
    const n = (k, one) => { const c = (v[k] || []).length; return c ? `${c} ${one}${c === 1 ? '' : 's'}` : ''; };
    const f = [n('projectIds', 'project'), n('formulationIds', 'formula'), n('panelIds', 'panel'), n('labs', 'lab'), n('performers', 'person')].filter(Boolean);
    const win = v.datePreset ? flMsg('ui.ta.sv_last_days_cap', { n: v.datePreset }, `Last ${v.datePreset} days`) : (v.dateFrom || v.dateTo) ? flMsg('ui.ta.date_range', { from: v.dateFrom || '…', to: v.dateTo || '…' }, `${v.dateFrom || '…'} to ${v.dateTo || '…'}`) : flMsg('ui.ta.all_dates', null, "All dates");
    return [[flMsg('ui.ta.sv_mode_label', null, "Mode"), _TA_SV_MODES[v.mode] || flMsg("ui.ta.mode_coverage", null, "Coverage")], [flMsg('ui.tcmp.filters', null, "Filters"), f.length ? f.join(' · ') : flMsg('ui.common.none', null, "None")], [flMsg('ui.stab.dates_word', null, "Dates"), win]];
  },
});

// ============================================================
// MAIN RENDER
// ============================================================
// "Ask AI" button for Test Analytics — Pro-gated (ai.analysis), mode-aware.
function _taAskAiBtnHtml() {
  if (typeof hasFeature === 'function' && !hasFeature('ai.analysis')) {
    return `<button class="btn btn-ai btn-sm" onclick="proUpsell('ai.analysis')" data-tip="${flMsg('ui.ta.ai_pro_tip', null, "AI summary of this analysis is a Pro feature")}">${flMsg('ui.ai.ask', null, "Ask AI")} <span class="fl-pro" aria-hidden="true"></span></button>`;
  }
  return `<button class="btn btn-ai btn-sm" onclick="taAskAI()" aria-label="${flMsg('ui.ai.ask', null, "Ask AI")}" data-tip="${flMsg('ui.ai.ask', null, "Ask AI")}">✦<span class="tb-cta-label">&nbsp;${flMsg('ui.ai.ask', null, "Ask AI")}</span></button>`;
}

// Summarise the current Test-Analytics mode (coverage / rankings / failures)
// over the in-scope cohort with the AI assistant.
function taAskAI() {
  if (typeof hasFeature === 'function' && !hasFeature('ai.analysis')) { if (typeof proUpsell === 'function') proUpsell('ai.analysis'); return; }
  const tests = (typeof _taResolveTests === 'function') ? _taResolveTests() : [];
  if (tests.length < 2) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.test-analytics.message.toast.68b5a5dfb6", { defaultValue: "Not enough test reports in scope to ask AI." }) : ('Not enough test reports in scope to ask AI.'))); return; }
  if (typeof getGeminiKey === 'function' && !getGeminiKey()) {
    if (typeof promptGeminiKey === 'function') promptGeminiKey();
    else if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.test-analytics.message.toast.52605d2f61", { defaultValue: "Set an AI key first. Open the AI assistant and click the settings icon." }) : ('Set an AI key first. Open the AI assistant and click the settings icon.')));
    return;
  }
  const mode = _taState.mode || 'coverage';
  const projNames = (_taState.projectIds || []).map(id => (db.projects || []).find(p => p.id === id)?.name).filter(Boolean);
  const panelNames = (_taState.panelIds || []).map(id => (db.templates || []).find(t => t.id === id)?.name).filter(Boolean);
  const bits = [];
  if (projNames.length) bits.push('project(s) ' + projNames.join(', '));
  if (panelNames.length) bits.push('panel(s) ' + panelNames.join(', '));
  const scope = bits.length ? ` (filtered to ${bits.join('; ')})` : '';
  let ask;
  if (mode === 'coverage') ask = `summarize testing COVERAGE across ${tests.length} test reports${scope} at the ${_taState.coverageGrain || 'sample'} level — which samples / batches / formulas are under-tested or untested, and where the biggest gaps are.`;
  else if (mode === 'rankings') ask = `summarize the RANKING of "${_taState.rankingsParam || 'the selected parameter'}" across ${tests.length} test reports${scope} — the highest and lowest values and which are out of spec.`;
  else if (mode === 'instruments') ask = `summarize how the instruments agree on "${_taState.instrumentsParam || 'the selected parameter'}" across ${tests.length} test reports${scope} — bias between units, drift within each unit, and any instrument worth recalibrating.`;
  else ask = `summarize where test FAILURES concentrate across ${tests.length} test reports${scope} — which parameters have the highest failure RATE (failing ÷ all readings; rates on fewer than ${_TA_FAIL_MIN_N} readings are low-n and tentative) and on which samples / formulas, and the worst offenders.`;
  const modeLabel = { coverage: 'Coverage Matrix', rankings: 'Parameter Rankings', failures: 'Failure Analysis', instruments: 'Instrument Drift' }[mode] || mode;
  const prompt = `In TTLab's Test Analytics (${modeLabel}), ${ask} Start from the Current screen section, look up test reports as needed, and keep it concise.`;
  if (typeof openAiDrawer === 'function') openAiDrawer();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const inp = document.getElementById('gemini-input');
    if (!inp) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.test-analytics.message.toast.9845798725", { defaultValue: "AI assistant unavailable." }) : ('AI assistant unavailable.'))); return; }
    inp.value = prompt;
    if (typeof handleGeminiSearch === 'function') handleGeminiSearch();
  }));
}

// The test reports in scope (the filter bar's cohort) as uids — what the
// "Open N reports" top-bar button hands to the Test Reports list.
function _taScopeUids() {
  return ((typeof _taResolveTests === 'function') ? _taResolveTests() : []).map(t => t && t.uid).filter(Boolean);
}
// Open in ▾ (the same first menu as every Analyze bar): the reports in scope, with their count.
function _taOpenReportsBtnHtml() {
  const n = _taScopeUids().length;
  const lockSc = typeof hasFeature === 'function' && !hasFeature('tests.specAnalyze');
  return flOpenInHtml('ta-open-dd', flMenuItemHtml({ onclick: '_taOpenReports()', label: flMsg('ui.rpt.col_test_reports', null, "Test reports"), tag: `<span id="ta-open-reports-n">${n || ''}</span>`,
    sub: n ? flMsg('ui.ta.open_sub', null, "The reports in scope, in the Test Reports list") : flMsg('ui.ta.open_none', null, "No test reports match the filters") })
    + (typeof scForAnalyze === 'function' ? flMenuItemHtml({ onclick: 'openSpecChangeModal(scForTestAnalytics())', label: flMsg('ui.test.change_spec', null, "Change spec…"), sep: true,
      pro: lockSc ? flMsg('ui.ta.sc_pro', null, "Change spec from Analyze is a Pro feature") : false, sub: flMsg('ui.ta.sc_sub', null, "On the reports in scope, for the parameter on screen") }) : ''),
    flMsg('ui.ta.open_aria', null, "The reports in scope, in the Test Reports list, or a spec to change on them"));
}
// Change spec (Pro, design §3): the reports in scope; the parameter on screen (Rankings / Instruments), or on
// Failure Analysis the parameter failing most.
function scForTestAnalytics() {
  const tests = _taResolveTests();
  const mode = _taState.mode;
  let param = mode === 'rankings' ? _taState.rankingsParam : mode === 'instruments' ? _taState.instrumentsParam : '';
  if (!param && mode === 'failures') { const top = _taFailParamRows(_taFlattenMeasurements(tests))[0]; param = top ? top.param : ''; }
  return scForAnalyze(tests.map(t => t.id), param);
}
function _taOpenReports() {
  const uids = _taScopeUids();
  if (!uids.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.test-analytics.message.toast.62507c588c", { defaultValue: "No test reports match the current filters." }) : ('No test reports match the current filters.'))); return; }
  if (typeof openRecordsInList === 'function') openRecordsInList('test', uids);
  else navigate('testing');
}
function _taRefreshOpenBtn() {
  const b = document.getElementById('ta-open-reports-n'); if (!b) return;
  b.textContent = String(_taScopeUids().length || '');
}
// Print / PDF of the mode as it stands, with the filters: the branded report's cleaned copy without the letterhead,
// printed from a hidden frame (flPlainPrint), so the screen stays as it is.
function _taExportPDF() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a print of Test Analytics', { records: _taResolveTests(), format: 'print' })) return;   // what members can take out (0114); EX1
  const body = document.getElementById('ta-mode-body');
  if (!body) return;
  const mode = _taState.mode || 'coverage';
  const scope = document.getElementById('ta-scope-count');
  flPlainPrint({
    title: flMsg("ui.page.test_analytics", null, "Test Analytics"),
    subject: _TA_MODE_LABEL[mode] || mode,
    meta: [
      [flMsg('ui.find.scope_label', null, "Scope"), scope ? scope.textContent.trim() : ''],
      [flMsg('ui.tcmp.filters', null, "Filters"), _taFilterSummaryText()],
    ],
    html: flViewReportCloneHtml(body),
    records: _taResolveTests(),
  });
}

// Branded report (Pro, 0205): the letterhead, the filters, and the mode as it stands (its tables and charts).
const _TA_MODE_LABEL = { coverage: flMsg("ui.ta.tab_coverage", null, "Coverage Matrix"), rankings: flMsg('ui.ta.tab_rankings', null, "Parameter Rankings"), failures: flMsg('ui.ta.tab_failures', null, "Failure Analysis"), instruments: flMsg('ui.ta.tab_instruments', null, "Instrument Drift") };
function _taBrandedReport() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a report of Test Analytics', { records: _taResolveTests(), format: 'PDF report' })) return;   // what members can take out (0114); EX1
  if (typeof hasFeature === 'function' && !hasFeature('export.brandedReport')) { if (typeof proUpsell === 'function') proUpsell('export.brandedReport'); return; }
  const body = document.getElementById('ta-mode-body');
  if (!body) return;
  const mode = _taState.mode || 'coverage';
  const scope = document.getElementById('ta-scope-count');
  flViewReportOpen({
    title: flMsg('ui.ta.report_title', null, "Test Analytics Report"),
    subject: _TA_MODE_LABEL[mode] || mode,
    meta: [
      [flMsg('ui.find.scope_label', null, "Scope"), scope ? scope.textContent.trim() : ''],
      [flMsg('ui.tcmp.filters', null, "Filters"), _taFilterSummaryText()],
    ],
    sections: [{ title: _TA_MODE_LABEL[mode] || '', html: flViewReportCloneHtml(body) }],
  });
}
// The filters as one line, from the state: dates, then each picker's names.
function _taFilterSummaryText() {
  const st = _taState, bits = [];
  if (st.datePreset) bits.push(flMsg("ui.ta.sv_last_days_cap", { n: st.datePreset }, `Last ${st.datePreset} days`));
  else if (st.dateFrom || st.dateTo) bits.push(flMsg('ui.ta.date_range', { from: st.dateFrom || '…', to: st.dateTo || '…' }, `${st.dateFrom || '…'} to ${st.dateTo || '…'}`));
  const names = (list, coll) => (list || []).map(id => ((db[coll] || []).find(x => x.id === id) || {}).name).filter(Boolean);
  const add = (label, arr) => { if (arr && arr.length) bits.push(label + ': ' + arr.join(', ')); };
  add(flMsg('ui.dash.fold.projects', null, "Projects"), names(st.projectIds, 'projects'));
  add(flMsg('ui.col.formulas', null, "Formulas"), names(st.formulationIds, 'formulations'));
  add(flMsg('ui.rpt.col_panels', null, "Panels"), names(st.panelIds, 'templates'));
  add(flMsg('ui.ta.labs', null, "Labs"), st.labs);
  add(flMsg('ui.test.performed_by', null, "Performed by"), st.performers);
  return bits.join(' · ') || 'None';
}

function renderTestAnalytics() {
  document.getElementById('page-title').textContent = flMsg('ui.page.test_analytics', null, 'Test Analytics');
  _taApplyDatePreset();   // a rolling "Last…" range: both boxes show today's window
  // Drop any filter selection that belongs to a DIFFERENT workspace (state is a
  // single un-namespaced key, so it survives a sign-in / account switch).
  _taPruneStaleFilters();
  // Export button — mode-aware CSV. Single format so no dropdown needed;
  // each mode dumps the data the user is actually staring at right now.
  // Export is Pro (shared analyze.export gate) — Free sees a lock pill and, on
  // click, the upsell (the button never silently no-ops). The analysis itself
  // stays free.
  const _exportLocked = (typeof hasFeature === 'function') && !hasFeature('analyze.export');
  document.getElementById('topbar-actions').innerHTML = `
    ${_taOpenReportsBtnHtml()}
    ${typeof flSvTriggerHtml === 'function' ? flSvTriggerHtml('test-analytics', { tip: flMsg('ui.ta.sv_tip', null, "Save this mode and its filters under a name, load one, or share it with the workspace") }) : ''}
    ${flMenuTriggerHtml('ta-export-dd', flMsg('ui.find.export', null, "Export"), '', '<img class="dl-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt="">')}
    <div id="ta-export-dd" class="fl-menu tc-dropdown">
      ${flMenuItemHtml({ onclick: '_taExportCSV()', icon: '<img class="emoji-icon-sm" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt=""> ', label: flMsg('ui.toolbar.csv', null, "CSV"), pro: _exportLocked ? flMsg('ui.ta.export_csv_pro', null, "CSV export is a Pro feature. The analysis is free") : false })}
      ${flMenuItemHtml({ onclick: '_taBrandedReport()', icon: '<img class="emoji-icon-sm" src="icns-svg/actions/report.svg?v=2a4ccf44a0" alt=""> ', label: flMsg('ui.stab.branded_report', null, "Branded report"), tag: 'PDF', sep: true, pro: (typeof hasFeature === 'function' && !hasFeature('export.brandedReport')) ? flMsg('ui.ta.export_report_pro', null, "A branded report is a Pro feature. Print / PDF is free") : false, sub: flMsg('ui.ta.export_sub', null, "Your logo, the filters and this mode") })}
      ${flMenuItemHtml({ onclick: '_taExportPDF()', icon: '<img class="emoji-icon-sm" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> ', label: flMsg('ui.ppiv.print_btn', null, "Print / PDF"), sep: true })}
    </div>
    ${_taAskAiBtnHtml()}`;
  // Same order as every Analyze bar: Open in, Views, Export, then Ask AI last.
  // Restore-mode hook for goBack() from _taSetMode-pushed history.
  if (typeof _currentParams === 'object' && _currentParams && _currentParams._restoreTaMode) {
    _taState.mode = _currentParams._restoreTaMode;
    delete _currentParams._restoreTaMode;
    _taPersist();
  }
  const mode = _taState.mode || 'coverage';
  const tests = _taResolveTests();
  document.getElementById('content').innerHTML = `
    ${_taFilterBarHtml()}
    <div class="card" style="margin-top:14px">
      <div class="card-header" style="padding:8px 14px;display:flex;gap:6px;align-items:center;flex-wrap:wrap">
        ${_taTabBarHtml(mode)}
        <span id="ta-mode-stat" style="margin-left:auto;display:inline-flex;align-items:center"></span>
        <span id="ta-scope-count" style="font-size:11.5px;color:var(--text-muted)">${flMsg('ui.ta.in_scope', { n: tests.length }, `${tests.length} test report${tests.length === 1 ? '' : 's'} in scope`)}</span>
      </div>
      <div class="card-body" id="ta-mode-body" style="padding:14px 16px">
        ${_taRenderModeBody(mode, tests)}
      </div>
    </div>
  `;
  _taPlaceModeStat();
  _taCovWatch();
  _taCovFit();
}
// A mode's one-line summary ("9% covered ⓘ") sits in the tab row beside the scope count, not on a row of its own
// (Jun, 14 Nov). The mode body carries it as a print-only line, so a printout keeps it.
function _taPlaceModeStat() {
  const slot = document.getElementById('ta-mode-stat');
  if (!slot) return;
  const src = document.querySelector('#ta-mode-body [data-ta-stat]');
  slot.innerHTML = '';
  if (!src) return;
  const c = src.cloneNode(true);
  c.classList.remove('print-only'); c.removeAttribute('data-ta-stat');
  const dot = document.createElement('span');
  dot.style.cssText = 'margin:0 6px;font-size:11.5px;color:var(--text-muted)'; dot.textContent = '·';
  slot.append(c, dot);
}

// The coverage matrix fills the window below it (Jun, 28 Oct): it was 560px whatever the window. Its top moves with
// the intro, the filter bar wrapping and the window width, so it is measured, not a fixed offset; 320px at least.
// The inline max-height is the first paint. The intro and filter bar are watched, so opening one refits.
const _TA_COV_BOTTOM = 24;   // #content's bottom padding
let _taCovRO = null;
function _taCovFit() {
  const b = document.getElementById('ta-cov-scroll');
  if (!b || !b.isConnected) return;
  b.style.maxHeight = Math.max(320, Math.floor(window.innerHeight - b.getBoundingClientRect().top - _TA_COV_BOTTOM)) + 'px';
}
function _taCovWatch() {
  const c = document.getElementById('content');
  if (!c || typeof ResizeObserver === 'undefined') return;
  if (_taCovRO) _taCovRO.disconnect();
  _taCovRO = new ResizeObserver(() => _taCovFit());
  [...c.children].forEach(el => { if (!el.querySelector('#ta-mode-body')) _taCovRO.observe(el); });
}
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('resize', () => _taCovFit());

function _taRenderModeBody(mode, tests) {
  if (!tests.length) {
    return `<div style="padding:30px 20px;text-align:center;color:var(--text-muted);font-size:13px;line-height:1.6">
      ${flMsg('ui.ta.empty_cohort', null, "No test reports match the current filter set. Widen the workspace filters above — clear a date range, drop a project picker, or pick \"All\" for the panel filter — and the modes below will populate.")}
    </div>`;
  }
  if (mode === 'coverage') return _taRenderCoverage(tests);
  if (mode === 'rankings') return _taRenderRankings(tests);
  if (mode === 'failures') return _taRenderFailures(tests);
  if (mode === 'instruments') return _taRenderInstruments(tests);
  return '';
}

// About these views: an ⓘ beside ✦ Explain, its text in the tip. It had a full-width row of its own above the
// filters (Jun, 14 Nov: "always takes a whole row"); each mode's ✦ Explain has the detail.
function _taIntroHtml() {
  const about = {
    title: flMsg('ui.ta.about_title', null, "About these views"),   // the page title already says Test Analytics (52d)
    body: flMsg('ui.ta.about_body', null, `Across many tests: <strong>Coverage Matrix</strong> (what\u2019s untested), <strong>Parameter Rankings</strong> (top and out of spec), <strong>Failure Analysis</strong> (where failures cluster), <strong>Instrument Drift</strong> (do instruments agree).`),
  };
  const tip = about.body.replace(/<[^>]+>/g, '');
  return `<button type="button" class="btn btn-info-subtle" data-no-report aria-label="${about.title}" data-tip="${esc(tip)}"><span class="fl-info" aria-hidden="true"></span></button>`;
}

// ============================================================
// WORKSPACE FILTERS
// ============================================================
// A kept "Last…" preset rolls: both dates are worked out from today each time.
function _taApplyDatePreset() {
  const r = (typeof flDateRangeFromPreset === 'function') ? flDateRangeFromPreset(_taState.datePreset) : null;
  if (r) { _taState.dateFrom = r.from; _taState.dateTo = r.to; }
}
function _taResolveTests() {
  _taApplyDatePreset();
  const all = db.testResults || [];
  const dateFrom = (_taState.dateFrom || '').trim();
  const dateTo   = (_taState.dateTo || '').trim();
  const projects = new Set(_taState.projectIds || []);
  const formulas = new Set(_taState.formulationIds || []);
  const labs     = new Set(_taState.labs || []);
  const perfs    = new Set(_taState.performers || []);
  const panels   = new Set(_taState.panelIds || []);
  return all.filter(t => {
    const d = (t.testDate || '').slice(0, 10);
    if (dateFrom && d && d < dateFrom) return false;
    if (dateTo   && d && d > dateTo)   return false;
    if (panels.size && !panels.has(t.templateId)) return false;
    if (labs.size   && !labs.has(t.lab))         return false;
    if (perfs.size  && !perfs.has(t.performedBy)) return false;
    // Project / formulation resolution: look at the sample's formulation.
    if (projects.size || formulas.size) {
      const samp = (db.samples || []).find(s => s.id === t.sampleId);
      const f = samp ? (db.formulations || []).find(x => x.id === samp.formulationId) : null;
      if (formulas.size && (!f || !formulas.has(f.id))) return false;
      if (projects.size && (!f || !projects.has(f.projectId))) return false;
    }
    return true;
  });
}

// The workspace filter bar collapses to a slim summary so the mode body
// (Coverage Matrix / Rankings / Failures) can use the reclaimed height — the
// filters are set-and-forget once a cohort is scoped. Persists across reloads.
let _taFiltersCollapsed = (() => { try { return localStorage.getItem('formlab_ta_filters_collapsed') === '1'; } catch { return false; } })();
function _taActiveFilterCount() {
  return [_taState.dateFrom, _taState.dateTo].filter(Boolean).length
    + (_taState.projectIds || []).length + (_taState.formulationIds || []).length
    + (_taState.labs || []).length + (_taState.performers || []).length + (_taState.panelIds || []).length;
}
function _taToggleFiltersCollapsed() {
  _taFiltersCollapsed = !_taFiltersCollapsed;
  try { localStorage.setItem('formlab_ta_filters_collapsed', _taFiltersCollapsed ? '1' : '0'); } catch (_) {}
  const wrap = document.getElementById('ta-filter-wrap');
  if (wrap) wrap.outerHTML = _taFilterBarHtml();
}

function _taFilterBarHtml() {
  // Collapsed: a one-line bar with the active-filter count + a Show button.
  if (_taFiltersCollapsed) {
    const n = _taActiveFilterCount();
    return `<div class="card" id="ta-filter-wrap">
      <div class="card-body" style="padding:8px 14px;display:flex;align-items:center;gap:10px">
        <span style="font-size:12px;color:var(--text-muted);font-weight:600">⛃ ${flMsg('ui.ta.filters_label', null, "Filters")}</span>
        <span style="font-size:11.5px;color:${n ? 'var(--primary)' : 'var(--text-muted)'}">${n ? `${flMsg('ui.ta.active_n', { n }, `${n} active`)}` : flMsg('ui.ta.empty_filters', null, "none — all test reports in scope")}</span>
        <span style="flex:1"></span>
        ${n ? `<button class="btn btn-secondary btn-sm btn-mini" onclick="_taResetFilters()" data-tip="${flMsg('ui.ta.clear_all', null, "Clear all filters")}" style="height:26px;font-size:11.5px;padding:0 10px">${flMsg('ui.ta.clear_n', { n }, "✕ Clear " + n)}</button>` : ''}
        <button class="btn btn-secondary btn-sm btn-mini" onclick="_taToggleFiltersCollapsed()" style="height:26px;font-size:11.5px;padding:0 10px"><span class="fl-tri fl-tri-down"></span> ${flMsg('ui.ta.show_filters', null, "Show filters")}</button>
      </div>
    </div>`;
  }
  const projOpts = (db.projects || []).slice().sort((a,b) => (a.name||'').localeCompare(b.name||''));
  const formOpts = (db.formulations || []).slice().sort((a,b) => (a.name||'').localeCompare(b.name||''));
  const labs    = [...new Set((db.testResults || []).map(t => t.lab).filter(Boolean))].sort();
  const perfs   = [...new Set((db.testResults || []).map(t => t.performedBy).filter(Boolean))].sort();
  const panels  = (db.templates || []).slice().sort((a,b) => (a.name||'').localeCompare(b.name||''));

  // Custom multi-select. Native <select multiple size="1"> shows as a
  // dropdown but every browser closes it after each click, plus there's
  // no "select all". This rolls a small popover: a button shows the
  // current selection summary, click opens a checkbox panel that stays
  // open while the user clicks through; Select all / Clear shortcuts at
  // the top; outside-click closes. The mode body re-renders on close so
  // the cohort math runs once per session of edits, not per checkbox.
  const multi = (id, items, sel, label, key) => {
    const selSet = new Set(sel);
    const summary = sel.length === 0 ? 'All'
                    : (sel.length === items.length ? flMsg('ui.ta.all_n', { n: items.length }, `All (${items.length})`) : String(sel.length));   // "Project: 2", the tip names them (14 Nov: one row at 1280)
    // Tip = what is picked (the button only says "3 selected"); none on "All".
    const picked = sel.length && sel.length < items.length
      ? items.filter(x => selSet.has(x.id || x.value || x)).map(x => x.name || x.label || x) : [];
    const pickedTip = picked.length ? picked.slice(0, 6).join('\n') + (picked.length > 6 ? `\n` + flMsg('ui.ta.more_n', { n: picked.length - 6 }, `+${picked.length - 6} more`) : '') : '';
    const checks = items.map(x => {
      const k = x.id || x.value || x;
      const lbl = x.name || x.label || x;
      const checked = selSet.has(k);
      return `<label class="ta-multi-item" data-tip="${esc(lbl)}" data-tip-cropped>
        <input type="checkbox" value="${esc(k)}" ${checked ? 'checked' : ''} onchange="_taMultiToggleItem('${key}','${escJsAttr(k)}', this.checked)" />
        <span translate="no">${esc(lbl)}</span>
      </label>`;
    }).join('') || `<div style="padding:10px 12px;color:var(--text-muted);font-size:11.5px;font-style:italic">${flMsg('ui.ta.no_options', null, "No options yet.")}</div>`;
    // Compact (build 29b): the field name rides inside the button ("Project:
    // All"), as in Compare's filter row, instead of a caps label stacked above.
    return `<div class="ta-multi" data-multi-id="${id}" style="position:relative;min-width:0">
      <button type="button" class="ta-multi-btn" onclick="_taMultiToggle('${id}', event)"${pickedTip ? ` data-tip="${esc(pickedTip)}"` : ''}>
        <span class="ta-multi-summary${sel.length ? ' has-sel' : ''}"><span class="ta-multi-name">${esc(label)}:</span> <span class="ta-multi-val">${esc(summary)}</span></span>
        <span class="ta-multi-caret" aria-hidden="true"><span class="fl-tri fl-tri-down"></span></span>
      </button>
      <div class="ta-multi-panel" id="ta-multi-panel-${id}" data-state-key="${key}">
        <div class="ta-multi-actions">
          <button type="button" class="ta-multi-action" onclick="_taMultiAll('${key}', '${id}')">✓ ${flMsg('ui.common.all', null, "All")}</button>
          <button type="button" class="ta-multi-action" onclick="_taMultiNone('${key}', '${id}')">✕ ${flMsg('ui.common.clear', null, "Clear")}</button>
          <span class="ta-multi-count" id="ta-multi-count-${id}">${sel.length}/${items.length}</span>
        </div>
        <div class="ta-multi-list">${checks}</div>
      </div>
    </div>`;
  };

  const dateInput = (id, val, label) =>
    `<input type="date" id="ta-${id}" value="${esc(val || '')}" onchange="_taSetDate('${id === 'date-from' ? 'dateFrom' : 'dateTo'}', this.value)" class="ta-date-input" aria-label="${esc(label)}" />`;

  const activeCount = _taActiveFilterCount();

  return `<div class="card" id="ta-filter-wrap">
    <div class="card-body" style="padding:8px 12px;display:flex;gap:6px 8px;flex-wrap:wrap;align-items:center">
      <span class="ta-dates" style="display:inline-flex;align-items:center;gap:5px;white-space:nowrap"><span class="ta-multi-name">${flMsg('ui.ta.tested', null, "Tested")}</span>${dateInput('date-from', _taState.dateFrom, flMsg('ui.ta.tested_from', null, "Tested from"))}<span style="color:var(--text-muted)">–</span>${dateInput('date-to', _taState.dateTo, flMsg('ui.ta.tested_to', null, "Tested to"))}${flDateRangeQuickHtml('_taQuickRange', flMsg('ui.ta.quick_date', null, "Quick tested-date range"), _taState.datePreset)}</span>
      ${multi('proj',    projOpts.map(p => ({ id: p.id, name: p.name })), _taState.projectIds || [],     flMsg('ui.col.project', null, "Project"),     'projectIds')}
      ${multi('form',    formOpts.map(f => ({ id: f.id, name: f.name })), _taState.formulationIds || [], flMsg('ui.col.formula', null, "Formula"),     'formulationIds')}
      ${multi('panel',   panels.map(p => ({ id: p.id, name: p.name })),   _taState.panelIds || [],       flMsg('ui.col.panel', null, "Panel"),       'panelIds')}
      ${multi('lab',     labs.map(l => ({ id: l, name: l })),             _taState.labs || [],           flMsg('ui.col.lab', null, "Lab"),         'labs')}
      ${multi('perf',    perfs.map(p => ({ id: p, name: p })),            _taState.performers || [],     flMsg('ui.test.performed_by', null, "Performed by"),'performers')}
      ${activeCount ? `<button class="btn btn-secondary btn-sm" onclick="_taResetFilters()" aria-label="${flMsg('ui.ta.clear_filters', null, "Clear filters")}" data-tip="${activeCount === 1 ? flMsg('ui.ta.clear_tip_one', null, "Clear the filter") : flMsg('ui.ta.clear_tip_many', { n: activeCount }, "Clear all " + activeCount + " filters")}" style="height:28px;width:28px;padding:0;justify-content:center;font-size:11.5px;margin-left:auto">✕</button>` : ''}
      <button class="btn btn-secondary btn-sm" onclick="_taToggleFiltersCollapsed()" aria-label="${flMsg('ui.ta.hide_filters', null, "Hide filters")}" data-tip="${flMsg('ui.ta.hide_filters', null, "Hide filters")}" style="height:28px;width:28px;padding:0;justify-content:center${activeCount ? '' : ';margin-left:auto'}"><span class="fl-tri fl-tri-up"></span></button>
    </div>
  </div>`;
}

// Multi-select state — which dropdown is currently open + cached metadata
// for the Select-all / Clear shortcuts (we need to know which option set
// each panel represents to bulk-toggle them).
let _taOpenMultiId = null;

function _taMultiToggle(id, ev) {
  ev && ev.stopPropagation();
  if (_taOpenMultiId === id) { _taMultiClose(); return; }
  _taMultiClose();           // close any other open first
  _taOpenMultiId = id;
  const panel = document.getElementById('ta-multi-panel-' + id);
  if (panel) { panel.classList.add('open'); _taMultiSnap(panel); }
}
// The filter row leaves the panel at a part-pixel x, which blurs the left edge
// of All / Clear and leaves the right edge sharp. Sit the panel and the two
// buttons on whole pixels so all four corners draw the same.
function _taMultiSnap(panel) {
  panel.style.left = '';
  const x = panel.getBoundingClientRect().left;
  let off = Math.round(x) - x;
  // Near the right edge (a narrow window wraps Project / Formula there) the list ran off the screen: shift it left
  // so it ends 8px inside the page, never past the page's left edge (31a).
  const page = document.getElementById('content'), pr = page ? page.getBoundingClientRect() : { left: 0, right: window.innerWidth };
  const right = Math.min(window.innerWidth, pr.right) - 8, left = Math.max(0, pr.left) + 8;
  const w = panel.getBoundingClientRect().width, over = (x + off + w) - right;
  if (over > 0) off -= Math.ceil(Math.min(over, Math.max(0, x + off - left)));
  if (Math.abs(off) > 0.01) panel.style.left = off + 'px';
  panel.querySelectorAll('.ta-multi-action').forEach(b => {
    b.style.width = '';
    b.style.width = Math.ceil(b.getBoundingClientRect().width) + 'px';
  });
}
// Live filtering (2026-09-16): a checkbox / All / Clear click in a filter
// dropdown redraws the analysis ~250 ms after the LAST click, with the panel
// still open — the chart follows each choice, and a burst of clicks costs one
// redraw. (Was: nothing redrew until the panel closed.) Closing the panel only
// flushes a redraw that is still pending.
let _taLiveTimer = null;
function _taLiveRefreshSoon() {
  if (_taLiveTimer) clearTimeout(_taLiveTimer);
  _taLiveTimer = setTimeout(() => { _taLiveTimer = null; _taRefreshModeBody(); }, 250);
}
function _taMultiClose() {
  if (!_taOpenMultiId) return;
  const panel = document.getElementById('ta-multi-panel-' + _taOpenMultiId);
  if (panel) panel.classList.remove('open');
  _taOpenMultiId = null;
  if (_taLiveTimer) { clearTimeout(_taLiveTimer); _taLiveTimer = null; _taRefreshModeBody(); }
}
function _taMultiToggleItem(key, value, checked) {
  const arr = _taState[key] || [];
  if (checked) { if (!arr.includes(value)) arr.push(value); }
  else { _taState[key] = arr.filter(v => v !== value); }
  if (checked) _taState[key] = arr;
  _taPersist();
  _taMultiRefreshButtons(key);
  _taLiveRefreshSoon();
}
function _taMultiAll(key, id) {
  const panel = document.getElementById('ta-multi-panel-' + id);
  if (!panel) return;
  const all = [...panel.querySelectorAll('input[type="checkbox"]')].map(cb => cb.value);
  _taState[key] = all;
  panel.querySelectorAll('input[type="checkbox"]').forEach(cb => cb.checked = true);
  _taPersist();
  _taMultiRefreshButtons(key);
  _taLiveRefreshSoon();
}
function _taMultiNone(key, id) {
  _taState[key] = [];
  const panel = document.getElementById('ta-multi-panel-' + id);
  if (panel) panel.querySelectorAll('input[type="checkbox"]').forEach(cb => cb.checked = false);
  _taPersist();
  _taMultiRefreshButtons(key);
  _taLiveRefreshSoon();
}
// Surgical button + count update — keeps the panel open while reflecting
// the new selection state. Called from every checkbox / Select-all click.
function _taMultiRefreshButtons(key) {
  document.querySelectorAll('.ta-multi[data-multi-id]').forEach(el => {
    const id = el.getAttribute('data-multi-id');
    const panel = document.getElementById('ta-multi-panel-' + id);
    if (!panel || panel.dataset.stateKey !== key) return;
    const all = panel.querySelectorAll('input[type="checkbox"]');
    const sel = [...all].filter(cb => cb.checked).length;
    const total = all.length;
    const sum = el.querySelector('.ta-multi-summary'), val = el.querySelector('.ta-multi-val');
    if (sum && val) {
      // Only the value changes; the field name ("Project:") stays.
      val.textContent = sel === 0 ? flMsg("ui.common.all", null, "All") : (sel === total ? flMsg("ui.ta.all_n", { n: total }, `All (${total})`) : String(sel));
      sum.classList.toggle('has-sel', sel > 0);
    }
    // Keep the "what is picked" tip current too (it was render-time only).
    const trig = el.querySelector('.ta-multi-btn');
    if (trig) {
      const names = [...all].filter(cb => cb.checked).map(cb => (cb.closest('label') || {}).textContent.trim());
      const tip = sel && sel < total ? names.slice(0, 6).join('\n') + (names.length > 6 ? `\n` + flMsg('ui.ta.more_n', { n: names.length - 6 }, `+${names.length - 6} more`) : '') : '';
      if (tip) trig.setAttribute('data-tip', tip); else trig.removeAttribute('data-tip');
    }
    const cnt = document.getElementById('ta-multi-count-' + id);
    if (cnt) cnt.textContent = `${sel}/${total}`;
  });
}
// Outside-click + Escape listeners — registered once at first render.
if (typeof window !== 'undefined' && !window._taMultiInit) {
  window._taMultiInit = true;
  document.addEventListener('click', (e) => {
    if (!_taOpenMultiId) return;
    if (e.target.closest('.ta-multi[data-multi-id="' + _taOpenMultiId + '"]')) return;
    _taMultiClose();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && _taOpenMultiId) _taMultiClose();
  });
}

// Surgical re-render of just #ta-mode-body so the filter dropdowns stay
// alive across the analysis update. Updates the "N test reports in
// scope" pill in the card header too.
function _taRefreshModeBody() {
  const body = document.getElementById('ta-mode-body');
  if (!body) { renderTestAnalytics(); return; }
  const tests = _taResolveTests();
  body.innerHTML = _taRenderModeBody(_taState.mode || 'coverage', tests);
  _taPlaceModeStat();
  const scope = document.getElementById('ta-scope-count');
  if (scope) scope.textContent = flMsg('ui.ta.in_scope', { n: tests.length }, `${tests.length} test report${tests.length === 1 ? '' : 's'} in scope`);
  _taRefreshOpenBtn();
  _taCovFit();
}

function _taSetDate(key, val) {
  _taState[key] = val || '';
  _taState.datePreset = '';   // a date typed by hand makes it a fixed range
  _taPersist();
  _taRefreshModeBody();
}
// The "Last…" menu: a rolling window kept as its preset ('' = All dates).
function _taQuickRange(preset) {
  _taState.datePreset = preset || '';
  _taState.dateFrom = ''; _taState.dateTo = '';
  _taApplyDatePreset();
  _taPersist();
  renderTestAnalytics();   // full redraw: both inputs + the "Clear N" count change
}
function _taResetFilters() {
  _taState.dateFrom = ''; _taState.dateTo = ''; _taState.datePreset = '';
  _taState.projectIds = []; _taState.formulationIds = [];
  _taState.labs = []; _taState.performers = []; _taState.panelIds = [];
  _taPersist();
  // Full re-render here — clearing all filters changes the visible
  // "× Clear N" button + every dropdown's summary text, so a full
  // filter-bar redraw is the cleanest move.
  renderTestAnalytics();
}
function _taSetMode(mode) {
  const prevMode = _taState.mode;
  // Mode switches change the entire content area (rankings ↔ coverage ↔
  // failure ↔ correlations ↔ trends ↔ cohort) — they're real navigation
  // events from a user's perspective. Push them onto the back-stack so
  // app/browser back returns to the prior mode instead of leaving Test
  // Analytics entirely (which would land on whatever was navigated from).
  if (mode !== prevMode && typeof pushNavHistory === 'function') {
    pushNavHistory('test-analytics', { _restoreTaMode: prevMode });
  }
  _taState.mode = mode;
  _taPersist();
  renderTestAnalytics();
}

function _taTabBarHtml(active) {
  // `ico` is raw HTML (inserted unescaped); `label` is escaped. SVG icons use
  // the .ta-tab-ico class, which CSS flips to white when the tab is active
  // (.btn-primary). Failure Analysis keeps a glyph (no warning SVG in the set);
  // it inherits the button text colour, so it adapts to active/inactive for
  // free. The trailing ︎ (Variation Selector-15) on ⚠ forces TEXT (not emoji)
  // presentation so it renders monochrome at the line height (was 6px taller).
  const tabs = [
    { id: 'coverage', ico: '<img class="ta-tab-ico" src="icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e" alt="">', label: flMsg('ui.ta.tab_coverage', null, "Coverage Matrix"), tip: flMsg('ui.ta.tab_coverage_tip', null, "Which items lack which tests") },
    { id: 'rankings', ico: '<img class="ta-tab-ico" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt="">',  label: flMsg('ui.ta.tab_rankings', null, "Parameter Rankings"), tip: flMsg('ui.ta.tab_rankings_tip', null, "One parameter, ranked across items") },
    { id: 'failures', ico: '<span class="ta-tab-ico fl-warn" aria-hidden="true"></span>', label: flMsg('ui.ta.tab_failures', null, "Failure Analysis"),  tip: flMsg('ui.ta.tab_failures_tip', null, "Where failures concentrate") },
    { id: 'instruments', ico: '<span class="ta-tab-ico fl-gear" aria-hidden="true"></span>', label: flMsg('ui.ta.tab_instruments', null, "Instrument Drift"), tip: flMsg('ui.ta.tab_instruments_tip', null, "Bias and drift between instruments"), pro: true },
  ];
  const helpQ = { coverage: 'Explain the Coverage Matrix in Test Analytics — what does it show and how do I read it?', rankings: 'Explain the Parameter Rankings mode in Test Analytics — what does it show and how is it useful?', failures: 'Explain the Failure Analysis mode in Test Analytics — what does the pareto chart show?', instruments: 'Explain the Instrument Drift mode in Test Analytics — how do I read instrument bias and drift?' };
  return _taSegHtml(tabs.map(t => [t.id, `${t.ico} ${esc(t.label)}${t.pro && _taInstrumentsLocked() ? ' <span class="fl-pro" aria-hidden="true"></span>' : ''}`, t.tip]), active, '_taSetMode', flMsg('ui.ta.aria', null, "Analysis")) + `<button class="ai-help-btn" data-q="${esc(helpQ[active] || helpQ.coverage)}" onclick="_aiAskInline(this.dataset.q)" data-tip="${flMsg('ui.ta.ask_mode_tip', null, "Ask AI about this mode")}">${flMsg('ui.ai.explain', null, "✦ Explain")}</button>` + _taIntroHtml();
}

// ============================================================
// SHARED MEASUREMENT FLATTENING + STAT HELPERS
// ============================================================
// Walk every test in the cohort and produce one row per measurement,
// carrying the test, sample, batch, and formula context so each row can
// be grouped/sorted/filtered any way the modes need. Pass-fail status
// uses the existing _evalPassFail so the modes inherit template-spec
// inheritance + ordinal-rank evaluation for free.
// ============================================================
// Shared data-table affordances — sort by header click, drag to
// resize columns, multi-line headers. Used by Coverage Matrix +
// Failed Measurements drill. (Pareto-style bar lists in this
// workspace are visualizations, not real tables, and don't use
// these helpers.)
// ============================================================

// In-place sort of a table's <tbody> rows by the cell value at
// the given column index. Smart-detects numeric values (so
// "12.5" sorts after "9.8" instead of lexicographically before).
// Empty cells always sink to the bottom regardless of direction
// so they don't pollute the top of either ascending or descending
// sorts. Sort state is reflected on the <th> via data-sort-dir
// so CSS can flip the arrow indicator.
function _taSortTableByCol(table, colIndex, dir) {
  const tbody = table.querySelector('tbody');
  if (!tbody) return;
  const rows = [...tbody.rows];
  const numeric = rows.every(r => {
    const cell = r.cells[colIndex];
    if (!cell) return true;
    const txt = (cell.dataset.sortVal ?? cell.textContent).trim();
    if (!txt || txt === '—') return true;
    return !isNaN(parseFloat(txt));
  });
  rows.sort((a, b) => {
    const ca = a.cells[colIndex], cb = b.cells[colIndex];
    const va = ((ca && (ca.dataset.sortVal ?? ca.textContent)) || '').trim();
    const vb = ((cb && (cb.dataset.sortVal ?? cb.textContent)) || '').trim();
    // Empty/—/missing always sinks to the bottom
    const emptyA = !va || va === '—', emptyB = !vb || vb === '—';
    if (emptyA && emptyB) return 0;
    if (emptyA) return 1;
    if (emptyB) return -1;
    let cmp;
    if (numeric) cmp = parseFloat(va) - parseFloat(vb);
    else cmp = va.localeCompare(vb, undefined, { numeric: true, sensitivity: 'base' });
    return dir === 'desc' ? -cmp : cmp;
  });
  rows.forEach(r => tbody.appendChild(r));
  // Update header data-sort-dir so CSS arrow flips
  table.querySelectorAll('th[data-sort-dir]').forEach(th => th.removeAttribute('data-sort-dir'));
  table.querySelectorAll('thead .th-sort-icon').forEach(i => i.remove());
  const th = table.querySelectorAll('thead th')[colIndex];
  if (th) {
    th.setAttribute('data-sort-dir', dir);
    if (typeof sortIndicatorHtml === 'function') th.insertAdjacentHTML('beforeend', sortIndicatorHtml(dir));   // the app's one mark
  }
}

// Click handler for sortable header cells. Reads current sort
// direction off the th and toggles asc↔desc; first click on an
// unsorted column starts ascending.
function _taTableHeaderClick(thEl) {
  const table = thEl.closest('table');
  const thead = table.querySelector('thead');
  const headers = [...thead.querySelectorAll('th')];
  const colIndex = headers.indexOf(thEl);
  if (colIndex < 0) return;
  const currentDir = thEl.getAttribute('data-sort-dir');
  const nextDir = currentDir === 'asc' ? 'desc' : 'asc';
  _taSortTableByCol(table, colIndex, nextDir);
}

// Column-resize: drag a thin handle on the right edge of any
// header to widen/narrow the column. Uses pointer events so it
// works for mouse + touch + pen. Width is set on the header
// (min/max) so the column constraint propagates to body cells
// via the natural <table> layout.
let _taColResizeState = null;
function _taStartColResize(e) {
  const handle = e.currentTarget;
  const th = handle.parentElement;
  if (!th) return;
  e.preventDefault();
  e.stopPropagation();
  handle.classList.add('dragging');
  _taColResizeState = {
    th, handle,
    startX: e.clientX,
    startW: th.getBoundingClientRect().width,
  };
  document.body.style.cursor = 'col-resize';
  document.body.style.userSelect = 'none';
  document.addEventListener('pointermove', _taOnColResizeMove);
  document.addEventListener('pointerup', _taEndColResize);
}
function _taOnColResizeMove(e) {
  const st = _taColResizeState;
  if (!st) return;
  const dx = e.clientX - st.startX;
  const w = Math.max(30, Math.min(800, st.startW + dx));
  st.th.style.width = w + 'px';
  st.th.style.minWidth = w + 'px';
  st.th.style.maxWidth = w + 'px';
}
function _taEndColResize() {
  const st = _taColResizeState;
  if (st && st.handle) st.handle.classList.remove('dragging');
  document.body.style.cursor = '';
  document.body.style.userSelect = '';
  document.removeEventListener('pointermove', _taOnColResizeMove);
  document.removeEventListener('pointerup', _taEndColResize);
  _taColResizeState = null;
  // Suppress the click that the browser synthesizes after pointerup.
  // It fires on the element physically under the pointer at release time,
  // not on the resize handle — so when the pointer drifts into the th's
  // content area during drag it lands on the sort handler. One-shot
  // capture-phase intercept stops it regardless of which element owns it.
  const suppressClick = ev => {
    ev.stopPropagation();
    document.removeEventListener('click', suppressClick, true);
  };
  document.addEventListener('click', suppressClick, true);
}

// HTML fragment to append inside any <th> that should be resizable.
// Keep it tiny; the styling lives in css/styles.css under
// .ta-data-table th .col-resize-handle.
function _taResizeHandleHtml() {
  return `<span class="col-resize-handle" onpointerdown="_taStartColResize(event)" onclick="event.stopPropagation()"></span>`;
}

// ---- Ranked scales and text results (13i) ----
// A ranked scale's 1-based position on its scale (flMeasNum), or null.
function _taRank(m) {
  const r = (typeof flMeasNum === 'function') ? flMeasNum(m, { ordinal: 'rank' }).value : NaN;
  return Number.isFinite(r) ? r : null;
}
// What a cell shows when it has no plain number: a ranked scale's label, a
// text result in full (it was cut to 6 characters — "slight haze" read
// "slight"), a distribution with no D50 its bins (it showed "3 bins", the
// count). `full` for tooltips and CSV; the cell itself caps long text.
// A failing reading's value as text (13p): a mean of replicates as the number;
// otherwise the measurement's result — a curve's final point, a distribution
// at its spec's statistic (D90) or D50, with the label — never "12 points".
function _taReadingText(r) {
  if (!r) return '';
  if (r._repCount > 1 && r.numeric != null && r.type !== 'ordinal') return _taFmt(r.numeric);
  if (typeof _measResultText === 'function' && r.m) return _measResultText(r.m, r.test && r.test.templateId);
  return String(r.value == null ? '' : r.value);
}

function _taCellText(cell, full) {
  if (!cell) return '';
  if (cell.type !== 'ordinal' && _taFmt(cell.numeric) !== '—') return _taFmt(cell.numeric);
  const m = cell.m;
  if (cell.type === 'distribution' && m && Array.isArray(m.bins) && m.bins.length)
    return m.bins.map(b => (full ? `${b.label} ` : '') + String(b.value == null ? '' : b.value)).join(' · ');
  const t = String(cell.value == null ? '' : cell.value);
  return (full || t.length <= 14) ? t : t.slice(0, 13) + '…';
}
// Columns / options in the order Compare and the DOE Matrix use (13i): grouped
// by measurement type, the test panel's order within a group, a parameter's
// run-condition columns right after it. `names` are column names (arms
// included); `flat` the readings they came from; `armOf` column → its parameter.
function _taOrderParams(names, flat, armOf) {
  const set = new Set(names);
  const base = (typeof flParamGroupsOf === 'function')
    ? flParamGroupsOf(flat.map(r => ({ m: r.m, t: r.test }))).flatMap(g => g.params)
    : [...set].sort((a, b) => a.localeCompare(b));
  const out = [];
  base.forEach(b => {
    if (set.has(b)) out.push(b);
    [...set].filter(p => armOf.get(p) === b).sort((x, y) => x.localeCompare(y)).forEach(p => out.push(p));
  });
  [...set].forEach(p => { if (!out.includes(p)) out.push(p); });
  return out;
}

// opts.ordinalRank (Rankings): a ranked scale's `numeric` is its position on
// the scale, so it can be ranked; everywhere else it stays null (no number).
// Nothing entered: no value, no curve points, no bins.
function _taBlankReading(m) {
  if (!m) return true;
  const type = (typeof flMeasType === 'function') ? flMeasType(m) : (m.type || 'scalar');
  if (type === 'time_series') return !(Array.isArray(m.points) && m.points.length);
  if (type === 'distribution') return !(Array.isArray(m.bins) && m.bins.length);
  return String(m.value == null ? '' : m.value).trim() === '';
}
function _taFlattenMeasurements(tests, opts) {
  const rankAsNum = !!(opts && opts.ordinalRank);
  const out = [];
  // Id → record maps, built once per call (was a full list scan per report,
  // which made every redraw O(reports × samples) on large workspaces).
  const sById = new Map((db.samples || []).map(x => [x.id, x]));
  const bById = new Map((db.batches || []).map(x => [x.id, x]));
  const fById = new Map((db.formulations || []).map(x => [x.id, x]));
  for (const t of tests) {
    const samp = sById.get(t.sampleId) || null;
    const batch = samp ? bById.get(samp.batchId) : null;
    const formula = samp ? fById.get(samp.formulationId) : null;
    for (const m of (t.measurements || [])) {
      // A reading left blank is not a reading: kept, a blank in the newest
      // report showed as an empty "latest" over an older real value (Compare
      // formulas, Sensory blank in TEST-0371 hid "Good", 54e).
      if (_taBlankReading(m)) continue;
      // Representative scalar: scalar → value; time_series → final point;
      // distribution → D50. Previously `numeric` was parseFloat(m.value), so
      // non-scalars were null and vanished from rankings/stats/box-plots. Now
      // they're included with a reduction flag so the marker can be shown.
      const sc = (typeof _perfTrendScalar === 'function')
        ? _perfTrendScalar(m, (typeof _resolveSpec === 'function') ? _resolveSpec(m, t.templateId).spec : null)
        : { value: parseFloat(m.value), reduced: false, redLabel: '' };
      const type = (typeof flMeasType === 'function') ? flMeasType(m) : (m.type || 'scalar');
      const rank = type === 'ordinal' ? _taRank(m) : null;
      out.push({
        test: t, sample: samp, batch, formula,
        parameter: (m.parameter || '').trim(),
        parameterId: m.parameterId || null,
        unit: m.unit || '',
        method: m.method || '',
        value: m.value,
        type, rank,
        numeric: type === 'ordinal' ? (rankAsNum ? rank : null) : (isFinite(sc.value) ? sc.value : null),
        reduced: sc.reduced,
        redLabel: sc.redLabel,
        pf: _evalPassFail(m, t.templateId),
        m,
      });
    }
  }
  // Per-timepoint weighting: collapse REPLICATES — the same parameter measured
  // more than once in ONE report under the SAME run condition — into a single
  // row, so a parameter measured 3× on one occasion counts ONCE (not 3×) in
  // rankings, failure rates and coverage. numeric = mean of the replicate
  // representatives; pass/fail = consensus (any reading fails → the timepoint
  // fails). Single-reading timepoints pass through unchanged.
  const groups = new Map(); const order = [];
  for (const r of out) {
    const condSig = (typeof _condSummary === 'function' ? _condSummary(r.m) : '') || '';
    const key = (r.test && r.test.id) + '|' + r.parameter + '|' + condSig;
    if (!groups.has(key)) { groups.set(key, []); order.push(key); }
    groups.get(key).push(r);
  }
  return order.map(k => {
    const g = groups.get(k);
    if (g.length === 1) return g[0];
    const pf = g.some(r => r.pf === 'fail') ? 'fail' : g.some(r => r.pf === 'pass') ? 'pass' : g[0].pf;
    if (_taGraded(g[0])) return { ..._taGradedPick(g), reduced: false, redLabel: '', pf, _repCount: g.length, _reps: g };
    const nums = g.map(r => r.numeric).filter(v => v != null && isFinite(v));
    const mean = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
    return { ...g[0], numeric: mean, value: mean != null ? mean : g[0].value, reduced: false, redLabel: '', pf, _repCount: g.length, _reps: g };
  });
}

// ============================================================
// CSV export — mode-aware. Dumps whatever data the active mode is
// staring at, with the same scope filters (project / dates / labs /
// performers / panels) applied. CSV-escape via shared _csvEsc helper.
// ============================================================
// Delegate to the shared csvCell helper — adds RFC 4180 escaping AND
// the Excel/Sheets formula-injection guard (prefix ' for cells starting
// with =/+/-/@/\t/\r/\n). The wrapper preserves the existing _csvEsc
// identifier so callers don't need to be touched.
function _csvEsc(v) { return (typeof csvCell === 'function') ? csvCell(v) : (v == null ? '' : String(v)); }
function _taDownloadCsv(filename, lines) {
  const csv = lines.join('\r\n');
  const blob = new Blob(['\ufeff' + flTakeCsvMark() + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
// Spec / condition text for CSV rows: shared helpers in testing.js.
const _taSpecCsv = (m, templateId) => (typeof specCsvText === 'function') ? specCsvText(m, templateId) : '';
const _taCondCsv = m => (typeof measConditionText === 'function') ? measConditionText(m) : '';
function _taExportCSV() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a CSV of Test Analytics', { records: _taResolveTests(), format: 'CSV' })) return;   // what members can take out (0114); EX1
  const mode = _taState.mode || 'coverage';
  // Teaser-lock: the analysis is fully visible for Free (that's the preview);
  // exporting it is the Pro "act" step. Shared analyze.export gate — never a
  // silent no-op, always the upsell.
  if (typeof hasFeature === 'function' && !hasFeature('analyze.export')) {
    if (typeof proUpsell === 'function') proUpsell('analyze.export');
    return;
  }
  const tests = _taResolveTests();
  const ts = flLocalStamp();
  if (mode === 'coverage') {
    // Items × parameters heatmap as CSV
    const grain = _taState.coverageGrain || 'sample';
    const flatC = _taFlattenMeasurements(tests);
    const rows = _taCoverageRows(flatC, grain);
    const shown = _taCovShown(rows, flatC);   // as on screen: its order, and only-tested if set
    if (!shown) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.test-analytics.message.toast.8f5a9ad4a9", { defaultValue: "No data to export in Coverage Matrix." }) : ('No data to export in Coverage Matrix.'))); return; }
    const params = shown.params;
    const unitOf = new Map();
    _taFlattenMeasurements(tests).forEach(r => { if (r.parameter && r.unit && !unitOf.has(r.parameter)) unitOf.set(r.parameter, r.unit); });
    const sorted = shown.sortedRows;
    const aggK = _taCellAgg();
    const aggTag = aggK === 'latest' ? '' : ` [${aggK}]`;
    const header = [grain === 'formulation' ? flMsg('ui.col.formula', null, "Formula") : grain.charAt(0).toUpperCase() + grain.slice(1), ...params.flatMap(p => [withUnit(p, unitOf.get(p)) + aggTag, flMsg('ui.ta.exp_pass_fail', { p }, `${p} (pass/fail)`), aggK === 'latest' ? flMsg('ui.ta.exp_latest_avg', { p }, `${p} (latest date · reports averaged)`) : flMsg('ui.ta.exp_latest_readings', { p }, `${p} (latest date · readings)`)])];
    const lines = [header.map(_csvEsc).join(',')];
    sorted.forEach(row => {
      const cells = [row.label];
      params.forEach(p => {
        const cell = row.byParam.get(p);
        cells.push(cell ? ((cell.type !== 'ordinal' && cell.numeric != null) ? cell.numeric : _taCellText(cell, true)) : '');
        cells.push(cell ? cell.pf : '');
        cells.push(cell ? `${String(cell.testDate || '').slice(0, 10)}${cell._aggN > 1 ? ` · ${cell._aggN}` : cell._tieCount > 1 ? ` · ${cell._tieCount}` : ''}` : '');
      });
      lines.push(cells.map(_csvEsc).join(','));
    });
    // Σ Totals on screen → the same total as the last line (unrounded; a pass rate to one decimal).
    if (_taCovFootKind()) {
      const kind = _taCovFootKind();
      const cells = [_TA_COV_FOOT[kind]];
      params.forEach(p => {
        const v = _taCovFootVal(kind, sorted.map(r => r.byParam.get(p)).filter(Boolean), sorted.length, '');
        cells.push(v.raw != null ? v.raw : '', '', '');
      });
      lines.push(cells.map(_csvEsc).join(','));
    }
    _taDownloadCsv(`test-analytics-coverage-${grain}-${ts}.csv`, lines);
    return;
  }
  if (mode === 'rankings') {
    const flat = _taRankingsFlat(tests);
    const param = _taState.rankingsParam || '';
    const grain = _taState.rankingsGrain || 'sample';
    // Same rows as the screen: one per item, latest reading, same-day reports
    // averaged (_taCoverageRows). No parameter picked → every numeric parameter.
    const numeric = flat.filter(r => r.numeric != null);
    const armOfR = new Map(); flat.forEach(r => { if (r._armOf) armOfR.set(r.parameter, r._armOf); });
    const plist = param ? [param] : _taOrderParams([...new Set(numeric.map(r => r.parameter))], flat, armOfR);
    const rows = [];
    plist.forEach(pp => {
      const cov = _taCoverageRows(numeric.filter(r => r.parameter === pp), grain);
      for (const row of cov.values()) {
        const c = row.byParam.get(pp);
        if (!c || c.numeric == null) continue;
        rows.push({ label: row.label, parameter: pp, value: c.type === 'ordinal' ? String(c.value) : c.numeric, sortVal: c.numeric, unit: c.unit || '', pf: c.pf,
          testId: c._tieCount > 1 ? c._tied.map(x => x.test.uid || x.test.id).join(' + ') : (c.test.uid || c.test.id),
          testDate: String(c.testDate || '').slice(0, 10), averaged: c._aggN > 1 ? c._aggN : c._tieCount > 1 ? c._tieCount : 1, nAll: c._nAll || 1 });
      }
    });
    if (!rows.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.test-analytics.message.toast.649aaf115d", { defaultValue: "No numeric data to export in Parameter Rankings." }) : ('No numeric data to export in Parameter Rankings.'))); return; }
    const sortKey = _taState.rankingsSort || 'value-desc';
    // Match the same sort as the on-screen list so CSV reads in the
    // exact order the user is looking at right now.
    rows.sort((a, b) => {
      switch (sortKey) {
        case 'value-asc':  return a.sortVal - b.sortVal;
        case 'label-asc':  return (a.label || '').localeCompare(b.label || '');
        case 'label-desc': return (b.label || '').localeCompare(a.label || '');
        case 'date-desc':  return (b.testDate || '').localeCompare(a.testDate || '');
        case 'date-asc':   return (a.testDate || '').localeCompare(b.testDate || '');
        case 'value-desc':
        default:           return b.sortVal - a.sortVal;
      }
    });
    const _ak = _taCellAgg();
    const header = [grain === 'formulation' ? flMsg('ui.col.formula', null, "Formula") : grain.charAt(0).toUpperCase() + grain.slice(1), flMsg('ui.col.parameter', null, "Parameter"), flMsg('ui.ta.exp_value_agg', { agg: _ak }, `Value [${_ak}]`), flMsg('ui.col.unit', null, "Unit"), flMsg('ui.ta.exp_pass_fail_short', null, "Pass/Fail"), flMsg('ui.ta.exp_test_latest', null, "Test (latest)"), flMsg('ui.ta.exp_date_latest', null, "Date (latest)"), _ak === 'latest' ? flMsg('ui.ta.exp_reports_avg', null, "Reports averaged") : flMsg('ui.tpl.readings', null, "Readings"), flMsg('ui.ta.exp_of_reports', null, "Of reports")];
    const lines = [header.map(_csvEsc).join(',')];
    rows.forEach(r => lines.push([r.label, r.parameter, r.value, r.unit, r.pf, r.testId, r.testDate, r.averaged, r.nAll].map(_csvEsc).join(',')));
    _taDownloadCsv(`test-analytics-rankings-${param ? param.replace(/[^a-z0-9]+/gi, '-').toLowerCase() : 'all'}-${ts}.csv`, lines);
    return;
  }
  if (mode === 'failures') {
    const flat = _taFlattenMeasurements(tests);
    const failed = flat.filter(r => r.pf === 'fail');
    if (!failed.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.test-analytics.message.toast.fde114d830", { defaultValue: "No failures in the current scope." }) : ('No failures in the current scope.'))); return; }
    // Spec + condition: a failure without the limit it failed is only half a record.
    const header = [flMsg('ui.col.parameter', null, "Parameter"), flMsg('ui.col.value', null, "Value"), flMsg('ui.col.unit', null, "Unit"), flMsg('ui.col.spec', null, "Spec"), flMsg('ui.test.col_condition', null, "Condition"), flMsg('ui.col.sample', null, "Sample"), flMsg('ui.col.batch', null, "Batch"), flMsg('ui.col.formula', null, "Formula"), flMsg('ui.col.date', null, "Date"), flMsg('ui.col.test', null, "Test")];
    const lines = [header.map(_csvEsc).join(',')];
    failed.forEach(r => lines.push([
      r.parameter, _taReadingText(r), r.unit || '', _taSpecCsv(r.m, r.test.templateId), _taCondCsv(r.m),
      r.sample?.uid || '—', r.batch?.uid || '', r.formula?.name || '—',
      (r.test.testDate || '').slice(0, 10), r.test.uid || '—',
    ].map(_csvEsc).join(',')));
    _taDownloadCsv(`test-analytics-failures-${ts}.csv`, lines);
    return;
  }
  if (mode === 'instruments') {
    // Same rows as the Instrument Drift table (known-instrument readings only).
    const basis = _taInstrumentBasis(tests);
    const params = _taInstrumentParams(basis.tests);
    if (!params.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.test-analytics.message.toast.230c8f2dcd", { defaultValue: "No readings with a known instrument to export." }) : ('No readings with a known instrument to export.'))); return; }
    let param = _taState.instrumentsParam;
    if (!param || !params.some(p => p.name === param)) param = params[0].name;
    const rows = _taInstrumentStats(basis.tests, param);
    const unit = (rows.find(r => r.unit) || {}).unit || '';
    const u = unit ? ` (${unit})` : '';
    const d = v => (v == null || !isFinite(v)) ? '' : +(+v).toPrecision(6);
    const day = x => x ? new Date(x).toISOString().slice(0, 10) : '';
    const header = [flMsg('ui.col.parameter', null, "Parameter"), flMsg('ui.col.instrument', null, "Instrument"), flMsg('ui.tpl.readings', null, "Readings"), flMsg('ui.ta.exp_mean_u', { u }, `Mean${u}`), flMsg('ui.ta.exp_sd_u', { u }, `SD${u}`), flMsg('ui.ta.exp_cv_pct', null, "CV %"), flMsg('ui.ta.exp_peer_mean_u', { u }, `Peer mean${u}`), flMsg('ui.ta.exp_bias_pct', null, "Bias vs peers %"), flMsg('ui.ta.exp_drift_pct', null, "Drift over time %"), flMsg('ui.ta.exp_drift_from', null, "Drift from"), flMsg('ui.ta.exp_drift_to', null, "Drift to")];
    const lines = [header.map(_csvEsc).join(',')];
    rows.forEach(r => lines.push([param, r.label, r.n, d(r.mean), d(r.sd), d(r.cv), d(r.peerMean), d(r.biasPct), d(r.driftPct), day(r.span && r.span.from), day(r.span && r.span.to)].map(_csvEsc).join(',')));
    _taDownloadCsv(`test-analytics-instruments-${param.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${ts}.csv`, lines);
    return;
  }
  toast(flMsg('ui.ta.exp_no_mode', { mode }, `No CSV exporter for mode "${mode}".`));
}

// Quick stats over a numeric array (skips nulls/NaN). Returns {n, mean,
// median, q1, q3, min, max, std}.
function _taStats(values) {
  const arr = (values || []).filter(v => v != null && isFinite(v)).map(Number).sort((a, b) => a - b);
  const n = arr.length;
  if (!n) return { n: 0 };
  const sum = arr.reduce((s, v) => s + v, 0);
  const mean = sum / n;
  const pct = (p) => {
    const idx = (n - 1) * p;
    const lo = Math.floor(idx), hi = Math.ceil(idx);
    if (lo === hi) return arr[lo];
    return arr[lo] + (arr[hi] - arr[lo]) * (idx - lo);
  };
  const variance = n > 1 ? arr.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1) : 0;
  return {
    n, mean,
    median: pct(0.5), q1: pct(0.25), q3: pct(0.75),
    min: arr[0], max: arr[n - 1],
    std: Math.sqrt(variance),
  };
}

// Format a number for display (3 significant figures, no trailing 0s).
function _taFmt(n) {
  if (n == null || !isFinite(n)) return '—';
  const a = Math.abs(n);
  if (a === 0) return '0';
  if (a >= 1000) return String(Math.round(n));
  if (a >= 100)  return String(+n.toFixed(1));
  if (a >= 1)    return String(+n.toFixed(2));
  if (a >= 0.01) return String(+n.toFixed(3));
  return n.toPrecision(3);
}

// Pass / fail / untested / no-criteria → cell background color.
// 'warn' = the latest reading passes but earlier ones failed (history view only).
const _TA_PF_BG = { pass: 'var(--dk-green-bg2, #dcfce7)', fail: 'var(--dk-red-bg2, #fee2e2)', untested: 'var(--dk-amber-bg2, #fef3c7)', 'no-criteria': 'var(--dk-raised, #f1f5f9)', warn: 'var(--dk-amber-bg, #fffbeb)' };
const _TA_PF_FG = { pass: 'var(--dk-green-fg, #15803d)', fail: 'var(--dk-red-fg, #b91c1c)', untested: 'var(--dk-amber-fg, #92400e)', 'no-criteria': 'var(--dk-text-3, #475569)', warn: 'var(--dk-amber-fg, #b45309)' };
// Cell aggregation, shared by Coverage Matrix, Parameter Rankings and their CSVs.
const _TA_AGGS = [
  ['latest', flMsg('ui.col.latest', null, "Latest"), flMsg('ui.ta.agg_same_day', null, "Same-day reports averaged")],
  ['mean',   flMsg('ui.viz.plot_errorbars', null, "Mean ± σ"), flMsg('ui.ta.agg_every', null, "Every reading for the row")],
  ['median', flMsg('ui.ta.foot_median', null, "Median"), flMsg('ui.ta.agg_minmax', null, "With the min–max range")],
  ['trend',  flMsg('ui.col.trend', null, "Trend"), flMsg('ui.ta.agg_first', null, "Latest, arrow vs the first")],
];
function _taCellAgg() { const a = _taState.cellAgg; return _TA_AGGS.some(x => x[0] === a) ? a : 'latest'; }
function _taSetCellAgg(a) { _taState.cellAgg = a; _taPersist(); _taRefreshModeBody(); }
// Shared pick-one toggle (.fl-seg-group): items = [[value, label, tip?], …].
function _taSegHtml(items, cur, fn, aria, small) {
  return `<span class="fl-seg-group${small ? ' sm' : ''}" role="group" aria-label="${esc(aria)}">${items.map(([k, label, tip]) =>
    `<button type="button" class="fl-seg${cur === k ? ' on' : ''}" aria-pressed="${cur === k}" onclick="${fn}('${k}')"${tip ? ` data-tip="${esc(tip)}"` : ''}>${label}</button>`).join('')}</span>`;
}
// A labelled control: small caps label + its toggle, kept together when wrapping.
// A small ⓘ whose tip says how to read what's beside it (no row of grey text).
// The same ⓘ, opening a small key in the shared info popover instead of a one-line tip.
function _taInfoKeyBtnHtml(label, html) {
  return `<button type="button" class="btn btn-info-subtle" data-no-report aria-label="${esc(label)}" onclick="event.stopPropagation(); _viewInfoHtml = this.nextElementSibling.innerHTML; showInfoPopover(this)"><span class="fl-info" aria-hidden="true"></span></button><template>${html}</template>`;
}
function _taInfoBtnHtml(label, tip) {
  return `<button type="button" class="btn btn-info-subtle" data-no-report aria-label="${esc(label)}" data-tip="${esc(tip)}"><span class="fl-info" aria-hidden="true"></span></button>`;
}
function _taCtlHtml(label, inner) {
  return `<span data-no-report style="display:inline-flex;align-items:center;gap:6px;white-space:nowrap"><span style="font-size:11px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--text-muted)">${label}</span>${inner}</span>`;
}
const _TA_GRAINS = [['formulation', flMsg('ui.col.formula', null, "Formula")], ['batch', flMsg('ui.col.batch', null, "Batch")], ['sample', flMsg('ui.col.sample', null, "Sample")]];
function _taAggBtnsHtml() { return _taSegHtml(_TA_AGGS, _taCellAgg(), '_taSetCellAgg', flMsg('ui.ta.cov_cell_value', null, "Cell value"), true); }

// ============================================================
// MODE B — COVERAGE MATRIX
// ---- Consistent deep-link helpers -------------------------------
// One rule across every Analyze mode: an identity label (sample / batch /
// formula / test) is a blue deep-link to ITS OWN detail page. Row/bar
// background clicks remain a secondary shortcut to the underlying test,
// so entity links carry stopPropagation to win over that outer onclick.
// A label whose id no longer resolves falls back to plain text (nothing
// to open) rather than a dead-blue link.
function _taEntityLink(grain, id, label) {
  const lab = esc(label || id || '—');
  if (!id) return lab;
  const view = grain === 'batch' ? 'batch-detail'
             : grain === 'formulation' ? 'formulation-detail'
             : 'sample-detail';
  const coll = grain === 'batch' ? db.batches
             : grain === 'formulation' ? db.formulations
             : db.samples;
  if (!(coll || []).some(x => x.id === id)) return lab;
  return `<a class="ta-link" onclick="event.stopPropagation();_taGo(this,'${view}','${id}')">${lab}</a>`;
}
function _taTestLink(testId, label) {
  const lab = esc(label || '—');
  if (!testId) return lab;
  return `<a class="ta-link" onclick="event.stopPropagation();_taGo(this,'test-detail','${testId}')">${lab}</a>`;
}
// Open a record from a row, remembering the row (its data-ta-ret) so Back scrolls to it and flashes it
// yellow, as a coverage cell does (56x, Jun 11 Nov: the row headers had no flash).
function _taGo(el, view, params) {
  const row = el && el.closest ? el.closest('[data-ta-ret]') : null;
  const key = row && row.getAttribute('data-ta-ret');
  if (key && typeof navigateWithReturn === 'function') navigateWithReturn(view, params, `[data-ta-ret="${CSS.escape(key)}"]`);
  else navigate(view, params);
}

// ============================================================
// rows = samples / batches / formulas in the filter cohort
// cols = every parameter that any row in the cohort has measured at least once
// cell = latest value for that row+parameter, tinted by pass/fail.
//        Empty cells (parameter never measured on that item) get a
//        muted "—" so coverage gaps stand out visually.
// Coverage rollup, shared by the matrix and its CSV. Rows = the chosen grain
// (sample / batch / formula). For each row × parameter the LATEST test date
// wins. When several reports share that latest date they are COMBINED —
// numeric mean, consensus pass/fail (any fail → fail) — instead of silently
// keeping whichever report happened to be read first. Each cell also carries
// _nAll (how many reports measured this parameter for the row) and, for a
// tie, _tied (the same-date readings) + _tieCount.
// A parameter measured under two or more RUN CONDITIONS becomes one column
// per condition before the coverage rollup, as in the DOE Matrix: the bare
// name keeps the base arm (the readings with no condition when there are any,
// otherwise the arm with the most readings — the same arm a bare `pH` means in
// search), and the others become "pH · 40 °C". Without it the cell took the
// LATEST date across both arms (so "current value" silently meant whichever
// arm was pulled last) and averaged them when they shared a date. The
// replicate collapse upstream already kept conditions apart; the cell did not.
function _taSplitArms(flat) {
  if (typeof flReadingCondKey !== 'function') return flat;
  const arms = new Map();   // parameter -> Map(condKey -> { n, m })
  flat.forEach(r => {
    const ck = flReadingCondKey(r.m, r.test);
    if (!arms.has(r.parameter)) arms.set(r.parameter, new Map());
    const a = arms.get(r.parameter);
    const cur = a.get(ck) || { n: 0, m: r.m, t: r.test };
    cur.n++; a.set(ck, cur);
  });
  const rename = new Map();   // parameter -> Map(condKey -> column name)
  arms.forEach((a, param) => {
    if (a.size < 2) return;
    const keys = [...a.keys()];
    // No condition wins outright; among conditioned arms, most readings, then
    // the arm under the declared default condition, then by name.
    const score = (k) => (typeof flCondDefaultScore === 'function') ? flCondDefaultScore(a.get(k).m, a.get(k).t) : 0;
    const base = a.has('') ? '' : keys.slice().sort((x, y) => (a.get(y).n - a.get(x).n) || (score(y) - score(x)) || x.localeCompare(y))[0];
    const others = keys.filter(k => k !== base).sort((x, y) => x.localeCompare(y));
    const ordered = [base, ...others];
    const full = ordered.map(k => k ? (flReadingCondLabel(a.get(k).m, a.get(k).t) || k) : '');
    const tags = (typeof flCondTags === 'function') ? flCondTags(full) : full;
    rename.set(param, new Map(ordered.map((k, i) => [k, i === 0 ? param : `${param} · ${tags[i]}`])));
  });
  if (!rename.size) return flat;
  return flat.map(r => {
    const map = rename.get(r.parameter);
    if (!map) return r;
    const nm = map.get(flReadingCondKey(r.m, r.test));
    return (!nm || nm === r.parameter) ? r : { ...r, parameter: nm, _armOf: r.parameter };
  });
}

const _taGraded = (r) => !!r && (r.type === 'ordinal' || r.type === 'categorical');
// The one reading that stands for several of a ranked scale or a text result
// (replicates in one report, reports on one date, a history median): a ranked
// scale's LOWER median by position on the scale — Stability's rule, a real
// grade, never an average of ranks; a text result's most frequent value, a tie
// going to a failing one. It used to be whichever report was read first.
function _taGradedPick(list) {
  if (list[0].type === 'ordinal') {
    const ranked = list.filter(r => r.rank != null).sort((a, b) => a.rank - b.rank);
    return ranked.length ? ranked[Math.floor((ranked.length - 1) / 2)] : list[list.length - 1];
  }
  const key = (r) => String(r.value == null ? '' : r.value).trim().toLowerCase();
  const cnt = new Map(); list.forEach(r => cnt.set(key(r), (cnt.get(key(r)) || 0) + 1));
  const top = Math.max(...cnt.values());
  const tied = list.filter(r => cnt.get(key(r)) === top);
  return tied.find(r => r.pf === 'fail') || tied[0];
}
function _taCoverageRows(flat, grain, agg) {
  agg = agg || (typeof _taCellAgg === 'function' ? _taCellAgg() : 'latest');
  flat = _taSplitArms(flat);
  const rows = new Map();
  for (const r of flat) {
    let key, label;
    if (grain === 'sample')      { key = r.sample?.id;  label = r.sample?.uid || r.sample?.id; }
    else if (grain === 'batch')  { key = r.batch?.id;   label = r.batch?.uid || r.batch?.id; }
    else                          { key = r.formula?.id; label = r.formula?.name || r.formula?.uid; }
    if (!key) continue;
    if (!rows.has(key)) rows.set(key, { id: key, label: label || '—', latest: new Map(), reports: new Map(), all: new Map() });
    const row = rows.get(key);
    if (!row.all.has(r.parameter)) row.all.set(r.parameter, []);
    row.all.get(r.parameter).push(r);
    const tDate = String((r.test && r.test.testDate) || '');
    if (!row.reports.has(r.parameter)) row.reports.set(r.parameter, new Set());
    row.reports.get(r.parameter).add(r.test && r.test.id);
    const cur = row.latest.get(r.parameter);
    if (!cur || cur.date < tDate) row.latest.set(r.parameter, { date: tDate, list: [r] });
    else if (cur.date === tDate) cur.list.push(r);
  }
  for (const row of rows.values()) {
    row.byParam = new Map();
    for (const [param, { date, list: _all }] of row.latest) {
      // Same-day readings under different specs: the day's later report stands (flSameDayOneSpec, 30 Nov).
      const list = typeof flSameDayOneSpec === 'function' ? flSameDayOneSpec(_all, x => (typeof _resolveSpec === 'function' && x.m ? (_resolveSpec(x.m, x.test && x.test.templateId) || {}).spec : null) || null, x => x.test) : _all;
      const nAll = row.reports.get(param).size;
      if (list.length === 1) { row.byParam.set(param, { ...list[0], testDate: date, _nAll: nAll }); continue; }
      const pf = list.some(x => x.pf === 'fail') ? 'fail' : list.some(x => x.pf === 'pass') ? 'pass' : list[0].pf;
      if (_taGraded(list[0])) {
        row.byParam.set(param, { ..._taGradedPick(list), pf, reduced: false, redLabel: '', _repCount: 0, _reps: null,
          testDate: date, _nAll: nAll, _tied: list, _tieCount: list.length });
        continue;
      }
      const nums = list.map(x => x.numeric).filter(v => v != null && isFinite(v));
      const mean = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
      row.byParam.set(param, {
        ...list[0], numeric: mean, value: mean != null ? mean : list[0].value, pf,
        reduced: false, redLabel: '', _repCount: 0, _reps: null,
        testDate: date, _nAll: nAll, _tied: list, _tieCount: list.length,
      });
    }
    // History aggregations use EVERY reading for the row, not only the latest
    // date. Colour stays relaxed: red only when the LATEST reading fails;
    // amber ('warn') when it passes but earlier ones failed.
    if (agg !== 'latest') {
      for (const [param, all] of row.all) {
        const cur = row.byParam.get(param);
        if (!cur || all.length < 2) continue;
        if (_taGraded(cur)) {
          // A ranked scale's Mean / Median is its median grade (ranks are not
          // averaged); a text result shows its latest. Trend compares positions.
          const failN = all.filter(x => x.pf === 'fail').length;
          const byDate = [...all].sort((a, b) => String(a.test && a.test.testDate || '').localeCompare(String(b.test && b.test.testDate || '')));
          const first = byDate[0];
          const pick = (cur.type === 'ordinal' && (agg === 'mean' || agg === 'median')) ? _taGradedPick(all) : cur;
          const dir = (agg === 'trend' && cur.type === 'ordinal' && first && first !== cur && first.rank != null && cur.rank != null) ? Math.sign(cur.rank - first.rank) : 0;
          row.byParam.set(param, {
            ...cur, numeric: pick.numeric, value: pick.value, rank: pick.rank,
            pf: cur.pf === 'fail' ? 'fail' : failN ? 'warn' : cur.pf,
            _agg: agg, _all: all, _aggN: all.length, _failN: failN, _trendDir: dir, _firstLabel: first ? String(first.value == null ? '' : first.value) : '',
          });
          continue;
        }
        const nums = all.map(x => x.numeric).filter(v => v != null && isFinite(v));
        const st = _taStats(nums);
        const byDate = [...all].sort((a, b) => String(a.test && a.test.testDate || '').localeCompare(String(b.test && b.test.testDate || '')));
        const first = byDate.find(x => x.numeric != null);
        const failN = all.filter(x => x.pf === 'fail').length;
        const numeric = !st.n ? cur.numeric : agg === 'mean' ? st.mean : agg === 'median' ? st.median : cur.numeric;
        const dir = (agg === 'trend' && first && cur.numeric != null && first.numeric != null && first !== cur) ? Math.sign(cur.numeric - first.numeric) : 0;
        row.byParam.set(param, {
          ...cur, numeric, value: numeric != null ? numeric : cur.value,
          pf: cur.pf === 'fail' ? 'fail' : failN ? 'warn' : cur.pf,
          _agg: agg, _all: all, _aggN: all.length, _sd: st.std, _min: st.min, _max: st.max, _failN: failN, _trendDir: dir,
          _firstVal: first ? first.numeric : null,
        });
      }
    }
    delete row.latest; delete row.reports; delete row.all;
  }
  return rows;
}

// The Coverage columns, in order (screen and CSV).
function _taCoverageParams(rows, flat) {
  const armOf = new Map(); const names = new Set();
  for (const { byParam } of rows.values()) for (const [p, c] of byParam) { names.add(p); if (c && c._armOf) armOf.set(p, c._armOf); }
  return _taOrderParams([...names], flat, armOf);
}

// A column head wraps between words, never inside "25 °C" or "60 %", and the " · " stays on the parameter's line:
// "pH ·" / "25 °C", not "pH ·" / "25" / "°C" (52d).
function _taHeadText(p) {
  return esc(p).replace(/ · /g, '\u00a0· ').replace(/(\d) (°|%)/g, '$1\u00a0$2');
}
function _taRenderCoverage(tests) {
  const grain = _taState.coverageGrain || 'sample';
  const grainBtns = _taSegHtml(_TA_GRAINS, grain, '_taSetCoverageGrain', flMsg("ui.ta.cov_rows", null, "Rows"), true);

  // Build row buckets keyed by the grain id. Each entry collects
  // measurements indexed by (parameter name → most recent measurement).
  _taCovReg.clear();
  const flat = _taFlattenMeasurements(tests);
  const rows = _taCoverageRows(flat, grain);
  // Column set: every parameter measured anywhere in the cohort, in the
  // Compare / DOE Matrix order (13i) — it was A–Z, case-sensitive, so pH came last.
  const shown = _taCovShown(rows, flat);
  if (!shown) {
    return `<div style="padding:20px;text-align:center;color:var(--text-muted)">${flMsg('ui.ta.no_measurements', null, "No measurements in the cohort yet.")}</div>`;
  }
  const { params, sortedRows, only, counts: colN } = shown;
  _taCovLastCols = shown.allCols;
  const covSort = _taCovParseSort();
  // The sorted column carries the app's one sort mark (sortIndicatorHtml), as every list does (14 Nov).
  const sortAttr = key => (covSort && covSort.key === key ? ` data-sort-dir="${covSort.dir}"` : '');
  const sortIcon = key => (covSort && covSort.key === key && typeof sortIndicatorHtml === 'function' ? sortIndicatorHtml(covSort.dir) : '');
  const nounRow = grain === 'formulation' ? 'formula' : grain;

  // Header cells use multi-line wrapping (instead of ellipsis-truncate)
  // so long parameter names like "Yellowness Index (ASTM E313)" wrap to
  // 2-3 lines rather than getting clipped. Each header is sortable +
  // gets a resize handle on its right edge.
  const headCounts = _taState.covHeadCounts !== false;
  const headerCells = params.map(p => {
    const n = colN.get(p) || 0, on = only === p;
    const nTip = on ? flMsg('ui.ta.cov_n_tip_on', { n }, `Only the ${n} tested for this · click for all rows`) : flMsg('ui.ta.cov_n_tip_off', { n, total: sortedRows.length, noun: nounRow + (sortedRows.length === 1 ? '' : 's') }, `${n} of ${sortedRows.length} ${nounRow}${sortedRows.length === 1 ? '' : 's'} tested · click for only these`);
    // The count under the head (off in Σ Totals; the one in use stays, so the filter can be undone there).
    const countBtn = headCounts || on ? `<button type="button" class="ta-cov-n${on ? ' on' : ''}" data-no-report onclick="event.stopPropagation();_taCovOnlyFrom(this)" data-tip="${esc(nTip)}">${n}</button>` : '';
    return `<th class="sortable multiline" data-cov-key="${esc(p)}"${sortAttr(p)} data-tip="${esc(p)}" data-tip-cropped onclick="_taCovSortBy(this)" draggable="true" ondragstart="_taCovColDragStart(event)" ondragover="_taCovColDragOver(event)" ondragleave="_taCovColDragLeave(event)" ondrop="_taCovColDrop(event)" ondragend="_taCovDragEnd()">${_taHeadText(p)}${countBtn}${sortIcon(p)}${_taResizeHandleHtml()}</th>`;
  }).join('');

  const bodyRows = sortedRows.map(row => {
    const cells = params.map((p, pi) => {
      const cell = row.byParam.get(p);
      if (!cell) return `<td class="ta-cov-cell ta-cov-empty" data-sort-val="" title="${flMsg('ui.ta.cov_no_meas', { p: esc(p), row: esc(row.label) }, "No " + esc(p) + " measurement on " + esc(row.label))}">—</td>`;
      const bg = _TA_PF_BG[cell.pf] || 'var(--dk-subtle, #f8fafc)';
      const fg = _TA_PF_FG[cell.pf] || 'var(--text)';
      const sym = { pass: '✓', fail: '✕', untested: '—', warn: '✓' }[cell.pf] || '';
      const display = _taCellText(cell);
      const aggN = cell._aggN || 0;   // > 1 only in a history aggregation (mean / median / trend)
      // Aggregation reveal: a cell can silently stand in for several values —
      // replicates (same param measured >1× in that report, collapsed to a
      // mean by _taFlattenMeasurements → carries _repCount / _reps) and/or a
      // reduced series/distribution (time_series → final point, distribution
      // → D50). Mark those cells (×n / final / D50) and spell out the maths in
      // the tooltip so the number is never a black box. Single plain readings
      // are untouched.
      // Markers are clickable: they open the parameter drill-down modal
      // (openParamDetail) so you can see EVERY underlying reading + the
      // over-time trend — i.e. exactly how the aggregation was done. The
      // drill args ride as data-tl-* (read by openParamDetailFromEl), which
      // dodges any quoting issue with parameter names. stopPropagation so the
      // marker opens the breakdown while the rest of the cell opens the test.
      const repN = cell._repCount || 0;
      const tieN = cell._tieCount || 0;
      // Each marker's tooltip says what it counts (Jun, 2026-10-17: ×n vs n= read alike; a label in
      // the table was too busy): ×n = several readings at one point in time, n= = readings over time.
      const drill = (tip) => `data-tl-level="${grain}" data-tl-id="${esc(String(row.id))}" data-tl-param="${esc(cell.parameter)}" onclick="event.stopPropagation();openParamDetailFromEl(this)" title="${esc(tip)}"`;
      const drillAttrs = drill(flMsg('ui.ta.cov_drill_tip', { p: cell.parameter }, `Show all readings + trend for ${cell.parameter}`));
      let marker = '', aggLines = '';
      if (aggN > 1) {
        // Every reading behind the value → the shared readings menu (n= badge).
        const cid = `ta-cc-${String(row.id)}-${pi}`;
        _taCovReg.set(cid, { title: `${row.label} · ${cell.parameter}`, unit: cell.unit, readings: cell._all.map(x => ({
          value: x.numeric != null ? x.numeric : x.value, unit: x.unit, testId: x.test && x.test.id,
          reportName: x.test && (x.test.reportName || x.test.uid), sampleUid: x.sample && x.sample.uid,
          date: String(x.test && x.test.testDate || '').slice(0, 10), pf: x.pf })) });
        marker += (typeof flReadingsBadgeHtml === 'function') ? flReadingsBadgeHtml(aggN, `_taCovReadings(this)`, '', `ta:${cid}`, { title: flMsg('ui.ta.cov_n_badge_tip', { n: aggN }, `${aggN} readings over time, summarised here. Click to list them.`) }) : `<sup class="ta-cov-rep">n=${aggN}</sup>`;
        const a = cell._agg;
        const gr = _taGraded(cell);
        const dirTxt = cell._trendDir > 0 ? flMsg('ui.stab.up_lc', null, "up") : cell._trendDir < 0 ? flMsg('ui.stab.down_lc', null, "down") : flMsg('ui.ta.dir_flat', null, "flat");
        aggLines += (gr && cell.type === 'ordinal' && (a === 'mean' || a === 'median')) ? flMsg('ui.ta.cov_agg_med_grade', { n: aggN }, `\nmedian grade of ${aggN} readings, by position on the scale (ranks are not averaged)`)
          : (gr && (a === 'mean' || a === 'median')) ? flMsg('ui.ta.cov_agg_latest_text', { n: aggN }, `\nlatest of ${aggN} readings (a text result is not averaged)`)
          : a === 'mean' ? flMsg('ui.ta.cov_agg_mean', { n: aggN }, `\nmean of ${aggN} readings`) + (cell._sd ? flMsg('ui.ta.cov_agg_sd', { sd: _taFmt(cell._sd) }, ` (±SD ${_taFmt(cell._sd)})`) : '')
          : a === 'median' ? flMsg('ui.ta.cov_agg_median', { n: aggN, min: _taFmt(cell._min), max: _taFmt(cell._max) }, `\nmedian of ${aggN} readings [${_taFmt(cell._min)}–${_taFmt(cell._max)}]`)
          : flMsg('ui.ta.cov_agg_trend', { first: gr ? cell._firstLabel : _taFmt(cell._firstVal), dir: dirTxt, n: aggN }, `\nlatest reading; first was ${gr ? cell._firstLabel : _taFmt(cell._firstVal)} (${dirTxt} over ${aggN} readings)`);
        aggLines += cell._failN ? flMsg('ui.ta.cov_agg_fail', { n: cell._failN, total: aggN }, `\n${cell._failN} of ${aggN} readings failed`) + (cell.pf === 'warn' ? flMsg('ui.ta.cov_agg_latest_pass', null, ', the latest passes') : '') : flMsg('ui.ta.cov_agg_all_pass', null, '\nall readings pass');
      } else if (tieN > 1) {
        const stT = _taStats(cell._tied.map(x => x.numeric));
        const each = cell._tied.map(x => `${x.test.uid || 'test'} ${_taCellText(x, true)}`).join(', ');
        const failT = cell._tied.filter(x => x.pf === 'fail').length;
        const dTxt = String(cell.testDate).slice(0, 10);
        const pickTxt = cell.type === 'ordinal' ? flMsg('ui.asm.median_grade', null, "median grade") : flMsg('ui.ta.most_freq', null, "the most frequent");
        marker += `<sup class="ta-cov-rep ta-cov-agg-btn" ${drill(flMsg('ui.ta.cov_tie_drill_tip', { n: tieN, date: dTxt }, `${tieN} reports on ${dTxt}, combined here. Click for every reading + trend.`))}>×${tieN}</sup>`;
        aggLines += _taGraded(cell)
          ? flMsg('ui.ta.cov_tie_graded', { n: tieN, date: dTxt, each, pick: pickTxt }, `\n${tieN} reports on ${dTxt}: ${each} → ${pickTxt}`)
          : flMsg('ui.ta.cov_tie_mean', { n: tieN, date: dTxt, each }, `\nmean of ${tieN} reports on ${dTxt}: ${each}`) + (stT.std ? flMsg('ui.ta.cov_agg_sd', { sd: _taFmt(stT.std) }, ` (±SD ${_taFmt(stT.std)})`) : '');
        aggLines += flMsg('ui.ta.cov_pf_line', { verdict: failT ? flMsg('ui.ta.cov_consensus_fail', { n: failT, total: tieN }, `consensus fail (${failT} of ${tieN} failing)`) : flMsg('ui.ta.cov_all_pass', null, "all pass") }, `\npass/fail: ${failT ? `consensus fail (${failT} of ${tieN} failing)` : 'all pass'}`);
      }
      if (repN > 1) {
        const st = _taStats((cell._reps || []).map(r => r.numeric));
        const readings = (cell._reps || []).map(r => _taGraded(r) ? _taCellText(r, true) : _taFmt(r.numeric)).filter(v => v !== '—').join(', ');
        const failN = (cell._reps || []).filter(r => r.pf === 'fail').length;
        const pickTxt = cell.type === 'ordinal' ? flMsg('ui.asm.median_grade', null, "median grade") : flMsg('ui.ta.most_freq', null, "the most frequent");
        marker += `<sup class="ta-cov-rep ta-cov-agg-btn" ${drill(flMsg('ui.ta.cov_rep_drill_tip', { n: repN }, `${repN} replicate readings in one report, combined here. Click for every reading + trend.`))}>×${repN}</sup>`;
        aggLines += _taGraded(cell)
          ? flMsg('ui.ta.cov_rep_graded', { n: repN, readings, pick: pickTxt }, `\n${repN} readings: ${readings} → ${pickTxt}`)
          : flMsg('ui.ta.cov_rep_mean', { n: repN, readings }, `\nmean of ${repN} readings: ${readings}`) + (st.std ? flMsg('ui.ta.cov_agg_sd', { sd: _taFmt(st.std) }, ` (±SD ${_taFmt(st.std)})`) : '');
        aggLines += flMsg('ui.ta.cov_pf_line', { verdict: failN ? flMsg('ui.ta.cov_consensus_fail', { n: failN, total: repN }, `consensus fail (${failN} of ${repN} failing)`) : flMsg('ui.ta.cov_agg_all_pass', null, "all readings pass") }, `\npass/fail: ${failN ? `consensus fail (${failN} of ${repN} failing)` : 'all readings pass'}`);
      }
      if (cell.reduced) {
        const rl = cell.redLabel || 'repr';
        marker += `<sup class="ta-cov-red ta-cov-agg-btn" ${drillAttrs}>${esc(rl)}</sup>`;
        aggLines += `\n${flRedText(rl)}`;
      }
      const title = `${cell.parameter} = ${_taCellText(cell, true)} ${cell.unit}`.trim()
        + (cell.testDate ? flMsg('ui.ta.cov_title_latest', { date: String(cell.testDate).slice(0, 10) }, `\nlatest reading (${String(cell.testDate).slice(0, 10)})`) + (cell._nAll > 1 ? flMsg('ui.ta.cov_title_of', { n: cell._nAll }, ` of ${cell._nAll} reports that measured it`) : '') : '')
        + aggLines
        + flMsg('ui.ta.cov_title_open', { uid: cell.test.uid || 'test' }, `\n${cell.test.uid || 'test'} · click to open`) + (aggN > 1 ? flMsg('ui.ta.cov_title_latest_report', null, ' the latest report') : '')
        + (aggN > 1 ? flMsg('ui.ta.cov_title_n_click', null, ' · click n= for every reading') : marker ? flMsg('ui.ta.cov_title_badge_click', null, ' · click the badge for all readings + trend') : '');
      // data-sort-val carries the raw numeric value for clean sorting —
      // the cell's visible content includes the symbol prefix which would
      // otherwise pollute string-based sort comparisons.
      // Stable id (rowId + column index) so a Back press can flash exactly the
      // cell the user drilled in from — see _taCovCellClick / navigateWithReturn.
      const cellId = `ta-cc-${esc(String(row.id))}-${pi}`;
      const arrow = cell._agg === 'trend' && cell._trendDir ? `<span class="fl-ar ${cell._trendDir > 0 ? 'fl-ar-ne' : 'fl-ar-se'}" aria-hidden="true" style="margin-left:2px"></span>` : '';
      const extra = cell._agg === 'mean' && aggN > 1 && cell._sd ? `<span style="font-size:10px;opacity:.75"> ±${esc(_taFmt(cell._sd))}</span>` : '';
      return `<td id="${cellId}" class="ta-cov-cell ta-cov-cell-clickable" data-sort-val="${esc(cell.type === 'ordinal' && cell.rank != null ? cell.rank : cell.numeric != null ? cell.numeric : _taCellText(cell, true))}" onclick="_taCovCellClick(this,'${cell.test.id}')" title="${esc(title)}" style="background:${bg};color:${fg}">${sym ? `<span class="ta-cov-cell-sym">${sym}</span>` : ''}${esc(display)}${extra}${arrow}${marker}</td>`;
    }).join('');
    const nT = params.reduce((k, p) => k + (row.byParam.has(p) ? 1 : 0), 0);
    return `<tr data-ta-ret="cov:${esc(grain)}:${esc(String(row.id))}">
      <td class="ta-cov-rowhead">${_taEntityLink(grain, row.id, row.label)}</td>
      ${cells}
      <td class="ta-cov-tested">${nT}/${params.length}</td>
    </tr>`;
  }).join('');

  // Σ Totals: one figure per column over the rows shown (off unless picked).
  const footRow = _taCovFootKind() ? _taCovFootHtml(_taCovFootKind(), params, sortedRows, nounRow) : '';

  // Coverage stat: how many cells are filled vs empty in the matrix.
  const totalCells = sortedRows.length * params.length;
  let filledCells = 0;
  sortedRows.forEach(r => params.forEach(p => { if (r.byParam.has(p)) filledCells++; }));
  const coverPct = totalCells ? ((filledCells / totalCells) * 100).toFixed(0) : '0';

  // Controls row (what the rows are, what a cell shows) with the coverage
  // summary on the right; one muted legend line under it saying how to read
  // a cell. Pick-one controls use the shared segmented toggle.
  const aggK = _taCellAgg();
  const cellDef = aggK === 'latest' ? flMsg('ui.ta.cov_def_latest', null, "latest reading (same-day reports averaged)")
    : aggK === 'mean' ? flMsg('ui.ta.cov_def_mean', null, "mean ± σ of every reading") : aggK === 'median' ? flMsg('ui.ta.cov_def_median', null, "median of every reading") : flMsg('ui.ta.cov_def_trend', null, "latest reading, arrow = direction vs the first");
  const nounP = `${grain === 'formulation' ? 'formula' : grain}${sortedRows.length === 1 ? '' : 's'}`;
  // How to read a cell: in the ⓘ's tip (Jun, 14 Nov: the grey line under the controls cost a row); on paper, a line.
  // How to read a cell: a short key in the ⓘ popover, one mark per line (Dan, 11 Dec: the tip was a "·" chain with
  // click and drag mechanics in it). On paper, the print-only line below.
  const legendKey = `<div class="ta-key"><div class="ta-key-head">${flMsg('ui.ta.cov_legend_cell', { def: esc(cellDef) }, "Cell: " + esc(cellDef))}</div>`
    + `<div><span class="ta-key-m" style="color:var(--dk-green-fg, #15803d)">✓</span>${flMsg('ui.test.tile_pass', null, "Pass")}</div>`
    + `<div><span class="ta-key-m" style="color:var(--dk-red-fg, #b91c1c)">✕</span>${flMsg('ui.test.tile_fail', null, "Fail")}</div>`
    + (aggK === 'latest' ? '' : `<div><span class="ta-key-m" style="color:var(--dk-amber-fg, #b45309)">✓</span>${flMsg('ui.ta.cov_earlier_fail', null, "Earlier failures, latest passes")}</div>`)
    + `<div><span class="ta-key-m">—</span>${flMsg('ui.ta.cov_not_measured', null, "Not measured")}</div></div>`;
  return `
    <div style="display:flex;gap:10px 18px;align-items:center;flex-wrap:wrap;margin-bottom:6px">
      ${_taCtlHtml(flMsg('ui.ta.cov_rows', null, "Rows"), grainBtns)}
      ${_taCtlHtml(flMsg('ui.ta.cov_cell_value', null, "Cell value"), _taAggBtnsHtml())}
      ${_taCtlHtml(flMsg('ui.ta.cov_sort_cols', null, "Sort columns"), _taSegHtml([['default', flMsg('ui.find.default_cond', null, "Default"), flMsg('ui.ta.cov_by_panel', null, "By test panel, as in Compare")], ['az', 'A–Z'], ['tested', flMsg('ui.ta.cov_most_tested', null, "Most tested")]].concat((_taState.covColCustom || []).length ? [['custom', flMsg('ui.ta.cov_custom', null, "Custom"), flMsg('ui.ta.cov_dragged', null, "The order you dragged")]] : []), ['az', 'tested', 'custom'].includes(_taState.covColOrder) ? _taState.covColOrder : 'default', '_taSetCovColOrder', flMsg('ui.ta.cov_sort_cols', null, "Sort columns"), true))}
      ${_taCovTotalsMenuHtml()}
      ${only ? `<span class="ta-cov-only" data-no-report>${flMsg('ui.ta.cov_only_tested', null, "Only tested for")} <strong>${esc(only)}</strong><button type="button" onclick="_taCovOnlyClear()" aria-label="${flMsg('ui.ta.cov_show_all_rows', null, "Show all rows")}" data-tip="${flMsg('ui.ta.cov_show_all_rows', null, "Show all rows")}"><span class="fl-cross" aria-hidden="true"></span></button></span>` : ''}
      <span class="print-only" data-ta-stat style="display:inline-flex;align-items:center;gap:2px;font-size:12px;color:var(--text-muted);white-space:nowrap" data-tip="${filledCells} of ${totalCells} cells · ${sortedRows.length} ${nounP} × ${params.length} parameter${params.length === 1 ? '' : 's'}"><span>${flMsg('ui.ta.cov_covered', { pct: coverPct }, `${coverPct}% covered`)}</span>${_taInfoKeyBtnHtml(flMsg('ui.ta.cov_how_to_read', null, "How to read it"), legendKey)}</span>
    </div>
    <div class="print-only" style="font-size:11.5px;color:var(--dk-faint, #94a3b8);margin-bottom:10px">${flMsg('ui.ta.cov_print_legend', { def: cellDef }, `Cell = ${cellDef} · ✓ pass · ✕ fail`)}${aggK === 'latest' ? '' : flMsg('ui.ta.cov_print_amber', null, ' · amber = earlier failures, latest passes')}${flMsg('ui.ta.cov_print_not_meas', null, ' · — not measured')}</div>
    <!-- 9px: the card's 10px less its 1px border, so the table (and the total row's cells) follow the border's inner curve; 8px let them paint over it and thin the corner (14 Nov). -->
    <div id="ta-cov-scroll" class="table-wrap" data-fl-measured style="max-height:max(320px, calc(100vh - 340px));overflow:auto;border-top:1px solid var(--border);border-radius:0 0 9px 9px;background:var(--dk-surface, #fff);margin:8px -16px -14px;padding-bottom:12px">
      <table class="ta-cov-table ta-data-table">
        <thead><tr>
          <th class="ta-cov-rowhead sortable" data-cov-key="__label"${sortAttr('__label')} onclick="_taCovSortBy(this)">${grain === 'formulation' ? flMsg('ui.col.formula', null, "Formula") : grain.charAt(0).toUpperCase() + grain.slice(1)}${sortIcon('__label')}${_taResizeHandleHtml()}</th>
          ${headerCells}
          <th class="sortable ta-cov-tested" data-cov-key="__tested"${sortAttr('__tested')} onclick="_taCovSortBy(this)" data-tip="${flMsg('ui.ta.cov_tested_tip', { n: params.length }, `Parameters with a reading, of the ${params.length} shown`)}">${flMsg('ui.ta.cov_tested_col', null, "Tested")}${sortIcon('__tested')}</th>
        </tr></thead>
        <tbody>${bodyRows}</tbody>${footRow ? `<tfoot>${footRow}</tfoot>` : ''}
      </table>
    </div>`;
}

// Readings behind each aggregated coverage cell (rebuilt on every render),
// opened from the cell's n= badge through the shared readings menu.
const _taCovReg = new Map();
function _taCovReadings(btn) {
  const td = btn && btn.closest ? btn.closest('td') : null;
  const e = td && _taCovReg.get(td.id);
  if (e && typeof flReadingsMenu === 'function') flReadingsMenu(btn, e.readings, { title: esc(e.title), unit: e.unit });
}
function _taSetCoverageGrain(g) {
  _taState.coverageGrain = g; _taPersist(); _taRefreshModeBody();
}

// ---- Σ Totals (Jun, 14 Nov): the counts under the heads (optional) and a total row like Excel's ----
// No Sum: adding up readings (viscosities, pH) means nothing. Mean / median / min / max take numbers only; a ranked
// scale or a text result shows —. Pass rate counts an amber cell (latest passes) as a pass.
const _TA_COV_FOOT = { count: flMsg('ui.ta.foot_count', null, "Count"), pass: flMsg('ui.test.pass_rate', null, "Pass rate"), mean: flMsg('ui.ta.foot_mean', null, "Mean"), median: flMsg('ui.ta.foot_median', null, "Median"), min: flMsg('ui.ta.foot_min', null, "Min"), max: flMsg('ui.ta.foot_max', null, "Max") };
// The total row in use, or '' (an own key only: a stored 'constructor' found Object's and drew a broken row, QA 14 Nov).
function _taCovFootKind(k) { k = k === undefined ? _taState.covFoot : k; return typeof k === 'string' && Object.prototype.hasOwnProperty.call(_TA_COV_FOOT, k) ? k : ''; }
function _taCovFootVal(kind, cells, rowsN, noun) {
  if (kind === 'count') return { text: String(cells.length), raw: cells.length, tip: flMsg('ui.ta.cov_n_tip_off', { n: cells.length, total: rowsN, noun: noun + (rowsN === 1 ? '' : 's') }, `${cells.length} of ${rowsN} ${noun}${rowsN === 1 ? '' : 's'} tested · click for only these`) };
  if (kind === 'pass') {
    const v = cells.filter(c => c.pf === 'pass' || c.pf === 'fail' || c.pf === 'warn');
    if (!v.length) return { text: '—', tip: cells.length ? flMsg('ui.ta.cov_no_verdict', null, 'No pass / fail verdict here') : '' };
    const ok = v.filter(c => c.pf !== 'fail').length;
    return { text: Math.round(100 * ok / v.length) + '%', raw: Math.round(1000 * ok / v.length) / 10 + '%', tip: flMsg('ui.ta.cov_ok_of', { ok, total: v.length }, `${ok} of ${v.length} pass`) };
  }
  const xs = cells.filter(c => c.type !== 'ordinal' && c.numeric != null && isFinite(c.numeric)).map(c => +c.numeric).sort((a, b) => a - b);
  if (!xs.length) return { text: '—', tip: cells.length ? flMsg('ui.ta.cov_not_numbers', null, 'Not numbers here') : '' };
  const val = kind === 'mean' ? xs.reduce((a, b) => a + b, 0) / xs.length
    : kind === 'median' ? (xs.length % 2 ? xs[(xs.length - 1) / 2] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2)
    : kind === 'min' ? xs[0] : xs[xs.length - 1];
  return { text: _taFmt(val), raw: +val.toPrecision(12), tip: flMsg('ui.ta.cov_foot_of', { kind: _TA_COV_FOOT[kind], n: xs.length }, `${_TA_COV_FOOT[kind]} of ${xs.length} value${xs.length === 1 ? '' : 's'}`) };
}
function _taCovFootHtml(kind, params, rows, noun) {
  const cellsOf = p => rows.map(r => r.byParam.get(p)).filter(Boolean);
  const tds = params.map(p => {
    const cs = cellsOf(p), v = _taCovFootVal(kind, cs, rows.length, noun);
    if (kind === 'count' && cs.length) return `<td class="ta-cov-foot-cell" data-cov-key="${esc(p)}"><button type="button" class="ta-cov-foot-n" onclick="_taCovOnlyFrom(this)" data-tip="${esc(v.tip)}">${v.text}</button></td>`;
    return `<td class="ta-cov-foot-cell"${v.tip ? ` data-tip="${esc(v.tip)}"` : ''}>${esc(v.text)}</td>`;
  }).join('');
  // The Tested column: every reading shown (Count), or the pass rate of all of them.
  const all = rows.flatMap(r => params.map(p => r.byParam.get(p)).filter(Boolean));
  const last = kind === 'count' ? String(all.length) : kind === 'pass' ? _taCovFootVal('pass', all, 0, noun).text : '';
  return `<tr class="ta-cov-foot"><td class="ta-cov-rowhead">${_TA_COV_FOOT[kind]}</td>${tds}<td class="ta-cov-tested">${last}</td></tr>`;
}
function _taCovTotalsMenuHtml() {
  const foot = _taCovFootKind();
  const heads = _taState.covHeadCounts !== false;
  const item = (onclick, label, on, sep) => `<button type="button" class="fl-menu-item${sep ? ' fl-menu-sep' : ''}${on ? ' is-on' : ''}" onclick="${onclick}" role="menuitemcheckbox" aria-checked="${!!on}"><span class="fl-menu-main"><span class="ta-tick" aria-hidden="true">${on ? '✓' : ''}</span><strong>${label}</strong></span></button>`;
  // Styled as the pick-one toggles beside it (a one-button group), not a .btn (Arial, a wider gap): 14 Nov.
  return `<span data-no-report class="fl-seg-group sm"><button type="button" class="fl-seg ta-totals-btn" aria-haspopup="true" aria-expanded="false" onclick="flMenuToggle('ta-cov-totals-dd', event)" data-tip="${flMsg('ui.ta.cov_totals_tip', null, "Counts under the heads, and a total row")}">Σ ${foot ? _TA_COV_FOOT[foot] : flMsg('ui.ta.cov_totals', null, "Totals")}<span class="fl-menu-chev" aria-hidden="true"></span></button>
    <div id="ta-cov-totals-dd" class="fl-menu tc-dropdown ta-totals-menu" style="min-width:190px">
      ${item(`_taSetCovHeadCounts(${!heads})`, flMsg('ui.ta.cov_head_counts', null, "Counts under the heads"), heads)}
      <div class="ta-menu-cap">${flMsg('ui.ta.cov_total_row', null, "Total row")}</div>
      ${item(`_taSetCovFoot('')`, flMsg('ui.common.none', null, "None"), !foot)}
      ${Object.keys(_TA_COV_FOOT).map(k => item(`_taSetCovFoot('${k}')`, _TA_COV_FOOT[k], foot === k)).join('')}
    </div></span>`;
}
function _taSetCovHeadCounts(on) { _taState.covHeadCounts = !!on; _taPersist(); _taRefreshModeBody(); }
function _taSetCovFoot(k) { _taState.covFoot = _taCovFootKind(k); _taPersist(); _taRefreshModeBody(); }

// ---- Coverage order (Jun, 14 Nov): sort the rows, sort or drag the columns, keep the rows tested for one ----
let _taCovLastCols = [];   // the full column order last drawn (a drag moves within it, hidden columns included)
// What the matrix shows, for the page and its CSV alike: only the rows tested for one parameter (and then only the
// columns they have), the columns in the chosen order, the rows by a column's values or by the row order. Null: empty.
function _taCovShown(rows, flat) {
  const allParams = _taCoverageParams(rows, flat);
  if (!rows.size || !allParams.length) return null;
  const only = _taState.covOnly && allParams.includes(_taState.covOnly) ? _taState.covOnly : '';
  const kept = [...rows.values()].filter(r => !only || r.byParam.has(only));
  const cols = _taCovOrderCols(allParams, kept);
  const params = only ? cols.params.filter(p => cols.counts.get(p) > 0) : cols.params;
  return { params, sortedRows: _taCovOrderRows(kept, params), only, counts: cols.counts, allCols: cols.params };
}
function _taCovParseSort() {
  const s = String(_taState.covSort || ''), i = s.indexOf('|');
  return i > 0 ? { dir: s.slice(0, i) === 'desc' ? 'desc' : 'asc', key: s.slice(i + 1) } : null;
}
// A cell's value to sort by: a ranked scale's position, the number, else its text.
function _taCovSortVal(cell) {
  if (!cell) return null;
  return cell.type === 'ordinal' && cell.rank != null ? cell.rank : cell.numeric != null ? cell.numeric : _taCellText(cell, true);
}
function _taCovOrderCols(params, rows) {
  const n = new Map(params.map(p => [p, 0]));
  rows.forEach(r => params.forEach(p => { if (r.byParam.has(p)) n.set(p, n.get(p) + 1); }));
  const o = _taState.covColOrder;
  let out = params.slice();
  if (o === 'az') out.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
  else if (o === 'tested') out.sort((a, b) => n.get(b) - n.get(a));   // stable: ties keep the default order
  else if (o === 'custom') {
    const c = (_taState.covColCustom || []).filter(p => n.has(p));
    out = c.concat(params.filter(p => !c.includes(p)));   // a parameter new since the drag goes last
  }
  return { params: out, counts: n };
}
function _taCovOrderRows(list, params) {
  const byLabel = (a, b) => (a.label || '').localeCompare(b.label || '', undefined, { numeric: true, sensitivity: 'base' });
  const tested = new Map(list.map(r => [r, params.reduce((k, p) => k + (r.byParam.has(p) ? 1 : 0), 0)]));
  const s = _taCovParseSort();
  if (s && (s.key === '__label' || s.key === '__tested' || params.includes(s.key))) {
    const sign = s.dir === 'desc' ? -1 : 1;
    if (s.key === '__label') return list.sort((a, b) => sign * byLabel(a, b));
    if (s.key === '__tested') return list.sort((a, b) => sign * (tested.get(a) - tested.get(b)) || byLabel(a, b));
    const vals = new Map(list.map(r => [r, _taCovSortVal(r.byParam.get(s.key))]));
    const empty = v => v == null || v === '' || v === '—';
    // Pair by pair: two numbers as numbers, a number before text, text A–Z (QA 14 Nov: one "<0.1" in a column made
    // every number sort as text, "10" before "9").
    const num = v => (typeof v === 'number' ? v : (/^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*$/i.test(String(v)) ? parseFloat(v) : NaN));
    return list.sort((a, b) => {
      const va = vals.get(a), vb = vals.get(b), ea = empty(va), eb = empty(vb);
      if (ea || eb) return ea && eb ? byLabel(a, b) : ea ? 1 : -1;   // untested last, either way
      const na = num(va), nb = num(vb), ia = isFinite(na), ib = isFinite(nb);
      const c = ia && ib ? na - nb : ia ? -1 : ib ? 1 : String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' });
      return sign * c || byLabel(a, b);
    });
  }
  if (_taState.covRowOrder === 'tested') return list.sort((a, b) => tested.get(b) - tested.get(a) || byLabel(a, b));
  return list.sort(byLabel);
}
function _taCovSortBy(th) {
  const key = th && th.getAttribute('data-cov-key');
  if (!key) return;
  const s = _taCovParseSort();
  const dir = s && s.key === key ? (s.dir === 'asc' ? 'desc' : 'asc') : (key === '__tested' ? 'desc' : 'asc');
  _taState.covSort = dir + '|' + key; _taPersist(); _taRefreshModeBody();
}
// Rows sort by their headers (Sample A–Z, Tested most first); this toggle left the controls row (Jun, 14 Nov: one row).
function _taSetCovRowOrder(k) {
  _taState.covRowOrder = k === 'tested' ? 'tested' : 'az'; _taState.covSort = ''; _taPersist(); _taRefreshModeBody();
}
function _taSetCovColOrder(k) {
  if (k === 'custom' && !(_taState.covColCustom || []).length) return;
  _taState.covColOrder = ['az', 'tested', 'custom'].includes(k) ? k : 'default'; _taPersist(); _taRefreshModeBody();
}
function _taCovOnlyFrom(btn) {
  const th = btn && btn.closest('[data-cov-key]'), p = th && th.getAttribute('data-cov-key');
  if (!p) return;
  _taState.covOnly = _taState.covOnly === p ? '' : p; _taPersist(); _taRefreshModeBody();
}
function _taCovOnlyClear() { _taState.covOnly = ''; _taPersist(); _taRefreshModeBody(); }
// Drag a column head onto another: it lands before or after it (by which half), and the order becomes Custom.
let _taCovDragKey = null;
function _taCovDropMarks() { document.querySelectorAll('.ta-cov-drop-before, .ta-cov-drop-after').forEach(x => x.classList.remove('ta-cov-drop-before', 'ta-cov-drop-after')); }
function _taCovColDragStart(e) {
  if (_taColResizeState || (e.target && e.target.closest && e.target.closest('.col-resize-handle, .ta-cov-n'))) { e.preventDefault(); return; }
  const th = e.currentTarget;
  _taCovDragKey = th.getAttribute('data-cov-key');
  try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', _taCovDragKey); } catch (_) {}
  th.classList.add('ta-cov-dragging');
}
function _taCovColDragOver(e) {
  if (!_taCovDragKey) return;
  e.preventDefault();
  const th = e.currentTarget, r = th.getBoundingClientRect(), after = e.clientX > r.left + r.width / 2;
  if (th.classList.contains(after ? 'ta-cov-drop-after' : 'ta-cov-drop-before')) return;
  _taCovDropMarks();
  if (th.getAttribute('data-cov-key') !== _taCovDragKey) th.classList.add(after ? 'ta-cov-drop-after' : 'ta-cov-drop-before');
}
function _taCovColDragLeave(e) { const th = e.currentTarget; if (!th.contains(e.relatedTarget)) th.classList.remove('ta-cov-drop-before', 'ta-cov-drop-after'); }
function _taCovColDrop(e) {
  e.preventDefault();
  const th = e.currentTarget, to = th.getAttribute('data-cov-key'), from = _taCovDragKey;
  const r = th.getBoundingClientRect(), after = e.clientX > r.left + r.width / 2;
  _taCovDragEnd();
  if (!from || !to || from === to) return;
  const order = _taCovLastCols.filter(p => p !== from);
  const at = order.indexOf(to);
  if (at < 0) return;
  order.splice(at + (after ? 1 : 0), 0, from);
  _taState.covColCustom = order; _taState.covColOrder = 'custom'; _taPersist(); _taRefreshModeBody();
}
function _taCovDragEnd() {
  _taCovDragKey = null; _taCovDropMarks();
  document.querySelectorAll('.ta-cov-dragging').forEach(x => x.classList.remove('ta-cov-dragging'));
}
function _taSetRankingsZoom(on) {
  _taState.rankingsZoom = !!on; _taPersist(); _taRefreshModeBody();
}

// Open a coverage cell's test report, remembering the cell so a Back press
// scrolls to + yellow-flashes it (navigateWithReturn → _applyReturnHint). The
// cell's stable id survives the matrix re-render, so the selector still resolves.
function _taCovCellClick(el, testId) {
  const sel = (el && el.id && typeof CSS !== 'undefined' && CSS.escape) ? ('#' + CSS.escape(el.id)) : null;
  if (typeof navigateWithReturn === 'function' && sel) navigateWithReturn('test-detail', testId, sel);
  else navigate('test-detail', testId);
}

// ============================================================
// MODE A — PARAMETER RANKINGS
// ============================================================
// Pick a parameter + grain. Show every item that measured that
// parameter as a horizontal bar, sorted descending, bars tinted by
// pass/fail. Side stats + box plot for distribution. Click a bar to
// open the test report.
// Rankings' readings (13i): ranked scales carry their scale position as the
// number, and run-condition arms are their own parameters ("Viscosity · 40 °C").
function _taRankingsFlat(tests) {
  return _taSplitArms(_taFlattenMeasurements(tests, { ordinalRank: true }));
}
// The parameter dropdown: sections by measurement type, A–Z within each (FL_PICKER_ORDER, 14 Nov), each
// condition right after its parameter, each option with its reading count.
function _taRankingsParamOpts(flat, counts, active) {
  const opt = (p) => `<option value="${esc(p)}"${p === active ? ' selected' : ''}>${esc(p)} (${counts.get(p)})</option>`;
  const armOf = new Map(); flat.forEach(r => { if (r._armOf) armOf.set(r.parameter, r._armOf); });
  const placed = new Set();
  const groups = (typeof flParamGroupsOf === 'function') ? flParamGroupsOf(flat.map(r => ({ m: r.m, t: r.test })), FL_PICKER_ORDER) : [];
  const html = groups.map(g => {
    const names = [];
    g.params.forEach(b => {
      if (counts.has(b)) names.push(b);
      [...counts.keys()].filter(p => armOf.get(p) === b).sort((x, y) => x.localeCompare(y)).forEach(p => names.push(p));
    });
    names.forEach(p => placed.add(p));
    return names.length ? `<optgroup label="${esc(g.label)}">${names.map(opt).join('')}</optgroup>` : '';
  }).join('');
  const rest = [...counts.keys()].filter(p => !placed.has(p));
  return html + rest.map(opt).join('');
}

function _taRenderRankings(tests) {
  const grain = _taState.rankingsGrain || 'sample';
  // Ranked scales rank by their position on the scale, and a parameter
  // measured under several run conditions offers each condition (13i): it
  // was numbers only, and only the parameter's main column.
  const flat = _taRankingsFlat(tests);
  // Parameter universe: anything in the cohort with a number or a scale
  // position (text results don't rank).
  const numericParams = new Map(); // param → readings with a value
  flat.forEach(r => { if (r.numeric != null) numericParams.set(r.parameter, (numericParams.get(r.parameter) || 0) + 1); });
  const paramList = [...numericParams.entries()].sort((a, b) => b[1] - a[1]); // most readings first (the default pick)
  // Default to the most-measured parameter if none picked yet, or if
  // the picked one no longer exists in the cohort.
  let activeParam = _taState.rankingsParam || '';
  if (!activeParam || !numericParams.has(activeParam)) activeParam = paramList[0]?.[0] || '';
  if (!paramList.length) {
    return `<div style="padding:20px;text-align:center;color:var(--text-muted)">${flMsg('ui.ta.rk_no_numeric', null, "No numeric measurements in the cohort yet.")}</div>`;
  }

  const paramOpts = _taRankingsParamOpts(flat, numericParams, activeParam);
  // A ranked scale: bars by position on the scale, labels for values.
  const ordRow = flat.find(r => r.parameter === activeParam && r.type === 'ordinal' && r.m && Array.isArray(r.m.scale));
  const ordScale = ordRow ? ordRow.m.scale : null;
  const vtxt = (v, lbl) => ordScale ? String(lbl != null ? lbl : (ordScale[Math.round(v) - 1] ?? _taFmt(v))) : _taFmt(v);
  const grainBtns = _taSegHtml(_TA_GRAINS, grain, '_taSetRankingsGrain', flMsg("ui.ta.cov_rows", null, "Rows"), true);

  // Sort selector — bar lists don't have clickable column headers, so
  // a small dropdown gives users the same "re-sort by X" power that
  // sortable headers provide on the real tables. Default is value-desc
  // (largest first) which is the textbook ranking shape.
  const sortKey = _taState.rankingsSort || 'value-desc';
  const sortOpts = [
    ['value-desc',  flMsg('ui.ta.sort_val_desc', null, "Value (high to low)")],
    ['value-asc',   flMsg('ui.ta.sort_val_asc', null, "Value (low to high)")],
    ['label-asc',   flMsg('ui.ta.sort_label_asc', null, "Label A to Z")],
    ['label-desc',  flMsg('ui.ta.sort_label_desc', null, "Label Z to A")],
    ['date-desc',   flMsg('ui.ta.sort_date_desc', null, "Most recent first")],
    ['date-asc',    flMsg('ui.ta.sort_date_asc', null, "Oldest first")],
  ].map(([k, label]) => `<option value="${k}"${k === sortKey ? ' selected' : ''}>${label}</option>`).join('');

  // Bar scale: from ZERO by default (length ∝ value), so a 5.6 vs 5.7 pH gap
  // looks as small as it is. "Zoom to range" stretches lowest→highest to
  // separate tightly packed values; forced on when any value is negative
  // (zero-based bars can't show those).
  const forceZoom = flat.some(r => r.parameter === activeParam && r.numeric != null && r.numeric < 0);
  const zoomOn = !!_taState.rankingsZoom || forceZoom;
  const zoomTip = forceZoom
    ? flMsg('ui.ta.rk_zoom_force', null, "Always on: some values are negative")
    : flMsg('ui.ta.rk_zoom_tip', null, "Separates close values. Off: bars start at zero");
  const controls = `
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px">
      ${flParamPickHtml('ta-rank-pick', paramOpts, { onpick: '_taSetRankingsParam', style: 'flex:0 1 auto;max-width:280px', tip: '' })}
      ${_taCtlHtml(flMsg("ui.ta.cov_rows", null, "Rows"), grainBtns)}
      ${_taCtlHtml(flMsg('ui.col.value', null, "Value"), _taAggBtnsHtml())}
      <span style="display:inline-flex;align-items:center;gap:6px;margin-left:auto;white-space:nowrap">
        <label style="display:inline-flex;align-items:center;gap:5px;font-size:12px;color:var(--text-muted);cursor:${forceZoom ? 'default' : 'pointer'};margin:0 10px 0 0;text-transform:none;letter-spacing:normal;font-weight:400" data-tip="${esc(zoomTip)}">
          <input type="checkbox" ${zoomOn ? 'checked' : ''} ${forceZoom ? 'disabled' : ''} onchange="_taSetRankingsZoom(this.checked)" style="width:auto;margin:0;cursor:inherit">${flMsg('ui.ta.rk_zoom', null, "Zoom to range")}
        </label>
        <span style="font-size:12px;color:var(--text-muted)">${flMsg('ui.ta.rk_sort', null, "Sort:")}</span>
        <select data-fl-form-dd="asis" onchange="_taSetRankingsSort(this.value)" style="width:auto;flex:0 0 auto;padding:5px 8px;border:1px solid var(--border);border-radius:10px;font-size:12.5px">${sortOpts}</select>
      </span>
    </div>`;

  // Build entries: one per (grain item, parameter) — collapse multiple
  // tests of the same item-param to the latest reading.
  // Same rollup as the Coverage Matrix (_taCoverageRows): the latest reading
  // per item wins, and several reports on that latest date are averaged
  // instead of keeping whichever was read first.
  const covRows = _taCoverageRows(flat.filter(r => r.parameter === activeParam && r.numeric != null), grain);
  const map = new Map();
  for (const row of covRows.values()) {
    const c = row.byParam.get(activeParam);
    if (!c || c.numeric == null) continue;
    map.set(row.id, { key: row.id, label: row.label, val: c.numeric, lbl: ordScale ? c.value : null, pf: c.pf, testId: c.test.id, unit: c.unit, testDate: c.testDate, reduced: c.reduced, redLabel: c.redLabel, tieCount: c._aggN > 1 ? 0 : (c._tieCount || 0), tied: c._tied || null, nAll: c._nAll || 1, aggN: c._aggN || 0, agg: c._agg, sd: c._sd, failN: c._failN || 0 });
  }
  // Sort by the user's chosen criterion. value-desc is the canonical
  // ranking shape (largest first); other keys are convenience.
  const entries = [...map.values()].sort((a, b) => {
    switch (sortKey) {
      case 'value-asc':  return a.val - b.val;
      case 'label-asc':  return (a.label || '').localeCompare(b.label || '');
      case 'label-desc': return (b.label || '').localeCompare(a.label || '');
      case 'date-desc':  return (b.testDate || '').localeCompare(a.testDate || '');
      case 'date-asc':   return (a.testDate || '').localeCompare(b.testDate || '');
      case 'value-desc':
      default:           return b.val - a.val;
    }
  });
  if (!entries.length) {
    return `${controls}<div style="padding:30px;text-align:center;color:var(--text-muted)">${flMsg('ui.ta.rk_no_data', { param: esc(activeParam), grain }, "No data for \"" + esc(activeParam) + "\" at " + grain + " grain.")}</div>`;
  }

  const stats = _taStats(entries.map(e => e.val));
  const max = Math.max(...entries.map(e => e.val));
  const min = Math.min(...entries.map(e => e.val));
  const range = max - min || 1;
  // Unzoomed, a ranked scale's bar runs from the bottom of the scale to its top.
  const top = ordScale ? ordScale.length : max;

  const bars = entries.map(e => {
    const widthPct = zoomOn
      ? (entries.length === 1 ? 100 : Math.max(2, ((e.val - min) / range) * 96 + 4))
      : (top > 0 ? Math.max(2, (Math.max(0, e.val) / top) * 100) : 2);
    const fg = _TA_PF_FG[e.pf] || 'var(--text)';
    const bg = _TA_PF_BG[e.pf] || 'var(--dk-indigo-bg2, #e0e7ff)';
    // Reduction marker: a time_series/distribution bar shows its representative
    // (final / D50) — tag it so it doesn't read as a raw single reading.
    const redTag = e.reduced ? `<span style="font-size:9px;color:var(--dk-faint, #94a3b8);font-weight:400;margin-left:2px" title="${flMsg('ui.ta.rk_repr_tip', { label: esc(flRedText(e.redLabel)) }, "Representative value, " + esc(flRedText(e.redLabel)))}">${esc(e.redLabel)}</span>` : '';
    const redTitle = e.reduced ? ` (${e.redLabel})` : '';
    const tieTag = e.tieCount > 1 ? `<sup style="font-size:9px;color:var(--dk-muted, #64748b);font-weight:600;margin-left:2px" title="${flMsg('ui.ta.rk_tie_tip', { n: e.tieCount, date: esc(String(e.testDate).slice(0, 10)) }, `${e.tieCount} reports on ${esc(String(e.testDate).slice(0, 10))}, combined here`)}">×${e.tieCount}</sup>` : '';
    const aggTag = e.aggN > 1 ? `<sup style="font-size:9px;color:var(--dk-muted, #64748b);font-weight:600;margin-left:2px" title="${flMsg('ui.ta.rk_agg_tip', { n: e.aggN }, `${e.aggN} readings over time, summarised here`)}">n=${e.aggN}</sup>` : '';
    const aggTitle = e.aggN > 1 ? (ordScale && (e.agg === 'mean' || e.agg === 'median') ? flMsg('ui.ta.rk_med_grade_n', { n: e.aggN }, `median grade of ${e.aggN} readings (ranks are not averaged)`) : e.agg === 'mean' ? flMsg('ui.ta.cov_agg_mean', { n: e.aggN }, `mean of ${e.aggN} readings`).trim() + (e.sd ? flMsg('ui.ta.cov_agg_sd', { sd: _taFmt(e.sd) }, ` (±SD ${_taFmt(e.sd)})`) : '') : e.agg === 'median' ? flMsg('ui.ta.rk_median_n', { n: e.aggN }, `median of ${e.aggN} readings`) : flMsg('ui.ta.rk_latest_n', { n: e.aggN }, `latest of ${e.aggN} readings`)) + (e.failN ? flMsg('ui.ta.rk_failed_n', { n: e.failN }, ` · ${e.failN} failed`) : '') : '';
    const tieTitle = aggTitle + (e.tieCount > 1 ? flMsg('ui.ta.rk_tie_title', { how: ordScale ? flMsg('ui.asm.median_grade', null, "median grade") : flMsg('ui.ta.foot_mean', null, "Mean"), n: e.tieCount, date: String(e.testDate).slice(0, 10), each: e.tied.map(x => `${x.test.uid || 'test'} ${ordScale ? _taCellText(x, true) : _taFmt(x.numeric)}`).join(', ') }, `\n${ordScale ? 'median grade' : 'mean'} of ${e.tieCount} reports on ${String(e.testDate).slice(0, 10)}: ${e.tied.map(x => `${x.test.uid || 'test'} ${ordScale ? _taCellText(x, true) : _taFmt(x.numeric)}`).join(', ')}`) : '')
      + (e.testDate ? flMsg('ui.ta.cov_title_latest', { date: String(e.testDate).slice(0, 10) }, `\nlatest reading (${String(e.testDate).slice(0, 10)})`) + (e.nAll > 1 ? flMsg('ui.ta.cov_title_of_reports', { n: e.nAll }, ` of ${e.nAll} reports`) : '') : '');
    return `<div data-ta-ret="rk:${esc(String(e.key))}" onclick="_taGo(this,'test-detail','${e.testId}')" style="display:flex;gap:8px;align-items:center;padding:5px 8px;cursor:pointer;border-radius:5px" onmouseover="this.style.background='var(--dk-subtle, #f8fafc)'" onmouseout="this.style.background=''" title="${esc(e.label)} = ${esc(vtxt(e.val, e.lbl))}${esc(redTitle)} ${esc(e.unit)} · ${esc(e.pf)}${esc(tieTitle)}">
      <div style="width:160px;font-size:12px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${_taEntityLink(grain, e.key, e.label)}</div>
      <div style="flex:1;background:var(--dk-raised, #f1f5f9);height:18px;border-radius:4px;overflow:hidden;position:relative;min-width:80px">
        <div style="width:${widthPct}%;height:100%;background:${bg};border:1px solid ${fg};border-radius:0 3px 3px 0;transition:width .15s"></div>
      </div>
      <div style="width:90px;text-align:right;font-size:12.5px;font-variant-numeric:tabular-nums;font-weight:600;color:${fg}">${esc(vtxt(e.val, e.lbl))}${redTag}${tieTag}${aggTag} <span translate="no" style="font-size:10px;color:var(--dk-faint, #94a3b8);font-weight:400">${esc(e.unit || '')}</span></div>
    </div>`;
  }).join('');

  const passN = entries.filter(e => e.pf === 'pass').length;
  const failN = entries.filter(e => e.pf === 'fail').length;
  const untN  = entries.filter(e => e.pf === 'untested').length;

  // Mini box plot — rendered as a 100%-wide div containing positioned
  // segments for q1-q3 box, median line, and min/max whiskers.
  const pos = (v) => ((v - min) / range) * 100;
  const boxL = pos(stats.q1), boxR = pos(stats.q3), medX = pos(stats.median);
  const boxPlot = `
    <div style="margin-top:10px">
      <div style="font-size:10.5px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em;margin-bottom:6px">${flMsg('ui.test.type_distribution', null, "Distribution")}</div>
      <div style="position:relative;height:28px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:12px">
        <!-- whisker line -->
        <div style="position:absolute;left:0;right:0;top:50%;height:1px;background:#94a3b8;transform:translateY(-0.5px)"></div>
        <!-- box -->
        <div style="position:absolute;left:${boxL}%;width:${boxR - boxL}%;top:6px;bottom:6px;background:var(--dk-blue-bg2, #dbeafe);border:1px solid var(--primary)"></div>
        <!-- median -->
        <div style="position:absolute;left:calc(${medX}% - 1px);width:2px;top:4px;bottom:4px;background:var(--primary)"></div>
        <!-- min/max ticks -->
        <div style="position:absolute;left:0;width:2px;top:4px;bottom:4px;background:#64748b"></div>
        <div style="position:absolute;right:0;width:2px;top:4px;bottom:4px;background:#64748b"></div>
      </div>
      <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--text-muted);margin-top:3px;font-variant-numeric:tabular-nums">
        <span>${_taFmt(stats.min)}</span><span>Q1 ${_taFmt(stats.q1)}</span><span>Med ${_taFmt(stats.median)}</span><span>Q3 ${_taFmt(stats.q3)}</span><span>${_taFmt(stats.max)}</span>
      </div>
    </div>`;

  const statsBlock = `
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:10px;margin-bottom:14px">
      ${[
        [flMsg('ui.col.n', null, "n"), stats.n],
        [flMsg('ui.ta.foot_mean', null, "Mean"), _taFmt(stats.mean)],
        [flMsg('ui.ta.foot_median', null, "Median"), _taFmt(stats.median)],
        [flMsg('ui.ta.rk_std', null, "Std"), _taFmt(stats.std)],
        [flMsg('ui.test.stat_range', null, "Range"), `${_taFmt(stats.min)} – ${_taFmt(stats.max)}`],
        [flMsg('ui.col.pass_fail', null, "Pass / Fail"), `<span style="color:var(--dk-green-fg, #15803d)">${passN}</span> / <span style="color:var(--dk-red-fg, #b91c1c)">${failN}</span>${untN ? flMsg('ui.ta.rk_unt', { n: untN }, ` <span style="color:var(--dk-amber-fg, #92400e)">(${untN} unt.)</span>`) : ''}`],
      ].map(([k, v]) => `
        <div style="padding:8px 10px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:12px">
          <div style="font-size:10.5px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em;font-weight:600">${k}</div>
          <div style="font-size:14px;font-weight:600;color:var(--text);margin-top:2px;font-variant-numeric:tabular-nums">${v}</div>
        </div>`).join('')}
    </div>`;

  // A ranked scale has no mean, SD or quartiles: its summary is the median
  // grade and the range on the scale.
  const ordSorted = ordScale ? entries.map(e => e.val).sort((a, b) => a - b) : null;
  const ordStats = ordScale ? `
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:10px;margin-bottom:6px">
      ${[
        [flMsg('ui.col.n', null, "n"), entries.length],
        [flMsg('ui.test.stat_median_grade', null, "Median grade"), esc(vtxt(ordSorted[Math.floor((ordSorted.length - 1) / 2)]))],
        [flMsg('ui.test.stat_range', null, "Range"), `${esc(vtxt(min))} – ${esc(vtxt(max))}`],
        [flMsg('ui.col.pass_fail', null, "Pass / Fail"), `<span style="color:var(--dk-green-fg, #15803d)">${passN}</span> / <span style="color:var(--dk-red-fg, #b91c1c)">${failN}</span>${untN ? flMsg('ui.ta.rk_unt', { n: untN }, ` <span style="color:var(--dk-amber-fg, #92400e)">(${untN} unt.)</span>`) : ''}`],
      ].map(([k, v]) => `
        <div style="padding:8px 10px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:12px">
          <div style="font-size:10.5px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em;font-weight:600">${k}</div>
          <div style="font-size:14px;font-weight:600;color:var(--text);margin-top:2px">${v}</div>
        </div>`).join('')}
    </div>
    <div style="font-size:11.5px;color:var(--dk-faint, #94a3b8);margin-bottom:4px">${flMsg('ui.ta.rk_scale_note', { lo: esc(ordScale[0]), hi: esc(ordScale[ordScale.length - 1]) }, `Ranked scale (${esc(ordScale[0])} … ${esc(ordScale[ordScale.length - 1])}): bars by position on the scale. Ranks are not averaged — Mean and Median both give the median grade.`)}</div>` : '';
  const axisLo = ordScale ? (zoomOn ? vtxt(min) : ordScale[0]) : (zoomOn ? _taFmt(min) : '0');
  const axisHi = ordScale ? (zoomOn ? vtxt(max) : ordScale[ordScale.length - 1]) : _taFmt(max);
  return `${controls}${ordScale ? ordStats : statsBlock + boxPlot}
    <div id="ta-rank-list" style="margin-top:14px;display:flex;flex-direction:column;gap:2px;max-height:520px;overflow:auto;border:1px solid var(--border);border-radius:12px;padding:6px">${(setTimeout(_taFitRankList, 0), '')}${`<div style="display:flex;justify-content:space-between;padding:0 106px 2px 176px;font-size:10px;color:var(--dk-faint, #94a3b8);font-variant-numeric:tabular-nums" title="${zoomOn ? flMsg('ui.ta.rk_tip_zoom', null, 'Bars zoomed to the lowest–highest range') : ordScale ? flMsg('ui.ta.rk_tip_scale', null, 'Bars run from the bottom of the scale to its top') : flMsg('ui.ta.rk_tip_zero', null, 'Bars start at zero; length is proportional to the value')}"><span>${esc(axisLo)}</span><span>${zoomOn ? flMsg('ui.ta.rk_zoomed', null, 'zoomed') : ''}</span><span>${esc(axisHi)}</span></div>`}${bars}</div>`;
}

function _taSetRankingsGrain(g) {
  _taState.rankingsGrain = g; _taPersist(); _taRefreshModeBody();
}
function _taSetRankingsParam(p) {
  _taState.rankingsParam = p; _taPersist(); _taRefreshModeBody();
}
function _taSetRankingsSort(k) {
  _taState.rankingsSort = k; _taPersist(); _taRefreshModeBody();
}

// ============================================================
// MODE D — FAILURE ANALYSIS
// ============================================================
// No picker. Walks the filter cohort and shows:
//   1. Pareto bar of top failing parameters (count + fail-rate)
//   2. Top failing formulations (% of their tests with at least one fail)
//   3. Top failing labs / performers
//   4. The actual failing measurements ranked by deviation severity
// Failure Analysis bars: failure RATE on a fixed 0–100% track (both lists).
// Bars here and in Parameter Rankings are square at zero with a 3px corner where the value is read; a pill
// rounded off the end that carries the number (Jun, 30 Nov).
// A rate resting on fewer than _TA_FAIL_MIN_N readings / reports is drawn
// faint + striped and tagged "low n", so a single 1-of-1 failure doesn't read
// as the worst offender.
const _TA_FAIL_MIN_N = 5;
function _taFailFill(widthPct, total) {
  const low = total < _TA_FAIL_MIN_N;
  const w = widthPct > 0 ? Math.max(2, widthPct) : 0;
  return `<div style="width:${w}%;height:100%;box-sizing:border-box;border-radius:0 3px 3px 0;background:${low ? 'repeating-linear-gradient(45deg,var(--dk-red-bg, #fee2e2) 0 4px,var(--dk-red-bg2, #fecaca) 4px 8px)' : 'var(--dk-red-bg2, #fecaca)'};border:1px solid ${low ? 'var(--dk-red-line, #fca5a5)' : 'var(--dk-red-fg, #b91c1c)'}"></div>`;
}
function _taFailLowN(total) {
  if (total >= _TA_FAIL_MIN_N) return '';
  return ` <span style="font-size:9.5px;font-weight:600;color:var(--dk-faint, #94a3b8);border:1px solid var(--dk-line, #cbd5e1);border-radius:4px;padding:0 3px;margin-left:3px" title="${flMsg('ui.ta.fail_low_n_tip', { n: total }, "Only " + total + " reading" + (total === 1 ? "" : "s") + " behind this rate, so treat it as unreliable")}">${flMsg('ui.ta.fail_low_n', null, "low n")}</span>`;
}
const _taFailScale = (leftPx, rightPx) => `<div style="display:flex;justify-content:space-between;padding:0 ${rightPx}px 2px ${leftPx}px;font-size:10px;color:var(--dk-faint, #94a3b8);font-variant-numeric:tabular-nums" title="${flMsg('ui.ta.fail_scale_tip', null, "Bar length = failure rate on a fixed 0–100% scale")}"><span>0%</span><span>50%</span><span>100%</span></div>`;

// Failing parameters over flattened readings: fails / all readings = rate,
// worst RATE first (count breaks ties). Shared by the Failures tab and the AI
// screen context so both quote the same numbers.
function _taFailParamRows(flat) {
  const paramAgg = new Map();   // param → { fails, total }
  for (const r of flat) {
    const cur = paramAgg.get(r.parameter) || { fails: 0, total: 0 };
    cur.total++;
    if (r.pf === 'fail') cur.fails++;
    paramAgg.set(r.parameter, cur);
  }
  return [...paramAgg.entries()]
    .filter(([, v]) => v.fails > 0)
    .map(([param, v]) => ({ param, fails: v.fails, total: v.total, rate: v.fails / v.total, lowN: v.total < _TA_FAIL_MIN_N }))
    .sort((a, b) => b.rate - a.rate || b.fails - a.fails);
}

function _taRenderFailures(tests) {
  const flat = _taFlattenMeasurements(tests);
  const flatFail = flat.filter(r => r.pf === 'fail');
  if (!flatFail.length) {
    return `<div style="padding:30px 20px;text-align:center;color:var(--text-muted);font-size:13px;line-height:1.6">
      <span style="color:var(--dk-green-fg, #15803d);font-weight:600"><span class="fl-check" aria-hidden="true"></span></span> ${flMsg('ui.ta.fail_empty', null, "No measurement failures in the current filter cohort. Try widening filters above, or check the workspace's other modes for non-failure analysis.")}
    </div>`;
  }

  // ---- Top failing parameters (Pareto) ----------------------------
  const paramRows = _taFailParamRows(flat).slice(0, 12);
  const paretoHtml = `
    <div style="margin-bottom:18px">
      <div style="font-size:13px;font-weight:600;color:var(--text);margin-bottom:6px;cursor:help;width:max-content" data-tip="${flMsg('ui.ta.fail_tip_params', null, "By % of failing readings. Click one to see it in Parameter Rankings.")}">${flMsg('ui.ta.fail_top_params', null, "Top failing parameters")}</div>
      ${_taFailScale(214, 190)}
      <div style="display:flex;flex-direction:column;gap:2px">
        ${paramRows.map(r => {
          const widthPct = r.rate * 100;
          return `<div onclick="_taFailureFocusParam('${escJsAttr(r.param)}')" style="display:flex;gap:8px;align-items:center;padding:4px 6px;cursor:pointer;border-radius:5px" onmouseover="this.style.background='var(--dk-red-bg, #fff5f5)'" onmouseout="this.style.background=''">
            <div data-tip="${esc(r.param)}" data-tip-cropped style="width:200px;font-size:12.5px;font-weight:500;color:var(--primary);overflow:hidden;white-space:nowrap">${flMidNameHtml(r.param)}</div>
            <div style="flex:1;background:var(--dk-raised, #f1f5f9);height:16px;border-radius:4px;overflow:hidden">
              ${_taFailFill(widthPct, r.total)}
            </div>
            <div style="width:118px;text-align:right;font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap"><strong style="color:var(--dk-red-fg, #b91c1c)">${r.fails}</strong><span style="color:var(--dk-faint, #94a3b8)"> / ${r.total}</span>${_taFailLowN(r.total)}</div>
            <div style="width:50px;text-align:right;font-size:11.5px;color:var(--dk-red-fg, #b91c1c);font-weight:600">${(r.rate*100).toFixed(0)}%</div>
          </div>`;
        }).join('')}
      </div>
    </div>`;

  // ---- Top failing formulations (with at least 1 failed measurement test) ----
  const formAgg = new Map();
  for (const t of tests) {
    const samp = (db.samples || []).find(s => s.id === t.sampleId);
    const f = samp ? (db.formulations || []).find(x => x.id === samp.formulationId) : null;
    if (!f) continue;
    const cur = formAgg.get(f.id) || { name: f.name, fails: 0, total: 0 };
    cur.total++;
    if (_testRollupStatus(t.measurements, t.templateId, t) === 'fail') cur.fails++;
    formAgg.set(f.id, cur);
  }
  const formRows = [...formAgg.entries()]
    .filter(([, v]) => v.fails > 0)
    .map(([id, v]) => ({ id, name: v.name, fails: v.fails, total: v.total, rate: v.fails / v.total }))
    .sort((a, b) => b.rate - a.rate || b.fails - a.fails)
    .slice(0, 8);
  const formHtml = formRows.length ? `
    <div style="margin-bottom:18px">
      <div style="font-size:13px;font-weight:600;color:var(--text);margin-bottom:6px;cursor:help;width:max-content" data-tip="${flMsg('ui.ta.fail_tip_formulas', null, "By % of failing test reports. Click one to open the formula.")}">${flMsg('ui.ta.fail_top_formulas', null, "Top failing formulas")}</div>
      ${_taFailScale(234, 142)}
      <div style="display:flex;flex-direction:column;gap:2px">
        ${formRows.map(r => {
          const widthPct = r.rate * 100;
          return `<div data-ta-ret="ff:${esc(String(r.id))}" onclick="_taGo(this,'formulation-detail',${fdParams(r.id,'composition')})" style="display:flex;gap:8px;align-items:center;padding:4px 6px;cursor:pointer;border-radius:5px" onmouseover="this.style.background='var(--dk-red-bg, #fff5f5)'" onmouseout="this.style.background=''">
            <div data-tip="${esc(r.name || '')}" data-tip-cropped style="width:220px;font-size:12.5px;font-weight:500;color:var(--primary);overflow:hidden;white-space:nowrap">${flMidNameHtml(r.name || '—')}</div>
            <div style="flex:1;background:var(--dk-raised, #f1f5f9);height:14px;border-radius:4px;overflow:hidden">
              ${_taFailFill(widthPct, r.total)}
            </div>
            <div style="width:128px;text-align:right;font-size:11.5px;color:var(--dk-red-fg, #b91c1c);font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap">${(r.rate*100).toFixed(0)}% (${r.fails}/${r.total})${_taFailLowN(r.total)}</div>
          </div>`;
        }).join('')}
      </div>
    </div>` : '';

  // ---- Top failing labs / performers (systemic issue spotter) ----
  const aggLab = new Map(), aggPerf = new Map();
  const tally = (key, agg) => {
    if (!key) return null;
    const cur = agg.get(key) || { fails: 0, total: 0 };
    agg.set(key, cur);
    return cur;
  };
  for (const r of flat) {
    const labCur = tally(r.test.lab, aggLab);
    if (labCur) { labCur.total++; if (r.pf === 'fail') labCur.fails++; }
    const perfCur = tally(r.test.performedBy, aggPerf);
    if (perfCur) { perfCur.total++; if (r.pf === 'fail') perfCur.fails++; }
  }
  const sortByRate = (a, b) => b[1].rate - a[1].rate;
  const ratedLab  = [...aggLab.entries()].map(([k, v]) => [k, { ...v, rate: v.fails / v.total }]).filter(([, v]) => v.fails > 0).sort(sortByRate).slice(0, 5);
  const ratedPerf = [...aggPerf.entries()].map(([k, v]) => [k, { ...v, rate: v.fails / v.total }]).filter(([, v]) => v.fails > 0).sort(sortByRate).slice(0, 5);
  const aggBlock = (title, rows) => rows.length ? `
    <div>
      <div style="font-size:12px;font-weight:600;color:var(--text);margin-bottom:5px">${title}</div>
      <div style="display:flex;flex-direction:column;gap:2px">
        ${rows.map(([k, v]) => `<div style="display:flex;gap:8px;align-items:center;padding:3px 6px;font-size:11.5px">
          <div style="flex:1;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(k)}</div>
          <div style="width:60px;text-align:right;color:var(--dk-red-fg, #b91c1c);font-weight:600;font-variant-numeric:tabular-nums">${(v.rate*100).toFixed(0)}%</div>
          <div style="width:50px;text-align:right;color:var(--dk-faint, #94a3b8);font-size:11px;font-variant-numeric:tabular-nums">${v.fails}/${v.total}</div>
        </div>`).join('')}
      </div>
    </div>` : '';
  const aggRow = (ratedLab.length || ratedPerf.length) ? `
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;margin-bottom:18px">
      ${aggBlock(flMsg('ui.ta.fail_lab_rate', null, "Lab fail rate"), ratedLab)}
      ${aggBlock(flMsg('ui.ta.fail_perf_rate', null, "Performer fail rate"), ratedPerf)}
    </div>` : '';

  // ---- Failed-measurement detail list (drill) ----
  // data-sort-val on the value/date columns carries the raw numeric or
  // ISO date so the column sorts correctly (e.g. 12.5 >> 9.8 instead of
  // lexicographic "1..." < "9...", and date stays chronological). All
  // styling lives in .ta-drill-table / .ta-drill-cell-* CSS classes —
  // no inline styles needed per cell.
  const failDetail = flatFail.slice(0, 50).map((r, ri) => {
    // Show the raw scalar; a failing time_series/distribution (no raw scalar)
    // shows its representative + reduction tag instead of a blank value cell.
    const rawStr = _taReadingText(r);
    const valCell = rawStr !== '' ? esc(rawStr) : ((typeof _measScalarCellHtml === 'function') ? _measScalarCellHtml(r.m) : '');
    const sortableValue = (r.numeric != null) ? r.numeric : (rawStr !== '' ? esc(rawStr) : '');
    return `<tr data-ta-ret="fail:${ri}" onclick="_taGo(this,'test-detail','${r.test.id}')" style="cursor:pointer">
      <td class="ta-drill-cell-key"    data-sort-val="${esc(r.parameter)}">${(typeof paramRefHtml === 'function') ? paramRefHtml(r.parameter, r.parameterId) : esc(r.parameter)}</td>
      <td class="ta-drill-cell-value"  data-sort-val="${sortableValue}">${valCell || '—'} ${esc(r.unit || '')}</td>
      <td                              data-sort-val="${esc(r.sample?.uid || '')}">${_taEntityLink('sample', r.sample?.id, r.sample?.uid || '—')}</td>
      <td                              data-sort-val="${esc(r.formula?.name || '')}">${_taEntityLink('formulation', r.formula?.id, r.formula?.name || '—')}</td>
      <td class="ta-drill-cell-nowrap" data-sort-val="${esc(r.test.testDate || '')}">${esc((r.test.testDate || '').slice(0, 10))}</td>
      <td class="ta-drill-cell-thin"   data-sort-val="${esc(r.test.uid || '')}">${_taTestLink(r.test.id, r.test.uid || '—')}</td>
    </tr>`;
  }).join('');

  return `${paretoHtml}${formHtml}${aggRow}
    <div>
      <div style="font-size:13px;font-weight:600;color:var(--text);margin-bottom:6px;cursor:help;width:max-content" data-tip="${flMsg('ui.ta.fail_tip_row', null, "Click a row to open its test report.")}">${flMsg('ui.ta.fail_details', null, "Failed measurements")} <span style="font-size:11px;color:var(--text-muted);font-weight:400">${flatFail.length > 50 ? `50 of ${flatFail.length}` : flatFail.length}</span></div>
      <div id="ta-fail-scroll" class="table-wrap" style="max-height:360px;overflow:auto;border:1px solid var(--border);border-radius:12px;padding-bottom:10px">
        <table class="ta-data-table ta-drill-table fl-band" style="width:100%;border-collapse:collapse;font-size:12px">
          <thead><tr>
            ${[flMsg('ui.col.parameter', null, "Parameter"),flMsg('ui.col.value', null, "Value"),flMsg('ui.col.sample', null, "Sample"),flMsg('ui.col.formula', null, "Formula"),flMsg('ui.col.date', null, "Date"),flMsg('ui.col.test', null, "Test")].map(label =>
              `<th class="sortable" onclick="_taTableHeaderClick(this)">${esc(label)}${_taResizeHandleHtml()}</th>`
            ).join('')}
          </tr></thead>
          <tbody>${failDetail}</tbody>
        </table>
      </div>
    </div>`;
}

// Click a Pareto row → switch to Rankings mode with that parameter
// auto-selected. Reuses the existing rankings UI.
function _taFailureFocusParam(p) {
  const prevMode = _taState.mode;
  // Drill-through from the failure Pareto into rankings — same as
  // _taSetMode, push history so back returns to the prior failure view.
  if (prevMode !== 'rankings' && typeof pushNavHistory === 'function') {
    pushNavHistory('test-analytics', { _restoreTaMode: prevMode });
  }
  _taState.rankingsParam = p;
  _taState.mode = 'rankings';
  _taPersist();
  renderTestAnalytics();
}

// ============================================================
// MODE — INSTRUMENT DRIFT
// ------------------------------------------------------------
// The calibration question: for ONE parameter, does every instrument read the
// same thing, and is any single unit trending over time?
//
// Two distinct signals, deliberately separated:
//   • BIAS  — instrument mean vs the pooled mean of all other instruments.
//             "Viscometer B reads 8% high" → a calibration offset.
//   • DRIFT — first→last change WITHIN one instrument's own series.
//             "Viscometer A has climbed 6% over 5 months" → drift over time.
// An instrument can be unbiased but drifting, or stable but offset; collapsing
// them into one number would hide exactly the case you care about.
//
// Comparison is only meaningful WITHIN a parameter (pH vs viscosity is
// meaningless), so the parameter picker is the primary control.
// Instrument attribution uses the same resolved cascade as everything else
// (_trMeasInstrument: row override → Test Method → report default).
// ============================================================

// DRIFT ONLY MEANS SOMETHING WITHIN A COMPARABLE POPULATION. Pooling every pH
// reading across paint, shampoo and a beverage measures product variety, not the
// instrument — those products genuinely differ. The trustworthy basis is a
// CONTROL SAMPLE: the same reference material re-measured over time, which is
// exactly what testResults.controlSample marks ("used to separate control data
// when building SPC / drift charts"). So: prefer control samples; fall back to
// all readings only with the confound stated plainly.
function _taInstrumentBasis(tests) {
  const controls = (tests || []).filter(t => t && t.controlSample);
  const basis = _taState.instrumentsBasis || 'auto';
  if (basis === 'all') return { tests, mode: 'all', controlsAvailable: controls.length };
  if (basis === 'control') return { tests: controls, mode: 'control', controlsAvailable: controls.length };
  return controls.length
    ? { tests: controls, mode: 'control', controlsAvailable: controls.length }
    : { tests, mode: 'all', controlsAvailable: 0 };
}

// Numeric value of a measurement, honoring the scalar extractor when present.
// flMeasNum (12v): parseFloat came first, so a curve's "12 points" was 12 in
// bias, CV and drift.
function _taNum(m) {
  const v = flMeasNum(m).value;
  return Number.isFinite(v) ? v : null;
}

// Parameters that actually have numeric readings, ranked by how many DISTINCT
// instruments measured them — a parameter measured on one instrument can't
// answer the bias question, so the most useful default floats to the top.
function _taInstrumentParams(tests) {
  const by = new Map();
  (tests || []).forEach(t => (t.measurements || []).forEach(m => {
    const name = (m.parameter || '').trim(); if (!name) return;
    if (_taNum(m) == null) return;
    const ins = (typeof _trMeasInstrument === 'function') ? _trMeasInstrument(m, t) : { name: '', source: '' };
    // Skip run-default attributions — see _taRenderInstruments' note.
    if (ins.source === 'run') return;
    const key = (ins.equipmentId || ins.name || '').trim().toLowerCase();
    if (!key) return;
    const e = by.get(name) || { name, instruments: new Set(), n: 0 };
    e.instruments.add(key); e.n++; by.set(name, e);
  }));
  return [...by.values()]
    .map(e => ({ name: e.name, instrumentCount: e.instruments.size, n: e.n }))
    .sort((a, b) => b.instrumentCount - a.instrumentCount || b.n - a.n || a.name.localeCompare(b.name));
}

// Per-instrument stats for one parameter.
function _taInstrumentStats(tests, param) {
  const want = (param || '').trim().toLowerCase();
  const by = new Map();
  (tests || []).forEach(t => (t.measurements || []).forEach(m => {
    if ((m.parameter || '').trim().toLowerCase() !== want) return;
    const v = _taNum(m); if (v == null) return;
    const ins = (typeof _trMeasInstrument === 'function') ? _trMeasInstrument(m, t) : { name: '', equipmentId: '', source: '' };
    if (ins.source === 'run') return;                       // assumption, not evidence
    const label = (ins.name || '').trim(); if (!label) return;
    const key = (ins.equipmentId || label.toLowerCase());
    const d = t.testDate ? new Date(t.testDate) : null;
    const e = by.get(key) || { key, label, equipmentId: ins.equipmentId || '', source: ins.source, pts: [] };
    e.pts.push({ v, d: (d && !isNaN(d)) ? d : null, unit: m.unit || '' });
    by.set(key, e);
  }));

  const rows = [...by.values()].map(e => {
    const vals = e.pts.map(p => p.v);
    const n = vals.length;
    const mean = vals.reduce((a, b) => a + b, 0) / n;
    const sd = n > 1 ? Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
    const dated = e.pts.filter(p => p.d).sort((a, b) => a.d - b.d);
    // Drift = first→last WITHIN this instrument. Needs ≥3 dated points to be
    // more than noise between two readings.
    let driftPct = null, span = null;
    if (dated.length >= 3 && dated[0].v !== 0) {
      driftPct = 100 * (dated[dated.length - 1].v - dated[0].v) / Math.abs(dated[0].v);
      span = { from: dated[0].d, to: dated[dated.length - 1].d };
    }
    return { ...e, n, mean, sd, cv: mean ? Math.abs(100 * sd / mean) : 0,
             unit: (e.pts.find(p => p.unit) || {}).unit || '', driftPct, span, dated };
  }).sort((a, b) => b.n - a.n);

  // Bias is measured against the OTHER instruments, not the grand mean — a
  // single badly-offset unit would otherwise drag the baseline toward itself
  // and under-report its own bias.
  rows.forEach(r => {
    const others = rows.filter(o => o.key !== r.key);
    const oN = others.reduce((a, o) => a + o.n, 0);
    if (!oN) { r.biasPct = null; r.peerMean = null; return; }
    const peerMean = others.reduce((a, o) => a + o.mean * o.n, 0) / oN;
    r.peerMean = peerMean;
    r.biasPct = peerMean ? 100 * (r.mean - peerMean) / Math.abs(peerMean) : null;
  });
  return rows;
}

// Distinct materials behind a set of tests, via sample → formulation. Bias is
// measured against PEER instruments, which only means anything if every bench
// read the SAME material. A lab with two reference standards (say a 1000 cP and
// a 4200 cP oil) breaks that assumption silently: pooled, each bench's "bias"
// mostly reports which standard it happened to be assigned. Control-sample basis
// does NOT protect against this — both standards are legitimate controls.
// Warn when a single drift table pools readings of DIFFERENT materials — the
// bias column is then comparing benches that never measured the same thing.
// Distinct from the "pooling across products" notice below, which only fires on
// the all-readings basis: this one fires even on control-samples-only, because
// two different reference standards are both perfectly valid controls.
function _taMixedMaterialWarnHtml(basis, param, tests) {
  if (basis && basis.mode === 'all') return '';   // the broader notice already covers it
  const n = _taMaterialsIn(tests).size;
  if (n < 2) return '';
  // One row (52d); the reasoning is the tooltip.
  const formulaWord = flMsg('ui.col.formula', null, "Formula");
  return `<div style="padding:7px 12px;background:var(--dk-yellow-bg2, #fef9c3);border:1px solid var(--dk-amber-line, #fde68a);border-radius:12px;font-size:12.5px;color:var(--dk-amber-fg, #78350f);line-height:1.5;margin-bottom:12px;cursor:help" data-tip="${flMsg('ui.ta.ins_mixed_tip', { n }, `Across ${n} materials, bias mostly shows which material each bench had. Drift and CV still hold.`)}">
      ${flMsg('ui.ta.ins_mixed_body', { n, formula: formulaWord }, `<strong>${n} materials here.</strong> Bias needs one: narrow with the <strong>${formulaWord}</strong> filter. Drift and CV hold.`)}
    </div>`;
}

function _taMaterialsIn(tests) {
  const ids = new Set();
  (tests || []).forEach(t => {
    const s = (db.samples || []).find(x => x.id === t.sampleId);
    if (s && s.formulationId) ids.add(s.formulationId);
    else if (t.sampleId) ids.add('sample:' + t.sampleId);
  });
  return ids;
}

// Free keeps the tab, each instrument's readings, mean, SD and CV; bias, drift and the read-out of them are Pro.
function _taInstrumentsLocked() { return (typeof hasFeature === 'function') && !hasFeature('testAnalytics.instruments'); }
function _taInstrumentProCellHtml() {
  return `<a onclick="proUpsell('testAnalytics.instruments')" style="cursor:pointer" data-tip="${flMsg('ui.common.pro', null, "Pro")}"><span class="fl-pro" aria-hidden="true"></span></a>`;
}
function _taRenderInstruments(allTests) {
  const locked = _taInstrumentsLocked();
  const basis = _taInstrumentBasis(allTests);
  const tests = basis.tests;
  const params = _taInstrumentParams(tests);
  if (!params.length) {
    const methodWord = flMsg('ui.tpl.test_method_label', null, "Test Method");
    const equipWord = flMsg('ui.col.equipment', null, "Equipment");
    return `<div style="padding:30px 20px;text-align:center;color:var(--text-muted);font-size:13px;line-height:1.6">
      ${flMsg('ui.ta.ins_empty_a', null, "No numeric measurements with a <strong>known</strong> instrument in this cohort.")}<br>
      ${flMsg('ui.ta.ins_empty_b', { method: methodWord }, `This mode deliberately ignores readings that only inherit the <em>report-level</em> instrument — that's an assumption about which unit was used, and a calibration claim built on an assumption is worse than none. It counts a measurement when the row names its own instrument, or its <strong>${methodWord}</strong> declares the equipment.`)}<br>
      <span style="display:inline-block;margin-top:6px">${flMsg('ui.ta.ins_empty_c', { equip: equipWord }, `Set <em>${equipWord}</em> on your Test Methods and every test using them becomes evidence here.`)}</span>
    </div>`;
  }
  let param = _taState.instrumentsParam;
  if (!param || !params.some(p => p.name === param)) param = params[0].name;

  const rows = _taInstrumentStats(tests, param);
  const multi = rows.length > 1;
  const fmt = (v, d) => (v == null || !isFinite(v)) ? '—' : Number(v).toLocaleString(undefined, { maximumFractionDigits: d == null ? 2 : d });
  const pct = v => (v == null || !isFinite(v)) ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;
  // Thresholds: flag a unit that reads >5% off its peers, or has moved >5%
  // across its own series. Deliberately advisory — TTLab surfaces the signal;
  // acting on it (calibration hold / requalification) is the Team slice.
  const BIAS_WARN = 5, DRIFT_WARN = 5;
  const chip = (txt, tone) => {
    const c = tone === 'bad' ? 'background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #991b1b)' : tone === 'warn' ? 'background:var(--dk-yellow-bg2, #fef9c3);color:var(--dk-amber-fg, #854d0e)' : 'background:var(--dk-green-bg2, #dcfce7);color:var(--dk-green-fg, #166534)';
    return `<span class="badge" style="${c};font-size:10.5px">${esc(txt)}</span>`;
  };

  // Sections by measurement type, A–Z within each, as Rankings and the other
  // parameter pickers (13t, FL_PICKER_ORDER 14 Nov); each option keeps its counts, and the default
  // pick stays the most-compared parameter (params[0]).
  const optOf = p => `<option value="${esc(p.name)}" ${p.name === param ? 'selected' : ''}>${flMsg('ui.ta.ins_param_opt', { name: esc(p.name), i: p.instrumentCount, r: p.n }, `${esc(p.name)} — ${p.instrumentCount} instrument${p.instrumentCount === 1 ? '' : 's'}, ${p.n} reading${p.n === 1 ? '' : 's'}`)}</option>`;
  const byName = new Map(params.map(p => [p.name, p]));
  const pairs = [];
  tests.forEach(t => (t.measurements || []).forEach(m => { if (byName.has((m.parameter || '').trim())) pairs.push({ m, t }); }));
  const placed = new Set();
  const opts = ((typeof flParamGroupsOf === 'function') ? flParamGroupsOf(pairs, FL_PICKER_ORDER) : []).map(g => {
    const ps = g.params.map(n => byName.get(n)).filter(Boolean);
    ps.forEach(p => placed.add(p.name));
    return ps.length ? `<optgroup label="${esc(g.label)}">${ps.map(optOf).join('')}</optgroup>` : '';
  }).join('') + params.filter(p => !placed.has(p.name)).map(optOf).join('');

  const body = rows.map(r => {
    const biasTone = r.biasPct == null ? '' : Math.abs(r.biasPct) > BIAS_WARN * 2 ? 'bad' : Math.abs(r.biasPct) > BIAS_WARN ? 'warn' : 'ok';
    const driftTone = r.driftPct == null ? '' : Math.abs(r.driftPct) > DRIFT_WARN * 2 ? 'bad' : Math.abs(r.driftPct) > DRIFT_WARN ? 'warn' : 'ok';
    const nameCell = (r.equipmentId && typeof equipmentRefHtml === 'function')
      ? equipmentRefHtml(r.label, r.equipmentId, { withGlyph: false }) : esc(r.label);
    return `<tr>
      <td style="padding:7px 10px;border-bottom:1px solid var(--border)"><strong>${nameCell}</strong></td>
      <td style="padding:7px 10px;border-bottom:1px solid var(--border);text-align:right;font-variant-numeric:tabular-nums">${r.n}</td>
      <td style="padding:7px 10px;border-bottom:1px solid var(--border);text-align:right;font-variant-numeric:tabular-nums">${fmt(r.mean)}${r.unit ? ' <span style="color:var(--text-muted);font-size:11px">' + esc(r.unit) + '</span>' : ''}</td>
      <td style="padding:7px 10px;border-bottom:1px solid var(--border);text-align:right;font-variant-numeric:tabular-nums">${fmt(r.sd)}</td>
      <td style="padding:7px 10px;border-bottom:1px solid var(--border);text-align:right;font-variant-numeric:tabular-nums">${fmt(r.cv, 1)}%</td>
      <td style="padding:7px 10px;border-bottom:1px solid var(--border);text-align:right">${locked ? _taInstrumentProCellHtml() : multi && r.biasPct != null ? chip(pct(r.biasPct), biasTone) : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'}</td>
      <td style="padding:7px 10px;border-bottom:1px solid var(--border);text-align:right">${locked ? _taInstrumentProCellHtml() : r.driftPct != null ? chip(pct(r.driftPct), driftTone) : `'<span style="color:var(--dk-dim, #cbd5e1)" title="${flMsg('ui.ta.ins_drift_need', null, "Needs at least 3 dated readings")}">—</span>'`}</td>
    </tr>`;
  }).join('');

  // Plain-language read-out of what the numbers mean, so the table isn't just numbers.
  const findings = [];
  const worstBias = rows.filter(r => r.biasPct != null).sort((a, b) => Math.abs(b.biasPct) - Math.abs(a.biasPct))[0];
  if (multi && worstBias && Math.abs(worstBias.biasPct) > BIAS_WARN) {
    findings.push(flMsg('ui.ta.ins_find_bias', { name: esc(worstBias.label), pct: pct(worstBias.biasPct) }, `<strong>${esc(worstBias.label)}</strong> reads ${pct(worstBias.biasPct)} vs the other instrument${rows.length > 2 ? 's' : ''}: check its calibration.`));
  } else if (multi) {
    findings.push(flMsg('ui.ta.ins_find_agree', { n: rows.length, pct: BIAS_WARN + '%', param: esc(param) }, `All ${rows.length} instruments agree within ${BIAS_WARN}% on ${esc(param)}.`));
  }
  const worstDrift = rows.filter(r => r.driftPct != null).sort((a, b) => Math.abs(b.driftPct) - Math.abs(a.driftPct))[0];
  if (worstDrift && Math.abs(worstDrift.driftPct) > DRIFT_WARN) {
    findings.push(flMsg('ui.ta.ins_find_drift', { name: esc(worstDrift.label), pct: pct(worstDrift.driftPct) }, `<strong>${esc(worstDrift.label)}</strong> has moved ${pct(worstDrift.driftPct)} across its own readings${worstDrift.span ? ` (${shortDate(worstDrift.span.from.toISOString())} → ${shortDate(worstDrift.span.to.toISOString())})` : ''}.`) + (worstDrift.span ? flMsg('ui.ta.ins_find_drift_span', { from: shortDate(worstDrift.span.from.toISOString()), to: shortDate(worstDrift.span.to.toISOString()) }, ` (${shortDate(worstDrift.span.from.toISOString())} → ${shortDate(worstDrift.span.to.toISOString())})`) : ''));
  }
  if (!multi) findings.push(flMsg('ui.ta.ins_find_one', { param: esc(param) }, `One instrument on ${esc(param)}: no bias to compare, drift only.`));
  if (locked) findings.splice(0, findings.length, flMsg('ui.ta.ins_find_locked', { bias: flMsg('ui.eq.perf_bias', null, "Bias"), drift: flMsg('ui.rpt.col_drift', null, "Drift") }, `Which instrument reads off, and which one moved. <a onclick="proUpsell('testAnalytics.instruments')" style="color:var(--dk-blue-fg, #2563eb);cursor:pointer;text-decoration:underline;white-space:nowrap">${flMsg('ui.ta.ins_locked_link', { bias: flMsg('ui.eq.perf_bias', null, "Bias"), drift: flMsg('ui.rpt.col_drift', null, "Drift") }, "Bias and drift")} <span class="fl-pro" aria-hidden="true"></span></a>`));

  const biasWord = flMsg('ui.eq.perf_bias', null, "Bias"), driftWord = flMsg('ui.rpt.col_drift', null, "Drift");
  return `
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px">
      <label style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted)">${flMsg('ui.col.parameter', null, "Parameter")}</label>
      ${flParamPickHtml('ta-inst-pick', opts, { onpick: '_taSetInstrumentsParam', style: 'min-width:280px;max-width:440px;font-size:13px', tip: '' })}
      <label style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);margin-left:6px">${flMsg('ui.ta.ins_basis', null, "Basis")}</label>
      <select data-fl-form-dd="asis" class="fl-select" style="width:auto" onchange="_taSetInstrumentsBasis(this.value)" data-tip="${flMsg('ui.ta.ins_basis_tip', null, "Drift needs comparable material: control samples are one reference re-measured")}">
        <option value="auto"    ${(_taState.instrumentsBasis||'auto')==='auto'    ? 'selected' : ''}>${flMsg('ui.ta.ins_opt_auto', null, "Auto — control samples when available")}</option>
        <option value="control" ${(_taState.instrumentsBasis||'auto')==='control' ? 'selected' : ''}>${flMsg('ui.ta.ins_opt_control', null, "Control samples only")}</option>
        <option value="all"     ${(_taState.instrumentsBasis||'auto')==='all'     ? 'selected' : ''}>${flMsg('ui.ta.ins_opt_all', null, "All readings (mixes products)")}</option>
      </select>
      <span style="font-size:11.5px;color:var(--text-muted)">${flMsg('ui.ta.ins_count', { n: rows.length, m: rows.reduce((a, r) => a + r.n, 0) }, rows.length + " instrument" + (rows.length === 1 ? "" : "s") + " · " + rows.reduce((a, r) => a + r.n, 0) + " readings")}</span>
    </div>
    ${_taMixedMaterialWarnHtml(basis, param, tests)}
    ${basis.mode === 'all' ? `<div style="padding:7px 12px;background:var(--dk-yellow-bg2, #fef9c3);border:1px solid var(--dk-amber-line, #fde68a);border-radius:12px;font-size:12.5px;color:var(--dk-amber-fg, #78350f);line-height:1.5;margin-bottom:12px;cursor:help" data-tip="${flMsg('ui.ta.ins_pool_tip', { param: esc(param) }, `Two formulas can differ on ${esc(param)}, so a drift here can be product mix, not the instrument.`)}">
      ${flMsg('ui.ta.ins_pool_head', null, "<strong>Pools different products.</strong>")} ${basis.controlsAvailable ? flMsg('ui.ta.ins_pool_control', { basis: flMsg('ui.ta.ins_opt_control', null, "Control samples only") }, `Basis <strong>${flMsg('ui.ta.ins_opt_control', null, "Control samples only")}</strong> gives a like-for-like series.`) : flMsg('ui.ta.ins_pool_mark', { control: flMsg('ui.test.control_sample', null, "Control sample") }, `Mark a repeat reference test as a <strong>${flMsg('ui.test.control_sample', null, "Control sample")}</strong> for a clean drift series.`)}
    </div>` : ''}
    ${findings.length ? `<div style="padding:7px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:12px;font-size:12.5px;line-height:1.6;color:var(--text);margin-bottom:12px">
      ${findings.map(f => `<div style="margin:2px 0">${findings.length > 1 ? '• ' : ''}${f}</div>`).join('')}
    </div>` : ''}
    <div class="table-wrap">
      <table class="fl-band" style="width:100%;border-collapse:collapse;font-size:12.5px">
        <thead><tr style="background:var(--dk-subtle, #f8fafc)">
          <th style="text-align:left;padding:7px 10px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted)">${flMsg('ui.col.instrument', null, "Instrument")}</th>
          <th style="text-align:right;padding:7px 10px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted)">${flMsg('ui.col.n', null, "n")}</th>
          <th style="text-align:right;padding:7px 10px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted)">${flMsg('ui.ta.foot_mean', null, "Mean")}</th>
          <th style="text-align:right;padding:7px 10px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted)">${flMsg('ui.ta.ins_sd', null, "SD")}</th>
          <th style="text-align:right;padding:7px 10px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted)">${flMsg('ui.ta.ins_cv', null, "CV")}</th>
          <th style="text-align:right;padding:7px 10px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted)" title="${flMsg('ui.ta.ins_th_bias_tip', null, "This instrument's mean vs the mean of the OTHER instruments, a calibration offset")}">${flMsg('ui.ta.ins_th_bias', null, "Bias vs peers")}</th>
          <th style="text-align:right;padding:7px 10px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted)" title="${flMsg('ui.ta.ins_th_drift_tip', null, "First → last change within this instrument's own readings (needs ≥3 dated points)")}">${flMsg('ui.ta.ins_th_drift', null, "Drift over time")}</th>
        </tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>
    <div style="font-size:11.5px;color:var(--text-muted);margin-top:10px;cursor:help" data-tip="${flMsg('ui.ta.ins_foot_tip', { bias: biasWord, drift: driftWord, method: flMsg('ui.tpl.test_method_label', null, "Test Method") }, `Bias: do instruments agree? Drift: has one moved since calibration?\nCounts readings with an instrument on the row or its Test Method.`)}">
      ${flMsg('ui.ta.ins_foot', { bias: biasWord, drift: driftWord }, `<strong>${biasWord}</strong> vs the other instruments · <strong>${driftWord}</strong> within one instrument · known instruments only`)}
    </div>`;
}

function _taSetInstrumentsBasis(v) {
  _taState.instrumentsBasis = v || 'auto';
  _taPersist();
  renderTestAnalytics();
}

function _taSetInstrumentsParam(v) {
  _taState.instrumentsParam = v || '';
  _taPersist();
  renderTestAnalytics();
}

// The Parameter Rankings list was capped at 520px whatever the window (Jun, 20 Nov: "the result table can be a bit
// taller"). It now grows to the bottom of the window: never shorter than 520px, and the page still scrolls when the
// window is too short for that.
function _taFitRankList() {
  const list = document.getElementById('ta-rank-list'), c = document.getElementById('content');
  if (!list || !c || !list.offsetParent) return;
  const BASE = 520;
  list.style.maxHeight = BASE + 'px';
  // What sits under the list (the card's padding, the page gutter) at the base height, then the room left in the window.
  const kids = [...c.children].filter(k => k.offsetParent);
  const last = kids[kids.length - 1];
  if (!last) return;
  const padBottom = parseFloat(getComputedStyle(c).paddingBottom) || 0;
  const under = last.getBoundingClientRect().bottom + padBottom - list.getBoundingClientRect().bottom;
  const floor = Math.min(window.innerHeight, c.getBoundingClientRect().bottom);
  const room = Math.floor(floor - list.getBoundingClientRect().top - under);
  if (room > BASE) list.style.maxHeight = room + 'px';
}
if (typeof window !== 'undefined' && !window._taFitRankWired) {
  window._taFitRankWired = true;
  window.addEventListener('resize', () => { try { _taFitRankList(); } catch (_) {} });
}
