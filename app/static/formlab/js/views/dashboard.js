var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// DASHBOARD — Draggable / Resizable Panel Grid
// ============================================================

const DASH_PANELS = [
  // Triage headline for ONGOING users — rolls up the app's existing alert
  // signals (overdue tests, incomplete reports, drift, expiring docs/lots,
  // regulatory re-checks, low stock, finished-goods stock/expiry, disqualified
  // + trial sources, lots on QC hold) into one prioritized "what needs me now" strip.
  // Full-width, pinned to the very top on first introduction (see
  // _loadDashLayout). Shows a calm "all caught up" when nothing's wrong, so
  // it's never noise. The detailed per-signal panels still exist below.
  { id: 'needs-attention',   label: flMsg('ui.dash.panel.needs_attention', null, 'Needs Attention'),      span: 3, rowSpan: 2 },
  // Workflow orientation — visual map of how the eight entities
  // fit together (library → design → lab). Default-on for new
  // users; dismissable via dashboard edit mode + re-addable via
  // "+ Add Panel". Span-3 (full width) so the three-tier flow
  // doesn't get cramped.
  { id: 'workflow-overview', label: flMsg('ui.dash.panel.workflow_overview', null, 'How TTLab fits together'), span: 3, rowSpan: 2 },
  // Personal-context panels — auto-maintained recents and explicit
  // favorites, sourced from js/recents-favorites.js. These two land
  // at the top of the default order so a returning user sees their
  // last-touched + pinned items first; both are span-2 because the
  // body is a multi-section list that needs horizontal room.
  { id: 'recent-items',     label: flMsg('ui.dash.panel.recent_items', null, 'Recent Items'),         span: 2, rowSpan: 1 },
  { id: 'favorites',        label: flMsg('ui.dash.panel.favorites', null, '★ Favorites'),          span: 2, rowSpan: 1 },
  // Test / quality panels — surface the helpers built out in the Test
  // Panels + Test Reports arc directly on the landing screen so a user
  // can see drift / incomplete work without drilling into individual
  // formulations or samples. drift-alerts is span-2 because failure
  // callouts deserve room to breathe; the others are span-1 by default.
  { id: 'drift-alerts',     label: flMsg('ui.dash.panel.drift_alerts', null, 'Drift Alerts'),         span: 2, rowSpan: 1 },
  // Stability watch — studies already out of spec or trending toward a spec
  // crossing (projected shelf life). Reuses the Stability view's own OLS +
  // shelf-life math via _stabWatchScan(). Span-2 so the projection text fits.
  { id: 'stability-watch',  label: flMsg('ui.dash.panel.stability_watch', null, 'Stability Watch'),      span: 2, rowSpan: 2 },
  { id: 'incomplete-tests', label: flMsg('ui.dash.panel.incomplete_tests', null, 'Incomplete Tests'),     span: 1, rowSpan: 1 },
  { id: 'active-panels',    label: flMsg('ui.dash.panel.active_panels', null, 'Most-Used Panels'),     span: 1, rowSpan: 1 },
  // Design Space map (25a). It was a full-width header card under the count
  // tiles, the second thing on a fresh Showcase load and the only primary
  // button above the fold, for an advanced question (where have I formulated,
  // where are the gaps) a first look doesn't ask. Now a normal one-column
  // panel. Registered AFTER the first two span-1 panels on purpose: the grid
  // packs densely, so the span-1 panels before it fill the gaps beside
  // Favorites and Recent Items, and this one lands beside Drift Alerts, just
  // under "How TTLab fits together".
  { id: 'design-space',     label: flMsg('ui.dash.panel.design_space', null, 'Design Space'),         span: 1, rowSpan: 1 },
  { id: 'recent-activity',  label: flMsg('ui.dash.panel.recent_activity', null, 'Recent Activity'),      span: 1, rowSpan: 2 },
  { id: 'stale-samples',    label: flMsg('ui.dash.panel.stale_samples', null, 'Stale Samples'),        span: 1, rowSpan: 1 },

  { id: 'form-status',    label: flMsg('ui.dash.panel.form_status', null, 'Formula Status'),       span: 1, rowSpan: 1 },
  { id: 'batch-status',   label: flMsg('ui.dash.panel.batch_status', null, 'Batch Status'),         span: 1, rowSpan: 1 },
  { id: 'samp-status',    label: flMsg('ui.dash.panel.samp_status', null, 'Sample Status'),        span: 1, rowSpan: 1 },
  { id: 'proj-status',    label: flMsg('ui.dash.panel.proj_status', null, 'Project Status'),       span: 1, rowSpan: 1 },
  { id: 'proj-forms',     label: flMsg('ui.dash.panel.proj_forms', null, 'Formulas per Project'), span: 2, rowSpan: 1 },
  { id: 'projects-list',  label: flMsg('ui.dash.panel.projects_list', null, 'Projects'),             span: 1, rowSpan: 1 },
  { id: 'recent-forms',   label: flMsg('ui.dash.panel.recent_forms', null, 'Recent Formulas'),      span: 1, rowSpan: 1 },
  { id: 'recent-samples', label: flMsg('ui.dash.panel.recent_samples', null, 'Recent Samples'),       span: 1, rowSpan: 1 },
  { id: 'recent-batches', label: flMsg('ui.dash.panel.recent_batches', null, 'Recent Batches'),       span: 1, rowSpan: 1 },
  { id: 'price-alerts',   label: flMsg('ui.dash.panel.price_alerts', null, 'Price Alerts'),         span: 2, rowSpan: 1 },
  { id: 'doc-expiry',     label: flMsg('ui.dash.panel.doc_expiry', null, 'Documents Expiring'),   span: 2, rowSpan: 1 },
  { id: 'lot-expiry',     label: flMsg('ui.dash.panel.lot_expiry', null, 'Lots Expiring'),        span: 2, rowSpan: 1 },
  { id: 'reg-stale',      label: flMsg('ui.dash.panel.reg_stale', null, 'Regulatory Stale'),     span: 2, rowSpan: 1 },
  // Inventory panels (Pro) — same rows/stats as the Inventory / Materials /
  // Finished Goods views (_invIngredientRows / _invProductRows), so the
  // dashboard never disagrees with the list it links to.
  { id: 'low-stock',      label: flMsg('ui.dash.panel.low_stock', null, 'Low Stock'),            span: 2, rowSpan: 1 },
  { id: 'inv-value',      label: flMsg('ui.dash.panel.inv_value', null, 'Inventory Value'),      span: 1, rowSpan: 1 },
  { id: 'finished-goods', label: flMsg('ui.dash.panel.finished_goods', null, 'Finished Goods'),       span: 2, rowSpan: 1 },
];

const DASH_COST_PANELS = ['price-alerts', 'inv-value'];   // 0267

// Named starting layouts. Each is just a curated panel `order`; spans/rowSpans
// fall back to each panel's DASH_PANELS default and everything not listed is
// hidden. Applied one-click from the topbar "Layout" menu, then fully editable
// via Arrange — a preset is a starting point, NOT a role/permission (real RBAC
// roles are a separate, later Team concern). `order: null` = the full default.
const DASH_PRESETS = [
  {
    id: 'formulator', get label() { return flMsg('ui.dash.preset.formulator.label', null, 'Bench formulator'); },
    get desc() { return flMsg('ui.dash.preset.formulator.desc', null, 'Recipes, recent work, and what needs you'); },
    order: ['needs-attention', 'recent-items', 'favorites', 'recent-forms', 'recent-batches', 'form-status', 'batch-status', 'workflow-overview', 'design-space'],
  },
  {
    id: 'qc', get label() { return flMsg('ui.dash.preset.qc.label', null, 'QC / Analyst'); },
    get desc() { return flMsg('ui.dash.preset.qc.desc', null, 'Testing backlog, drift, and stability'); },
    order: ['needs-attention', 'incomplete-tests', 'drift-alerts', 'stability-watch', 'stale-samples', 'active-panels', 'samp-status', 'recent-samples', 'recent-activity'],
  },
  {
    id: 'manager', get label() { return flMsg('ui.dash.preset.manager.label', null, 'Lab manager'); },
    get desc() { return flMsg('ui.dash.preset.manager.desc', null, 'Projects, throughput, and compliance'); },
    order: ['needs-attention', 'proj-status', 'proj-forms', 'projects-list', 'stability-watch', 'form-status', 'batch-status', 'doc-expiry', 'lot-expiry', 'reg-stale', 'recent-activity'],
  },
  {
    id: 'operations', get label() { return flMsg('ui.dash.preset.operations.label', null, 'Inventory / Operations'); },
    get desc() { return flMsg('ui.dash.preset.operations.desc', null, 'Stock, lots, finished goods, and value'); },
    order: ['needs-attention', 'low-stock', 'lot-expiry', 'finished-goods', 'inv-value', 'batch-status', 'recent-batches', 'price-alerts'],
  },
  {
    id: 'default', get label() { return flMsg('ui.dash.preset.default.label', null, 'Everything'); },
    get desc() { return flMsg('ui.dash.preset.default.desc', null, 'All panels, standard order'); },
    order: null,
  },
];

// The starter layout (45u): while the welcome is still open and the user has no
// saved layout, the grid shows these few panels instead of all of them. Closing
// the welcome brings the full dashboard; a preset, a drag or an added panel saves
// a layout of the user's own, which wins from then on. Not in the Layout menu.
const DASH_STARTER = {
  order: ['workflow-overview', 'recent-forms', 'form-status', 'needs-attention', 'design-space', 'batch-status'],
  spans: { 'recent-forms': 2, 'needs-attention': 2 },
};
function _dashHasSavedLayout() {
  try { return !!localStorage.getItem(DASH_LAYOUT_KEY); } catch (_) { return false; }
}
function _dashStarterLayout() {
  const spans = {}, rowSpans = {};
  DASH_STARTER.order.forEach(pid => {
    const def = DASH_PANELS.find(p => p.id === pid);
    spans[pid]    = DASH_STARTER.spans[pid] ?? def?.span ?? 1;
    rowSpans[pid] = def?.rowSpan ?? 1;
  });
  const hidden = DASH_PANELS.map(p => p.id).filter(id => !DASH_STARTER.order.includes(id));
  return { v: DASH_LAYOUT_V, order: [...DASH_STARTER.order], spans, rowSpans, hidden, headerHidden: [] };
}
// The layout the grid draws: the starter one while it applies, else the saved one.
function _dashLayoutFor(welcomeOpen) {
  return welcomeOpen && !_dashHasSavedLayout() ? _dashStarterLayout() : _loadDashLayout();
}

// Logical grouping for the Arrange "Add Panel" menu, so it reads as categories
// (Overview → Quality & alerts → Status → Recent & activity) instead of raw
// registry order. Any panel not listed falls into an "Other" group at the end.
const _DASH_ADD_GROUPS = [
  { label: flMsg('ui.dash.group.0', null, 'Overview'),          ids: ['needs-attention', 'workflow-overview', 'recent-items', 'favorites', 'design-space'] },
  { label: flMsg('ui.dash.group.1', null, 'Quality & alerts'),  ids: ['stability-watch', 'drift-alerts', 'incomplete-tests', 'stale-samples', 'doc-expiry', 'lot-expiry', 'reg-stale', 'price-alerts'] },
  { label: flMsg('ui.dash.group.2', null, 'Inventory'),         ids: ['low-stock', 'finished-goods', 'inv-value'] },
  { label: flMsg('ui.dash.group.3', null, 'Status charts'),     ids: ['form-status', 'batch-status', 'samp-status', 'proj-status', 'proj-forms'] },
  { label: flMsg('ui.dash.group.4', null, 'Recent & activity'), ids: ['projects-list', 'recent-forms', 'recent-samples', 'recent-batches', 'active-panels', 'recent-activity'] },
];

// The two fixed HEADER blocks above the panel grid (count tiles + the Design
// Space CTA). They're deliberately not grid panels — they're short full-width
// bands, so a 220px grid cell would leave them half-empty. Instead they're
// hideable in place via Arrange (an × like the panels' close button) and
// restorable from the Add-Panel menu. `canShow` gates whether a restored block
// would actually render (the CTA only appears when there are design-space
// projects). Hidden ids live in the layout under `headerHidden`.
const DASH_HEADER_BLOCKS = [
  { id: 'stats',        label: flMsg('ui.dash.header.stats', null, 'Overview counts'),  canShow: () => true },
  // 'design-space' was a header block until 25a; it is a grid panel now.
];

const DASH_LAYOUT_KEY = 'formlab_dash_layout';
// Schema version of a SAVED layout. EVERY writer must persist it. _saveDashLayout
// and the preset-apply path both rebuild the layout object from scratch, and when
// they omitted this the "one-time" v2 lift below re-ran after every save, bumping
// any panel the user had deliberately shrunk back to 1 row up to 2 again. That is
// the "I resize a panel and it is back to default next login" bug.
const DASH_LAYOUT_V = 2;
const DASH_COLS = 3;
const DASH_ROW_H = 220;   // px — must match CSS grid-auto-rows
const DASH_GAP   = 16;    // px — must match CSS gap
let _dashEditMode = false;

function _loadDashLayout() {
  let saved = null;
  try {
    const raw = localStorage.getItem(DASH_LAYOUT_KEY);
    if (raw) saved = JSON.parse(raw);
  } catch {}
  // Did storage actually hold a layout? Drives the migration-write guard below.
  const hadSaved = !!saved;
  if (!saved) saved = { order: [], spans: {}, rowSpans: {}, hidden: [] };
  saved.order    ||= [];
  saved.spans    ||= {};
  saved.rowSpans ||= {};
  saved.hidden   ||= [];
  saved.headerHidden ||= [];   // hidden header blocks (stats / design-space)
  // Layout v2 (2026-09-09): four list-type panels default to two rows now
  // (they clipped at one). Lift a saved layout ONCE for the ones still at the
  // old default of 1; anything the user had already made taller is untouched.
  if (!(saved.v >= DASH_LAYOUT_V)) {
    ['needs-attention', 'workflow-overview', 'stability-watch', 'recent-activity'].forEach(pid => {
      if ((saved.rowSpans[pid] ?? 1) === 1) saved.rowSpans[pid] = 2;
    });
    saved.v = DASH_LAYOUT_V;
    // Persist ONLY when there was a stored layout to lift. With nothing stored
    // there is nothing to migrate, and writing here is actively destructive for
    // Pro: localStorage is empty on a fresh device (and is cleared outright on an
    // identity change), the dashboard paints before the settings pull returns, and
    // this write would mark viewPrefs dirty. The pull then defers to "local", so
    // the debounced push replaces this user's whole cloud viewPrefs object with a
    // synthesized default — the resize (and every other synced pref) reverts on the
    // next login. Fresh installs get the v2 defaults in memory and persist them the
    // first time the user actually arranges something.
    //
    // When there IS a stored layout, go through the SYNC path, not a raw setItem.
    // This key is in VIEW_PREF_KEYS, so a local-only write is never just local: the
    // next pull sees no dirty flag, treats cloud as authoritative, reverts the lift,
    // and the rehydrator repaints the dashboard — which re-enters this function and
    // lifts again, every 60s, with v2 never reaching the cloud. Same shape as the
    // Suppliers viewPrefs loop.
    if (hadSaved) _dashPersistLayout(saved);
  }
  // 25a: the Design Space card moved from the header into the grid. Someone who
  // had closed the header card keeps it closed: carry that over as a hidden
  // panel the first time (once it is in order or hidden, this is a no-op).
  if (saved.headerHidden.includes('design-space') && !saved.order.includes('design-space') && !saved.hidden.includes('design-space')) {
    saved.hidden.push('design-space');
  }
  const hiddenSet = new Set(saved.hidden);
  // Whether Needs Attention was already in the user's saved order BEFORE this
  // merge — drives the one-time top-pin below. Once the user has arranged it,
  // we respect wherever they put it.
  const hadAttention = saved.order.includes('needs-attention');
  // New panels added to DASH_PANELS after a user has a saved layout
  // get auto-inserted. Recents + Favorites are meant to land at the
  // top of the dashboard (most-personal content first), so we
  // unshift those specifically; anything else appends to the end
  // where it doesn't disrupt existing layouts.
  const TOP_PANELS = new Set(['workflow-overview', 'recent-items', 'favorites']);
  DASH_PANELS.forEach(p => {
    if (!saved.order.includes(p.id) && !hiddenSet.has(p.id)) {
      if (TOP_PANELS.has(p.id)) saved.order.unshift(p.id);
      else                       saved.order.push(p.id);
    }
    if (saved.spans[p.id]    == null) saved.spans[p.id]    = p.span;
    if (saved.rowSpans[p.id] == null) saved.rowSpans[p.id] = p.rowSpan;
  });
  // First introduction only: pin the triage strip to the very top for everyone
  // (new users AND existing users who just got it via the merge). It's the
  // headline "what needs me now" — it belongs above the personal/orientation
  // panels. After the user rearranges + saves, hadAttention is true and we
  // leave it wherever they moved it (including hidden).
  if (!hadAttention && !hiddenSet.has('needs-attention')) {
    const i = saved.order.indexOf('needs-attention');
    if (i > 0) { saved.order.splice(i, 1); saved.order.unshift('needs-attention'); }
  }
  return saved;
}

function _saveDashLayout() {
  const panels   = [...document.querySelectorAll('#dash-grid .dash-panel[data-pid]')];
  const order    = panels.map(p => p.dataset.pid);
  const spans    = {};
  const rowSpans = {};
  panels.forEach(p => {
    spans[p.dataset.pid]    = parseInt(p.dataset.span)    || 1;
    rowSpans[p.dataset.pid] = parseInt(p.dataset.rowspan) || 1;
  });
  const visible = new Set(order);
  const hidden  = DASH_PANELS.map(p => p.id).filter(id => !visible.has(id));
  // Carry the header-block visibility forward — it isn't represented in the grid
  // DOM this function scans, so read it from the current saved layout.
  _dashPersistLayout({ v: DASH_LAYOUT_V, order, spans, rowSpans, hidden, headerHidden: [..._dashHeaderHidden()] });
}

// --- Header blocks (count tiles + Design Space CTA) show/hide ---------------
function _dashHeaderHidden() {
  try { const l = JSON.parse(localStorage.getItem(DASH_LAYOUT_KEY) || '{}'); return new Set(Array.isArray(l.headerHidden) ? l.headerHidden : []); }
  catch (_) { return new Set(); }
}
function _dashSetHeaderHidden(id, hide) {
  const l = _loadDashLayout();
  const hh = new Set(l.headerHidden || []);
  if (hide) hh.add(id); else hh.delete(id);
  l.headerHidden = [...hh];
  _dashPersistLayout(l);
  renderDashboard();   // respects _dashEditMode, so Arrange affordances persist
}
function _dashHideHeader(id) { _dashSetHeaderHidden(id, true); }
function _dashShowHeader(id) { document.getElementById('dash-add-menu')?.remove(); _dashSetHeaderHidden(id, false); }

// Persist the dashboard layout. Routes through saveViewPref so that for Pro
// users the change is dirty-marked and debounce-pushed to the cloud (per-user
// viewPrefs), and for Free / local mode it's a plain localStorage write. Accepts
// a layout object or a pre-stringified value.
function _dashPersistLayout(layout) {
  const val = (typeof layout === 'string') ? layout : JSON.stringify(layout);
  if (typeof saveViewPref === 'function') saveViewPref(DASH_LAYOUT_KEY, val);
  else { try { localStorage.setItem(DASH_LAYOUT_KEY, val); } catch (_) {} }
}

// When a Pro cloud pull mirrors this user's dashboard layout into localStorage,
// repaint the dashboard if it's the active view (renderDashboard re-reads the
// layout from localStorage). On any other view there's nothing to do — the next
// visit reads the fresh value. Registered via list-shell's rehydrator hook.
if (typeof registerViewPrefRehydrator === 'function') {
  registerViewPrefRehydrator(function () {
    try {
      if (typeof currentView !== 'undefined' && currentView === 'dashboard' &&
          typeof renderDashboard === 'function' && !_dashEditMode) {
        renderDashboard();
      }
    } catch (_) {}
  });
}

// Relative-time formatter for Dashboard widgets (Recents). Coarse
// granularity is fine here — the widget just needs to convey
// "how stale is this." Caps at "1d ago" because anything older
// in a recents list looks weird; we just say "old" instead.
function _dashTimeAgo(ts) {
  if (!ts) return '—';
  const s = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (s < 60)         return 'just now';
  if (s < 3600)       return `${Math.floor(s/60)}m ago`;
  if (s < 86400)      return `${Math.floor(s/3600)}h ago`;
  if (s < 86400 * 7)  return `${Math.floor(s/86400)}d ago`;
  return 'long ago';
}

// ---- Panel body content ----
// Shared renderer for the dashboard "alert list" cards (doc-expiry / lot-expiry
// / reg-stale): a table capped at 8 rows with a "+N more" footer. Each card
// supplies its column headers (last one is right-aligned) and a per-row renderer
// that returns the row's <td> cells. Keeps the cards to just their gate + the
// row-collection that's actually unique to each.
function _dashAlertTable(headers, rows, renderRow) {
  const ths = headers.map((h, i) =>
    `<th${i === headers.length - 1 ? ' style="text-align:right"' : ''}>${h}</th>`).join('');
  const body = rows.map(r => `<tr>${renderRow(r)}</tr>`).join('');
  return `<div class="table-wrap"><table><thead><tr>${ths}</tr></thead><tbody>${body}</tbody></table></div>`;   // capped + expandable by _dashCapLists
}

// Roll up the app's existing alert signals into one prioritized list for the
// Needs Attention triage strip. Each signal reuses the SAME computation the
// standalone widget uses (kept in lockstep on purpose), and returns:
//   { key, severity:'high'|'med', count, label, route, items:[{label,route,id}] }
// Pro-gated signals (docs/lots/regulatory) are simply absent on Free — this is
// a triage, not a paywall, so we skip rather than show a locked row. Price
// alerts are intentionally excluded: a price move is FYI, not an action item,
// and it would dilute the "needs me now" signal.
// Open one lot: its ingredient's Inventory tab with that lot row flashed (the
// same hand-off a barcode scan uses), so the chip lands on the event itself,
// not just the ingredient.
// "· QC passed, not approved" after a held lot: which holds are ready for a decision (replacement-lot sim, 21 Nov).
function _dashLotQc(lot) {
  try { const w = typeof flLotQcShort === 'function' ? flLotQcShort(lot.id) : ''; return w ? ' · ' + w : ''; } catch (_) { return ''; }
}
function _dashOpenLot(ingId, lotId) {
  try { _ingPendingOpenTab = 'inventory'; } catch (_) {}
  try { _ingReturnFlash = { ingId, rowId: 'ilot-' + lotId }; } catch (_) {}
  if (typeof navigate === 'function') navigate('ingredient-detail', ingId);
}

// Arrow target that opens EXACTLY a signal's records in their list (the
// "Open in list" mechanism), instead of the whole unfiltered page.
function _dashListJump(view, uids, listName, what) {
  const u = [...new Set((uids || []).filter(Boolean))];
  if (!u.length || typeof openRecordsInList !== 'function') return null;
  return { js: `openRecordsInList('${view}',${JSON.stringify(u.join(','))})`, tip: flMsg('ui.dash.sig.jump', { what: what || (u.length === 1 ? flMsg('ui.dash.sig.jump_it', null, 'it') : flMsg('ui.dash.sig.jump_these', { n: u.length }, `these ${u.length}`)), list: listName }, `Open ${what || (u.length === 1 ? 'it' : `these ${u.length}`)} in ${listName}`) };
}
function _dashTestUids(hs) {
  return (hs || []).map(h => { const t = h.testId && (db.testResults || []).find(x => x.id === h.testId); return t && t.uid; });
}
// Stability: open the at-risk studies for the parameter most of them share,
// with the spec band on (the other parameters stay one chip away).
function _dashStabJump(watch) {
  const byP = new Map();
  (watch || []).forEach(w => { if (!byP.has(w.param)) byP.set(w.param, new Set()); byP.get(w.param).add(w.fid); });
  const top = [...byP.entries()].sort((a, b) => b[1].size - a[1].size)[0];
  if (!top) return null;
  return { js: `_dashOpenStability(${JSON.stringify([...top[1]])},${JSON.stringify(top[0])})`, tip: flMsg(top[1].size === 1 ? 'ui.dash.sig.stab_jump_one' : 'ui.dash.sig.stab_jump_many', { n: top[1].size, param: top[0] }, `Open the ${top[1].size} ${top[0]} stud${top[1].size === 1 ? 'y' : 'ies'} in Stability`) };
}
function _dashOpenStability(fids, param) {
  try { _stabSpecForced = true; } catch (_) {}
  if (typeof _stabSeedFormulation === 'function') _stabSeedFormulation(fids);
  if (typeof _stabState !== 'undefined' && param) { _stabState.parameter = param; if (typeof _stabPersist === 'function') _stabPersist(); }
  navigate('stability');
}
// "+N more" expands a row in place (all its items); remembered for the visit
// so Back from a chip keeps it open.
const _dashAttOpen = new Set();
function _dashAttToggle(btn, key) {
  const row = btn && btn.closest('.dash-att-row'); if (!row) return;
  const open = !row.classList.contains('is-open');
  row.classList.toggle('is-open', open);
  if (open) _dashAttOpen.add(key); else _dashAttOpen.delete(key);
  btn.textContent = open ? flMsg('ui.dash.att.toggle_less', null, 'show less') : btn.getAttribute('data-more');
}

// Computed once per draw (build 11l): the Needs Attention panel and its
// "Open these N" links (_dashStaleSampleUids) each ran the whole scan.
function _dashAttentionSignals() {
  return (typeof flPassMemo === 'function') ? flPassMemo('dashAttention', _dashAttentionSignalsNow) : _dashAttentionSignalsNow();
}
function _dashAttentionSignalsNow() {
  const out = [];
  const feat = (k) => (typeof hasFeature !== 'function') || hasFeature(k);
  const DAY = 86400000;

  // 0. Guided first formula in progress / skipped (js/onboarding.js).
  try { const g = (typeof obGuideAttentionSignal === 'function') ? obGuideAttentionSignal() : null; if (g) out.push(g); } catch (_) {}

  // 1. Samples In Testing with no activity in 30+ days.
  try {
    const now = Date.now();
    const flagged = [];
    (db.samples || []).forEach(s => {
      if (s.status !== 'In Testing') return;
      const tests = (db.testResults || []).filter(t => t.sampleId === s.id);
      const dates = tests.map(t => {
        const d = t.testDate ? Date.parse(t.testDate) : (t.createdAt ? Date.parse(t.createdAt) : 0);
        return Number.isFinite(d) ? d : 0;
      }).filter(Boolean);
      const last = dates.length ? Math.max(...dates) : (s.createdAt ? Date.parse(s.createdAt) : 0);
      if (!last || last > now) return;
      const days = Math.round((now - last) / DAY);
      if (days < 30) return;
      flagged.push({ s, days });
    });
    if (flagged.length) {
      flagged.sort((a, b) => b.days - a.days);
      out.push({
        key: 'stale-samples',
        severity: 'med',   // relaxed: overdue ≠ out of spec
        count: flagged.length,
        label: flMsg(flagged.length === 1 ? 'ui.dash.sig.sample_overdue_one' : 'ui.dash.sig.sample_overdue_many', null, `sample${flagged.length === 1 ? '' : 's'} overdue for testing`), labelOf: n => flMsg(n === 1 ? 'ui.dash.sig.sample_overdue_one' : 'ui.dash.sig.sample_overdue_many', null, `sample${n === 1 ? '' : 's'} overdue for testing`),
        route: 'samples', jump: _dashListJump('samples', flagged.map(f => f.s.uid), flMsg('ui.page.samples', null, 'Samples')),
        items: flagged.map(f => ({ label: `${f.s.uid || f.s.id} · ${f.days}d`, route: 'sample-detail', id: f.s.id })),
      });
    }
  } catch (_) {}

  // 2. Test reports missing required params or under-replicated.
  try {
    if (typeof _resolveCompleteness === 'function') {
      const flagged = [];
      (db.testResults || []).forEach(t => {
        if (!t || t._trashed || !t.templateId) return;   // a report in the Trash is not one to finish (49g)
        const c = _resolveCompleteness(t, t.templateId);
        const missing = c.missingRequired.length, under = c.underReplicated.length;
        if (missing + under === 0) return;
        flagged.push({ t, missing, under, c });
      });
      if (flagged.length) {
        flagged.sort((a, b) => String(b.t.createdAt || '').localeCompare(String(a.t.createdAt || '')));
        out.push({
          key: 'incomplete-tests',
          severity: 'med',   // relaxed: missing readings ≠ out of spec
          count: flagged.length,
          label: flMsg(flagged.length === 1 ? 'ui.dash.sig.test_incomplete_one' : 'ui.dash.sig.test_incomplete_many', null, `test report${flagged.length === 1 ? '' : 's'} incomplete`), labelOf: n => flMsg(n === 1 ? 'ui.dash.sig.test_incomplete_one' : 'ui.dash.sig.test_incomplete_many', null, `test report${n === 1 ? '' : 's'} incomplete`),
          route: 'testing', jump: _dashListJump('test', flagged.map(f => f.t.uid), flMsg('ui.page.test_reports', null, 'Test Reports')),
          items: flagged.map(f => ({
            label: `${f.t.reportName || f.t.uid} · ${f.missing ? flMsg('ui.dash.sig.missing_count', { n: f.missing }, `${f.missing} missing`) : flMsg('ui.dash.sig.underrep_count', { n: f.under }, `${f.under} under-rep`)}`,
            // Hover names them, so "2 missing" is never a riddle.
            tip: [f.c.missingRequired.length ? flMsg('ui.dash.sig.not_recorded', null, 'Not recorded') + ': ' + f.c.missingRequired.join(', ') : '',
                  f.c.underReplicated.length ? flMsg('ui.dash.sig.too_few_reps', null, 'Too few replicates') + ': ' + f.c.underReplicated.map(u => flMsg('ui.dash.sig.rep_of', { param: u.param, actual: u.actual, expected: u.expected }, `${u.param} ${u.actual} of ${u.expected}`)).join(', ') : '']
                  .filter(Boolean).join(' · '),
            route: 'test-detail', id: f.t.id,
          })),
        });
      }
    }
  } catch (_) {}

  // 2b. Reports missing a run condition their sample's other reports carry (47z): before 47m a new report saved with
  // no panel condition (Storage) and sat off its arm's trend.
  try {
    if (typeof _trCondGapScan === 'function') {
      const gaps = _trCondGapScan();
      const reps = [...new Map(gaps.map(g => [g.t.id, g])).values()];
      if (reps.length) {
        out.push({
          key: 'cond-gaps', severity: 'med', count: reps.length,
          label: flMsg(reps.length === 1 ? 'ui.dash.sig.test_cond_one' : 'ui.dash.sig.test_cond_many', null, `test report${reps.length === 1 ? '' : 's'} missing a condition`), labelOf: n => flMsg(n === 1 ? 'ui.dash.sig.test_cond_one' : 'ui.dash.sig.test_cond_many', null, `test report${n === 1 ? '' : 's'} missing a condition`),
          route: 'testing', jump: _dashListJump('test', reps.map(g => g.t.uid), flMsg('ui.page.test_reports', null, 'Test Reports')),
          action: { label: flMsg('ui.dash.sig.fill_in', null, 'Fill in'), js: 'openCondGapModal()', tip: flMsg('ui.dash.sig.pick_values', null, 'Pick each value, from the same sample’s other reports') },
          items: reps.map(g => ({
            label: `${g.t.reportName || g.t.uid} · ${g.label}${g.value ? ` → ${g.value}` : ''}`,
            tip: g.value ? flMsg('ui.dash.sig.report_says', { value: g.value }, `The sample’s other reports say ${g.value}`) : flMsg('ui.dash.sig.report_differ', { seen: g.seen.join(', ') }, `The sample’s other reports differ: ${g.seen.join(', ')}`),
            route: 'test-detail', id: g.t.id,
          })),
        });
      }
    }
  } catch (_) {}

  // 3. Readings out of spec vs near a spec limit — two signals, so a real
  // failure is never lumped with an early warning (it used to be one "spec /
  // drift alerts" row, and the report it opened just said "✓ Pass"). Each chip
  // opens the report holding that reading and flashes the measurement row.
  try {
    if (typeof _formulationTestSummary === 'function') {
      const all = [], explore = [];
      (db.formulations || []).forEach(f => {
        const summary = _formulationTestSummary(f.id);
        // Exploration runs (DOE / screening) fail specs by design: held back,
        // counted into one summary line below (12b).
        const into = (typeof flIsExplorationFormula === 'function' && flIsExplorationFormula(f.id)) ? explore : all;
        (summary.alerts || summary.highlights || []).forEach(h => into.push({ ...h, fId: f.id, fName: f.name, projectId: f.projectId }));
      });
      _dashExploreHeld = explore;
      const chip = h => {
        const label = h.param ? `${h.fName} · ${h.param}` : h.fName;
        const tip = h.kind === 'near'
          ? flMsg('ui.dash.sig.near_tip', { side: h.side, value: h.value, unit: h.unit || '', limit: h.limit }, `Passes, but near the ${h.side} limit: ${h.value} ${h.unit || ''} vs ${h.limit}. Opens the report.`)
          : flMsg('ui.dash.sig.fail_tip', null, 'Latest reading failed its spec. Opens the report.');
        return h.testId
          ? { label, tip, route: 'test-detail', id: h.testId, also: { route: 'formulation-detail', id: h.fId },   // the formula's maker sees it under Mine too
              js: `navigate('test-detail',${JSON.stringify(h.testId)});trFocusMeasurement(${JSON.stringify(h.param || '')})` }
          : { label, tip, route: 'formulation-detail', id: h.fId, tab: 'overview' };
      };
      const uniq = list => { const seen = new Set(); return list.filter(h => { const k = h.fId + '|' + (h.param || ''); if (seen.has(k)) return false; seen.add(k); return true; }); };
      const fails = uniq(all.filter(h => h.kind === 'fail' || (h.kind == null && h.severity === 'high')));
      const nears = uniq(all.filter(h => h.kind === 'near'));
      if (fails.length) out.push({
        key: 'out-of-spec', severity: 'high', count: fails.length,
        label: flMsg(fails.length === 1 ? 'ui.dash.sig.reading_oos_one' : 'ui.dash.sig.reading_oos_many', null, `reading${fails.length === 1 ? '' : 's'} out of spec`), labelOf: n => flMsg(n === 1 ? 'ui.dash.sig.reading_oos_one' : 'ui.dash.sig.reading_oos_many', null, `reading${n === 1 ? '' : 's'} out of spec`),
        route: 'test-analytics', jump: _dashListJump('test', _dashTestUids(fails), flMsg('ui.page.test_reports', null, 'Test Reports'), flMsg('ui.dash.sig.jump_readings', null, 'the reports holding these readings')), items: fails.map(chip),
      });
      if (nears.length) out.push({
        key: 'near-limit', severity: 'med', count: nears.length,
        label: flMsg(nears.length === 1 ? 'ui.dash.sig.reading_near_one' : 'ui.dash.sig.reading_near_many', null, `reading${nears.length === 1 ? '' : 's'} near a spec limit`), labelOf: n => flMsg(n === 1 ? 'ui.dash.sig.reading_near_one' : 'ui.dash.sig.reading_near_many', null, `reading${n === 1 ? '' : 's'} near a spec limit`),
        route: 'test-analytics', jump: _dashListJump('test', _dashTestUids(nears), flMsg('ui.page.test_reports', null, 'Test Reports'), flMsg('ui.dash.sig.jump_readings', null, 'the reports holding these readings')), items: nears.map(chip),
      });
    }
  } catch (_) {}

  // "1 lot expired", "3 lots expiring", "4 lots expired or expiring": the words follow the rows (expiry sweep, 7 Dec:
  // ACX-5521 read "1 lot expiring" the day after its date). Items carry "expired" or the days left.
  const expWord = (noun, n, nExp) => flMsg(nExp === n ? 'ui.dash.sig.expired' : nExp ? 'ui.dash.sig.exp_mixed' : 'ui.dash.sig.expiring', { noun: noun === 'document' ? flMsg('ui.dash.sig.noun.document', null, 'document') : noun === 'lot' ? flMsg('ui.dash.sig.noun.lot', null, 'lot') : flMsg('ui.dash.sig.noun.finished_good', null, 'finished good') }, `${noun}${n === 1 ? '' : 's'} ${nExp === n ? 'expired' : nExp ? 'expired or expiring' : 'expiring'}`);

  // 4. Documents expired / expiring ≤30d (Pro).
  try {
    if (feat('docs.expiry') && typeof docExpiryStatus === 'function') {
      const rows = [];
      (db.ingredients || []).forEach(ing => (ing.documents || []).forEach(d => {
        const s = docExpiryStatus(d);
        if (s.status === 'expired' || s.status === 'soon') rows.push({ ing, d, s });
      }));
      if (rows.length) {
        rows.sort((a, b) => (a.s.status === 'expired' ? 0 : 1) - (b.s.status === 'expired' ? 0 : 1));
        out.push({
          key: 'doc-expiry',
          severity: rows.some(r => r.s.status === 'expired') ? 'high' : 'med',
          count: rows.length,
          label: expWord('document', rows.length, rows.filter(r => r.s.status === 'expired').length),
          route: 'documents',
          items: rows.map(r => ({ label: `${r.ing.name} · ${r.d.docType} · ${r.s.status === 'expired' ? flMsg('ui.dash.badge.expired', null, 'expired') : String(r.s.label || '').replace(/^Expires /, '')}`, route: 'ingredient-detail', id: r.ing.id, tab: r.d.docType === 'SDS' ? 'safety' : 'documents' })),
        });
      }
    }
  } catch (_) {}

  // 5. Lots expired / expiring ≤30d (Pro).
  try {
    if (feat('inventory.lots') && typeof lotStatus === 'function') {
      const nowMs = Date.now();
      const rows = [];
      (db.lots || []).forEach(lot => {
        const s = lotStatus(lot, nowMs);
        if (s.depleted) return;
        if (s.expired || s.expiringSoon) {
          const ing = (db.ingredients || []).find(i => i.id === lot.ingredientId);
          rows.push({ lot, ing, s });
        }
      });
      if (rows.length) {
        rows.sort((a, b) => (a.s.expired ? 0 : 1) - (b.s.expired ? 0 : 1) || ((a.s.daysToExpiry ?? 1e9) - (b.s.daysToExpiry ?? 1e9)));
        out.push({
          key: 'lot-expiry',
          severity: rows.some(r => r.s.expired) ? 'high' : 'med',
          count: rows.length,
          label: expWord('lot', rows.length, rows.filter(r => r.s.expired).length),
          route: 'inventory',
          items: rows.map(r => ({
            label: `${r.ing ? r.ing.name : flMsg('ui.dash.sig.no_ingredient', null, 'No ingredient')} · ${r.lot.lotNumber || r.lot.uid} · ${r.s.expired ? flMsg('ui.dash.badge.expired', null, 'expired') : r.s.daysToExpiry + 'd'}`,
            route: r.ing ? 'ingredient-detail' : 'ingredients', id: r.ing ? r.ing.id : '',
            js: r.ing ? `_dashOpenLot('${r.ing.id}','${r.lot.id}')` : 'openOrphanLotsModal()',
          })),
        });
      }
    }
  } catch (_) {}

  // 5b. Instruments failed / overdue / never calibrated / due ≤30d (Pro, 22p).
  try {
    if (feat('equipment.calibration') && typeof eqCalAttentionRows === 'function') {
      const rows = eqCalAttentionRows();
      if (rows.length) {
        const bad = rows.filter(r => r.st.state === 'failed' || r.st.state === 'overdue').length;
        out.push({
          key: 'eq-calibration',
          severity: bad ? 'high' : 'med',
          count: rows.length,
          label: bad === rows.length ? flMsg(rows.length === 1 ? 'ui.dash.sig.inst_cal_one' : 'ui.dash.sig.inst_cal_many', null, `instrument${rows.length === 1 ? '' : 's'} out of calibration`) : flMsg(rows.length === 1 ? 'ui.dash.sig.inst_due_one' : 'ui.dash.sig.inst_due_many', null, `instrument${rows.length === 1 ? '' : 's'} due for calibration`),
          route: 'equipment',
          // A failed unit says how many reports came after its last pass (dogfooding 28 Nov).
          items: rows.map(r => { let n = 0, nb = 0; try { const su = (typeof eqCalSuspect === 'function' && typeof _eqUsageTests === 'function') ? eqCalSuspect(r.e, _eqUsageTests(r.e)) : null; n = su ? su.tests.length : 0; nb = su ? su.batches.length : 0; } catch (_) {}
            return { label: `${r.e.name || r.e.uid} · ${eqCalStatusText(r.st)}${n || nb ? ` · ${[n ? flMsg(n === 1 ? 'ui.dash.sig.report_count_one' : 'ui.dash.sig.report_count_many', { n }, `${n} report${n === 1 ? '' : 's'}`) : '', nb ? flMsg(nb === 1 ? 'ui.dash.sig.batch_count_one' : 'ui.dash.sig.batch_count_many', { n: nb }, `${nb} batch${nb === 1 ? '' : 'es'}`) : ''].filter(Boolean).join(' ' + flMsg('ui.dash.sig.and', null, 'and')) + ' ' + flMsg('ui.dash.sig.since_last_pass', null, 'since the last pass')}` : ''}`, route: 'equipment-detail', id: r.e.id }; }),
        });
      }
    }
  } catch (_) {}

  // 5c. Started batches whose stock was declined and is still owed (Pro inventory, 23w).
  // Jun, 2026-10-13: the "Not taken yet" batches (build 23i) only showed on the batch page
  // and behind a Batches filter. Each row opens the batch (its note has Take stock now);
  // the section opens Batches filtered to them, where More → Take stock… settles many.
  try {
    if (feat('inventory') && typeof batchOwesStock === 'function') {
      const rows = (db.batches || []).filter(b => b && !b._trashed && batchOwesStock(b))
        .sort((a, b) => String(a.preparedDate || a.createdAt || '').localeCompare(String(b.preparedDate || b.createdAt || '')));   // oldest first
      if (rows.length) {
        const fname = (id) => ((db.formulations || []).find(f => f.id === id) || {}).name || '';
        out.push({
          key: 'batch-stock', severity: 'med', count: rows.length,
          label: flMsg(rows.length === 1 ? 'ui.dash.sig.batch_stock_one' : 'ui.dash.sig.batch_stock_many', null, `batch${rows.length === 1 ? '' : 'es'} started without taking ${rows.length === 1 ? 'its' : 'their'} stock`),
          labelOf: n => flMsg(n === 1 ? 'ui.dash.sig.batch_stock_one' : 'ui.dash.sig.batch_stock_many', null, `batch${n === 1 ? '' : 'es'} started without taking ${n === 1 ? 'its' : 'their'} stock`),
          route: 'batches', js: 'batchOpenOwedList()',
          items: rows.map(b => ({ label: `${b.uid || flMsg('ui.dash.badge.batch', null, '(batch)')}${fname(b.formulationId) ? ' · ' + fname(b.formulationId) : ''} · ${b.status}`, route: 'batch-detail', id: b.id })),
        });
      }
    }
  } catch (_) {}

  // 6. Regulatory statuses overdue for re-check (Pro).
  try {
    if (feat('regulatory.status') && typeof regIsStale === 'function') {
      const nowMs = Date.now();
      const rows = [];
      (db.ingredients || []).forEach(ing => (ing.regulatory || []).forEach(r => {
        if (!r || !r.status) return;
        if (regIsStale(r.checkedDate, nowMs)) rows.push({ ing, months: (typeof regMonthsSince === 'function' ? regMonthsSince(r.checkedDate, nowMs) : 0) });
      }));
      if (rows.length) {
        rows.sort((a, b) => (b.months || 0) - (a.months || 0));
        out.push({
          key: 'reg-stale', severity: 'med', count: rows.length,
          label: flMsg(rows.length === 1 ? 'ui.dash.sig.reg_one' : 'ui.dash.sig.reg_many', null, `regulatory re-check${rows.length === 1 ? '' : 's'} overdue`),
          route: 'ingredients', jump: _dashListJump('ingredients', rows.map(r => r.ing.uid), flMsg('ui.page.ingredients', null, 'Ingredients')),
          items: rows.map(r => ({ label: `${r.ing.name} · ${r.months}mo`, route: 'ingredient-detail', id: r.ing.id, tab: 'regulatory' })),
        });
      }
    }
  } catch (_) {}

  // 8. Materials at or below their reorder point (Pro inventory). Same predicate
  //    as the sidebar badge / Inventory "Low stock" filter (_isLowStock).
  try {
    if (feat('inventory') && typeof _isLowStock === 'function') {
      const rows = (db.ingredients || []).filter(i => i && !i._trashed && !i.deletedAt && _isLowStock(i))
        .map(i => { const stock = parseFloat(i.stockOnHand), thr = parseFloat(i.reorderThreshold); return { ing: i, stock, thr, ratio: thr > 0 ? stock / thr : 0 }; });
      if (rows.length) {
        rows.sort((a, b) => a.ratio - b.ratio);   // emptiest first
        out.push({
          key: 'low-stock',
          severity: 'med',   // relaxed: low / out of stock is a to-do, not a failure
          count: rows.length,
          label: flMsg(rows.length === 1 ? 'ui.dash.sig.material_low_one' : 'ui.dash.sig.material_low_many', null, `material${rows.length === 1 ? '' : 's'} at or below reorder point`),
          route: 'inventory', jump: _dashListJump('ingredients', rows.map(r => r.ing.uid), flMsg('ui.page.ingredients', null, 'Ingredients')),
          items: rows.map(r => ({
            label: `${r.ing.name} · ${r.stock > 0 ? `${+r.stock.toFixed(2)} ${r.ing.stockUnit || ''}`.trim() : flMsg('ui.dash.badge.out', null, 'out')}`,
            route: 'ingredient-detail', id: r.ing.id, tab: 'inventory',
          })),
        });
      }
    }
  } catch (_) {}

  // 9. Finished goods expiring or expired (Pro). Same rows as the Finished Goods view (_invProductRows),
  //    keyed by formula. Not "out of stock" (Jun, 2026-10-19): shipping everything a batch made is how
  //    it ends, finished goods have no reorder level, and a sold-out formula sat here for good (Kids
  //    Shampoo). The Finished Goods page still says "Out of stock".
  try {
    if (feat('inventory') && typeof _invProductRows === 'function') {
      const win = (typeof _INV_EXPIRING_DAYS !== 'undefined') ? _INV_EXPIRING_DAYS : 30;
      const rows = _invProductRows().filter(r => r && !r.outOfStock && r.daysToExpiry != null && r.daysToExpiry <= win);
      if (rows.length) {
        // Expired first, then expiring soonest.
        rows.sort((a, b) => (a.daysToExpiry - b.daysToExpiry));
        const anyExpired = rows.some(r => r.daysToExpiry < 0);
        out.push({
          key: 'fg-attention',
          severity: anyExpired ? 'high' : 'med',
          count: rows.length,
          label: expWord('finished good', rows.length, rows.filter(r => r.daysToExpiry < 0).length),
          route: 'finished-goods', jump: _dashListJump('formulas', rows.map(r => r.uid), flMsg('ui.col.formulas', null, 'Formulas')),
          items: rows.map(r => ({
            label: `${r.name || r.uid || flMsg('ui.dash.badge.product', null, '(product)')} · ${r.daysToExpiry < 0 ? flMsg('ui.dash.badge.expired', null, 'expired') : `${r.daysToExpiry}d`}`,
            route: 'formulation-detail', id: r.id, tab: 'stock',
          })),
        });
      }
    }
  } catch (_) {}

  // 10. Stock on hand from a DISQUALIFIED approved source (Pro). A source the
  //     lab has struck off shouldn't still be feeding batches — high severity.
  try {
    if (feat('inventory') && typeof resolveLotSource === 'function' && typeof lotStatus === 'function') {
      const nowMs = Date.now();
      const rows = [];
      (db.lots || []).forEach(lot => {
        if (!lot || lot._trashed || lot.deletedAt) return;
        if (lotStatus(lot, nowMs).depleted) return;
        const ing = (db.ingredients || []).find(i => i.id === lot.ingredientId);
        const src = ing ? resolveLotSource(lot, ing) : null;
        if (src && src.status === 'disqualified') rows.push({ lot, ing, src });
      });
      if (rows.length) {
        out.push({
          key: 'src-disqualified', severity: 'high', count: rows.length,
          label: flMsg(rows.length === 1 ? 'ui.dash.sig.src_disq_one' : 'ui.dash.sig.src_disq_many', null, `lot${rows.length === 1 ? '' : 's'} on hand from a disqualified source`),
          route: 'inventory',
          items: rows.map(r => ({
            label: `${r.ing ? r.ing.name : flMsg('ui.dash.sig.no_ingredient', null, 'No ingredient')} · ${r.lot.lotNumber || r.lot.uid} · ${r.src.supplier || r.src.manufacturer || flMsg('ui.dash.badge.source', null, 'source')}`,
            route: r.ing ? 'ingredient-detail' : 'inventory', id: r.ing ? r.ing.id : '', tab: 'inventory',
            js: r.ing ? `_dashOpenLot('${r.ing.id}','${r.lot.id}')` : 'openOrphanLotsModal()',
          })),
        });
      }
    }
  } catch (_) {}

  // 3A (Team): reviews. High: someone is waiting on a reviewer's decision. Medium: work came back to its maker.
  try {
    if (typeof flReviewQueue === 'function') {
      const rq = flReviewQueue();
      const item = it => ({ label: flReviewItemLabel(it) + (it.rec.review && it.rec.review.note && it.rec.review.state === 'returned' ? ' · ' + it.rec.review.note : ''),
                            route: FL_REVIEW_KINDS[it.kind].route, id: it.rec.id,
                            js: `flReviewPoint('${it.kind}','${escJsAttr(it.rec.id)}');navigate('${FL_REVIEW_KINDS[it.kind].route}','${escJsAttr(it.rec.id)}')` });
      // "For you" (Jun, 20 Oct): asked of this person, so pinned above the lab-wide signals and shown at every level.
      if (rq.waiting.length) out.push({ key: 'review-waiting', severity: 'high', forYou: true, count: rq.waiting.length,
        label: flMsg('ui.dash.sig.review_waiting', null, 'waiting for your review'), js: 'flReviewOpenList()', items: rq.waiting.map(item) });
      if (rq.returned.length) out.push({ key: 'review-returned', severity: 'med', forYou: true, count: rq.returned.length,
        label: flMsg('ui.dash.sig.review_returned', null, 'returned to you with a note'), js: 'flReviewOpenList()', items: rq.returned.map(item) });
    }
    // 2b (0201): requests on this person, their requests that moved, and new @mentions (js/talk.js's inbox).
    if (typeof flTalkInboxRows === 'function') flTalkInboxRows().forEach(r => out.push(r));
    // 3C-4 (0183): the daily check (or the owner's button) found a break in the audit trail. The saved answer, asked at
    // most every 5 minutes; it stays until a check finds the trail intact.
    {
      const p0 = window.__pro && window.__pro.getMemberPolicy ? window.__pro.getMemberPolicy() : null;
      const lc = p0 && p0.owner && Array.isArray(window.flMyCaps) && typeof window.__pro.auditLastCheck === 'function' ? window.__pro.auditLastCheck() : null;
      if (lc && lc.check && lc.check.intact === false)
        out.push({ key: 'trail-broken', severity: 'high', forYou: true, count: 1, label: flMsg('ui.dash.sig.trail_break', null, 'audit trail check found a break'),
          js: "openSettingsModal('security')", items: [{ label: lc.words || flMsg('ui.dash.sig.trail_problem', null, 'The audit trail check found a problem') }] });
    }
    // ES1-3 (0173): five wrong signing passwords lock that person's signing for 30 minutes; the owner is told here (checked
    // when the dashboard draws, at most every 5 minutes) and in the next morning's email. The server's audit rows of the last day.
    const pol = window.__pro && window.__pro.getMemberPolicy ? window.__pro.getMemberPolicy() : null;
    if (pol && pol.owner && Array.isArray(window.flMyCaps)) {
      // Only while the lock is on (Jun, 22 Oct): it ends by itself after 30 minutes, and the morning email keeps the record.
      const now = Date.now(), seen = new Set();
      const until = e => { const x = e && (typeof e.extra === 'string' ? (() => { try { return JSON.parse(e.extra); } catch (_) { return null; } })() : e.extra); return x && x.until ? Date.parse(x.until) : NaN; };
      // The local trail, plus the server's own list (window.__pro.signLocks: a lock made after this tab opened).
      const fresh = typeof window.__pro.signLocks === 'function' ? window.__pro.signLocks() : [];
      const locks = (db.auditLog || []).filter(e => e && e.action === 'sign-locked').concat(fresh)
        .filter(e => e && until(e) > now && !seen.has(e.id) && seen.add(e.id));
      if (locks.length) {
        const name = e => { const x = typeof e.extra === 'string' ? (() => { try { return JSON.parse(e.extra); } catch (_) { return {}; } })() : (e.extra || {}); return x.name || ''; };
        const at = e => { try { return flFormatTime(until(e), { hour: '2-digit', minute: '2-digit' }); } catch (_) { return ''; } };
        out.push({ key: 'sign-locked', severity: 'high', forYou: true, count: locks.length,
          label: flMsg(locks.length === 1 ? 'ui.dash.sig.sign_lock_one' : 'ui.dash.sig.sign_lock_many', null, `signing lock${locks.length === 1 ? '' : 's'} after wrong passwords`), js: "navigate('activity')",
          items: locks.map(e => ({ label: flMsg('ui.dash.sig.sign_locked_msg', { who: name(e) || flMsg('ui.dash.badge.someone', null, 'someone'), at: at(e) }, `Signing locked for ${name(e) || 'someone'} until ${at(e)}`) })) });
        // Gone from the panel when the first lock ends, without waiting for something else to redraw it.
        const next = Math.min(...locks.map(until)) - now + 1000;
        if (next > 0 && next < 31 * 60000 && typeof window.dashRefreshPanel === 'function') {
          clearTimeout(window._flSignLockRedraw);
          window._flSignLockRedraw = setTimeout(() => { if (typeof currentView === 'string' && currentView === 'dashboard') window.dashRefreshPanel('needs-attention'); }, next);
        }
      }
    }
    // PW1-b (0194): members locked out of sign-in after 5 wrong passwords, while the lock is on (30 minutes), for the
    // owner and whoever manages members; Settings › People has Unlock.
    if (pol && Array.isArray(window.flMyCaps) && (pol.owner || window.flMyCaps.includes('member.manage')) && typeof window.__pro.signinLocks === 'function') {
      const now2 = Date.now();
      const sl = (window.__pro.signinLocks() || []).filter(x => x && Date.parse(x.until) > now2);
      if (sl.length) {
        const at2 = x => { try { return flFormatTime(x.until, { hour: '2-digit', minute: '2-digit' }); } catch (_) { return ''; } };
        out.push({ key: 'signin-locked', severity: 'high', forYou: true, count: sl.length,
          label: flMsg(sl.length === 1 ? 'ui.dash.sig.signin_lock_one' : 'ui.dash.sig.signin_lock_many', null, `sign-in lock${sl.length === 1 ? '' : 's'} after wrong passwords`), js: "openSettingsModal('workspace')",
          items: sl.map(x => ({ label: flMsg('ui.dash.sig.signin_locked_msg', { who: x.email || flMsg('ui.dash.badge.someone', null, 'someone'), at: at2(x) }, `Sign-in locked for ${x.email || 'someone'} until ${at2(x)}`) })) });
      }
    }
  } catch (_) {}

  // 11b. Lots whose incoming QC report is out of spec and still in use (food QC sim, 26 Nov). "Readings out of spec"
  //      walks formulas, and a raw-material lot's sample has none, so a failed incoming check reached no one. High:
  //      batches and samples keep drawing the lot until someone holds it. A held lot shows under "lots on hold".
  try {
    if (feat('inventory') && typeof flLotQcState === 'function' && typeof lotStatus === 'function') {
      const nowMs = Date.now();
      const rows = [];
      (db.lots || []).forEach(lot => {
        if (!lot || lot._trashed || lot.deletedAt || lot.status === 'hold') return;
        if (lotStatus(lot, nowMs).depleted) return;
        const q = flLotQcState(lot.id);
        if (q.word !== 'fail') return;
        const ing = (db.ingredients || []).find(i => i.id === lot.ingredientId);
        rows.push({ lot, ing });
      });
      if (rows.length) {
        out.push({
          key: 'lot-qc-fail', severity: 'high', count: rows.length,
          label: flMsg(rows.length === 1 ? 'ui.dash.sig.lot_qc_fail_one' : 'ui.dash.sig.lot_qc_fail_many', null, `lot${rows.length === 1 ? '' : 's'} failed incoming QC`),
          route: 'materials',
          items: rows.map(r => ({
            label: `${r.ing ? r.ing.name : flMsg('ui.dash.sig.no_ingredient', null, 'No ingredient')} · ${r.lot.lotNumber || r.lot.uid}`,
            tip: flMsg('ui.dash.sig.lot_qc_tip', null, 'QC report out of spec. The lot is still in use.'),
            route: r.ing ? 'ingredient-detail' : 'materials', id: r.ing ? r.ing.id : '', tab: 'inventory',
            js: r.ing ? `_dashOpenLot('${r.ing.id}','${r.lot.id}')` : 'openOrphanLotsModal()',
          })),
        });
      }
    }
  } catch (_) {}

  // 12. Lots on QC hold with stock remaining (Pro). Medium: a hold is deliberate
  //     (blocks auto-consumption) but it's an open decision — release or reject.
  try {
    if (feat('inventory') && typeof lotStatus === 'function') {
      const nowMs = Date.now();
      const rows = [];
      (db.lots || []).forEach(lot => {
        if (!lot || lot._trashed || lot.deletedAt || lot.status !== 'hold') return;
        if (lotStatus(lot, nowMs).depleted) return;
        const ing = (db.ingredients || []).find(i => i.id === lot.ingredientId);
        rows.push({ lot, ing });
      });
      if (rows.length) {
        rows.sort((a, b) => String(a.lot.holdAt || '').localeCompare(String(b.lot.holdAt || '')));   // longest-held first
        out.push({
          key: 'lot-hold', severity: 'med', count: rows.length,
          label: flMsg(rows.length === 1 ? 'ui.dash.sig.lot_hold_one' : 'ui.dash.sig.lot_hold_many', null, `lot${rows.length === 1 ? '' : 's'} on hold`),
          route: 'materials',
          items: rows.map(r => ({
            label: `${r.ing ? r.ing.name : flMsg('ui.dash.sig.no_ingredient', null, 'No ingredient')} · ${r.lot.lotNumber || r.lot.uid}${r.lot.holdReason ? ' · ' + r.lot.holdReason : ''}${_dashLotQc(r.lot)}`,
            route: r.ing ? 'ingredient-detail' : 'materials', id: r.ing ? r.ing.id : '', tab: 'inventory',
            js: r.ing ? `_dashOpenLot('${r.ing.id}','${r.lot.id}')` : 'openOrphanLotsModal()',
          })),
        });
      }
    }
  } catch (_) {}

  // 12b. Batches on hold with stock left (Pro). The batch-side twin of 12 (28 Nov: held lots showed here, held
  //      batches nowhere on the Dashboard). Medium: deliberate, but an open decision, release or dispose.
  try {
    if (feat('inventory') && typeof flBatchOnHold === 'function' && typeof _batchStockSummary === 'function') {
      const rows = [];
      (db.batches || []).forEach(b => {
        if (!b || b._trashed || b.deletedAt || !flBatchOnHold(b)) return;
        let left = 0; try { left = Number(_batchStockSummary(b).remaining) || 0; } catch (_) {}
        if (left > 1e-9) rows.push(b);
      });
      if (rows.length) {
        rows.sort((a, b) => String(a.fgHold.at || '').localeCompare(String(b.fgHold.at || '')));   // longest-held first
        const fname = (id) => ((db.formulations || []).find(f => f.id === id) || {}).name || '';
        out.push({
          key: 'batch-hold', severity: 'med', count: rows.length,
          label: flMsg(rows.length === 1 ? 'ui.dash.sig.batch_hold_one' : 'ui.dash.sig.batch_hold_many', null, `batch${rows.length === 1 ? '' : 'es'} on hold`), labelOf: n => flMsg(n === 1 ? 'ui.dash.sig.batch_hold_one' : 'ui.dash.sig.batch_hold_many', null, `batch${n === 1 ? '' : 'es'} on hold`),
          route: 'finished-goods',
          items: rows.map(b => ({ label: `${b.uid || flMsg('ui.dash.badge.batch', null, '(batch)')}${fname(b.formulationId) ? ' · ' + fname(b.formulationId) : ''}${b.fgHold.reason ? ' · ' + b.fgHold.reason : ''}`, route: 'batch-detail', id: b.id })),
        });
      }
    }
  } catch (_) {}

  // 11. Trial sources awaiting a qualification decision (Pro). Medium: a
  //     reminder that an evaluation is open, not a fault.
  try {
    if (feat('inventory') && typeof ingSources === 'function') {
      const rows = [];
      (db.ingredients || []).forEach(ing => {
        if (!ing || ing._trashed || ing.deletedAt) return;
        ingSources(ing).forEach(src => { if (src && src.status === 'trial') rows.push({ ing, src }); });
      });
      if (rows.length) {
        out.push({
          key: 'src-trial', severity: 'med', count: rows.length,
          label: flMsg(rows.length === 1 ? 'ui.dash.sig.trial_src_one' : 'ui.dash.sig.trial_src_many', null, `trial source${rows.length === 1 ? '' : 's'} awaiting qualification`),
          route: 'ingredients', jump: _dashListJump('ingredients', rows.map(r => r.ing.uid), flMsg('ui.page.ingredients', null, 'Ingredients')),
          items: rows.map(r => ({
            label: `${r.ing.name} · ${r.src.supplier || r.src.manufacturer || flMsg('ui.dash.badge.source', null, 'source')}`,
            route: 'ingredient-detail', id: r.ing.id, tab: 'inventory',
          })),
        });
      }
    }
  } catch (_) {}

  // 7. Stability studies out of spec or projected to breach one.
  try {
    if (typeof _stabWatchScan === 'function') {
      // At risk = out of spec, or projected short / marginal (severity ≤ 1).
      // A projection that meets its target shelf life is not a concern.
      const watch = _stabWatchScan().filter(w => w.kind === 'oos' || w.severity <= 1);
      _dashStabRaising = watch;
      if (watch.length) {
        // Relaxed: red only when a MEASURED value is out of spec; projections are amber.
        const anyUrgent = watch.some(w => w.kind === 'oos');
        out.push({
          key: 'stability-watch',
          severity: anyUrgent ? 'high' : 'med',
          count: watch.length,
          label: flMsg(watch.length === 1 ? 'ui.dash.sig.stab_risk_one' : 'ui.dash.sig.stab_risk_many', null, `stability stud${watch.length === 1 ? 'y' : 'ies'} at risk`), labelOf: n => flMsg(n === 1 ? 'ui.dash.sig.stab_risk_one' : 'ui.dash.sig.stab_risk_many', null, `stability stud${n === 1 ? 'y' : 'ies'} at risk`),
          route: 'stability', jump: _dashStabJump(watch),
          items: watch.map(w => ({
            label: `${w.fname} · ${w.param}`,
            // Open that exact trend (this formula × this parameter), the same
            // entry the formula page's sparkline uses.
            route: 'stability', id: '', of: { route: 'formulation-detail', id: w.fid },   // whose it is (Mine)
            js: `perfOpenTrend('formulation',${JSON.stringify(w.fid)},${JSON.stringify(w.param)},{spec:true})`,
          })),
        });
      }
    }
  } catch (_) {}

  // 7b. Stability pulls overdue or due within a week (Jun, 1 Nov): Time points' Next, across the workspace.
  try {
    if (typeof _stabPullsDueScan === 'function') {
      const due = _stabPullsDueScan().filter(r => r.next.days <= 7);
      if (due.length) {
        const when = d => d < 0 ? flMsg('ui.dash.sig.pull_overdue', { n: -d }, `overdue ${-d} d`) : d === 0 ? flMsg('ui.dash.sig.pull_today', null, 'due today') : flMsg('ui.dash.sig.pull_in', { n: d }, `due in ${d} d`);
        const fids = [...new Set(due.map(r => r.fid))];
        out.push({
          // A missed pull is time-bound, like an instrument past calibration: Critical; due this week: Important.
          key: 'stability-pulls', severity: due.some(r => r.next.days < 0) ? 'high' : 'med', count: due.length,
          label: flMsg(due.length === 1 ? 'ui.dash.sig.pull_due_one' : 'ui.dash.sig.pull_due_many', null, `stability pull${due.length === 1 ? '' : 's'} due`), labelOf: n => flMsg(n === 1 ? 'ui.dash.sig.pull_due_one' : 'ui.dash.sig.pull_due_many', null, `stability pull${n === 1 ? '' : 's'} due`),
          route: 'stability',
          jump: { js: `stabOpenTimepoints(${JSON.stringify(fids)},${JSON.stringify(due[0].param)})`, tip: fids.length === 1 ? flMsg('ui.dash.sig.open_points_one', null, 'Open Time points for this formula') : flMsg('ui.dash.sig.open_points_many', { n: fids.length }, `Open Time points for these ${fids.length} formulas`) },
          action: [{ label: flMsg('ui.dash.sig.pull_list', null, 'Pull list'), js: 'stabPrintPullList()', tip: flMsg('ui.dash.sig.pull_list_tip', null, 'Print the pulls overdue or due in the next 14 days, with sample barcodes'), pro: true },
            { label: flMsg('ui.dash.sig.calendar', null, 'Calendar'), js: 'stabExportPullCalendar()', tip: flMsg('ui.dash.sig.calendar_tip', null, 'Every pull still ahead as a calendar file (.ics) for Outlook, Google or Apple Calendar'), pro: true }],
          items: due.map(r => ({
            label: `${r.fname} · ${r.cond.replace(/^Storage\s+/i, '')} · ${r.next.label} · ${when(r.next.days)}`,
            tip: r.own ? flMsg('ui.dash.sig.due_on_formula', { date: r.next.due.toISOString().slice(0, 10) }, `Due ${r.next.due.toISOString().slice(0, 10)} on the formula’s schedule`) : flMsg('ui.dash.sig.due_on_standard', { date: r.next.due.toISOString().slice(0, 10) }, `Due ${r.next.due.toISOString().slice(0, 10)} on the standard schedule`),
            route: 'stability', id: '', of: { route: 'formulation-detail', id: r.fid },   // whose it is (Mine)
            js: `stabOpenTimepoints(${JSON.stringify(r.fid)},${JSON.stringify(r.param)})`,
          })),
        });
      }
    }
  } catch (_) {}

  // 8. Exploration runs (12b): their alerts, held back from the rows above,
  // as one quiet line per workspace; and projects that look like explorations
  // but aren't marked, with an offer to mark them.
  try {
    const held = _dashExploreHeld || [];
    _dashExploreHeld = null;
    let stabHeld = [];
    try { stabHeld = (typeof _stabWatchScan === 'function') ? _stabWatchScan({ includeExploration: true }).filter(w => (w.kind === 'oos' || w.severity <= 1) && flIsExplorationFormula(w.fid)) : []; } catch (_) {}
    const byProj = new Map();
    const fProj = (fid) => { const f = (typeof getFormulation === 'function') ? getFormulation(fid) : null; return f ? f.projectId : null; };
    held.forEach(h => { const k = h.projectId || ''; byProj.set(k, (byProj.get(k) || 0) + 1); });
    stabHeld.forEach(w => { const k = fProj(w.fid) || ''; byProj.set(k, (byProj.get(k) || 0) + 1); });
    const nHeld = held.length + stabHeld.length;
    if (nHeld) {
      const pname = (pid) => ((typeof getProject === 'function' && getProject(pid)) || {}).name || flMsg('ui.dash.sig.no_project', null, 'No project');
      out.push({
        key: 'exploration', severity: 'info', count: nHeld,
        label: flMsg(nHeld === 1 ? 'ui.dash.sig.explore_one' : 'ui.dash.sig.explore_many', null, `alert${nHeld === 1 ? '' : 's'} from exploration runs (DOE, screening), expected while exploring`),
        route: 'projects',
        items: [...byProj.entries()].sort((a, b) => b[1] - a[1]).map(([pid, n]) => ({
          label: `${pname(pid)} · ${n}`, tip: flMsg('ui.dash.sig.explore_tip', null, 'Open the project. Its runs still show their results everywhere; only the alerts are held back.'),
          route: pid ? 'project-detail' : 'projects', id: pid || '',
        })),
      });
    }
    const dismissed = _dashExploreDismissed();
    const cands = (typeof flExplorationCandidates === 'function') ? flExplorationCandidates().filter(p => !dismissed.has(p.id)) : [];
    if (cands.length) {
      // Only worth asking about when they actually raise alerts.
      const cand = new Set(cands.map(p => p.id));
      const raising = new Map();
      out.forEach(sig => (sig.items || []).forEach(it => {
        const t = it.route === 'test-detail' ? ((typeof flFindById === 'function') ? flFindById('testResults', it.id) : (db.testResults || []).find(x => x.id === it.id)) : null;
        const smp = t && (typeof getSample === 'function' ? getSample(t.sampleId) : null);
        const pid = smp ? fProj(smp.formulationId) : (it.route === 'formulation-detail' ? fProj(it.id) : null);
        if (pid && cand.has(pid)) raising.set(pid, (raising.get(pid) || 0) + 1);
      }));
      (_dashStabRaising || []).forEach(w => { const pid = fProj(w.fid); if (pid && cand.has(pid)) raising.set(pid, (raising.get(pid) || 0) + 1); });
      const list = cands.filter(p => raising.has(p.id));
      if (list.length) {
        const n = list.reduce((a, p) => a + raising.get(p.id), 0);
        out.push({
          key: 'explore-suggest', severity: 'info', suggest: true, count: list.length,
          label: flMsg(list.length === 1 ? 'ui.dash.sig.explore_suggest_one' : 'ui.dash.sig.explore_suggest_many', { n }, `project${list.length === 1 ? ' looks' : 's look'} like DOE / screening work, raising ${n} of these alerts. Mark as Exploration?`),
          route: 'projects', js: 'dashMarkExploration()',
          items: list.map(p => ({ label: `${p.name} · ${raising.get(p.id)}`, tip: flMsg('ui.dash.sig.open_project', null, 'Open the project'), route: 'project-detail', id: p.id })),
        });
      }
    }
  } catch (_) {}
  _dashStabRaising = null;

  // The "mark as Exploration?" offer first (it is what clears the noise), then
  // high severity, then by count (biggest backlog); the exploration summary last.
  const rank = (x) => x.forYou ? -2 : x.suggest ? -1 : x.severity === 'high' ? 0 : x.severity === 'info' ? 2 : 1;   // "for you" first (3A)
  out.sort((a, b) => rank(a) - rank(b) || b.count - a.count);
  return out;
}
let _dashExploreHeld = null, _dashStabRaising = null;
function _dashExploreDismissed() {
  try { return new Set(JSON.parse(localStorage.getItem('formlab_dash_explore_dismissed') || '[]')); } catch (_) { return new Set(); }
}
// "Mark as Exploration?": tick the projects that are; the unticked ones are
// remembered as not, and not suggested again.
function dashMarkExploration() {
  const dismissed = _dashExploreDismissed();
  const list = (typeof flExplorationCandidates === 'function' ? flExplorationCandidates() : []).filter(p => !dismissed.has(p.id));
  if (!list.length) return;
  showModal(flMsg('ui.dash.modal.mark_explore', null, 'Mark as Exploration'), `
    <p style="margin:0 0 10px;font-size:13px;line-height:1.5;color:var(--text)">${flMsg('ui.dash.modal.explore_body', null, "Exploration projects (DOE, screening) are expected to fail specs, so their readings stop raising Needs Attention alerts and show as one summary line. Their results are unchanged everywhere else, and you can turn it off in the project's settings.")}</p>
    <div style="display:flex;flex-direction:column;gap:6px">
      ${list.map(p => `<label style="display:flex;align-items:center;gap:8px;text-transform:none;letter-spacing:0;font-weight:500;cursor:pointer"><input type="checkbox" class="dme-cb" value="${esc(p.id)}" checked style="width:auto"> ${esc(p.name)}</label>`).join('')}
    </div>
    <p style="margin:10px 0 0;font-size:12px;color:var(--text-muted)">${flMsg('ui.dash.modal.explore_foot', null, "Unticked projects won't be suggested again.")}</p>`, () => {
    const boxes = [...document.querySelectorAll('.dme-cb')];
    boxes.filter(b => b.checked).forEach(b => updateProject(b.value, { exploratory: true }));
    const no = boxes.filter(b => !b.checked).map(b => b.value);
    if (no.length) { const val = JSON.stringify([...dismissed, ...no]); if (typeof saveViewPref === 'function') saveViewPref('formlab_dash_explore_dismissed', val); else { try { localStorage.setItem('formlab_dash_explore_dismissed', val); } catch (_) {} } }
    if (typeof flPassInvalidate === 'function') flPassInvalidate();
    if (typeof renderDashboard === 'function' && currentView === 'dashboard') renderDashboard();
  }, false, null, flMsg('ui.dash.modal.mark_explore', null, 'Mark as Exploration'));
}

function _dashPanelBodyHtml(pid) {
  const noData = msg =>
    `<div style="display:flex;align-items:center;justify-content:center;height:100%;padding:24px 28px;color:var(--dk-faint, #94a3b8);font-size:13px;text-align:center;line-height:1.5">${msg}</div>`;

  // String(...) coerces numeric createdAt/updatedAt (legacy or
  // dirty-test) values to strings so localeCompare can't throw and
  // brick the dashboard boot. ISO strings (the canonical shape) still
  // sort correctly; numeric millisecond timestamps fall back to string
  // comparison which puts them in approximately the right order.
  const _ts = v => String(v == null ? '' : v);
  const recentForms    = [...db.formulations].sort((a,b)=>_ts(b.updatedAt).localeCompare(_ts(a.updatedAt))).slice(0,5);
  const recentSamples  = [...db.samples].sort((a,b)=>_ts(b.createdAt).localeCompare(_ts(a.createdAt))).slice(0,5);
  const recentBatches  = [...db.batches].sort((a,b)=>_ts(b.updatedAt).localeCompare(_ts(a.updatedAt))).slice(0,5);
  const recentProjects = [...db.projects].sort((a,b)=>_ts(b.updatedAt).localeCompare(_ts(a.updatedAt))).slice(0,5);

  const chartWrap = id =>
    `<div class="fl-chart-box" style="position:relative;width:100%;height:100%;min-height:0"><canvas id="${id}"></canvas></div>`;

  switch (pid) {
    case 'needs-attention': {
      const allSignals = _dashAttentionSignals();
      // The level you chose (12b): Critical / Important / All. Hidden rows
      // are counted under the list so nothing disappears without a word.
      const level = _dashAttLevel();
      const leveled = allSignals.filter(sg => _dashAttShows(sg, level));
      const hiddenN = allSignals.length - leveled.length;
      // Mine / Everyone (Team) and rows marked Seen (Jun, 22 Oct): see _dashAttScoped / _dashAttSeenHides.
      const scoped = _dashAttScoped(leveled);
      const seenRows = scoped.list.filter(sg => _dashAttSeenHides(sg));
      const signals = _dashAttShowSeen ? scoped.list : scoped.list.filter(sg => !seenRows.includes(sg));
      const scopeNote = scoped.shared
        ? `<button type="button" class="dash-att-hidden" onclick="dashSetAttScope('everyone')" title="${flMsg('ui.dash.att.scope_title', null, 'Stock, library and equipment alerts belong to the whole workspace')}">${flMsg(scoped.shared === 1 ? 'ui.dash.att.scope_one' : 'ui.dash.att.scope_many', { n: scoped.shared }, `${scoped.shared} workspace-wide ${scoped.shared === 1 ? 'alert' : 'alerts'} in Everyone`)}</button>` : '';
      const seenNote = seenRows.length
        ? `<button type="button" class="dash-att-hidden" onclick="_dashAttToggleSeen()" title="${_dashAttShowSeen ? flMsg('ui.dash.att.seen_hide_title', null, 'Hide them again') : flMsg('ui.dash.att.seen_show_title', null, 'Rows you marked Seen come back by themselves when something new joins them')}">${_dashAttShowSeen ? flMsg('ui.dash.att.seen_hide', null, 'Hide') : flMsg('ui.common.show', null, 'Show')} ${flMsg(seenRows.length === 1 ? 'ui.dash.att.seen_one' : 'ui.dash.att.seen_many', { n: seenRows.length }, `${seenRows.length} seen ${seenRows.length === 1 ? 'row' : 'rows'}`)}</button>` : '';
      const hiddenNote = hiddenN
        ? `<button type="button" class="dash-att-hidden" onclick="dashSetAttLevel('${level === 'critical' ? 'important' : 'all'}')" title="${flMsg('ui.dash.att.show_them', null, 'Show them')}">${flMsg(hiddenN === 1 ? 'ui.dash.att.kind_one' : 'ui.dash.att.kind_many', { n: hiddenN, level: level === 'critical' ? flMsg('ui.dash.att.level.important', null, 'Important') : flMsg('ui.dash.att.level.all', null, 'All') }, `${hiddenN} more ${hiddenN === 1 ? 'kind' : 'kinds'} of alert at ${level === 'critical' ? 'Important' : 'All'}`)}</button>` : '';
      if (!signals.length) {
        return `<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;min-height:110px;padding:20px;text-align:center">
          <div style="font-size:24px;line-height:1;color:var(--success);margin-bottom:7px">✓</div>
          <div style="font-size:14px;font-weight:600;color:var(--text)">${level === 'critical' ? flMsg('ui.dash.att.nothing_critical', null, 'Nothing critical') : flMsg('ui.dash.att.all_caught_up', null, 'All caught up')}</div>
          <div style="font-size:12.5px;color:var(--text-muted);margin-top:3px">${flMsg('ui.dash.att.nothing_now', null, 'Nothing needs your attention right now.')}</div>
          ${[hiddenNote, scopeNote, seenNote].filter(Boolean).map(h => `<div style="margin-top:8px">${h}</div>`).join('')}
        </div>`;
      }
      const rows = signals.map(s => {
        const red = s.severity === 'high', info = s.severity === 'info';
        const color = red ? 'var(--dk-red-fg, #dc2626)' : info ? 'var(--primary)' : 'var(--dk-amber-fg, #d97706)';
        // An item may name a detail TAB (e.g. the ingredient Inventory tab) —
        // the ingredient route accepts {id, tab} params (see renderIngredientDetail).
        // data-return-flash + data-row-id: the router records the clicked chip as
        // the return hint (even for js actions that don't call navigate() by
        // name), so Back to the Dashboard flashes the item you drilled into.
        // Keyed by the record, not its place (26 Oct): fixing one item (calibrating an instrument) shifts the rest, and
        // Back has to find the one you opened. The place only when there is no id, or the id repeats in the row.
        const idSeen = new Set();
        const items = s.items.map((it, i) => {
          const arg = !it.id ? '' : (it.tab ? `,{id:'${it.id}',tab:'${it.tab}'}` : `,'${it.id}'`);
          const click = it.js ? esc(it.js) : `navigate('${it.route}'${arg})`;   // a signal may carry its own action
          const rid = esc(it.id && !idSeen.has(it.id) ? `att-${s.key}-${it.id}` : `att-${s.key}-${it.id || ''}-${i}`);
          if (it.id) idSeen.add(it.id);
          return `<a class="dash-att-chip${i >= 3 ? ' dash-att-extra' : ''}" data-return-flash data-row-id="${rid}" onclick="${click}" title="${esc(it.tip || it.label)}">${esc(it.label)}</a>`;
        }).join('');
        // First 3 chips show; "+N more" expands the row to every item.
        // A signal whose count is not a record count (the guide's "steps left") sets noMore.
        const hidden = s.items.length - Math.min(3, s.items.length);
        const moreTxt = flMsg('ui.dash.att.more', { n: hidden }, `+${hidden} more`);
        const isOpen = _dashAttOpen.has(s.key);
        const more = !s.noMore && hidden > 0
          ? `<button type="button" class="dash-att-more" data-more="${moreTxt}" onclick="event.stopPropagation();_dashAttToggle(this,'${escJsAttr(s.key)}')" title="${flMsg('ui.dash.att.show_all', { n: s.items.length }, `Show all ${s.items.length}`)}">${isOpen ? flMsg('ui.dash.att.show_less', null, 'show less') : moreTxt}</button>` : '';
        // Arrow: exactly these records where the target list can filter (jump),
        // else the page itself, named in the tooltip.
        const PAGE = { testing: flMsg('ui.page.test_reports', null, 'Test Reports'), samples: flMsg('ui.page.samples', null, 'Samples'), 'test-analytics': flMsg('ui.page.test_analytics', null, 'Test Analytics'), documents: flMsg('ui.dash.link.documents', null, 'Documents'), inventory: flMsg('ui.page.inventory', null, 'Inventory'), materials: flMsg('ui.dash.link.inventory', null, 'Inventory'), ingredients: flMsg('ui.page.ingredients', null, 'Ingredients'), 'finished-goods': flMsg('ui.dash.link.finished_goods', null, 'Finished Goods'), stability: flMsg('ui.dash.link.stability', null, 'Stability') };
        const jumpJs = s.js || (s.jump && s.jump.js) || `navigate('${s.route}')`;
        const jumpTip = s.js ? flMsg('ui.dash.att.open', null, 'Open') : (s.jump && s.jump.tip) || flMsg('ui.dash.att.open_page', { page: PAGE[s.route] || s.route }, `Open ${PAGE[s.route] || s.route}`);
        return `<div class="dash-att-row ${red ? 'is-high' : info ? 'is-info' : 'is-med'}${s.forYou ? ' is-foryou' : ''}${isOpen ? ' is-open' : ''}${seenRows.includes(s) ? ' is-seen' : ''}" data-att-key="${esc(s.key)}" data-return-fallback="${esc(`.dash-att-row[data-att-key="${s.key}"]`)}">
          <div class="dash-att-head">
            ${s.forYou ? `<span class="dash-att-foryou">${flMsg('ui.dash.att.for_you', null, 'For you')}</span>` : ''}
            <span class="dash-att-count" style="color:${s.forYou ? 'var(--primary)' : color}">${s.count}</span>
            <span class="dash-att-label">${esc(s.label)}</span>
            <span class="dash-att-tools">
              ${[].concat(s.action || []).map(a => `<button type="button" class="dash-att-seen dash-att-act fl-viewer-ok" onclick="event.stopPropagation();${esc(a.js)}" title="${esc(a.tip || a.label)}">${esc(a.label)}${a.pro && typeof _stabPullsLocked === 'function' && _stabPullsLocked() ? ' <span class="fl-pro" aria-hidden="true"></span>' : ''}</button>`).join('')}
              ${_dashAttSeenable(s) ? (seenRows.includes(s)
                ? `<button type="button" class="dash-att-seen fl-viewer-ok" onclick="event.stopPropagation();dashAttUnseen('${escJsAttr(s.key)}')" title="${flMsg('ui.dash.att.unhide_title', null, 'Show this row again')}">${flMsg('ui.dash.att.unhide', null, 'Unhide')}</button>`
                : `<button type="button" class="dash-att-seen fl-viewer-ok" onclick="event.stopPropagation();dashAttSeen('${escJsAttr(s.key)}')" title="${flMsg('ui.dash.att.seen_title', null, 'Hide this row until something new joins it')}">${flMsg('ui.dash.att.seen_btn', null, 'Seen')}</button>`) : ''}
              <a class="dash-att-jump" data-return-flash data-row-id="${esc('att-' + s.key)}" onclick="${esc(jumpJs)}" title="${esc(jumpTip)}" aria-label="${esc(jumpTip)}">→</a>
            </span>
          </div>
          <div class="dash-att-items">${items}${more}</div>
        </div>`;
      }).join('');
      const foot = [hiddenNote, scopeNote, seenNote].filter(Boolean);
      return `<div class="dash-attention">${rows}${foot.length ? `<div class="dash-att-foot">${foot.join('<span class="dash-att-foot-sep" aria-hidden="true">·</span>')}</div>` : ''}</div>`;
    }

    case 'design-space': {
      if (!(typeof _asmDsProjects === 'function' && _asmDsProjects().length)) {
        return noData(flMsg('ui.dash.design.empty', null, 'The Design Space map appears once a project has a few formulas to place on it.'));
      }
      return `<div style="display:flex;flex-direction:column;gap:10px;height:100%;padding:14px 16px">
        <div style="display:flex;align-items:center;gap:10px">
          <img class="svg-icon" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt="" style="width:22px;height:22px;opacity:0.75;flex:0 0 auto">
          <div style="font-weight:600;font-size:13.5px">${flMsg("ui.dash.design.title", null, "See your formulas as a map")}</div>
        </div>
        <div style="font-size:12.5px;color:var(--text-muted,#64748b);line-height:1.5">${flMsg("ui.dash.design.desc", null, "Where you have already formulated, the untested gaps, and a gap handed straight to the DOE generator.")}</div>
        <div style="margin-top:auto"><button class="btn btn-secondary btn-sm" onclick="asmOpenDesignSpace(null,'dashboard')">${flMsg("ui.dash.design.open", null, "Open Design Space")}</button></div>
      </div>`;
    }
    case 'workflow-overview': {
      // Visual "how the pieces fit together" map for new users.
      // Three-tier flow:
      //   LIBRARY (reusable building blocks)
      //     → compose into → DESIGN (the recipe)
      //       → prepare as → LAB (physical work + results)
      // Every entity chip is a clickable navigate() target so the
      // map doubles as a launcher for the relevant list page.
      // onclick defaults to navigate(route); pass an override for chips whose
      // sidebar entry runs a guard first (e.g. Compare Results → openTestCompare).
      const chip = (route, icon, name, role, onclick) => `
        <button class="emap-chip" onclick="${onclick || `navigate('${route}')`}">
          <span class="emap-chip-icon">${icon}</span>
          <span class="emap-chip-body">
            <span class="emap-chip-name">${esc(flMsg('ui.dash.map.' + route.replace(/-/g, '_') + '.name', null, name))}</span>
            <span class="emap-chip-role">${esc(flMsg('ui.dash.map.' + route.replace(/-/g, '_') + '.role', null, role))}</span>
          </span>
        </button>`;
      // Every chip reuses the SAME menu-bar SVG its nav item uses, so the map
      // and the sidebar stay in visual lockstep (no more one-off unicode glyphs).
      // Inline <img> wrapper so the glyph lands even before the user has visited
      // that page. Solid black comes from .emap-chip-icon img in the stylesheet, never
      // inline: an inline filter kept the icons black in dark mode (20 Dec 2026).
      const img = (src) => `<img src="${src}" style="width:18px;height:18px;object-fit:contain" alt="">`;
      return `<div class="emap-wrap">
        <div class="emap-col">
          <div class="emap-tier-label">${flMsg('ui.dash.map.tier.library', null, '▤ Library')}</div>
          <div class="emap-col-chips">
            ${chip('ingredients',         img('icns-svg/menu-bar/ingredients.svg?v=fd92e9fb15'),  'Ingredients',  '8 classes · SDS/CoA · regulatory')}
            ${chip('inventory',           img('icns-svg/menu-bar/inventory.svg?v=73696fc8a6'),                               'Inventory',    'Materials · lots · suppliers · finished goods')}
            ${chip('procedure-templates', img('icns-svg/menu-bar/step-presets.svg?v=829dbf71ca'), 'Step Presets', 'Reusable manufacturing steps')}
            ${chip('templates',           img('icns-svg/menu-bar/test-panels.svg?v=03c4da87bc'),  'Test Panels',  'Reusable measurement sets')}
            ${chip('parameters',          img('icns-svg/menu-bar/test-methods.svg?v=3c68e50c27'), 'Test Methods', 'Shared parameter / SOP definitions')}
            ${chip('equipment',           img('icns-svg/menu-bar/equipment.svg?v=075c0cbf03'),    'Equipment',    'Calibrated instruments & tooling')}
          </div>
        </div>
        <div class="emap-arrow"><span class="emap-arrow-glyph"><span style="display:inline-block;width:18px;height:18px;background:currentColor;vertical-align:middle;-webkit-mask:url(icns-svg/arrows/arrow-E.svg?v=849ef8ad3d) center/contain no-repeat;mask:url(icns-svg/arrows/arrow-E.svg?v=849ef8ad3d) center/contain no-repeat"></span></span><span class="emap-arrow-label">${flMsg('ui.dash.map.arrow.compose', null, 'compose into')}</span></div>
        <div class="emap-col">
          <div class="emap-tier-label"><span class="fl-edit" aria-hidden="true"></span> ${flMsg('ui.dash.map.tier.design', null, 'Design')}</div>
          <div class="emap-col-chips">
            ${chip('projects',     img('icns-svg/menu-bar/file.svg?v=8f35aeef55'),      'Projects', 'Group related formulas')}
            <div class="emap-vsub"><span style="display:inline-block;width:11px;height:11px;background:currentColor;vertical-align:-1px;margin-right:4px;-webkit-mask:url(icns-svg/arrows/arrow-S.svg?v=7db319aca4) center/contain no-repeat;mask:url(icns-svg/arrows/arrow-S.svg?v=7db319aca4) center/contain no-repeat"></span>${flMsg('ui.dash.map.arrow.contain', null, 'contain')}</div>
            ${chip('formulations', img('icns-svg/menu-bar/formulas.svg?v=43baf9c27f'), 'Formulas', 'Composition · nested sub-formulas')}
          </div>
        </div>
        <div class="emap-arrow"><span class="emap-arrow-glyph"><span style="display:inline-block;width:18px;height:18px;background:currentColor;vertical-align:middle;-webkit-mask:url(icns-svg/arrows/arrow-E.svg?v=849ef8ad3d) center/contain no-repeat;mask:url(icns-svg/arrows/arrow-E.svg?v=849ef8ad3d) center/contain no-repeat"></span></span><span class="emap-arrow-label">${flMsg('ui.dash.map.arrow.prepare_test', null, 'prepare &amp; test')}</span></div>
        <div class="emap-col">
          <div class="emap-tier-label"><span class="fl-doe" aria-hidden="true"></span> ${flMsg('ui.dash.map.tier.lab', null, 'Lab')}</div>
          <div class="emap-col-chips">
            ${chip('batches',    img('icns-svg/menu-bar/batches.svg?v=75566534c3'),      'Batches',      'Physical mix · draws lots · becomes finished-goods stock')}
            <div class="emap-vsub"><span style="display:inline-block;width:11px;height:11px;background:currentColor;vertical-align:-1px;margin-right:4px;-webkit-mask:url(icns-svg/arrows/arrow-S.svg?v=7db319aca4) center/contain no-repeat;mask:url(icns-svg/arrows/arrow-S.svg?v=7db319aca4) center/contain no-repeat"></span>${flMsg('ui.dash.map.arrow.sampled_from', null, 'sampled from')}</div>
            ${chip('samples',    img('icns-svg/menu-bar/samples.svg?v=1159df3feb'),      'Samples',      'Material taken from a batch')}
            <div class="emap-vsub"><span style="display:inline-block;width:11px;height:11px;background:currentColor;vertical-align:-1px;margin-right:4px;-webkit-mask:url(icns-svg/arrows/arrow-S.svg?v=7db319aca4) center/contain no-repeat;mask:url(icns-svg/arrows/arrow-S.svg?v=7db319aca4) center/contain no-repeat"></span>${flMsg('ui.dash.map.arrow.tested_via', null, 'tested via Test Panel')}</div>
            ${chip('testing',    img('icns-svg/menu-bar/test-reports.svg?v=c10516d302'), 'Test Reports', 'Measurements + pass/fail')}
          </div>
        </div>
        <div class="emap-arrow"><span class="emap-arrow-glyph"><span style="display:inline-block;width:18px;height:18px;background:currentColor;vertical-align:middle;-webkit-mask:url(icns-svg/arrows/arrow-E.svg?v=849ef8ad3d) center/contain no-repeat;mask:url(icns-svg/arrows/arrow-E.svg?v=849ef8ad3d) center/contain no-repeat"></span></span><span class="emap-arrow-label">${flMsg('ui.dash.map.arrow.analyze', null, 'analyze')}</span></div>
        <div class="emap-col">
          <div class="emap-tier-label">${flMsg('ui.dash.map.tier.analyze', null, '∑ Analyze')}</div>
          <div class="emap-col-chips">
            ${chip('doe-matrix',     img('icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e'), 'DOE Matrix',      'Composition × parameter pivot')}
            ${chip('test-analytics', img('icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f'),  'Test Analytics',  'Rankings · Coverage · Failure')}
            ${chip('find-results',   img('icns-svg/menu-bar/search.svg?v=a511dc8d72'),     'Find by Results', 'Filter formulas by test ranges')}
            ${chip('test-compare',   img('icns-svg/menu-bar/compare.svg?v=ee214f72c7'),    'Compare Results', 'Test results side-by-side', 'openTestCompare()')}
            ${chip('stability',      img('icns-svg/menu-bar/sine-wave.svg?v=6b4bf12c00'),  'Stability',       'Time-series + trends')}
          </div>
        </div>
        <!-- Inventory feedback edge. The map's three big forward
             arrows only show the left-to-right pipeline; this dashed
             back-arrow captures the Lab<span class="fl-ar fl-ar-e"></span>Library loop the inventory
             feature added. Living INSIDE .emap-wrap (grid-column 1/-1
             spans all 5 columns) means it shares the widget's height
             budget instead of overflowing the dashboard panel below. -->
        <div class="emap-back-arrow" title="${flMsg('ui.dash.map.back_title', null, 'Batches draw lots and log movements; suppliers trace to batches, shipments and samples.')}">
          <span class="emap-back-arrow-leading">
            <span class="emap-back-arrow-tip" aria-hidden="true"><span class="fl-ar fl-ar-w"></span></span>
            <span class="emap-back-arrow-label">${flMsg('ui.dash.map.back_label', null, 'stock &amp; traceability')}</span>
          </span>
          <span class="emap-back-arrow-detail">${flMsg('ui.dash.map.back_detail', null, 'batch save draws lots · batches become finished goods · supplier ↔ lot ↔ batch ↔ shipment trace')}</span>
        </div>
      </div>`;
    }

    case 'recent-items': {
      // Auto-maintained log of detail-view navigations, captured by
      // the router hook in router.js. recentResolved() drops entries
      // whose target record was deleted, so this widget never shows
      // dangling links. Cap raised to 12 to fill the multi-column
      // grid — anything older lives in the entity list pages.
      //
      // Layout mirrors the Favorites widget: responsive grid via
      // auto-fit minmax(220px,1fr), so a span-2 panel shows 2-3
      // columns and span-1 shows 1. Each cell stacks two lines:
      //   line 1 — name (clickable, truncates)
      //   line 2 — entity chip + relative time, in subtle gray
      if (typeof recentResolved !== 'function') return noData(flMsg("ui.dash.empty.recents_not_loaded", null, "Recents not loaded"));
      const items = recentResolved(12);
      if (!items.length) return noData(flMsg("ui.dash.empty.recents", null, "Nothing here yet — open a formula, sample, or batch and it’ll show up here."));
      return `<div style="padding:10px 14px 12px;font-size:13px">
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:6px 14px">
          ${items.map(it => {
            const route = recentRouteFor(it.entity);
            const label = recentDisplayLabel(it.record);
            const ago   = _dashTimeAgo(it.ts);
            // Tiny class-aware cover for ingredient entries (only) — lets
            // the user spot a pigment, peptide, or polymer at a glance.
            // Other entities (formula, sample, batch) get no cover; their
            // text label is the canonical identifier and a generic icon
            // would just add visual noise.
            const cover = (it.entity === 'ingredient' && it.record && typeof ingredientCoverHtml === 'function')
              ? `<div style="flex-shrink:0">${ingredientCoverHtml(it.record, 28)}</div>` : '';
            return `<div style="display:flex;align-items:center;gap:8px;min-width:0;padding:3px 0;border-bottom:1px dashed var(--dk-line-soft, #f1f5f9)">
              ${cover}
              <div style="display:flex;flex-direction:column;min-width:0;flex:1">
                <a style="color:var(--primary);cursor:pointer;font-size:12.5px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" onclick="navigate('${route}','${it.id}')" title="${esc(label)}">${esc(label)}</a>
                <div style="display:flex;align-items:center;gap:6px;margin-top:1px;font-size:10.5px;color:var(--text-muted)">
                  <span style="text-transform:uppercase;letter-spacing:.4px;font-weight:600">${esc(recentEntityLabel(it.entity))}</span>
                  <span style="color:var(--dk-dim, #cbd5e1)">·</span>
                  <span>${ago}</span>
                </div>
              </div>
            </div>`;
          }).join('')}
        </div>
      </div>`;
    }

    case 'favorites': {
      // Pinned items, grouped by entity. favoritesAllResolved()
      // returns { entity: [records] } already filtered to live
      // records, so empty entities simply don't appear in the
      // output object.
      if (typeof favoritesAllResolved !== 'function') return noData(flMsg("ui.dash.empty.favorites_not_loaded", null, "Favorites not loaded"));
      const groups = favoritesAllResolved();
      const entities = Object.keys(groups);
      if (!entities.length) return noData(flMsg("ui.dash.empty.favorites", null, "No favorites yet — click the ☆ next to any row to pin it here."));
      // Render in a stable order so the layout doesn't shuffle as
      // the user pins/unpins. Order mirrors sidebar nav.
      const ORDER = ['project','formulation','ingredient','template','parameter','equipment','procedureTemplate','batch','sample','test'];
      const ordered = ORDER.filter(e => groups[e]);
      // Items inside each entity section flow into a responsive grid
      // — auto-fit columns at minmax(180px,1fr) means: as many columns
      // as fit at ≥180px each, otherwise drop to one column. The
      // outer widget can be span-1 or span-2 in the dashboard so the
      // column count auto-adjusts to whatever the user dragged it to.
      // Section headers stay full-width so the entity grouping is
      // still visible at a glance.
      return `<div class="fav-widget" style="padding:10px 14px 12px;font-size:13px">
        ${ordered.map(ent => `
          <div style="margin-bottom:8px">
            <div style="font-size:10.5px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px;font-weight:600;margin-bottom:3px">${esc(recentEntityLabel(ent))}${ent === 'equipment' ? '' : 's'} <span style="color:var(--dk-dim, #cbd5e1);font-weight:400">·</span> <span style="color:var(--dk-faint, #94a3b8);font-weight:400">${groups[ent].length}</span></div>
            <div class="fav-widget-items" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:1px 12px">
              ${groups[ent].map(rec => `
                <div style="display:flex;align-items:center;gap:5px;padding:2px 0;min-width:0">
                  ${favStarHtml(ent, rec.id)}
                  <a style="color:var(--primary);cursor:pointer;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12.5px" onclick="navigate('${recentRouteFor(ent)}','${rec.id}')" title="${esc(recentDisplayLabel(rec))}">${esc(recentDisplayLabel(rec))}</a>
                </div>
              `).join('')}
            </div>
          </div>
        `).join('')}
      </div>`;
    }

    case 'form-status':
      return db.formulations.length ? chartWrap('chart-dash-form')      : noData(flMsg('ui.dash.empty.form_data', null, 'No formula data yet'));
    case 'batch-status':
      return db.batches.length      ? chartWrap('chart-dash-batch')     : noData(flMsg('ui.dash.empty.batch_data', null, 'No batch data yet'));
    case 'samp-status':
      return db.samples.length      ? chartWrap('chart-dash-samp')      : noData(flMsg('ui.dash.empty.sample_data', null, 'No sample data yet'));
    case 'proj-status':
      return db.projects.length     ? chartWrap('chart-dash-proj')      : noData(flMsg('ui.dash.empty.project_data', null, 'No project data yet'));
    case 'proj-forms':
      return db.projects.length     ? chartWrap('chart-dash-proj-forms'): noData(flMsg('ui.dash.empty.project_data', null, 'No project data yet'));

    case 'projects-list':
      return `<div class="table-wrap"><table>
        <thead><tr><th>${flMsg('ui.col.name', null, 'Name')}</th><th>${flMsg('ui.col.status', null, 'Status')}</th><th style="text-align:center">${flMsg('ui.col.formulas', null, 'Formulas')}</th></tr></thead>
        <tbody>
          ${recentProjects.length ? recentProjects.map(p => {
            const fCount = db.formulations.filter(f => f.projectId === p.id).length;
            return `<tr>
              <td><a style="color:var(--primary);cursor:pointer" onclick="navigate('project-detail','${p.id}')">${esc(p.name)}</a>${flProjLockHtml(p)}</td>
              <td>${statusBadge(p.status)}</td>
              <td style="text-align:center;font-weight:600">${fCount}</td>
            </tr>`;
          }).join('') : '<tr class="empty-row"><td colspan="3">' + flMsg('ui.dash.empty.projects', null, 'No projects yet') + '</td></tr>'}
        </tbody>
      </table></div>`;

    case 'recent-forms':
      return `<div class="table-wrap"><table>
        <thead><tr><th>${flMsg('ui.col.name', null, 'Name')}</th><th>${flMsg('ui.col.version', null, 'Version')}</th><th>${flMsg('ui.col.status', null, 'Status')}</th></tr></thead>
        <tbody>
          ${recentForms.length ? recentForms.map(f => `<tr>
            <td><a style="color:var(--primary);cursor:pointer" onclick="navigate('formulation-detail','${f.id}')" data-formula-popover-id="${f.id}">${esc(f.name)}</a></td>
            <td>${esc(f.version||'—')}</td>
            <td>${statusBadge(f.status)}</td>
          </tr>`).join('') : '<tr class="empty-row"><td colspan="3">' + flMsg('ui.dash.empty.formulas', null, 'No formulas yet') + '</td></tr>'}
        </tbody>
      </table></div>`;

    case 'recent-samples':
      return `<div class="table-wrap"><table>
        <thead><tr><th>${flMsg('ui.col.sample', null, 'Sample')}</th><th>${flMsg('ui.col.formula', null, 'Formula')}</th><th>${flMsg('ui.col.status', null, 'Status')}</th></tr></thead>
        <tbody>
          ${recentSamples.length ? recentSamples.map(s => {
            const f = db.formulations.find(x => x.id === s.formulationId);
            return `<tr>
              <td><a style="color:var(--primary);cursor:pointer" onclick="navigate('sample-detail','${s.id}')" data-sample-popover-id="${s.id}">${esc(s.uid||'—')}</a></td>
              <td>${f ? esc(f.name) : '—'}</td>
              <td>${sampleStatusBadge(s.status)}${s.batchId && typeof flBatchHoldTagHtml === 'function' ? flBatchHoldTagHtml(db.batches.find(x => x.id === s.batchId)) : ''}</td>
            </tr>`;
          }).join('') : '<tr class="empty-row"><td colspan="3">' + flMsg('ui.dash.empty.samples', null, 'No samples yet') + '</td></tr>'}
        </tbody>
      </table></div>`;

    case 'recent-batches':
      return `<div class="table-wrap"><table>
        <thead><tr><th>${flMsg('ui.col.id', null, 'ID')}</th><th>${flMsg('ui.col.formula', null, 'Formula')}</th><th>${flMsg('ui.col.status', null, 'Status')}</th></tr></thead>
        <tbody>
          ${recentBatches.length ? recentBatches.map(b => {
            const f = db.formulations.find(x => x.id === b.formulationId);
            return `<tr>
              <td><a style="color:var(--primary);cursor:pointer" onclick="navigate('batch-detail','${b.id}')">${uidBadge(b.uid)}</a></td>
              <td>${f ? esc(f.name) : '—'}</td>
              <td>${batchStatusBadge(b.status)}${typeof flBatchHoldTagHtml === 'function' ? flBatchHoldTagHtml(b) : ''}</td>
            </tr>`;
          }).join('') : '<tr class="empty-row"><td colspan="3">' + flMsg('ui.dash.empty.batches', null, 'No batches yet') + '</td></tr>'}
        </tbody>
      </table></div>`;

    case 'drift-alerts': {
      // Cross-formulation drift roundup. Asks every formulation's perf
      // summary for its top highlights, merges + sorts by severity, and
      // shows the top 8. The summary helper already de-dupes and tags
      // each highlight with severity / formulation context, so the heavy
      // lifting is just iteration + a stable sort.
      if (typeof _formulationTestSummary !== 'function') return noData(flMsg("ui.dash.empty.test_summary_helper", null, "Test summary helper not loaded"));
      const all = [];
      (db.formulations || []).forEach(f => {
        if (typeof flIsExplorationFormula === 'function' && flIsExplorationFormula(f.id)) return;   // expected in DOE runs (12b)
        const summary = _formulationTestSummary(f.id);
        (summary.alerts || summary.highlights).forEach(h => {
          all.push({ ...h, formulationId: f.id, formulationName: f.name });
        });
      });
      if (!all.length) return noData(flMsg('ui.dash.empty.drift', null, 'No drift detected — every parameter is within spec.'));
      all.sort((a, b) => (a.severity === 'high' ? -1 : 0) - (b.severity === 'high' ? -1 : 0));
      return `<div class="table-wrap"><table>
        <thead><tr><th style="width:36px"></th><th>${flMsg('ui.col.formula', null, 'Formula')}</th><th>${flMsg('ui.col.highlight', null, 'Highlight')}</th></tr></thead>
        <tbody>
          ${all.map(h => `<tr>
            <td style="text-align:center;font-size:14px;color:${h.severity==='high'?'var(--dk-red-fg, #dc2626)':'var(--dk-amber-fg, #d97706)'}" title="${h.severity==='high'?flMsg('ui.dash.panel.drift_fail_title', null, 'Latest reading failed its spec'):flMsg('ui.dash.panel.drift_warn_title', null, 'Passes, but within the 15% early-warning margin of a spec limit')}">${h.severity==='high'?'⚠':'⚡'}</td>
            <td><a style="color:var(--primary);cursor:pointer" onclick="navigate('formulation-detail',${fdParams(h.formulationId,'composition')})" data-formula-popover-id="${h.formulationId}">${esc(h.formulationName)}</a></td>
            <td style="font-size:12.5px;color:var(--dk-text, #1e293b);line-height:1.4">${h.text}</td>
          </tr>`).join('')}
        </tbody>
      </table></div>`;
    }

    case 'stability-watch': {
      // Studies out of spec, or trending toward a spec crossing (projected
      // shelf life). Reuses the Stability view's OLS + ICH-flavored shelf-life
      // math. Clicking a row opens that exact formula+parameter trend.
      if (typeof _stabWatchScan !== 'function') return noData(flMsg("ui.dash.empty.stability_module", null, "Stability module not loaded"));
      const watch = _stabWatchScan();
      if (!watch.length) return noData(flMsg('ui.dash.empty.stability', null, 'No stability studies are out of spec or projected to breach one.'));
      const sevColor = (s) => s === 0 ? 'var(--dk-red-fg, #dc2626)' : s === 1 ? 'var(--dk-amber-fg, #d97706)' : 'var(--dk-muted, #64748b)';
      // Free: a measured out-of-spec reads as it is; a projection is teased, with no months, date or verdict color.
      const projLocked = typeof _stabSpcLocked === 'function' && _stabSpcLocked();
      return `<div class="table-wrap"><table>
        <thead><tr><th>${flMsg('ui.col.study', null, 'Study')}</th><th>${flMsg('ui.col.outlook', null, 'Outlook')}</th></tr></thead>
        <tbody>
          ${watch.map(w => {
            const teased = projLocked && w.kind !== 'oos';
            const color = teased ? 'var(--dk-muted, #64748b)' : sevColor(w.severity);
            const icon = w.kind === 'oos' ? '⚠' : '⌛';
            const openArg = `perfOpenTrend('formulation','${w.fid}',${JSON.stringify(w.param)})`;
            return `<tr>
              <td>
                <a style="color:var(--primary);cursor:pointer" onclick="${openArg.replace(/"/g, '&quot;')}" data-formula-popover-id="${w.fid}">${esc(w.fname)}</a>
                <span style="color:var(--text-muted);font-size:11.5px"> · ${esc(w.param)}</span>
              </td>
              <td style="font-size:12px;line-height:1.4;color:${color}"><span style="margin-right:4px">${icon}</span>${teased ? `${flMsg('ui.dash.panel.stab_proj_ready', null, 'shelf-life projection ready')} · <a style="color:var(--primary);cursor:pointer;text-decoration:underline" onclick="proUpsell('stability.spcPlots',{copy:'stability.shelfLife'})">${flMsg('ui.dash.panel.stab_shelf_life', null, 'Shelf life')} <span class="fl-pro" aria-hidden="true"></span></a>` : esc(w.text)}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table></div>`;
    }

    case 'incomplete-tests': {
      // Surface tests where _resolveCompleteness flags something (missing
      // required param OR fewer replicates than the template's minReps).
      // Tests with no templateId can't be checked, so they get skipped.
      if (typeof _resolveCompleteness !== 'function') return noData(flMsg("ui.dash.empty.completeness_helper", null, "Completeness helper not loaded"));
      const flagged = [];
      (db.testResults || []).forEach(t => {
        if (!t || t._trashed || !t.templateId) return;   // a report in the Trash is not one to finish (49g)
        const c = _resolveCompleteness(t, t.templateId);
        const missing = c.missingRequired.length;
        const under   = c.underReplicated.length;
        if (missing + under === 0) return;
        flagged.push({ t, missing, under });
      });
      if (!flagged.length) return noData(flMsg('ui.dash.empty.incomplete', null, 'No incomplete tests — every test has full data for its panel.'));
      // Newest-first so users see recent work-in-progress at the top.
      flagged.sort((a, b) => String(b.t.createdAt || '').localeCompare(String(a.t.createdAt || '')));
      return `<div class="table-wrap"><table>
        <thead><tr><th>${flMsg('ui.col.test', null, 'Test')}</th><th>${flMsg('ui.col.gaps', null, 'Gaps')}</th></tr></thead>
        <tbody>
          ${flagged.map(({ t, missing, under }) => {
            const gaps = [];
            if (missing) gaps.push(`<span style="color:var(--dk-red-fg, #dc2626);font-weight:600">${missing}</span> ${flMsg('ui.dash.panel.gap_missing', null, 'missing')}`);
            if (under)   gaps.push(`<span style="color:var(--dk-amber-fg, #d97706);font-weight:600">${under}</span> ${flMsg('ui.dash.panel.gap_under', null, 'under-replicated')}`);
            return `<tr>
              <td><a style="color:var(--primary);cursor:pointer" onclick="navigate('test-detail','${t.id}')">${esc(t.reportName || t.uid)}</a></td>
              <td style="font-size:12.5px">${gaps.join(' · ')}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table></div>`;
    }

    case 'active-panels': {
      // Top templates by usage. Tells the user which panels are actually
      // driving testing work right now (vs. unused panels that may be
      // stale or experimental).
      const usage = new Map();
      (db.testResults || []).forEach(t => {
        if (!t.templateId) return;
        usage.set(t.templateId, (usage.get(t.templateId) || 0) + 1);
      });
      if (!usage.size) return noData(flMsg('ui.dash.empty.active_panels', null, 'No panels have been used in test reports yet.'));
      const ranked = [...usage.entries()]
        .map(([id, n]) => ({ tmpl: (db.templates || []).find(t => t.id === id), n }))
        .filter(r => r.tmpl)
        .sort((a, b) => b.n - a.n)
        .slice(0, 6);
      const max = ranked[0].n;
      return `<div class="table-wrap"><table>
        <thead><tr><th>${flMsg('ui.col.panel', null, 'Panel')}</th><th style="text-align:right;width:80px">${flMsg('ui.col.tests', null, 'Tests')}</th></tr></thead>
        <tbody>
          ${ranked.map(r => `<tr>
            <td><a style="color:var(--primary);cursor:pointer" onclick="navigate('template-detail','${r.tmpl.id}')">${esc(r.tmpl.name)}</a></td>
            <td style="text-align:right;font-variant-numeric:tabular-nums">
              <div style="display:flex;align-items:center;gap:8px;justify-content:flex-end">
                ${miniBar(r.n, max, '#a5b4fc')}
                <strong>${r.n}</strong>
              </div>
            </td>
          </tr>`).join('')}
        </tbody>
      </table></div>`;
    }

    case 'recent-activity': {
      // Quick feed of the last few audit-log entries. Powered entirely
      // by data the app was already capturing (every CRUD calls _audit).
      // Each row is clickable when the linked entity still exists —
      // deleted entities can't be navigated to, so the row stays muted.
      const log = (db.auditLog || []).slice(0, 8);
      if (!log.length) return noData(flMsg('ui.dash.empty.activity', null, 'No recorded activity yet.'));
      const badges = (typeof _AUDIT_ACTION_BADGES !== 'undefined') ? _AUDIT_ACTION_BADGES : {};
      // Map entityType → navigate route + db collection name. Action
      // 'delete' / 'purge' is skipped (entity is gone), as are types
      // with no detail route (database, trash).
      const navRoutes = {
        ingredient:  { route: 'ingredient-detail',   coll: 'ingredients'  },
        formulation: { route: 'formulation-detail',  coll: 'formulations' },
        project:     { route: 'project-detail',      coll: 'projects'     },
        batch:       { route: 'batch-detail',        coll: 'batches'      },
        sample:      { route: 'sample-detail',       coll: 'samples'      },
        template:    { route: 'templates',           coll: 'templates'    },  // list view; templates have no detail page
        testResult:  { route: 'test-detail',         coll: 'testResults'  },
        parameter:   { route: 'parameter-detail',    coll: 'parameters'   },
        equipment:   { route: 'equipment-detail',    coll: 'equipment'    },
      };
      const navTargetFor = (e) => {
        if (!e.entityId) return null;
        if (e.action === 'delete' || e.action === 'purge' || e.action === 'purge-all') return null;
        const r = navRoutes[e.entityType];
        if (!r) return null;
        // Verify the entity still exists in its live collection
        const exists = (db[r.coll] || []).some(x => x.id === e.entityId);
        if (!exists) return null;
        // Templates list doesn't accept an id arg; pass for others.
        return { route: r.route, idArg: r.route === 'templates' ? '' : e.entityId };
      };
      return `<div class="table-wrap"><table>
        <thead><tr><th style="width:80px">${flMsg('ui.col.when', null, 'When')}</th><th style="width:75px">${flMsg('ui.col.action', null, 'Action')}</th><th>${flMsg('ui.col.summary', null, 'Summary')}</th></tr></thead>
        <tbody>
          ${log.map(e => {
            const badge = badges[e.action] || { label: e.action, color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' };
            const target = navTargetFor(e);
            const said = typeof _auditSummaryText === 'function' ? _auditSummaryText(e) : (e.summary || '');   // a formula version's row read "Created my3e50p7r1kyo" (28 Dec)
            const summaryHtml = target
              ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('${target.route}'${target.idArg ? `,'${target.idArg}'` : ''})">${esc(flArrowText(said))}</a>`
              : `<span style="color:var(--dk-text-3, #475569)">${esc(flArrowText(said))}</span>`;
            return `<tr>
              <td style="font-size:11.5px;color:var(--text-muted);white-space:nowrap" title="${esc(e.ts)}">${shortDateTime(e.ts)}</td>
              <td><span style="display:inline-block;padding:1px 7px;border-radius:9999px;background:${badge.bg};color:${badge.color};font-size:10.5px;font-weight:600">${badge.label}</span></td>
              <td style="font-size:12px;line-height:1.4">${summaryHtml}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table></div>`;
    }

    case 'stale-samples': {
      // Samples in "In Testing" status with no test result in the last
      // 30 days — these are the work-in-progress items that have gone
      // quiet. Either someone forgot about them, or they're waiting on
      // an external lab, or they need follow-up.
      const now = Date.now();
      const THIRTY_D = 30 * 24 * 60 * 60 * 1000;
      const flagged = [];
      (db.samples || []).forEach(s => {
        if (s.status !== 'In Testing') return;
        const tests = (db.testResults || []).filter(t => t.sampleId === s.id);
        // Most recent test date (or sample createdAt if no tests yet)
        const datesMs = tests.map(t => {
          const d = t.testDate ? Date.parse(t.testDate) : (t.createdAt ? Date.parse(t.createdAt) : 0);
          return Number.isFinite(d) ? d : 0;
        }).filter(Boolean);
        const lastActivityMs = datesMs.length
          ? Math.max(...datesMs)
          : (s.createdAt ? Date.parse(s.createdAt) : 0);
        if (!lastActivityMs) return;  // no usable date <span class="fl-ar fl-ar-e"></span> skip
        // Skip "future-dated" samples — demo data sometimes has dates
        // in the future relative to system clock; treat those as fresh.
        if (lastActivityMs > now) return;
        const daysSince = Math.round((now - lastActivityMs) / (24 * 60 * 60 * 1000));
        if (daysSince < 30) return;
        const f = (db.formulations || []).find(x => x.id === s.formulationId);
        flagged.push({
          sample: s, formula: f, daysSince,
          testCount: tests.length,
        });
      });
      if (!flagged.length) return noData(flMsg('ui.dash.empty.stale_samples', null, 'No stale samples — every In-Testing sample has activity in the last 30 days.'));
      // Stalest first; truncate to 8 for the panel
      flagged.sort((a, b) => b.daysSince - a.daysSince);
      return `<div class="table-wrap"><table>
        <thead><tr><th>${flMsg('ui.col.sample', null, 'Sample')}</th><th>${flMsg('ui.col.formula', null, 'Formula')}</th><th style="text-align:right;width:80px">${flMsg('ui.col.last_seen', null, 'Last seen')}</th></tr></thead>
        <tbody>
          ${flagged.map(({ sample, formula, daysSince, testCount }) => `<tr>
            <td><a style="color:var(--primary);cursor:pointer" onclick="navigate('sample-detail','${sample.id}')" data-sample-popover-id="${sample.id}" title="${flMsg(testCount === 1 ? 'ui.dash.panel.tests_on_file_one' : 'ui.dash.panel.tests_on_file_many', { n: testCount }, `${testCount} test${testCount===1?'':'s'} on file`)}">${esc(sample.uid || sample.id)}</a>${sample.batchId && typeof flBatchHoldTagHtml === 'function' ? flBatchHoldTagHtml(db.batches.find(x => x.id === sample.batchId)) : ''}</td>
            <td style="font-size:12.5px;color:var(--text-muted)">${formula ? esc(formula.name) : '—'}</td>
            <td style="text-align:right;font-variant-numeric:tabular-nums;font-size:12px">
              <span style="color:${daysSince >= 90 ? 'var(--dk-red-fg, #dc2626)' : daysSince >= 60 ? 'var(--dk-amber-fg, #d97706)' : 'var(--dk-muted, #64748b)'};font-weight:${daysSince >= 60 ? '600' : '400'}">${daysSince}d</span>
            </td>
          </tr>`).join('')}
        </tbody>
      </table></div>`;
    }

    case 'price-alerts': {
      if (typeof getPriceAlerts !== 'function') return noData(flMsg("ui.dash.empty.cost_module", null, "Cost module not loaded"));
      const threshold = parseFloat(localStorage.getItem('formlab_price_alert_threshold')) || 10;
      const alerts = getPriceAlerts(threshold);
      if (!alerts.length) return noData(flMsg('ui.dash.empty.price_alerts', { threshold }, `No ingredients have moved ±${threshold}% since their previous price.`));
      return `<div class="table-wrap"><table>
        <thead><tr><th>${flMsg('ui.col.ingredient', null, 'Ingredient')}</th><th>${flMsg('ui.col.baseline', null, 'Baseline')}</th><th>${flMsg('ui.col.current', null, 'Current')}</th><th style="text-align:right">${flMsg('ui.col.change', null, 'Change')}</th></tr></thead>
        <tbody>
          ${alerts.map(a => {
            const ccy = a.ingredient.cost?.currency || 'USD';
            const dir = a.pct >= 0 ? 'up' : 'down';
            return `<tr>
              <td><a style="color:var(--primary);cursor:pointer" onclick="navigate('ingredient-detail',${idParams(a.ingredient.id, 'cost')})">${esc(a.ingredient.name)}</a></td>
              <td style="font-size:12px">${formatMoney(a.baseline, ccy)}/kg</td>
              <td style="font-size:12px">${formatMoney(a.current, ccy)}/kg</td>
              <td style="text-align:right"><span class="cost-change-chip ${dir}">${a.pct >= 0 ? '<span class="fl-tri fl-tri-up"></span>' : '<span class="fl-tri fl-tri-down"></span>'} ${Math.abs(a.pct).toFixed(1)}%</span></td>
            </tr>`;
          }).join('')}
        </tbody>
      </table></div>`;
    }

    case 'doc-expiry': {
      if (typeof hasFeature === 'function' && !hasFeature('docs.expiry')) return noData(flMsg("ui.dash.empty.doc_pro", null, "Document expiry tracking is a Pro feature."));
      const rows = [];
      (db.ingredients || []).forEach(ing => (ing.documents || []).forEach(d => {
        const s = (typeof docExpiryStatus === 'function') ? docExpiryStatus(d) : { status: 'none' };
        if (s.status === 'expired' || s.status === 'soon') rows.push({ ing, d, s });
      }));
      if (!rows.length) return noData(flMsg("ui.dash.empty.doc_none", null, "No documents are expired or expiring within 30 days."));
      // Expired first, then soonest.
      rows.sort((a, b) => (a.s.status === 'expired' ? 0 : 1) - (b.s.status === 'expired' ? 0 : 1) || String(a.d.expiryDate).localeCompare(String(b.d.expiryDate)));
      return _dashAlertTable([flMsg('ui.dash.col.ingredient', null, 'Ingredient'), flMsg('ui.col.document', null, 'Document'), flMsg('ui.col.status', null, 'Status')], rows, r =>
        `<td><a style="color:var(--primary);cursor:pointer" onclick="navigate('ingredient-detail',${idParams(r.ing.id, r.d.docType === 'SDS' ? 'safety' : 'documents')})">${esc(r.ing.name)}</a></td>` +
        `<td style="font-size:12px">${esc(r.d.docType)} · ${esc(r.d.filename)}</td>` +
        `<td style="text-align:right"><span style="font-size:10.5px;padding:1px 6px;border-radius:8px;border:1px solid ${r.s.color};color:${r.s.color};white-space:nowrap">${esc(r.s.label)}${r.d.expiryDate ? ` · ${esc(r.d.expiryDate)}` : ''}</span></td>`);
    }

    case 'lot-expiry': {
      if (typeof hasFeature === 'function' && !hasFeature('inventory.lots')) return noData(flMsg("ui.dash.empty.lot_pro", null, "Lot tracking is a Pro feature."));
      if (typeof lotStatus !== 'function') return noData(flMsg('ui.dash.empty.lot_none', null, 'No lots are expired or expiring within 30 days.'));
      const nowMs = Date.now();
      const rows = [];
      (db.lots || []).forEach(lot => {
        const s = lotStatus(lot, nowMs);
        if (s.depleted) return;                       // used up — not an expiry concern
        if (s.expired || s.expiringSoon) {
          const ing = (db.ingredients || []).find(i => i.id === lot.ingredientId);
          rows.push({ lot, ing, s });
        }
      });
      if (!rows.length) return noData(flMsg('ui.dash.empty.lot_none', null, 'No lots are expired or expiring within 30 days.'));
      // Expired first, then soonest to expire.
      rows.sort((a, b) => (a.s.expired ? 0 : 1) - (b.s.expired ? 0 : 1)
        || (a.s.daysToExpiry ?? 1e9) - (b.s.daysToExpiry ?? 1e9));
      const badge = (s) => {
        const color = s.expired ? 'var(--dk-red-fg, #dc2626)' : 'var(--dk-orange-fg, #9a3412)';
        const label = s.expired ? flMsg('ui.dash.badge.expired', null, 'expired') : flMsg('ui.dash.badge.d_left', { n: s.daysToExpiry }, `${s.daysToExpiry}d left`);
        return `<span style="font-size:10.5px;padding:1px 6px;border-radius:8px;border:1px solid ${color};color:${color};white-space:nowrap">${label}</span>`;
      };
      return _dashAlertTable([flMsg('ui.dash.col.ingredient', null, 'Ingredient'), flMsg('ui.col.lot', null, 'Lot'), flMsg('ui.col.status', null, 'Status')], rows, r =>
        `<td>${r.ing ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('ingredient-detail',${idParams(r.ing.id, 'inventory')})">${esc(r.ing.name || r.ing.uid)}</a>` : `<span style="color:var(--text-muted)">${flMsg('ui.dash.badge.unknown', null, '(unknown)')}</span>`}</td>` +
        `<td style="font-size:12px">${esc(r.lot.lotNumber || r.lot.uid)}${r.lot.expiryDate ? ` · ${esc(flLocalDay(r.lot.expiryDate))}` : ''}</td>` +
        `<td style="text-align:right">${badge(r.s)}</td>`);
    }

    case 'low-stock': {
      if (typeof hasFeature === 'function' && !hasFeature('inventory')) return noData(flMsg("ui.dash.empty.inv_pro", null, "Inventory tracking is a Pro feature."));
      if (typeof _invIngredientRows !== 'function') return noData(flMsg('ui.dash.empty.inv_none', null, 'No materials are at or below their reorder point.'));
      const rows = _invIngredientRows().filter(r => r.lowStock);
      if (!rows.length) return noData(flMsg('ui.dash.empty.inv_none', null, 'No materials are at or below their reorder point.'));
      // Emptiest first: out-of-stock, then lowest on-hand ÷ reorder ratio.
      const ratio = r => (r.onHand == null || !(r.onHand > 0)) ? -1 : (r.reorder > 0 ? r.onHand / r.reorder : 0);
      rows.sort((a, b) => ratio(a) - ratio(b));
      const qty = (v, u) => v == null ? '—' : `${+(+v).toFixed(2)} ${u || ''}`.trim();
      const badge = r => {
        const out = !(r.onHand > 0);
        const color = out ? 'var(--dk-red-fg, #dc2626)' : 'var(--dk-orange-fg, #9a3412)';
        const label = out ? flMsg('ui.dash.badge.out', null, 'out') : (r.daysOfStock != null ? flMsg('ui.dash.badge.left', { days: typeof _invDaysText === 'function' ? _invDaysText(r.daysOfStock) : '~' + r.daysOfStock + ' d' }, `${typeof _invDaysText === 'function' ? _invDaysText(r.daysOfStock) : '~' + r.daysOfStock + ' d'} left`) : flMsg('ui.dash.badge.low', null, 'low'));
        return `<span style="font-size:10.5px;padding:1px 6px;border-radius:8px;border:1px solid ${color};color:${color};white-space:nowrap">${label}</span>`;
      };
      return _dashAlertTable([flMsg('ui.dash.col.material', null, 'Material'), flMsg('ui.col.on_hand', null, 'On Hand'), flMsg('ui.col.reorder_at', null, 'Reorder At'), flMsg('ui.col.status', null, 'Status')], rows, r =>
        `<td><a style="color:var(--primary);cursor:pointer" onclick="navigate('ingredient-detail',${idParams(r.id, 'inventory')})">${esc(r.name || r.uid)}</a></td>` +
        `<td style="font-size:12px;font-variant-numeric:tabular-nums">${esc(qty(r.onHand, r.stockUnit))}${typeof _invHeldHtml === 'function' ? _invHeldHtml(r) : ''}</td>` +
        `<td style="font-size:12px;font-variant-numeric:tabular-nums;color:var(--text-muted)">${esc(qty(r.reorder, r.stockUnit))}</td>` +
        `<td style="text-align:right">${badge(r)}</td>`);
    }

    case 'inv-value': {
      if (typeof hasFeature === 'function' && !hasFeature('inventory')) return noData(flMsg("ui.dash.empty.inv_pro_val", null, "Inventory valuation is a Pro feature."));
      if (typeof _invIngredientRows !== 'function' || typeof _invStats !== 'function') return noData(flMsg("ui.dash.empty.inv_valued_none", null, "No valued inventory yet."));
      const mat = _invStats(_invIngredientRows());
      const fg = (typeof _invProductRows === 'function' && typeof _fgStats === 'function') ? _fgStats(_invProductRows()) : null;
      if (!mat.valuedCount && !(fg && fg.valuedCount)) return noData(flMsg("ui.dash.empty.inv_valued_hint", null, "No valued inventory yet — set ingredient costs or receive priced lots."));
      const total = (mat.totalValue || 0) + ((fg && fg.totalValue) || 0);
      const ccy = mat.valueCcy || (fg && fg.valueCcy) || 'USD';
      const kpi = (label, html, sub) => `<div style="padding:10px 12px;border:1px solid var(--border);border-radius:8px;background:var(--dk-surface, #fff)">
          <div style="font-size:10.5px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.05em">${label}</div>
          <div style="font-size:17px;font-weight:700;margin-top:2px;white-space:nowrap">${html}</div>
          ${sub ? `<div style="font-size:11px;color:var(--text-muted);margin-top:2px">${sub}</div>` : ''}
        </div>`;
      const matSub = [mat.low ? flMsg('ui.dash.inv.low_count', { n: mat.low }, `${mat.low} low`) : '', mat.expired ? flMsg('ui.dash.inv.expired_count', { n: mat.expired }, `${mat.expired} expired`) : '', mat.expiring ? flMsg('ui.dash.inv.expiring_count', { n: mat.expiring }, `${mat.expiring} expiring`) : '', mat.hold ? flMsg('ui.dash.inv.hold_count', { n: mat.hold }, `${mat.hold} on hold`) : ''].filter(Boolean).join(' · ') || flMsg('ui.dash.inv.valued_count', { n: mat.valuedCount }, `${mat.valuedCount} valued`);
      const fgSub = fg ? ([fg.outOfStock ? flMsg('ui.dash.inv.out_count', { n: fg.outOfStock }, `${fg.outOfStock} out`) : '', fg.expired ? flMsg('ui.dash.inv.expired_count', { n: fg.expired }, `${fg.expired} expired`) : '', fg.expiring ? flMsg('ui.dash.inv.expiring_count', { n: fg.expiring }, `${fg.expiring} expiring`) : '', fg.hold ? flMsg('ui.dash.inv.hold_count', { n: fg.hold }, `${fg.hold} on hold`) : ''].filter(Boolean).join(' · ') || flMsg('ui.dash.inv.stock_count', { n: fg.inStock }, `${fg.inStock} in stock`)) : '';
      return `<div style="display:flex;flex-direction:column;gap:8px;padding:12px">
        ${kpi(flMsg('ui.dash.inv.total_on_hand', null, 'Total on hand'), _invMoney(total, ccy), flMsg('ui.dash.inv.total_sub', null, 'Materials + finished goods'))}
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
          ${kpi(flMsg('ui.page.materials', null, 'Materials'), _invValueKpiHtml(mat), matSub)}
          ${fg ? kpi(flMsg('ui.dash.kpi.fg', null, "Finished goods"), _invValueKpiHtml(fg), fgSub) : ''}
        </div>
        <div style="font-size:10.5px;color:var(--text-muted)">${flMsg('ui.dash.inv.legend', null, '● actual paid cost · ○ estimate · ◐ mixed')}</div>
      </div>`;
    }

    case 'finished-goods': {
      if (typeof hasFeature === 'function' && !hasFeature('inventory')) return noData(flMsg("ui.dash.empty.fg_pro", null, "Finished-goods stock is a Pro feature."));
      if (typeof _invProductRows !== 'function') return noData(flMsg('ui.dash.empty.fg_none', null, 'No finished goods on hand yet — complete a batch to stock its product.'));
      const rows = _invProductRows();
      if (!rows.length) return noData(flMsg('ui.dash.empty.fg_none', null, 'No finished goods on hand yet — complete a batch to stock its product.'));
      const win = (typeof _INV_EXPIRING_DAYS !== 'undefined') ? _INV_EXPIRING_DAYS : 30;
      // Attention first (out → on hold → expired → expiring), then by value descending. A batch on hold can't ship
      // (28 Nov: it read "in stock" here).
      const rank = r => r.outOfStock ? 0 : r.heldQty > 0 ? 1 : (r.daysToExpiry != null && r.daysToExpiry < 0) ? 2 : (r.daysToExpiry != null && r.daysToExpiry <= win) ? 3 : 4;
      rows.sort((a, b) => rank(a) - rank(b) || ((b.value || 0) - (a.value || 0)));
      const status = r => {
        if (r.outOfStock) return `<span style="font-size:10.5px;padding:1px 6px;border-radius:8px;border:1px solid #dc2626;color:var(--dk-red-fg, #dc2626);white-space:nowrap">${flMsg('ui.dash.badge.out', null, 'out')}</span>`;
        if (r.heldQty > 0) return `<span style="font-size:10.5px;padding:1px 6px;border-radius:8px;border:1px solid #b45309;color:var(--dk-amber-fg, #b45309);white-space:nowrap">${flMsg('ui.dash.badge.hold', null, 'on hold')}</span>`;
        if (r.daysToExpiry != null && r.daysToExpiry < 0) return `<span style="font-size:10.5px;padding:1px 6px;border-radius:8px;border:1px solid #dc2626;color:var(--dk-red-fg, #dc2626);white-space:nowrap">${flMsg('ui.dash.badge.expired', null, 'expired')}</span>`;
        if (r.daysToExpiry != null && r.daysToExpiry <= win) return `<span style="font-size:10.5px;padding:1px 6px;border-radius:8px;border:1px solid #9a3412;color:var(--dk-orange-fg, #9a3412);white-space:nowrap">${flMsg('ui.dash.badge.d_left', { n: r.daysToExpiry }, `${r.daysToExpiry}d left`)}</span>`;
        return `<span style="font-size:10.5px;color:var(--text-muted)">${flMsg('ui.dash.badge.in_stock', null, 'in stock')}</span>`;
      };
      const qty = r => r.onHand == null ? '—' : `${+(+r.onHand).toFixed(2)} ${r.stockUnit || ''}`.trim();
      return _dashAlertTable([flMsg('ui.col.product', null, 'Product'), flMsg('ui.col.on_hand', null, 'On Hand'), flMsg('ui.col.batches', null, 'Batches'), flMsg('ui.col.value', null, 'Value'), flMsg('ui.col.status', null, 'Status')], rows, r =>
        `<td><a style="color:var(--primary);cursor:pointer" onclick="navigate('formulation-detail',${fdParams(r.id,'stock')})">${esc(r.name || r.uid)}</a></td>` +
        `<td style="font-size:12px;font-variant-numeric:tabular-nums">${esc(qty(r))}${typeof _invHeldHtml === 'function' ? _invHeldHtml(r) : ''}</td>` +
        `<td style="font-size:12px;color:var(--text-muted)">${r.batchCount || 0}</td>` +
        `<td style="font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap">${_invMoney(r.value, r.valueCcy)}${(typeof _invBasisGlyph === 'function') ? _invBasisGlyph(r.valueBasis, r.valuePartial) : ''}</td>` +
        `<td style="text-align:right">${status(r)}</td>`);
    }

    case 'reg-stale': {
      if (typeof hasFeature === 'function' && !hasFeature('regulatory.status')) return noData(flMsg("ui.dash.empty.reg_pro", null, "Regulatory tracking is a Pro feature."));
      if (typeof regIsStale !== 'function') return noData(flMsg("ui.dash.empty.reg_none", null, "No regulatory statuses are overdue for re-check."));
      const nowMs = Date.now();
      const rows = [];
      (db.ingredients || []).forEach(ing => (ing.regulatory || []).forEach(r => {
        if (!r || !r.status) return;
        if (regIsStale(r.checkedDate, nowMs)) {
          rows.push({ ing, r, months: regMonthsSince(r.checkedDate, nowMs) });
        }
      }));
      if (!rows.length) return noData(flMsg("ui.dash.empty.reg_none_12", null, "No regulatory statuses are overdue for re-check (12 mo)."));
      rows.sort((a, b) => (b.months || 0) - (a.months || 0));   // most stale first
      const jLabel = (code) => { const j = (typeof regJurisdiction === 'function') ? regJurisdiction(code) : null; return j ? j.label : code; };
      return _dashAlertTable([flMsg('ui.dash.col.ingredient', null, 'Ingredient'), flMsg('ui.dash.col.jurisdiction', null, 'Jurisdiction'), flMsg('ui.dash.col.last_checked', null, 'Last checked')], rows, row =>
        `<td><a style="color:var(--primary);cursor:pointer" onclick="navigate('ingredient-detail',${idParams(row.ing.id, 'regulatory')})">${esc(row.ing.name || row.ing.uid)}</a></td>` +
        `<td style="font-size:12px">${esc(jLabel(row.r.jurisdiction))}${row.r.source && row.r.source !== 'manual' ? ` · ${esc(row.r.source)}` : ''}</td>` +
        `<td style="text-align:right"><span style="font-size:10.5px;padding:1px 6px;border-radius:8px;border:1px solid #9a3412;color:var(--dk-orange-fg, #9a3412);white-space:nowrap">${flMsg('ui.dash.badge.mo_ago', { n: row.months }, `${row.months}mo ago`)}${row.r.checkedDate ? ` · ${esc(row.r.checkedDate)}` : ''}</span></td>`);
    }

    default: return '';
  }
}

// Widget header button that opens EXACTLY the widget's records in their list
// ("Open these 7"); with nothing to open it falls back to the plain page link.
function _dashWidgetOpenBtn(view, uids, listName, fallbackLabel, fallbackRoute) {
  const u = [...new Set((uids || []).filter(Boolean))];
  if (!u.length || typeof openRecordsInList !== 'function')
    return `<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="navigate('${fallbackRoute}')">${fallbackLabel}</button>`;
  return `<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="openRecordsInList('${view}',${esc(JSON.stringify(u.join(',')))})" title="${flMsg(u.length === 1 ? 'ui.dash.widget.title_one' : 'ui.dash.widget.title_many', { n: u.length, list: listName }, u.length === 1 ? `Show just this one in ${listName}` : `Show just these ${u.length} in ${listName}`)}">${flMsg(u.length === 1 ? 'ui.dash.widget.open_it' : 'ui.dash.widget.open_these', { n: u.length }, u.length === 1 ? 'Open it' : `Open these ${u.length}`)}</button>`;
}
// The same record sets the widgets list (kept in step with their bodies).
function _dashIncompleteTestUids() {
  if (typeof _resolveCompleteness !== 'function') return [];
  return (db.testResults || []).filter(t => { if (!t || t._trashed || !t.templateId) return false; const c = _resolveCompleteness(t, t.templateId); return c.missingRequired.length + c.underReplicated.length > 0; }).map(t => t.uid);
}
function _dashStaleSampleUids() {
  const sig = (_dashAttentionSignals() || []).find(x => x.key === 'stale-samples');
  const byId = (typeof flById === 'function') ? flById('samples') : null;
  return sig ? sig.items.map(it => ((byId ? byId.get(it.id) : (db.samples || []).find(x => x.id === it.id)) || {}).uid) : [];
}
function _dashLowStockUids() {
  return (typeof _isLowStock === 'function') ? (db.ingredients || []).filter(i => i && !i._trashed && !i.deletedAt && _isLowStock(i)).map(i => i.uid) : [];
}
function _dashRegStaleUids() {
  if (typeof regIsStale !== 'function') return [];
  const now = Date.now();
  return (db.ingredients || []).filter(ing => (ing.regulatory || []).some(r => r && r.status && regIsStale(r.checkedDate, now))).map(i => i.uid);
}
// Widget tables list every row; past 8 the rest fold behind a "+N more" that
// expands in place (open state kept per widget for the visit).
const _dashWOpen = new Set();
function _dashCapLists(root) {
  (root || document).querySelectorAll('.dash-panel-body').forEach(body => {
    const pid = (body.closest('.dash-panel') && body.closest('.dash-panel').getAttribute('data-pid')) || '';
    body.querySelectorAll('table > tbody').forEach(tb => {
      const trs = [...tb.children].filter(r => r.tagName === 'TR');
      if (trs.length <= 8 || tb.dataset.capped) return;
      tb.dataset.capped = '1';
      trs.slice(8).forEach(r => r.classList.add('dash-w-extra'));
      const wrap = tb.closest('.table-wrap') || tb.parentElement;
      const open = _dashWOpen.has(pid);
      if (open) wrap.classList.add('is-open');
      const n = trs.length - 8;
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'dash-att-more dash-w-more';
      btn.textContent = open ? flMsg('ui.dash.cap.show_less', null, 'show less') : flMsg('ui.dash.cap.more', { n }, `+${n} more`);
      btn.title = flMsg('ui.dash.cap.show_all', { n: trs.length }, `Show all ${trs.length}`);
      btn.onclick = (e) => { e.stopPropagation(); const o = !wrap.classList.contains('is-open'); wrap.classList.toggle('is-open', o); if (o) _dashWOpen.add(pid); else _dashWOpen.delete(pid); btn.textContent = o ? flMsg('ui.dash.cap.show_less', null, 'show less') : flMsg('ui.dash.cap.more', { n }, `+${n} more`); };
      wrap.appendChild(btn);
    });
  });
}

// ---- Needs Attention level (build 12b) -----------------------------------------
// Critical: failures and anything expired / disqualified (severity high).
// Important (default): + the to-dos (near a limit, low stock, overdue samples,
//   incomplete reports, holds) and the "mark as Exploration?" offer.
// All: + the exploration summary line.
// Per person, synced with the other view preferences.
const _DASH_ATT_LEVELS = [['critical', 'Critical'], ['important', 'Important'], ['all', 'All']];
function _dashAttLevel() {
  let v = null; try { v = localStorage.getItem('formlab_dash_att_level'); } catch (_) {}
  return _DASH_ATT_LEVELS.some(([k]) => k === v) ? v : 'important';
}
function _dashAttShows(sig, level) {
  if (level === 'all' || sig.forYou) return true;   // asked of you (3A): at every level
  if (level === 'critical') return sig.severity === 'high';
  return sig.severity === 'high' || sig.severity === 'med' || !!sig.suggest;
}
function dashSetAttLevel(v) {
  if (!_DASH_ATT_LEVELS.some(([k]) => k === v)) return;
  if (typeof saveViewPref === 'function') saveViewPref('formlab_dash_att_level', v); else { try { localStorage.setItem('formlab_dash_att_level', v); } catch (_) {} }
  document.querySelectorAll('.dash-att-level button[data-level]').forEach(b => b.classList.toggle('on', b.dataset.level === v));
  dashRefreshPanel('needs-attention');
}
// ---- Mine / Everyone and Seen (Jun, 22 Oct; proposed in 12b as (3) and (4)) --------------------------------
// Mine (Team only, where people exist): a sample, batch, test report or formula is yours when you made it (the
// server's _made, on formulas and test reports; the server's audit rows, 3C, for any of them), your name is on it (Prepared by / Performed by), or it sits in a
// project you lead. Stock, library and equipment alerts belong to the workspace: Mine counts them in one footer
// line. Rows asked of you ("For you") and the guide always show. Per person, synced.
const _DASH_ATT_PERSONAL = { 'stale-samples': 1, 'incomplete-tests': 1, 'out-of-spec': 1, 'near-limit': 1, 'batch-hold': 1, 'batch-stock': 1, 'stability-watch': 1, 'stability-pulls': 1 };
const _DASH_ATT_COLL = { 'sample-detail': 'samples', 'test-detail': 'testResults', 'batch-detail': 'batches', 'formulation-detail': 'formulations' };
const _DASH_ATT_ETYPE = { 'sample-detail': 'sample', 'test-detail': 'testResult', 'batch-detail': 'batch', 'formulation-detail': 'formulation' };
// Team (3C, 0180): the server's own audit rows say who created or changed each record, so samples and batches (no
// _made) count too. "type:id" of the records my email created or changed, from the rows this device has.
function _dashAttTouched(email) {
  const me = String(email || '').trim().toLowerCase(), out = new Set();
  if (!me) return out;
  (db.auditLog || []).forEach(e => {
    if (e && e.source === 'server' && (e.action === 'create' || e.action === 'update') && String(e.actor || '').trim().toLowerCase() === me && e.entityId != null) out.add(`${e.entityType}:${e.entityId}`);
  });
  return out;
}
function _dashAttTeam() { return Array.isArray(window.flMyCaps) && typeof flMyUserId === 'function' && !!flMyUserId(); }
function _dashAttScope() {
  if (!_dashAttTeam()) return 'everyone';
  let v = null; try { v = localStorage.getItem('formlab_dash_att_scope'); } catch (_) {}
  return v === 'mine' ? 'mine' : 'everyone';
}
function dashSetAttScope(v) {
  if (v !== 'mine' && v !== 'everyone') return;
  if (typeof saveViewPref === 'function') saveViewPref('formlab_dash_att_scope', v); else { try { localStorage.setItem('formlab_dash_att_scope', v); } catch (_) {} }
  document.querySelectorAll('.dash-att-level button[data-scope]').forEach(b => b.classList.toggle('on', b.dataset.scope === v));
  dashRefreshPanel('needs-attention');
}
// myNames: the display name and the sign-in email (a form can be filled with either; Team check as Tara, 22 Oct).
function _dashAttIsMine(it, me, myNames, touched) {
  // A reading belongs to whoever ran the test and to whoever owns the formula (stability sim, 20 Nov: Dan's own serum
  // failed pH at 40 °C and his Mine list did not say so, because Maria ran the test).
  if (it && it.also && !it._alsoSeen && _dashAttIsMine(Object.assign({}, it.also, { _alsoSeen: 1 }), me, myNames, touched)) return true;
  if (it && it.of) it = it.of;   // an item that opens elsewhere names its record (stability → the formula)
  const coll = _DASH_ATT_COLL[it && it.route];
  const r = coll && (db[coll] || []).find(x => x && x.id === it.id);
  if (!r) return false;
  if (touched && touched.has(`${_DASH_ATT_ETYPE[it.route]}:${r.id}`)) return true;
  const m = r._made || {};
  if ([m.by, m.lastBy].concat(Array.isArray(m.since) ? m.since : []).includes(me)) return true;
  const nm = (v) => String(v || '').trim().toLowerCase();
  const mine = new Set([].concat(myNames || []).map(nm).filter(Boolean));
  if (mine.size && [r.performedBy, r.preparedBy].some(v => mine.has(nm(v)))) return true;
  const p = it.route === 'formulation-detail' ? (db.projects || []).find(x => x.id === r.projectId) : (typeof _projectOfRecord === 'function' ? _projectOfRecord(r) : null);
  return !!(p && p.leadUserId && p.leadUserId === me);
}
// { list, shared }: the signals for the scope, personal rows cut to your items and recounted.
function _dashAttScoped(signals) {
  if (_dashAttScope() !== 'mine') return { list: signals, shared: 0 };
  const me = flMyUserId();
  let u = null; try { u = window.__pro && window.__pro.getCurrentUser ? window.__pro.getCurrentUser() : null; } catch (_) {}
  const myNames = [u && u.displayName, u && u.email, typeof flMyName === 'function' ? flMyName() : ''];
  const touched = _dashAttTouched(u && u.email);
  const list = []; let shared = 0;
  signals.forEach(s => {
    if (s.forYou || s.noMore || s.suggest || !(s.items || []).length) { list.push(s); return; }
    if (!_DASH_ATT_PERSONAL[s.key]) { shared++; return; }
    const items = s.items.filter(it => _dashAttIsMine(it, me, myNames, touched));
    if (items.length) list.push({ ...s, items, count: items.length, label: s.labelOf ? s.labelOf(items.length) : s.label });
  });
  return { list, shared };
}
// Seen: a row hides until an item joins it that wasn't there when you marked it (an item is its record and its
// words, numbers aside, so "12d" becoming "13d" doesn't bring it back). Not for rows asked of you or the guide.
let _dashAttShowSeen = false;
const _dashAttFp = (it) => `${(it && it.id) || ''}|${String((it && it.label) || '').replace(/[-+]?\d+(?:[.,]\d+)*/g, '#')}`;
function _dashAttSeenable(s) { return !s.forYou && !s.noMore && !s.suggest && (s.items || []).length > 0; }
// { [workspace]: { [signal key]: [fingerprints] } }: record ids are only unique within a workspace.
function _dashAttWs() { try { const u = window.__pro && window.__pro.getCurrentUser ? window.__pro.getCurrentUser() : null; return (u && u.workspaceId) || 'local'; } catch (_) { return 'local'; } }
function _dashAttSeenAll() {
  try { const o = JSON.parse(localStorage.getItem('formlab_dash_att_seen') || '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (_) { return {}; }
}
function _dashAttSeenMap() { const m = _dashAttSeenAll()[_dashAttWs()]; return m && typeof m === 'object' && !Array.isArray(m) ? m : {}; }
function _dashAttSeenHides(s) {
  if (!_dashAttSeenable(s)) return false;
  const seen = _dashAttSeenMap()[s.key];
  if (!Array.isArray(seen)) return false;
  const set = new Set(seen);
  return s.items.every(it => set.has(_dashAttFp(it)));
}
function _dashAttSaveSeen(map) {
  const all = _dashAttSeenAll();
  if (Object.keys(map).length) all[_dashAttWs()] = map; else delete all[_dashAttWs()];
  const v = JSON.stringify(all);
  if (typeof saveViewPref === 'function') saveViewPref('formlab_dash_att_seen', v); else { try { localStorage.setItem('formlab_dash_att_seen', v); } catch (_) {} }
}
// Marks every item the row has now, in either scope (all of them, so switching to Everyone doesn't bring it back).
// Rows move instead of jumping (Jun, 22 Oct): Seen folds a row away, Show seen unfolds them, Hide folds them again,
// Unhide brightens a dimmed row. Height, padding and the list's 7px gap all close, so nothing below jumps at the end.
const _DASH_ATT_MS = 240;
function _dashAttCalm() { try { return !window.matchMedia || window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return true; } }
function _dashAttRowEls(sel) { return typeof document === 'undefined' ? [] : [...document.querySelectorAll(`.dash-panel[data-pid="needs-attention"] .dash-att-row${sel}`)]; }
function _dashAttFold(els, then) {
  if (!els.length || _dashAttCalm()) { then(); return; }
  els.forEach(el => { el.style.height = el.offsetHeight + 'px'; void el.offsetHeight; el.classList.add('is-leaving'); });
  setTimeout(then, _DASH_ATT_MS);
}
function _dashAttUnfold(els) {
  if (_dashAttCalm()) return;
  els.forEach(el => {
    const h = el.offsetHeight;
    el.classList.add('is-arriving'); el.style.height = '0px'; void el.offsetHeight;
    el.classList.add('is-arriving-go'); el.style.height = h + 'px';
    // At the end, land on the final look whether or not frames ran (a hidden or background window doesn't run them).
    setTimeout(() => {
      try { (el.getAnimations ? el.getAnimations() : []).forEach(an => an.finish()); } catch (_) {}
      el.classList.remove('is-arriving', 'is-arriving-go'); el.style.height = '';
    }, _DASH_ATT_MS + 20);
  });
}
function dashAttSeen(key) {
  const s = _dashAttentionSignals().find(x => x.key === key);
  if (!s) return;
  const map = _dashAttSeenMap();
  map[key] = [...new Set(s.items.map(_dashAttFp))].slice(0, 500);
  // While seen rows are shown the row stays (dimmed); otherwise it folds away first.
  const go = () => { _dashAttSaveSeen(map); dashRefreshPanel('needs-attention'); };
  if (_dashAttShowSeen) go(); else _dashAttFold(_dashAttRowEls(`[data-att-key="${key}"]`), go);
  if (typeof toast === 'function') toast(flMsg('ui.dash.att.seen_toast', null, 'Hidden until something new joins it. “Show seen” under the list brings it back.'));
}
function dashAttUnseen(key) {
  const map = _dashAttSeenMap(); delete map[key];
  _dashAttSaveSeen(map);
  dashRefreshPanel('needs-attention');
  if (!_dashAttCalm()) _dashAttRowEls(`[data-att-key="${key}"]`).forEach(el => {
    el.classList.add('is-unhiding');
    setTimeout(() => el.classList.remove('is-unhiding'), 340);   // ends bright even where frames didn't run
  });
}
function _dashAttToggleSeen() {
  if (_dashAttShowSeen) {
    _dashAttFold(_dashAttRowEls('.is-seen'), () => { _dashAttShowSeen = false; dashRefreshPanel('needs-attention'); });
  } else {
    _dashAttShowSeen = true; dashRefreshPanel('needs-attention');
    _dashAttUnfold(_dashAttRowEls('.is-seen'));
  }
}
function _dashAttLevelHtml() {
  const cur = _dashAttLevel();
  const tips = { critical: flMsg('ui.dash.att.tip.critical', null, 'Only failures and anything expired or disqualified'), important: flMsg('ui.dash.att.tip.important', null, 'Plus near-limit readings, low stock, overdue samples and other to-dos'), all: flMsg('ui.dash.att.tip.all', null, 'Everything, including alerts held back from exploration (DOE) runs') };
  const scope = _dashAttScope();
  const scopeHtml = _dashAttTeam() ? `<span class="dash-att-level dash-att-scope" role="group" aria-label="${flMsg('ui.dash.att.scope_aria', null, 'Whose alerts')}">${[['mine', flMsg('ui.dash.att.mine', null, 'Mine'), flMsg('ui.dash.att.mine_tip', null, 'Samples, batches, test reports and formulas you made, carry your name, or sit in a project you lead')], ['everyone', flMsg('ui.dash.att.everyone', null, 'Everyone'), flMsg('ui.dash.att.everyone_tip', null, 'The whole workspace')]].map(([k, l, t]) =>
    `<button type="button" data-scope="${k}" class="fl-viewer-ok${k === scope ? ' on' : ''}" onclick="event.stopPropagation();dashSetAttScope('${k}')" title="${esc(t)}">${l}</button>`).join('')}</span>` : '';
  return scopeHtml + `<span class="dash-att-level" role="group" aria-label="${flMsg('ui.dash.att.level_aria', null, 'Attention level')}">${_DASH_ATT_LEVELS.map(([k, l]) =>
    `<button type="button" data-level="${k}" class="fl-viewer-ok${k === cur ? ' on' : ''}" onclick="event.stopPropagation();dashSetAttLevel('${k}')" title="${esc(tips[k])}">${flMsg('ui.dash.att.level.' + k, null, l)}</button>`).join('')}</span>`;
}

const _DASH_LINKS = {
  'needs-attention':  () => _dashAttLevelHtml(),
  'projects-list':    `<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="navigate('projects')">${flMsg('ui.dash.link.view_all', null, 'View All')}</button>`,
  'recent-forms':     `<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="navigate('formulations')">${flMsg('ui.dash.link.view_all', null, 'View All')}</button>`,
  'recent-samples':   `<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="navigate('samples')">${flMsg('ui.dash.link.view_all', null, 'View All')}</button>`,
  'recent-batches':   `<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="navigate('batches')">${flMsg('ui.dash.link.view_all', null, 'View All')}</button>`,
  'stability-watch':  `<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="navigate('stability')">${flMsg('ui.dash.link.stability', null, 'Stability')}</button>`,
  'incomplete-tests': () => _dashWidgetOpenBtn('test', _dashIncompleteTestUids(), flMsg('ui.page.test_reports', null, 'Test Reports'), flMsg('ui.dash.link.all_tests', null, 'All Tests'), 'testing'),
  'active-panels':    `<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="navigate('templates')">${flMsg('ui.dash.link.all_panels', null, 'All Panels')}</button>`,
  'recent-activity':  `<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="navigate('audit')">${flMsg('ui.dash.link.audit_log', null, 'Audit Log')}</button>`,
  'low-stock':        () => _dashWidgetOpenBtn('ingredients', _dashLowStockUids(), flMsg('ui.page.ingredients', null, 'Ingredients'), flMsg('ui.dash.link.materials', null, 'Materials'), 'materials'),
  'inv-value':        `<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="navigate('inventory')">${flMsg('ui.dash.link.inventory', null, 'Inventory')}</button>`,
  'finished-goods':   `<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="navigate('finished-goods')">${flMsg('ui.dash.link.finished_goods', null, 'Finished Goods')}</button>`,
  'stale-samples':    () => _dashWidgetOpenBtn('samples', _dashStaleSampleUids(), flMsg('ui.page.samples', null, 'Samples'), flMsg('ui.dash.link.all_samples', null, 'All Samples'), 'samples'),
  'doc-expiry':       `<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="navigate('documents')">${flMsg('ui.dash.link.documents', null, 'Documents')}</button>`,
  'lot-expiry':       `<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="navigate('inventory')">${flMsg('ui.dash.link.inventory', null, 'Inventory')}</button>`,
  'reg-stale':        () => _dashWidgetOpenBtn('ingredients', _dashRegStaleUids(), flMsg('ui.page.ingredients', null, 'Ingredients'), flMsg('ui.dash.link.ingredients', null, 'Ingredients'), 'ingredients'),
};

const _DASH_IS_CHART = new Set(['form-status','batch-status','samp-status','proj-status','proj-forms']);

// Redraw one panel's body in place (build 12a): new audit entries refresh
// Recent activity without rebuilding the whole Dashboard.
function dashRefreshPanel(pid) {
  if (typeof document === 'undefined' || _DASH_IS_CHART.has(pid)) return;
  const body = document.querySelector(`.dash-panel[data-pid="${pid}"] .dash-panel-body`);
  if (!body) return;
  if (typeof flPassBegin === 'function') flPassBegin();
  try { body.innerHTML = _dashPanelBodyHtml(pid); } finally { if (typeof flPassEnd === 'function') flPassEnd(); }
}
function _dashPanelHtml(pid, span, rowSpan, label) {
  const _lk = _DASH_LINKS[pid];
  const linkBtn = (typeof _lk === 'function' ? _lk() : _lk) || '';
  const padding = _DASH_IS_CHART.has(pid) ? '12px 16px' : '0';

  return `<div class="dash-panel" data-pid="${pid}" data-span="${span}" data-rowspan="${rowSpan}"
      style="grid-column:span ${span};grid-row:span ${rowSpan}"
      draggable="true"
      ondragstart="dashDragStart(event,'${pid}')"
      ondragover="dashDragOver(event)"
      ondrop="dashDrop(event,'${pid}')"
      ondragleave="dashDragLeave(event)"
      ondragend="dashDragEnd(event)">
    <div class="card" style="height:100%;display:flex;flex-direction:column">
      <div class="card-header" style="flex-shrink:0">
        <div style="display:flex;align-items:center;gap:8px;flex:1;min-width:0">
          <span class="dash-drag-handle" title="${flMsg('ui.dash.chrome.drag_reorder', null, 'Drag to reorder')}">⠿</span>
          <h2 style="font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${label}</h2>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
          ${linkBtn}
        </div>
      </div>
      <div class="dash-panel-body" style="flex:1;min-height:0;overflow:${_DASH_IS_CHART.has(pid) ? 'hidden' : 'auto'};padding:${padding}">
        ${_dashPanelBodyHtml(pid)}
      </div>
    </div>
    <button class="dash-close" onclick="dashRemovePanel('${pid}')" title="${flMsg('ui.dash.chrome.remove_panel', null, 'Remove panel')}">×</button>
    <div class="dash-resize-handle" onpointerdown="dashResizeStart(event,'${pid}')" title="${flMsg('ui.dash.chrome.drag_resize', null, 'Drag to resize')}"></div>
  </div>`;
}

// The overview counts, folded under one "Overview"
// header (flKpiFoldHtml, 37u): 460 px above the panels on a phone. Folded,
// the header still reads the counts.
function _dashOverviewFoldHtml() {
  const body = `${_dashHeaderHidden().has('stats') ? '' : `
    <div class="dash-header-block${_dashEditMode ? ' editing' : ''}" data-hblock="stats" style="margin-bottom:20px">
      <button class="dash-header-close" onclick="_dashHideHeader('stats')" title="${flMsg('ui.dash.chrome.hide_overview', null, 'Hide the overview counts')}">×</button>
      <div class="stat-grid">
        <div class="stat-card green"><div class="label">${flMsg('ui.dash.stat.projects', null, 'Projects')}</div><div class="value">${db.projects.length}</div></div>
        <div class="stat-card blue"><div class="label">${flMsg('ui.dash.stat.ingredients', null, 'Ingredients')}</div><div class="value">${db.ingredients.length}</div></div>
        <div class="stat-card blue"><div class="label">${flMsg('ui.dash.stat.formulas', null, 'Formulas')}</div><div class="value">${db.formulations.length}</div></div>
        <div class="stat-card amber"><div class="label">${flMsg('ui.dash.stat.batches', null, 'Batches')}</div><div class="value">${db.batches.length}</div></div>
        <div class="stat-card amber"><div class="label">${flMsg('ui.dash.stat.samples', null, 'Samples')}</div><div class="value">${db.samples.length}</div></div>
        <div class="stat-card blue"><div class="label">${flMsg('ui.dash.stat.test_reports', null, 'Test Reports')}</div><div class="value">${db.testResults.length}</div></div>
        <div class="stat-card"><div class="label">${flMsg('ui.dash.stat.test_panels', null, 'Test Panels')}</div><div class="value">${db.templates.length}</div></div>
      </div>
    </div>`}
`;
  if (!body.trim()) return '';
  const items = [
    { label: flMsg('ui.dash.fold.projects', null, 'Projects'), n: db.projects.length }, { label: flMsg('ui.dash.fold.ingredients', null, 'Ingredients'), n: db.ingredients.length },
    { label: flMsg('ui.dash.fold.formulas', null, 'Formulas'), n: db.formulations.length }, { label: flMsg('ui.dash.fold.batches', null, 'Batches'), n: db.batches.length },
    { label: flMsg('ui.dash.fold.samples', null, 'Samples'), n: db.samples.length }, { label: flMsg('ui.dash.fold.test_reports', null, 'Test reports'), n: db.testResults.length },
    { label: flMsg('ui.dash.fold.test_panels', null, 'Test panels'), n: db.templates.length },
  ];
  return `<div style="margin-bottom:14px">${flKpiFoldHtml('dashboard', body, items)}</div>`;
}

// ---- Main render ----

function renderDashboard() {
  document.getElementById('page-title').textContent = flMsg('ui.dash.page.dashboard', null, 'Dashboard');
  document.getElementById('topbar-actions').innerHTML =
    `<button class="btn btn-secondary btn-print" onclick="printDashboard()"><img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> ${flMsg('ui.dash.topbar.print_pdf', null, 'Print PDF')}</button>
     <button class="btn btn-secondary desktop-only" id="dash-preset-btn" onclick="dashOpenPresetMenu(event)"><span class="dash-layout-glyph" aria-hidden="true"><span></span><span></span><span></span><span></span></span> ${flMsg('ui.dash.topbar.layout', null, 'Layout')}</button>
     <button class="${_dashEditMode ? 'btn btn-primary' : 'btn btn-secondary'} fl-viewer-ok" id="dash-arrange-btn" onclick="toggleDashArrange()">${_dashEditMode ? flMsg('ui.proj.done', null, '✓ Done') : `${ICON.edit} ${flMsg('ui.proj.arrange', null, 'Arrange')}`}</button>`;

  // Built once: it also marks a first empty visit (onboarding.js).
  const welcome = typeof obFirstRunForDashboard === 'function' ? obFirstRunForDashboard() : '';
  const starter = !!welcome && !_dashHasSavedLayout();
  const layout = _dashLayoutFor(!!welcome);
  // 0267: Price Alerts and Inventory Value are all money: off a Viewer's dashboard while the owner hides cost (the
  // saved layout keeps them, so they come back when it is turned on).
  const _costPanels = (typeof flCostHidden === 'function' && flCostHidden()) ? new Set(DASH_COST_PANELS) : null;
  const panelsHtml = layout.order
    .filter(pid => !(_costPanels && _costPanels.has(pid)))
    .map(pid => {
      const def = DASH_PANELS.find(p => p.id === pid);
      const span    = layout.spans[pid]    ?? (def?.span    ?? 1);
      const rowSpan = layout.rowSpans[pid] ?? (def?.rowSpan ?? 1);
      return _dashPanelHtml(pid, span, rowSpan, flMsg('ui.dash.panel.' + pid.replace(/-/g, '_'), null, def?.label ?? pid));
    })
    .join('');

  // Brand-new, empty workspace: show ONLY the welcome hero — no wall of zero
  // stat cards + empty widgets (which read as "empty and complicated"). The
  // full dashboard returns automatically the moment there's real data.
  const heroActive = typeof obFirstRunActive === 'function' && obFirstRunActive();
  // On the empty welcome screen the hero alone leaves a lot of white space, so
  // pair it with the "How TTLab fits together" component map (the same
  // workflow-overview panel the full dashboard shows) — it orients a new user
  // AND fills the page. It's static (no data needed) and each chip is a
  // clickable launcher into that section.
  const worksMap = heroActive && typeof _dashPanelBodyHtml === 'function'
    ? _dashPanelBodyHtml('workflow-overview') : '';
  document.getElementById('content').innerHTML = heroActive
    ? welcome
      + (worksMap ? `<div class="card" style="margin-top:4px;padding:16px 18px">
          <div style="font-size:14px;font-weight:700;color:var(--text)">${flMsg('ui.dash.panel.workflow_overview', null, 'How TTLab fits together')}</div>
          <div style="font-size:12.5px;color:var(--text-muted);margin:2px 0 13px">${flMsg('ui.dash.hero.subtitle', null, 'The pieces and how they flow — click any to jump in.')}</div>
          ${worksMap}
        </div>` : '')
    : `
    ${welcome}
    ${_dashOverviewFoldHtml()}
    <div id="dash-grid" class="dash-grid${starter ? ' dash-starter' : ''}${_dashEditMode ? ' dash-edit' : ''}">
      ${panelsHtml}
    </div>
    <button class="dash-add-tile" onclick="dashOpenAddMenu(event)" title="${flMsg('ui.proj.add_panel_title', null, 'Add panel')}">
      <span class="dash-add-plus">+</span>
      <span class="dash-add-label">${flMsg('ui.proj.add_panel', null, 'Add Panel')}</span>
    </button>
  `;
  // Columns to fit the grid's width before the charts size themselves to it.
  flPanelGridFit(document.getElementById('dash-grid'));

  if (!heroActive) requestAnimationFrame(() => { drawDashboardCharts(); _dashCapLists(document.getElementById('content')); });
}

// ---- Arrange mode toggle ----
function toggleDashArrange() {
  _dashEditMode = !_dashEditMode;
  const grid = document.getElementById('dash-grid');
  if (grid) grid.classList.toggle('dash-edit', _dashEditMode);
  // Header blocks live outside the grid, so they don't get .dash-edit — toggle
  // their own editing class so the hide (×) affordance appears/disappears too.
  document.querySelectorAll('.dash-header-block').forEach(el => el.classList.toggle('editing', _dashEditMode));
  const btn = document.getElementById('dash-arrange-btn');
  if (btn) {
    btn.innerHTML = _dashEditMode ? flMsg('ui.proj.done', null, '✓ Done') : `${ICON.edit} ${flMsg('ui.proj.arrange', null, 'Arrange')}`;
    btn.className = (_dashEditMode ? 'btn btn-primary' : 'btn btn-secondary') + ' fl-viewer-ok';   // layout = own view setting
  }
  if (!_dashEditMode) document.getElementById('dash-add-menu')?.remove();
  window.flTopbarReflow?.();
}

// ---- Drag-resize (corner handle, snaps to 1/2/3 in each axis) ----
// One engine for every panel grid: the Dashboard, the Projects list and a
// Project page. The two Projects grids had their own older copies, missing the
// bottom-edge fixes below, so a panel added at the bottom there could not be
// made taller (Jun, 2026-09-30).
//   o: { cols, rowH, gap, onDone }
function flPanelGridResize(e, panel, grid, o) {
  e.preventDefault();
  e.stopPropagation();
  if (!panel || !grid) return;
  // Pointer events, so a finger or a pen resizes like the mouse (it used to be
  // mousemove only: nothing happened on a tablet). The handle keeps the pointer.
  try { if (e.pointerId != null && e.target.setPointerCapture) e.target.setPointerCapture(e.pointerId); } catch (_) {}
  // The columns on screen, which a narrow grid reduces (flPanelGridFit): snap to
  // those. A panel shown narrower than its saved width keeps the saved width
  // unless the drag actually changes the width on screen, so resizing on a
  // tablet never quietly rewrites the desktop layout.
  const gap = o.gap, rowH = o.rowH, cols = Math.min(o.cols, parseInt(grid.dataset.cols) || o.cols);
  const gridRect = grid.getBoundingClientRect();
  const colW = (gridRect.width - gap * (cols - 1)) / cols;
  const startX = e.clientX, startY = e.clientY;
  const savedCol = parseInt(panel.dataset.span)    || 1;
  const startCol = Math.min(savedCol, cols);
  const startRow = parseInt(panel.dataset.rowspan) || 1;
  const startW = startCol * colW + (startCol - 1) * gap;
  const startH = startRow * rowH + (startRow - 1) * gap;
  panel.classList.add('dash-resizing');
  // Room to grow into: the grid gets temporary space below it (CSS), and the
  // Add-Panel tile goes inert so it can't intercept the drag.
  grid.classList.add('dash-resizing-live');
  // The page scrolls inside #content. A panel at the bottom of the viewport
  // could never be made taller: the pointer hit the window edge before the
  // next row snap. Track the scroller's movement as part of the drag and
  // auto-scroll it while the pointer sits near its top/bottom edge.
  const scroller = document.getElementById('content');
  const startScroll = scroller ? scroller.scrollTop : 0;
  let lastEv = e, autoDir = 0, autoRaf = 0;
  const effDY = (ev) => (ev.clientY - startY) + ((scroller ? scroller.scrollTop : 0) - startScroll);

  function snap(px, unit, max) {
    return Math.max(1, Math.min(max, Math.round(px / (unit + gap))));
  }
  function apply(ev) {
    const shownCol = snap(startW + (ev.clientX - startX), colW, cols);
    const newCol = shownCol === startCol ? savedCol : shownCol;
    const newRow = snap(startH + effDY(ev), rowH, 3);
    if (panel.dataset.span != newCol) {
      panel.dataset.span = newCol;
      panel.style.gridColumn = `span ${newCol}`;
    }
    if (panel.dataset.rowspan != newRow) {
      panel.dataset.rowspan = newRow;
      panel.style.gridRow = `span ${newRow}`;
    }
  }
  function autoTick() {
    autoRaf = 0;
    if (!autoDir || !scroller) return;
    scroller.scrollTop += autoDir * 10;
    apply(lastEv);
    autoRaf = requestAnimationFrame(autoTick);
  }
  function onMove(ev) {
    lastEv = ev;
    apply(ev);
    if (scroller) {
      const r = scroller.getBoundingClientRect(), edge = 48;
      const dir = ev.clientY > r.bottom - edge ? 1 : ev.clientY < r.top + edge ? -1 : 0;
      if (dir !== autoDir) { autoDir = dir; if (dir && !autoRaf) autoRaf = requestAnimationFrame(autoTick); }
    }
  }
  function onUp() {
    autoDir = 0; if (autoRaf) { cancelAnimationFrame(autoRaf); autoRaf = 0; }
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    window.removeEventListener('blur', onUp);
    panel.classList.remove('dash-resizing');
    grid.classList.remove('dash-resizing-live');
    if (typeof o.onDone === 'function') o.onDone();
  }
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);   // the browser took the touch (a scroll, a call)
  // A release outside the window never sends pointerup, which left the panel
  // outlined and the drag live until the next click. Losing focus ends it.
  window.addEventListener('blur', onUp);
}

// ---- Reflow: columns follow the grid's width ----
// The grids were 3 columns at any width: on a tablet (an iPad Air's 593 px of
// grid) a one-column panel was 187 px and its title cut to "Inco…". Each grid
// now takes 3, 2 or 1 columns from its own width (data-cols; CSS narrows wider
// panels to fit), re-checked whenever the grid changes size. A phone keeps its
// own single stacked column (styles.css, max-width 767px).
const _FL_PANEL_FIT_MIN_COL = 260;
const _flPanelFitSeen = (typeof WeakSet === 'function') ? new WeakSet() : null;
let _flPanelFitRO = null;
function flPanelGridCols(width, gap) {
  const g = Number.isFinite(gap) ? gap : 16;
  return Math.max(1, Math.min(3, Math.floor((width + g) / (_FL_PANEL_FIT_MIN_COL + g))));
}
function flPanelGridFit(grid) {
  if (!grid || typeof getComputedStyle !== 'function') return;
  const apply = () => {
    const w = grid.getBoundingClientRect().width;
    if (!w) return;
    const gap = parseFloat(getComputedStyle(grid).columnGap) || 16;
    const n = String(flPanelGridCols(w, gap));
    if (grid.dataset.cols !== n) grid.dataset.cols = n;
  };
  apply();
  if (!_flPanelFitSeen || _flPanelFitSeen.has(grid) || typeof ResizeObserver !== 'function') return;
  _flPanelFitSeen.add(grid);
  if (!_flPanelFitRO) _flPanelFitRO = new ResizeObserver(entries => entries.forEach(en => flPanelGridFit(en.target)));
  _flPanelFitRO.observe(grid);
}

// ---- Reorder by touch ----
// The panels reorder with HTML5 drag-and-drop, which a finger does not start on
// most phones and tablets. A touch or pen on a panel's ⠿ handle (Arrange on)
// drags it with pointer events instead: the panel under the finger lights up,
// and letting go drops it before or after that panel, as the mouse drop does.
// The mouse keeps the HTML5 path. Each grid's save is looked up by its id.
const _FL_PANEL_SAVE = { 'dash-grid': '_saveDashLayout', 'projs-grid': '_saveProjsLayout', 'proj-detail-grid': '_saveProjLayout' };
// Before or after the target: by the left/right half in columns, by the top/bottom
// half when the grid is a single column (a phone, a narrow window).
function _flPanelDropBefore(targetEl, x, y, grid) {
  const r = targetEl.getBoundingClientRect();
  const oneCol = grid && ((grid.dataset && grid.dataset.cols === '1') ||
    (typeof getComputedStyle === 'function' && String(getComputedStyle(grid).gridTemplateColumns || '').trim().split(/\s+/).length === 1));
  return oneCol ? y < r.top + r.height / 2 : x < r.left + r.width / 2;
}
function flPanelTouchDrag(e) {
  if (!e || e.pointerType === 'mouse' || e.button > 0) return false;
  const handle = e.target && e.target.closest && e.target.closest('.dash-drag-handle');
  const panel = handle && handle.closest('.dash-panel');
  const grid = panel && panel.parentElement;
  if (!panel || !grid || !grid.classList.contains('dash-edit') || !grid.id) return false;
  e.preventDefault();
  try { handle.setPointerCapture(e.pointerId); } catch (_) {}
  const wasDraggable = panel.getAttribute('draggable');
  panel.setAttribute('draggable', 'false');   // no native long-press drag on top
  panel.classList.add('dash-dragging');
  const scroller = document.getElementById('content');
  let over = null, lastX = e.clientX, lastY = e.clientY, autoDir = 0, autoRaf = 0;
  const target = (x, y) => {
    const hit = document.elementFromPoint(x, y);
    const p = hit && hit.closest && hit.closest('.dash-panel');
    return (p && p !== panel && p.parentElement === grid) ? p : null;
  };
  const mark = (p) => { if (over && over !== p) over.classList.remove('dash-over'); over = p; if (p) p.classList.add('dash-over'); };
  const autoTick = () => {
    autoRaf = 0;
    if (!autoDir || !scroller) return;
    scroller.scrollTop += autoDir * 10;
    mark(target(lastX, lastY));
    autoRaf = requestAnimationFrame(autoTick);
  };
  const onMove = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    ev.preventDefault();
    lastX = ev.clientX; lastY = ev.clientY;
    mark(target(lastX, lastY));
    if (scroller) {
      const r = scroller.getBoundingClientRect(), edge = 56;
      const dir = lastY > r.bottom - edge ? 1 : lastY < r.top + edge ? -1 : 0;
      if (dir !== autoDir) { autoDir = dir; if (dir && !autoRaf) autoRaf = requestAnimationFrame(autoTick); }
    }
  };
  const finish = (ev, drop) => {
    if (ev && ev.pointerId !== e.pointerId) return;
    autoDir = 0; if (autoRaf) { cancelAnimationFrame(autoRaf); autoRaf = 0; }
    handle.removeEventListener('pointermove', onMove);
    handle.removeEventListener('pointerup', onUp);
    handle.removeEventListener('pointercancel', onCancel);
    panel.classList.remove('dash-dragging');
    if (wasDraggable == null) panel.removeAttribute('draggable'); else panel.setAttribute('draggable', wasDraggable);
    const to = over; mark(null);
    if (!drop || !to) return;
    grid.insertBefore(panel, _flPanelDropBefore(to, lastX, lastY, grid) ? to : to.nextSibling);
    const save = window[_FL_PANEL_SAVE[grid.id]];
    if (typeof save === 'function') save();
  };
  const onUp = (ev) => finish(ev, true);
  const onCancel = (ev) => finish(ev, false);
  handle.addEventListener('pointermove', onMove);
  handle.addEventListener('pointerup', onUp);
  handle.addEventListener('pointercancel', onCancel);
  return true;
}
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('pointerdown', (e) => { if (e.target && e.target.closest && e.target.closest('.dash-edit .dash-drag-handle')) flPanelTouchDrag(e); }, true);
}

// ---- Reorder, remove, add-menu: shared by the same three grids ----
// Each grid had its own copy and they drifted: the Dashboard's drag guard let a
// drag start from a form field, the two Projects copies from the Add-panel tile
// (19n). Each view keeps its own function names (dashDragStart, projsDragStart,
// projDragStart …) as one-line wrappers, so the markup and the read-only gate,
// which key on those names, are unchanged.
const _flPanelDrag = { gridId: null, pid: null };
const _FL_PANEL_NO_DRAG = '.dash-resize-handle, .dash-close, .dash-add-tile, button, a, input, select, option, textarea';
const _flGridPanel = (gridId, pid) => document.querySelector(`#${gridId} .dash-panel[data-pid="${pid}"]`);

function flPanelDragStart(e, gridId, pid, editing) {
  if (e.target.closest(_FL_PANEL_NO_DRAG) || !editing) { e.preventDefault(); return; }
  _flPanelDrag.gridId = gridId; _flPanelDrag.pid = pid;
  e.dataTransfer.effectAllowed = 'move';
  setTimeout(() => { const el = _flGridPanel(gridId, pid); if (el) el.classList.add('dash-dragging'); }, 0);
}
function flPanelDragOver(e) {
  if (!_flPanelDrag.pid) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  e.currentTarget.classList.add('dash-over');
}
function flPanelDragLeave(e) { e.currentTarget.classList.remove('dash-over'); }
// Drop on a panel: land before it (left half) or after it (right half), then save.
function flPanelDrop(e, gridId, targetPid, onSave) {
  e.preventDefault();
  e.currentTarget.classList.remove('dash-over');
  const pid = _flPanelDrag.pid;
  if (!pid || pid === targetPid || _flPanelDrag.gridId !== gridId) return;
  const grid = document.getElementById(gridId);
  const dragEl = _flGridPanel(gridId, pid), targetEl = _flGridPanel(gridId, targetPid);
  if (!grid || !dragEl || !targetEl) return;
  grid.insertBefore(dragEl, _flPanelDropBefore(targetEl, e.clientX, e.clientY, grid) ? targetEl : targetEl.nextSibling);
  if (typeof onSave === 'function') onSave();
}
function flPanelDragEnd(gridId) {
  const el = _flPanelDrag.pid ? _flGridPanel(gridId, _flPanelDrag.pid) : null;
  if (el) el.classList.remove('dash-dragging');
  document.querySelectorAll(`#${gridId} .dash-panel`).forEach(p => p.classList.remove('dash-over'));
  _flPanelDrag.gridId = null; _flPanelDrag.pid = null;
}
function flPanelRemove(gridId, pid, onSave) {
  const panel = _flGridPanel(gridId, pid);
  if (!panel) return;
  panel.remove();
  if (typeof onSave === 'function') onSave();
}
// Show a filled menu below its anchor (or above, when there's no room below),
// kept inside the window; a click anywhere but the menu or `keep` closes it.
//   o: { alignRight, keep }
function flPanelMenuShow(menu, anchorRect, o) {
  o = o || {};
  menu.style.position = 'fixed';
  menu.style.visibility = 'hidden';
  document.body.appendChild(menu);
  const m = menu.getBoundingClientRect();
  const vw = window.innerWidth, vh = window.innerHeight, pad = 8;
  let left = o.alignRight ? anchorRect.right - m.width : anchorRect.left;
  let top = anchorRect.bottom + 6;
  if (top + m.height > vh - pad) {
    const above = anchorRect.top - m.height - 6;
    top = above >= pad ? above : Math.max(pad, vh - m.height - pad);
  }
  if (left + m.width > vw - pad) left = vw - m.width - pad;
  if (left < pad) left = pad;
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
  menu.style.visibility = '';
  setTimeout(() => {
    const closer = (ev) => {
      if (!menu.contains(ev.target) && !(o.keep && ev.target.closest(o.keep))) {
        menu.remove();
        document.removeEventListener('click', closer);
      }
    };
    document.addEventListener('click', closer);
  }, 0);
}
// The Projects grids' plain Add-panel menu: every panel not on the grid.
function flPanelAddMenu(e, o) {
  e.stopPropagation();
  document.getElementById(o.menuId)?.remove();
  const visible = new Set([...document.querySelectorAll(`#${o.gridId} .dash-panel[data-pid]`)].map(p => p.dataset.pid));
  const available = o.panels.filter(p => !visible.has(p.id));
  const menu = document.createElement('div');
  menu.id = o.menuId;
  menu.className = 'dash-add-menu';
  menu.innerHTML = available.length
    ? available.map(p => `<button class="dash-add-item" onclick="${o.pickFn}('${p.id}')">${esc(p.label)}</button>`).join('')
    : `<div class="dash-add-empty">${esc(o.emptyText)}</div>`;
  flPanelMenuShow(menu, e.currentTarget.getBoundingClientRect(), { keep: '.dash-add-tile' });
}

function dashResizeStart(e, pid) {
  if (!_dashEditMode) return;
  flPanelGridResize(e,
    document.querySelector(`#dash-grid .dash-panel[data-pid="${pid}"]`), document.getElementById('dash-grid'),
    { cols: DASH_COLS, rowH: DASH_ROW_H, gap: DASH_GAP, onDone: () => {
      _saveDashLayout();
      requestAnimationFrame(() => { drawDashboardCharts(); _dashCapLists(document.getElementById('content')); });
    } });
}

// ---- Add / remove panels ----
function dashRemovePanel(pid) { flPanelRemove('dash-grid', pid, _saveDashLayout); }

function dashOpenAddMenu(e) {
  e.stopPropagation();
  document.getElementById('dash-add-menu')?.remove();
  const visible = new Set([...document.querySelectorAll('#dash-grid .dash-panel[data-pid]')].map(p => p.dataset.pid));
  const available = DASH_PANELS.filter(p => !visible.has(p.id) && !(DASH_COST_PANELS.includes(p.id) && (typeof flCostHidden === 'function' && flCostHidden())));
  // Hidden header blocks (count tiles / Design Space card) that would render if
  // restored — offered at the top under "Header".
  const headerHidden = _dashHeaderHidden();
  const restorableHeaders = DASH_HEADER_BLOCKS.filter(b => headerHidden.has(b.id) && b.canShow());
  const tileRect = e.currentTarget.getBoundingClientRect();
  const menu = document.createElement('div');
  menu.id = 'dash-add-menu';
  menu.className = 'dash-add-menu';
  if (!available.length && !restorableHeaders.length) {
    menu.innerHTML = `<div class="dash-add-empty">${flMsg('ui.dash.addmenu.all_added', null, 'Everything is on the dashboard')}</div>`;
  } else {
    const byId = new Map(available.map(p => [p.id, p]));
    const used = new Set();
    const item = p => `<button class="dash-add-item" onclick="dashAddPanel('${p.id}')">${flMsg('ui.dash.panel.' + p.id.replace(/-/g, '_'), null, p.label)}</button>`;
    let html = '';
    if (restorableHeaders.length) {
      html += `<div class="dash-add-group">${flMsg('ui.dash.addmenu.header', null, 'Header')}</div>`;
      restorableHeaders.forEach(b => { html += `<button class="dash-add-item" onclick="_dashShowHeader('${b.id}')">${flMsg('ui.dash.header.' + b.id, null, b.label)}</button>`; });
    }
    _DASH_ADD_GROUPS.forEach((g, gi) => {
      const inGroup = g.ids.filter(id => byId.has(id));
      if (!inGroup.length) return;
      html += `<div class="dash-add-group">${flMsg('ui.dash.group.' + gi, null, g.label)}</div>`;
      inGroup.forEach(id => { used.add(id); html += item(byId.get(id)); });
    });
    const leftover = available.filter(p => !used.has(p.id));   // safety: any un-grouped panel
    if (leftover.length) html += `<div class="dash-add-group">${flMsg('ui.dash.addmenu.other', null, 'Other')}</div>` + leftover.map(item).join('');
    menu.innerHTML = html;
  }
  flPanelMenuShow(menu, tileRect, { keep: '.dash-add-tile' });
}

function dashAddPanel(pid) {
  document.getElementById('dash-add-menu')?.remove();
  // From the starter layout, adding a panel keeps the starter set and adds to it.
  const layout = _dashLayoutFor(!!document.querySelector('#dash-grid.dash-starter'));
  layout.hidden = (layout.hidden || []).filter(id => id !== pid);
  if (!layout.order.includes(pid)) layout.order.push(pid);
  _dashPersistLayout(layout);
  // A new panel is ready to arrange: switch Arrange on BEFORE the redraw, so the
  // render draws the grid and the Done button itself (patching the button after
  // dropped its desktop-only class).
  _dashEditMode = true;
  renderDashboard();
}

// ---- Named layout presets ----
function dashApplyPreset(id) {
  document.getElementById('dash-preset-menu')?.remove();
  const preset = DASH_PRESETS.find(p => p.id === id);
  if (!preset) return;
  const allIds = DASH_PANELS.map(p => p.id);
  // Keep only ids that still exist; a null order means "everything, default order".
  const order = (preset.order || allIds).filter(pid => allIds.includes(pid));
  const spans = {}, rowSpans = {};
  order.forEach(pid => {
    const def = DASH_PANELS.find(p => p.id === pid);
    spans[pid]    = def?.span    ?? 1;
    rowSpans[pid] = def?.rowSpan ?? 1;
  });
  const hidden = allIds.filter(pid => !order.includes(pid));
  // A preset rearranges the grid panels; leave the header blocks as the user set them.
  _dashPersistLayout({ v: DASH_LAYOUT_V, order, spans, rowSpans, hidden, headerHidden: [..._dashHeaderHidden()] });
  // Leave edit mode so the fresh layout reads as "applied", not mid-arrange.
  _dashEditMode = false;
  renderDashboard();
  if (typeof toast === 'function') toast(flMsg('ui.dash.presetmenu.applied', { label: preset.label }, `Applied the “${preset.label}” layout`));
}

function dashOpenPresetMenu(e) {
  e.stopPropagation();
  document.getElementById('dash-preset-menu')?.remove();
  const btnRect = e.currentTarget.getBoundingClientRect();
  const menu = document.createElement('div');
  menu.id = 'dash-preset-menu';
  menu.className = 'dash-add-menu dash-preset-menu';
  menu.innerHTML =
    `<div class="dash-preset-head">${flMsg('ui.dash.presetmenu.head', null, 'Start from a layout')}</div>` +
    DASH_PRESETS.map(p => `<button class="dash-add-item dash-preset-item" onclick="dashApplyPreset('${p.id}')">
        <span class="dash-preset-name">${esc(p.label)}</span>
        <span class="dash-preset-desc">${esc(p.desc)}</span>
      </button>`).join('') +
    `<div class="dash-preset-foot">${flMsg('ui.dash.presetmenu.foot', null, 'A starting point — drag, resize, and add panels after.')}</div>`;
  flPanelMenuShow(menu, btnRect, { alignRight: true, keep: '#dash-preset-btn' });
}

// ---- Drag-and-drop reorder (shared engine above) ----
function dashDragStart(e, pid) { flPanelDragStart(e, 'dash-grid', pid, _dashEditMode); }
function dashDragOver(e) { flPanelDragOver(e); }
function dashDragLeave(e) { flPanelDragLeave(e); }
function dashDrop(e, targetPid) { flPanelDrop(e, 'dash-grid', targetPid, _saveDashLayout); }
function dashDragEnd(e) { flPanelDragEnd('dash-grid'); }

// ---- Print / PDF ----
function printDashboard() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a print of the dashboard')) return;   // what members can take out (0114)
  const date = flFormatDate(new Date(), { year:'numeric', month:'long', day:'numeric' });
  const grid = document.getElementById('dash-grid');
  if (grid) grid.setAttribute('data-print-date', date);
  const prev = document.title;
  document.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.dashboard.attr.title.e24993da5e", { defaultValue: "TTLab Dashboard, {{p0}}", p0: date }) : (`TTLab Dashboard, ${date}`));
  window.print();
  document.title = prev;
}
