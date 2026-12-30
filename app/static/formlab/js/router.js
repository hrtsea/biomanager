var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// ROUTER
// ============================================================
let currentView = 'dashboard';

// Detail/sub views → the sidebar section that owns them, so the parent nav item
// stays highlighted while you're in a record. Views with their own nav item
// aren't listed (they highlight themselves).
const _NAV_PARENT = {
  'ingredient-detail':          'ingredients',
  'formulation-detail':         'formulations',
  'packages':                   'formulations',   // 3B: the Packages page sits under Formulas (Jun, 22 Oct: not its own sidebar item)
  'batch-detail':               'batches',
  'sample-detail':              'samples',
  'project-detail':             'projects',
  'test-detail':                'testing',
  'template-detail':            'templates',
  'parameter-detail':           'parameters',
  'equipment-detail':           'equipment',
  'procedure-template-detail':  'procedure-templates',
  // Materials + Finished Goods live inside the Inventory section (own paths, same nav item).
  'materials':                  'inventory',
  'finished-goods':             'inventory',
  'suppliers':                  'inventory',
  'shipments':                  'inventory',   // Inventory › Shipments (8 Dec)
  'locations':                  'inventory',   // Inventory › Locations (34r)
  'location-detail':            'inventory',
  'supplier-detail':            'inventory',
  'clients':                    'projects',   // Projects › Clients (Team Phase 1)
  'requests':                   'projects',   // 2b: Projects › Requests (not its own sidebar item, like Packages)
  'discussions':                'projects',   // 2b: Projects › Discussions, every thread in the workspace
  'client-detail':              'projects',
};
let _fromSamplesView = false;
let _currentParams = null;
const _navHistory = [];
const _navForward = [];

// ---- Restore-last-view (per device) -----------------------------------------
// The app has no URL routing, so a reload / crash / session timeout would drop
// you back on the Dashboard and lose your place. We remember the last view in
// localStorage (this device only) and restore it on boot. Detail views map to
// the collection whose record must still exist, else we fall back to the list.
const _LAST_VIEW_KEY = 'formlab_last_view';
const _RESTORE_COLL = {
  'ingredient-detail':         'ingredients',
  'formulation-detail':        'formulations',
  'batch-detail':              'batches',
  'sample-detail':             'samples',
  'project-detail':            'projects',
  'test-detail':               'testResults',
  'template-detail':           'templates',
  'parameter-detail':          'parameters',
  'equipment-detail':          'equipment',
  'procedure-template-detail': 'procedureTemplates',
  'client-detail':             'clients',
  'supplier-detail':           'suppliers',
};
// Where a view lands when its record may be gone (a reload, a workspace switch): a record page whose record this db
// doesn't hold falls back to its section's list.
function _flLandingFor(view, params) {
  const coll = _RESTORE_COLL[view];
  if (!coll) return { view, params };
  const id = (params && typeof params === 'object') ? (params.id ?? params) : params;
  const list = (typeof db !== 'undefined' && db && db[coll]) || [];
  if (Array.isArray(list) && list.some(r => r && r.id === id)) return { view, params };
  const parent = _NAV_PARENT[view];
  return parent ? { view: parent, params: null } : null;
}
function _persistLastView(view, params) {
  try { localStorage.setItem(_LAST_VIEW_KEY, JSON.stringify({ view: view, params: params ?? null })); } catch (_) {}
}
function clearLastView() { try { localStorage.removeItem(_LAST_VIEW_KEY); } catch (_) {} }

// Analyze / filter view-state keys that reference ENTITIES (or reveal the
// previous workspace's activity) — reset on an account boundary (sign-out /
// sign-in) so a signed-in session never inherits a Free session's — or another
// account's — filters. Pure DEVICE/UI prefs (view mode, sidebar, theme, layout,
// collapsed states) are deliberately NOT in this list — they persist by design.
const _ANALYZE_VIEWSTATE_KEYS = [
  'formlab_test_analytics_v1',      // Test Analytics filter bar (_taState)
  'formlab_stability_state',        // Stability view (_stabState — formulationIds / parameter)
  'formlab_compare_filters',        // Test Compare filters
  'formlab_fa_last_compare_ids',    // Formulations-analyze last-compared formula ids
  'formlab_test_compare_viz_state', // Compare visualisation state
  'formlab_tmpl_filters',           // Test Methods list filters
  'formlab_ptmpl_filters',          // Test Panels list filters
];
function clearAnalyzeViewState() {
  _ANALYZE_VIEWSTATE_KEYS.forEach(k => { try { localStorage.removeItem(k); } catch (_) {} });
}
// A workspace switch (Pro / Team) keeps the page you're on, so its in-memory picks must not ride along: they name
// the workspace you left's records, including a restricted project's, and saving, sharing or commenting with the
// screen would carry them into the new workspace (Jun, 14 Nov). Drops every selection that names a record, project,
// panel, parameter or person; keeps the layout prefs (plot, grain, widths, collapsed panes).
function flResetViewStateForSwitch() {
  clearAnalyzeViewState();
  const each = (f) => { try { f(); } catch (_) {} };
  each(() => { _stabState.formulationIds = []; _stabState._stash = {}; _stabState.parameter = ''; });
  each(() => { Object.assign(_taState, { projectIds: [], formulationIds: [], labs: [], performers: [], panelIds: [], rankingsParam: '', instrumentsParam: '' }); });
  each(() => { _testCompareIds = []; Object.keys(_testCompareIdsByMode).forEach(m => { _testCompareIdsByMode[m] = []; }); _testCompareFilters.projectId = '__any__'; });
  each(() => { _frState.criteria = []; Object.assign(_frState.scope, { projects: [], panels: [], statuses: [], instruments: [], conditions: [] }); });
  each(() => { Object.assign(_asmDoeGen, { factors: [], constraints: [], baseFormulaId: '', baseBalanceId: '', balanceFactorId: '', doptAugmentFrom: '', importAmt: null, projectId: '', suggestScope: '' }); });
  each(() => { const a = db && db.assembler; if (a) Object.assign(a, { filterFormulationIds: [], scopeRowIds: [], scopeGrain: '', cellOverrides: {}, customRows: [] }); });
  // The page stays (Jun, 14 Nov: you switch to look at the same thing in the other workspace), but a record's own page
  // falls back to its list, and any other page opens without the arguments it was opened with (they name the old
  // workspace's records). Back and Forward lead into the workspace left behind, so they start over.
  each(() => {
    const land = _flLandingFor(currentView, _currentParams);
    if (!land) { currentView = 'dashboard'; _currentParams = null; }
    else if (land.view !== currentView || !_RESTORE_COLL[currentView]) { currentView = land.view; _currentParams = null; }
    _flDrawn = null;
    _navHistory.length = 0; _navForward.length = 0;
    _persistLastView(currentView, _currentParams);
  });
  try { window.dispatchEvent(new CustomEvent('fl-workspace-switched')); } catch (_) {}
}
// Returns { view, params } to boot into, or null to use the default (dashboard).
// Never returns a dead detail target: if its record is gone (deleted, or on
// another device), it falls back to that section's list.
function restoreLastView() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(_LAST_VIEW_KEY) || 'null'); } catch (_) { saved = null; }
  if (!saved || !saved.view || saved.view === 'dashboard') return null;
  return _flLandingFor(saved.view, saved.params ?? null);
}

// Drill-down auto-capture: any click on an element that triggers navigate()
// inside a <tr data-row-id="..."> (or .ing-card[data-row-id]) is recorded
// as a return hint. The next navigate() call picks it up automatically, so
// individual onclick="navigate(...)" sites don't need to change.
let _pendingReturnHint = null;
document.addEventListener('click', (e) => {
  // Any navigate-family handler: navigate(...), navigateWithReturn(...), and
  // view-specific wrappers like navigateFormFromSamples(...) — the Samples list's
  // Formula column used the latter, so its drill-down never got a return hint.
  // data-return-flash opts in an element whose action doesn't name navigate()
  // (e.g. Dashboard attention chips that open a lot or a stability trend).
  const trigger = e.target.closest('[onclick*="navigate"],[onclick*="openRecordsInList("],[data-return-flash]');
  if (!trigger) return;
  const row = trigger.closest('[data-row-id]');
  if (!row) return;
  const id = row.getAttribute('data-row-id');
  const tag = row.tagName.toLowerCase();
  // CSS.escape handles arbitrary id values (UUIDs, hex strings, etc.)
  _pendingReturnHint = { selector: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.router.ui.object.3bbb586bf3", { defaultValue: "{{p0}}[data-row-id=\"{{p1}}\"]", p0: tag, p1: CSS.escape(id) }) : (`${tag}[data-row-id="${CSS.escape(id)}"]`)) };
  // Where to flash if that row is gone on the way back (its group: a Needs Attention row whose item was fixed).
  const fb = row.closest('[data-return-fallback]');
  if (fb) _pendingReturnHint.fallback = fb.getAttribute('data-return-fallback');
}, true);

// Params to record for the view being LEFT. Most views are fully described by
// their route params, but some hold their on-screen state in module variables:
// Compare's mode / picks / filters, an ingredient detail's open tab, an
// analyzer sub-panel that is a DOM overlay rather than a history entry. Those
// stamp how to rebuild themselves via window._viewReturnCapturers[<view>], so
// Back (and Forward) return to the state you left rather than to the right
// screen showing whatever the state happens to be by then. Used by all three
// stack pushes; params may be a bare id string on detail routes, so never
// spread a string.
function _outgoingParams() {
  let out = _currentParams;
  try {
    const cap = window._viewReturnCapturers && window._viewReturnCapturers[currentView];
    if (typeof cap === 'function') { const r = cap(); if (r) out = { ...((out && typeof out === 'object') ? out : {}), ...r }; }
  } catch (_) {}
  return out;
}

// Compare-first redraw (Jun, 10 Nov: a teammate's change on an ingredient's Documents tab rebuilt the Identification
// tab open on another computer, with nothing different to show). A synced change draws the record page out of sight
// first and compares it with the page's last drawing, so an identical page isn't touched. The raw drawing is compared,
// not the live DOM, which charts, structures and history counts fill in afterwards.
const _FL_RECORD_PAGES = {
  'ingredient-detail': p => renderIngredientDetail(p),
  'formulation-detail': p => renderFormulationDetail(p),
  'batch-detail': p => renderBatchDetail(p),
  'sample-detail': p => renderSampleDetail(p),
  // The main lists too (Jun, 9 Dec: a teammate saving an ingredient redrew the Formulas list open on two other screens,
  // a visible flash in dark mode). An ingredient change can still move a formula's cost, so the list is compared, not
  // skipped.
  formulations: () => renderFormulations(),
  ingredients: () => renderIngredients(),
  batches: () => renderBatches(),
  samples: () => renderSamples(),
  testing: () => renderTesting(),
  projects: () => renderProjects(),
  // Every other page that draws the same twice (Jun, 9 Dec: "check if other views have this unnecessary flicker"; each
  // one was drawn twice in preview and compared equal). Stability and Test Analytics joined once their drawings stopped
  // carrying the time (the print header's, now set on print) and the window-sized height (data-fl-measured).
  stability: () => renderStability(),
  'test-analytics': () => renderTestAnalytics(),
  dashboard: () => renderDashboard(),
  inventory: () => renderInventory(),
  materials: () => renderMaterials(),
  'finished-goods': () => renderFinishedGoods(),
  suppliers: () => renderSuppliers(),
  clients: () => renderClients(),
  shipments: () => (typeof renderShipments === 'function' && renderShipments()),
  locations: () => (typeof renderLocations === 'function' && renderLocations()),
  'location-detail': p => (typeof renderLocationDetail === 'function' && renderLocationDetail(p)),
  documents: () => renderDocumentsLibrary(),
  packages: () => (typeof renderPackagesLibrary === 'function' ? renderPackagesLibrary() : renderDashboard()),
  requests: () => (typeof renderRequestsPage === 'function' ? renderRequestsPage() : renderDashboard()),
  discussions: () => (typeof renderDiscussionsPage === 'function' ? renderDiscussionsPage() : renderDashboard()),
  templates: () => renderTemplates(),
  parameters: () => renderParameters(),
  equipment: () => renderEquipment(),
  'procedure-templates': () => renderProcedureTemplates(),
  workflows: () => renderWorkflows(),
  trash: () => renderTrashView(),
  'client-detail': p => renderClientDetail(p),
  'supplier-detail': p => renderSupplierDetail(p),
  'project-detail': p => renderProjectDetail(p),
  'test-detail': p => renderTestDetail(p),
  'template-detail': p => renderTemplateDetail(p),
  'parameter-detail': p => renderParameterDetail(p),
  'equipment-detail': p => renderEquipmentDetail(p),
  'procedure-template-detail': p => renderProcedureTemplateDetail(p),
};
// Pages whose charts are drawn after the page (by a timer the drawing aside never runs), so drawing them aside leaves
// the charts on screen alone; checked in preview (9 Dec). Any other page with a chart takes the ordinary redraw.
const _FL_CHARTS_AFTER = { dashboard: true, projects: true, stability: true };
const _FL_PAGE_PARTS = ['content', 'topbar-actions', 'page-title'];
// A record page draws every tab and hides all but one. Only the tab on screen counts: a teammate's note on Documents
// changes nothing on Identification (Jun, 10 Nov). A hidden tab that differs is marked stale and redrawn when opened.
const _FL_TAB_PANES = {
  'ingredient-detail': { prefix: 'tab-ing-', shown: () => 'tab-ing-' + _activeIngTab },
  'formulation-detail': { prefix: 'tab-', shown: () => 'tab-' + _activeFormTab },
  'batch-detail': { prefix: 'tab-batch-', shown: () => 'tab-batch-' + _activeBatchTab },
  'sample-detail': { prefix: 'tab-sample-', shown: () => 'tab-sample-' + _activeSampleTab },
  'test-detail': { prefix: 'tab-test-', shown: () => 'tab-test-' + _activeTestTab },
};
let _flDrawn = null, _flDrawingAside = false, _flDrawingReal = false, _flAsideLeft = false, _flRedrawOwed = false;
// A drawing of the current page: its tabs apart from the rest.
function _flPageSnap(view) {
  const content = document.getElementById('content'), tabs = _FL_TAB_PANES[view], panes = {};
  let shell = content ? content.innerHTML : '';
  // A box sized from the window (data-fl-measured) is compared without its style: a drawing out of sight has no window.
  const measured = content ? content.querySelector('[data-fl-measured]') : null;
  if (content && measured && !tabs) {
    const copy = content.cloneNode(true);
    copy.querySelectorAll('[data-fl-measured]').forEach(el => el.removeAttribute('style'));
    shell = copy.innerHTML;
  }
  if (content && tabs) {
    const copy = content.cloneNode(true);
    copy.querySelectorAll('[data-fl-measured]').forEach(el => el.removeAttribute('style'));
    const all = Array.from(copy.querySelectorAll(`[id^="${tabs.prefix}"]`));
    all.filter(p => !all.some(q => q !== p && q.contains(p))).forEach(p => {
      panes[p.id] = p.innerHTML;
      p.innerHTML = '';
      p.removeAttribute('style');
    });
    shell = copy.innerHTML;
  }
  const rest = _FL_PAGE_PARTS.slice(1).map(id => { const el = document.getElementById(id); return el ? el.innerHTML : ''; });
  // A grid's column count is measured from its width (data-cols), which a drawing out of sight doesn't have.
  const plain = h => String(h).replace(/ data-cols="\d+"/g, '');
  Object.keys(panes).forEach(k => { panes[k] = plain(panes[k]); });
  return { rest: plain([shell, ...rest].join('\u0001')), panes };
}
// The page as a synced redraw would draw it now, out of sight. Null when it can't be compared.
function _flDrawAside() {
  const render = _FL_RECORD_PAGES[currentView];
  if (!render || !_flDrawn || _flDrawingAside || _flDrawn.view !== currentView || _flDrawn.key !== JSON.stringify(_currentParams)) return null;
  const live = _FL_PAGE_PARTS.map(id => document.getElementById(id));
  // A chart can't be drawn twice on one canvas's state: a page with one takes the ordinary redraw.
  if (live.some(el => !el) || (live[0].querySelector('canvas') && !_FL_CHARTS_AFTER[currentView])) return null;
  const host = document.createElement('div');
  host.style.display = 'none';
  live.forEach((el, i) => {
    const twin = document.createElement(el.tagName);
    el.id = _FL_PAGE_PARTS[i] + '--live';
    twin.id = _FL_PAGE_PARTS[i];
    host.appendChild(twin);
  });
  document.body.insertBefore(host, document.body.firstChild);   // first in the document, so its ids are the ones found
  // What a page schedules for after its draw (charts, structure fetches) belongs to a real draw.
  const timeout = window.setTimeout, frame = window.requestAnimationFrame;
  window.setTimeout = () => 0;
  window.requestAnimationFrame = () => 0;
  // A page's draw can reach past its own markup (the ingredient tab strip by selector): searches see only the copy, or
  // the real page loses what's marked on it (55p: no tab stayed highlighted, so comments saved no tab).
  document.querySelector = sel => host.querySelector(sel);
  document.querySelectorAll = sel => host.querySelectorAll(sel);
  _flDrawingAside = true; _flAsideLeft = false;
  let html = null;
  if (typeof flPassBegin === 'function') flPassBegin();
  try { render(_currentParams); html = _flPageSnap(currentView); }
  catch (_) { html = null; }
  finally {
    if (typeof flPassEnd === 'function') flPassEnd();
    _flDrawingAside = false;
    delete document.querySelector;
    delete document.querySelectorAll;
    window.setTimeout = timeout;
    window.requestAnimationFrame = frame;
    host.remove();
    live.forEach((el, i) => { el.id = _FL_PAGE_PARTS[i]; });
  }
  return _flAsideLeft ? null : html;
}
// Note which hidden tabs differ from what's on screen.
function _flMarkStale(snap) {
  const d = _flDrawn, tabs = _FL_TAB_PANES[currentView], shown = tabs ? tabs.shown() : null;
  new Set([...Object.keys(d.panes), ...Object.keys(snap.panes)]).forEach(id => { if (id !== shown && d.panes[id] !== snap.panes[id]) d.stale[id] = true; });
}
function flRecordPageUnchanged() {
  const snap = _flDrawAside();
  if (snap === null || snap.rest !== _flDrawn.rest) return false;
  const tabs = _FL_TAB_PANES[currentView], shown = tabs ? tabs.shown() : null;
  if (shown && (_flDrawn.stale[shown] || snap.panes[shown] !== _flDrawn.panes[shown])) return false;
  _flMarkStale(snap);
  return true;
}
// The tab changed in place: what's on screen is this tab's drawing now. Not while a synced change is still owed to the
// page (held by an open edit): the page hasn't shown it, so it must still compare as different.
function flRecordPageRedrawn() {
  if (_flRedrawOwed) return;
  const snap = _flDrawAside();
  if (snap === null) return;
  _flMarkStale(snap);
  _flDrawn.rest = snap.rest;
  _flDrawn.panes = snap.panes;
}
// A tab was opened: a change it missed while hidden draws now, through the same checks as any synced change.
function flRecordTabOpened(paneId) {
  if (_flDrawingAside || _flDrawingReal) return;   // a page's own draw selects its tab; only a person opening one counts
  if (_flDrawn && _flDrawn.stale[paneId] && typeof window.reRender === 'function') window.reRender();
}
function flRecordPageOwed() { _flRedrawOwed = true; }

// A redraw of the same page keeps what didn't change (Jun, 10 Nov: picking a currency flickered the top bar and the
// discussion banner). The buttons, already folded into ⋯ and holding Discuss, stay when the page wrote the same ones.
// The banner stays and re-reads behind the scenes, where a new one sat hidden until its read came back.
let _flTopbarDrawn = null, _flStatusDrawn = null;
function _flKeepable(content) {
  return { box: content ? content.querySelector('.fl-status') : null, bar: content ? content.querySelector('.fl-talk-bar') : null };
}
function _flKeepUnchanged(keepBtns, keep) {
  const actions = document.getElementById('topbar-actions'), content = document.getElementById('content');
  const drawn = actions ? actions.innerHTML : null;
  if (keepBtns && drawn === _flTopbarDrawn) actions.replaceChildren(...keepBtns);
  _flTopbarDrawn = drawn;
  // The status strip around the banner (formula, test report) starts hidden until its cards report back.
  const newBox = content ? content.querySelector('.fl-status') : null, boxHtml = newBox ? newBox.outerHTML : null;
  if (keep && keep.box && newBox && boxHtml === _flStatusDrawn) newBox.replaceWith(keep.box);
  _flStatusDrawn = boxHtml;
  const fresh = (keep && keep.bar && content) ? content.querySelector('.fl-talk-bar') : null;
  if (fresh && fresh.dataset.talkType === keep.bar.dataset.talkType && fresh.dataset.talkId === keep.bar.dataset.talkId) {
    if (fresh !== keep.bar) fresh.replaceWith(keep.bar);
    keep.bar.removeAttribute('data-hydrated');
  }
}

// Fold the buttons and centre the strip now, before the page paints: left to the next frame, the buttons showed
// unfolded for a moment and the strip was placed against that width.
function _flSettleTopbar() {
  if (typeof flTalkTopbarEarly === 'function') flTalkTopbarEarly();
  if (typeof window.flTopbarLayoutNow === 'function') window.flTopbarLayoutNow();
  if (typeof _wfFit === 'function') _wfFit();
}
// A page can redraw itself without navigate (a currency picked on the Cost tab): the same care applies.
function _flRedrawInPlace(draw) {
  const actions = document.getElementById('topbar-actions'), content = document.getElementById('content');
  const keepBtns = actions ? [...actions.childNodes] : null;
  const keep = _flKeepable(content);
  _flDrawingReal = true;
  let out;
  try { out = draw(); }
  finally { _flDrawingReal = false; }
  if (_FL_RECORD_PAGES[currentView]) _flDrawn = { view: currentView, key: JSON.stringify(_currentParams), stale: {}, ..._flPageSnap(currentView) };
  _flKeepUnchanged(keepBtns, keep);
  _flSettleTopbar();
  return out;
}
const _FL_SELF_REDRAWING = [
  'renderIngredientDetail', 'renderFormulationDetail', 'renderBatchDetail', 'renderSampleDetail', 'renderTestDetail', 'renderProjectDetail',
  'renderEquipmentDetail', 'renderTemplateDetail', 'renderParameterDetail', 'renderSupplierDetail', 'renderClientDetail', 'renderLocationDetail', 'renderProcedureTemplateDetail',
  'renderDashboard', 'renderIngredients', 'renderInventory', 'renderMaterials', 'renderFinishedGoods', 'renderInvList', 'renderFormulations', 'renderBatches',
  'renderSamples', 'renderTesting', 'renderProjects', 'renderTemplates', 'renderParameters', 'renderEquipment', 'renderProcedureTemplates', 'renderStability',
  'renderTestAnalytics', 'renderTestCompare', 'renderFindResults', 'renderDoeMatrix', 'renderTrashView', 'renderWorkflows',
];
let _flSelfRedrawWrapped = false;
function _flWrapSelfRedraws() {
  if (_flSelfRedrawWrapped || typeof window === 'undefined') return;
  _flSelfRedrawWrapped = true;
  _FL_SELF_REDRAWING.forEach(name => {
    const draw = window[name];
    if (typeof draw !== 'function') return;
    window[name] = function (...args) {
      if (_flDrawingReal || _flDrawingAside) return draw.apply(this, args);
      return _flRedrawInPlace(() => draw.apply(this, args));
    };
  });
}

let _flOwedRedraw = null;
function flRunOwedRedraw() {
  const o = _flOwedRedraw; _flOwedRedraw = null;
  if (o && o[0] === currentView && JSON.stringify(o[1]) === JSON.stringify(_currentParams)) navigate(o[0], o[1], true);
}
function navigate(view, params, _skipHistory, _returnHint) {
  // A hover card must never outlive its page (37r): its link is about to go.
  if (typeof flHideHoverCards === 'function') { try { flHideHoverCards(); } catch (_) {} }
  if (_flDrawingAside) { _flAsideLeft = true; return; }   // the record is gone: the real redraw does this
  _flWrapSelfRedraws();
  // Pick up an auto-captured hint if no explicit one was passed.
  if (!_returnHint && _pendingReturnHint) {
    _returnHint = _pendingReturnHint;
  }
  _pendingReturnHint = null;
  // A record created from Columns view ("Make batch", "+ Sample"…) opens its
  // page; Back should come back to Columns with it selected and flashed (38a).
  if (typeof _pcReturnHintFor === 'function') {
    try { const h = _pcReturnHintFor(view, params); if (h) _returnHint = h; } catch (_) {}
  }
  // Re-navigating to the page you're already on is an in-place REFRESH, not a
  // drill-down — e.g. an async enrichment / structure fetch / sync re-render that
  // calls navigate('ingredient-detail', id) again while you're already viewing it.
  // It must NOT push a back-stack entry: a duplicate top entry means Back needs an
  // extra press to get past it (and a phantom Forward arrow appears after the
  // first press — the reported "two clicks to leave a detail" bug). Same view AND
  // same params = same destination.
  const _sameDest = view === currentView
    && JSON.stringify(params) === JSON.stringify(_currentParams);
  // A report preview covers the page: an in-place refresh behind it (another tab's save, a settings pull, a favorite,
  // a structure fetch) waits and runs once when the preview closes (Jun, 30 Nov: "background refreshed while print
  // preview is on top"). Only the sync pull checked for it (29 Nov).
  if (_sameDest && document.getElementById('fl-report-overlay')) { _flOwedRedraw = [view, params]; return; }
  // Inline-edit dirty guard: a detail view with an unsaved in-place editor can
  // register window._inlineEditGuard. Honor it before leaving for a NEW destination
  // (an in-place refresh — same dest — must not prompt). The guard returns true if
  // it intercepted (and will re-run this navigation itself once resolved).
  if (!_sameDest && typeof window._inlineEditGuard === 'function') {
    if (window._inlineEditGuard(() => navigate(view, params, _skipHistory, _returnHint))) return;
  }
  // Leaving for a NEW destination: dismiss any open column picker / row-action
  // kebab. They're anchored to the outgoing view's table, so they'd otherwise
  // linger over the new page — the column picker in particular stayed open but
  // targeted the old view, so it couldn't configure the table you navigated to.
  if (!_sameDest) {
    if (typeof closeColPicker === 'function') closeColPicker();
    if (typeof _closeAllCardKebabs === 'function') _closeAllCardKebabs();
    // …and the filter overlay, which lives on <body> and so survived the
    // re-render of the page it belongs to.
    if (typeof flCloseAnyFilterOverlay === 'function') flCloseAnyFilterOverlay();
  }
  // Leaving for a NEW destination: let the outgoing view tidy transient UI state
  // (e.g. an ingredient detail drops its per-tab Edit flags so returning later
  // starts read-only). Runs AFTER the dirty guard above, and receives the
  // destination so a view can exempt in-place jumps to itself.
  if (!_sameDest) {
    try {
      const _lh = window._viewLeaveHooks && window._viewLeaveHooks[currentView];
      if (typeof _lh === 'function') _lh(view, params);
    } catch (_) {}
  }
  if (!_skipHistory && !_sameDest) {
    // The hint travels with the OUTGOING view: when goBack() restores it,
    // we use the hint to scroll-to + flash-highlight the row the user
    // drilled down from. _returnHint is optional; null = no highlight.
    // Analyzer sub-panels (Pivot / Compare) are DOM overlays, not history
    // entries — so if the outgoing view has one open, let it stamp how to
    // reopen itself onto THIS pushed entry (never onto live _currentParams),
    // so Back from wherever we're going restores the analysis, not just the
    // base list. Views opt in via window._viewReturnCapturers[<view>].
    if (currentView) _navHistory.push({ view: currentView, params: _outgoingParams(), returnHint: _returnHint || null, scroll: _captureScroll(), selection: _captureSelection() });
    _navForward.length = 0; // clear forward stack on new navigation
  }
  // URL routing: push browser history so back/forward works and deep links
  // are possible. Only for simple (string or null) params; complex params
  // (objects) skip pushState so the URL stays clean.
  if (!_skipHistory && !_sameDest) {
    try {
      var _slug = (typeof params === 'string' || params == null) ? (params ? view + '/' + params : view) : view;
      history.pushState({ view: view, params: params }, '', '/formlab/' + _slug);
    } catch (_) {}
  }
  _currentParams = params;
  currentView = view;
  _persistLastView(view, params);   // remember where we are, for restore on next boot
  // Tag <body> with the current view so CSS can scope per-page overrides.
  // Strip ":params" off detail pages so e.g. formulation-detail/abc → "formulation-detail".
  document.body.dataset.view = view;
  // List views that share the restyled toolbar/table treatment get a marker
  // class so the shared CSS can target them all at once (vs. per-view selectors).
  document.body.classList.toggle('fl-list-styled',
    ['ingredients', 'inventory', 'materials', 'finished-goods', 'suppliers', 'clients', 'shipments', 'locations', 'formulations', 'templates', 'procedure-templates', 'parameters', 'equipment',
     'batches', 'samples', 'testing', 'documents'].includes(view));
  document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
  // Detail/sub pages have no nav item of their own — keep the SECTION they came
  // from highlighted (e.g. an ingredient detail keeps "Ingredients" active) so
  // the user never loses their place. Falls back to the view's own nav item.
  // Activity filtered to notes is the notes view, opened from Documents (39j): Documents lights, not Activity.
  const navView = (view === 'audit' && typeof _auditFilter !== 'undefined' && _auditFilter && _auditFilter.entityType === 'note')
    ? 'documents' : (_NAV_PARENT[view] || view);
  const navEl = document.getElementById('nav-' + navView);
  if (navEl) {
    navEl.classList.add('active');
    // Keep the active item visible: when a programmatic jump (an AI open_view,
    // the Compare/Stability pivots, a deep link, "Send to DOE") lands on a view
    // whose nav item is scrolled out of the sidebar, the highlight is invisible
    // and you lose your place. block:'nearest' scrolls the sidebar's own nav
    // scroller (#sidebar nav is overflow-y:auto) the MINIMUM needed — and is a
    // no-op when the item is already visible, so ordinary clicks never jump.
    try { navEl.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (_) {}
  }

  const renders = {
    dashboard: renderDashboard,
    ingredients: renderIngredients,
    inventory: renderInventory,
    materials: renderMaterials,
    'finished-goods': renderFinishedGoods,
    suppliers: renderSuppliers,
    clients: renderClients,
    shipments: () => typeof renderShipments === 'function' && renderShipments(),
    locations: () => typeof renderLocations === 'function' && renderLocations(),
    'location-detail': () => typeof renderLocationDetail === 'function' && renderLocationDetail(params),
    'client-detail': () => renderClientDetail(params),
    'supplier-detail': () => renderSupplierDetail(params),
    'ingredient-detail': () => renderIngredientDetail(params),
    documents: renderDocumentsLibrary,
    formulations: renderFormulations,
    'formulation-detail': () => renderFormulationDetail(params),
    batches: renderBatches,
    'batch-detail': () => renderBatchDetail(params),
    samples: renderSamples,
    'sample-detail': () => renderSampleDetail(params),
    projects: renderProjects,
    'project-detail': () => renderProjectDetail(params),
    testing: renderTesting,
    packages: () => (typeof renderPackagesLibrary === 'function' ? renderPackagesLibrary() : renderDashboard()),
    requests: () => (typeof renderRequestsPage === 'function' ? renderRequestsPage() : renderDashboard()),
    discussions: () => (typeof renderDiscussionsPage === 'function' ? renderDiscussionsPage() : renderDashboard()),
    'test-detail': () => renderTestDetail(params),
    'test-compare': () => renderTestCompare(params),
    stability: renderStability,
    'test-analytics': renderTestAnalytics,
    templates: renderTemplates,
    'template-detail': () => renderTemplateDetail(params),
    parameters: renderParameters,
    'parameter-detail': () => renderParameterDetail(params),
    equipment: renderEquipment,
    'equipment-detail': () => renderEquipmentDetail(params),
    'procedure-templates': renderProcedureTemplates,
    'procedure-template-detail': () => renderProcedureTemplateDetail(params),
    'doe-matrix': renderDoeMatrix,
    'find-results': renderFindResults,
    workflows: renderWorkflows,
    data: () => renderDataView('content'),
    trash: renderTrashView,
    audit: () => renderAuditView('content'),
    ai: renderAiAssistant,
  };
  // The actual view render (the heavy part for big lists) + cosmetic post-steps.
  // Routing STATE above is already set synchronously, so currentView/params/
  // body.dataset are correct immediately — only this DOM render is (sometimes)
  // deferred below.
  const _doRender = () => {
    // An in-place refresh of the SAME destination (filterIngredients, a sort, an
    // async structure/enrichment fetch, or a cloud sync echo — all call
    // navigate(view, params, true)) rebuilds #content.innerHTML, which recreates
    // the scroll container and RESETS its scrollTop to 0. For list views the real
    // scroller isn't #content (overflow:hidden) but the region inside .list-card
    // (#…-table-region / #…-visual-region, overflow:auto), which is destroyed and
    // re-made. So capture the scrollTop of #content AND every scrolled id-bearing
    // element first, then restore by id after the rebuild — those ids are stable
    // across a same-destination refresh. (This is the "card-cover structure fetch
    // snaps the list back to the first card" bug: the fetch's SMILES save fired a
    // sync re-render of the list.) goBack (_skipHistory but NOT same-dest) is
    // excluded — it restores its own position via _applyReturnHint.
    const content = document.getElementById('content');
    const _keepScroll = (_skipHistory && _sameDest) ? _captureScroll() : null;
    const _actionsNow = _sameDest ? document.getElementById('topbar-actions') : null;
    const _keepBtns = _actionsNow ? [..._actionsNow.childNodes] : null;
    const _keep = _sameDest ? _flKeepable(content) : null;
    _flDrawingReal = true;
    try { (renders[view] || renderDashboard)(); }
    finally { _flDrawingReal = false; }
    _flDrawn = _FL_RECORD_PAGES[view] ? { view, key: JSON.stringify(_currentParams), stale: {}, ..._flPageSnap(view) } : null;
    _flRedrawOwed = false;
    _flKeepUnchanged(_keepBtns, _keep);
    // Mark DATA (UIDs / numbers / formulas / names) so browser page-translation
    // leaves it verbatim while still translating the chrome. Cheap + idempotent.
    if (typeof _guardDataFromTranslation === 'function') _guardDataFromTranslation(content);
    _updateNavBtns();
    _refreshNavCounts();
    if (typeof wfStripRefresh === 'function') wfStripRefresh(view);   // topbar "you are here" strip
    if (typeof flTalkViewSync === 'function') flTalkViewSync();   // VT: a shared view on screen gets its Discussion bar
    if (!_sameDest && typeof flTalkFollowView === 'function') setTimeout(flTalkFollowView, 0);   // the Discussion panel follows the page
    if (typeof flTourHintMount === 'function') flTourHintMount(view);   // empty analysis view → the Tour (34y)
    _trackRecentForView(view, params);
    _flSettleTopbar();
    if (!_skipHistory) {
      if (content) content.scrollTop = 0;   // forward nav opens the new view at its top
    } else if (_keepScroll) {
      _restoreScroll(_keepScroll);
    }
  };
  // Render synchronously. Menu-bar / nav navigations deliberately do NOT raise
  // the bottom-right "Working…" banner: the big sync beaker already covers the
  // genuinely-slow boot/sync case, and flashing the small banner on every view
  // switch is noise. The banner stays reserved for explicit data load/save
  // actions (Export, cloud Publish/Erase) that wrap themselves in withWorking().
  // One per-draw memo pass around it (utils.js flPassBegin, build 11l).
  if (typeof flPassBegin === 'function') flPassBegin();
  try { _doRender(); }
  finally { if (typeof flPassEnd === 'function') flPassEnd(); }
}

// Detail-view navigations get pushed onto the Recents list so the
// Dashboard "Recent items" widget can offer one-click re-entry to
// the user's last-touched record per entity type. The map's keys
// match navigate() view names; values are the short entity keys
// used by recents-favorites.js. Add an entry here when introducing
// a new entity detail view.
const _RECENT_VIEW_MAP = {
  'formulation-detail':         'formulation',
  'ingredient-detail':          'ingredient',
  'batch-detail':               'batch',
  'sample-detail':              'sample',
  'test-detail':                'test',
  'project-detail':             'project',
  'template-detail':            'template',
  'parameter-detail':           'parameter',
  'equipment-detail':           'equipment',
  'procedure-template-detail':  'procedureTemplate',
};

function _trackRecentForView(view, params) {
  const entity = _RECENT_VIEW_MAP[view];
  if (!entity) return;
  // Detail views are called as navigate('foo-detail', id), so params
  // is the id string. Guard against object-shaped params just in
  // case (e.g. a future detail view passes { id, ... }).
  const id = (typeof params === 'string') ? params : (params && params.id);
  if (!id) return;
  if (typeof recentPush === 'function') recentPush(entity, id);
}

// Refresh the entity-count chips next to each sidebar nav item. Called
// after every navigate() so the counts stay accurate as the user
// creates / deletes records. Count of 0 hides the chip (less visual
// noise on empty pages); any non-zero count is shown.
function _refreshNavCounts() {
  if (typeof db === 'undefined' || !db) return;
  document.querySelectorAll('.nav-count[data-count-key]').forEach(el => {
    const key = el.dataset.countKey;
    // Documents has no db.documents array — it's aggregated across ingredient
    // files, test-result attachments and notebook entries, so count via the
    // same helper the Documents view uses.
    // The Inventory nav badge shows the LOW-STOCK count (an alert), not a row
    // count — and only when unlocked (Pro), so a Free/locked nav never leaks it.
    let arr;
    if (key === 'documents' && typeof _docLibAll === 'function') arr = _docLibAll();
    else if (key === 'inventory') {
      const locked = (typeof hasFeature === 'function' && !hasFeature('inventory'));
      // TTLab Tour: Pro is on during a guided chapter (35a), but the tag still shows (Dan, 2026-09-15).
      const tourMark = !locked && typeof flIsTour === 'function' && flIsTour();
      // Free: the whole subsystem is a Pro teaser-lock → the chip slot carries
      // the PRO mark (the alert count would be noise on a tab you can't use).
      el.classList.toggle('nav-pro', locked || tourMark);
      if (tourMark) { el.textContent = ''; el.setAttribute('aria-label', (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.router.js.text.80edce7d73", { defaultValue: "Pro" }) : ('Pro'))); el.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.router.attr.title.03785f1c09", { defaultValue: "Inventory is a Pro feature, open in the Tour" }) : ('Inventory is a Pro feature, open in the Tour')); el.style.display = ''; return; }
      if (locked) { el.textContent = ''; el.setAttribute('aria-label', (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.router.js.text.80edce7d73", { defaultValue: "Pro" }) : ('Pro'))); el.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.router.attr.title.0cb3d039d7", { defaultValue: "Inventory is a Pro feature — click to see what it adds" }) : ('Inventory is a Pro feature — click to see what it adds')); el.style.display = ''; return; }
      el.removeAttribute('aria-label');
      el.title = '';
      arr = (db.ingredients || []).filter(i => typeof _isLowStock === 'function' && _isLowStock(i));
    }
    else arr = db[key];
    const n = Array.isArray(arr) ? arr.length : 0;
    if (n > 0) {
      el.textContent = n;
      el.style.display = '';
    } else {
      el.textContent = '';
      el.style.display = 'none';
    }
  });
  if (typeof flReviewPillUpdate === 'function') flReviewPillUpdate();   // Team reviews (3A): the top-bar pill
}

function goBack() {
  if (!_navHistory.length) return;
  // A Generate page the Design Space opened from another page (the Dashboard): Back is its Cancel, back to that
  // page with the Design Space reopened (13 Dec). From inside the DOE Matrix the history entry does it.
  if (currentView === 'doe-matrix' && typeof _asmDoeGenCancel !== 'undefined' && _asmDoeGenCancel && _asmDoeGenCancel.origin
      && typeof _asmDoeGenCancelRoute === 'function') { _asmDoeGenCancelRoute(); return; }
  // Honor an unsaved inline-edit guard BEFORE popping history, so cancelling the
  // prompt ("Keep editing") doesn't corrupt the back-stack.
  if (typeof window._inlineEditGuard === 'function') {
    if (window._inlineEditGuard(() => goBack())) return;
  }
  // Formula Analysis is a sub-mode OF the Formulas view (a panel toggle, not a
  // navigation), so Back should close it — return to the formula list — rather
  // than leave Formulas entirely. Mirrors the "Close Analysis" button.
  if (currentView === 'formulations' && typeof _fAnalysisOpen !== 'undefined' && _fAnalysisOpen
      && typeof _setAnalysisOpen === 'function') {
    // Compare launched from ANOTHER view — the Analyze overlay (AI "compare
    // these formulas"), or Stability / Compare Results' Recipes hand-off
    // (openFormulaCompareWith, build 28y): Back returns to that view, instead of
    // the usual "close the panel, stay on Formulas". asmCloseAnalyze already primed
    // _reopenOnReturn, and the history entry the compare pushed when it navigated
    // here IS the doe-matrix, so a normal pop lands there and renderDoeMatrix
    // honours the flag. Reset _fAnalysisOpen directly (not via _setAnalysisOpen)
    // to skip the list re-show we're about to navigate away from.
    if (window._fAnalysisFromOverlay) {
      window._fAnalysisFromOverlay = false;
      _fAnalysisOpen = false;
      _navForward.push({ view: currentView, params: _currentParams });
      if (_navHistory.length) {
        const prev = _navHistory.pop();
        navigate(prev.view, prev.params, true);
      } else if (typeof navigate === 'function') {
        navigate('doe-matrix', null, true);
      }
      return;
    }
    // Record a forward step so the ▸ button can re-open Analysis (it's a panel,
    // not a view, so it rides the forward stack as a marker).
    _navForward.push({ view: 'formulations', params: _currentParams, _reopenAnalysis: true });
    _setAnalysisOpen(false);
    _updateNavBtns();
    return;
  }
  // Batch Compare is a sub-mode OF the Batches view (a panel over the list), so
  // Back should close it — return to the batch list — rather than leave Batches.
  // Mirrors the Formula Analysis case above and the panel's own Close button.
  // Opened from ANOTHER page (Columns view's "Compare batches", 38a): Back goes
  // back there in one step, like Formula Compare's hand-off above.
  if (currentView === 'batches' && window._batchCompareFromElsewhere) {
    window._batchCompareFromElsewhere = false;
  } else if (currentView === 'batches' && typeof _batchCompareIsOpen === 'function' && _batchCompareIsOpen()
      && typeof closeBatchCompare === 'function') {
    closeBatchCompare();
    _updateNavBtns();
    return;
  }
  // Projects Portfolio Pivot is a panel over the dashboard — Back closes it and
  // returns to the dashboard, rather than leaving Projects. (Drill-down instead
  // navigates, so it rides the history stack via _ppReturn.)
  if (currentView === 'projects' && typeof _projectPivotIsOpen === 'function' && _projectPivotIsOpen()
      && typeof closeProjectPivot === 'function') {
    closeProjectPivot();
    _updateNavBtns();
    return;
  }
  // Forward gets the same stamp as Back (see _outgoingParams), or the arrow
  // returns to the right screen with the wrong state on it.
  _navForward.push({ view: currentView, params: _outgoingParams() });
  const prev = _navHistory.pop();
  navigate(prev.view, prev.params, true);
  // Restore the EXACT scroll position the list was at when the user drilled in
  // (the real scrollers are the .list-card #…-table-region / #…-visual-region
  // panes, re-created on render but stable by id). If that lands the row we came
  // from off-screen for any reason, the return-hint still flashes it — but we
  // skip its scrollIntoView so it can't yank the pane away from the restored spot.
  const _restored = _restoreScrollSettled(prev.scroll);
  _restoreSelection(prev.selection);
  if (prev.returnHint) _applyReturnHint(prev.returnHint, _restored);
}

// Snapshot / restore which rows are bulk-selected, so a drill-down (e.g. opening
// Compare or the Stability view from Test Reports) and Back returns not just to
// the same scroll position but with the same rows still checked. Keyed by tbody
// id + row-checkbox value, both stable across the view's re-render.
function _captureSelection() {
  const out = [];
  // Any id'd multiselect container — a Table's <tbody> OR a Cards/Group grid
  // <div> (Test Reports cards, formula/ingredient card grids). Restricting this
  // to <tbody> dropped card-view selections on Back.
  document.querySelectorAll('#content [data-fl-multiselect][id]').forEach(tb => {
    const ids = [...tb.querySelectorAll('.bulk-row-cb:checked')].map(cb => cb.value);
    if (ids.length) out.push([tb.id, ids]);
  });
  return out.length ? out : null;
}
function _restoreSelection(map) {
  if (!map || !map.length) return;
  map.forEach(([tbodyId, ids]) => {
    const tb = document.getElementById(tbodyId);
    if (!tb) return;
    const want = new Set(ids);
    let any = false;
    tb.querySelectorAll('.bulk-row-cb').forEach(cb => { if (want.has(cb.value)) { cb.checked = true; any = true; } });
    if (any && typeof bulkCbChange === 'function') bulkCbChange(tbodyId);  // sync select-all + bar + outline
  });
}

// Snapshot the scrollTop of #content and every scrolled id-bearing element
// inside it (list views scroll an inner #…-table-region, not #content). Returns
// null when nothing is scrolled. Restored by id after a re-render since the ids
// are stable across a rebuild. Shared by the same-destination refresh guard and
// Back-navigation position memory.
function _captureScroll() {
  const content = document.getElementById('content');
  if (!content) return null;
  const out = [];
  const add = (sel, el) => { if (el && (el.scrollTop > 0 || el.scrollLeft > 0)) out.push([sel, el.scrollLeft, el.scrollTop]); };
  add('#content', content);
  content.querySelectorAll('[id]').forEach(el => add('#' + CSS.escape(el.id), el));
  // The horizontal scroller on phones is the inner .table-wrap (which has no id
  // of its own) — key it by its id'd region parent so it survives the re-render.
  content.querySelectorAll('[id$="-table-region"] .table-wrap').forEach(w => {
    const region = w.closest('[id$="-table-region"]');
    if (region && region.id) add('#' + CSS.escape(region.id) + ' .table-wrap', w);
  });
  return out.length ? out : null;
}
// Back-navigation restore that survives late layout: views that finish
// rendering after navigate() returns (Compare Results' chart, Stability) are
// still short when the first restore runs, so the scrollTop clamps near the
// top. Re-apply for ~1.5 s until the target is reached — and stop the moment
// the user scrolls themselves (wheel / touch / keys), so it never fights them.
function _restoreScrollSettled(map) {
  const first = _restoreScroll(map);
  if (!map || !map.length) return first;
  let stop = false;
  const cancel = () => { stop = true; };
  const evs = ['wheel', 'touchstart', 'keydown', 'mousedown'];
  evs.forEach(ev => window.addEventListener(ev, cancel, { capture: true, passive: true, once: true }));
  const reached = () => map.every(([sel, left, top]) => {
    const el = document.querySelector(sel);
    return !el || (Math.abs(el.scrollTop - (top || 0)) <= 2 && Math.abs(el.scrollLeft - (left || 0)) <= 2);
  });
  [60, 150, 300, 500, 800, 1100, 1500].forEach(ms => setTimeout(() => {
    if (stop || reached()) return;
    _restoreScroll(map);
  }, ms));
  setTimeout(() => evs.forEach(ev => window.removeEventListener(ev, cancel, { capture: true })), 1600);
  return first;
}
function _restoreScroll(map) {
  if (!map || !map.length) return false;
  let any = false;
  map.forEach(([sel, left, top]) => {
    const el = document.querySelector(sel);
    if (el) { if (left) el.scrollLeft = left; if (top) el.scrollTop = top; any = true; }
  });
  return any;
}

// Run an in-place re-render (e.g. after deleting the selected rows) WITHOUT the
// list snapping back to the top: snapshot the scroll position, run the render,
// then restore. The scrollers are re-created by the render but keep their ids,
// and a shortened list just clamps the scrollTop — so you stay where you were.
// (Fresh navigation resets to the top via navigate() and doesn't use this.)
function flKeepScroll(renderFn) {
  const snap = _captureScroll();
  renderFn();
  if (snap) _restoreScroll(snap);
}

// Scroll to and briefly flash a row that the user drilled down from.
// Uses inline styles so no CSS additions are required. Waits two frames
// to let the new render settle, then keeps looking for a list drawn late.
function _applyReturnHint(hint, skipScroll) {
  // A chart mark (a bar / heatmap cell in the viz engine): blink it in place.
  if (hint && hint.viz) { if (typeof flVizBlinkReturn === 'function') flVizBlinkReturn(hint.viz); return; }
  if (hint && hint.stab) { if (typeof flStabBlinkReturn === 'function') flStabBlinkReturn(hint.stab); return; }
  if (hint && hint.badge) { if (typeof flBadgeBlinkReturn === 'function') flBadgeBlinkReturn(hint.badge); return; }
  if (!hint || !hint.selector) return;
  // Lists drawn after a server fetch (packages) aren't there yet two frames in: look again for ~2.5 s.
  let tries = 0;
  const view = currentView;
  const find = () => {
    if (currentView !== view) return;
    const el = document.querySelector(hint.selector);
    if (el) return flash(el);
    // The record left the list while you were away (26 Oct: an instrument calibrated from Needs Attention): its group
    // instead, once the page has had a moment to draw.
    if (hint.fallback && tries >= 2) { const fb = document.querySelector(hint.fallback); if (fb) return flash(fb); }
    if (++tries < 25) setTimeout(find, 100);
  };
  requestAnimationFrame(() => requestAnimationFrame(find));
  function flash(el) {
    // The restored scroll can leave it off screen when the page changed meanwhile (a list re-sorted, a row gone above
    // it): bring it into view then too.
    const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null, vh = typeof innerHeight === 'number' ? innerHeight : 0;
    const off = !!(r && vh) && (r.top < 0 || r.bottom > vh);
    if (!skipScroll || off) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    // Row + its pinned (frozen / checkbox) cells, which have their own opaque
    // background and would otherwise stay white while the rest flashes.
    if (typeof flPaintRowFlash === 'function') { flPaintRowFlash(el, (typeof FL_RETURN_FLASH !== 'undefined' ? FL_RETURN_FLASH : '#fde68a'), 'background-color 1.2s ease-out', 900); return; }
    const origBg = el.style.background;
    el.style.transition = 'background-color 1.4s ease-out';
    el.style.background = 'var(--dk-amber-bg2, #fef3c7)';
    setTimeout(() => { el.style.background = origBg; }, 700);
    setTimeout(() => { el.style.transition = ''; }, 2200);
  }
}

// Convenience wrapper: navigate to (view, params) while remembering the row
// the user is leaving from, so a Back press scrolls back and flashes that
// row. sourceSelector should be a CSS selector that finds the row in the
// CURRENT view's DOM (e.g. '#comp-table tr[data-row-idx="3"]').
function navigateWithReturn(view, params, sourceSelector) {
  navigate(view, params, false, sourceSelector ? { selector: sourceSelector } : null);
}

function goForward() {
  if (!_navForward.length) return;
  const next = _navForward.pop();
  // Re-open the Formula Analysis panel (a sub-mode of the Formulas view, not a
  // navigation) if that's what Back had closed.
  if (next._reopenAnalysis && currentView === 'formulations' && typeof _setAnalysisOpen === 'function') {
    _setAnalysisOpen(true);
    _updateNavBtns();
    return;
  }
  _navHistory.push({ view: currentView, params: _outgoingParams() });
  navigate(next.view, next.params, true);
}

function _updateNavBtns() {
  const back = document.getElementById('back-btn');
  const fwd  = document.getElementById('fwd-btn');
  // Disabled, not hidden: the pair shares one backdrop, so hiding a half would
  // collapse the pill to an odd stub. Greying out keeps the control a stable
  // shape and matches how a browser's own back/forward behave.
  if (back) back.disabled = !_navHistory.length;
  if (fwd)  fwd.disabled  = !_navForward.length;
}

// Lets a view record an in-view state change (e.g. view-mode toggle, tab
// switch) on the back-stack without re-running the whole render pipeline.
// `params` is what goBack() should restore on the way back — i.e. they
// describe the PAST state we're committing to history, not the current
// one, so _currentParams stays untouched (otherwise the renderer that
// fires next would mistake the restore marker for its own input and
// instantly revert the state the user is trying to set).
function pushNavHistory(view, params, returnHint) {
  // Capture scroll + return hint exactly as navigate() does. Without this a
  // same-view transition (a tab switch, a grain switch) came back at the top of
  // the page, so Back returned to the right SCREEN but not to the thing you
  // pressed — which reads as the Back button being broken even though it worked.
  // "Exactly as navigate() does" includes the AUTO-captured hint: a row click or
  // an n=N chip arms _pendingReturnHint before running its handler, and a caller
  // that lands here has no reason to know that. Consume it the same way, so the
  // thing you pressed still blinks on the way back.
  const _hint = returnHint || _pendingReturnHint || null;
  _pendingReturnHint = null;
  _navHistory.push({
    view, params,
    returnHint: _hint,
    scroll: _captureScroll(),
  });
  _navForward.length = 0;
  _updateNavBtns();
}

function navigateFormFromSamples(formId) {
  _fromSamplesView = true;
  navigate('formulation-detail', formId);
}

// Open a list view (batches / samples / …) scoped to ONLY the given records, by
// seeding the list's smart-search with a uid-membership query. Reuses
// _aiApplyOpenList, whose navigate() pushes the current view onto the back-stack
// — so the global Back button returns to the parent detail you came from. Used by
// the "open in list" buttons on a formula's / batch's child cards, so a subset
// can be sorted, compared, column-configured, or bulk-acted in the full view.
function openRecordsInList(view, uids) {
  const list = (Array.isArray(uids) ? uids : String(uids || '').split(','))
    .map(s => String(s).trim()).filter(Boolean);
  if (!list.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.router.message.toast.74d1eb8af6", { defaultValue: "Nothing to open." }) : ('Nothing to open.'))); return; }
  if (typeof _aiApplyOpenList !== 'function') return;
  _aiApplyOpenList({ view, search: `uid in [${list.join(', ')}]` });
}

// Header button for a child card ("Batches (3)" / "Samples (4)") that opens the
// listed records in their own list view (openRecordsInList). Returns '' when the
// card is empty, so it's safe to drop into any header. `records` is the array
// being shown; their uids seed the list's smart-search.
const _OPEN_IN_LIST_NAMES = { formulas: flMsg('ui.col.formulas', null, "Formulas"), batches: flMsg('ui.col.batches', null, "Batches"), samples: flMsg('ui.col.samples', null, "Samples"), test: flMsg('ui.page.test_reports', null, "Test Reports"), ingredients: flMsg('ui.col.ingredients', null, "Ingredients") };
function openInListBtnHtml(view, records) {
  const uids = (records || []).map(r => r && r.uid).filter(Boolean);
  if (!uids.length) return '';
  const name = _OPEN_IN_LIST_NAMES[view] || (view.charAt(0).toUpperCase() + view.slice(1));
  return `<button class="btn btn-secondary btn-sm" onclick="openRecordsInList('${view}','${escJsAttr(uids.join(','))}')" data-tip="${flMsg('ui.rt.just_these', { p0: uids.length, p1: name }, "Just these {{p0}}, in the {{p1}} list")}"><img class="dl-icon" src="icns-svg/actions/open.svg?v=b20b833c6f" alt=""> ${flMsg('ui.rt.open_in_list', { p0: name }, "Open in {{p0}}")}</button>`;
}

// ── Navigation loading flourish ──────────────────────────────────────────
// When a sidebar nav item (or the logo) is clicked, show the animated flask
// logo over the content frame, then clear it the moment the view has rendered.
//
// Views render synchronously, which blocks paint — so to make the overlay
// visible *during* a heavy render we must paint it FIRST, then run the render
// on a later frame. We cancel the item's inline onclick (so navigate() doesn't
// run synchronously now), paint the overlay, then re-run the action one frame
// later and hide as soon as it returns. There is no minimum display time:
//   • a fast/instant view only flashes the overlay for a frame (the opacity
//     fade barely starts) — effectively no loading screen, no lost time;
//   • a slow view shows the spinner from before its data renders until done.
// The overlay lives inside #main, so it covers the content + topbar but never
// the left sidebar. Capture-phase listener so it pre-empts the inline handler.
//
// Spam-safe: clicks are COALESCED. Each click just records the latest target
// and (re)starts a single render loop — it never stacks one render chain per
// click. Mashing tabs therefore renders only the tab you land on (intermediate
// ones are skipped, not queued), the loader stays up + pulsing for the whole
// burst, and it clears once things settle. The old per-click chains fought each
// other (show/hide cancelling out) and ran every intermediate render, so the
// loader never appeared and the thread froze under the backlog.
(function () {
  var el = null;
  var queued = null;    // latest pending navigation action (null = nothing waiting)
  var running = false;  // a render loop is in flight

  // Mounted on <body>, not #main: the loader is position:fixed and should cover
  // the whole window including the sidebar. Inside #main it was bounded by that
  // frame, so the rail stayed sharp while everything else dimmed.
  function host() { return document.body; }

  function ensure() {
    if (el && el.isConnected) return el;
    el = document.createElement('div');
    el.className = 'nav-loader';
    el.setAttribute('aria-hidden', 'true');
    // The wave is an HTML <div> transform (.flw), not <img>/SMIL: only
    // HTML-element transforms composite, so the wave keeps scrolling while the
    // heavy synchronous view render blocks the main thread. See .fl-flask in
    // styles.css. --fl-scale = circle size (120) / base (64).
    el.innerHTML = '<div class="nav-loader-circle">' +
      '<span class="fl-flask" style="--fl-scale:1.875" aria-hidden="true">' +
        '<span class="flc"></span>' +
        '<span class="fll"><span class="flw"><svg viewBox="0 0 64 64">' +
          '<rect x="-100" y="46" width="300" height="20" fill="#ffffff"/>' +
          '<path fill="#ffffff" stroke="#ffffff" stroke-width="3.2769" stroke-linecap="round" stroke-linejoin="round" d="m -25.346356,42.021986 c -7.512184,6.348323 -15.989334,-6.949037 -22.938368,0 l -3.276914,7.373049 h 29.492195 z m 22.9160796,0 c -7.5121838,6.348323 -15.9893326,-6.949037 -22.9383666,0 l -3.276914,7.373049 H 0.84663656 Z m 22.9839204,0 c -7.512184,6.348323 -15.989334,-6.949037 -22.9383682,0 l -3.276914,7.373049 H 23.830557 Z m 22.916081,0 c -7.512184,6.348323 -15.989334,-6.949037 -22.938368,0 l -3.276914,7.373049 h 29.492195 z"/>' +
        '</svg></span></span>' +
        '<svg class="flo" viewBox="0 0 64 64">' +
          '<path style="fill:none;stroke:#ffffff;stroke-width:3.2769;stroke-linecap:round;stroke-linejoin:round" d="M 27.085171,28.914341 16.435214,46.118123 c -1.844844,3.195368 -0.408839,5.734597 3.276915,5.734597 h 24.576824 c 3.684277,0.0102 5.119442,-2.543238 3.276912,-5.734597 L 36.915911,28.914341 Z"/>' +
          '<path style="fill:none;stroke:#ffffff;stroke-width:3.5;stroke-linecap:round;stroke-linejoin:round" d="m 26.5,5 h 11 v 19 h -11 z" transform="matrix(0.81922768,0,0,0.81922777,5.7852601,4.3375097)"/>' +
        '</svg>' +
      '</span></div>';
    host().appendChild(el);
    return el;
  }

  function show() { ensure().classList.add('on'); }
  function hide() { if (el) el.classList.remove('on'); }

  function pump() {
    if (running) return;            // a loop is already running; it'll pick up `queued`
    if (!queued) { hide(); return; }
    running = true;
    // Frame 1 lets the overlay paint (and keep pulsing); frame 2 runs the LATEST
    // render. Yielding two frames between renders keeps the thread from jamming
    // under a spam burst, so the loader stays visible the whole time.
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        var act = queued; queued = null;
        try { if (act) act(); }
        catch (err) { if (window.console) console.warn('[nav] render failed', err); }
        finally {
          running = false;
          if (queued) pump();       // more clicks landed mid-render → keep looping (loader stays)
          else hide();              // settled → clear
        }
      });
    });
  }

  document.addEventListener('click', function (e) {
    var item = e.target && e.target.closest &&
               e.target.closest('#sidebar .nav-item, #sidebar .logo');
    if (!item || typeof item.onclick !== 'function') return;  // only inline-handler items
    // A real link inside (the localhost:60000 one under the logo) does its own thing: taking its click over cancelled
    // it, and the logo's Dashboard ran instead (Jun, 1 Nov: "only open in a new tab works").
    if (e.target.closest('a[href]')) return;
    var action = item.onclick;
    // Take over the click so the view doesn't render synchronously before the
    // overlay can paint; record it as the latest target and (re)start the loop.
    e.preventDefault();
    e.stopImmediatePropagation();
    queued = function () { action.call(item, e); };
    show();
    pump();
  }, true);

  window._navLoaderShow = show;
  window._navLoaderHide = hide;
})();

// ── Sidebar logo hover animation ─────────────────────────────────────────
// Hovering the top-left logo (icon + wordmark) swaps the static flask for the
// looping favicon-blue-animated.svg, restoring the static mark on leave. The
// swap reloads the SVG so the animation restarts each hover. Delegated via
// mouseover/mouseout (they bubble) so it survives sidebar re-renders.
(function () {
  var ANIM = '/icns-svg/formlab-logos/favicon-blue-animated.svg?v=f80d4624e9';
  function markImg(target) {
    var logo = target && target.closest && target.closest('#sidebar .logo');
    return logo ? logo.querySelector('.logo-mark img') : null;
  }
  document.addEventListener('mouseover', function (e) {
    var img = markImg(e.target);
    if (!img || img.dataset.anim === '1') return;
    img.dataset.staticSrc = img.getAttribute('src');
    img.src = ANIM;
    img.dataset.anim = '1';
  });
  document.addEventListener('mouseout', function (e) {
    var logo = e.target && e.target.closest && e.target.closest('#sidebar .logo');
    if (!logo) return;
    if (logo.contains(e.relatedTarget)) return;     // moved between children, still inside
    var img = logo.querySelector('.logo-mark img');
    if (!img || img.dataset.anim !== '1') return;
    img.src = img.dataset.staticSrc || img.src;
    img.dataset.anim = '';
  });
})();

// ============================================================
// URL ROUTING: popstate listener + URL parser for deep links
// ============================================================
window.addEventListener('popstate', function (e) {
  if (e.state && e.state.view && typeof navigate === 'function') {
    navigate(e.state.view, e.state.params, true);
  } else if (typeof navigate === 'function') {
    navigate('dashboard', null, true);
  }
});

// Parse /formlab/<view>[/<id>] from location.pathname for deep links.
// Returns { view, params } or null. Only handles simple (string) params;
// complex params (objects) can't be represented in a URL.
function _flUrlView() {
  try {
    var m = location.pathname.match(/\/formlab\/([^\/]+)(?:\/([^\/]+))?/);
    if (!m) return null;
    var view = decodeURIComponent(m[1]);
    var params = m[2] ? decodeURIComponent(m[2]) : null;
    return { view: view, params: params };
  } catch (_) { return null; }
}
