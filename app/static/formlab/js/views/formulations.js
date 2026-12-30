// ============================================================
// FORMULATIONS
// ============================================================
let _fAnalysisOpen      = false;
let _fAnalysisTab       = 'compare';   // Compare is default
let _fCompareIds        = [];
// Scope for the whole-dataset Analysis tabs (Pivot, Ingredient Map). 'selected'
// aggregates only _fCompareIds; 'all' aggregates every formula. Compare is
// always selection-scoped, so this only affects Pivot / Map. Reset to 'selected'
// on each Analyze open (see _setAnalysisOpen) so arriving with a selection scopes
// to it; the toolbar toggle flips it and only appears when a selection exists.
let _fAnalysisScope     = 'selected';
// Pivot group-by / metric persist across scope + tab switches so re-rendering the
// tab (e.g. flipping scope) doesn't reset the user's chosen dimensions.
let _fPivotGroupBy      = 'status';
let _fPivotMetric       = 'count';
let _fPivotChartOpen    = true;   // show the adaptive pivot chart (donut / ranked bars) below the table
let _fPivotChartLabels  = false;  // chart option: category names ON the slices (off by default — names live in the legend)
let _fPivotChartValues  = true;   // chart option: value numbers on the chart
let _fPivotChartPct     = true;   // chart option: share % on the chart
// _fCompareIds is Formulas' persistent selection (survives the Analyze panel's
// re-renders and seeds the row checkboxes on render). The shared row-click model
// only touches the checkboxes, so register a hook to keep _fCompareIds in sync
// whenever the shared selection changes — otherwise a row-click selection is
// invisible to _fCompareIds and gets lost on the next render / Analyze close.
// Cards and Group both render into #form-visual-region, so one helper covers all
// three view modes.
function _formBulkRegion() { return _formViewMode === 'table' ? 'form-tbody' : 'form-visual-region'; }
// Selection feeds _fCompareIds (what Analyze/Compare acts on) — register for BOTH
// containers, or a card-mode selection would never reach Compare.
// While Analysis is open the panel owns the picks and the list is hidden under it: a change to the hidden list's
// selection (list-shell's "click elsewhere clears it", from a click in the discussion panel or the sidebar) must not
// empty them. It did: Compare kept showing four formulas while Compare Results and Stability, which need 2+, did
// nothing (Jun, 30 Oct).
if (typeof registerBulkSelHook === 'function') {
  registerBulkSelHook('form-tbody',        ids => { if (!_fAnalysisOpen) _fCompareIds = ids.slice(); });
  registerBulkSelHook('form-visual-region', ids => { if (!_fAnalysisOpen) _fCompareIds = ids.slice(); });
}
// Transpose default = false → formulas as rows, properties as columns.
// Matches every other entity list in the app (Ingredients, Batches,
// Samples etc. all use entity-per-row). Was previously `true` but the
// new .btn-active CSS rule surfaced the existing on-state visually,
// which read as a bug ("Diff triggers transpose") because the button
// was lit up from the moment the Compare tab opened. Off-by-default is
// less surprising; users who prefer formulas-as-columns can still
// toggle it on with one click.
let _fCompareTransposed    = false;
// Persistent collapse state for the "Select formulas" pills section
// on the Compare tab — once the user has picked their 2+ formulas
// they usually don't change the picks frequently, so collapsing
// frees up vertical space for the actual comparison.
let _fComparePillsCollapsed = (function () {
  try { return localStorage.getItem('formlab_fa_pills_collapsed') === '1'; }
  catch { return false; }
})();
// One-shot guard so the picker auto-collapses to its summary chip ON ENTRY when
// a valid (2+) selection already exists — putting the comparison table at the
// top — but does NOT keep snapping shut while the user is actively picking. Reset
// each time the Analysis panel is (re)opened; honoured per render thereafter.
let _fComparePillsAutoApplied = false;
let _fCompareDiffOnly      = false;
// Which sections the Compare table shows. MULTI-SELECT: any subset of
// general / process / composition / procedure / custom (default = all on).
// Toggled via the section chips; at least one stays on.
let _fCompareSections      = new Set(['general', 'process', 'composition', 'procedure', 'custom', 'params', 'label', 'tests']);
let _fCompareIngSearch     = '';
// Picker filters — narrow the candidate formula pills (project / status /
// name-search / sort) so choosing from a large library is manageable.
// project/status/sort persist across sessions; search resets each open
// (a stale search silently hiding everything is a worse surprise).
let _fCompareFltProject    = '';
let _fCompareFltStatus      = '';
let _fCompareFltSearch     = '';
let _fCompareFltSort        = 'name';   // name | updated | cost
(function () {
  try {
    const s = JSON.parse(localStorage.getItem('formlab_compare_filters') || '{}');
    if (s && typeof s === 'object') {
      _fCompareFltProject = s.project || '';
      _fCompareFltStatus  = s.status  || '';
      _fCompareFltSort    = s.sort    || 'name';
    }
  } catch (_) {}
})();
let _fCompareHiddenCols    = new Set();
let _fCompareColPickerOpen = false;
let _fCompareSortCol       = '';    // '' = unsorted; column label string
let _fCompareSortDir       = 'asc'; // 'asc' | 'desc'
// Compare table LAYOUT — column widths, field-column order, header-row height,
// and hidden columns. Persisted to localStorage ('formlab_compare_layout') via
// _persistCompareLayout() and restored here, so a resized / reordered / column-
// hidden comparison survives a reload the same way the picker filters do.
// colWidths are keyed by __form_<id> / column name and colOrder / hiddenCols by
// column name, so they only take effect when that column is actually present —
// persisting the whole map globally is safe.
let _fCompareColWidths     = {};    // { colKey: widthPx } — survives re-renders
let _fCompareColOrder      = [];    // custom field-column order (transposed view)
let _fCompareHeaderH       = 0;     // header-row height override (px); 0 = auto
(function () {
  try {
    const s = JSON.parse(localStorage.getItem('formlab_compare_layout') || '{}');
    if (s && typeof s === 'object') {
      if (s.colWidths && typeof s.colWidths === 'object') _fCompareColWidths  = s.colWidths;
      if (Array.isArray(s.colOrder))                      _fCompareColOrder   = s.colOrder;
      if (Number.isFinite(s.headerH))                     _fCompareHeaderH    = s.headerH;
      if (Array.isArray(s.hiddenCols))                    _fCompareHiddenCols = new Set(s.hiddenCols);
    }
  } catch (_) {}
})();
// When on, the "Batches" and "Samples" rows count only origin batches
// (parentBatchId === null) and their samples — useful when long
// lineage chains inflate the per-formula counts and obscure the
// actual number of mixing events. Off = legacy behavior (count
// every batch / every sample, including derived).
let _fCompareOriginOnly    = false;
// Value display mode for the Compare table's Composition rows and
// the Ingredient Map's Avg/Min/Max stats:
//   'abs' (default) — raw c.amount + c.unit verbatim, top-level
//                     composition rows only (no sub-formula
//                     flattening). Best when formulas were entered
//                     in real units (g, ml, parts).
//   'pct'           — effective wt-% via _asmIngredientMap(), which
//                     auto-flattens nested sub-formulas to their
//                     leaf ingredients. Best for apples-to-apples
//                     comparison across different formula scales.
// Persisted across sessions; same flag drives Compare and Ingredient
// Map so the user sees one consistent mode inside the Analysis panel.
let _fAnalysisIngValueMode = (function () {
  // Default to % wt (effective, sub-formula-flattened) — the meaningful view
  // for comparing compositions: nested formulas surface their real content and
  // every column sums to 100%. Abs (literal amount/unit, top-level only) stays
  // one toggle away. An explicit prior choice is still honored.
  try { const v = localStorage.getItem('formlab_fa_ing_val_mode'); return (v === 'pct' || v === 'abs') ? v : 'pct'; }
  catch { return 'pct'; }
})();
let _fIngExpanded          = new Set(); // formula ids whose ingredient detail is open
let _fIngAllExpanded       = false;     // master expand/collapse state for the column header
const _compExpandedRows    = new Set(); // keys "{formulaId}:{origRowIdx}" for inline sub-formula expansion

const _formFilters = { status: new Set(), type: new Set(), project: new Set(), ingredients: new Set() };
let _formFilterRowVisible = false;
let _formSearchQuery = '';
let _formFavOnly = false;   // toolbar "★ Favorites" filter (module state; persists across nav like _formViewMode)
// Default to Cards view — formulas are creative objects users
// identify visually by name + status; cards make scanning easier on
// a small-to-medium library. Existing users keep their saved choice.
let _formViewMode = lsNormalizeViewMode(localStorage.getItem('formlab_form_view_mode'), 'cards', ['columns']);
let _formLastList = null;   // last filtered+sorted list rendered (Columns mode re-renders from it)
let _formGroupField = localStorage.getItem('formlab_form_group_field') || 'status';
let _formGroupColumnSort = localStorage.getItem('formlab_form_group_col_sort') || 'auto';
// Cards/groups-per-row (cards max 6, groups max 5; 0 = Auto). Mirrors ingredients.
let _formCardsPerRow  = parseInt(localStorage.getItem('formlab_form_cards_per_row')  || '0', 10) || 0;
let _formGroupsPerRow = parseInt(localStorage.getItem('formlab_form_groups_per_row') || '0', 10) || 0;
registerViewPrefRehydrator(function () {   // Pro cross-device view-pref sync
  _formViewMode = lsNormalizeViewMode(localStorage.getItem('formlab_form_view_mode'), 'cards', ['columns']);
  _formGroupField = localStorage.getItem('formlab_form_group_field') || 'status';
  _formGroupColumnSort = localStorage.getItem('formlab_form_group_col_sort') || 'auto';
  _formCardsPerRow  = parseInt(localStorage.getItem('formlab_form_cards_per_row')  || '0', 10) || 0;
  _formGroupsPerRow = parseInt(localStorage.getItem('formlab_form_groups_per_row') || '0', 10) || 0;
});
// My cost / % basis chosen on another device (formlab_fml_basis): an open formula page repaints.
let _fmlBasisSeen = (() => { try { return localStorage.getItem('formlab_fml_basis'); } catch (_) { return null; } })();
registerViewPrefRehydrator(function () {
  let raw = null;
  try { raw = localStorage.getItem('formlab_fml_basis'); } catch (_) {}
  if (raw === _fmlBasisSeen) return;
  _fmlBasisSeen = raw;
  try { if (typeof currentView !== 'undefined' && currentView === 'formulation-detail') navigate(currentView, _currentParams, true); } catch (_) {}
});
function setFormCardsPerRow(n)  { _formCardsPerRow  = Math.min(6, parseInt(n,10) || 0); saveViewPref('formlab_form_cards_per_row',  _formCardsPerRow);  filterFormulations(); }
function setFormGroupsPerRow(n) { _formGroupsPerRow = Math.min(5, parseInt(n,10) || 0); saveViewPref('formlab_form_groups_per_row', _formGroupsPerRow); filterFormulations(); }
// Per-row control injected into the Columns picker (formulations cards/group).
function _formPerRowControlHtml(view) {
  if (view !== 'formulations-cards') return '';
  const isGroup = _formViewMode === 'group';
  const max = isGroup ? 5 : 6;
  const cur = isGroup ? _formGroupsPerRow : _formCardsPerRow;
  const setter = isGroup ? 'setFormGroupsPerRow' : 'setFormCardsPerRow';
  const label = isGroup ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.a09ac24623", { defaultValue: "Groups per row" }) : ('Groups per row')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.2fe42c8d4d", { defaultValue: "Cards per row" }) : ('Cards per row'));
  let opts = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.c4cf64d8a9", { defaultValue: "<option value=\"0\"{{p0}}>Auto</option>", p0: !cur ? ' selected' : '' }) : (`<option value="0"${!cur ? ' selected' : ''}>Auto</option>`));
  for (let n = 1; n <= max; n++) opts += `<option value="${n}"${cur === n ? ' selected' : ''}>${n}</option>`;
  return `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;padding-bottom:10px;border-bottom:1px solid var(--border)">
    <label style="font-size:13px;font-weight:500">${label}</label>
    <select onchange="${setter}(this.value)" style="padding:5px 8px;border:1px solid var(--border);border-radius:6px;font-size:13px;background:var(--dk-surface, #fff)">${opts}</select>
  </div>`;
}
const _F_STATUSES = ['Draft','Active','Approved','Under Review','Archived'];
const _FORM_FILTER_LS_KEY = 'formlab_form_filter_v1';
const _FORM_GROUP_OPTIONS = [
  { value: 'status',      label: 'Status' },
  { value: 'type',        label: 'Type' },
  { value: 'projectName', label: 'Project' },
];

function setFormViewMode(mode) {
  const next = (mode === 'cards' || mode === 'group' || mode === 'columns') ? mode : 'table';
  if (next === _formViewMode) return;
  // In place, like Test Reports and Projects (Jun, 30 Oct): a view change is a preference, not a page, so it adds
  // no history entry and Back can't replay an old one.
  _formViewMode = next;
  saveViewPref('formlab_form_view_mode', next);
  renderFormulations();
}
function setFormGroupField(field) {
  _formGroupField = field;
  saveViewPref('formlab_form_group_field', field);
  filterFormulations();
}
function setFormGroupColumnSort(mode) {
  _formGroupColumnSort = mode;
  saveViewPref('formlab_form_group_col_sort', mode);
  filterFormulations();
}

(function _loadFormFiltersFromLS() {
  try {
    const raw = localStorage.getItem(_FORM_FILTER_LS_KEY);
    if (!raw) return;
    const s = JSON.parse(raw) || {};
    _formSearchQuery = typeof s.q === 'string' ? s.q : '';
    ['status', 'type', 'project', 'ingredients'].forEach(k => {
      if (Array.isArray(s[k])) _formFilters[k] = new Set(s[k]);
    });
    _formFilterRowVisible = !!s.rowVisible;
  } catch {}
})();

function _persistFormFilters() {
  try {
    localStorage.setItem(_FORM_FILTER_LS_KEY, JSON.stringify({
      q:           _formSearchQuery,
      status:      [..._formFilters.status],
      type:        [..._formFilters.type],
      project:     [..._formFilters.project],
      ingredients: [..._formFilters.ingredients],
      rowVisible:  _formFilterRowVisible,
    }));
  } catch {}
}

function _formActiveFilterCount() {
  return _formFilters.status.size + _formFilters.type.size + _formFilters.project.size + _formFilters.ingredients.size;
}

function _formChipsHtml(field, values, labelFn) {
  if (!values.length) return `<span style="color:var(--dk-faint, #94a3b8);font-size:12px;font-style:italic">none</span>`;
  return values.map(v => {
    const on = _formFilters[field].has(v);
    const safe = escJsAttr(v);
    return `<button class="ing-filter-chip${on ? ' on' : ''}" onclick="toggleFormFilter('${field}','${safe}')">${esc(labelFn ? labelFn(v) : String(v))}</button>`;
  }).join('');
}

function _formFilterRowHtml() {
  const types    = [...new Set(db.formulations.map(f => f.type).filter(Boolean))].sort();
  const projects = db.projects;
  // Project chip set: real projects + sentinel for "No project"
  // "No project" is a sentinel, not a project, so it keeps the first slot; the
  // real projects sort by name behind it.
  const projectIds = ['__none__', ...flSortByLabel(projects, 'name').map(p => p.id)];
  const projectLabel = id => id === '__none__' ? '— No project —' : (projects.find(p => p.id === id)?.name || id);

  // Ingredient filter: picker dropdown + selected-chip stack.
  // AND semantics — a formula matches only if it contains ALL selected ingredients
  // (direct OR via sub-formula, computed at filter time via _flattenComposition).
  const selectedIngs = [..._formFilters.ingredients]
    .map(id => db.ingredients.find(i => i.id === id))
    .filter(Boolean);
  const availableIngs = db.ingredients
    .filter(i => !_formFilters.ingredients.has(i.id))
    .slice().sort((a,b) => (a.name||'').localeCompare(b.name||''));
  const ingChips = selectedIngs.map(i =>
    `<span class="ing-filter-chip on" style="display:inline-flex;align-items:center;gap:4px">${esc(i.name)}<button onclick="removeFormIngredientFilter('${i.id}')" style="background:none;border:none;cursor:pointer;color:inherit;font-size:13px;line-height:1;padding:0" title="Remove"><span class="fl-cross" aria-hidden="true"></span></button></span>`
  ).join('');
  const ingPicker = availableIngs.length ? `
    <select onchange="if(this.value){ addFormIngredientFilter(this.value); this.value=''; }"
            style="padding:3px 8px;border:1px solid var(--border);border-radius:9999px;font-size:11.5px;background:var(--dk-surface, #fff);cursor:pointer">
      <option value="">+ Add ingredient…</option>
      ${availableIngs.map(i => `<option value="${i.id}">${esc(i.name)}</option>`).join('')}
    </select>` : '';

  return `<div class="ing-filter-row" id="form-filter-row" style="${_formFilterRowVisible ? '' : 'display:none'}">
    <div class="ing-filter-group"><span class="ing-filter-label">Status</span><div class="ing-filter-chips">${_formChipsHtml('status', _F_STATUSES)}</div></div>
    <div class="ing-filter-group"><span class="ing-filter-label">Type</span><div class="ing-filter-chips">${_formChipsHtml('type', types)}</div></div>
    <div class="ing-filter-group"><span class="ing-filter-label">Project</span><div class="ing-filter-chips">${_formChipsHtml('project', projectIds, projectLabel)}</div></div>
    <div class="ing-filter-group"><span class="ing-filter-label" title="Match formulas containing all selected ingredients (direct or via sub-formula)">Contains</span><div class="ing-filter-chips" style="display:flex;flex-wrap:wrap;gap:5px;align-items:center">${ingChips}${ingPicker}</div></div>
    <div class="ing-filter-group" style="margin-left:auto"><button class="btn btn-secondary btn-sm" onclick="clearFormFilters()">× Clear all</button></div>
  </div>`;
}

function addFormIngredientFilter(ingId) {
  if (!ingId) return;
  _formFilters.ingredients.add(ingId);
  const wrap = document.getElementById('form-filter-row');
  if (wrap) wrap.outerHTML = _formFilterRowHtml();
  filterFormulations();
}

function removeFormIngredientFilter(ingId) {
  _formFilters.ingredients.delete(ingId);
  const wrap = document.getElementById('form-filter-row');
  if (wrap) wrap.outerHTML = _formFilterRowHtml();
  filterFormulations();
}

// Nothing on file yet: the ways to start, where the list would be (dogfood 20 Dec, round 13). Filters that hide
// everything keep their own line.
function _formEmptyHtml() {
  const none = !(db.formulations || []).some(f => f && !f.deletedAt);
  const acts = none ? `<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:12px"><button type="button" class="btn btn-primary btn-sm" onclick="openFormulationModal()">+ Formula</button><button type="button" class="btn btn-secondary btn-sm" onclick="openPasteRecipesModal()">Paste from Excel</button><button type="button" class="btn btn-secondary btn-sm" onclick="openFormulaExamplesPicker()">Start from an example</button></div>` : '';
  return `<div style="text-align:center;padding:32px;color:var(--text-muted);font-size:13px">${flNoMatchMsg('formulas', 'formulations')}${acts}</div>`;
}
function renderFormulations() {
  _clearFormCountsMemo();   // rebuild sample/batch/project indexes fresh for this render
  // A view asked for in the nav params (the AI's open_list, a hand-off) is applied and saved once; the toggle itself
  // redraws in place (setXViewMode), so Back never replays a view.
  if (_currentParams?.viewMode) {
    _formViewMode = _currentParams.viewMode;
    saveViewPref('formlab_form_view_mode', _formViewMode);
    // Applied once (an asked-for view: the AI's open_list, a hand-off), then dropped from the page's params, so its
    // history entry never carries a view to replay on Back (Jun, 30 Oct).
    const { viewMode: _vmDone, ...rest } = _currentParams; _currentParams = rest;
  }
  _updateFormHeaderCount(db.formulations.length);   // page title carries the count now
  document.getElementById('topbar-actions').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.37be09e75f", { defaultValue: "<button class=\"btn btn-secondary\" onclick=\"openFormulaExamplesPicker()\" title=\"Start from a typical formula\"><span class=\"ing-add-label\"><span class=\"fl-panels\" aria-hidden=\"true\"></span> </span>Examples</button> <button class=\"btn btn-secondary fl-viewer-ok\" id=\"formula-analyze-btn\" data-keep-selection onclick=\"toggleFormulaAnalysis()\"><img class=\"svg-icon\" src=\"icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e\" alt=\"\"> Analyze</button> <button class=\"btn btn-secondary\" id=\"formula-ds-btn\" data-of=\"always\" onclick=\"asmOpenDesignSpace(null,'formulations')\" title=\"Map your formulas in composition space, find untested gaps and send one to the DOE generator.\"><img class=\"svg-icon\" src=\"icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f\" alt=\"\"> Design Space</button> {{p0}} {{p1}} {{p2}} <button class=\"btn btn-primary\" data-tour=\"formulas.new\" onclick=\"openFormulationModal()\" title=\"New Formula\" aria-label=\"New Formula\">+<span class=\"ing-add-label\"> Formula</span></button>", p0: typeof lsExportMenuHtml === 'function' ? lsExportMenuHtml({ tableId: 'form-table', csvFilename: 'formulations', pdfOnclick: 'printFormulationsView()', btnClass: 'btn btn-secondary', wrapClass: 'form-list-export',
      importTitle: 'Bring formulas in from Excel, or take the current view out (CSV, Excel, PDF)',
      importItems: `
        <button onclick="_closeAllCardKebabs();openPasteRecipesModal()">${ICON.upload} Paste recipes from Excel…</button>
        <button onclick="_closeAllCardKebabs();openPasteResultsModal()">${ICON.upload} Paste results from Excel…</button>` }) : '', p1: typeof flPasteBtnHtml === 'function' ? flPasteBtnHtml('formulation', 'formula') : '', p2: typeof flPackagesListBtnHtml === 'function' ? flPackagesListBtnHtml() : '' }) : (`
    <button class="btn btn-secondary" onclick="openFormulaExamplesPicker()" title="Start from a typical formula"><span class="ing-add-label"><span class="fl-panels" aria-hidden="true"></span> </span>Examples</button>
    <button class="btn btn-secondary fl-viewer-ok" id="formula-analyze-btn" data-keep-selection onclick="toggleFormulaAnalysis()"><img class="svg-icon" src="icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e" alt=""> Analyze</button>
    <button class="btn btn-secondary" id="formula-ds-btn" data-of="always" onclick="asmOpenDesignSpace(null,'formulations')" title="Map your formulas in composition space, find untested gaps and send one to the DOE generator."><img class="svg-icon" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt=""> Design Space</button>
    ${typeof lsExportMenuHtml === 'function' ? lsExportMenuHtml({ tableId: 'form-table', csvFilename: 'formulations', pdfOnclick: 'printFormulationsView()', btnClass: 'btn btn-secondary', wrapClass: 'form-list-export',
      importTitle: 'Bring formulas in from Excel, or take the current view out (CSV, Excel, PDF)',
      importItems: `
        <button onclick="_closeAllCardKebabs();openPasteRecipesModal()">${ICON.upload} Paste recipes from Excel…</button>
        <button onclick="_closeAllCardKebabs();openPasteResultsModal()">${ICON.upload} Paste results from Excel…</button>` }) : ''}
    ${typeof flPasteBtnHtml === 'function' ? flPasteBtnHtml('formulation', 'formula') : ''}
    ${typeof flPackagesListBtnHtml === 'function' ? flPackagesListBtnHtml() : ''}
    <button class="btn btn-primary" data-tour="formulas.new" onclick="openFormulationModal()" title="New Formula" aria-label="New Formula">+<span class="ing-add-label"> Formula</span></button>`));

  const activeCount = _formActiveFilterCount();
  const viewToggle = lsViewToggleHtml(_formViewMode, 'setFormViewMode', [['columns', 'Columns']]);
  const groupSelector = _formViewMode === 'group'
    ? `<span class="ing-group-ctl">${lsGroupFieldHtml(_FORM_GROUP_OPTIONS, _formGroupField, 'setFormGroupField', 'Grouped by: ')}${lsGroupColSortHtml(_formGroupColumnSort, 'setFormGroupColumnSort')}</span>`
    : '';
  const _initialSorted = _sortFormulations(db.formulations);
  _formLastList = _initialSorted;
  document.getElementById('content').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.43c7c33a0f", { defaultValue: "<!-- data-keep-selection: the panel CONSUMES the form-list selection (mirrored into _fCompareIds), so clicks on its header buttons / picker must NOT trip the \"cancel transient selection\" delegate in list-shell.js — that would call bulkClearAll('form-tbody') and, via the registered hook, wipe _fCompareIds. --> <div id=\"formula-analysis-panel\" data-keep-selection style=\"display:none\"></div> <div class=\"card list-card\" id=\"form-table-card\"> <div class=\"card-header\"> <div class=\"ing-toolbar\" style=\"display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;flex:1\"> <span class=\"ing-search-wrap\"><input id=\"form-search\" type=\"text\" placeholder=\"{{p0}}\" oninput=\"flFilterDebounced('form', filterFormulations)\" title=\"Search, or a query: status == Active AND cost &lt; 5. Fields: name, uid, status, type, cost, test results.\" /><button type=\"button\" class=\"ing-search-clear\" onclick=\"_sfClear('form-search')\" title=\"Clear search\" aria-label=\"Clear search\">✕</button><button type=\"button\" class=\"ing-search-info\" aria-label=\"Search and filter help\" data-help=\"<strong>Search &amp; filter</strong><div style='margin-top:4px'>Filter by name / UID, or query by test results &amp; properties.</div><div style='margin-top:8px'><b>Try:</b></div><div>• Opacity_max &gt;= 0.97 AND Viscosity &gt;= 95</div><div>• Scrub_resistance_max &gt;= 700</div><div>• status == Approved AND cost &lt; 5</div><div>• stability == short (projected shelf life under target)</div><div style='margin-top:8px;opacity:.8'>Each parameter is a field (latest reading) + _mean/_min/_max/_n. Also: name, project, status, type, family, owner, cost, shelfLife, stability (short / marginal / meets), projectedShelfLife, samples, batches, ingredients. Operators: &gt; &lt; &gt;= &lt;= == != AND OR NOT contains</div>\" onmouseenter=\"_ingSearchInfoEnter(this)\" onmouseleave=\"_ingSearchInfoHide()\" onclick=\"_ingSearchInfoToggle(this)\"><span class=\"fl-info\" aria-hidden=\"true\" style=\"width:15px;height:15px\"></span></button></span> {{p1}} <button id=\"form-fav-toggle\" type=\"button\" class=\"btn btn-secondary btn-sm{{p2}}\" onclick=\"toggleFormFavOnly()\" title=\"Show only favorited formulas\">{{p3}} Favorites</button> {{p4}} <button id=\"form-filter-toggle\" class=\"btn btn-secondary btn-sm ing-filter-btn\" onclick=\"toggleFormFilterRow()\" title=\"Show filters\" aria-label=\"Filter\">{{p5}}{{p6}}</button> {{p7}} </div> </div> <div id=\"form-search-status\" style=\"display:none\"></div> <div id=\"bulk-bar-form-tbody-wrap\" style=\"display:{{p8}}\">{{p9}}</div> <div id=\"bulk-bar-form-visual-wrap\" style=\"display:{{p10}}\">{{p11}}</div> <div id=\"form-table-region\" style=\"display:{{p12}}\">{{p13}}</div> <div id=\"form-visual-region\" style=\"display:{{p14}}\">{{p15}}</div> </div>", p0: _formViewMode === 'columns' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.530f8bd678", { defaultValue: "Search formulas — or type any UID / name to reveal it" }) : ('Search formulas — or type any UID / name to reveal it')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.1dbd139b63", { defaultValue: "Search & filter" }) : ('Search & filter')), p1: groupSelector, p2: _formFavOnly ? ' btn-active' : '', p3: _formFavOnly ? '★' : '☆', p4: viewToggle, p5: ICON.funnel, p6: activeCount ? ` <span class="ing-filter-badge">${activeCount}</span>` : '', p7: _formulationsToolbarHtml(), p8: _formViewMode==='table'?'':'none', p9: _formBulkBarHtml('form-tbody'), p10: _formViewMode!=='table'?'':'none', p11: _formBulkBarHtml('form-visual-region'), p12: _formViewMode==='table'?'':'none', p13: _renderFormTableHtml(_initialSorted), p14: _formViewMode==='table'?'none':'', p15: _formViewMode==='table'?'':_renderFormVisualContent(_initialSorted) }) : (`
    <!-- data-keep-selection: the panel CONSUMES the form-list selection (mirrored into
         _fCompareIds), so clicks on its header buttons / picker must NOT trip the
         "cancel transient selection" delegate in list-shell.js — that would call
         bulkClearAll('form-tbody') and, via the registered hook, wipe _fCompareIds. -->
    <div id="formula-analysis-panel" data-keep-selection style="display:none"></div>
    <div class="card list-card" id="form-table-card">
      <div class="card-header">
        <div class="ing-toolbar" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;flex:1">
          <span class="ing-search-wrap"><input id="form-search" type="text" placeholder="${_formViewMode === 'columns' ? 'Search formulas — or type any UID / name to reveal it' : 'Search & filter'}" oninput="flFilterDebounced('form', filterFormulations)" title="Search, or a query: status == Active AND cost &lt; 5. Fields: name, uid, status, type, cost, test results." /><button type="button" class="ing-search-clear" onclick="_sfClear('form-search')" title="Clear search" aria-label="Clear search">✕</button><button type="button" class="ing-search-info" aria-label="Search and filter help" data-help="<strong>Search &amp; filter</strong><div style='margin-top:4px'>Filter by name / UID, or query by test results &amp; properties.</div><div style='margin-top:8px'><b>Try:</b></div><div>• Opacity_max &gt;= 0.97 AND Viscosity &gt;= 95</div><div>• Scrub_resistance_max &gt;= 700</div><div>• status == Approved AND cost &lt; 5</div><div>• stability == short (projected shelf life under target)</div><div style='margin-top:8px;opacity:.8'>Each parameter is a field (latest reading) + _mean/_min/_max/_n. Also: name, project, status, type, family, owner, cost, shelfLife, stability (short / marginal / meets), projectedShelfLife, samples, batches, ingredients. Operators: &gt; &lt; &gt;= &lt;= == != AND OR NOT contains</div>" onmouseenter="_ingSearchInfoEnter(this)" onmouseleave="_ingSearchInfoHide()" onclick="_ingSearchInfoToggle(this)"><span class="fl-info" aria-hidden="true" style="width:15px;height:15px"></span></button></span>
          ${groupSelector}
          <button id="form-fav-toggle" type="button" class="btn btn-secondary btn-sm${_formFavOnly ? ' btn-active' : ''}" onclick="toggleFormFavOnly()" title="Show only favorited formulas">${_formFavOnly ? '★' : '☆'} Favorites</button>
          ${viewToggle}
          <button id="form-filter-toggle" class="btn btn-secondary btn-sm ing-filter-btn" onclick="toggleFormFilterRow()" title="Show filters" aria-label="Filter">${ICON.funnel}${activeCount ? ` <span class="ing-filter-badge">${activeCount}</span>` : ''}</button>
          ${_formulationsToolbarHtml()}
        </div>
      </div>
      <div id="form-search-status" style="display:none"></div>
      <div id="bulk-bar-form-tbody-wrap" style="display:${_formViewMode==='table'?'':'none'}">${_formBulkBarHtml('form-tbody')}</div>
      <div id="bulk-bar-form-visual-wrap" style="display:${_formViewMode!=='table'?'':'none'}">${_formBulkBarHtml('form-visual-region')}</div>
      <div id="form-table-region" style="display:${_formViewMode==='table'?'':'none'}">${_renderFormTableHtml(_initialSorted)}</div>
      <div id="form-visual-region" style="display:${_formViewMode==='table'?'none':''}">${_formViewMode==='table'?'':_renderFormVisualContent(_initialSorted)}</div>
    </div>
  `));
  // Restore persistent search + chip filter state so navigating away
  // and back doesn't reset the visible rows.
  const _searchInput = document.getElementById('form-search');
  if (_searchInput && _formSearchQuery) _searchInput.value = _formSearchQuery;
  if (_formSearchQuery || _formActiveFilterCount() || _formFavOnly) filterFormulations();

  requestAnimationFrame(() => { applyColConfig('form-table','formulations'); _stripeFormRows(); _formSyncSelectAll(); if (typeof _bulkSyncRowSel === 'function') _bulkSyncRowSel(document.getElementById('form-tbody')); _bulkUpdateBar(_formBulkRegion()); });

  // Restore the Analysis panel if the user had it open before
  // navigating away. _fAnalysisOpen is module-level state that
  // survives navigation, but the freshly-rendered #formula-analysis-
  // panel always starts as display:none. Without this, back-navigation
  // from DOE Matrix (or anywhere else) would drop the user back at
  // the formulas table with the Analysis panel inexplicably closed —
  // losing their compare picks + analysis setup behind a click.
  if (_fAnalysisOpen) {
    // Restoring the panel on render is not a user open/close, so it must not
    // clear the "opened from another view" tag (_setAnalysisOpen does); a
    // hand-off from Stability / Compare Results relies on it for Back.
    requestAnimationFrame(() => { const from = window._fAnalysisFromOverlay; _setAnalysisOpen(true); window._fAnalysisFromOverlay = from; });
  }
}

function _formulationsToolbarHtml() {
  const colsView = (_formViewMode === 'cards' || _formViewMode === 'group') ? 'formulations-cards' : 'formulations';
  const colsLabel = (_formViewMode === 'cards' || _formViewMode === 'group') ? 'Card fields' : 'Columns';
  // Columns mode: same cogwheel slot, but it configures the preview card + depth.
  const fieldsBtn = `<span class="ing-cols-btn">${_formViewMode === 'columns' ? _pcColsBtnHtml() : colsBtn(colsView, colsLabel, true)}</span>`;
  return lsListToolbarHtml({
    view: 'formulations',
    tableId: 'form-table',
    csvFilename: 'formulations',
    pdfOnclick: 'printFormulationsView()',
    fieldsBtn,           // cogwheel, right of Sort
    exportMenu: false,   // Export ▾ now lives in the top action bar (next to Analyze)
    compact: true,
  });
}

function _renderFormTableHtml(list) {
  return `<div class="table-wrap">
    <table id="form-table">
      <thead>
        <tr>
          <th class="bulk-check-col"><input type="checkbox" class="bulk-all-cb" title="Select all" onchange="formSelectAll(this)" /></th>
          ${thSort('formulations','uid','ID')}
          ${thSort('formulations','projectName','Project')}
          ${thSort('formulations','name','Name')}
          ${thSort('formulations','version','Version')}
          ${thSort('formulations','type','Type')}
          ${thSort('formulations','family','Family')}
          ${thSort('formulations','status','Status')}
          ${_ingColHeader()}
          ${thSort('formulations','stepCount','Steps')}
          ${thSort('formulations','sampleCount','Samples')}
          ${thSort('formulations','batchCount','Batches')}
          ${thSort('formulations','cost','Total Cost')}
          ${thSort('formulations','updatedAt','Updated')}
          ${thSort('formulations','lastTested','Last tested')}
          ${thSort('formulations','application','Application')}
          ${thSort('formulations','owner','Owner')}
          ${thSort('formulations','regulatoryCategory','Reg. Category')}
          ${thSort('formulations','shelfLifeMonths','Shelf Life')}
          <th data-col="actions" style="text-align:right">Actions</th>
        </tr>
      </thead>
      <tbody id="form-tbody">${renderFormulationRows(list)}</tbody>
    </table>
  </div>`;
}

// The bulk bar, once per container. Every action resolves the ACTIVE region at
// click time (_formBulkRegion) so the same markup serves table and cards/group.
function _formBulkBarHtml(region) {
  return `<div id="bulk-bar-${region}" class="bulk-bar">
          <span class="bulk-count"></span>
          <div class="bulk-bar-actions">
            <button class="btn btn-primary fl-viewer-ok btn-sm" onclick="formBulkAnalyze()"><img class="svg-icon" src="icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e" alt="" style="filter:brightness(0)invert(1)"> Analyze Selected</button>
            ${bulkMoreMenuHtml([
              { icon: '<span class="fl-ar fl-ar-ne" aria-hidden="true"></span>', label: 'Send to DOE', onclick: "asmSendSelectionToDoe('formulation', getBulkSelected(_formBulkRegion()))" },
              { icon: '+', label: 'Make batches…', onclick: "bulkMakeBatches()" },
              { icon: '⇲', label: 'Set status', onclick: "bulkSetFormulationsStatus()" },
              { icon: '▣', label: 'Move to project…', onclick: "bulkMoveFormulasToProject()" },
              { icon: '⏱', label: 'Set shelf life…', onclick: "bulkSetFormulasShelfLife()" },
              { icon: (typeof ICON!=='undefined'?ICON.dup:''), label: 'Share as file', onclick: "flExportSelected('formulation', _formBulkRegion())" },
            ])}
            <button class="btn btn-danger btn-sm" onclick="bulkDeleteFormulas()" title="Move the selected formulas to Trash (restorable)."><span class="fl-cross" aria-hidden="true"></span> Delete<span class="bulk-del-word"> Selected</span></button>
          </div>
          <button class="bulk-clear-x" onclick="bulkClearAll('${region}')" title="Clear selection" aria-label="Clear selection">✕</button>
        </div>`;
}

function _renderFormVisualContent(list) {
  if (_formViewMode === 'cards') return _renderFormCardsHtml(list);
  if (_formViewMode === 'group') return _renderFormGroupsHtml(list, _formGroupField);
  if (_formViewMode === 'columns' && typeof _renderFormColumnsHtml === 'function') return _renderFormColumnsHtml(list);
  return '';
}

function _renderFormCardsHtml(list) {
  if (!list.length) return _formEmptyHtml();
  const hidden = flColHidden('formulations-cards');
  return `<div class="ing-card-grid"${_formCardsPerRow ? ` style="grid-template-columns:repeat(${_formCardsPerRow},minmax(0,1fr))"` : ''}>${list.map(f => _renderFormCardHtml(f, hidden)).join('')}</div>`;
}

function _renderFormCardHtml(f, hidden) {
  hidden = hidden || flColHidden('formulations-cards');
  const show = k => !hidden.has(k);
  const _fc = _formCounts();
  const proj = _fc.projById.get(f.projectId);
  const ingCount = (f.composition || []).length;
  const stepCount = (f.steps || []).length;
  const sampleCount = _fc.sampleCount.get(f.id) || 0;
  const summary = (typeof computeFormulationCost === 'function') ? computeFormulationCost(f, undefined, flCostBasisFor(f)) : null;
  const costStr = summary && summary.basisOk && summary.perBasis > 0
    ? `${formatMoney(summary.perBasis, summary.currency)} / ${flCostBasisFor(f)}`
    : '';
  const safeName = escJsAttr(f.name);
  return `<div class="ing-card" data-row-id="${f.id}" onclick="navigate('formulation-detail','${f.id}')">
      <label class="card-select" onclick="event.stopPropagation()" title="Select for bulk actions"><input type="checkbox" class="bulk-row-cb" value="${f.id}"${_fCompareIds.includes(f.id)?' checked':''} onclick="event.stopPropagation()" onchange="bulkCbChange('form-visual-region')"></label>
    <div class="card-kebab-wrap" onclick="event.stopPropagation()">
      <button class="card-kebab" onclick="event.stopPropagation();_toggleCardKebab(this)" title="More actions" aria-label="More actions">⋮</button>
      <div class="card-kebab-menu">
        <button onclick="event.stopPropagation();_closeCardKebab(this);openFormulationModal('${f.id}')">${ICON.edit} Edit</button>
        <button onclick="event.stopPropagation();_closeCardKebab(this);duplicateFormulationUI('${f.id}')">${ICON.dup} Duplicate</button>
        ${typeof flCopyMenuItemHtml === 'function' ? flCopyMenuItemHtml('formulation', f.id) : ''}
        <button class="danger" onclick="event.stopPropagation();_closeCardKebab(this);confirmDelete('formulation','${f.id}','${safeName}',event)">✕ Delete</button>
      </div>
    </div>
    <div class="ing-card-body" style="padding:12px">
      <!-- Full-width name, at most three lines (rest on hover); the ID on its own line, as on Batch cards. -->
      <div class="fl-card-name" style="font-weight:600;font-size:14px;line-height:1.25;color:var(--text);word-break:break-word" data-tip-cropped data-tip="${esc(f.name)}"><span onclick="event.stopPropagation()" style="margin-right:4px">${favStarHtml('formulation', f.id)}</span>${esc(f.name)}${flNameLockHtml(proj, show('projectName'))}</div>
      ${show('projectName') && proj ? `<div style="font-size:11.5px;color:var(--dk-violet-fg, #7e22ce);margin-top:2px">▣ ${esc(proj.name)}${flProjLockHtml(proj)}</div>` : (show('projectName') && f.projectId && flTrashEntryFor('project', f.projectId) ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:2px">▣ ${esc(flMissingRefText('project', f.projectId))}</div>` : '')}
      ${show('uid') ? `<div style="margin-top:4px;min-width:0"><span style="font-family:monospace;font-size:10.5px;color:var(--text-muted);white-space:nowrap;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:1px 6px;display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;vertical-align:middle">${esc(f.uid || '')}</span></div>` : ''}
      <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:6px">
        ${show('status') ? statusBadge(f.status) + (typeof flReviewBadgeHtml === 'function' ? flReviewBadgeHtml('formulation', f) : '') : ''}
        ${show('type') && f.type ? `<span class="badge badge-purple fl-val">${esc(f.type)}</span>` : ''}
        ${show('version') && f.version ? `<span class="badge badge-gray fl-val">v${esc(f.version)}</span>` : ''}
        ${show('regulatoryCategory') && f.regulatoryCategory ? `<span class="badge badge-gray fl-val" title="Regulatory category">${esc(f.regulatoryCategory)}</span>` : ''}
        ${show('shelfLifeMonths') && f.shelfLifeMonths != null && f.shelfLifeMonths !== '' && isFinite(parseFloat(f.shelfLifeMonths)) ? `<span class="badge badge-gray" title="Shelf life">${esc(String(+parseFloat(f.shelfLifeMonths)))} mo</span>` : ''}
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;font-size:11.5px;color:var(--text-muted)">
        ${show('ingCount') ? `<span title="Ingredients"><img class="emoji-icon-sm" src="icns-svg/menu-bar/ingredients.svg?v=fd92e9fb15" alt="" style="opacity:.5"> ${ingCount}</span>` : ''}
        ${show('stepCount') ? `<span title="Procedure steps"><img class="emoji-icon-sm" src="icns-svg/menu-bar/step-presets.svg?v=829dbf71ca" alt="" style="opacity:.5"> ${stepCount}</span>` : ''}
        ${show('sampleCount') ? `<span title="Samples"><img class="emoji-icon-sm" src="icns-svg/menu-bar/samples.svg?v=1159df3feb" alt="" style="opacity:.5"> ${sampleCount}</span>` : ''}
      </div>
      ${(show('application') && f.application) || (show('owner') && f.owner) ? `<div style="margin-top:6px;font-size:11px;color:var(--text-muted);line-height:1.4">
        ${show('application') && f.application ? `<div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="Application: ${esc(f.application)}">${esc(f.application)}</div>` : ''}
        ${show('owner') && f.owner ? `<div title="Owner">Owner: ${esc(f.owner)}</div>` : ''}
      </div>` : ''}
      ${(show('cost') && costStr) || show('updatedAt') ? `<div style="display:flex;justify-content:space-between;align-items:flex-end;margin-top:8px;font-size:11.5px">
        <div style="color:var(--text-muted)">${show('updatedAt') ? 'Updated ' + shortDate(f.updatedAt) : ''}</div>
        <div style="font-weight:600;color:var(--text)">${show('cost') ? costStr : ''}</div>
      </div>` : ''}
      <div class="card-select-gutter" aria-hidden="true"></div>
    </div>
  </div>`;
}

function _renderFormGroupsHtml(list, field) {
  if (!list.length) return _formEmptyHtml();
  // Resolve the grouping key for each formula (projectName needs a lookup).
  const keyFor = f => {
    if (field === 'projectName') {
      const p = db.projects.find(x => x.id === f.projectId);
      return p ? p.name : '';
    }
    return (f[field] || '').toString().trim();
  };
  const groups = new Map();
  for (const f of list) {
    const key = keyFor(f).trim() || 'Unspecified';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(f);
  }
  let sortedKeys = [...groups.keys()];
  const mode = _formGroupColumnSort || 'auto';
  if (mode === 'az') sortedKeys.sort((a, b) => a.localeCompare(b));
  else if (mode === 'za') sortedKeys.sort((a, b) => b.localeCompare(a));
  else if (mode === 'count-desc') sortedKeys.sort((a, b) => groups.get(b).length - groups.get(a).length || a.localeCompare(b));
  else if (mode === 'count-asc')  sortedKeys.sort((a, b) => groups.get(a).length - groups.get(b).length || a.localeCompare(b));
  const unspecIdx = sortedKeys.indexOf('Unspecified');
  if (unspecIdx >= 0) { sortedKeys.splice(unspecIdx, 1); sortedKeys.push('Unspecified'); }
  const fieldLabel = _FORM_GROUP_OPTIONS.find(o => o.value === field)?.label || field;
  const hidden = flColHidden('formulations-cards');
  return `<div class="ing-group-board"${_formGroupsPerRow ? ` style="grid-template-columns:repeat(${_formGroupsPerRow},minmax(0,1fr))"` : ''}>
    ${sortedKeys.map(key => `
      <div class="ing-group-col" data-fl-group>
        <div class="ing-group-head" style="display:flex;align-items:flex-end;gap:8px">
          <div style="flex:1;min-width:0">
            <div style="font-size:11px;letter-spacing:normal;color:rgba(255,255,255,0.7);font-weight:600">${esc(fieldLabel)}</div>
            <div style="font-weight:600;font-size:13.5px;margin-top:2px;color:#fff">${esc(key)}</div>
            <div style="font-size:11px;color:rgba(255,255,255,0.7);margin-top:2px">${groups.get(key).length} formula${groups.get(key).length===1?'':'s'}</div>
          </div>
          <label class="fl-group-all" title="Select all in this group for bulk actions" onclick="event.stopPropagation()"><input type="checkbox" class="fl-group-all-cb" onclick="event.stopPropagation();flGroupSelectToggle(this,'form-visual-region')"></label>
        </div>
        <div class="ing-group-list">
          ${groups.get(key).map(f => _renderFormGroupCardHtml(f, hidden)).join('')}
        </div>
      </div>
    `).join('')}
  </div>`;
}

function _renderFormGroupCardHtml(f, hidden) {
  hidden = hidden || flColHidden('formulations-cards');
  const show = k => !hidden.has(k);
  const _fc = _formCounts();
  const proj = _fc.projById.get(f.projectId);
  const ingCount = (f.composition || []).length;
  const stepCount = (f.steps || []).length;
  const sampleCount = _fc.sampleCount.get(f.id) || 0;
  const summary = (typeof computeFormulationCost === 'function') ? computeFormulationCost(f, undefined, flCostBasisFor(f)) : null;
  const costStr = summary && summary.basisOk && summary.perBasis > 0
    ? `${formatMoney(summary.perBasis, summary.currency)} / ${flCostBasisFor(f)}`
    : '';
  const safeName = escJsAttr(f.name);
  return `<div class="ing-group-card" data-row-id="${f.id}" onclick="navigate('formulation-detail','${f.id}')">
      <label class="card-select" onclick="event.stopPropagation()" title="Select for bulk actions"><input type="checkbox" class="bulk-row-cb" value="${f.id}"${_fCompareIds.includes(f.id)?' checked':''} onclick="event.stopPropagation()" onchange="bulkCbChange('form-visual-region')"></label>
    <div class="card-kebab-wrap" onclick="event.stopPropagation()">
      <button class="card-kebab" onclick="event.stopPropagation();_toggleCardKebab(this)" title="More actions" aria-label="More actions">⋮</button>
      <div class="card-kebab-menu">
        <button onclick="event.stopPropagation();_closeCardKebab(this);openFormulationModal('${f.id}')">${ICON.edit} Edit</button>
        <button onclick="event.stopPropagation();_closeCardKebab(this);duplicateFormulationUI('${f.id}')">${ICON.dup} Duplicate</button>
        ${typeof flCopyMenuItemHtml === 'function' ? flCopyMenuItemHtml('formulation', f.id) : ''}
        <button class="danger" onclick="event.stopPropagation();_closeCardKebab(this);confirmDelete('formulation','${f.id}','${safeName}',event)">✕ Delete</button>
      </div>
    </div>
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px">
      <div style="min-width:0;flex:1">
        <div style="font-weight:500;font-size:13px;color:var(--text);word-break:break-word">${esc(f.name)}${flNameLockHtml(proj, show('projectName'))}</div>
        ${show('projectName') && proj ? `<div style="font-size:11px;color:var(--dk-violet-fg, #7e22ce);margin-top:1px">▣ ${esc(proj.name)}${flProjLockHtml(proj)}</div>` : (show('projectName') && f.projectId && flTrashEntryFor('project', f.projectId) ? `<div style="font-size:11px;color:var(--text-muted);margin-top:1px">▣ ${esc(flMissingRefText('project', f.projectId))}</div>` : '')}
      </div>
      ${show('uid') ? `<span style="font-family:monospace;font-size:10px;color:var(--text-muted);white-space:nowrap">${esc(f.uid || '')}</span>` : ''}
    </div>
    ${(show('status') || (show('type') && f.type) || (show('version') && f.version)) ? `<div style="display:flex;flex-wrap:wrap;gap:3px;margin-top:4px">
      ${show('status') ? statusBadge(f.status) + (typeof flReviewBadgeHtml === 'function' ? flReviewBadgeHtml('formulation', f) : '') : ''}
      ${show('type') && f.type ? `<span class="badge badge-purple fl-val" style="font-size:10px">${esc(f.type)}</span>` : ''}
      ${show('version') && f.version ? `<span class="badge badge-gray fl-val" style="font-size:10px">v${esc(f.version)}</span>` : ''}
    </div>` : ''}
    ${(show('ingCount') || show('stepCount') || show('sampleCount')) ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px;font-size:11px;color:var(--text-muted)">
      ${show('ingCount') ? `<span><img class="emoji-icon-sm" src="icns-svg/menu-bar/ingredients.svg?v=fd92e9fb15" alt="" style="opacity:.5"> ${ingCount}</span>` : ''}
      ${show('stepCount') ? `<span><img class="emoji-icon-sm" src="icns-svg/menu-bar/step-presets.svg?v=829dbf71ca" alt="" style="opacity:.5"> ${stepCount}</span>` : ''}
      ${show('sampleCount') ? `<span><img class="emoji-icon-sm" src="icns-svg/menu-bar/samples.svg?v=1159df3feb" alt="" style="opacity:.5"> ${sampleCount}</span>` : ''}
    </div>` : ''}
    ${show('lastTested') ? `<div style="margin-top:4px;font-size:11px;color:var(--text-muted)">Last tested ${flLastTestedHtml(flLastTestedIndex().formula.get(f.id))}</div>` : ''}
    ${show('cost') && costStr ? `<div style="margin-top:4px;font-size:11px;font-weight:600">${costStr}</div>` : ''}
      <div class="card-select-gutter" aria-hidden="true"></div>
  </div>`;
}

function printFormulationsView() {
  if (_formViewMode === 'table') return printTable('form-table', 'Formulas');
  const region = document.getElementById('form-visual-region');
  if (!region || !region.children.length) return printTable('form-table', 'Formulas');
  const count = _formViewMode === 'cards'
    ? region.querySelectorAll('.ing-card').length
    : region.querySelectorAll('.ing-group-card').length;
  const extraMeta = _formViewMode === 'group'
    ? `grouped by ${_FORM_GROUP_OPTIONS.find(o => o.value === _formGroupField)?.label || _formGroupField}`
    : '';
  lsPrintViewWindow({ title: 'Formulas', regionHtml: region.innerHTML, mode: _formViewMode, count, extraMeta });
}

// Centralised sort so table, cards, and group renderers see the same row order.
function _sortFormulations(list) {
  return sortData(list, 'formulations', (f, col) => {
    if (col === 'ingCount') return (f.composition||[]).length;
    if (col === 'stepCount') return (f.steps||[]).length;
    if (col === 'sampleCount') return db.samples.filter(s => s.formulationId === f.id).length;
    if (col === 'batchCount') return db.batches.filter(b => b.formulationId === f.id).length;
    if (col === 'lastTested') return flLastTestedIndex().formula.get(f.id) || '';   // ascending: never tested, then the stalest
    if (col === 'family') return f.family || '';
    if (col === 'projectName') return db.projects.find(p => p.id === f.projectId)?.name || '';
    if (col === 'cost') {
      const s = (typeof computeFormulationCost === 'function') ? computeFormulationCost(f) : null;
      return s?.perBasis ?? s?.perKg ?? -1;     // missing <span class="fl-ar fl-ar-e"></span> sorts to bottom on asc
    }
    return f[col] ?? '';
  });
}

// Per-render count indexes: build Map<formulationId, count> ONCE instead of a
// db.samples/db.batches .filter() per row/card. The old per-row filters made list
// render + sort O(formulas × (samples+batches)) — seconds at thousands of records.
// Memoized for one render; cleared at the top of renderFormulations / filterFormulations.
let _formCountsMemo = null;
function _clearFormCountsMemo() { _formCountsMemo = null; }
function _formCounts() {
  if (_formCountsMemo) return _formCountsMemo;
  const sampleCount = new Map(), batchCount = new Map();
  for (const s of (db.samples || [])) sampleCount.set(s.formulationId, (sampleCount.get(s.formulationId) || 0) + 1);
  for (const b of (db.batches || [])) batchCount.set(b.formulationId, (batchCount.get(b.formulationId) || 0) + 1);
  const projById = new Map((db.projects || []).map(p => [p.id, p]));
  _formCountsMemo = { sampleCount, batchCount, projById };
  return _formCountsMemo;
}

function renderFormulationRows(list) {
  if (!list.length) return `<tr class="empty-row"><td colspan="20">${_formEmptyHtml()}</td></tr>`;
  const { sampleCount, batchCount, projById } = _formCounts();
  const maxIng = Math.max(0, ...list.map(f => (f.composition||[]).length));
  const maxStep = Math.max(0, ...list.map(f => (f.steps||[]).length));
  const maxSamp = Math.max(0, ...list.map(f => sampleCount.get(f.id) || 0));
  const maxBatch = Math.max(0, ...list.map(f => batchCount.get(f.id) || 0));
  return list.map(f => {
    const sCount = sampleCount.get(f.id) || 0;
    const bCount = batchCount.get(f.id) || 0;
    const proj = projById.get(f.projectId);
    const basisUnit = flCostBasisFor(f);
    const summary = (typeof computeFormulationCost === 'function') ? computeFormulationCost(f, undefined, basisUnit) : null;
    let costCell;
    if (!summary) {
      costCell = '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
    } else if (summary.basisOk && summary.perBasis != null && summary.perBasis > 0) {
      const valStr = `${formatMoney(summary.perBasis, summary.currency)} / ${basisUnit}`;
      const warn = summary.missing.length
        ? `<div style="font-size:10px;color:var(--dk-amber-fg, #d97706);margin-top:1px" title="${esc(summary.missing.map(m => (m.ingredient?.name || m.subFormula?.name || '(deleted)') + ': ' + m.reason).join('; '))}"><span class="fl-warn" aria-hidden="true"></span> ${summary.missing.length} unpriced</div>`
        : '';
      costCell = `<span style="font-weight:500" title="Computed from current ingredient prices and overrides">${valStr}</span>${warn}`;
    } else {
      const reason = summary.missing.length ? summary.missing.length + ' unpriced' : 'no priced ingredients';
      costCell = `<a style="color:var(--dk-faint, #94a3b8);cursor:pointer;font-size:11px" onclick="navigate('formulation-detail','${f.id}')" data-formula-popover-id="${f.id}" title="Open formula to set ingredient prices or overrides">— (${reason})</a>`;
    }
    return `<tr id="form-row-${f.id}" data-row-id="${f.id}">
      <td class="bulk-check-col"><input type="checkbox" class="bulk-row-cb" value="${f.id}" ${_fCompareIds.includes(f.id)?'checked':''} onchange="formRowCbChange('${f.id}',this.checked)" /></td>
      <td><a style="cursor:pointer;font-family:monospace;font-size:12px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:2px 7px;color:var(--primary);text-decoration:none" onclick="navigate('formulation-detail','${f.id}')" data-formula-popover-id="${f.id}">${esc(f.uid||'—')}</a>${flNameLockHtml(proj, flRowLockSpot('formulations') !== 'id')}</td>
      <td>${proj ? `<a class="proj-chip" onclick="event.stopPropagation();navigate('project-detail','${proj.id}')"><span data-export-skip aria-hidden="true">▣</span> ${esc(proj.name)}${flProjLockHtml(proj)}</a>` : (f.projectId && flTrashEntryFor('project', f.projectId) ? `<span style="color:var(--text-muted)">${esc(flMissingRefText('project', f.projectId))}</span>` : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>')}</td>
      <td><span onclick="event.stopPropagation()" style="margin-right:5px">${favStarHtml('formulation', f.id)}</span>${flNameLockHtml(proj, flRowLockSpot('formulations') !== 'name', true)}<a style="color:var(--primary);cursor:pointer;font-weight:500" onclick="navigate('formulation-detail','${f.id}')" data-formula-popover-id="${f.id}">${esc(f.name)}</a></td>
      <td>${esc(f.version || '—')}</td>
      <td>${f.type ? `<span class="badge badge-purple fl-val">${esc(f.type)}</span>` : '—'}</td>
      <td style="max-width:160px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(f.family||'')}">${f.family ? esc(f.family) : '—'}</td>
      <td>${statusBadge(f.status)}${typeof flReviewBadgeHtml === 'function' ? flReviewBadgeHtml('formulation', f) : ''}</td>
      <td data-print-value="${(f.composition || []).length}" data-export-value="${esc(_ingExportText(f))}">${_ingCell(f, maxIng)}</td>
      <td>${miniBar((f.steps||[]).length, maxStep, '#fcd34d')}</td>
      <td>${miniBar(sCount, maxSamp, '#86efac')}</td>
      <td>${miniBar(bCount, maxBatch, '#93c5fd')}</td>
      <td data-col="cost" style="white-space:nowrap">${costCell}</td>
      <td>${shortDate(f.updatedAt)}</td>
      <td data-col="lastTested">${flLastTestedHtml(flLastTestedIndex().formula.get(f.id))}</td>
      <td data-col="application" style="max-width:180px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(f.application||'')}">${f.application ? esc(f.application) : '—'}</td>
      <td data-col="owner">${f.owner ? esc(f.owner) : '—'}</td>
      <td data-col="regulatoryCategory">${f.regulatoryCategory ? esc(f.regulatoryCategory) : '—'}</td>
      <td data-col="shelfLifeMonths" style="white-space:nowrap">${(f.shelfLifeMonths != null && f.shelfLifeMonths !== '' && isFinite(parseFloat(f.shelfLifeMonths))) ? esc(String(+parseFloat(f.shelfLifeMonths))) + ' mo' : '—'}</td>
      <td data-col="actions" style="white-space:nowrap;text-align:right">${rowActionKebabHtml([
        { label: 'Edit', icon: ICON.edit, onclick: `openFormulationModal('${f.id}')` },
        { label: 'Duplicate', icon: ICON.dup, onclick: `duplicateFormulationUI('${f.id}')` },
        { label: 'Delete', icon: '<span class="fl-cross" aria-hidden="true"></span>', danger: true, onclick: `confirmDelete('formulation','${f.id}','${escJsAttr(f.name)}',event)` },
      ])}</td>
    </tr>`;
  }).join('');
}

// ---- Ingredients column helpers ----
function _ingColHeader() {
  // Mirror thSort() exactly so this column matches every other sortable header
  // (active-column bold + triangle indicator, multi-sort priority, shift+click),
  // then append the "Expand all" toggle. The old hand-rolled version destructured
  // getSortState() — which returns an ARRAY — as an object, so col/dir were always
  // undefined: the column never read as active (no bold) and always showed the
  // stale sort-none arrow.
  const keys = getSortState('formulations');
  const idx  = keys.findIndex(k => k.col === 'ingCount');
  const active = idx >= 0;
  const dir  = active ? keys[idx].dir : null;
  const priorityHtml = (active && keys.length > 1)
    ? `<sup style="font-size:9px;color:var(--primary);margin-left:1px">${idx + 1}</sup>` : '';
  const triSrc = dir === 'asc'
    ? 'icns-svg/arrows/triangle-up.svg?v=6c75f51066'
    : 'icns-svg/arrows/triangle-down.svg?v=75e481e59f';
  const indicator = active ? `<img class="th-sort-icon" src="${triSrc}" alt="">${priorityHtml}` : '';
  const sortedStyle = active ? 'color:var(--text);font-weight:700;' : '';
  const allIcon = _fIngAllExpanded ? '<span class="fl-tri fl-tri-down"></span>' : '<span class="fl-tri fl-tri-right"></span>';
  const title = 'Shift+click adds a secondary sort';
  return `<th data-col="ingCount" style="cursor:pointer;user-select:none;white-space:normal;overflow-wrap:break-word;${sortedStyle}" data-tip="${title}" onclick="toggleSort('formulations','ingCount',event.shiftKey)">Ingredients${indicator}<button id="ing-toggle-all-btn" onclick="event.stopPropagation();toggleAllIngDetails()" data-tip="${_fIngAllExpanded ? 'Collapse' : 'Expand'} all ingredient lists" style="margin-left:6px;background:none;border:1px solid var(--border);border-radius:4px;cursor:pointer;padding:1px 6px;font-size:10px;color:var(--text-muted);vertical-align:middle;line-height:1.6">${allIcon} All</button></th>`;
}

// The ingredient list for a CSV or Excel cell: "Water 82.08 wt%; Whey Protein 8 wt%".
function _ingExportText(f) {
  return (f.composition || []).map(c => {
    const src = c.formulationId ? (db.formulations || []).find(g => g.id === c.formulationId) : (db.ingredients || []).find(i => i.id === c.ingredientId);
    const amt = c.amount != null && c.amount !== '' ? ` ${c.amount} ${c.unit || 'wt%'}` : '';
    return ((src && src.name) || '?') + amt;
  }).join('; ');
}

function _ingCell(f, maxIng) {
  const comp = f.composition || [];
  const expanded = _fIngExpanded.has(f.id);
  const bar = miniBar(comp.length, maxIng, '#93c5fd');
  if (!comp.length) return bar;
  const rows = comp.map(c => {
    // Branch on row kind: ingredient row (c.ingredientId) vs sub-formula
    // row (c.formulationId). The original code only looked up
    // c.ingredientId and fell back to "?" for sub-formula rows — the
    // expanded inline preview on the formulas list showed every nested
    // sub-formula as a literal question mark instead of its name.
    if (c.formulationId) {
      const sub = db.formulations.find(g => g.id === c.formulationId);
      const subName = sub
        ? `<a style="font-weight:500;color:var(--primary);cursor:pointer;font-style:italic" onclick="event.stopPropagation();navigate('formulation-detail','${sub.id}')"><span class="fl-tri fl-tri-down"></span> ${esc(sub.name || sub.uid || '—')}</a>`
        : `<span class="fl-tri fl-tri-down"></span> ${entityRefHtml('formulations', c.formulationId)}`;
      return `<div style="padding:1px 0;white-space:nowrap">
        ${subName}
        <span style="color:var(--text-muted);font-size:10px;margin-left:4px">${esc(c.amount)} ${esc(c.unit || 'wt%')}</span>
      </div>`;
    }
    const ing = db.ingredients.find(i => i.id === c.ingredientId);
    const nameHtml = ing
      ? `<a style="font-weight:500;color:var(--primary);cursor:pointer" onclick="event.stopPropagation();navigate('ingredient-detail','${ing.id}')" title="View ingredient">${esc(ing.name)}</a>`
      : entityRefHtml('ingredients', c.ingredientId);
    return `<div style="padding:1px 0;white-space:nowrap">
      ${nameHtml}
      <span style="color:var(--text-muted);font-size:10px;margin-left:4px">${esc(c.amount)} ${esc(c.unit || 'wt%')}</span>
    </div>`;
  }).join('');
  return `<div style="display:flex;align-items:center;gap:5px">
    ${bar}
    <button class="ing-expand-btn" onclick="toggleIngDetail('${f.id}')"
      title="${expanded ? 'Hide' : 'Show'} ingredients"
      style="background:none;border:1px solid var(--border);border-radius:4px;cursor:pointer;padding:1px 5px;font-size:10px;color:var(--text-muted);line-height:1.6;flex-shrink:0"
    >${expanded ? '<span class="fl-tri fl-tri-down"></span>' : '<span class="fl-tri fl-tri-right"></span>'}</button>
  </div>
  <div class="ing-detail${expanded ? ' open' : ''}" id="ing-detail-${f.id}" style="display:${expanded ? '' : 'none'};margin-top:5px;font-size:11px;line-height:1.6">
    ${rows}
  </div>`;
}

function toggleIngDetail(id) {
  const detail = document.getElementById('ing-detail-' + id);
  const btn = document.querySelector(`#form-row-${id} .ing-expand-btn`);
  if (!detail) return;
  const willExpand = detail.style.display === 'none';
  detail.style.display = willExpand ? '' : 'none';
  detail.classList.toggle('open', willExpand);   // hooks the row's vertical-align:top on expand
  if (btn) { btn.innerHTML = willExpand ? '<span class="fl-tri fl-tri-down"></span>' : '<span class="fl-tri fl-tri-right"></span>'; btn.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.attr.title.dbf4ac154e", { defaultValue: "{{p0}} ingredients", p0: willExpand ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.attr.title.19ec0bf91c", { defaultValue: "Hide" }) : ('Hide')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.attr.title.25c377be11", { defaultValue: "Show" }) : ('Show')) }) : ((willExpand ? 'Hide' : 'Show') + ' ingredients')); }
  if (willExpand) _fIngExpanded.add(id); else _fIngExpanded.delete(id);
}

function toggleAllIngDetails() {
  _fIngAllExpanded = !_fIngAllExpanded;
  document.querySelectorAll('[id^="ing-detail-"]').forEach(el => {
    const id = el.id.replace('ing-detail-', '');
    el.style.display = _fIngAllExpanded ? '' : 'none';
    el.classList.toggle('open', _fIngAllExpanded);
    if (_fIngAllExpanded) _fIngExpanded.add(id); else _fIngExpanded.delete(id);
  });
  document.querySelectorAll('.ing-expand-btn').forEach(btn => {
    btn.innerHTML = _fIngAllExpanded ? '<span class="fl-tri fl-tri-down"></span>' : '<span class="fl-tri fl-tri-right"></span>';
    btn.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.attr.title.dbf4ac154e", { defaultValue: "{{p0}} ingredients", p0: _fIngAllExpanded ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.attr.title.19ec0bf91c", { defaultValue: "Hide" }) : ('Hide')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.attr.title.25c377be11", { defaultValue: "Show" }) : ('Show')) }) : ((_fIngAllExpanded ? 'Hide' : 'Show') + ' ingredients'));
  });
  const hBtn = document.getElementById('ing-toggle-all-btn');
  if (hBtn) { hBtn.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.aa21e63649", { defaultValue: "{{p0}} All", p0: _fIngAllExpanded ? '<span class="fl-tri fl-tri-down"></span>' : '<span class="fl-tri fl-tri-right"></span>' }) : ((_fIngAllExpanded ? '<span class="fl-tri fl-tri-down"></span>' : '<span class="fl-tri fl-tri-right"></span>') + ' All')); hBtn.setAttribute('data-tip', (_fIngAllExpanded ? 'Collapse' : 'Expand') + ' all ingredient lists'); }
}

// Keep _fCompareIds in sync with table checkboxes
function formRowCbChange(id, checked) {
  if (checked && !_fCompareIds.includes(id)) _fCompareIds.push(id);
  else if (!checked) _fCompareIds = _fCompareIds.filter(x => x !== id);
  _formSyncSelectAll();
  if (typeof _bulkSyncRowSel === 'function') _bulkSyncRowSel(document.getElementById('form-tbody'));  // paint the selection outline
  _bulkUpdateBar(_formBulkRegion());
}

function formSelectAll(allCb) {
  const tbody = document.getElementById('form-tbody');
  if (!tbody) return;
  tbody.querySelectorAll('.bulk-row-cb').forEach(cb => {
    cb.checked = allCb.checked;
    if (allCb.checked && !_fCompareIds.includes(cb.value)) _fCompareIds.push(cb.value);
    else if (!allCb.checked) _fCompareIds = _fCompareIds.filter(x => x !== cb.value);
  });
  if (typeof _bulkSyncRowSel === 'function') _bulkSyncRowSel(document.getElementById('form-tbody'));
  _bulkUpdateBar(_formBulkRegion());
}

function _formSyncSelectAll() {
  const tbody = document.getElementById('form-tbody');
  if (!tbody) return;
  const all     = [...tbody.querySelectorAll('.bulk-row-cb')];
  const checked = all.filter(cb => cb.checked);
  const allCb   = tbody.closest('table')?.querySelector('.bulk-all-cb');
  if (allCb) {
    allCb.checked       = checked.length === all.length && all.length > 0;
    allCb.indeterminate = checked.length > 0 && checked.length < all.length;
  }
}

function toggleFormFavOnly() {
  _formFavOnly = !_formFavOnly;
  const b = document.getElementById('form-fav-toggle');
  if (b) { b.classList.toggle('btn-active', _formFavOnly); b.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.66e46c91c5", { defaultValue: "{{p0}} Favorites", p0: _formFavOnly ? '★' : '☆' }) : ((_formFavOnly ? '★' : '☆') + ' Favorites')); }
  filterFormulations();
}

function filterFormulations() {
  _clearFormCountsMemo();   // data may have changed since the last render — rebuild indexes
  _formSearchQuery = (document.getElementById('form-search')?.value || '');
  const rawQ = _formSearchQuery.trim();

  let filtered = db.formulations;
  // Smart-query branch via shared engine. Falls through to legacy
  // substring search when the input isn't structured.
  const smart = (typeof runSmartFilter === 'function')
    ? runSmartFilter(rawQ, db.formulations, _smartFormulationView, _smartFormulationVocab)
    : { filtered: db.formulations, isSmart: false, error: '', analysis: null };
  if (smart.isSmart) {
    filtered = smart.filtered;
  } else if (rawQ) {
    const q = rawQ.toLowerCase();
    filtered = filtered.filter(f =>
      (f.name||'').toLowerCase().includes(q) ||
      (f.version||'').toLowerCase().includes(q) ||
      (f.uid||'').toLowerCase().includes(q) ||
      (f.family||'').toLowerCase().includes(q) ||
      (f.application||'').toLowerCase().includes(q) ||
      (f.owner||'').toLowerCase().includes(q) ||
      (f.regulatoryCategory||'').toLowerCase().includes(q) ||
      (Array.isArray(f.tags) && f.tags.some(t => (t||'').toLowerCase().includes(q)))
    );
  }
  _renderSmartStatusInto('form-search-status', smart);
  if (_formFilters.status.size) filtered = filtered.filter(f => _formFilters.status.has(f.status));
  if (_formFilters.type.size)   filtered = filtered.filter(f => _formFilters.type.has(f.type));
  if (_formFilters.project.size) {
    filtered = filtered.filter(f => {
      if (!f.projectId) return _formFilters.project.has('__none__');
      return _formFilters.project.has(f.projectId);
    });
  }
  // "Contains ingredients" — AND across selected ingredient ids. Walks
  // sub-formulas via _flattenComposition so an ingredient buried in a
  // nested formula still counts as a match.
  if (_formFilters.ingredients.size) {
    const wanted = _formFilters.ingredients;
    filtered = filtered.filter(f => {
      const leaves = (typeof _flattenComposition === 'function')
        ? _flattenComposition(f).rows
        : (f.composition || []).filter(c => c.ingredientId).map(c => ({ ingredientId: c.ingredientId }));
      const present = new Set(leaves.map(r => r.ingredientId).filter(Boolean));
      for (const id of wanted) if (!present.has(id)) return false;
      return true;
    });
  }

  // Apply sort once so every renderer (table, cards, group) sees the same
  // row order. Keep the table DOM populated even when hidden — that's
  // where Sort, CSV, PDF, and Columns get their data from.
  if (_formFavOnly && typeof isFavorite === 'function') filtered = filtered.filter(f => isFavorite('formulation', f.id));

  let sorted = _sortFormulations(filtered);
  // Columns mode: a plain query with no formula hit may still name a batch /
  // sample / report — reveal the path to it instead of a blank strip.
  if (typeof _pcRevealHint !== 'undefined') _pcRevealHint = '';
  if (_formViewMode === 'columns' && rawQ && !smart.isSmart && !sorted.length && typeof _pcRevealFor === 'function' && typeof _pcUse === 'function') {
    _pcUse('formula');
    if (_pcRevealFor(rawQ)) sorted = _sortFormulations(db.formulations);
  }
  _formLastList = sorted;   // Columns mode re-renders from this on selection
  const tableRegion = document.getElementById('form-table-region');
  if (tableRegion) tableRegion.innerHTML = _renderFormTableHtml(sorted);
  const visualRegion = document.getElementById('form-visual-region');
  if (visualRegion) visualRegion.innerHTML = _renderFormVisualContent(sorted);
  applyColConfig('form-table','formulations');
  _stripeFormRows();
  _formSyncSelectAll();
  _bulkUpdateBar(_formBulkRegion());
  _updateFormFilterBadge();
  _updateFormHeaderCount(sorted.length);   // a Columns-mode reveal shows every formula again
  _persistFormFilters();
}

// Page title carries the count: "Formulas (N)" / "Formulas (X of Y)".
function _updateFormHeaderCount(shown) {
  const el = document.getElementById('page-title');
  if (!el) return;
  const total = db.formulations.length;
  el.textContent = shown === total ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.fcedaf78c7", { defaultValue: "Formulas ({{p0}})", p0: total }) : (`Formulas (${total})`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.00eaa08359", { defaultValue: "Formulas ({{p0}} of {{p1}})", p0: shown, p1: total }) : (`Formulas (${shown} of ${total})`));
}

// Zebra-stripe the visible data rows (mirrors ingredients).
function _stripeFormRows() { flStripeRows('#form-table tbody'); }

// Shared toggle-button visual state: chevron flips ▾→▴ and the button
// takes on a primary-tinted "pressed" look when the filter row is open.
// Used by all three list views (formulations, ingredients, batches).
function _applyFilterToggleVisualState(btn, open, activeCount, iconOnly) {
  const badge = activeCount ? ` <span class="ing-filter-badge">${activeCount}</span>` : '';
  if (iconOnly) {
    // Icon-only Filter (Ingredients): funnel glyph, tooltip-labelled. The open
    // state is conveyed by the blue tint applied below (no text/chevron).
    btn.innerHTML = `${(typeof ICON !== 'undefined' ? ICON.funnel : '')}${badge}`;
    btn.setAttribute('aria-label', (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.js.text.34b251674a", { defaultValue: "Filter" }) : ('Filter')));
  } else {
    const chev = open ? '<span class="fl-tri fl-tri-up"></span>' : '<span class="fl-tri fl-tri-down"></span>';
    btn.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.cccd8be563", { defaultValue: "{{p0}} Filter{{p1}}", p0: chev, p1: badge }) : (`${chev} Filter${badge}`));
  }
  btn.title = open ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.attr.title.46fdb0540f", { defaultValue: "Hide filters" }) : ('Hide filters')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.attr.title.6243f605cc", { defaultValue: "Show filters" }) : ('Show filters'));
  // Visual tint when open
  if (open) {
    btn.style.background    = 'var(--dk-blue-bg, #eff6ff)';
    btn.style.borderColor   = 'var(--primary)';
    btn.style.color         = 'var(--primary)';
    btn.style.fontWeight    = '600';
  } else {
    btn.style.background    = '';
    btn.style.borderColor   = '';
    btn.style.color         = '';
    btn.style.fontWeight    = '';
  }
}

function _updateFormFilterBadge() {
  const btn = document.getElementById('form-filter-toggle');
  if (!btn) return;
  const n = _formActiveFilterCount();
  _applyFilterToggleVisualState(btn, _formFilterRowVisible, n, true);
}

// Filter opens as a near-fullscreen modal (mirrors ingredients).
function toggleFormFilterRow() {
  if (document.getElementById('form-filter-overlay')) { closeFormFilterOverlay(); return; }
  _formFilterRowVisible = true;
  const back = document.createElement('div');
  back.id = 'form-filter-overlay';
  back.className = 'ing-filter-backdrop';
  back.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.bd73628e07", { defaultValue: "<div class=\"ing-filter-overlay\" role=\"dialog\" aria-modal=\"true\" aria-label=\"Filter formulas\"> <div class=\"ing-filter-overlay-head\"> <span>Filter</span> <button class=\"ing-filter-overlay-close\" onclick=\"closeFormFilterOverlay()\" aria-label=\"Close filters\"><span class=\"fl-cross\" aria-hidden=\"true\"></span></button> </div> <div class=\"ing-filter-overlay-body\">{{p0}}</div> </div>", p0: _formFilterRowHtml() }) : (`
    <div class="ing-filter-overlay" role="dialog" aria-modal="true" aria-label="Filter formulas">
      <div class="ing-filter-overlay-head">
        <span>Filter</span>
        <button class="ing-filter-overlay-close" onclick="closeFormFilterOverlay()" aria-label="Close filters"><span class="fl-cross" aria-hidden="true"></span></button>
      </div>
      <div class="ing-filter-overlay-body">${_formFilterRowHtml()}</div>
    </div>`));
  flFilterMount(back);
  back.addEventListener('mousedown', e => { if (e.target === back) closeFormFilterOverlay(); });
  document.addEventListener('keydown', _formFilterOverlayEsc);
  _updateFormFilterBadge();
  _persistFormFilters();
}
function closeFormFilterOverlay() {
  const ov = document.getElementById('form-filter-overlay');
  if (ov) flFilterUnmount(ov);
  document.removeEventListener('keydown', _formFilterOverlayEsc);
  _formFilterRowVisible = false;
  _updateFormFilterBadge();
  _persistFormFilters();
}
function _formFilterOverlayEsc(e) { if (typeof flFilterEscOk === 'function' ? flFilterEscOk(e) : e.key === 'Escape') closeFormFilterOverlay(); }

function toggleFormFilter(field, value) {
  const set = _formFilters[field];
  if (!set) return;
  if (set.has(value)) set.delete(value);
  else set.add(value);
  const wrap = document.getElementById('form-filter-row');
  if (wrap) wrap.outerHTML = _formFilterRowHtml();
  filterFormulations();
}

function clearFormFilters() {
  _formFilters.status.clear();
  _formFilters.type.clear();
  _formFilters.project.clear();
  _formFilters.ingredients.clear();
  const search = document.getElementById('form-search');
  if (search) search.value = '';
  const wrap = document.getElementById('form-filter-row');
  if (wrap) wrap.outerHTML = _formFilterRowHtml();
  filterFormulations();
}

function formBulkAnalyze() {
  const ids = getBulkSelected(_formBulkRegion());
  if (!ids.length) return;
  // No upper cap — Compare's table + chart both scale to any number of
  // formulas (the chart cycles a 15-colour palette and notes when colours
  // repeat). Only the floor matters: Compare needs 2+, so a lone pick opens
  // the Pivot tab instead of an empty picker.
  if (ids.length === 1) {
    _fCompareIds = ids.slice();
    _fAnalysisTab = 'pivot';
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.9f53b81193", { defaultValue: "Compare needs at least 2 formulas — opened the Pivot tab for your 1 selection." }) : ('Compare needs at least 2 formulas — opened the Pivot tab for your 1 selection.')));
  } else {
    _fCompareIds = ids.slice();
    _fAnalysisTab = 'compare';
  }
  _setAnalysisOpen(true);
  document.getElementById('formula-analysis-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// Bulk delete — strong warnings:
//   1. List the first 5 names so the user can verify the selection
//   2. Check whether any selected formulas are USED AS SUB-FORMULAS by
//      others; if so, warn that those live links will break (history
//      snapshots stay intact)
// Formula status set is duplicated with the New Formula modal. Keeping
// in sync is on the user.
const _FORMULATION_STATUSES = ['Draft', 'Active', 'Under Review', 'Approved', 'Archived'];

function bulkSetFormulationsStatus() {
  bulkSetStatusPicker(
    // Active region, not the table — in cards/group the tbody selection is empty,
    // so a hardcoded 'form-tbody' made Set status a silent no-op there.
    _formBulkRegion(),
    'formula',
    typeof flFormulaStatusChoices === 'function' ? flFormulaStatusChoices(_FORMULATION_STATUSES) : _FORMULATION_STATUSES,   // Team: not the review's two (3A)
    (id, patch) => updateFormulation(id, patch),
    renderFormulations
  );
}

// ---- Set the shelf life of many formulas at once (build 23k) -----------------
// Jun, 2026-10-13: the workspace default target shelf life (Settings → Stability) is a
// stability TARGET, not a product claim, so it stays out of Best by; filling in each
// formula's own shelf life in one go is the way to give their batches a Best by. Best by
// is worked out on every render (shelfLifeExpiry, cost.js), so every batch and sample of
// these formulas, past and future, follows at once. Each change is a version noted
// "Shelf life set to N months"; the toast's Undo puts every formula back.
// `idsOrRegion`: an id list (Columns view) or a bulk region; `after` re-renders.
function _fmShelfOf(f) { const m = parseFloat(f && f.shelfLifeMonths); return (isFinite(m) && m > 0) ? m : null; }
function bulkSetFormulasShelfLife(idsOrRegion, after) {
  const ids = Array.isArray(idsOrRegion) ? idsOrRegion.slice() : getBulkSelected(idsOrRegion || _formBulkRegion());
  const forms = ids.map(id => (db.formulations || []).find(f => f && f.id === id)).filter(f => f && !f._trashed);
  if (!forms.length || typeof showModal !== 'function') return;
  const n = forms.length;
  const counts = new Map();
  forms.forEach(f => { const m = _fmShelfOf(f); const k = m == null ? '' : String(m); counts.set(k, (counts.get(k) || 0) + 1); });
  const have = forms.filter(f => _fmShelfOf(f) != null).length;
  const now = [...counts].sort((a, b) => (a[0] === '' ? -1 : b[0] === '' ? 1 : +a[0] - +b[0]))
    .map(([k, c]) => k === '' ? `${c} with none` : `${c} at ${esc(k)} mo`).join(' · ');
  const onSave = () => {
    const raw = ((document.getElementById('fm-sl-months') || {}).value || '').trim();
    const months = raw === '' ? null : parseFloat(raw);
    if (months != null && !(months > 0)) { flRefuse('Enter a number of months, or leave it blank to clear.', 'fm-sl-months'); return false; }
    if (months != null && months > 600) { flRefuse('Up to 600 months (50 years).', 'fm-sl-months'); return false; }
    const keep = !!(document.getElementById('fm-sl-keep') || {}).checked;
    const undo = [];
    let changed = 0, kept = 0, same = 0;
    forms.forEach(f => {
      const cur = (db.formulations || []).find(x => x.id === f.id);
      if (!cur) return;
      const was = _fmShelfOf(cur);
      if (keep && was != null) { kept++; return; }   // keeps them whether setting or clearing
      if (was === months) { same++; return; }
      undo.push([cur.id, cur.shelfLifeMonths == null ? null : cur.shelfLifeMonths]);
      try {
        updateFormulation(cur.id, { shelfLifeMonths: months, versionNote: months == null ? 'Shelf life cleared' : `Shelf life set to ${months} month${months === 1 ? '' : 's'}` });
        changed++;
      } catch (e) { console.warn('[set shelf life]', e); }
    });
    const afterFn = after || renderFormulations;
    try { if (typeof afterFn === 'function') afterFn(); } catch (_) {}
    const tail = [kept ? `${kept} kept their own` : '', same ? `${same} already ${months == null ? 'had none' : 'at ' + months + ' mo'}` : ''].filter(Boolean).join(', ');
    if (!changed) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.2d3ec4fb76", { defaultValue: "Nothing changed{{p0}}.", p0: tail ? ': ' + tail : '' }) : (`Nothing changed${tail ? ': ' + tail : ''}.`))); return; }
    const el = toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.486508de40", { defaultValue: "✓ {{p0}} {{p1}} formula{{p2}}{{p3}}.", p0: months == null ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.89f7e560a4", { defaultValue: "Cleared the shelf life of" }) : ('Cleared the shelf life of')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.19d9968692", { defaultValue: "Shelf life {{p0}} mo on", p0: months }) : (`Shelf life ${months} mo on`)), p1: changed, p2: changed === 1 ? '' : 's', p3: tail ? ` (${tail})` : '' }) : (`✓ ${months == null ? 'Cleared the shelf life of' : `Shelf life ${months} mo on`} ${changed} formula${changed === 1 ? '' : 's'}${tail ? ` (${tail})` : ''}.`)), 'success', { duration: 12000 });
    if (el && typeof document !== 'undefined') {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'toast-action'; btn.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.8c68fb32e3", { defaultValue: "Undo" }) : ('Undo'));
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const x = el.querySelector('.toast-close'); if (x) x.click();
        let k = 0;
        undo.forEach(([id, v]) => { try { updateFormulation(id, { shelfLifeMonths: v, versionNote: 'Set shelf life undone' }); k++; } catch (_) {} });
        try { if (typeof afterFn === 'function') afterFn(); } catch (_) {}
        toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.9a3c6fc801", { defaultValue: "Put back the shelf life of {{p0}} formula{{p1}}.", p0: k, p1: k === 1 ? '' : 's' }) : (`Put back the shelf life of ${k} formula${k === 1 ? '' : 's'}.`)));
      });
      el.insertBefore(btn, el.querySelector('.toast-close') || null);
    }
  };
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.7cf2ae3344", { defaultValue: "Set shelf life — {{p0}} formula{{p1}}", p0: n, p1: n === 1 ? '' : 's' }) : (`Set shelf life — ${n} formula${n === 1 ? '' : 's'}`)), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.b7d50f71bb", { defaultValue: "<div style=\"font-size:13px;color:var(--text);line-height:1.5;margin-bottom:12px\">Now: {{p0}}. Every batch and sample of these formulas shows its <strong>Best by</strong> from its prepared date, past ones included.</div> <div class=\"form-group\"><label>Shelf life</label> <div style=\"display:flex;align-items:center;gap:8px\"><input id=\"fm-sl-months\" type=\"number\" min=\"0\" step=\"any\" placeholder=\"e.g. 24\" style=\"width:120px\"> <span>months</span></div> <div style=\"font-size:11.5px;color:var(--text-muted);margin-top:4px\">Leave blank to clear it.</div></div> {{p1}}", p0: now, p1: have ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.1ffe277df4", { defaultValue: "<label style=\"display:flex;gap:8px;align-items:center;font-size:13px;margin-top:4px\"><input type=\"checkbox\" id=\"fm-sl-keep\" checked style=\"width:auto\"> Keep the {{p0}} that already have one</label>", p0: have }) : (`<label style="display:flex;gap:8px;align-items:center;font-size:13px;margin-top:4px"><input type="checkbox" id="fm-sl-keep" checked style="width:auto"> Keep the ${have} that already have one</label>`)) : '' }) : (`
    <div style="font-size:13px;color:var(--text);line-height:1.5;margin-bottom:12px">Now: ${now}. Every batch and sample of these formulas shows its <strong>Best by</strong> from its prepared date, past ones included.</div>
    <div class="form-group"><label>Shelf life</label>
      <div style="display:flex;align-items:center;gap:8px"><input id="fm-sl-months" type="number" min="0" step="any" placeholder="e.g. 24" style="width:120px"> <span>months</span></div>
      <div style="font-size:11.5px;color:var(--text-muted);margin-top:4px">Leave blank to clear it.</div></div>
    ${have ? `<label style="display:flex;gap:8px;align-items:center;font-size:13px;margin-top:4px"><input type="checkbox" id="fm-sl-keep" checked style="width:auto"> Keep the ${have} that already have one</label>` : ''}`)),
    onSave, false, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.ca91e97f85", { defaultValue: "Set shelf life" }) : ('Set shelf life')));
  setTimeout(() => { const i = document.getElementById('fm-sl-months'); if (i) i.focus(); }, 30);
}

// ---- Make a batch for each selected formula (build 23h) ----------------------
// Jun, 2026-10-12: "make batch every run in Formulas view is more useful than in DOE". One
// dialog for any selection: a DOE design's runs, a project's candidates, a hand-picked few.
// Batches start Planned and take no stock; each takes its stock when it leaves Planned
// (confirmBatchesStartStock, inventory.js). Status In Progress / Completed, or "Take
// ingredients out of stock now", offers it at once, in one confirmation for all of them.
// `idsOrRegion`: an id list (Columns view) or a bulk region.
function bulkMakeBatches(idsOrRegion) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  const ids = Array.isArray(idsOrRegion) ? idsOrRegion.slice() : getBulkSelected(idsOrRegion || _formBulkRegion());
  const forms = ids.map(id => (db.formulations || []).find(f => f && f.id === id)).filter(f => f && !f._trashed);
  if (!forms.length) return;
  const hasBatch = new Set((db.batches || []).filter(b => b && !b._trashed && b.formulationId).map(b => b.formulationId));
  const nHave = forms.filter(f => hasBatch.has(f.id)).length;
  const unit0 = typeof _smartBatchUnit === 'function' ? _smartBatchUnit(forms[0].id) : 'g';
  const today = flTodayIso();   // local date (utils.js)
  const n = forms.length;
  const hint = (t) => `<div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;line-height:1.4">${t}</div>`;
  const body = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.02e9568b28", { defaultValue: "<div style=\"font-size:13px;color:var(--text);margin-bottom:12px;line-height:1.5\">One batch for each of the <strong>{{p0}}</strong> selected formula{{p1}}, all the same size.</div> <div class=\"form-grid\"> <div class=\"form-group\"><label>Batch size *</label> <div style=\"display:flex;gap:6px\"><input id=\"mb-qty\" type=\"number\" min=\"0\" step=\"any\" placeholder=\"500\" style=\"flex:1;min-width:0\" data-unit-from=\"#mb-unit\"> <input id=\"mb-unit\" class=\"fl-unit-combo\" data-unit-list=\"fl-units-qty\" value=\"{{p2}}\" autocomplete=\"off\" spellcheck=\"false\" placeholder=\"unit\" style=\"width:84px\"></div></div> <div class=\"form-group\"><label>Status</label> <select id=\"mb-status\" onchange=\"_mbStatusHint()\">{{p3}}</select></div> <div class=\"form-group\"><label>Date</label><input id=\"mb-date\" type=\"date\" value=\"{{p4}}\"></div> <div class=\"form-group\"><label>Operator</label><input id=\"mb-by\" value=\"{{p5}}\" placeholder=\"Name\" data-fl-person=\"batches.preparedBy samples.preparedBy testResults.performedBy\"></div> <div class=\"form-group span-2\"><label>Description</label><input id=\"mb-desc\" placeholder=\"Each formula's next, e.g. {{p6}}\" data-tip=\"Left empty, each batch gets its formula's next description in series (as Suggest does). Typed, every batch gets this text.\"></div> <div class=\"form-group span-2\"><label>Notes</label><textarea id=\"mb-notes\" style=\"min-height:52px\" placeholder=\"Same notes on every batch (optional)\"></textarea></div> {{p7}} <div class=\"form-group span-2\"><label style=\"display:flex;gap:8px;align-items:center;font-weight:500\"><input type=\"checkbox\" id=\"mb-stock\" style=\"width:auto\"> Take ingredients out of stock now</label> <div id=\"mb-stock-hint\">{{p8}}</div></div> </div>", p0: n, p1: n === 1 ? '' : 's', p2: esc(unit0), p3: ['Planned', 'In Progress', 'Completed'].map(x => `<option value="${x}">${x}</option>`).join(''), p4: esc(today), p5: esc(flMyName()), p6: esc((typeof _bmSuggestDescs === 'function' && _bmSuggestDescs({ formId: forms[0].id })[0]) || 'Pilot batch 2'), p7: nHave ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.bb01b1bea4", { defaultValue: "<div class=\"form-group span-2\"><label style=\"display:flex;gap:8px;align-items:center;font-weight:500\"><input type=\"checkbox\" id=\"mb-skip\" checked style=\"width:auto\"> Skip the {{p0}} formula{{p1}} a batch</label></div>", p0: nHave, p1: nHave === 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.8f9b938170", { defaultValue: "that already has" }) : (' that already has')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.5105664708", { defaultValue: "s that already have" }) : ('s that already have')) }) : (`<div class="form-group span-2"><label style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" id="mb-skip" checked style="width:auto"> Skip the ${nHave} formula${nHave === 1 ? ' that already has' : 's that already have'} a batch</label></div>`)) : '', p8: hint('Otherwise each batch takes its stock when it leaves Planned.') }) : (`<div style="font-size:13px;color:var(--text);margin-bottom:12px;line-height:1.5">One batch for each of the <strong>${n}</strong> selected formula${n === 1 ? '' : 's'}, all the same size.</div>
    <div class="form-grid">
      <div class="form-group"><label>Batch size *</label>
        <div style="display:flex;gap:6px"><input id="mb-qty" type="number" min="0" step="any" placeholder="500" style="flex:1;min-width:0" data-unit-from="#mb-unit">
        <input id="mb-unit" class="fl-unit-combo" data-unit-list="fl-units-qty" value="${esc(unit0)}" autocomplete="off" spellcheck="false" placeholder="unit" style="width:84px"></div></div>
      <div class="form-group"><label>Status</label>
        <select id="mb-status" onchange="_mbStatusHint()">${['Planned', 'In Progress', 'Completed'].map(x => `<option value="${x}">${x}</option>`).join('')}</select></div>
      <div class="form-group"><label>Date</label><input id="mb-date" type="date" value="${esc(today)}"></div>
      <div class="form-group"><label>Operator</label><input id="mb-by" value="${esc(flMyName())}" placeholder="Name" data-fl-person="batches.preparedBy samples.preparedBy testResults.performedBy"></div>
      <div class="form-group span-2"><label>Description</label><input id="mb-desc" placeholder="Each formula's next, e.g. ${esc((typeof _bmSuggestDescs === 'function' && _bmSuggestDescs({ formId: forms[0].id })[0]) || 'Pilot batch 2')}" data-tip="Left empty, each batch gets its formula's next description in series (as Suggest does). Typed, every batch gets this text."></div>
      <div class="form-group span-2"><label>Notes</label><textarea id="mb-notes" style="min-height:52px" placeholder="Same notes on every batch (optional)"></textarea></div>
      ${nHave ? `<div class="form-group span-2"><label style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" id="mb-skip" checked style="width:auto"> Skip the ${nHave} formula${nHave === 1 ? ' that already has' : 's that already have'} a batch</label></div>` : ''}
      <div class="form-group span-2"><label style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" id="mb-stock" style="width:auto"> Take ingredients out of stock now</label>
        <div id="mb-stock-hint">${hint('Otherwise each batch takes its stock when it leaves Planned.')}</div></div>
    </div>`));
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.9aefe4e461", { defaultValue: "Make batches — {{p0}} formula{{p1}}", p0: n, p1: n === 1 ? '' : 's' }) : (`Make batches — ${n} formula${n === 1 ? '' : 's'}`)), body, () => {
    const v = (id) => ((document.getElementById(id) || {}).value || '').trim();
    const qty = parseFloat(v('mb-qty')), unit = v('mb-unit'), status = v('mb-status') || 'Planned';
    if (!(qty > 0)) { flRefuse('Enter a batch size.', 'mb-qty'); return false; }
    if (!unit) { flRefuse('Enter a unit for the batch size.', 'mb-unit'); return false; }
    const skip = !!(document.getElementById('mb-skip') || {}).checked;
    const takeNow = !!(document.getElementById('mb-stock') || {}).checked;
    const list = skip ? forms.filter(f => !hasBatch.has(f.id)) : forms;
    if (!list.length) { flRefuse('Every selected formula already has a batch.'); return false; }
    // Each batch a description (Jun, 23 Oct: they came out blank): the one typed, else its formula's next in series.
    const descAll = v('mb-desc');
    const made = list.map(f => createBatch({
      formulationId: f.id, targetQuantity: qty, unit, status,
      preparedDate: v('mb-date'), preparedBy: v('mb-by'), notes: v('mb-notes'),
      description: descAll || ((typeof _bmSuggestDescs === 'function' && _bmSuggestDescs({ formId: f.id, qty, unit })[0]) || ''),
    }));
    if (typeof _audit === 'function') _audit('create', 'batch', made[0].id, `Made ${made.length} batch${made.length === 1 ? '' : 'es'} from Formulas`);
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.0d9709a709", { defaultValue: "Made {{p0}} batch{{p1}}{{p2}}.", p0: made.length, p1: made.length === 1 ? '' : 'es', p2: skip && list.length < forms.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.7d935999db", { defaultValue: "(skipped {{p0}} that already had one)", p0: forms.length - list.length }) : (` (skipped ${forms.length - list.length} that already had one)`)) : '' }) : (`Made ${made.length} batch${made.length === 1 ? '' : 'es'}${skip && list.length < forms.length ? ` (skipped ${forms.length - list.length} that already had one)` : ''}.`)));
    if (typeof renderFormulations === 'function' && currentView === 'formulations') renderFormulations();
    if ((status !== 'Planned' || takeNow) && typeof confirmBatchesStartStock === 'function') {
      setTimeout(() => confirmBatchesStartStock(made.map(b => b.id), status !== 'Planned' ? {} : {
        lead: `Take the ingredients of the ${made.length === 1 ? 'new batch' : `<strong>${made.length}</strong> new batches`} out of stock now. Lots are drawn in your usual order (FIFO / FEFO).`,
      }), 0);
    }
    return true;
  }, false, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.15e36c9037", { defaultValue: "Make batches" }) : ('Make batches')));
}
function _mbStatusHint() {
  const st = (document.getElementById('mb-status') || {}).value, box = document.getElementById('mb-stock'), h = document.getElementById('mb-stock-hint');
  const started = st && st !== 'Planned';
  if (box) {
    if (started && !box.disabled) { box.dataset.mine = box.checked ? '1' : ''; box.checked = true; box.disabled = true; }
    else if (!started && box.disabled) { box.checked = box.dataset.mine === '1'; box.disabled = false; }   // back to your own choice
  }
  if (h) h.innerHTML = `<div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;line-height:1.4">${started ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.0ced4e8742", { defaultValue: "{{p0}} batches take their stock now: you confirm it next.", p0: esc(st) }) : (`${esc(st)} batches take their stock now: you confirm it next.`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.cb66a87edb", { defaultValue: "Otherwise each batch takes its stock when it leaves Planned." }) : ('Otherwise each batch takes its stock when it leaves Planned.'))}</div>`;
}

// ---- Move formulas to a project (2026-10-10) --------------------------------
// One project for many formulas at once — before, it was Edit → Project on each.
// Only the formulas change: batches, samples and test reports reach their project
// through their formula, so they follow. A DOE design keeps its own projectId, so a
// design whose runs are ALL among the moved formulas is offered along (else it would
// stay behind, pointing at runs that left). "+ New project…" creates one in place.
// Each formula's move is saved as a version noted "Moved to project …"; the toast's
// Undo puts every formula (and design) back where it was.
// `idsOrRegion`: an id list (Columns view) or a bulk region; `after` re-renders.
let _fmMove = null;
function bulkMoveFormulasToProject(idsOrRegion, after) {
  const ids = Array.isArray(idsOrRegion) ? idsOrRegion.slice() : getBulkSelected(idsOrRegion || _formBulkRegion());
  const forms = ids.map(id => (db.formulations || []).find(f => f.id === id)).filter(Boolean);
  if (!forms.length || typeof showModal !== 'function') return;
  const n = forms.length;
  const projName = (pid) => pid ? (((db.projects || []).find(p => p.id === pid) || {}).name || '(deleted project)') : 'no project';
  const from = new Map();
  forms.forEach(f => from.set(f.projectId || '', (from.get(f.projectId || '') || 0) + 1));
  const fromTxt = [...from].map(([pid, c]) => `${c} from ${esc(projName(pid))}`).join(' · ');
  const idSet = new Set(forms.map(f => f.id));
  const designs = (db.doeDesigns || []).filter(d => (d.formulationIds || []).length && d.formulationIds.every(id => idSet.has(id)));
  _fmMove = { ids: forms.map(f => f.id), designs: designs.map(d => d.id), after };
  const opts = (typeof flSortByLabel === 'function' ? flSortByLabel(db.projects || [], 'name') : (db.projects || []))
    .map(p => `<option value="${esc(p.id)}">${esc(flProjOptionLabel(p))}</option>`).join('');
  const shown = forms.slice(0, 6).map(f => `<li>${esc(f.name || f.uid)}${f.uid && f.name ? ` <span style="color:var(--text-muted)">${esc(f.uid)}</span>` : ''}</li>`).join('')
    + (n > 6 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.179abd5fa9", { defaultValue: "<li style=\"color:var(--text-muted)\">…and {{p0}} more</li>", p0: n - 6 }) : (`<li style="color:var(--text-muted)">…and ${n - 6} more</li>`)) : '');
  const onSave = () => {
    const sel = document.getElementById('fm-move-proj');
    let target = sel ? sel.value : '';
    if (!target) { typeof flRefuse === 'function' ? flRefuse('Pick a project.', 'fm-move-proj') : toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.167aabab49", { defaultValue: "Pick a project." }) : ('Pick a project.'))); return false; }
    // 2F: out of a restricted project only for the owner / lab managers; checked before anything changes.
    const checkTo = target === '__new__' ? '\u0000new' : target === '__none__' ? '' : target;
    if (typeof flWallCrossBlocked === 'function' && _fmMove.ids.some(id => {
      const f = (db.formulations || []).find(x => x.id === id);
      return f && flWallCrossBlocked('formulation', f, { ...f, projectId: checkTo });
    })) { typeof flRefuse === 'function' ? flRefuse(FL_WALL_CROSS_MSG) : toast(FL_WALL_CROSS_MSG); return false; }
    if (target === '__new__') {
      const name = (document.getElementById('fm-move-newname')?.value || '').trim();
      if (!name) { typeof flRefuse === 'function' ? flRefuse('Name the new project.', 'fm-move-newname') : toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.0b2c4ac4b4", { defaultValue: "Name the new project." }) : ('Name the new project.'))); return false; }
      if (typeof createProject !== 'function') { typeof flRefuse === 'function' ? flRefuse('Project creation is unavailable.') : toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.7febd00c8d", { defaultValue: "Project creation is unavailable." }) : ('Project creation is unavailable.'))); return false; }
      const lead = (document.getElementById('fm-move-newlead')?.value || '').trim();
      target = createProject({ name, lead, status: 'Active' }).id;
    }
    if (target === '__none__') target = '';
    const label = projName(target);
    const undo = { forms: [], designs: [] };
    let moved = 0, already = 0;
    _fmMove.ids.forEach(id => {
      const f = (db.formulations || []).find(x => x.id === id);
      if (!f) return;
      if ((f.projectId || '') === target) { already++; return; }
      if (!_fmMove._unrefDone && _fmMove.refs && document.getElementById('fm-move-unref')?.checked && typeof flRemoveFromDesigns === 'function') {
        _fmMove._unrefDone = true;   // MV1: once, before the first formula moves
        flRemoveFromDesigns(_fmMove.refs.designs, _fmMove.ids, label);
      }
      undo.forms.push([id, f.projectId || '']);
      try { updateFormulation(id, { projectId: target, versionNote: target ? `Moved to project "${label}"` : 'Removed from its project' }); moved++; }
      catch (e) { console.warn('[move to project]', e); }
    });
    const withDesigns = !!document.getElementById('fm-move-designs')?.checked;
    let movedD = 0;
    if (withDesigns && typeof updateDoeDesign === 'function') {
      _fmMove.designs.forEach(id => {
        const d = (db.doeDesigns || []).find(x => x.id === id);
        if (!d || (d.projectId || '') === target) return;
        undo.designs.push([id, d.projectId || '']);
        try { updateDoeDesign(id, { projectId: target || null }); movedD++; } catch (e) { console.warn('[move design]', e); }
      });
    }
    const afterFn = _fmMove.after || renderFormulations;
    try { if (typeof afterFn === 'function') afterFn(); } catch (_) {}
    if (!moved && !movedD) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.3fd46e7b71", { defaultValue: "All {{p0}} were already in {{p1}}.", p0: n, p1: label }) : (`All ${n} were already in ${label}.`))); return; }
    const el = toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.16a13a77a9", { defaultValue: "✓ Moved {{p0}} formula{{p1}}{{p2}} to {{p3}}{{p4}}.", p0: moved, p1: moved === 1 ? '' : 's', p2: movedD ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.b182c18ef5", { defaultValue: "and {{p0}} DOE design{{p1}}", p0: movedD, p1: movedD === 1 ? '' : 's' }) : (` and ${movedD} DOE design${movedD === 1 ? '' : 's'}`)) : '', p3: label, p4: already ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.fad0e157a8", { defaultValue: "({{p0}} already there)", p0: already }) : (` (${already} already there)`)) : '' }) : (`✓ Moved ${moved} formula${moved === 1 ? '' : 's'}${movedD ? ` and ${movedD} DOE design${movedD === 1 ? '' : 's'}` : ''} to ${label}${already ? ` (${already} already there)` : ''}.`)), 'success', { duration: 12000 });
    if (el && typeof document !== 'undefined') {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'toast-action'; btn.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.8c68fb32e3", { defaultValue: "Undo" }) : ('Undo'));
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const x = el.querySelector('.toast-close'); if (x) x.click();
        _fmMoveUndo(undo, afterFn);
      });
      el.insertBefore(btn, el.querySelector('.toast-close') || null);
    }
  };
  showModal(
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.123feac493", { defaultValue: "Move {{p0}} formula{{p1}} to a project", p0: n, p1: n === 1 ? '' : 's' }) : (`Move ${n} formula${n === 1 ? '' : 's'} to a project`)),
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.3bc927f74a", { defaultValue: "<div style=\"font-size:13px;color:var(--text);line-height:1.5;margin-bottom:8px\">{{p0}}. Their batches, samples and test reports follow — they belong to the project through their formula.</div> <ul style=\"margin:0 0 12px 18px;padding:0;font-size:12.5px;line-height:1.5\">{{p1}}</ul> <label style=\"font-size:12px;font-weight:600;color:var(--dk-text-3, #475569);display:block;margin-bottom:4px\">Move to</label> <select id=\"fm-move-proj\" onchange=\"_fmMoveProjChange()\" style=\"width:100%;padding:7px 10px;border:1px solid var(--border);border-radius:10px;font-size:13.5px\"> <option value=\"\">— pick a project —</option>{{p2}} <option value=\"__new__\">+ New project…</option> <option value=\"__none__\">No project</option> </select> <div id=\"fm-move-new\" style=\"display:none;margin-top:8px\"> <input type=\"text\" id=\"fm-move-newname\" placeholder=\"New project name\" style=\"width:100%;margin-bottom:6px\" /> <input type=\"text\" id=\"fm-move-newlead\" data-fl-person=\"projects.lead\" placeholder=\"Lead (optional)\" style=\"width:100%\" /> </div> <div id=\"fm-move-note\" style=\"margin-top:8px;font-size:12px;color:var(--text-muted);line-height:1.5\"></div> <div id=\"fm-move-refs\"></div> {{p3}}", p0: fromTxt, p1: shown, p2: opts, p3: designs.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.9227f0b2a8", { defaultValue: "<label style=\"display:flex;align-items:flex-start;gap:8px;margin-top:10px;font-size:12.5px;text-transform:none;letter-spacing:0;font-weight:400;cursor:pointer\"> <input type=\"checkbox\" id=\"fm-move-designs\" checked style=\"width:auto;flex:0 0 auto;margin:2px 0 0\" onchange=\"_fmMoveProjChange()\" /> <span>Also move {{p0}} all in this selection</span></label>", p0: designs.length === 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.150648f639", { defaultValue: "the DOE design <strong>{{p0}}</strong>, whose runs are", p0: esc(designs[0].uid || designs[0].name || '') }) : (`the DOE design <strong>${esc(designs[0].uid || designs[0].name || '')}</strong>, whose runs are`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.b79c4e15dc", { defaultValue: "{{p0}} DOE designs whose runs are", p0: designs.length }) : (`${designs.length} DOE designs whose runs are`)) }) : (`<label style="display:flex;align-items:flex-start;gap:8px;margin-top:10px;font-size:12.5px;text-transform:none;letter-spacing:0;font-weight:400;cursor:pointer">
        <input type="checkbox" id="fm-move-designs" checked style="width:auto;flex:0 0 auto;margin:2px 0 0" onchange="_fmMoveProjChange()" />
        <span>Also move ${designs.length === 1 ? `the DOE design <strong>${esc(designs[0].uid || designs[0].name || '')}</strong>, whose runs are` : `${designs.length} DOE designs whose runs are`} all in this selection</span></label>`)) : '' }) : (`<div style="font-size:13px;color:var(--text);line-height:1.5;margin-bottom:8px">${fromTxt}. Their batches, samples and test reports follow — they belong to the project through their formula.</div>
     <ul style="margin:0 0 12px 18px;padding:0;font-size:12.5px;line-height:1.5">${shown}</ul>
     <label style="font-size:12px;font-weight:600;color:var(--dk-text-3, #475569);display:block;margin-bottom:4px">Move to</label>
     <select id="fm-move-proj" onchange="_fmMoveProjChange()" style="width:100%;padding:7px 10px;border:1px solid var(--border);border-radius:10px;font-size:13.5px">
       <option value="">— pick a project —</option>${opts}
       <option value="__new__">+ New project…</option>
       <option value="__none__">No project</option>
     </select>
     <div id="fm-move-new" style="display:none;margin-top:8px">
       <input type="text" id="fm-move-newname" placeholder="New project name" style="width:100%;margin-bottom:6px" />
       <input type="text" id="fm-move-newlead" data-fl-person="projects.lead" placeholder="Lead (optional)" style="width:100%" />
     </div>
     <div id="fm-move-note" style="margin-top:8px;font-size:12px;color:var(--text-muted);line-height:1.5"></div>
     <div id="fm-move-refs"></div>
     ${designs.length ? `<label style="display:flex;align-items:flex-start;gap:8px;margin-top:10px;font-size:12.5px;text-transform:none;letter-spacing:0;font-weight:400;cursor:pointer">
        <input type="checkbox" id="fm-move-designs" checked style="width:auto;flex:0 0 auto;margin:2px 0 0" onchange="_fmMoveProjChange()" />
        <span>Also move ${designs.length === 1 ? `the DOE design <strong>${esc(designs[0].uid || designs[0].name || '')}</strong>, whose runs are` : `${designs.length} DOE designs whose runs are`} all in this selection</span></label>` : ''}`)),
    onSave, false, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.6c0eeb502a", { defaultValue: "Move {{p0}}", p0: n }) : (`Move ${n}`))
  );
}
// The note under the picker: what is already there, and the new-project fields.
function _fmMoveProjChange() {
  const v = document.getElementById('fm-move-proj')?.value || '';
  const box = document.getElementById('fm-move-new');
  if (box) box.style.display = v === '__new__' ? '' : 'none';
  if (v === '__new__') setTimeout(() => document.getElementById('fm-move-newname')?.focus(), 0);
  const note = document.getElementById('fm-move-note');
  if (!note || !_fmMove) return;
  const target = v === '__none__' ? '' : v;
  const pidOf = (id) => ((db.formulations || []).find(f => f.id === id) || {}).projectId || '';
  const already = (v && v !== '__new__') ? _fmMove.ids.filter(id => pidOf(id) === target).length : 0;
  // 2F: what crossing a restricted project's wall would mean, said before Move is pressed.
  let wall = '';
  if (v && typeof flWallCrossOf === 'function') {
    const to = v === '__new__' ? '\u0000new' : target;
    const name = pid => ((db.projects || []).find(p => p.id === pid) || {}).name || 'a restricted project';
    const xs = _fmMove.ids.map(id => (db.formulations || []).find(f => f.id === id)).filter(Boolean)
      .map(f => flWallCrossOf('formulation', f, { ...f, projectId: to })).filter(Boolean);
    const out = xs.find(x => x.out), into = xs.find(x => x.into);
    if (out) wall = (typeof flCanCrossWalls === 'function' && flCanCrossWalls())
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.420a0eec46", { defaultValue: "These leave {{p0}} (restricted): everyone in the workspace will see them, with their batches and results. This is logged.", p0: name(out.out) }) : (` These leave ${name(out.out)} (restricted): everyone in the workspace will see them, with their batches and results. This is logged.`))
      : ` ${FL_WALL_CROSS_MSG}`;
    else if (into) wall = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.5cb1ec3972", { defaultValue: "{{p0}} is restricted: people outside it will no longer see these formulas, or their batches and results.", p0: name(into.into) }) : (` ${name(into.into)} is restricted: people outside it will no longer see these formulas, or their batches and results.`));
  }
  note.textContent = ((already ? `${already} of these ${already === 1 ? 'is' : 'are'} already there and stay as they are.` : '') + wall).trim();
  // MV1: moving into a restricted project, the open records that would still point at these.
  const refsBox = document.getElementById('fm-move-refs');
  if (refsBox) {
    const R = typeof _flRestrictedIds === 'function' ? _flRestrictedIds() : new Set();
    const moving = !!document.getElementById('fm-move-designs')?.checked ? (_fmMove.designs || []) : [];
    _fmMove.refs = (target && R.has(target) && typeof flOpenRefsInto === 'function') ? flOpenRefsInto(_fmMove.ids, target, moving) : null;
    refsBox.innerHTML = _fmMove.refs ? flOpenRefsHtml(_fmMove.refs, 'fm-move-unref') : '';
  }
}
function _fmMoveUndo(undo, afterFn) {
  let n = 0;
  (undo.forms || []).forEach(([id, pid]) => { try { updateFormulation(id, { projectId: pid, versionNote: 'Move to project undone' }); n++; } catch (_) {} });
  (undo.designs || []).forEach(([id, pid]) => { try { updateDoeDesign(id, { projectId: pid || null }); } catch (_) {} });
  try { if (typeof afterFn === 'function') afterFn(); } catch (_) {}
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.2c33df61e0", { defaultValue: "Moved {{p0}} formula{{p1}} back.", p0: n, p1: n === 1 ? '' : 's' }) : (`Moved ${n} formula${n === 1 ? '' : 's'} back.`)));
}

//   3. Require type-to-confirm ("DELETE N") for batches of 10+
//   4. Always remind that deleted items move to Trash (restorable)
function bulkDeleteFormulas() {
  const ids = getBulkSelected(_formBulkRegion());
  if (!ids.length) return;
  const items = ids.map(id => db.formulations.find(f => f.id === id)).filter(Boolean);
  if (!items.length) return;
  const n = items.length;
  const idSet = new Set(ids);

  // Item list (first 8, then a count of the remainder).
  const sample = items.slice(0, 8).map(f => `<li>${esc(f.name || f.uid || '—')}</li>`).join('');
  const more = n > 8 ? `<li style="color:var(--text-muted)">…and ${n - 8} more</li>` : '';

  // Sub-formula reference check — warn if any selected formula is used as a
  // sub-formula elsewhere (live links break; historical pins stay intact).
  const refsByTarget = {};
  (db.formulations || []).forEach(f => {
    if (idSet.has(f.id)) return;
    (f.composition || []).forEach(c => {
      if (c.formulationId && idSet.has(c.formulationId)) {
        (refsByTarget[c.formulationId] ||= new Set()).add(f.name || f.uid || '—');
      }
    });
  });
  const refTargets = Object.keys(refsByTarget);
  const allRefForms = new Set();
  Object.values(refsByTarget).forEach(s => s.forEach(x => allRefForms.add(x)));
  let refWarning = '';
  if (refTargets.length > 0) {
    const sampleRefs = refTargets.slice(0, 3).map(fid => {
      const target = items.find(f => f.id === fid);
      const refs = [...refsByTarget[fid]];
      return `<li><strong>${esc(target?.name || '—')}</strong> — used in ${refs.length} other formula${refs.length===1?'':'s'} (${esc(refs.slice(0,2).join(', '))}${refs.length>2?`, +${refs.length-2}`:''})</li>`;
    }).join('');
    refWarning = `<div style="margin-top:12px;padding:10px 12px;background:var(--dk-amber-bg2, #fef3c7);border:1px solid var(--dk-amber-line, #fcd34d);border-radius:6px;font-size:12.5px;line-height:1.5">
      <strong><span class="fl-warn" aria-hidden="true"></span> ${refTargets.length} of these are used as sub-formulas</strong> in ${allRefForms.size} other formula${allRefForms.size===1?'':'s'}. Those live links will render as “[deleted sub-formula]” until you restore. Historical version snapshots stay intact.
      <ul style="margin:8px 0 0;padding-left:18px">${sampleRefs}${refTargets.length>3?`<li style="color:var(--text-muted)">…and ${refTargets.length-3} more</li>`:''}</ul>
    </div>`;
  }

  // What was made from them (35m): the single delete named these, the bulk one did not.
  const made = { b: 0, s: 0, t: 0 };
  ids.forEach(fid => { const r = _formulaReferences(fid); made.b += r.batches.length; made.s += r.samples.length; made.t += r.tests.length; });
  const madeBits = [made.b ? `${made.b} batch${made.b === 1 ? '' : 'es'}` : '', made.s ? `${made.s} sample${made.s === 1 ? '' : 's'}` : '', made.t ? `${made.t} test report${made.t === 1 ? '' : 's'}` : ''].filter(Boolean);
  const madeWarning = madeBits.length
    ? `<div style="margin-top:12px;padding:10px 12px;background:var(--dk-amber-bg2, #fef3c7);border:1px solid var(--dk-amber-line, #fcd34d);border-radius:6px;font-size:12.5px;line-height:1.5"><strong><span class="fl-warn" aria-hidden="true"></span> ${madeBits.join(', ')}</strong> were made from these formulas. They stay, but show no formula (and no composition, procedure or cost) until you restore.</div>`
    : '';

  // No gate: it goes to Trash, so the count on the button is enough. Message is HTML concatenated WITHOUT inter-tag whitespace so the
  // modal body's white-space:pre-wrap doesn't render blank gaps between blocks.
  const message =
    `<p style="margin:0 0 10px">${(n === 1 ? 'You can recover this in Trash.' : 'You can recover these in Trash.')}</p>` +
    `<ul style="margin:0;padding-left:18px;font-size:13px;max-height:220px;overflow:auto">${sample}${more}</ul>` +
    refWarning + madeWarning;
  confirmDataAction({
    title: `Delete ${n} formula${n === 1 ? '' : 's'}?`,
    message,
    confirmLabel: `Delete ${n}`,
    danger: true,
    onConfirm: () => {
      ids.forEach(id => deleteFormulation(id));
      _fCompareIds = _fCompareIds.filter(id => !idSet.has(id));  // drop deleted from shared selection
      flKeepScroll(renderFormulations);
    },
  });
}

// Analysis panel (toggleFormulaAnalysis, _setAnalysisOpen,
// _analysisShellHtml, switchAnalysisTab, _renderAnalysisTab, pivot
// table, ingredient map, compare table, exportCompareCSV,
// exportDOEMatrix, compareSendToAssembler, …) moved to
// js/views/formulations-analyze.js. State vars (_fAnalysisOpen,
// _fCompareIds, _fCompareTransposed, …) remain at the top of this
// file since formBulkAnalyze in the core section reads them.
// formulations-analyze.js loads AFTER this file in index.html.

// ============================================================
// FORMULATION FORM MODAL (create + edit)
// ============================================================
// Set true by a "Save anyway?" confirm so the next save pass skips the soft
// validation gates (dup-name, 100% composition). Reset on modal open + after
// a successful save. Replaces native confirm() (suppressed in the webview).
let _ffForceSave = false;
let _ffRefsDecided = null;   // MV1: the move-in confirm's answer, for the save it re-runs

// Datalist helper for single-value Formula fields (family, application,
// owner, regulatoryCategory, type). Pulls unique non-empty values across
// every existing formula so as the user types, prior values auto-suggest.
// Optional `seed` parameter prepends a starter list (e.g. canonical
// Regulatory Category values) for fields where existing data is sparse.
// A starting list for a new workspace's Formula type (dogfood 15 Dec: ▾ opened nothing). The lab's own types join it.
const _FF_TYPE_STARTERS = [(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.a30d01b871", { defaultValue: "Adhesive" }) : ('Adhesive')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.9f96939771", { defaultValue: "Bar" }) : ('Bar')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.618752077d", { defaultValue: "Beverage" }) : ('Beverage')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.432385e5b5", { defaultValue: "Candle" }) : ('Candle')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.f6ca4f35dc", { defaultValue: "Coating" }) : ('Coating')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.59e4041af7", { defaultValue: "Cream" }) : ('Cream')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.c5a03da915", { defaultValue: "Emulsion" }) : ('Emulsion')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.4c344356a1", { defaultValue: "Gel" }) : ('Gel')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.4e438f2ec8", { defaultValue: "Ink" }) : ('Ink')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.c8ad8fa7c8", { defaultValue: "Lotion" }) : ('Lotion')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.2ea9897d88", { defaultValue: "Paint" }) : ('Paint')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.ed9d801aad", { defaultValue: "Powder" }) : ('Powder')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.d73859d796", { defaultValue: "Sealant" }) : ('Sealant')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.a742344c9c", { defaultValue: "Shampoo" }) : ('Shampoo')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.055e4726bf", { defaultValue: "Soap" }) : ('Soap')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.b0da59e7b6", { defaultValue: "Solution" }) : ('Solution')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.0bf378a41e", { defaultValue: "Tablet" }) : ('Tablet'))];
function _ffDatalistFromField(fieldName, seed) {
  const fromData = (db.formulations || [])
    .map(f => (f && typeof f[fieldName] === 'string') ? f[fieldName].trim() : '')
    .filter(Boolean);
  const all = [...new Set([...(seed || []), ...fromData])].sort((a, b) => a.localeCompare(b));
  return all.map(v => `<option value="${esc(v)}"></option>`).join('');
}

// Datalist helper for the Tags multi-value field. Flattens every tag
// array across every formula into a unique sorted list so a tag typed
// on Formula A is suggested on Formula B.
function _ffDatalistTags() {
  const seen = new Set();
  (db.formulations || []).forEach(f => {
    (Array.isArray(f?.tags) ? f.tags : []).forEach(t => {
      const s = (typeof t === 'string') ? t.trim() : '';
      if (s) seen.add(s);
    });
  });
  return [...seen].sort((a, b) => a.localeCompare(b))
    .map(v => `<option value="${esc(v)}"></option>`).join('');
}

// Details section of the New / Edit Formula modal (build 32d): the optional
// descriptive fields sit below Composition, collapsed on a new formula and
// open when editing one that already has any of them filled in.
function _ffHasDetails(f) {
  if (!f) return false;
  const fd = f.finishedDensity;
  return !!(f.type || f.family || f.application || f.owner || f.regulatoryCategory
    || (f.tags && f.tags.length) || f.shelfLifeMonths != null || !!f.releasePanelId
    || (fd && isFinite(parseFloat(fd.value))) || (f.description || '').trim()
    || !!(f.stabilityPulls && ((f.stabilityPulls.long || []).length || (f.stabilityPulls.accel || []).length)));
}

function flSampleInsteadOfFormula() {
  // The formula form's way out for a product with no known recipe: its name carries over to a new sample.
  const val = id => ((document.getElementById(id) || {}).value || '').trim();
  const name = val('ff-name');
  closeModal();
  openSampleModal();
  const el = document.getElementById('sm-name');
  if (el && name) { el.value = name; el.dispatchEvent(new Event('input', { bubbles: true })); }
}
function openFormulationModal(id, defaultProjectId) {
  _ffForceSave = false; _ffRefsDecided = null;
  const f = id ? db.formulations.find(x => x.id === id) : null;
  // Seed composition rows: existing rows if editing, one blank row if new
  _fmComp = f?.composition?.length ? JSON.parse(JSON.stringify(f.composition))
                                    : [{ ingredientId: '', amount: '', unit: 'wt%', role: '' }];

  const ingOptions = flSortByLabel(db.ingredients, 'name').map(i =>
    `<option value="${i.id}">${esc(i.name)}</option>`).join('');

  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.31be1fe353", { defaultValue: "{{p0}} Formula", p0: f ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.7792265732", { defaultValue: "Edit" }) : ('Edit')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.b488c558fa", { defaultValue: "New" }) : ('New')) }) : (`${f ? 'Edit' : 'New'} Formula`)), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.7baf7818ed", { defaultValue: "{{p0}} <!-- The top (Jun, 2026-10-20: \"non-composition portion takes half of the page\"): two rows, Name + ID, then Project · Version · Status; the hints are tips. --> <div class=\"ff-top\"> <div class=\"form-group ff-top-name\"> <label>Formula Name *</label> {{p1}} </div> {{p2}} <div class=\"form-group\"> <label{{p3}}>Project{{p4}}</label> <div style=\"display:flex;gap:6px;align-items:stretch\"> <select id=\"ff-project\" style=\"flex:1\" onchange=\"_ffRefreshNameHint();_ffProjectChanged()\"> <option value=\"\">— No Project —</option> {{p5}} {{p6}} </select> <button type=\"button\" class=\"btn btn-secondary\" onclick=\"ffToggleNewProject()\" style=\"white-space:nowrap\" title=\"Create a project\">+ New</button> </div> </div> <div class=\"form-group\"> <label>Version label <span class=\"ff-tip\" data-tip=\"Your own label (1.0, 2.1-alpha…). Every save is also kept automatically in the Versions tab.\" aria-label=\"About the version label\">ⓘ</span></label> <input id=\"ff-ver\" value=\"{{p7}}\" placeholder=\"1.0\" /> </div> <div class=\"form-group\"> <label>Status</label> {{p8}} </div> <div id=\"ff-new-proj-panel\" style=\"display:none;grid-column:1/-1;padding:12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:10px\"> <div style=\"font-size:12px;font-weight:600;color:var(--dk-blue-fg, #2563eb);margin-bottom:8px\">Create New Project</div> <div style=\"display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px\"> <div><label style=\"font-size:12px;color:var(--text-muted)\">Name *</label><input id=\"ff-np-name\" placeholder=\"Project name\" style=\"width:100%;margin-top:2px;padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:13px\" /></div> <div><label style=\"font-size:12px;color:var(--text-muted)\">Status</label> <select id=\"ff-np-status\" style=\"width:100%;margin-top:2px;padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:13px\"> {{p9}} </select> </div> </div> <div style=\"margin-bottom:8px\"><label style=\"font-size:12px;color:var(--text-muted)\">Description</label><input id=\"ff-np-desc\" placeholder=\"Optional description\" style=\"width:100%;margin-top:2px;padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:13px\" /></div> <button type=\"button\" class=\"btn btn-primary btn-sm\" onclick=\"ffCreateAndSelectProject()\">Create & Select</button> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"ffToggleNewProject()\">Cancel</button> </div> </div> <hr class=\"section-divider\" /> <!-- Wrapper so the tour's Composition stop can light the whole section: the \"+ Add row\" button (which lives up in this header, not in the table), the rows themselves and the totals. The spotlight re-measures every frame, so the hole grows as rows are added. --> <div id=\"ff-comp-section\"> <div class=\"ff-comp-head\"> <span class=\"section-title\">Composition *</span> <div class=\"ff-comp-tools\"> <span id=\"ff-total-label\" style=\"font-size:12px;color:var(--text-muted)\"></span> <span class=\"fl-undo-group\" role=\"group\" aria-label=\"Undo / redo\"> <button type=\"button\" id=\"ff-undo\" onclick=\"fmCompUndo()\" disabled data-tip=\"Undo (⌘Z)\" aria-label=\"Undo\"><svg viewBox=\"0 0 16 16\" aria-hidden=\"true\"><path d=\"M5.5 3.5 2.5 6.5l3 3\"/><path d=\"M3 6.5h6.75a3.75 3.75 0 0 1 0 7.5H7.5\"/></svg></button> <button type=\"button\" id=\"ff-redo\" onclick=\"fmCompRedo()\" disabled data-tip=\"Redo (⇧⌘Z)\" aria-label=\"Redo\"><svg viewBox=\"0 0 16 16\" aria-hidden=\"true\"><path d=\"M10.5 3.5l3 3-3 3\"/><path d=\"M13 6.5H6.25a3.75 3.75 0 0 0 0 7.5H8.5\"/></svg></button> </span> {{p10}} <span id=\"ff-comp-add-slot\">{{p11}}</span> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"fmPasteToggle()\">Paste rows</button> </div> </div> <div id=\"ff-paste\" class=\"ff-paste\" style=\"display:none\"> <div class=\"ff-paste-help\">One row per line: ingredient, amount, unit. Names and CAS numbers match your library.</div> <textarea id=\"ff-paste-text\" rows=\"5\" placeholder=\"e.g. Water&#9;78.8&#9;wt%\" oninput=\"fmPastePreview()\"></textarea> <div id=\"ff-paste-recipes\" class=\"ff-paste-recipes\"></div> <div id=\"ff-paste-preview\" class=\"ff-paste-preview\"></div> <div class=\"ff-paste-actions\"><button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"fmPasteToggle(false)\">Cancel</button> <button type=\"button\" id=\"ff-paste-add\" class=\"btn btn-primary btn-sm\" onclick=\"fmPasteApply()\" disabled>Add rows</button></div> </div> {{p12}} <div style=\"overflow-x:auto\"> <table style=\"width:100%;border-collapse:collapse;font-size:13px\"> <thead> <tr style=\"background:var(--dk-subtle, #f8fafc)\"> <th style=\"text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:35%\">Ingredient</th> <th style=\"text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:14%\">Amount</th> <th style=\"text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:12%\">Unit</th> <th style=\"text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted)\">Role</th> <th style=\"width:32px;border-bottom:2px solid var(--border)\"></th> </tr> </thead> <tbody id=\"ff-comp-body\" data-parent-id=\"{{p13}}\"> {{p14}} </tbody> </table> </div> <div id=\"ff-comp-warning\" style=\"color:var(--danger);font-size:12px;margin-top:6px;display:none\">At least one row (ingredient or sub-formula) with an amount is required.</div> <div id=\"ff-cost-live\" class=\"fl-cost\" style=\"display:none;margin-top:6px;font-size:12px;color:var(--text-muted)\"></div> <div id=\"ff-rx-live\" class=\"ff-rx-live\" style=\"display:none;margin-top:6px;font-size:12px;color:var(--text-muted)\"></div> <div id=\"ff-mixed-basis-warning\" style=\"display:none;margin-top:6px;padding:7px 10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);border-radius:6px;font-size:12px;color:var(--dk-amber-fg, #92400e);line-height:1.45\"><span class=\"fl-warn\" aria-hidden=\"true\"></span> <strong>Mixed units.</strong> This mixes percentage rows (wt% / vol%) with absolute rows (g, lb, mL, pieces…). They can't share one 100% basis, so no meaningful total — put every row on a single basis (all % or all weights) before saving.</div> </div><!-- /ff-comp-section --> <hr class=\"section-divider\" /> {{p15}} <hr class=\"section-divider\" /> <div style=\"display:flex;align-items:center;justify-content:space-between;margin-bottom:8px\"> <span class=\"section-title\">Custom Fields</span> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"ffAddCustomField()\">+ Add Field</button> </div> {{p16}} <div id=\"ff-custom-fields\"> {{p17}} </div> <div id=\"ff-cf-empty\" style=\"font-size:12px;color:var(--dk-faint, #94a3b8);padding:4px 0;{{p18}}\">No custom fields. Click \"+ Add Field\" to define your own.</div> {{p19}}", p0: f && typeof flPackageEditNoteHtml === 'function' ? flPackageEditNoteHtml(f) : '', p1: f ? `<input id="ff-name" value="${esc(f.name || '')}" placeholder="Formula name" required />`
          : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.706045922c", { defaultValue: "<div style=\"display:flex;gap:6px;align-items:stretch\"> <input id=\"ff-name\" value=\"\" placeholder=\"e.g. {{p0}}\" required style=\"flex:1;min-width:0\" /> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"ffSuggestName()\" data-tip=\"Next name in the series this project (or your latest formulas) already use. Click again for another\" style=\"white-space:nowrap;height:38px\"><span class=\"fl-ar fl-redo\"></span> Suggest</button> </div>", p0: esc(_ffSuggestNames(defaultProjectId || '')[0] || 'Formula #1') }) : (`<div style="display:flex;gap:6px;align-items:stretch">
          <input id="ff-name" value="" placeholder="e.g. ${esc(_ffSuggestNames(defaultProjectId || '')[0] || 'Formula #1')}" required style="flex:1;min-width:0" />
          <button type="button" class="btn btn-secondary btn-sm" onclick="ffSuggestName()" data-tip="Next name in the series this project (or your latest formulas) already use. Click again for another" style="white-space:nowrap;height:38px"><span class="fl-ar fl-redo"></span> Suggest</button>
        </div>`)), p2: uidFieldHtml('FORM', db.formulations, f?.uid, { inline: true }), p3: !f && Array.isArray(window.flMyCaps) && (db.projects || []).some(p => p && p.restricted === true) ? ` data-tip="This workspace has restricted projects, so a new formula names the project it belongs to"` : '', p4: !f && Array.isArray(window.flMyCaps) && (db.projects || []).some(p => p && p.restricted === true) ? ' *' : '', p5: flTrashedOptionHtml('project', f?.projectId, db.projects), p6: flSortByLabel(db.projects, 'name').map(p => `<option value="${p.id}" ${(f?.projectId || defaultProjectId || '') === p.id ? 'selected' : ''}>${esc(flProjOptionLabel(p))}</option>`).join(''), p7: esc(f?.version || ''), p8: otherSelectHtml('ff-status', typeof flFormulaStatusChoices === 'function' ? flFormulaStatusChoices(['Draft','Active','Under Review','Approved','Archived'], f?.status) : ['Draft','Active','Under Review','Approved','Archived'], f?.status||'Draft'), p9: ['Active','On Hold','Completed','Archived'].map(s=>`<option>${s}</option>`).join(''), p10: f ? '' : '<span id="ff-start-from-row" class="ff-start-from" style="display:none"></span>', p11: _fmCompAddSlotHtml(f?.id || null), p12: f ? '' : '<div id="ff-start-note" class="ff-start-note" style="display:none"></div>', p13: f?.id || '', p14: _fmComp.map((row, i) => fmCompRowHtml(row, i, ingOptions, { parentId: f?.id || null, projectId: (f ? f.projectId : defaultProjectId) || '' })).join(''), p15: flFoldHtml('ff-details', 'Details', 'Type · Family · Application · Regulatory · Owner · Tags · Shelf life · Density · Release panel · Pulls · Description', _ffHasDetails(f), `
      ${f ? '' : '<div id="ff-proj-fill-note" class="ff-proj-fill-note" style="display:none"></div>'}
      <div class="form-grid">
        <div class="form-group">
          <label>Formula type</label>
          <input id="ff-type" list="ff-type-list" value="${esc(f?.type || '')}" placeholder="e.g. Bar, Cream, Coating, Adhesive" />
          <datalist id="ff-type-list">${_ffDatalistFromField('type', _FF_TYPE_STARTERS)}</datalist>
        </div>
        <div class="form-group">
          <label data-tip="A sibling group sharing a chassis">Family</label>
          <input id="ff-family" list="ff-family-list" value="${esc(f?.family || '')}" placeholder="e.g. Granola bars, Interior latex" />
          <datalist id="ff-family-list">${_ffDatalistFromField('family')}</datalist>
        </div>
        <div class="form-group">
          <label data-tip="Intended use">Application</label>
          <input id="ff-application" list="ff-application-list" value="${esc(f?.application || '')}" placeholder="e.g. Topical face cream, day use" />
          <datalist id="ff-application-list">${_ffDatalistFromField('application')}</datalist>
        </div>
        <div class="form-group">
          <label data-tip="Which label the Label tab shows">Label</label>
          <select id="ff-label-kind" data-fl-form-dd="asis">
            ${(typeof FL_LABEL_KINDS !== 'undefined' ? FL_LABEL_KINDS : ['auto']).map(k => `<option value="${k}"${(f?.labelKind || 'auto') === k ? ' selected' : ''}>${esc(FL_LABEL_KIND_LABELS[k] || k)}${k === 'auto' && typeof flLabelKindDefault === 'function' && flLabelKindDefault() !== 'auto' ? ` (lab default: ${esc(FL_LABEL_KIND_LABELS[flLabelKindDefault()] || '')})` : ''}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label>Regulatory category</label>
          <input id="ff-reg-cat" list="ff-reg-cat-list" value="${esc(f?.regulatoryCategory || '')}" placeholder="e.g. Food, Cosmetic, Industrial" />
          <datalist id="ff-reg-cat-list">${_ffDatalistFromField('regulatoryCategory', ['Cosmetic','OTC Drug','Medical Device','Food','Industrial','Other'])}</datalist>
        </div>
        ${typeof flFrFormulaFieldsHtml === 'function' ? flFrFormulaFieldsHtml(f) : ''}
        <div class="form-group">
          <label data-tip="Responsible chemist">Owner</label>
          <input id="ff-owner" value="${esc(f?.owner || '')}" placeholder="Who owns this formula" data-fl-person="formulations.owner" />
        </div>
        <div class="form-group">
          <label data-tip="Comma-separated">Tags</label>
          <input id="ff-tags" list="ff-tags-list" data-fl-multi value="${esc((f?.tags || []).join(', '))}" placeholder="e.g. trial, EU-compliant, customer-XYZ" />
          <datalist id="ff-tags-list">${_ffDatalistTags()}</datalist>
        </div>
        <div class="form-group">
          <label>Shelf life</label>
          <div style="display:flex;gap:6px;align-items:center">
            <input id="ff-shelf-life" type="number" min="0" step="any" value="${f?.shelfLifeMonths ?? ''}" placeholder="e.g. 24" oninput="_ffPullsHint()" style="width:90px" />
            <span style="color:var(--text-muted);font-size:12px">months</span>
          </div>
          <div style="font-size:11px;color:var(--text-muted);margin-top:3px" data-tip="Finished-goods expiry runs from each batch date; Stability judges projected shelf life against it.">Sets finished-goods expiry and the Stability target.</div>
        </div>

        <div class="form-group">
          <label data-tip="Of the mixed product">Finished density</label>
          <div style="display:flex;gap:6px;align-items:center">
            <input id="ff-fin-density" type="number" min="0" step="any" value="${f?.finishedDensity?.value ?? ''}" placeholder="${(() => { const e = (typeof _idealMixDensity === 'function' && f) ? _idealMixDensity(f) : null; return (e != null && isFinite(e)) ? (+e.toFixed(4)) + ' est.' : 'e.g. 1.052'; })()}" style="width:110px" />
            <span style="color:var(--text-muted);font-size:12px">g/mL @</span>
            <input id="ff-fin-density-temp" type="number" step="any" value="${f?.finishedDensity?.temp ?? ''}" placeholder="20" style="width:56px" />
            <span style="color:var(--text-muted);font-size:12px">°C</span>
          </div>
          ${(() => {
            const fd = f?.finishedDensity;
            const H = (text, tip) => `<div style="font-size:11px;color:var(--text-muted);margin-top:3px" data-tip="${esc(tip)}">${text}</div>`;
            if (fd && isFinite(parseFloat(fd.value))) {
              const bu = fd.batchId ? (db.batches.find(x => x.id === fd.batchId)?.uid || null) : null;
              return H(`${fd.source === 'measured' ? 'Measured' : 'Entered'}${bu ? ' on ' + esc(bu) : ''}${fd.date ? ' · ' + esc(fd.date) : ''}; blank: the ideal-mix estimate.`, 'Clear it to fall back to the ideal-mix estimate.');
            }
            return H('Blank: the ideal-mix estimate.', 'The ideal-mix estimate assumes volumes add up. A measured value makes 250 mL weigh out exactly; or adopt one from a batch\u2019s Density field.');
          })()}
        </div>
        <div class="form-group">
          <label data-tip="The panel a batch of this formula is released on">Release panel</label>
          <select id="ff-release-panel">
            <option value="">Every panel used (default)</option>
            ${flSortByLabel((db.templates || []).filter(t => t && !t._trashed), 'name').map(t => `<option value="${esc(t.id)}"${f && f.releasePanelId === t.id ? ' selected' : ''}>${esc(t.name || t.uid)}</option>`).join('')}
          </select>
          <div style="font-size:11px;color:var(--text-muted);margin-top:3px">A batch's CoA needs this panel's required results.</div>
        </div>
        <div class="form-group span-2">
          <label data-tip="Stability’s Time points follow it">Stability pulls</label>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
            <span style="color:var(--text-muted);font-size:12px">Long-term</span>
            <input id="ff-pulls-long" value="${esc(_ffPullsText(f, 'long'))}" placeholder="${esc(_ffPullsStd(f?.shelfLifeMonths))}" style="flex:2 1 220px;min-width:160px" />
            <span style="color:var(--text-muted);font-size:12px;margin-left:8px">35 °C and up</span>
            <input id="ff-pulls-acc" value="${esc(_ffPullsText(f, 'accel'))}" placeholder="${esc(_ffPullsStd(null, true))}" style="flex:1 1 110px;min-width:96px" />
          </div>
          <div style="font-size:11px;color:var(--text-muted);margin-top:3px">Months from T₀, or weeks as 1, 2, 4 wk. Blank keeps the standard schedule shown.</div>
        </div>
        <div class="form-group span-2">
          <label>Description</label>
          <textarea id="ff-desc">${esc(f?.description || '')}</textarea>
        </div>
      </div>`), p16: typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('ff-cf-name-list', 'formulations.customFields[].name') : '', p17: (f?.customFields||[]).map(cf => ffCustomFieldRowHtml(cf.name, cf.value)).join(''), p18: (f?.customFields||[]).length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.bcddfaaf8b", { defaultValue: "display:none" }) : ('display:none')) : '', p19: f ? `<div class="form-group" style="margin-top:14px;border-top:1px solid var(--border);padding-top:12px">
      ${typeof flReasonNeeded === 'function' && flReasonNeeded('formulation', f)
        ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.4cc24ba94b", { defaultValue: "<label>Reason for change <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">(required: this formula is {{p0}}; recorded in the audit trail and version history)</span></label>", p0: flReviewState(f) === 'approved' ? 'approved' : 'released' }) : (`<label>Reason for change <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(required: this formula is ${flReviewState(f) === 'approved' ? 'approved' : 'released'}; recorded in the audit trail and version history)</span></label>`))
        : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.5164b5a0e4", { defaultValue: "<label>What changed? <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">(optional; appears in version history)</span></label>" }) : (`<label>What changed? <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(optional; appears in version history)</span></label>`))}
      <input id="ff-version-note" placeholder="e.g. dropped salt 1% → 0.5%, retested for stability" />
    </div>` : '' }) : (`
    ${f && typeof flPackageEditNoteHtml === 'function' ? flPackageEditNoteHtml(f) : ''}
    <!-- The top (Jun, 2026-10-20: "non-composition portion takes half of the page"): two rows, Name + ID,
         then Project · Version · Status; the hints are tips. -->
    <div class="ff-top">
      <div class="form-group ff-top-name">
        <label>Formula Name *</label>
        ${f ? `<input id="ff-name" value="${esc(f.name || '')}" placeholder="Formula name" required />`
          : `<div style="display:flex;gap:6px;align-items:stretch">
          <input id="ff-name" value="" placeholder="e.g. ${esc(_ffSuggestNames(defaultProjectId || '')[0] || 'Formula #1')}" required style="flex:1;min-width:0" />
          <button type="button" class="btn btn-secondary btn-sm" onclick="ffSuggestName()" data-tip="Next name in the series this project (or your latest formulas) already use. Click again for another" style="white-space:nowrap;height:38px"><span class="fl-ar fl-redo"></span> Suggest</button>
        </div>`}
      </div>
      ${uidFieldHtml('FORM', db.formulations, f?.uid, { inline: true })}
      <div class="form-group">
        <label${!f && Array.isArray(window.flMyCaps) && (db.projects || []).some(p => p && p.restricted === true) ? ` data-tip="This workspace has restricted projects, so a new formula names the project it belongs to"` : ''}>Project${!f && Array.isArray(window.flMyCaps) && (db.projects || []).some(p => p && p.restricted === true) ? ' *' : ''}</label>
        <div style="display:flex;gap:6px;align-items:stretch">
          <select id="ff-project" style="flex:1" onchange="_ffRefreshNameHint();_ffProjectChanged()">
            <option value="">— No Project —</option>
            ${flTrashedOptionHtml('project', f?.projectId, db.projects)}
            ${flSortByLabel(db.projects, 'name').map(p => `<option value="${p.id}" ${(f?.projectId || defaultProjectId || '') === p.id ? 'selected' : ''}>${esc(flProjOptionLabel(p))}</option>`).join('')}
          </select>
          <button type="button" class="btn btn-secondary" onclick="ffToggleNewProject()" style="white-space:nowrap" title="Create a project">+ New</button>
        </div>
      </div>
      <div class="form-group">
        <label>Version label <span class="ff-tip" data-tip="Your own label (1.0, 2.1-alpha…). Every save is also kept automatically in the Versions tab." aria-label="About the version label">ⓘ</span></label>
        <input id="ff-ver" value="${esc(f?.version || '')}" placeholder="1.0" />
      </div>
      <div class="form-group">
        <label>Status</label>
        ${otherSelectHtml('ff-status', typeof flFormulaStatusChoices === 'function' ? flFormulaStatusChoices(['Draft','Active','Under Review','Approved','Archived'], f?.status) : ['Draft','Active','Under Review','Approved','Archived'], f?.status||'Draft')}
      </div>
        <div id="ff-new-proj-panel" style="display:none;grid-column:1/-1;padding:12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:10px">
          <div style="font-size:12px;font-weight:600;color:var(--dk-blue-fg, #2563eb);margin-bottom:8px">Create New Project</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px">
            <div><label style="font-size:12px;color:var(--text-muted)">Name *</label><input id="ff-np-name" placeholder="Project name" style="width:100%;margin-top:2px;padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:13px" /></div>
            <div><label style="font-size:12px;color:var(--text-muted)">Status</label>
              <select id="ff-np-status" style="width:100%;margin-top:2px;padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:13px">
                ${['Active','On Hold','Completed','Archived'].map(s=>`<option>${s}</option>`).join('')}
              </select>
            </div>
          </div>
          <div style="margin-bottom:8px"><label style="font-size:12px;color:var(--text-muted)">Description</label><input id="ff-np-desc" placeholder="Optional description" style="width:100%;margin-top:2px;padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:13px" /></div>
          <button type="button" class="btn btn-primary btn-sm" onclick="ffCreateAndSelectProject()">Create & Select</button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="ffToggleNewProject()">Cancel</button>
        </div>
    </div>

    <hr class="section-divider" />
    <!-- Wrapper so the tour's Composition stop can light the whole section: the
         "+ Add row" button (which lives up in this header, not in the table),
         the rows themselves and the totals. The spotlight re-measures every
         frame, so the hole grows as rows are added. -->
    <div id="ff-comp-section">
    <div class="ff-comp-head">
      <span class="section-title">Composition *</span>
      <div class="ff-comp-tools">
        <span id="ff-total-label" style="font-size:12px;color:var(--text-muted)"></span>
        <span class="fl-undo-group" role="group" aria-label="Undo / redo">
          <button type="button" id="ff-undo" onclick="fmCompUndo()" disabled data-tip="Undo (⌘Z)" aria-label="Undo"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3.5 2.5 6.5l3 3"/><path d="M3 6.5h6.75a3.75 3.75 0 0 1 0 7.5H7.5"/></svg></button>
          <button type="button" id="ff-redo" onclick="fmCompRedo()" disabled data-tip="Redo (⇧⌘Z)" aria-label="Redo"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 3.5l3 3-3 3"/><path d="M13 6.5H6.25a3.75 3.75 0 0 0 0 7.5H8.5"/></svg></button>
        </span>
        ${f ? '' : '<span id="ff-start-from-row" class="ff-start-from" style="display:none"></span>'}
        <span id="ff-comp-add-slot">${_fmCompAddSlotHtml(f?.id || null)}</span>
        <button type="button" class="btn btn-secondary btn-sm" onclick="fmPasteToggle()">Paste rows</button>
      </div>
    </div>
    <div id="ff-paste" class="ff-paste" style="display:none">
      <div class="ff-paste-help">One row per line: ingredient, amount, unit. Names and CAS numbers match your library.</div>
      <textarea id="ff-paste-text" rows="5" placeholder="e.g. Water&#9;78.8&#9;wt%" oninput="fmPastePreview()"></textarea>
      <div id="ff-paste-recipes" class="ff-paste-recipes"></div>
      <div id="ff-paste-preview" class="ff-paste-preview"></div>
      <div class="ff-paste-actions"><button type="button" class="btn btn-secondary btn-sm" onclick="fmPasteToggle(false)">Cancel</button> <button type="button" id="ff-paste-add" class="btn btn-primary btn-sm" onclick="fmPasteApply()" disabled>Add rows</button></div>
    </div>
    ${f ? '' : '<div id="ff-start-note" class="ff-start-note" style="display:none"></div>'}
    <div style="overflow-x:auto">
      <table style="width:100%;border-collapse:collapse;font-size:13px">
        <thead>
          <tr style="background:var(--dk-subtle, #f8fafc)">
            <th style="text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:35%">Ingredient</th>
            <th style="text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:14%">Amount</th>
            <th style="text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:12%">Unit</th>
            <th style="text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted)">Role</th>
            <th style="width:32px;border-bottom:2px solid var(--border)"></th>
          </tr>
        </thead>
        <tbody id="ff-comp-body" data-parent-id="${f?.id || ''}">
          ${_fmComp.map((row, i) => fmCompRowHtml(row, i, ingOptions, { parentId: f?.id || null, projectId: (f ? f.projectId : defaultProjectId) || '' })).join('')}
        </tbody>
      </table>
    </div>
    <div id="ff-comp-warning" style="color:var(--danger);font-size:12px;margin-top:6px;display:none">At least one row (ingredient or sub-formula) with an amount is required.</div>
    <div id="ff-cost-live" class="fl-cost" style="display:none;margin-top:6px;font-size:12px;color:var(--text-muted)"></div>
    <div id="ff-rx-live" class="ff-rx-live" style="display:none;margin-top:6px;font-size:12px;color:var(--text-muted)"></div>
    <div id="ff-mixed-basis-warning" style="display:none;margin-top:6px;padding:7px 10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);border-radius:6px;font-size:12px;color:var(--dk-amber-fg, #92400e);line-height:1.45"><span class="fl-warn" aria-hidden="true"></span> <strong>Mixed units.</strong> This mixes percentage rows (wt% / vol%) with absolute rows (g, lb, mL, pieces…). They can't share one 100% basis, so no meaningful total — put every row on a single basis (all % or all weights) before saving.</div>

    </div><!-- /ff-comp-section -->
    <hr class="section-divider" />
    ${flFoldHtml('ff-details', 'Details', 'Type · Family · Application · Regulatory · Owner · Tags · Shelf life · Density · Release panel · Pulls · Description', _ffHasDetails(f), `
      ${f ? '' : '<div id="ff-proj-fill-note" class="ff-proj-fill-note" style="display:none"></div>'}
      <div class="form-grid">
        <div class="form-group">
          <label>Formula type</label>
          <input id="ff-type" list="ff-type-list" value="${esc(f?.type || '')}" placeholder="e.g. Bar, Cream, Coating, Adhesive" />
          <datalist id="ff-type-list">${_ffDatalistFromField('type', _FF_TYPE_STARTERS)}</datalist>
        </div>
        <div class="form-group">
          <label data-tip="A sibling group sharing a chassis">Family</label>
          <input id="ff-family" list="ff-family-list" value="${esc(f?.family || '')}" placeholder="e.g. Granola bars, Interior latex" />
          <datalist id="ff-family-list">${_ffDatalistFromField('family')}</datalist>
        </div>
        <div class="form-group">
          <label data-tip="Intended use">Application</label>
          <input id="ff-application" list="ff-application-list" value="${esc(f?.application || '')}" placeholder="e.g. Topical face cream, day use" />
          <datalist id="ff-application-list">${_ffDatalistFromField('application')}</datalist>
        </div>
        <div class="form-group">
          <label data-tip="Which label the Label tab shows">Label</label>
          <select id="ff-label-kind" data-fl-form-dd="asis">
            ${(typeof FL_LABEL_KINDS !== 'undefined' ? FL_LABEL_KINDS : ['auto']).map(k => `<option value="${k}"${(f?.labelKind || 'auto') === k ? ' selected' : ''}>${esc(FL_LABEL_KIND_LABELS[k] || k)}${k === 'auto' && typeof flLabelKindDefault === 'function' && flLabelKindDefault() !== 'auto' ? ` (lab default: ${esc(FL_LABEL_KIND_LABELS[flLabelKindDefault()] || '')})` : ''}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label>Regulatory category</label>
          <input id="ff-reg-cat" list="ff-reg-cat-list" value="${esc(f?.regulatoryCategory || '')}" placeholder="e.g. Food, Cosmetic, Industrial" />
          <datalist id="ff-reg-cat-list">${_ffDatalistFromField('regulatoryCategory', ['Cosmetic','OTC Drug','Medical Device','Food','Industrial','Other'])}</datalist>
        </div>
        ${typeof flFrFormulaFieldsHtml === 'function' ? flFrFormulaFieldsHtml(f) : ''}
        <div class="form-group">
          <label data-tip="Responsible chemist">Owner</label>
          <input id="ff-owner" value="${esc(f?.owner || '')}" placeholder="Who owns this formula" data-fl-person="formulations.owner" />
        </div>
        <div class="form-group">
          <label data-tip="Comma-separated">Tags</label>
          <input id="ff-tags" list="ff-tags-list" data-fl-multi value="${esc((f?.tags || []).join(', '))}" placeholder="e.g. trial, EU-compliant, customer-XYZ" />
          <datalist id="ff-tags-list">${_ffDatalistTags()}</datalist>
        </div>
        <div class="form-group">
          <label>Shelf life</label>
          <div style="display:flex;gap:6px;align-items:center">
            <input id="ff-shelf-life" type="number" min="0" step="any" value="${f?.shelfLifeMonths ?? ''}" placeholder="e.g. 24" oninput="_ffPullsHint()" style="width:90px" />
            <span style="color:var(--text-muted);font-size:12px">months</span>
          </div>
          <div style="font-size:11px;color:var(--text-muted);margin-top:3px" data-tip="Finished-goods expiry runs from each batch date; Stability judges projected shelf life against it.">Sets finished-goods expiry and the Stability target.</div>
        </div>

        <div class="form-group">
          <label data-tip="Of the mixed product">Finished density</label>
          <div style="display:flex;gap:6px;align-items:center">
            <input id="ff-fin-density" type="number" min="0" step="any" value="${f?.finishedDensity?.value ?? ''}" placeholder="${(() => { const e = (typeof _idealMixDensity === 'function' && f) ? _idealMixDensity(f) : null; return (e != null && isFinite(e)) ? (+e.toFixed(4)) + ' est.' : 'e.g. 1.052'; })()}" style="width:110px" />
            <span style="color:var(--text-muted);font-size:12px">g/mL @</span>
            <input id="ff-fin-density-temp" type="number" step="any" value="${f?.finishedDensity?.temp ?? ''}" placeholder="20" style="width:56px" />
            <span style="color:var(--text-muted);font-size:12px">°C</span>
          </div>
          ${(() => {
            const fd = f?.finishedDensity;
            const H = (text, tip) => `<div style="font-size:11px;color:var(--text-muted);margin-top:3px" data-tip="${esc(tip)}">${text}</div>`;
            if (fd && isFinite(parseFloat(fd.value))) {
              const bu = fd.batchId ? (db.batches.find(x => x.id === fd.batchId)?.uid || null) : null;
              return H(`${fd.source === 'measured' ? 'Measured' : 'Entered'}${bu ? ' on ' + esc(bu) : ''}${fd.date ? ' · ' + esc(fd.date) : ''}; blank: the ideal-mix estimate.`, 'Clear it to fall back to the ideal-mix estimate.');
            }
            return H('Blank: the ideal-mix estimate.', 'The ideal-mix estimate assumes volumes add up. A measured value makes 250 mL weigh out exactly; or adopt one from a batch\u2019s Density field.');
          })()}
        </div>
        <div class="form-group">
          <label data-tip="The panel a batch of this formula is released on">Release panel</label>
          <select id="ff-release-panel">
            <option value="">Every panel used (default)</option>
            ${flSortByLabel((db.templates || []).filter(t => t && !t._trashed), 'name').map(t => `<option value="${esc(t.id)}"${f && f.releasePanelId === t.id ? ' selected' : ''}>${esc(t.name || t.uid)}</option>`).join('')}
          </select>
          <div style="font-size:11px;color:var(--text-muted);margin-top:3px">A batch's CoA needs this panel's required results.</div>
        </div>
        <div class="form-group span-2">
          <label data-tip="Stability’s Time points follow it">Stability pulls</label>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
            <span style="color:var(--text-muted);font-size:12px">Long-term</span>
            <input id="ff-pulls-long" value="${esc(_ffPullsText(f, 'long'))}" placeholder="${esc(_ffPullsStd(f?.shelfLifeMonths))}" style="flex:2 1 220px;min-width:160px" />
            <span style="color:var(--text-muted);font-size:12px;margin-left:8px">35 °C and up</span>
            <input id="ff-pulls-acc" value="${esc(_ffPullsText(f, 'accel'))}" placeholder="${esc(_ffPullsStd(null, true))}" style="flex:1 1 110px;min-width:96px" />
          </div>
          <div style="font-size:11px;color:var(--text-muted);margin-top:3px">Months from T₀, or weeks as 1, 2, 4 wk. Blank keeps the standard schedule shown.</div>
        </div>
        <div class="form-group span-2">
          <label>Description</label>
          <textarea id="ff-desc">${esc(f?.description || '')}</textarea>
        </div>
      </div>`)}

    <hr class="section-divider" />
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
      <span class="section-title">Custom Fields</span>
      <button type="button" class="btn btn-secondary btn-sm" onclick="ffAddCustomField()">+ Add Field</button>
    </div>
    ${typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('ff-cf-name-list', 'formulations.customFields[].name') : ''}
    <div id="ff-custom-fields">
      ${(f?.customFields||[]).map(cf => ffCustomFieldRowHtml(cf.name, cf.value)).join('')}
    </div>
    <div id="ff-cf-empty" style="font-size:12px;color:var(--dk-faint, #94a3b8);padding:4px 0;${(f?.customFields||[]).length ? 'display:none' : ''}">No custom fields. Click "+ Add Field" to define your own.</div>

    ${f ? `<div class="form-group" style="margin-top:14px;border-top:1px solid var(--border);padding-top:12px">
      ${typeof flReasonNeeded === 'function' && flReasonNeeded('formulation', f)
        ? `<label>Reason for change <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(required: this formula is ${flReviewState(f) === 'approved' ? 'approved' : 'released'}; recorded in the audit trail and version history)</span></label>`
        : `<label>What changed? <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(optional; appears in version history)</span></label>`}
      <input id="ff-version-note" placeholder="e.g. dropped salt 1% → 0.5%, retested for stability" />
    </div>` : ''}
  `)), () => {
    const name = document.getElementById('ff-name').value.trim();
    if (!name) { flRefuse('Formula name is required.', 'ff-name'); return false; }
    const uid = v('modal-uid').trim();
    const uidErr = validateUid(uid, f?.id);
    if (uidErr) { flRefuse(uidErr, 'modal-uid'); return false; }
    // W8 (Team walls): in a workspace with a restricted project a new formula names its project, so
    // nothing meant for a restricted project lands unfiled, where everyone sees it.
    if (!f && !(v('ff-project') || '') && Array.isArray(window.flMyCaps) && (db.projects || []).some(p => p && p.restricted === true)) {
      flRefuse('Pick a project: this workspace has restricted projects, so a new formula names the project it belongs to.', 'ff-project');
      return false;
    }
    // Soft duplicate-name+version+project guard. Versioned variants in the
    // same project are the common collision; matching all three is rare and
    // almost always a typo.
    const verIn   = (v('ff-ver') || '').trim();
    const projIn  = v('ff-project') || '';
    const dup = db.formulations.find(x =>
      x.id !== f?.id &&
      (x.name || '').trim().toLowerCase() === name.toLowerCase() &&
      (x.version || '').trim().toLowerCase() === verIn.toLowerCase() &&
      (x.projectId || '') === projIn
    );
    if (dup && !_ffForceSave) {
      const projName = projIn ? (db.projects.find(p => p.id === projIn)?.name || '') : 'no project';
      const details = [dup.uid, verIn ? `v${verIn}` : 'no version', projName].filter(Boolean).join(', ');
      confirmDataAction({ title: 'Save anyway?', message: `A formula named "${esc(dup.name)}" already exists with the same version and project (${esc(details)}). Save as a separate record anyway?`, confirmLabel: 'Save anyway', danger: true, onConfirm: () => { _ffForceSave = true; submitModal(); } });
      return false;
    }

    // MV1: an existing formula moving INTO a restricted project while open records still point at it.
    if (f && projIn !== (f.projectId || '') && !_ffRefsDecided && typeof flOpenRefsInto === 'function'
        && typeof _flRestrictedIds === 'function' && _flRestrictedIds().has(projIn)) {
      const refs = flOpenRefsInto([f.id], projIn, []);
      if (refs.designs.length || refs.formulas.length) {
        const pname = (db.projects.find(p => p.id === projIn) || {}).name || 'the restricted project';
        confirmDataAction({ title: `Move into ${esc(pname)}?`,
          message: `<p style="margin:0 0 6px;font-size:13px">${esc(pname)} is restricted: people outside it will no longer see this formula, or its batches and results.</p>${flOpenRefsHtml(refs, 'ff-move-unref')}`,
          confirmLabel: 'Move and save',
          onConfirm: () => { _ffRefsDecided = { remove: !!document.getElementById('ff-move-unref')?.checked, refs, pname }; submitModal(); } });
        return false;
      }
    }

    // Read composition from DOM. Each row's value carries an "ing:" or "sub:"
    // prefix to disambiguate ingredient vs sub-formula. For sub-formula rows
    // on an edit (f exists), run canIncludeSubFormula as a final cycle check
    // before saving.
    const rows = document.querySelectorAll('#ff-comp-body tr');
    const composition = [];
    let cycleAbort = null;
    let negAmountAbort = null;
    rows.forEach(tr => {
      const raw = tr.querySelector('.ff-ing')?.value || '';
      const amount = tr.querySelector('.ff-amt')?.value;
      if (!raw || amount === '') return;
      const [kind, refId] = raw.split(':');
      const parsedAmt = parseFloat(amount);
      // Composition rows feed cost + scale-to-batch + property rollups; a
      // negative amount propagates into all three as silent bad data. Catch
      // at save time instead of patching every downstream consumer.
      if (Number.isFinite(parsedAmt) && parsedAmt < 0) {
        negAmountAbort = 'Composition amounts can’t be negative.';
        return;
      }
      const _badAmt = flBadAmount(amount, tr.querySelector('.ff-unit')?.value);
      if (_badAmt) {
        negAmountAbort = _badAmt === 'too large' ? `An amount of ${amount} is too large.` : 'Composition amounts must be numbers.';
        return;
      }
      const entry = {
        amount: parsedAmt,
        unit: tr.querySelector('.ff-unit')?.value || 'wt%',
        role: _readRoleField(tr, 'ff-role'),
      };
      // Preserve range/notes set via the rich per-row editor — the lean
      // inline grid has no column for them, so carry them through untouched.
      if (tr.dataset.minAmount != null && tr.dataset.minAmount !== '') {
        const mn = parseFloat(tr.dataset.minAmount); if (isFinite(mn)) entry.minAmount = mn;
      }
      if (tr.dataset.maxAmount != null && tr.dataset.maxAmount !== '') {
        const mx = parseFloat(tr.dataset.maxAmount); if (isFinite(mx)) entry.maxAmount = mx;
      }
      if (tr.dataset.notes) entry.notes = tr.dataset.notes;
      if (kind === 'sub') {
        if (f && typeof canIncludeSubFormula === 'function') {
          const gate = canIncludeSubFormula(f.id, refId);
          if (!gate.ok) { cycleAbort = gate.reason; return; }
        }
        entry.formulationId = refId;
      } else {
        entry.ingredientId = refId;
      }
      composition.push(entry);
    });
    if (cycleAbort) { flRefuse(`Cannot save: ${cycleAbort}.`); return false; }
    if (negAmountAbort) { flRefuse(negAmountAbort); return false; }
    // A row nobody touched is saved exactly as it was stored (stability drill, 29 Nov: setting the pull schedule on an
    // approved formula re-wrote "18.000" as 18 and "%" as "wt%", and the server read it as a recipe change and dropped
    // the approval). Same ingredient, same number, same unit meaning, same role: the stored row stands.
    if (f && Array.isArray(f.composition)) {
      const pct = u => { const t = String(u || 'wt%').trim(); return t === '%' ? 'wt%' : t; };
      composition.forEach((e, i) => {
        const o = f.composition[i];
        if (!o || (o.ingredientId || null) !== (e.ingredientId || null) || (o.formulationId || null) !== (e.formulationId || null)) return;
        if (parseFloat(o.amount) !== e.amount || pct(o.unit) !== pct(e.unit) || String(o.role || '') !== String(e.role || '')) return;
        composition[i] = { ...o, ...(e.minAmount != null ? { minAmount: e.minAmount } : {}), ...(e.maxAmount != null ? { maxAmount: e.maxAmount } : {}), ...(e.notes ? { notes: e.notes } : {}) };
      });
    }

    if (composition.length === 0) {
      const warn = document.getElementById('ff-comp-warning');
      // Reset the text: the mixed-basis block below borrows this same element.
      // A bought product has no recipe to type: a sample with no formula takes its tests (round 14).
      warn.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.443d84cbc4", { defaultValue: "At least one row (ingredient or sub-formula) with an amount is required.{{p0}}", p0: f ? '' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.e2fbf58581", { defaultValue: "Testing a competitor's product? <a onclick=\"flSampleInsteadOfFormula()\" style=\"cursor:pointer;color:var(--primary);text-decoration:underline\">Add it as a sample</a> instead: no formula needed." }) : (` Testing a competitor's product? <a onclick="flSampleInsteadOfFormula()" style="cursor:pointer;color:var(--primary);text-decoration:underline">Add it as a sample</a> instead: no formula needed.`)) }) : (`At least one row (ingredient or sub-formula) with an amount is required.${f ? '' : ` Testing a competitor's product? <a onclick="flSampleInsteadOfFormula()" style="cursor:pointer;color:var(--primary);text-decoration:underline">Add it as a sample</a> instead: no formula needed.`}`));
      warn.style.display = '';
      // Also surface it on the bottom bar — the inline warning lives inside the
      // Composition section, which may be scrolled off-screen, so a save that
      // "does nothing" otherwise looks like a bug. Matches the cycle / negative-
      // amount aborts just above, which already toast.
      flRefuse('Add at least one ingredient (or sub-formula) with an amount before saving.');
      try { warn.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) {}
      return false;
    }
    // Hard block: fractional units (wt% / vol%) and absolute ones (g, mL, ppm…)
    // cannot share a table. "50 wt% + 10 g" has no defined meaning without a
    // batch size, and the flatten resolves a mixed table by pooling every row
    // into kilograms — where a wt% row contributes its RAW number, so the same
    // "50 wt%" reads 99.98% beside 10 g, 83% beside 10 kg and 0.5% beside
    // 10 ton. Cost, the flattened composition, MCP and the DOE matrix all read
    // that. Deliberately NOT overridable, unlike the sum-to-100 confirms: those
    // save a value that is merely unusual, this would save one with no correct
    // interpretation. Mixing wt% WITH vol% stays allowed — density reconciles it.
    const _isFracUnit = (u) => {
      const t = String(u == null ? 'wt%' : u).trim().toLowerCase();
      return t.startsWith('wt') || t.startsWith('vol') || t === '%';
    };
    // A counted part marked "Not mixed in" (1 wick) beside the % rows is outside the 100%, not an absolute row (3 Dec).
    const _asideMix = typeof flCountedAside === 'function' ? flCountedAside(composition) : new Set();
    const _fracUnits = [...new Set(composition.filter(c => _isFracUnit(c.unit)).map(c => c.unit || 'wt%'))];
    const _absUnits  = [...new Set(composition.filter(c => !_isFracUnit(c.unit) && !_asideMix.has(c)).map(c => c.unit || ''))];
    if (_fracUnits.length && _absUnits.length) {
      const warn = document.getElementById('ff-comp-warning');
      const msg = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.220adc3ae3", { defaultValue: "{{p0}}Pick one basis — percentages for a recipe, or absolute amounts throughout for a fixed batch.", p0: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.6df4fd71f3", { defaultValue: "Composition mixes percentages ({{p0}}) with absolute amounts ({{p1}}).", p0: _fracUnits.join(', '), p1: _absUnits.join(', ') }) : (`Composition mixes percentages (${_fracUnits.join(', ')}) with absolute amounts (${_absUnits.join(', ')}). `)) }) : (`Composition mixes percentages (${_fracUnits.join(', ')}) with absolute amounts (${_absUnits.join(', ')}). ` +
                  `Pick one basis — percentages for a recipe, or absolute amounts throughout for a fixed batch.`));
      if (warn) {
        warn.textContent = msg;
        warn.style.display = '';
        try { warn.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) {}
      }
      flRefuse('Can’t mix percentages and absolute amounts in one composition.');
      return false;
    }
    document.getElementById('ff-comp-warning').style.display = 'none';

    const customFields = [];
    document.querySelectorAll('#ff-custom-fields .ff-cf-row').forEach(row => {
      const name = row.querySelector('.ff-cf-name')?.value.trim();
      const val  = row.querySelector('.ff-cf-val')?.value.trim();
      if (name) customFields.push({ name, value: val || '' });
    });

    // Soft 100% sanity check. Three branches:
    //   1) All wt% (or all vol%, or all %): naive sum. If in 50–150 band but
    //      not 100, prompt.
    //   2) Mixed wt% + vol% with densities: convert via volume conservation
    //      (_mixedBasisMassTotal) and check the converted mass total.
    //   3) Mixed wt% + vol% but densities missing: prompt a basis warning.
    // Skips when any row uses an absolute unit (g, mL, ppm, etc.).
    const isPercentUnit = u => {
      const s = String(u || '').toLowerCase();
      return s === 'wt%' || s === 'vol%' || s === '%';
    };
    // Counted rows beside the % rows (1 wick) sit outside the 100% and out of this check (flCountedAside).
    const _aside100 = typeof flCountedAside === 'function' ? flCountedAside(composition) : new Set();
    const _pctRows = composition.filter(c => !_aside100.has(c));
    const allPercent = _pctRows.every(c => isPercentUnit(c.unit));
    const hasWtPct  = _pctRows.some(c => /^(wt%|%)$/i.test(c.unit || ''));
    const hasVolPct = _pctRows.some(c => /^vol%$/i.test(c.unit || ''));
    // Sum-to-100 check. Range widened from the legacy 50-150 window to
    // 10-1000 so extreme typos (e.g. sum=200% from duplicated rows, sum=15%
    // from forgotten balance row) also surface the confirm modal. The narrow
    // original missed cases where the value was clearly wrong but outside
    // 50-150 — stress-test 2026-05-31 caught a 150%-exact sum going through
    // silent renormalization. _ffForceSave is the one-time "I know what I'm
    // doing" escape hatch for unusual unit systems.
    if (allPercent && hasWtPct && hasVolPct) {
      // Branch 2 / 3 — mixed bases
      const mixed = _mixedBasisMassTotal(_pctRows);
      if (mixed.ok) {
        const t = mixed.total;
        if (t >= 10 && t <= 1000 && Math.abs(t - 100) > 0.01 && !_ffForceSave) {
          confirmDataAction({ title: 'Save anyway?', message: `Composition mass total (after wt% / vol% conversion via density) is ${t.toFixed(2)}%, not 100%. Save anyway?`, confirmLabel: 'Save anyway', danger: true, onConfirm: () => { _ffForceSave = true; submitModal(); } });
          return false;
        }
      } else if (!_ffForceSave) {
        confirmDataAction({ title: 'Save anyway?', message: `Composition mixes wt% and vol%, but per-row densities aren't all available so basis can't be reconciled. Save anyway?`, confirmLabel: 'Save anyway', danger: true, onConfirm: () => { _ffForceSave = true; submitModal(); } });
        return false;
      }
    } else if (allPercent) {
      // Branch 1 — single basis
      const sum = _pctRows.reduce((s, c) => s + (parseFloat(c.amount) || 0), 0);
      if (sum >= 10 && sum <= 1000 && Math.abs(sum - 100) > 0.01 && !_ffForceSave) {
        confirmDataAction({ title: 'Save anyway?', message: `Composition total is ${sum.toFixed(2)}%, not 100%. Save anyway?`, confirmLabel: 'Save anyway', danger: true, onConfirm: () => { _ffForceSave = true; submitModal(); } });
        return false;
      }
    }

    // Stability pulls, read as Time points → Pull schedule reads them; a bad entry keeps the form open.
    const pulls = _ffPullsRead(f);
    if (pulls.error) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.11f5a41e8c", { defaultValue: "“{{p0}}” isn’t a number of months or weeks (e.g. 3, 6, 12 or 2 wk).", p0: pulls.error }) : (`“${pulls.error}” isn’t a number of months or weeks (e.g. 3, 6, 12 or 2 wk).`))); return false; }
    const versionNote = (v('ff-version-note') || '').trim();
    // Parse comma-separated tags into a deduped trimmed array. Empty
    // string → []. Multiple spaces / mixed casing get normalized on
    // entry so "Trial, trial " and "trial" are the same tag.
    const rawTags = (v('ff-tags') || '').split(',').map(t => t.trim()).filter(Boolean);
    const tags = [...new Set(rawTags)];
    const data = {
      uid, name, projectId: v('ff-project'),
      version: v('ff-ver'), status: getSelectOrOther('ff-status'), type: v('ff-type'), labelKind: v('ff-label-kind') || 'auto',
      family: (v('ff-family') || '').trim(),
      application: (v('ff-application') || '').trim(),
      shelfLifeMonths: (v('ff-shelf-life') || '') === '' ? null : parseFloat(v('ff-shelf-life')),
      // The panel a batch is released on (Jun, 30 Nov: "Formula's release panel"): the CoA requires its results only.
      releasePanelId: v('ff-release-panel') || null,
      // Finished (mixed-product) density → planning density for volume targets.
      // Typing a new value marks it 'manual'; re-saving the same value keeps its
      // provenance (measured on BATCH-xxxx); blank clears it.
      finishedDensity: (() => {
        const raw = (v('ff-fin-density') || '').trim();
        if (raw === '') return null;
        const val = parseFloat(raw);
        if (!isFinite(val) || val <= 0) return null;
        const temp = (v('ff-fin-density-temp') || '').trim() || null;
        const prev = f?.finishedDensity;
        const same = prev && Math.abs(parseFloat(prev.value) - val) < 5e-5;
        return same ? { ...prev, temp } : { value: val, temp, source: 'manual', batchId: null, date: flTodayIso() };
      })(),
      owner: (v('ff-owner') || '').trim(),
      regulatoryCategory: (v('ff-reg-cat') || '').trim(),
      ...(typeof flFrFormulaCollect === 'function' ? flFrFormulaCollect() : {}),   // IFRA category, product use (js/fragrance.js)
      tags,
      description: v('ff-desc'), customFields, composition,
      versionNote,
      ...(!f && _ffStartFromId ? { startedFromId: _ffStartFromId, ..._ffStartAlso() } : {}),
      ...(pulls.changed ? { stabilityPulls: pulls.value } : {}),   // only when it changed: no empty field on every formula
    };
    // 2F: refused here, with the form kept open (the write gate's refusal closed it, and what was typed went with it).
    const wall = typeof flWallCrossBlocked === 'function' ? flWallCrossBlocked('formulation', f, f ? { ...f, ...data } : data) : null;
    if (wall) { toast(wall); return false; }
    let savedForm = f;
    if (f && _ffRefsDecided && _ffRefsDecided.remove && typeof flRemoveFromDesigns === 'function') flRemoveFromDesigns(_ffRefsDecided.refs.designs, [f.id], _ffRefsDecided.pname);   // MV1
    // 3C-6 (0184): on approved or released work the note is the reason for change (blank: the save asks for one).
    if (f && versionNote && typeof flReasonNeeded === 'function' && flReasonNeeded('formulation', f) && window.__pro && window.__pro.setReason) window.__pro.setReason('formulation', f.id, versionNote);
    if (f) updateFormulation(f.id, data); else flCreatedToast(savedForm = createFormulation(data));
    if (f && typeof toast === 'function') {
      const _vn = (typeof getFormulaVersions === 'function') ? getFormulaVersions(f.id).length : 0;
      // Held behind "Reason for change": not saved yet, so no "saved" toast (dogfood 12 Dec, F14). The reason's Save says it.
      const _held = window.__pro && typeof window.__pro.reasonWaiting === 'function' && window.__pro.reasonWaiting();
      if (!_held) toast(_vn ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.bfebef76e5", { defaultValue: "Formula saved as version {{p0}}.", p0: _vn }) : (`Formula saved as version ${_vn}.`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.e3321795d1", { defaultValue: "Formula saved." }) : ('Formula saved.')));
    }
    _ffForceSave = false; _ffRefsDecided = null;
    // New formula → open its detail: fixes the sidebar highlight if it was created
    // from another section, and drops you into the formula you just made. Edits stay put.
    if (!f && savedForm && savedForm.id) { navigate('formulation-detail', savedForm.id); return; }
    if (currentView === 'formulation-detail') renderFormulationDetail(f.id);
    else if (currentView === 'formulations' || typeof navigate !== 'function') renderFormulations();
    // Edited from somewhere else (Projects' Columns view): redraw THAT page
    // rather than painting the Formulas list over it (38a).
    else navigate(currentView, (typeof _currentParams !== 'undefined') ? _currentParams : undefined, true);
  }, true); // wide modal
  // Run the total/mixed-basis check once on open so an ALREADY-mixed composition
  // shows its warning immediately (fmUpdateTotal is otherwise only fired on edits).
  try { fmUpdateTotal(); } catch (_) {}
  try { _fmHistReset(); } catch (_) {}
  // New formula in a project with formulas: its shared details and the Start from picker.
  _ffStartFromId = null;
  if (!f) { try { _ffProjectChanged(); } catch (_) {} }
  // New formula: start in Name (the ID is already suggested).
  if (!f) document.getElementById('ff-name')?.focus();
}

// ---- New formula in an existing project (Jun, 2026-10-20) --------------------
// "when adding a new formula to an existing project with existing formulas, is it a good idea to prefill
// the new formula form, even composition table (with some reminder)?" Two parts:
//  • the details a project's formulas share (Type, Family, Application, Regulatory category, Shelf life)
//    fill in when every formula there that sets one agrees, noted "from this project"; a field you typed
//    in is never touched, and changing the project redoes only what it filled;
//  • the composition is never copied silently: "Start from" offers Blank (default) or one of the
//    project's formulas (newest first). Picking one copies its composition and shared details, says
//    so above the table, and the new formula records startedFromId ("Started from …" on its page).
const _FF_SHARED_FIELDS = [
  { key: 'type', el: 'ff-type', label: 'Type' },
  { key: 'labelKind', el: 'ff-label-kind', label: 'Label' },
  { key: 'family', el: 'ff-family', label: 'Family' },
  { key: 'application', el: 'ff-application', label: 'Application' },
  { key: 'regulatoryCategory', el: 'ff-reg-cat', label: 'Regulatory category' },
  { key: 'shelfLifeMonths', el: 'ff-shelf-life', label: 'Shelf life' },
  // A project's stability program (Jun, 1 Nov): each side on its own, the same agree-or-blank rule.
  { key: 'stabilityPulls.long', el: 'ff-pulls-long', label: 'Pull schedule', get: x => _ffPullsText(x, 'long') },
  { key: 'stabilityPulls.accel', el: 'ff-pulls-acc', label: 'Pull schedule', get: x => _ffPullsText(x, 'accel') },
  // Start from a copy keeps the release panel (Jun, 10 Dec: a copy's first report opened on one blank row). A panel in Trash is left out.
  { key: 'releasePanelId', el: 'ff-release-panel', label: 'Release panel', get: x => (x && x.releasePanelId && (db.templates || []).some(t => t && t.id === x.releasePanelId && !t._trashed)) ? x.releasePanelId : '' },
];
// A formula's own pull months on one side as typed text ("3, 6, 12, 24"): long = below 35 °C, accel = 35 °C and up.
function _ffPullsText(f, side) {
  const a = f && f.stabilityPulls && Array.isArray(f.stabilityPulls[side]) ? f.stabilityPulls[side] : [];
  return typeof _stabPullsText === 'function' ? _stabPullsText(a) : a.join(', ');
}
// The standard schedule, as Time points uses it: long-term to the shelf life (else 36 months), 35 °C and up to 6.
function _ffPullsStd(shelf, accel) {
  if (typeof _stabTpLadder !== 'function') return '';
  const m = parseFloat(shelf);
  return _stabTpLadder(accel ? 40 : 25, isFinite(m) && m > 0 ? m : null).join(', ');
}
// The long-term placeholder follows the Shelf life box.
function _ffPullsHint() {
  const el = typeof document !== 'undefined' && document.getElementById('ff-pulls-long');
  if (el) el.placeholder = _ffPullsStd(document.getElementById('ff-shelf-life')?.value);
}
// The two boxes as stabilityPulls: { value, changed } against the formula being edited, or { error: token }.
function _ffPullsRead(f) {
  if (typeof _stabTpParsePulls !== 'function' || !document.getElementById('ff-pulls-long')) return { changed: false };
  const long = _stabTpParsePulls(document.getElementById('ff-pulls-long').value);
  const accel = _stabTpParsePulls((document.getElementById('ff-pulls-acc') || {}).value);
  if (long.error || accel.error) return { error: long.error || accel.error };
  const value = (long.pulls.length || accel.pulls.length) ? { ...(long.pulls.length ? { long: long.pulls } : {}), ...(accel.pulls.length ? { accel: accel.pulls } : {}) } : null;
  const was = f && f.stabilityPulls && (_ffPullsText(f, 'long') || _ffPullsText(f, 'accel')) ? f.stabilityPulls : null;
  const key = x => x ? `${_ffPullsText({ stabilityPulls: x }, 'long')}|${_ffPullsText({ stabilityPulls: x }, 'accel')}` : '';
  return { value, changed: key(value) !== key(was) };
}
let _ffStartFromId = null;
function _ffProjectFormulas(projectId) {
  if (!projectId) return [];
  return (db.formulations || []).filter(x => x && !x._trashed && !x.deletedAt && x.projectId === projectId)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}
// Start from another project's formula (Jun, 17 Nov: a new project has none of its own, and new product work nearly
// always starts from one that exists; Dan had to Duplicate and move the copy). Grouped by project, newest first. A
// restricted project's formulas are offered only into that same project, unless you may cross walls.
function _ffOtherFormulas(projectId) {
  const cross = typeof flCanCrossWalls === 'function' && flCanCrossWalls();
  const proj = new Map((db.projects || []).map(p => [p.id, p]));
  const groups = new Map();
  (db.formulations || []).forEach(x => {
    if (!x || x._trashed || x.deletedAt || (projectId && x.projectId === projectId)) return;
    const p = x.projectId ? proj.get(x.projectId) : null;
    if (x.projectId && !p) return;
    if (p && p.restricted && !cross) return;
    const k = p ? p.name || p.uid || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.f758ba29f5", { defaultValue: "Project" }) : ('Project')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.981e8f3252", { defaultValue: "No project" }) : ('No project'));
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(x);
  });
  return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))
    .map(([name, forms]) => ({ name, forms: forms.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))) }));
}
// One value per field when every formula that sets it agrees; nothing when they differ or none sets it.
function _ffProjectShared(projectId) {
  const forms = _ffProjectFormulas(projectId), out = {};
  _FF_SHARED_FIELDS.forEach(({ key, get }) => {
    const vals = forms.map(x => get ? get(x) : x[key]).filter(v => v != null && String(v).trim() !== '').map(v => String(v).trim());
    const uniq = [...new Set(vals.map(v => v.toLowerCase()))];
    if (!vals.length || uniq.length !== 1) return;
    const n = new Map(); vals.forEach(v => n.set(v, (n.get(v) || 0) + 1));   // the spelling most used; a tie, the newest
    out[key] = [...n.entries()].sort((x, y) => y[1] - x[1])[0][0];
  });
  return out;
}
// Fill from a source of values; only fields that are empty or that this filled before.
function _ffFillShared(values, note) {
  const filled = [];
  _FF_SHARED_FIELDS.forEach(({ key, el, label }) => {
    const inp = document.getElementById(el);
    if (!inp) return;
    const mine = inp.dataset.flAutofill === '1';
    if (inp.value.trim() !== '' && !mine) return;   // typed by you: never touched
    const v = values[key];
    if (v != null && String(v) !== '') { inp.value = String(v); inp.dataset.flAutofill = '1'; if (!filled.includes(label)) filled.push(label); }
    else if (mine) { inp.value = ''; delete inp.dataset.flAutofill; }
  });
  const box = document.getElementById('ff-proj-fill-note');
  if (box) {
    box.style.display = filled.length ? '' : 'none';
    box.textContent = filled.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.95b433338c", { defaultValue: "{{p0}} filled in {{p1}}. {{p2}} if this one differs.", p0: filled.join(', '), p1: note, p2: filled.length === 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.91da4a3d86", { defaultValue: "Change it" }) : ('Change it')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.294547d7f5", { defaultValue: "Change any of them" }) : ('Change any of them')) }) : (`${filled.join(', ')} filled in ${note}. ${filled.length === 1 ? 'Change it' : 'Change any of them'} if this one differs.`)) : '';
  }
  // Details stays folded (the form's top is kept short); its one-line hint says what was filled.
  const hint = document.querySelector('#ff-details > .fl-fold-h .fl-fold-hint');
  if (hint) {
    if (hint.dataset.base == null) hint.dataset.base = hint.textContent;
    hint.textContent = filled.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.45013ebdb8", { defaultValue: "{{p0}} filled in {{p1}}", p0: filled.join(' · '), p1: note }) : (`${filled.join(' · ')} filled in ${note}`)) : hint.dataset.base;
  }
  try { _ffPullsHint(); } catch (_) {}   // a filled-in Shelf life moves the long-term placeholder
  return filled;
}
// User edits an auto-filled field: it's theirs from then on.
if (typeof document !== 'undefined') document.addEventListener('input', (e) => {
  const t = e.target;
  if (t && t.dataset && t.dataset.flAutofill === '1' && _FF_SHARED_FIELDS.some(x => x.el === t.id)) delete t.dataset.flAutofill;
});
function _ffProjectChanged() {
  if (!document.getElementById('ff-start-from-row')) return;   // editing an existing formula
  const pid = document.getElementById('ff-project')?.value || '';
  if (_ffStartFromId && !_ffProjectFormulas(pid).some(x => x.id === _ffStartFromId)
    && !_ffOtherFormulas(pid).some(g => g.forms.some(x => x.id === _ffStartFromId))) ffStartFrom('');
  if (!_ffStartFromId) _ffFillShared(_ffProjectShared(pid), 'from this project');
  _ffRefreshStartFrom(pid);
}
function _ffRefreshStartFrom(pid) {
  const row = document.getElementById('ff-start-from-row');
  if (!row) return;
  const forms = _ffProjectFormulas(pid), others = _ffOtherFormulas(pid);
  if (!forms.length && !others.length) { row.style.display = 'none'; row.innerHTML = ''; return; }
  const lbl = x => `${x.name || x.uid}${x.version ? ' v' + x.version : ''} (${x.uid || ''})`;
  row.style.display = '';
  // Beside + Add Row (Jun, 2026-10-20: "maybe combine start from with composition button"). The app's own picker
  // (Jun, 17 Nov: "should we use app picker?"): with other projects on offer the list is hundreds long, so it filters as
  // you type (a name, an ID, or a project's name) and shows each formula's project under it. Emptying it starts blank.
  const cur = _ffStartFromId ? (db.formulations || []).find(x => x.id === _ffStartFromId) : null;
  const opts = [
    ...(cur ? [{ value: 'Blank (start over)', key: '' }] : []),
    ...forms.map((x, i) => ({ value: lbl(x), sub: i === 0 ? 'This project · latest' : 'This project', key: x.id })),
    ...others.flatMap(g => g.forms.map(x => ({ value: lbl(x), sub: g.name, key: x.id }))),
  ];
  row.innerHTML = flComboHtml('ff-start-from', { value: cur ? lbl(cur) : '', placeholder: '⎘ Start from a formula…',
    attrs: `class="ff-start-select" aria-label="Start from an existing formula" onchange="_ffStartTyped(this)" data-tip="Copy a formula from any project: composition and details, optionally procedure and parameters. The original is untouched."` });
  flComboSet('ff-start-from', { options: opts, onPick: o => { if ((o.key || '') !== (_ffStartFromId || '')) ffStartFrom(o.key || ''); } });
}
// Typed, not picked: emptied means Blank; anything else that isn't a pick goes back to what is copied (or to empty).
function _ffStartTyped(inp) {
  setTimeout(() => {
    if (!document.body.contains(inp)) return;   // a pick redrew the row
    const cur = _ffStartFromId ? (db.formulations || []).find(x => x.id === _ffStartFromId) : null;
    if (!inp.value.trim()) { if (cur) ffStartFrom(''); return; }
    _ffRefreshStartFrom(document.getElementById('ff-project')?.value || '');
  }, 200);
}
// Said when the base is picked, not at Save (Jun, 30 Oct): a copied sub-formula from another restricted project
// is a new tie the person may not make (2F).
function _ffStartWallNote(src) {
  if (!src || typeof flWallCrossOf !== 'function' || flCanCrossWalls()) return '';
  const pid = document.getElementById('ff-project')?.value || '';
  const x = flWallCrossOf('formulation', null, { projectId: pid, composition: src.composition || [] });
  const text = x && x.ties.length ? flWallTieText('formulation', x.ties) : '';
  return text ? `<div class="ff-start-wall"><strong>You can't save it as it is.</strong> ${esc(text)} Remove that row, or ask the owner or a lab manager to make this formula.</div>` : '';
}
// What else a Start from copy carries (Jun, 16 Nov: "should we offer to transfer other information such as
// procedure, Params…"): the procedure's steps and the calculated-parameter rules, each its own ticked box in the
// note (the rules recalculate from the new composition). Custom fields fill into the form, where they can be
// edited. Properties and Safety follow the composition, so there is nothing of theirs to copy.
function _ffStartAlsoHtml(src) {
  const ns = (src.steps || []).length, np = (src.theoreticalParameters || []).length;
  // The Label tab's setup (serving, servings per container, costs): a variant of a 40 g bar is a 40 g bar (17 Nov).
  const nl = src.label && Object.keys(src.label).length ? src.label : null;
  if (!ns && !np && !nl) return '';
  const box = (id, label) => `<label class="ff-start-also-opt"><input type="checkbox" id="${id}" checked> ${label}</label>`;
  return `<div class="ff-start-also"><span>Also copy:</span>${ns ? box('ff-start-steps', `Procedure (${ns} step${ns === 1 ? '' : 's'})`) : ''}${np ? box('ff-start-params', `Calculated parameters (${np})`) : ''}${nl ? box('ff-start-label', `Label setup${nl.serving ? ` (${nl.serving} ${nl.unit === 'mL' ? 'mL' : 'g'} serving)` : ''}`) : ''}</div>`;
}
// The ticked extras as fields for the new formula (read at Save).
function _ffStartAlso() {
  const src = _ffStartFromId ? (db.formulations || []).find(x => x.id === _ffStartFromId) : null;
  const on = id => !!(document.getElementById(id) || {}).checked, out = {};
  if (!src) return out;
  if (on('ff-start-steps') && (src.steps || []).length) out.steps = JSON.parse(JSON.stringify(src.steps));
  if (on('ff-start-params') && (src.theoreticalParameters || []).length) out.theoreticalParameters = JSON.parse(JSON.stringify(src.theoreticalParameters));
  if (on('ff-start-label') && src.label && Object.keys(src.label).length) out.label = JSON.parse(JSON.stringify(src.label));
  return out;
}
// Custom fields: the source's rows, unless you have typed your own; Blank takes back only what this filled.
function _ffStartCustomFields(src) {
  const box = document.getElementById('ff-custom-fields');
  if (!box) return 0;
  const mine = box.dataset.flStart === '1';
  if (box.querySelector('.ff-cf-row') && !mine) return 0;
  const cfs = src ? (src.customFields || []).filter(c => c && c.name) : [];
  box.innerHTML = cfs.map(c => ffCustomFieldRowHtml(c.name, c.value)).join('');
  if (cfs.length) box.dataset.flStart = '1'; else delete box.dataset.flStart;
  try { ffUpdateCfEmpty(); } catch (_) {}
  return cfs.length;
}
if (typeof document !== 'undefined') document.addEventListener('input', (e) => {
  const box = e.target && e.target.closest && e.target.closest('#ff-custom-fields');
  if (box) delete box.dataset.flStart;   // edited: yours from then on
});
function ffStartFrom(id) {
  const src = id ? (db.formulations || []).find(x => x.id === id) : null;
  const tbody = document.getElementById('ff-comp-body');
  const note = document.getElementById('ff-start-note');
  if (!tbody) return;
  _ffStartFromId = src ? src.id : null;
  const parentId = tbody.dataset.parentId || null;
  const rows = (src && Array.isArray(src.composition) && src.composition.length)
    ? JSON.parse(JSON.stringify(src.composition)) : [{ ingredientId: '', amount: '', unit: 'wt%', role: '' }];
  tbody.innerHTML = rows.map((r, i) => fmCompRowHtml(r, i, '', { parentId })).join('');
  try { fmUpdateTotal(); } catch (_) {}
  try { _fmHistSchedule(0); } catch (_) {}   // Undo goes back to what was there
  if (src) {
    const vals = {}; _FF_SHARED_FIELDS.forEach(({ key, get }) => { const sv = get ? get(src) : src[key]; if (sv != null && String(sv) !== '') vals[key] = sv; });
    _ffFillShared(vals, `from ${src.uid || src.name}`);
  } else {
    _ffFillShared(_ffProjectShared(document.getElementById('ff-project')?.value || ''), 'from this project');
  }
  const nCf = _ffStartCustomFields(src);
  if (note) {
    note.style.display = src ? '' : 'none';
    note.innerHTML = src ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.127821d6ed", { defaultValue: "<span class=\"fl-warn\" aria-hidden=\"true\"></span> Composition copied from <strong>{{p0}}</strong> · {{p1}}{{p2}}. Check what differs before saving. The original stays as it is.{{p3}}{{p4}}{{p5}}", p0: esc(src.uid || ''), p1: esc(src.name || ''), p2: src.version ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.c4c3a5b5f9", { defaultValue: "v{{p0}}", p0: esc(src.version) }) : (' v' + esc(src.version))) : '', p3: nCf ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.aa877192e5", { defaultValue: "Its {{p0}} custom field{{p1}} filled in below.", p0: nCf, p1: nCf === 1 ? ' is' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.17b2879157", { defaultValue: "s are" }) : ('s are')) }) : (` Its ${nCf} custom field${nCf === 1 ? ' is' : 's are'} filled in below.`)) : '', p4: _ffStartAlsoHtml(src), p5: _ffStartWallNote(src) }) : (`<span class="fl-warn" aria-hidden="true"></span> Composition copied from <strong>${esc(src.uid || '')}</strong> · ${esc(src.name || '')}${src.version ? ' v' + esc(src.version) : ''}. Check what differs before saving. The original stays as it is.${nCf ? ` Its ${nCf} custom field${nCf === 1 ? ' is' : 's are'} filled in below.` : ''}${_ffStartAlsoHtml(src)}${_ffStartWallNote(src)}`)) : '';
  }
  _ffRefreshStartFrom(document.getElementById('ff-project')?.value || '');   // its first option says Blank / Start from…
}


// ---- Name suggestion (build 11c) -----------------------------------------
// Labs name formulas in numbered series — "Interior Matte #01, #02…",
// "Brightening Serum #13…" — so the useful suggestion is the NEXT member of a
// series already in use, in its own style (separator, zero padding):
//   • a project picked → that project's series, most-used first;
//   • no project → the series you added to most recently, then the others;
//   • nothing numbered yet → "<project name> #1" (or "Formula #1").
// Every suggestion is unique across the library (case-insensitive). The list is
// also the field's placeholder, so the hint is there before anyone clicks; the
// Suggest button fills it in and, clicked again, moves to the next series.
function _ffSuggestNames(projectId) {
  const all = db.formulations || [];
  const taken = new Set(all.map(f => String(f.name || '').trim().toLowerCase()));
  const pool = projectId ? all.filter(f => f.projectId === projectId) : all;
  const series = new Map();
  pool.forEach(f => {
    const m = /^(.*?\S)(\s*[#№-]\s*|\s+)(\d+)\s*$/.exec(String(f.name || '').trim());
    if (!m) return;
    const key = m[1].toLowerCase();
    const g = series.get(key) || { stem: m[1], sep: m[2], pad: m[3].length, max: 0, n: 0, last: '' };
    g.max = Math.max(g.max, parseInt(m[3], 10));
    g.pad = Math.max(g.pad, m[3].length);
    g.n++;
    const t = String(f.createdAt || f.updatedAt || '');
    if (t > g.last) g.last = t;
    series.set(key, g);
  });
  const groups = [...series.values()].sort(projectId
    ? (a, b) => (b.n - a.n) || (b.last > a.last ? 1 : -1)
    : (a, b) => (b.last > a.last ? 1 : b.last < a.last ? -1 : b.n - a.n));
  const next = (stem, sep, pad, from) => {
    for (let k = from; k < from + 1000; k++) {
      const name = `${stem}${sep}${String(k).padStart(pad, '0')}`;
      if (!taken.has(name.toLowerCase())) return name;
    }
    return '';
  };
  const out = groups.map(g => next(g.stem, g.sep, g.pad, g.max + 1)).filter(Boolean);
  const p = projectId ? (db.projects || []).find(x => x.id === projectId) : null;
  if (!out.length) out.push(next((p && p.name) || 'Formula', ' #', 1, 1));
  // More to cycle through (Jun, 21 Oct: Suggest "stopped advancing" with one name): the project's own series
  // when it isn't one already, a trial of the newest formula here, and today's date. None already used.
  const add = (t) => { t = String(t || '').trim(); if (t && !taken.has(t.toLowerCase()) && !out.some(x => x.toLowerCase() === t.toLowerCase())) out.push(t); };
  if (p && p.name && !series.has(String(p.name).toLowerCase())) add(next(p.name, ' #', 1, pool.length + 1));
  const newest = pool.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0];
  const base = newest ? String(newest.name || '').trim().replace(/(\s*[#№-]\s*|\s+)\d+\s*$/, '') : '';
  if (base) add(next(`${base} — trial`, ' ', 1, 1));
  const d = new Date();
  add(`${(p && p.name) || base || 'Formula'} — ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  return out.slice(0, 8);
}
let _ffNameSuggestAt = -1;
function ffSuggestName() {
  const inp = document.getElementById('ff-name');
  if (!inp) return;
  const list = _ffSuggestNames(document.getElementById('ff-project')?.value || '');
  if (!list.length) return;
  // Clicked again on our own suggestion → the next series; otherwise the first.
  const cur = list.indexOf(inp.value.trim());
  _ffNameSuggestAt = cur >= 0 ? (cur + 1) % list.length : 0;
  inp.value = list[_ffNameSuggestAt];
  inp.focus();
  inp.select();
}
// Project changed: the placeholder follows (a typed name is never touched).
function _ffRefreshNameHint() {
  const inp = document.getElementById('ff-name');
  if (!inp || !inp.parentElement || !inp.parentElement.querySelector('button[onclick="ffSuggestName()"]')) return;
  const first = _ffSuggestNames(document.getElementById('ff-project')?.value || '')[0];
  inp.placeholder = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.attr.placeholder.19c9b7c649", { defaultValue: "e.g. {{p0}}", p0: first || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.attr.placeholder.db186a9bc6", { defaultValue: "Formula #1" }) : ('Formula #1')) }) : ('e.g. ' + (first || 'Formula #1')));
}

function ffToggleNewProject() {
  const panel = document.getElementById('ff-new-proj-panel');
  if (panel) panel.style.display = panel.style.display === 'none' ? '' : 'none';
}

function ffCreateAndSelectProject() {
  const name = document.getElementById('ff-np-name')?.value.trim();
  if (!name) { flRefuse('Project name is required.', 'ff-np-name'); return; }
  const p = createProject({
    name,
    status: document.getElementById('ff-np-status')?.value || 'Active',
    description: document.getElementById('ff-np-desc')?.value.trim() || ''
  });
  const sel = document.getElementById('ff-project');
  if (sel) {
    const opt = document.createElement('option');
    opt.value = p.id; opt.textContent = p.name; opt.selected = true;
    sel.appendChild(opt);
  }
  document.getElementById('ff-new-proj-panel').style.display = 'none';
}

function ffCustomFieldRowHtml(name = '', value = '') {
  return `<div class="ff-cf-row" style="display:flex;gap:6px;margin-bottom:6px;align-items:center">
    <input class="ff-cf-name" list="ff-cf-name-list" value="${esc(name)}" placeholder="Field name (e.g. Batch Size)" style="flex:1;padding:6px 8px;border:1px solid var(--border);border-radius:10px;font-size:13px" />
    <input class="ff-cf-val"  value="${esc(value)}" placeholder="Value" style="flex:1;padding:6px 8px;border:1px solid var(--border);border-radius:10px;font-size:13px" />
    <span onclick="this.closest('.ff-cf-row').remove();ffUpdateCfEmpty()" style="cursor:pointer;color:var(--dk-faint, #94a3b8);font-size:18px;font-weight:700;padding:0 4px;line-height:1;user-select:none" title="Remove field">×</span>
  </div>`;
}

function ffAddCustomField() {
  const container = document.getElementById('ff-custom-fields');
  if (!container) return;
  container.insertAdjacentHTML('beforeend', ffCustomFieldRowHtml());
  ffUpdateCfEmpty();
  container.querySelectorAll('.ff-cf-row:last-child .ff-cf-name')[0]?.focus();
}

function ffUpdateCfEmpty() {
  const container = document.getElementById('ff-custom-fields');
  const empty = document.getElementById('ff-cf-empty');
  if (!container || !empty) return;
  empty.style.display = container.querySelectorAll('.ff-cf-row').length ? 'none' : '';
}

// Walk every entity that holds a reference to this formula. Returns a
// shape both delete-confirm flows render — the detail page's "✕ Delete"
// and the list/kebab confirmDelete() call. Sub-formula refs are the
// scariest case (other formulas' composition rows go dangling and
// rollups silently break — same shape as the trashed-subformula gap we
// already surfaced as 'deleted-subformula' in _flattenComposition).
// Batch + sample counts are softer (their detail pages just lose the
// formula-side fields until restored from Trash). All three are
// info-only — proceeding with delete is fine because the formula goes
// to Trash, not oblivion, and restore reconnects everything.
function _formulaReferences(formId) {
  const subFormulaParents = (db.formulations || []).filter(f =>
    f.id !== formId && (f.composition || []).some(c => c.formulationId === formId));
  const batches = (db.batches || []).filter(b => b.formulationId === formId);
  const samples = (db.samples || []).filter(s => s.formulationId === formId);
  // Test reports hang off samples; they lose the formula too (35m).
  const sids = new Set(samples.map(s => s.id));
  const tests = (db.testResults || []).filter(t => sids.has(t.sampleId));
  return { subFormulaParents, batches, samples, tests };
}

// Build the cascade-impact paragraph for the delete-confirm modal.
// Returns '' when nothing references the formula — caller falls back to
// the plain "Delete X? Moves to Trash" message in that case.
function _formulaDeleteCascadeMsg(formId) {
  const { subFormulaParents, batches, samples, tests } = _formulaReferences(formId);
  if (!subFormulaParents.length && !batches.length && !samples.length) return '';
  const parts = [];
  if (subFormulaParents.length) {
    const names = subFormulaParents.slice(0, 5).map(f => `• ${esc(f.name || f.uid || '—')}`).join('\n');
    const more = subFormulaParents.length > 5 ? `\n• …and ${subFormulaParents.length - 5} more` : '';
    parts.push(`Used as a sub-formula in ${subFormulaParents.length} other formula${subFormulaParents.length===1?'':'s'}:\n${names}${more}\n<span class="fl-ar fl-ar-e"></span> those composition rows show "[deleted sub-formula]" until you restore from Trash; cost / properties / consumption rollups silently exclude the missing leaves.`);
  }
  if (batches.length) {
    parts.push(`${batches.length} batch${batches.length===1?'':'es'} were made from this formula — their detail pages lose the formula-side fields (composition, procedure) until restored.`);
  }
  if (samples.length) {
    parts.push(`${samples.length} sample${samples.length===1?'':'s'}${tests.length ? ` and ${tests.length} test report${tests.length===1?'':'s'}` : ''} reference this formula — same impact as above for the sample and report views.`);
  }
  return parts.join('\n\n');
}

function deleteFormulationAndBack(id, name) {
  const cascade = _formulaDeleteCascadeMsg(id);
  const base = 'You can recover this in Trash.';
  const message = cascade ? `${base}\n\n${cascade}` : base;
  confirmDataAction({
    title: `Delete "${esc(name)}"?`,
    message,
    confirmLabel: 'Delete',
    danger: true,
    onConfirm: () => { deleteFormulation(id); navigate('formulations'); }
  });
}

// From a formula's own page (open = true) the copy opens, ready to edit (Jun, 8 Dec, on a restricted formula). It had
// drawn the Formulas list over the page while the address still named the original, so the next redraw (a sync, Back)
// brought the original back. From the list, the list stays and the new row flashes.
function duplicateFormulationUI(id, open) {
  const newF = duplicateFormulation(id);
  if (!newF) return;
  if (open) {
    navigate('formulation-detail', newF.id);
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.fc7b01ebb8", { defaultValue: "Copy made: {{p0}}", p0: newF.name || 'formula' }) : ('Copy made: ' + (newF.name || 'formula'))));
    return;
  }
  renderFormulations();
  requestAnimationFrame(() => {
    // Pages with both a hidden table region and a visible cards/group
    // region keep the row in BOTH DOM trees. Pick the one that the
    // user actually sees (offsetParent !== null means it has a visible
    // ancestor chain).
    const matches = document.querySelectorAll(`[data-row-id="${newF.id}"]`);
    const row = [...matches].find(el => el.offsetParent !== null) || matches[0];
    if (!row) return;

    // Scroll into view
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });

    // Highlight row background
    if (typeof flPaintRowFlash === 'function') flPaintRowFlash(row, FL_RETURN_FLASH, 'background-color 0.6s', 2500);

    // Inject "Needs review" badge next to the formula name
    const nameCell = row.querySelector('td:nth-child(3)');
    if (nameCell) {
      nameCell.insertAdjacentHTML('beforeend',
        ` <span id="dup-badge-${newF.id}" style="font-size:10px;background:#fbbf24;color:var(--dk-amber-fg, #78350f);padding:2px 7px;border-radius:10px;font-weight:600;vertical-align:middle;white-space:nowrap"><span class="fl-edit" aria-hidden="true"></span> Needs review</span>`
      );
    }
  });
}

let _fmComp = [];

// ---- Composition row roles ----
// ONE list for the inline row and the add/edit modal (they had drifted:
// the modal knew Flavor / Fragrance, the row did not). Grouped so the
// picker reads logically instead of in the order someone once typed it:
//   Structure  — how the row relates to the formula (q.s. balance, premix,
//                phase, master batch, active vs excipient)
//   Function   — what the material does, A→Z (fixed presets)
//   In your formulas — every other role already used in this library's
//                formulas, A→Z, so a team's own vocabulary is one click
//                away instead of hidden behind "Other" (and the presets
//                stay a short, stable list)
//   Other      — free text
// 'Balance (q.s.)' is matched EXACTLY by the q.s. weigh-out logic
// (QS_ROLE in js/cost.js) — never rename it here.
const _COMP_ROLE_STRUCTURE = ['Active Ingredient', 'Excipient', 'Balance (q.s.)', 'Premix', 'Phase', 'Master Batch'];
// Coatings and adhesives (DF-1214c #6): an epoxy had no Resin, Hardener or Reactive Diluent to pick.
const _COMP_ROLE_FUNCTION  = ['Adhesion Promoter', 'Antioxidant', 'Binder', 'Buffer', 'Catalyst', 'Colorant', 'Co-solvent', 'Defoamer',
  'Dispersant', 'Emulsifier', 'Filler', 'Flavor', 'Fragrance', 'Gelling Agent', 'Hardener', 'Isocyanate', 'Lubricant', 'pH Adjuster', 'Pigment',
  'Plasticizer', 'Polyol', 'Preservative', 'Reactive Diluent', 'Resin', 'Solvent', 'Surfactant', 'Thickener',
  'Lye', 'Oil',   // soap (DF-1215b S4)
  'UV Filter']   // sunscreens (dogfood 17 Dec, F3)
  .sort((a, b) => a.localeCompare(b));
// extra: a role this row already holds (an ingredient's Function such as
// "Emollient") lists as a choice of its own instead of "Other" + a text box.
function _compRoleGroups(extra) {
  const known = new Set([..._COMP_ROLE_STRUCTURE, ..._COMP_ROLE_FUNCTION, 'Other']);
  const knownLower = new Set([...known].map(r => r.toLowerCase()));
  const used = new Set();
  const ex = String(extra || '').trim();
  if (ex && !knownLower.has(ex.toLowerCase())) used.add(ex);
  (db?.formulations || []).forEach(f => (f.composition || []).forEach(c => {
    const r = (c.role || '').trim();
    if (r && !knownLower.has(r.toLowerCase())) used.add(r);
  }));
  // Roles typed on the open form's other rows, not saved yet (DF-1214c #6: "Epoxy hardener" on one row wasn't offered on the next).
  if (typeof document !== 'undefined') document.querySelectorAll('#ff-comp-body .role-field').forEach(w => {
    const sel = w.querySelector('select'), inp = w.querySelector('input[data-role-custom="1"]');
    const r = String((sel && sel.value === 'Other' ? (inp && inp.value) : sel && sel.value) || '').trim();
    if (r && !knownLower.has(r.toLowerCase())) used.add(r);
  });
  const mine = [...used].sort((a, b) => a.localeCompare(b));
  return [
    { label: '', items: [''] },
    { label: 'Structure', items: _COMP_ROLE_STRUCTURE },
    { label: 'Function', items: _COMP_ROLE_FUNCTION },
    ...(mine.length ? [{ label: 'In your formulas', items: mine }] : []),
    { label: '', items: ['Other'] },
  ];
}
// Flat list of every role a grouped list offers (for membership checks).
function _compRoleFlat(roleList) {
  return (roleList || []).flatMap(g => (g && Array.isArray(g.items)) ? g.items : [g]);
}

// Render a role <select> + a sibling text input that appears only when
// "Other" is chosen. Used by:
//   - the inline composition row in fmCompRowHtml (selectKey='ff-role')
//   - the ingredient/sub-formula modal in addCompositionRowModal
//     (selectKey='ci-role', opts.idMode=true so the select gets id="ci-role"
//     instead of class="ci-role")
//
// If the saved row.role isn't one of the predefined options, we treat
// it as a previously-entered custom value: the select snaps to "Other"
// and the text input is prefilled with the original string. This means
// historical custom roles round-trip through edit without being lost.
function _roleFieldHtml(roleList, currentValue, selectKey, opts) {
  opts = opts || {};
  // roleList = flat strings, or [{label, items}] groups → <optgroup>s, which
  // fmOpenCellPicker renders as headed sections.
  const flat = _compRoleFlat(roleList);
  // "Reactive diluent" typed before it was a preset reads as the preset, not Other + text (DF-1214c #6).
  if (currentValue && !flat.includes(currentValue)) { const hit = flat.find(r => r && r.toLowerCase() === String(currentValue).trim().toLowerCase()); if (hit) currentValue = hit; }
  const isCustom   = !!currentValue && !flat.includes(currentValue);
  const selectVal  = isCustom ? 'Other' : currentValue;
  const inputVal   = isCustom ? currentValue : '';
  const showInput  = (selectVal === 'Other');
  // selectKey controls how the select is referenced — by class for the
  // table-row spot, by id for the modal spot (matching the original
  // call sites' DOM lookups).
  const selRef     = opts.idMode ? `id="${selectKey}"` : `class="${selectKey}"`;
  const inpRef     = opts.idMode ? `id="${selectKey}-custom" class="fl-cell-input"` : `class="${selectKey}-custom fl-cell-input"`;
  const baseInpStyle = 'flex:1;min-width:0;width:auto';
  // The <select> stays as the save-path source of truth but is hidden and
  // fronted by a searchable cell-picker trigger (matching the ingredient field).
  return `<div class="role-field" style="display:flex;gap:4px;align-items:center;flex-wrap:wrap" data-role-field="1">
    <select ${selRef} onchange="_roleSelectChange(this)" style="display:none">
      ${roleList.map(g => {
        const opt = r => `<option value="${esc(r)}" ${selectVal===r?'selected':''}>${esc(r)||'— role —'}</option>`;
        if (!g || !Array.isArray(g.items)) return opt(g);
        return g.label ? `<optgroup label="${esc(g.label)}">${g.items.map(opt).join('')}</optgroup>` : g.items.map(opt).join('');
      }).join('')}
    </select>
    <button type="button" class="ff-cell-trigger" onclick="fmOpenCellPicker(this)" title="Choose role">
      <span class="ff-cell-trigger-label">${esc(selectVal || '— role —')}</span>
      <span style="color:var(--dk-faint, #94a3b8);font-size:10px;flex-shrink:0"><span class="fl-tri fl-tri-down"></span></span>
    </button>
    <input type="text" ${inpRef} data-role-custom="1" value="${esc(inputVal)}" placeholder="Custom role" style="${baseInpStyle}${showInput?'':';display:none'}" />
  </div>`;
}

// onchange handler for the role select inside _roleFieldHtml. Shows
// the sibling custom-text input when "Other" is picked, hides it
// otherwise. The input lives in the same .role-field wrapper.
function _roleSelectChange(sel) {
  const wrap = sel.closest('.role-field');
  if (!wrap) return;
  const input = wrap.querySelector('input[data-role-custom="1"]');
  // A row just made "Balance (q.s.)" (or no longer one) changes what fills
  // the total: re-run it so the carrier takes up the slack at once.
  if (sel.closest && sel.closest('#ff-comp-body') && typeof fmUpdateTotal === 'function') setTimeout(fmUpdateTotal, 0);
  if (!input) return;
  if (sel.value === 'Other') {
    input.style.display = '';
    input.focus();
  } else {
    input.style.display = 'none';
    input.value = '';
  }
}

// Read the effective role value from a container that holds a
// _roleFieldHtml block. Returns the custom input's trimmed value when
// select is "Other" AND input is non-empty; otherwise the select value.
// `container` is the parent that contains the select (e.g. the table
// row for ff-role, or `document` for the id-based ci-role).
function _readRoleField(container, selectKey) {
  if (!container) return '';
  const sel = container.querySelector ? container.querySelector(`.${selectKey}, #${selectKey}`) : null;
  if (!sel) return '';
  if (sel.value !== 'Other') return sel.value || '';
  const wrap = sel.closest ? sel.closest('.role-field') : null;
  const input = wrap?.querySelector('input[data-role-custom="1"]');
  const customVal = (input?.value || '').trim();
  return customVal || 'Other';
}

function fmCompRowHtml(row, i, ingOptions, ctx) {
  const roles = _compRoleGroups(row && row.role);
  // The row value uses ing:/sub: prefixes so a single dropdown can offer
  // both ingredient and sub-formula options without id collisions.
  const selected = row.formulationId ? `sub:${row.formulationId}` : (row.ingredientId ? `ing:${row.ingredientId}` : '');
  const parentId = ctx?.parentId || null;
  const ingOpts = db.ingredients
    .slice().sort((a,b) => (a.name||'').localeCompare(b.name||''))
    .map(i2 => `<option value="ing:${i2.id}" ${selected===`ing:${i2.id}`?'selected':''}>${esc(i2.name)}</option>`).join('');
  const subOpts = db.formulations
    .filter(g => g.id !== parentId)   // never list the formula being edited
    .slice().sort((a,b) => (a.name||'').localeCompare(b.name||''))
    .map(g => {
      // Block cyclic candidates when editing; new formulas have no cycle risk. A restricted project's formula
      // this person can't tie here shows locked too (2F).
      let gate = (parentId && typeof canIncludeSubFormula === 'function')
        ? canIncludeSubFormula(parentId, g.id) : { ok: true };
      if (gate.ok && typeof flSubFormulaWallGate === 'function') gate = flSubFormulaWallGate(g, ctx && ctx.projectId != null ? ctx.projectId : flFormProjectId(parentId), selected === `sub:${g.id}`) || gate;
      const disabled = gate.ok ? '' : ' disabled';
      const reason = gate.ok ? '' : ` (${gate.reason})`;
      return `<option value="sub:${g.id}"${disabled} ${selected===`sub:${g.id}`?'selected':''}><span class="fl-tri fl-tri-down"></span> ${esc(g.name || g.uid || '—')}${reason}</option>`;
    }).join('');
  // Carry any per-row range/notes (set via the rich per-row editor) on the
  // <tr> so the lean inline grid round-trips them without a column for each.
  const carry = [
    row.minAmount != null ? `data-min-amount="${esc(String(row.minAmount))}"` : '',
    row.maxAmount != null ? `data-max-amount="${esc(String(row.maxAmount))}"` : '',
    row.notes ? `data-notes="${esc(row.notes)}"` : '',
  ].filter(Boolean).join(' ');
  // Source of truth stays the <select> — keeps fmReadCompFromDom and the
  // sub-formula cycle-check logic on the save path untouched. We hide it
  // and front it with a button that opens the rich popover picker; the
  // popover writes back to select.value on choose.
  const label = _fmRowDisplayLabel(selected);
  return `<tr style="border-bottom:1px solid var(--border)" ${carry}>
    <td style="padding:5px 6px">
      <select class="ff-ing" style="display:none" onchange="fmUpdateTotal()">
        <option value="">— select —</option>
        ${ingOpts ? `<optgroup label="Ingredients">${ingOpts}</optgroup>` : ''}
        ${subOpts ? `<optgroup label="Sub-formulas">${subOpts}</optgroup>` : ''}
      </select>
      <button type="button" class="ff-ing-trigger" onclick="fmOpenRowPicker(this)"
              title="Click to search ingredients & sub-formulas"
              style="width:100%;padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:13px;background:var(--dk-surface, #fff);text-align:left;cursor:pointer;display:flex;align-items:center;gap:6px;color:${selected ? 'var(--text)' : 'var(--text-muted)'}">
        <span class="ff-ing-trigger-label" style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(label)}</span>
        <span style="color:var(--dk-faint, #94a3b8);font-size:10px"><span class="fl-tri fl-tri-down"></span></span>
      </button>
    </td>
    <td style="padding:5px 6px">
      <div style="display:flex;align-items:center;gap:4px">
        <input class="ff-amt fl-cell-input" type="number" step="0.001" min="0" value="${esc(row.amount ?? '')}" placeholder="0"
          oninput="fmUpdateTotal()" style="flex:1;min-width:0" />
        <button type="button" class="ff-bal" onclick="fmBalanceRow(this)" aria-label="Balance this row to 100%" data-tip="This row takes up the difference to 100%" style="display:none;flex:0 0 auto;width:22px;height:22px;padding:0;border:1px solid var(--dk-blue-line, #bfdbfe);background:var(--dk-blue-bg, #eff6ff);color:var(--dk-blue-fg, #1e40af);border-radius:6px;font-size:12px;line-height:1;cursor:pointer">${_flScaleIcon()}</button>
      </div>
    </td>
    <td style="padding:5px 6px">
      <select class="ff-unit" style="display:none" data-prev-unit="${esc(row.unit || 'wt%')}" onchange="fmHandleUnitChange(this)">${_compositionUnitOptions(row.unit || 'wt%')}</select>
      <button type="button" class="ff-cell-trigger" onclick="fmOpenCellPicker(this)" title="Choose unit">
        <span class="ff-cell-trigger-label">${esc(row.unit || 'wt%')}</span>
        <span style="color:var(--dk-faint, #94a3b8);font-size:10px;flex-shrink:0"><span class="fl-tri fl-tri-down"></span></span>
      </button>
    </td>
    <td style="padding:5px 6px">
      ${_roleFieldHtml(roles, row.role || '', 'ff-role')}
    </td>
    <td style="padding:5px 4px;text-align:center">
      <button type="button" onclick="fmRemoveCompRow(this)" style="background:none;border:none;cursor:pointer;color:var(--danger);font-size:15px;padding:2px 4px" title="Remove"><span class="fl-cross" aria-hidden="true"></span></button>
    </td>
  </tr>`;
}

// "+ Add Row" vs the empty-library warning. Rendered through a helper because
// the library can stop being empty WHILE this modal is open: the row picker can
// inline-create an ingredient (_fmPickerCreateInline). Deciding this once at
// modal-build time stranded that user — they'd add their first ingredient, then
// find no way to add a second row without closing and reopening the form.
function _fmCompAddSlotHtml(parentId) {
  const hasLibrary = (db.ingredients || []).length > 0
    || (db.formulations || []).filter(g => g.id !== parentId).length > 0;
  return hasLibrary
    ? `<button type="button" class="btn btn-secondary btn-sm" onclick="fmAddCompRowShown()">+ Add Row</button>`
    : `<span style="font-size:12px;color:var(--warning)"><span class="fl-warn" aria-hidden="true"></span> Add ingredients or another formula to the library first</span>`;
}

// Re-evaluate that slot against the CURRENT library. Cheap and idempotent, so
// callers can fire it after anything that might have added a library record.
function _fmSyncCompAddSlot() {
  const slot = document.getElementById('ff-comp-add-slot');
  if (!slot) return;
  const body = document.getElementById('ff-comp-body');
  const parentId = (body && body.dataset.parentId) || null;
  slot.innerHTML = _fmCompAddSlotHtml(parentId);
}

// A share as a percent: one decimal, two figures below 1 % (a 0.044 % catalyst read "0.0%", 0.15 % read "0.1%").
function _fmPctTxt(frac) {
  const p = frac * 100;
  // Two decimals, trailing zeros dropped: one decimal turned a row typed as 24.95 wt% into "24.9% of total"
  // beside its own amount, reading as a different number (dogfood 25 Dec). Small shares keep 2 significant
  // figures (0.044%), as before.
  return p > 0 && p < 0.995 ? String(+p.toPrecision(2)) : String(+p.toFixed(2));
}

// ---- Paste a formula (dogfood 11 Dec: a Free user's 30 formulas live in Excel, and there was no way in) ----
const _FM_PASTE_QS_RE = /^(?:q\.?\s?s\.?(?:\s*(?:to|ad)?\s*100\s*%?)?|bal(?:\.|ance)?|ad\s*100\s*%?)$/i;
const _FM_PASTE_UNITS = { '%': 'wt%', 'wt%': 'wt%', 'w/w': 'wt%', 'w/w%': 'wt%', '% w/w': 'wt%', 'wt': 'wt%', 'vol%': 'vol%', 'v/v': 'vol%', 'v/v%': 'vol%',
  g: 'g', gram: 'g', grams: 'g', kg: 'kg', mg: 'mg', lb: 'lb', lbs: 'lb', oz: 'oz', ml: 'mL', l: 'L', gal: 'gal', ppm: 'ppm' };
// "450", "1,5%", and the amount with its unit in one cell, as typed in Excel: "450 g" (dogfood 19 Dec: all six rows skipped).
// Thousands too, "1,850", "1,200.5", "1 850", "1.850,5" (round 12): _fmPasteNum says which mark is the decimal one.
const _FM_PASTE_AMT_RE = /^(-?(?:\d{1,3}(?:[ \u00a0\u2009\u202f]\d{3})+|\d+)(?:[.,]\d+)*|[.,]\d+)\s*(wt ?%|vol ?%|%(?: ?w\/w)?|w\/w ?%?|v\/v ?%?|ppm|kg|mg|g|grams?|lbs?|oz|ml|l|gal)?$/i;
// A total line is not an ingredient ("TOTAL", "Sub-total:", "Phase A total").
const _FM_PASTE_TOTAL_RE = /^(?:(?:sub|grand)?[\s-]*totals?(?:\s+(?:weight|wt|mass|batch|amount|%|percent|phase\b.*))?|sum|(?:phase|part)\s+\w+\s+(?:sub[\s-]?)?total)\s*(?:\([^)]*\))?\s*:?$/i;
const _FM_PASTE_CAS_RE = /^\d{2,7}-\d{2}-\d$/;
// Line 1 without an amount is a header when it reads like one; else it was a row, and is listed as skipped.
const _FM_PASTE_HEAD_RE = /\b(?:ingredients?|materials?|raw|names?|inci|cas|amounts?|qty|quantity|units?|weights?|wt|percent|parts|phr|grams|roles?|functions?|phase)\b|%/i;
// One line into cells. Quotes hold a cell together, as Excel and CSV write them: "1,850" or "Water, deionized".
function _fmPasteCells(line) {
  const bare = line.replace(/"(?:[^"]|"")*"/g, '');
  const sep = bare.includes('\t') ? '\t' : bare.includes(';') ? ';' : ',';
  const cells = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch !== '"') cur += ch; else if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; }
    else if (ch === '"' && !cur.trim() && line.indexOf('"', i + 1) > 0) { q = true; cur = ''; }
    else if (ch === sep) { cells.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  cells.push(cur.trim());
  return { cells, sep };
}
// A number as typed, or null. Both marks: the last one is the decimal. One mark: three digits after a comma are
// thousands ("1,850" g of TiO2 went in as 1.85 g, round 12) unless the sheet writes its decimals with a comma
// (commaDec), where "1.850" is the thousands.
function _fmPasteNum(raw, commaDec) {
  let t = String(raw).replace(/[ \u00a0\u2009\u202f]/g, '');
  const c = t.lastIndexOf(','), d = t.lastIndexOf('.');
  const grouped = m => new RegExp('^-?[1-9]\\d{0,2}(?:\\' + m + '\\d{3})+$').test(t);
  if (c >= 0 && d >= 0) t = c > d ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (c >= 0) t = grouped(',') && (!commaDec || t.split(',').length > 2) ? t.replace(/,/g, '') : t.replace(',', '.');
  else if (d >= 0 && grouped('.') && (commaDec || t.split('.').length > 2)) t = t.replace(/\./g, '');
  return /^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(t) ? parseFloat(t) : null;
}
// Which column is which, from a header line; null when it names no material or no amount. The weight wins over a "%"
// beside it, and a strength, price, code or supplier column is never the amount or the name.
function _fmPasteHead(cells) {
  if (cells.length < 2 || cells.some(c => _FM_PASTE_AMT_RE.test(c))) return null;
  const h = { name: -1, amt: -1, pct: -1, unit: -1, cells: cells.length, amtUnit: '' };
  const set = (k, i) => { if (h[k] < 0) h[k] = i; };
  cells.forEach((raw, i) => {
    const c = raw.toLowerCase();
    if (!c || /strength|purity|active|assay|solids|conc|price|cost|\$|supplier|vendor|maker|manufacturer|\bcas\b|\bcode\b|\bitem\b(?! name)|\bno\b|^#|lot|function|\brole\b|phase|notes?|comment|density/.test(c)) return;
    if (/^(?:units?|uom)$/.test(c)) return set('unit', i);
    if (/%|percent|w\/w|^wt$/.test(c)) return set('pct', i);
    const inU = /\(([^)]+)\)\s*$/.exec(c), u = _FM_PASTE_UNITS[(inU ? inU[1] : c).trim()];
    if (/amount|qty|quantity|weight|mass|grams/.test(c) || u) { if (h.amt < 0) h.amtUnit = u || ''; return set('amt', i); }
    if (/ingredient|material|\braw\b|name|component|description|\binci\b/.test(c)) set('name', i);
  });
  if (h.amt < 0) { h.amt = h.pct; h.amtUnit = 'wt%'; }
  return h.name >= 0 && h.amt >= 0 ? h : null;
}
// PURE. A sheet with a column per recipe ("Ingredient | F-01 | F-02 | F-03"), or null when it is one recipe. Each column
// becomes its own "ingredient, CAS, amount, unit" text for _fmPasteParse, and a blank or 0 leaves that ingredient out
// (dogfooding 24 Dec: ten recipes side by side went in as one, and a blank took the next recipe's number).
// → { recipes: [{ name, text, lines }], commaDec, below } ; lines[i] = the sheet line of text line i+1, below = rows under the total or that read as a test result.
const _FM_SHEET_ATTR_RE = /strength|purity|\bactives?\b|assay|solids|\bconc|price|cost|\$|€|£|supplier|vendor|maker|manufacturer|\bcas\b|\bcode\b|\bitem\b|\bno\b\.?|^#|\blot\b|function|\brole\b|\bphase\b|notes?|comment|density|\binci\b|\bhlb\b|\bmw\b|\beew\b|equivalent|\bmin\b|\bmax\b|range|limit|\bspec|\border\b|\bstep\b|\bline\b|stock|total|average|mean/i;
const _FM_SHEET_AMTWORD_RE = /^(?:amounts?|qty|quantity|weights?|wt|mass|grams?|percent|parts|phr|units?|uom|actual|target|theoretical|scale[- ]?up|%|w\/w|g|kg|ml|l|lb|oz)*$/i;
const _FM_SHEET_RESULT_RE = /^(?:ph|viscosity|appearance|colou?r|odou?r|stability|separation|solids|specific gravity|density|hardness|gloss|foam|result|observations?|notes?|comments?|remarks?|date|made by|operator)\b/i;
function _fmPasteSheet(text) {
  const raw = String(text || '').split(/\r?\n/).map((l, i) => ({ l: l.replace(/[ \r]+$/, ''), n: i + 1 })).filter(x => x.l.trim());
  if (raw.length < 3) return null;
  const sheet = raw.map(x => ({ n: x.n, ..._fmPasteCells(x.l) }));
  const isAmt = c => _FM_PASTE_AMT_RE.test(c), none = c => !c || /^[-–—]+$/.test(c), word = c => /\p{L}/u.test(c) && !isAmt(c);
  const width = Math.max(...sheet.map(r => r.cells.length));
  if (width < 3) return null;
  for (let h = 0; h < Math.min(6, sheet.length - 2); h++) {
    const head = sheet[h].cells, body = sheet.slice(h + 1);
    const named = head.findIndex(c => /ingredient|material|\braw\b|component|description|trade ?name|^names?$|^inci/i.test(c) && !isAmt(c));
    const nameCol = named >= 0 ? named : !head[0] && body.filter(r => word(r.cells[0] || '')).length >= body.length * 0.6 ? 0 : -1;
    if (nameCol < 0) continue;
    const cols = [];
    for (let i = 0; i < width; i++) {
      const t = (head[i] || '').trim();
      if (i === nameCol || !t || _FM_SHEET_ATTR_RE.test(t)) continue;
      const label = t.replace(/\s*[([](?:[^)\]]*)[)\]]\s*$/, '').trim() || t;
      if (_FM_SHEET_AMTWORD_RE.test(label.replace(/[\s/.]+/g, '')) || _FM_SHEET_AMTWORD_RE.test(label)) continue;
      const vals = body.map(r => r.cells[i] || '').filter(c => !none(c));
      const ok = vals.filter(c => isAmt(c) || _FM_PASTE_QS_RE.test(c)).length;
      if (ok >= 2 && ok >= vals.length * 0.6) cols.push({ i, name: label, unit: (/[([]([^)\]]+)[)\]]\s*$/.exec(t) || [])[1] || '' });
    }
    if (cols.length < 2) continue;
    const casCol = head.findIndex(c => /\bcas\b/i.test(c)), unitCol = head.findIndex(c => /^(?:units?|uom)$/i.test(c));
    let end = body.findIndex(r => _FM_PASTE_TOTAL_RE.test((r.cells[nameCol] || r.cells.find(Boolean) || '').trim()) && !/^(?:phase|part)\b|\bphase\b|sub/i.test(r.cells[nameCol] || ''));
    if (end < 0) end = body.length;
    const below = body.slice(end + 1).map(r => r.cells[nameCol]).filter(Boolean);
    const rows = body.slice(0, end).filter(r => {
      const n = r.cells[nameCol] || '';
      if (_FM_SHEET_RESULT_RE.test(n)) { below.push(n); return false; }
      return !!n && !_FM_PASTE_TOTAL_RE.test(n);
    });
    const commaDec = sheet.some(({ cells }) => cells.some(c => isAmt(c) && /(?:^|\D)0?,\d|,\d{1,2}(?!\d)|,\d{4,}|\.\d{3},\d/.test(c)));
    const recipes = cols.map(c => {
      const keep = rows.filter(r => { const v = r.cells[c.i] || ''; return !none(v) && !/^0+(?:[.,]0+)?\s*%?$/.test(v); });
      const q = v => String(v || '').replace(/\t/g, ' ');
      return { name: c.name, lines: keep.map(r => r.n),
        text: 'Ingredient\tCAS\tAmount\tUnit\n' + keep.map(r => [q(r.cells[nameCol]), casCol >= 0 ? r.cells[casCol] || '' : '', r.cells[c.i], (unitCol >= 0 && r.cells[unitCol]) || c.unit].join('\t') + '\t').join('\n') };
    }).filter(r => r.lines.length);
    return recipes.length < 2 ? null : { recipes, commaDec, below };
  }
  return null;
}
// PURE. Lines of "ingredient, amount[, unit]" (tab, semicolon or comma separated) → rows matched to the library by
// name, alias, chemical name or a CAS number in any cell. A first line whose amount isn't a number is a header.
// Dogfood 12 Dec: "Flour, Butter, White sugar, Eggs" matched 1 of 9 and made 8 empty ingredients. A name now also
// matches without its bracket ("Butter" → "Butter (unsalted)"), singular or plural ("Eggs" → "Whole egg"'s "Egg"), and
// through the Examples list's common names ("White sugar" → Sucrose, "Baking soda" → Sodium bicarbonate): to the
// library record made from that example, else to the example itself (row.exampleKey), which Add imports with its
// nutrition and allergens instead of an empty record. `examples` = the loaded examples data (optional).
function _fmPasteParse(text, ingredients, examples, opts) {
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const key = v => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const base = v => key(String(v || '').replace(/\s*\([^)]*\)\s*/g, ' '));
  const byName = new Map(), byCas = new Map(), byBase = new Map(), byEx = new Map();
  (ingredients || []).forEach(i => {
    if (!i || i.deletedAt) return;
    [i.name, i.chemicalName, ...(i.aliases || [])].forEach(n => { const k = key(n); if (k && !byName.has(k)) byName.set(k, i); });
    if (i.cas) byCas.set(String(i.cas).trim(), i);
    const b = base(i.name); if (b) byBase.set(b, byBase.has(b) && byBase.get(b) !== i ? null : i);   // null: two share it
    if (i.exampleKey && !byEx.has(i.exampleKey)) byEx.set(i.exampleKey, i);
  });
  // "Polymeric MDI (PMDI)" answers to PMDI (24 Dec); two names with one short form match neither.
  const byAbbr = new Map();
  (ingredients || []).forEach(i => {
    if (!i || i.deletedAt) return;
    [...String(i.name || '').matchAll(/\(([A-Za-z0-9-]{2,10})\)/g)].map(m => m[1]).filter(a => /[A-Z].*[A-Z]/.test(a))
      .forEach(a => byAbbr.set(key(a), byAbbr.has(key(a)) && byAbbr.get(key(a)) !== i ? null : i));
  });
  // Spelling variants (DF-1214b #4: "Glycerine" made a second Glycerin): UK/US and -ine/-in forms
  // meet on one key, used only when the exact and plural forms find nothing. Two library names on
  // one key match neither.
  const canon = v => key(v).replace(/sulph/g, 'sulf').replace(/aluminium/g, 'aluminum').replace(/colour/g, 'color')
    .replace(/ae/g, 'e').replace(/ine\b/g, 'in');
  const byCanon = new Map();
  (ingredients || []).forEach(i => {
    if (!i || i.deletedAt) return;
    [i.name, i.chemicalName, ...(i.aliases || [])].forEach(n => {
      const c = canon(n); if (!c) return;
      byCanon.set(c, byCanon.has(c) && byCanon.get(c) !== i ? null : i);
    });
  });
  // Spacing and punctuation typed two ways ("Euxyl PE9010", "Euxyl PE 9010"), "soln" beside a strength ("NaOH 10%
  // soln"), and a gum named without the word (24 Dec: each made a second, empty ingredient). Digits keep their marks, so
  // 1.0% is never 10%.
  const squash = v => { let c = canon(v); if (/%/.test(c)) c = c.replace(/\b(?:aq(?:ueous)?|soln?|solution|w\/w|w\/v)\b\.?/g, ' '); c = c.replace(/\s+gum\s*$/, '');
    return c.replace(/(?<!\d)[.,-]|[.,-](?!\d)/g, '').replace(/[^\p{L}\p{N}%.,-]/gu, ''); };
  const bySq = new Map();
  (ingredients || []).forEach(i => {
    if (!i || i.deletedAt) return;
    [i.name, ...(i.aliases || [])].forEach(n => { const s = squash(n); if (s.length >= 4) bySq.set(s, bySq.has(s) && bySq.get(s) !== i ? null : i); });
  });
  const forms = n => { const k = key(n), b = base(n); return [...new Set([k, b, k.replace(/s$/, ''), b.replace(/s$/, ''), k + 's'].filter(Boolean))]; };
  const exFor = n => (typeof flExampleForName === 'function' && examples) ? flExampleForName(n, examples) : null;
  // → { ing } or { ex } or {}
  const find = (name, cas) => {
    const hit = (cas && byCas.get(cas)) || byName.get(key(name)) || forms(name).map(f => byName.get(f) || byBase.get(f)).find(Boolean)
      || byCanon.get(canon(name)) || byCanon.get(canon(base(name))) || byAbbr.get(key(name)) || bySq.get(squash(name));
    if (hit) return { ing: hit };
    const ex = exFor(name);
    if (!ex) return {};
    const lib = byEx.get(ex.key) || (ex.cas && byCas.get(ex.cas)) || byName.get(key(ex.name)) || byBase.get(base(ex.name));
    return lib ? { ing: lib } : { ex };
  };
  const rows = [], bad = [], totals = [], readAs = [];
  const sheet = lines.map(_fmPasteCells);
  const commaDec = opts && opts.commaDec != null ? opts.commaDec : sheet.some(({ cells }) => cells.some(c => _FM_PASTE_AMT_RE.test(c) && /(?:^|\D)0?,\d|,\d{1,2}(?!\d)|,\d{4,}|\.\d{3},\d/.test(c)));
  const headAt = sheet.slice(0, 6).findIndex(({ cells }) => _fmPasteHead(cells));
  const head = headAt >= 0 ? _fmPasteHead(sheet[headAt].cells) : null;
  const words = c => /\p{L}/u.test(c) && !_FM_PASTE_AMT_RE.test(c);
  const isCode = c => /^[a-z]{1,4}[-\s]?\d{2,}[a-z0-9-]*$/i.test(c);   // RM-0012: an item code, not a name
  const unitOf = v => { const t = String(v || '').trim(); return _FM_PASTE_UNITS[t.toLowerCase().replace(/^(wt|vol) %$/, '$1%')] || ''; };
  const unitCell = v => unitOf(v) || (/^[a-zµ][a-zA-Zµ ]{0,7}$/.test(String(v || '').trim()) ? String(v).trim() : '');   // "pcs", "drops"
  // The name among the cells before the amount: the whole ("Acid, citric"), else the one cell the library or the
  // Examples know, else the first that reads as a name. An item number, code or supplier beside it stays out.
  const nameOf = (cells, sep) => {
    const t = cells.filter(c => words(c) && !_FM_PASTE_CAS_RE.test(c));
    if (t.length < 2) return t[0] || '';
    const whole = t.join(sep === ',' ? ', ' : ' '), hit = n => { const m = find(n); return !!(m.ing || m.ex); };
    if (hit(whole)) return whole;
    return t.find(c => !isCode(c) && hit(c)) || (sep === ',' ? whole : t.find(c => !isCode(c)) || t[0]);
  };
  sheet.forEach(({ cells, sep }, li) => {
    if (li === headAt) return;
    const casCell = cells.find(c => _FM_PASTE_CAS_RE.test(c));
    // By the header's columns when this line fits them, else by reading the line itself.
    const nm = head && cells[head.name], fits = !!nm && words(nm) && cells.length <= head.cells
      && (_FM_PASTE_AMT_RE.test(cells[head.amt] || '') || _FM_PASTE_QS_RE.test(cells[head.amt] || ''));
    const firstName = cells.findIndex(c => words(c) && !isCode(c) && !_FM_PASTE_CAS_RE.test(c));
    const isAmt = (c, i) => i > 0 && i > firstName && _FM_PASTE_AMT_RE.test(c);
    let amtIdx = fits ? (_FM_PASTE_AMT_RE.test(cells[head.amt]) ? head.amt : -1) : cells.findIndex(isAmt);
    // A strength beside the amount ("NaOH, 50%, 12 g"): the weight is the amount.
    if (!fits && amtIdx >= 0 && /%/.test(cells[amtIdx])) {
      const w = cells.findIndex((c, i) => i > amtIdx && isAmt(c, i) && !/%/.test(c) && !/%|^$/.test(unitOf(_FM_PASTE_AMT_RE.exec(c)[2] || cells[i + 1])));
      if (w > 0) amtIdx = w;
    }
    // "q.s.", "qs to 100", "balance", "ad 100%" (dogfood 11 Dec: water q.s. on the first line was taken for a header).
    const qsIdx = fits ? (amtIdx < 0 ? head.amt : -1) : amtIdx < 0 ? cells.findIndex((c, i) => i > 0 && _FM_PASTE_QS_RE.test(c)) : -1;
    const at = amtIdx >= 0 ? amtIdx : qsIdx;
    const name = fits ? nm : nameOf(cells.slice(0, at > 0 ? at : cells.length), sep) || (at > 0 && !_FM_PASTE_CAS_RE.test(cells[0]) ? cells[0] : casCell || '');
    if (cells.some((c, i) => (at < 0 || i < at) && _FM_PASTE_TOTAL_RE.test(c))) { totals.push(li + 1); return; }
    if (qsIdx > 0) {
      const q = find(name, casCell);
      rows.push({ name, cas: casCell || '', amount: null, unit: 'wt%', qs: true, line: li + 1, ingredientId: q.ing ? q.ing.id : null,
        ...(q.ing && key(q.ing.name) !== key(name) ? { matched: q.ing.name } : {}), ...(q.ex ? { exampleKey: q.ex.key, exampleName: q.ex.name } : {}) });
      return;
    }
    if (amtIdx < 0) { if (li > 0 || !_FM_PASTE_HEAD_RE.test(lines[li])) bad.push(li + 1); return; }
    const [, rawAmt, ownUnit] = _FM_PASTE_AMT_RE.exec(cells[amtIdx]);
    const amount = _fmPasteNum(rawAmt, commaDec);
    // Unquoted "TiO2,1,850,g": the comma split the number, and no guess is safe.
    const split = sep === ',' && !fits && /^\d{1,3}$/.test(cells[amtIdx]) && /^\d{3}(?:\.\d+)?$/.test(cells[amtIdx + 1] || '');
    if (!name || amount == null || split) { bad.push(li + 1); return; }
    const said = ownUnit ? unitOf(ownUnit) : fits
      ? ((head.unit >= 0 && (unitOf(cells[head.unit]) || cells[head.unit])) || head.amtUnit || (head.amt + 1 !== head.pct && unitOf(cells[head.amt + 1])) || '')
      : unitCell(cells[amtIdx + 1]);
    if (/[., \u00a0\u2009\u202f]\d{3}(?!\d)/.test(rawAmt) && String(amount) !== rawAmt) readAs.push(`${rawAmt} → ${amount}`);
    const m = find(name, casCell);
    rows.push({ name, cas: casCell || '', amount, unit: said || 'wt%', ...(said ? {} : { noUnit: true }), ingredientId: m.ing ? m.ing.id : null,
      ...(m.ing && key(m.ing.name) !== key(name) ? { matched: m.ing.name } : {}), ...(m.ex ? { exampleKey: m.ex.key, exampleName: m.ex.name } : {}) });
  });
  // No unit anywhere on the sheet and an amount over 100: weights, not percents.
  const bare = rows.filter(r => r.noUnit), grams = bare.some(r => r.amount > 100) && !rows.some(r => r.qs);
  bare.forEach(r => { if (grams) r.unit = 'g'; delete r.noUnit; });
  // The q.s. row takes what the wt% rows leave of 100 (one q.s. row; a second is an ordinary skipped line).
  const qs = rows.filter(r => r.qs);
  qs.slice(1).forEach(r => { bad.push(r.line); rows.splice(rows.indexOf(r), 1); });
  if (qs[0]) {
    const rest = rows.filter(r => !r.qs && r.unit === 'wt%').reduce((t, r) => t + r.amount, 0);
    qs[0].amount = Math.max(0, +(100 - rest).toFixed(4));
  }
  return { rows, bad, totals, readAs, grams };
}
function fmPasteToggle(show) {
  const el = document.getElementById('ff-paste');
  if (!el) return;
  const on = show == null ? el.style.display === 'none' : !!show;
  el.style.display = on ? '' : 'none';
  if (on) setTimeout(() => document.getElementById('ff-paste-text')?.focus(), 0);
  // The Examples list's common names help the match; load it once, then re-read what's already pasted.
  if (on && typeof _ingExLoad === 'function' && !_ingExCache) _ingExLoad().then(() => { if (document.getElementById('ff-paste-text')?.value) fmPastePreview(); });
}
function _fmPasteExamples() { return typeof _ingExCache !== 'undefined' ? _ingExCache : null; }
// The rows the form's paste box holds: one recipe, or the one picked when the sheet has several.
function _fmPasteRead() {
  const text = document.getElementById('ff-paste-text')?.value;
  const sh = typeof _fmPasteSheet === 'function' ? _fmPasteSheet(text) : null;
  if (!sh) return { ..._fmPasteParse(text, db.ingredients, _fmPasteExamples()), sheet: null };
  const rec = sh.recipes[+(document.getElementById('ff-paste-recipe')?.value || 0)] || sh.recipes[0];
  const p = _fmPasteParse(rec.text, db.ingredients, _fmPasteExamples(), { commaDec: sh.commaDec });
  return { ...p, bad: p.bad.map(l => rec.lines[l - 2]).filter(Boolean), sheet: sh, recipe: rec };
}
// "This sheet has 10 recipes": which one goes into this form, and where to bring them all.
function _fmPasteRecipePick(sh) {
  const host = document.getElementById('ff-paste-recipes');
  if (!host) return;
  const sig = sh ? sh.recipes.map(r => r.name).join('|') : '';
  if (host.dataset.sig === sig) return;
  host.dataset.sig = sig;
  host.innerHTML = sh ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.b8a6ba5c5a", { defaultValue: "<label for=\"ff-paste-recipe\">This sheet has {{p0}} recipes. Add</label> <select id=\"ff-paste-recipe\" data-fl-form-dd=\"asis\" onchange=\"fmPastePreview()\">{{p1}}</select> <span>To bring them all: Formulas, Import, Paste recipes.</span>", p0: sh.recipes.length, p1: sh.recipes.map((r, i) => `<option value="${i}">${esc(r.name)}</option>`).join('') }) : (`<label for="ff-paste-recipe">This sheet has ${sh.recipes.length} recipes. Add</label>
    <select id="ff-paste-recipe" data-fl-form-dd="asis" onchange="fmPastePreview()">${sh.recipes.map((r, i) => `<option value="${i}">${esc(r.name)}</option>`).join('')}</select>
    <span>To bring them all: Formulas, Import, Paste recipes.</span>`)) : '';
}
function fmPastePreview() {
  const sh0 = typeof _fmPasteSheet === 'function' ? _fmPasteSheet(document.getElementById('ff-paste-text')?.value) : null;
  if (typeof _fmPasteRecipePick === 'function') _fmPasteRecipePick(sh0);
  const { rows, bad, totals, readAs, grams } = typeof _fmPasteRead === 'function' ? _fmPasteRead() : _fmPasteParse(document.getElementById('ff-paste-text')?.value, db.ingredients, _fmPasteExamples());
  const fromEx = rows.filter(r => !r.ingredientId && r.exampleKey);
  const fresh = rows.filter(r => !r.ingredientId && !r.exampleKey);
  const near = rows.filter(r => r.ingredientId && r.matched);
  const parts = [];
  if (rows.length) parts.push(`${rows.length} row${rows.length === 1 ? '' : 's'}, ${rows.length - fresh.length - fromEx.length} matched.`);
  if (near.length) parts.push(`Read as: ${near.map(r => `${esc(r.name)} → ${esc(r.matched)}`).join(', ')}.`);
  // "Nutrition and allergens" only when one is a food: fumed silica and an amine hardener read it too (DF-1214c #7).
  const exCat = r => { const e = ((_fmPasteExamples() || {}).ingredients || []).find(x => x.key === r.exampleKey); return e && e.category; };
  const food = fromEx.some(r => exCat(r) === 'Food & nutrition');
  if (fromEx.length) parts.push(`From Examples, with typical values${food ? ', nutrition and allergens' : ''}: ${fromEx.map(r => `${esc(r.name)} → ${esc(r.exampleName)}`).join(', ')}.`);
  if (fresh.length) parts.push(`New, empty: ${fresh.map(r => esc(r.name)).join(', ')}.`);
  const q = rows.find(r => r.qs);
  if (q) parts.push(`${esc(q.name)} is the balance (q.s.): ${q.amount}%.`);
  // How a thousands mark or a missing unit was read, so a wrong guess shows before the rows go in.
  if (readAs.length) parts.push(`Read ${readAs.slice(0, 4).map(esc).join(', ')}${readAs.length > 4 ? ` and ${readAs.length - 4} more` : ''}.`);
  if (grams) parts.push('No unit given, so read as g.');
  if (totals.length) parts.push(`Left out the total on line ${totals.join(', ')}.`);
  if (bad.length) parts.push(`Skipped line${bad.length === 1 ? '' : 's'} ${bad.join(', ')}: no clear amount.`);
  const pv = document.getElementById('ff-paste-preview'); if (pv) pv.innerHTML = parts.join(' ');
  const btn = document.getElementById('ff-paste-add');
  if (btn) { btn.disabled = !rows.length; btn.textContent = rows.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.0e8b4d1a01", { defaultValue: "Add {{p0}} row{{p1}}", p0: rows.length, p1: rows.length === 1 ? '' : 's' }) : (`Add ${rows.length} row${rows.length === 1 ? '' : 's'}`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.0995cb1695", { defaultValue: "Add rows" }) : ('Add rows')); }
}
// A pasted row's Role, from its ingredient's Function (dogfooding 14 Dec, DF-1214 #6: six pasted rows all read
// "— role —" though each ingredient said Emollient, Humectant…). The first part of the Function ("Thickener /
// co-emulsifier" → Thickener); a preset role when it names one, else the word as written. Blank when none.
// ctxIds: the other rows' ingredient ids. What reacts names its role by the reaction (DF-1215b S4: a soap's oils filled
// as "Emollient" and its lye as "pH Adjuster"); in a reacting recipe a material with several functions takes the one
// that fits it (E6: benzyl alcohol in an epoxy is a plasticizer, not a preservative).
// hint: what the row is there for, in words (an example formula's note): of several functions, the one it names.
function _fmRoleFromIngredient(id, ctxIds, hint) {
  const ing = id && (db.ingredients || []).find(x => x && x.id === id);
  if (!ing) return '';
  const ings = (ctxIds || []).map(c => (db.ingredients || []).find(x => x && x.id === c)).filter(Boolean);
  const groupsOf = (i) => new Set([...(i.reactiveGroups || []).map(g => g && g.group).filter(Boolean), ...(typeof flRxLyeKind === 'function' && flRxLyeKind(i) ? ['base'] : [])]);
  const own = groupsOf(ing), ctx = new Set(ings.flatMap(i => [...groupsOf(i)]));
  if (own.has('base') && ctx.has('ester')) return 'Lye';
  if (own.has('ester') && ctx.has('base')) return 'Oil';
  const fns = String(ing.function || '').split(/[\/,;(|]/).map(x => x.trim()).filter(Boolean);
  if (!fns.length) return '';
  const coat = ['epoxy', 'amineH', 'nco', 'oh'].some(g => ctx.has(g));
  // A skin-care recipe (emollients, humectants, emulsifiers around it) uses zinc oxide or titanium dioxide as its UV
  // filter, not its white pigment (dogfood 17 Dec, F3: "White pigment / UV filter" filled Pigment in a sunscreen).
  // A latex paint has a humectant too (its glycol); a coalescent says it is a paint (24 Dec).
  const skin = !ings.some(i => /coalesc/i.test(String(i.function || ''))) && ings.some(i => /emollient|humectant|emulsifier|skin|moistur/i.test(String(i.function || '')));
  const said = hint && fns.length > 1 ? fns.find(x => new RegExp('\\b' + x.split(/\s+/).pop().replace(/[^\w-]/g, ''), 'i').test(hint)) : null;
  const fn = said || (coat && fns.length > 1 && fns.find(x => /plasticizer|solvent|diluent|accelerator|hardener|resin|filler/i.test(x)))
    || (skin && fns.length > 1 && fns.find(x => /uv[ -]?(filter|absorber)|sunscreen/i.test(x)) && 'UV Filter') || fns[0];
  const all = [..._COMP_ROLE_STRUCTURE, ..._COMP_ROLE_FUNCTION], lo = fn.toLowerCase();
  // "epoxy plasticizer" is the Plasticizer role
  const preset = all.find(r => r.toLowerCase() === lo) || all.find(r => lo.endsWith(' ' + r.toLowerCase()));
  return preset || fn.charAt(0).toUpperCase() + fn.slice(1);
}
// Each pasted row's ingredient: the library's, else an example's record, else a new one by that name.
// → { pasted: [{ id, r }], made: [ids of the empty new ones], created, imported }
function _fmPasteResolve(rows, ex) {
  let created = 0, imported = 0;
  const made = [], pasted = [];   // in order: roles are set once every row is resolved, so each sees the others
  rows.forEach(r => {
    let id = r.ingredientId;
    if (!id) {
      const again = _fmPasteParse(r.name + '\t1', db.ingredients, ex).rows[0];   // made earlier in this same paste
      id = again && again.ingredientId;
      const e = !id && r.exampleKey && ex && (ex.ingredients || []).find(x => x.key === r.exampleKey);
      if (e && typeof _ingExRecord === 'function' && typeof createIngredient === 'function') { const ni = createIngredient(_ingExRecord(e)); id = ni && ni.id; if (id) imported++; }
      else if (!id && typeof createIngredient === 'function') { const ni = createIngredient({ name: r.name, ...(r.cas ? { cas: r.cas } : {}) }); id = ni && ni.id; if (id) { created++; made.push(id); } }
    }
    pasted.push({ id, r });
  });
  return { pasted, made, created, imported };
}
function fmPasteApply() {
  const ex = _fmPasteExamples();
  const read = typeof _fmPasteRead === 'function' ? _fmPasteRead() : _fmPasteParse(document.getElementById('ff-paste-text')?.value, db.ingredients, ex);
  const { rows } = read;
  if (!rows.length) return;
  const nameEl = document.getElementById('ff-name');
  if (read.recipe && nameEl && !nameEl.value.trim()) nameEl.value = read.recipe.name;
  const tbody = document.getElementById('ff-comp-body');
  if (!tbody) return;
  // A lone blank row (a new form's starter) gives way to the pasted ones.
  [...tbody.querySelectorAll('tr')].forEach(tr => {
    const sel = tr.querySelector('.ff-ing'), amt = tr.querySelector('.ff-amt');
    if ((!sel || !sel.value) && (!amt || !amt.value)) tr.remove();
  });
  const { pasted, made, created, imported } = _fmPasteResolve(rows, ex);
  const ctxAll = [...pasted.map(p => p.id), ...[...tbody.querySelectorAll('.ff-ing')].map(x => String(x.value || '')).filter(v => v.startsWith('ing:')).map(v => v.slice(4))].filter(Boolean);
  pasted.forEach(({ id, r }) => {
    const tr = document.createElement('tr');
    tr.style.borderBottom = '1px solid var(--border)';
    tr.innerHTML = fmCompRowHtml({ ingredientId: id || '', amount: r.amount, unit: r.unit, role: r.qs ? 'Balance (q.s.)' : _fmRoleFromIngredient(id, ctxAll.filter(x => x !== id)) }, tbody.children.length, '', { parentId: tbody.dataset.parentId || null });
    tbody.appendChild(tr);
  });
  if (typeof _fmSyncCompAddSlot === 'function') _fmSyncCompAddSlot();
  _fmHistSchedule(0);
  fmUpdateTotal();
  document.getElementById('ff-paste-text').value = '';
  fmPastePreview();
  fmPasteToggle(false);
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.0286b417c2", { defaultValue: "Added {{p0}} row{{p1}}{{p2}}{{p3}}.", p0: rows.length, p1: rows.length === 1 ? '' : 's', p2: imported ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.3408878bef", { defaultValue: ", {{p0}} from Examples", p0: imported }) : (`, ${imported} from Examples`)) : '', p3: created ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.30a542fd87", { defaultValue: ", {{p0}} new ingredient{{p1}}", p0: created, p1: created === 1 ? '' : 's' }) : (`, ${created} new ingredient${created === 1 ? '' : 's'}`)) : '' }) : (`Added ${rows.length} row${rows.length === 1 ? '' : 's'}${imported ? `, ${imported} from Examples` : ''}${created ? `, ${created} new ingredient${created === 1 ? '' : 's'}` : ''}.`)));
  if (made.length) _fmPasteUndoOnCancel(made);
}
// Ingredients a paste made are new records the moment the rows go in. Cancel the form and they move to Trash again
// (DF-1214b #4: a cancelled paste left an empty "Glycerine" behind), unless a saved formula now uses one or it has
// been given a price since.
function _fmPasteUndoOnCancel(ids) {
  if (typeof _modalOnCancel === 'undefined') return;
  const prev = _modalOnCancel;
  _modalOnCancel = () => {
    if (typeof prev === 'function') prev();
    const used = id => (db.formulations || []).some(f => (f.composition || []).some(c => c && c.ingredientId === id));
    const gone = ids.filter(id => {
      const ing = (db.ingredients || []).find(x => x && x.id === id);
      if (!ing || used(id) || (ing.cost != null && ing.cost !== "")) return false;
      if (typeof deleteIngredient === 'function') deleteIngredient(id);
      return true;
    });
    if (gone.length) toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.990db26865", { defaultValue: "Moved {{p0}} ingredient{{p1}} the paste added to Trash.", p0: gone.length, p1: gone.length === 1 ? '' : 's' }) : (`Moved ${gone.length} ingredient${gone.length === 1 ? '' : 's'} the paste added to Trash.`)));
  };
}

// ---- Every recipe on a sheet at once (24 Dec: 30 formulas from Excel meant 30 forms) ----
function openPasteRecipesModal() {
  const projs = (db.projects || []).filter(p => p && !p._trashed && !p.deletedAt).slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.c67128812b", { defaultValue: "Paste recipes from Excel" }) : ('Paste recipes from Excel')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.830bc4c615", { defaultValue: "<div class=\"fpr\"> <div class=\"fpr-help\">Copy the cells in Excel and paste them here: ingredients down the side, a recipe in each column.</div> <textarea id=\"fpr-text\" rows=\"7\" aria-label=\"Recipes\" placeholder=\"Ingredient&#9;F-01&#9;F-02&#10;Water&#9;78.8&#9;76.8&#10;Glycerin&#9;3&#9;5\" oninput=\"_fprPreview()\"></textarea> <div id=\"fpr-preview\" aria-live=\"polite\"></div> {{p0}} </div>", p0: projs.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.e9ab5b439d", { defaultValue: "<div class=\"form-group fpr-proj\"><label for=\"fpr-project\">Project</label><select id=\"fpr-project\" data-fl-form-dd=\"asis\"><option value=\"\">No project</option>{{p0}}</select></div>", p0: projs.map(p => `<option value="${esc(p.id)}">${esc(p.name || p.uid || '')}</option>`).join('') }) : (`<div class="form-group fpr-proj"><label for="fpr-project">Project</label><select id="fpr-project" data-fl-form-dd="asis"><option value="">No project</option>${projs.map(p => `<option value="${esc(p.id)}">${esc(p.name || p.uid || '')}</option>`).join('')}</select></div>`)) : '' }) : (`<div class="fpr">
      <div class="fpr-help">Copy the cells in Excel and paste them here: ingredients down the side, a recipe in each column.</div>
      <textarea id="fpr-text" rows="7" aria-label="Recipes" placeholder="Ingredient&#9;F-01&#9;F-02&#10;Water&#9;78.8&#9;76.8&#10;Glycerin&#9;3&#9;5" oninput="_fprPreview()"></textarea>
      <div id="fpr-preview" aria-live="polite"></div>
      ${projs.length ? `<div class="form-group fpr-proj"><label for="fpr-project">Project</label><select id="fpr-project" data-fl-form-dd="asis"><option value="">No project</option>${projs.map(p => `<option value="${esc(p.id)}">${esc(p.name || p.uid || '')}</option>`).join('')}</select></div>` : ''}
    </div>`)), () => _fprImport(), true, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.e629e3f1ed", { defaultValue: "Add formulas" }) : ('Add formulas')));
  if (typeof _ingExLoad === 'function' && !_fmPasteExamples()) _ingExLoad().then(() => _fprPreview());
  _fprPreview();
  setTimeout(() => document.getElementById('fpr-text')?.focus(), 0);
}
// → [{ name, rows, bad, unit, total }]; one recipe when the sheet has one amount column.
// The sheet's own title: a lone line of words above the table ("Palm-free bar, trial 3"), else ''.
function _fprTitle(text) {
  const rows = String(text || '').split(/\r?\n/).filter(l => l.trim()).slice(0, 6).map(l => _fmPasteCells(l.replace(/[ \r]+$/, '')).cells.map(c => String(c || '').trim()).filter(Boolean));
  const at = rows.findIndex(c => c.length > 1), t = at > 0 ? rows.slice(0, at).filter(c => c.length === 1 && /\p{L}/u.test(c[0]) && !_FM_PASTE_AMT_RE.test(c[0]))[0] : null;
  return t && t[0].length <= 80 ? t[0].replace(/\s*[:]\s*$/, '') : '';
}
function _fprRead() {
  const text = document.getElementById('fpr-text')?.value || '', sh = _fmPasteSheet(text), ex = _fmPasteExamples();
  const one = (name, p, bad) => { const us = [...new Set(p.rows.map(r => r.unit))]; return { name, rows: p.rows, bad, unit: us.length === 1 ? us[0] : '', total: us.length === 1 ? p.rows.reduce((t, r) => t + r.amount, 0) : null }; };
  if (sh) return { below: sh.below, recipes: sh.recipes.map(r => { const p = _fmPasteParse(r.text, db.ingredients, ex, { commaDec: sh.commaDec }); return one(r.name, p, p.bad.map(l => r.lines[l - 2]).filter(Boolean)); }) };
  const p = _fmPasteParse(text, db.ingredients, ex);
  return { below: [], recipes: p.rows.length ? [(t => one(t || 'Pasted recipe', p, t ? p.bad.filter(l => l > 1) : p.bad))(_fprTitle(text))] : [] };
}
function _fprPreview() {
  const host = document.getElementById('fpr-preview'), btn = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
  if (!host) return;
  const { recipes, below } = _fprRead(), typed = !!(document.getElementById('fpr-text')?.value || '').trim();
  if (btn) { btn.disabled = !recipes.length; }
  if (!recipes.length) { host.innerHTML = typed ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.720ce1c1f0", { defaultValue: "<div class=\"fpr-note\">No recipe found. The first line needs headings, with the ingredient names in one column.</div>" }) : ('<div class="fpr-note">No recipe found. The first line needs headings, with the ingredient names in one column.</div>')) : ''; return; }
  const off = new Set([...host.querySelectorAll('.fpr-pick:not(:checked)')].map(x => x.dataset.name));
  const all = recipes.flatMap(r => r.rows), uniq = new Map(all.map(r => [r.name.trim().toLowerCase(), r])), list = [...uniq.values()];
  const near = list.filter(r => r.ingredientId && r.matched), ex = list.filter(r => !r.ingredientId && r.exampleKey), fresh = list.filter(r => !r.ingredientId && !r.exampleKey);
  const num = v => String(+(+v).toFixed(2));
  const note = r => [r.unit === 'wt%' && Math.abs(r.total - 100) > 0.05 ? 'Not 100%' : '', r.bad.length ? `Skipped line${r.bad.length === 1 ? '' : 's'} ${r.bad.join(', ')}: no clear amount` : ''].filter(Boolean).join('. ');
  host.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.93d2cbb2e0", { defaultValue: "<div class=\"fpr-scroll\"><table class=\"fpr-table\"><thead><tr><th class=\"fpr-ck\"></th><th>Formula</th><th class=\"num\">Ingredients</th><th class=\"num\">Total</th><th></th></tr></thead><tbody>{{p0}}</tbody></table></div> <div class=\"fpr-note\">{{p1}}</div>", p0: recipes.map((r, i) =>
    `<tr><td><input type="checkbox" class="fpr-pick" id="fpr-p-${i}" data-name="${esc(r.name)}" ${off.has(r.name) ? '' : 'checked'}></td><td><label for="fpr-p-${i}">${esc(r.name)}</label></td><td class="num">${r.rows.length}</td><td class="num fl-val">${r.total == null ? 'mixed units' : `${num(r.total)} ${esc(r.unit)}`}</td><td class="fpr-warn">${esc(note(r))}</td></tr>`).join(''), p1: [`${list.length - fresh.length - ex.length} of ${list.length} ingredients are in your library.`,
      near.length ? `Read as: ${near.map(r => `${esc(r.name)} → ${esc(r.matched)}`).join(', ')}.` : '',
      ex.length ? `From Examples, with typical values: ${ex.map(r => esc(r.name)).join(', ')}.` : '',
      fresh.length ? `New, empty: ${fresh.map(r => esc(r.name)).join(', ')}.` : '',
      below.length ? `Left out: ${[...new Set(below)].map(esc).join(', ')}.` : ''].filter(Boolean).join(' ') }) : (`<div class="fpr-scroll"><table class="fpr-table"><thead><tr><th class="fpr-ck"></th><th>Formula</th><th class="num">Ingredients</th><th class="num">Total</th><th></th></tr></thead><tbody>${recipes.map((r, i) =>
    `<tr><td><input type="checkbox" class="fpr-pick" id="fpr-p-${i}" data-name="${esc(r.name)}" ${off.has(r.name) ? '' : 'checked'}></td><td><label for="fpr-p-${i}">${esc(r.name)}</label></td><td class="num">${r.rows.length}</td><td class="num fl-val">${r.total == null ? 'mixed units' : `${num(r.total)} ${esc(r.unit)}`}</td><td class="fpr-warn">${esc(note(r))}</td></tr>`).join('')}</tbody></table></div>
    <div class="fpr-note">${[`${list.length - fresh.length - ex.length} of ${list.length} ingredients are in your library.`,
      near.length ? `Read as: ${near.map(r => `${esc(r.name)} → ${esc(r.matched)}`).join(', ')}.` : '',
      ex.length ? `From Examples, with typical values: ${ex.map(r => esc(r.name)).join(', ')}.` : '',
      fresh.length ? `New, empty: ${fresh.map(r => esc(r.name)).join(', ')}.` : '',
      below.length ? `Left out: ${[...new Set(below)].map(esc).join(', ')}.` : ''].filter(Boolean).join(' ')}</div>`));
}
function _fprImport() {
  if (typeof flWriteRefused === 'function' && flWriteRefused('_fprImport()')) return false;
  const picks = [...document.querySelectorAll('#fpr-preview .fpr-pick')].map(x => x.checked), ex = _fmPasteExamples(), projectId = document.getElementById('fpr-project')?.value || '';
  const n = _fprRead().recipes.length;
  if (!n) { flRefuse('Paste your recipes first.', 'fpr-text'); return false; }
  if (!picks.some(Boolean)) { flRefuse('Tick at least one recipe.'); return false; }
  const done = []; let made = 0;
  for (let i = 0; i < n; i++) {
    if (picks[i] === false) continue;
    const r = _fprRead().recipes[i];   // read again: an ingredient the last recipe made is in the library now
    const res = _fmPasteResolve(r.rows, ex), ids = res.pasted.map(p => p.id).filter(Boolean);
    made += res.created + res.imported;
    const composition = res.pasted.filter(p => p.id).map(({ id, r: row }) => ({ ingredientId: id, amount: row.amount, unit: row.unit,
      role: row.qs ? 'Balance (q.s.)' : _fmRoleFromIngredient(id, ids.filter(x => x !== id)) }));
    const rec = createFormulation({ name: typeof _fexFreeName === 'function' ? _fexFreeName(r.name) : r.name, status: 'Draft', projectId, composition });
    if (rec) done.push(rec);
  }
  if (!done.length) return false;
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.06529e0eea", { defaultValue: "Added {{p0}} formula{{p1}}{{p2}}.", p0: done.length, p1: done.length === 1 ? '' : 's', p2: made ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.8e8c08f0c3", { defaultValue: "and {{p0}} ingredient{{p1}}", p0: made, p1: made === 1 ? '' : 's' }) : (` and ${made} ingredient${made === 1 ? '' : 's'}`)) : '' }) : (`Added ${done.length} formula${done.length === 1 ? '' : 's'}${made ? ` and ${made} ingredient${made === 1 ? '' : 's'}` : ''}.`)));
  setTimeout(() => done.length === 1 ? navigate('formulation-detail', done[0].id) : navigate('formulations'), 0);
  return true;
}

function fmAddCompRow() {
  const tbody = document.getElementById('ff-comp-body');
  const parentId = tbody?.dataset.parentId || null;
  const tr = document.createElement('tr');
  tr.style.borderBottom = '1px solid var(--border)';
  // fmCompRowHtml builds its own optgroup-style dropdown; ingOptions is ignored.
  tr.innerHTML = fmCompRowHtml({ ingredientId:'', amount:'', unit:'wt%', role:'' }, tbody.children.length, '', { parentId });
  tbody.appendChild(tr);
  _fmHistSchedule(0);
  return tr;
}

// The button's own: on a long recipe the new row landed below the fold with nothing to see (24 Dec), so bring it into
// view and put the cursor on its ingredient.
function fmAddCompRowShown() {
  const tr = fmAddCompRow(), b = tr && tr.querySelector('.ff-ing-trigger');
  if (!b) return;
  b.focus({ preventScroll: true });
  tr.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

// Keyboard navigation inside the composition editor: Enter moves to the
// same column in the next row, Shift+Enter moves up. Tab / Shift+Tab handle
// column movement via natural DOM order (browser default). On Enter at the
// last row, a new row is auto-appended.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const tbody = document.getElementById('ff-comp-body');
  if (!tbody) return;
  const cell = e.target?.closest('td');
  const tr = e.target?.closest('tr');
  if (!cell || !tr || tr.parentElement !== tbody) return;
  // Don't hijack Enter inside the modal's free-form text fields elsewhere;
  // we already filtered by ff-comp-body parentage.
  e.preventDefault();
  e.stopPropagation();
  const colIdx = Array.from(tr.children).indexOf(cell);
  const goPrev = e.shiftKey;
  let targetRow = goPrev ? tr.previousElementSibling : tr.nextElementSibling;
  if (!targetRow && !goPrev) {
    targetRow = fmAddCompRow();
  }
  if (!targetRow) return;
  const targetCell = targetRow.children[colIdx];
  const focusEl = targetCell?.querySelector('input, select, textarea, button');
  if (focusEl) {
    focusEl.focus();
    if (focusEl.select) focusEl.select();
  }
}, true);

// Unit-select onchange: handle the "+ Define new unit…" sentinel by
// warning that opening the unit-define modal will destroy this new-formula
// draft (the modal system only supports one modal at a time). If the user
// declines, revert the select to its previous valid value.
function fmHandleUnitChange(sel) {
  if (sel.value !== '__define__') {
    sel.dataset.prevUnit = sel.value;
    fmUpdateTotal();   // a unit change can create/clear a mixed-basis mix — re-check live
    return;
  }
  // Revert the select until a unit is actually saved. The Define-unit dialog
  // stacks over this form since build 31y, so the draft survives and the new
  // unit is selected on this row (no more "this closes your draft" warning).
  sel.value = sel.dataset.prevUnit || 'wt%';
  openDefineUnitModal('', name => {
    if (!name || !sel.isConnected) return;
    _flSelectNewUnit(sel, name);
    fmUpdateTotal();
  });
}

// Put a just-defined custom unit into a unit <select> (it was built before the
// unit existed) and select it; refresh a cell-picker trigger fronting it.
function _flSelectNewUnit(sel, name) {
  if (![...sel.options].some(o => o.value === name)) {
    const def = sel.querySelector('option[value="__define__"]');
    const grp = def && def.parentElement !== sel ? def.parentElement : null;
    sel.insertBefore(new Option(name, name), grp || def || null);
  }
  sel.value = name;
  sel.dataset.prevUnit = name;
  const lbl = sel.parentElement && sel.parentElement.querySelector('.ff-cell-trigger-label');
  if (lbl) lbl.textContent = name;
}

// When the mixed-basis warning first appears, scroll it into view and flash the
// offending rows (the minority basis — the "odd ones out" that broke the shared
// basis) so it's obvious which rows to fix.
function _fmFlashMixedRows(rows) {
  rows = rows || Array.from(document.querySelectorAll('#ff-comp-body tr'));
  const pct = [], abs = [];
  rows.forEach(tr => {
    const unit = tr.querySelector('.ff-unit')?.value || '';
    const amt = parseFloat(tr.querySelector('.ff-amt')?.value);
    if (!isFinite(amt) || amt === 0) return;
    if (unit === 'wt%' || unit === 'vol%') pct.push(tr);
    else if ((typeof MASS_TO_KG !== 'undefined' && unit in MASS_TO_KG) || (typeof VOL_TO_L !== 'undefined' && unit in VOL_TO_L)) abs.push(tr);
  });
  if (!pct.length || !abs.length) return;
  const targets = (abs.length <= pct.length) ? abs : pct;   // flash the minority (outliers)
  const warn = document.getElementById('ff-mixed-basis-warning');
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (warn) warn.scrollIntoView({ behavior: 'smooth', block: 'center' });
    targets.forEach(tr => {
      const orig = tr.style.background;
      tr.style.transition = 'background-color 1.2s ease-out';
      tr.style.background = 'var(--dk-red-bg2, #fee2e2)';
      setTimeout(() => { tr.style.background = orig; }, 900);
      setTimeout(() => { tr.style.transition = ''; }, 2100);
    });
  }));
}

function fmRemoveCompRow(btn) {
  const tr = btn.closest('tr');
  const tbody = document.getElementById('ff-comp-body');
  if (tbody.children.length > 1) { tr.remove(); fmUpdateTotal(); _fmHistSchedule(0); }
}

// ---- Undo / redo for the Edit Formula composition (build 31r) ------------
// The form is staged (nothing saves until Save), so history is a list of
// SNAPSHOTS of the rows: ingredient, amount, unit, role and the carried
// range / notes. Every change path already ends in fmUpdateTotal (typing, the
// ingredient picker, remove, ⚖ / q.s. / fill) or fires a change event (unit /
// role pickers), so recording hooks there, debounced so a burst of typing is
// ONE step; structural edits (add / remove row) record at once. Identical
// snapshots are skipped. ⌘Z / ⇧⌘Z (Ctrl+Z / Ctrl+Y) act when focus is NOT in
// a text field, so the browser's own in-field undo keeps working there.
let _fmHist = { stack: [], idx: -1, timer: null, restoring: false };
function _fmHistSnap() {
  const rows = Array.from(document.querySelectorAll('#ff-comp-body tr'));
  return JSON.stringify(rows.map(tr => ({
    v: tr.querySelector('.ff-ing')?.value || '',
    amount: tr.querySelector('.ff-amt')?.value ?? '',
    unit: tr.querySelector('.ff-unit')?.value || 'wt%',
    role: _readRoleField(tr, 'ff-role') || '',
    min: tr.dataset.minAmount ?? null, max: tr.dataset.maxAmount ?? null, notes: tr.dataset.notes ?? null,
  })));
}
function _fmHistRecord() {
  clearTimeout(_fmHist.timer); _fmHist.timer = null;
  if (_fmHist.restoring || !document.getElementById('ff-comp-body')) return;
  const snap = _fmHistSnap();
  if (_fmHist.stack[_fmHist.idx] === snap) return;
  _fmHist.stack = _fmHist.stack.slice(0, _fmHist.idx + 1);   // a new change drops the redo branch
  _fmHist.stack.push(snap);
  if (_fmHist.stack.length > 60) _fmHist.stack.shift();
  _fmHist.idx = _fmHist.stack.length - 1;
  _fmHistButtons();
}
function _fmHistSchedule(delay) {
  if (_fmHist.restoring || _fmHist.idx < 0) return;   // not initialised (modal opening) or mid-restore
  clearTimeout(_fmHist.timer);
  _fmHist.timer = setTimeout(_fmHistRecord, delay == null ? 600 : delay);
}
function _fmHistReset() {
  clearTimeout(_fmHist.timer);
  _fmHist = { stack: [], idx: -1, timer: null, restoring: false };
  if (!document.getElementById('ff-comp-body')) return;
  _fmHist.stack = [_fmHistSnap()]; _fmHist.idx = 0;
  _fmHistButtons();
}
function _fmHistButtons() {
  const u = document.getElementById('ff-undo'), r = document.getElementById('ff-redo');
  if (u) u.disabled = _fmHist.idx <= 0;
  if (r) r.disabled = _fmHist.idx >= _fmHist.stack.length - 1;
}
function _fmHistApply(snap) {
  const tbody = document.getElementById('ff-comp-body');
  if (!tbody) return;
  const parentId = tbody.dataset.parentId || null;
  _fmHist.restoring = true;
  try {
    tbody.innerHTML = JSON.parse(snap).map((r, i) => {
      const [kind, refId] = (r.v || '').split(':');
      const row = {
        ingredientId: kind === 'ing' ? refId : '', formulationId: kind === 'sub' ? refId : '',
        amount: r.amount, unit: r.unit, role: r.role,
        minAmount: r.min, maxAmount: r.max, notes: r.notes,
      };
      return fmCompRowHtml(row, i, '', { parentId });
    }).join('');
    fmUpdateTotal();
  } finally { _fmHist.restoring = false; }
  _fmHistButtons();
}
function fmCompUndo() {
  if (_fmHist.timer) _fmHistRecord();   // commit pending typing first, so undo steps over it
  if (_fmHist.idx <= 0) return;
  _fmHist.idx--; _fmHistApply(_fmHist.stack[_fmHist.idx]);
}
function fmCompRedo() {
  if (_fmHist.timer) _fmHistRecord();
  if (_fmHist.idx >= _fmHist.stack.length - 1) return;
  _fmHist.idx++; _fmHistApply(_fmHist.stack[_fmHist.idx]);
}
if (typeof document !== 'undefined') {
  // Unit / role pickers (and a custom role typed in) fire change events.
  document.addEventListener('change', (e) => {
    if (e.target && e.target.closest && e.target.closest('#ff-comp-body')) _fmHistSchedule(0);
  });
  document.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || !document.getElementById('ff-comp-body')) return;
    const k = (e.key || '').toLowerCase();
    const redo = (k === 'z' && e.shiftKey) || (k === 'y' && !e.metaKey);
    if (k !== 'z' && !redo) return;
    const t = e.target, tag = (t && t.tagName) || '';
    if (tag === 'TEXTAREA' || (tag === 'INPUT' && !/^(checkbox|radio|button)$/i.test(t.type || '')) || (t && t.isContentEditable)) return;
    e.preventDefault();
    if (redo) fmCompRedo(); else fmCompUndo();
  });
}

// ============================================================
// Inline composition row picker — popover over the trigger button
// ------------------------------------------------------------
// The composition table in the New/Edit Formula modal can't host
// the full 2-col picker from the composition-row modal (no room),
// so each row's ingredient cell is a button that opens this
// floating popover. The popover offers the same search + recents
// + function-chip + scrollable-list UX. Selection writes back to
// the row's hidden <select> (which is still the save-path source
// of truth) and updates the trigger's label.
// ============================================================
let _fmPickerTrigger = null;

function _fmRowDisplayLabel(rawVal) {
  if (!rawVal) return '— Select ingredient or sub-formula —';
  const [kind, refId] = rawVal.split(':');
  if (kind === 'ing') {
    const ing = db.ingredients.find(i => i.id === refId);
    return ing ? (ing.name || ing.uid || '—') : '[deleted ingredient]';
  }
  if (kind === 'sub') {
    const sub = db.formulations.find(g => g.id === refId);
    // Plain-text marker, NOT the fl-tri span: all three callers render this
    // as text (esc() into the trigger button, textContent on pick, <option>
    // text), so markup here showed up literally as `<span class="fl-tri…">`
    // on the button. A literal glyph keeps the ingredient-vs-sub-formula cue
    // without needing innerHTML on a user-supplied name.
    return '▸ ' + (sub ? (sub.name || sub.uid || '—') : '[deleted sub-formula]');
  }
  return '— Select ingredient or sub-formula —';
}

function _fmEnsurePicker() {
  let pop = document.getElementById('fm-row-picker');
  if (pop) return pop;
  pop = document.createElement('div');
  pop.id = 'fm-row-picker';
  // Sized for the common case where the row trigger is near the middle
  // of the modal — width fits CAS + supplier + chips per row, max-height
  // gives ~8 ingredient rows visible above the fold. When the trigger
  // is near the top or bottom edge, fmOpenRowPicker overrides max-height
  // based on actual available space so the picker stays usable.
  pop.style.cssText = 'position:fixed;z-index:10000;width:460px;max-height:82vh;min-height:320px;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:8px;box-shadow:0 10px 32px rgba(15,23,42,0.18);display:none;flex-direction:column;overflow:hidden';
  pop.innerHTML = `
    <div style="padding:8px 10px;border-bottom:1px solid var(--border);background:var(--dk-subtle, #f8fafc);display:flex;align-items:center;gap:6px">
      <input id="fm-pick-search" type="search" placeholder="Search name, CAS, supplier…"
             autocomplete="off"
             style="flex:1;min-width:0;padding:6px 8px;border:1px solid var(--border);border-radius:10px;font-size:12px"
             oninput="_fmPickerFilter(this.value)" />
      <button type="button" onclick="_fmClosePicker()" title="Close (Esc)"
              aria-label="Close picker"
              style="flex:0 0 auto;width:26px;height:26px;border:1px solid var(--border);background:var(--dk-surface, #fff);color:var(--text-muted);border-radius:4px;font-size:14px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center">×</button>
    </div>
    <div id="fm-pick-recents" style="display:none;flex-shrink:0;padding:6px 10px 4px;border-bottom:1px solid var(--dk-line-soft, #f1f5f9);background:var(--dk-subtle, #fafbfc);max-height:104px;overflow-y:auto"></div>
    <div id="fm-pick-fnchips-wrap" style="display:none;flex-shrink:0;background:var(--dk-surface, #fff);border-bottom:1px solid var(--dk-line-soft, #f1f5f9)">
      <div id="fm-pick-fnchips" style="padding:6px 10px 2px;overflow:hidden"></div>
      <div id="fm-pick-fnchips-toggle" style="display:none;padding:0 10px 5px"></div>
    </div>
    <div id="fm-pick-list" style="flex:1;overflow-y:auto;background:var(--dk-surface, #fff)"></div>`;
  document.body.appendChild(pop);
  // Click-outside-to-close. Uses CAPTURE phase because the modal that
  // hosts the picker has `onclick="event.stopPropagation()"` on its
  // .modal inner div — without capture, clicks inside the modal body
  // (but outside the picker) never reach this handler and the picker
  // wouldn't close. Capture fires top-down before any bubble-phase
  // stopPropagation can swallow it. The trigger guard prevents an
  // immediate re-close when the user clicks the same row's trigger
  // a second time to dismiss; clicking a DIFFERENT trigger keeps
  // skipping here, then the trigger's own onclick re-runs
  // fmOpenRowPicker for the new row.
  document.addEventListener('click', (e) => {
    const isOpen = pop.style.display === 'flex';
    if (!isOpen) return;
    if (pop.contains(e.target)) return;
    if (e.target.closest('.ff-ing-trigger')) return;
    _fmClosePicker();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && pop.style.display === 'flex') _fmClosePicker();
  });

  // Hover tooltip — surfaces metadata the picker row doesn't already
  // show: density, MW, cost + unit, stock numeric value, GHS pictograms,
  // and notes. Positioned to the right of the popover (or left if there
  // isn't room on the right). Single shared element re-anchored per
  // hover, so 1000+ ingredients don't materialize 1000 tooltip DOMs.
  // Skips touch devices via pointer type, so taps don't surface a
  // tooltip the user can't dismiss.
  pop.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const row = e.target.closest('.fm-pick-row[data-kind="ing"]');
    if (!row) return;
    const pick = row.getAttribute('data-pick') || '';
    if (!pick.startsWith('ing:')) return;
    _fmPickerShowTooltip(row, pick.slice(4));
  });
  pop.addEventListener('pointerout', (e) => {
    // Hide when leaving a row, unless the pointer moved into another row.
    const from = e.target.closest('.fm-pick-row');
    const to = e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.fm-pick-row');
    if (from && from !== to) _fmPickerHideTooltip();
  });
  // Also hide when the user scrolls the list (tooltip would stay
  // pinned to a stale row position otherwise).
  pop.addEventListener('scroll', () => _fmPickerHideTooltip(), true);
  return pop;
}

let _fmPickTipEl = null;
function _fmEnsurePickTooltip() {
  if (_fmPickTipEl) return _fmPickTipEl;
  const el = document.createElement('div');
  el.id = 'fm-pick-tooltip';
  // Surface (fill, text color, corners, shadow) from the shared tooltip look in styles.css (12 Dec).
  el.setAttribute('role', 'tooltip');
  el.style.cssText = 'position:fixed;z-index:10001;width:280px;max-height:320px;overflow-y:auto;padding:10px 12px;font-size:12px;display:none;pointer-events:none';
  document.body.appendChild(el);
  _fmPickTipEl = el;
  return el;
}
function _fmPickerHideTooltip() {
  if (_fmPickTipEl) _fmPickTipEl.style.display = 'none';
}
function _fmPickerShowTooltip(rowEl, ingredientId) {
  const ing = db.ingredients.find(i => i.id === ingredientId);
  if (!ing) return;
  const tip = _fmEnsurePickTooltip();
  // Build body — only include sections that have data so the tooltip
  // doesn't show a wall of "—" placeholders for ingredients with sparse
  // metadata (common in early library curation).
  const sections = [];
  // Identity strip (chemicalName if different from name)
  if (ing.chemicalName && ing.chemicalName.toLowerCase() !== (ing.name || '').toLowerCase()) {
    sections.push(`<div style="font-style:italic;color:var(--text-muted);margin-bottom:6px">${esc(ing.chemicalName)}</div>`);
  }
  // Aliases — small chip row if user has set in-house codes / nicknames
  if (Array.isArray(ing.aliases) && ing.aliases.length) {
    sections.push(`<div style="display:flex;flex-wrap:wrap;gap:3px;margin-bottom:6px">${ing.aliases.map(a => `<span style="display:inline-block;padding:1px 6px;border-radius:9999px;background:var(--dk-raised, #f1f5f9);color:var(--dk-muted, #64748b);font-size:10px;border:1px solid var(--dk-line, #cbd5e1)">${esc(a)}</span>`).join('')}</div>`);
  }
  // Tier 1 expansion fields — surface peptide/oligo sequence, taxon, and
  // ingredient class so the picker tooltip remains the "one-stop preview."
  if (ing.sequence?.raw) {
    sections.push(`<div style="margin-bottom:6px"><strong>${esc(ing.sequence.type === 'oligo' ? 'Oligo' : 'Peptide')}</strong> <code style="font-family:ui-monospace,monospace;font-size:11.5px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:1px 5px">${esc(ing.sequence.raw)}</code></div>`);
  }
  if (ing.taxon?.scientificName || ing.taxon?.ncbiId) {
    const taxonBits = [
      ing.taxon.scientificName ? `<em>${esc(ing.taxon.scientificName)}</em>` : '',
      ing.taxon.ncbiId ? `<span style="color:var(--text-muted);font-size:10.5px;font-family:monospace">taxon #${ing.taxon.ncbiId}</span>` : '',
    ].filter(Boolean).join(' · ');
    sections.push(`<div style="margin-bottom:6px"><strong>Taxon</strong> ${taxonBits}</div>`);
  }
  if (ing.ingredientClass) {
    sections.push(`<div style="margin-bottom:6px"><strong>Class</strong> <span style="display:inline-block;padding:1px 7px;border-radius:9999px;background:var(--dk-indigo-bg, #eef2ff);color:var(--dk-indigo-fg, #4338ca);font-size:10.5px;font-weight:500;border:1px solid var(--dk-indigo-line, #c7d2fe)">${esc(ing.ingredientClass)}</span></div>`);
  }
  // Physical line
  const phys = [];
  if (ing.density != null && ing.density !== '') phys.push(`<span><strong>Density</strong> ${esc(String(ing.density))} ${esc(ing.densityUnit || 'g/mL')}</span>`);
  if (ing.mw != null && ing.mw !== '') phys.push(`<span><strong>MW</strong> ${esc(String(ing.mw))}</span>`);
  if (ing.state) phys.push(`<span><strong>State</strong> ${esc(ing.state)}</span>`);
  if (phys.length) sections.push(`<div style="display:flex;flex-wrap:wrap;gap:6px 12px;margin-bottom:6px">${phys.join('')}</div>`);
  // Cost
  if (ing.cost != null && isFinite(parseFloat(ing.cost)) && !(typeof flCostHidden === 'function' && flCostHidden())) {   // 0267
    const costStr = (typeof formatMoney === 'function') ? formatMoney(parseFloat(ing.cost), ing.costCurrency || 'USD') : `${ing.cost} ${ing.costCurrency || 'USD'}`;
    sections.push(`<div style="margin-bottom:6px"><strong>Cost</strong> ${esc(costStr)}${ing.costUnit ? ' / ' + esc(ing.costUnit) : ''}</div>`);
  }
  // Stock numeric
  const stk = parseFloat(ing.stockOnHand);
  const thr = parseFloat(ing.reorderThreshold);
  if (isFinite(stk)) {
    let stockColor = 'var(--text)';
    if (stk <= 0) stockColor = '#b91c1c';
    else if (isFinite(thr) && stk < thr) stockColor = '#b45309';
    const reorder = isFinite(thr) ? ` <span style="color:var(--text-muted);font-size:11px">· reorder at ${thr}</span>` : '';
    sections.push(`<div style="margin-bottom:6px"><strong>Stock</strong> <span style="color:${stockColor};font-weight:500">${stk} ${esc(ing.stockUnit || '')}</span>${reorder}</div>`);
  }
  // GHS pictograms
  const pictograms = Array.isArray(ing.safety?.pictograms) ? ing.safety.pictograms : [];
  if (pictograms.length) {
    const picHtml = pictograms.map(p => (typeof ghsPictogramHtml === 'function') ? ghsPictogramHtml(p, { size: 18, withLabel: false }) : esc(p)).join(' ');
    sections.push(`<div style="margin-bottom:6px"><strong>GHS</strong> ${picHtml}</div>`);
  }
  // Notes — last so it can run long without pushing the prim stuff down
  if (ing.notes) {
    sections.push(`<div style="border-top:1px solid var(--dk-line-soft, #f1f5f9);padding-top:6px;margin-top:2px;color:var(--text-muted);font-size:11.5px;white-space:pre-wrap;max-height:80px;overflow-y:auto">${esc(ing.notes)}</div>`);
  }
  if (!sections.length) {
    // Don't bother showing an empty tooltip — the row already has CAS +
    // supplier + function + stock chip, which is plenty for sparse
    // ingredients.
    return;
  }
  // Cover-augmented header — 48px class-aware thumb on the left of the
  // name. Uses the same ingredientCoverHtml dispatcher as the main
  // list / cards so picker hover preview matches what users see when
  // scanning the library.
  const coverHtml = (typeof ingredientCoverHtml === 'function')
    ? `<div style="flex-shrink:0">${ingredientCoverHtml(ing, 48)}</div>` : '';
  tip.innerHTML = `<div style="display:flex;gap:10px;align-items:center;margin-bottom:6px">
      ${coverHtml}
      <div style="font-weight:600;font-size:13px;min-width:0;word-break:break-word">${esc(ing.name || '—')}</div>
    </div>` + sections.join('');
  // Position to the right of the popover. If overflow, flip to left.
  const pop = document.getElementById('fm-row-picker');
  if (!pop) return;
  const popRect = pop.getBoundingClientRect();
  const rowRect = rowEl.getBoundingClientRect();
  tip.style.display = 'block';
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  const vw = window.innerWidth, vh = window.innerHeight;
  let left = popRect.right + 8;
  if (left + tw > vw - 8) {
    // Flip to left of popover
    left = popRect.left - tw - 8;
    if (left < 8) left = 8;
  }
  let top = rowRect.top;
  if (top + th > vh - 8) top = Math.max(8, vh - th - 8);
  tip.style.left = left + 'px';
  tip.style.top  = top + 'px';
}

function _fmClosePicker() {
  const pop = document.getElementById('fm-row-picker');
  if (pop) pop.style.display = 'none';
  // Clear the search query so the next open starts fresh — confirming a pick
  // closes the picker but otherwise left the typed query in the bar, mismatched
  // against the full (re-rendered) list shown on reopen.
  const search = document.getElementById('fm-pick-search');
  if (search) search.value = '';
  _fmPickerTrigger = null;
  // Tooltip outlives display:none transitions unless we explicitly hide
  // it — otherwise a stale tooltip floats on screen after the picker
  // closes via × / Esc / outside-click.
  _fmPickerHideTooltip();
}

function fmOpenRowPicker(triggerBtn) {
  const pop = _fmEnsurePicker();
  _fmPickerTrigger = triggerBtn;
  const tr = triggerBtn.closest('tr');
  const sel = tr.querySelector('.ff-ing');
  const currentVal = sel ? sel.value : '';
  const parentId = document.getElementById('ff-comp-body')?.dataset.parentId || null;
  // Project context for the "Used in this project" section. In the
  // inline grid the active project comes from the ff-project select;
  // for an existing formula being edited we also exclude its own
  // composition so the picks aren't just a mirror of itself.
  const projectId = document.getElementById('ff-project')?.value || null;
  const projectCounts = _projectIngredientCounts(projectId, parentId);

  // Project Picks — top by frequency, ingredients only, excluding the
  // selection that's already in this row.
  const projectIngs = [...projectCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => db.ingredients.find(i => i.id === id))
    .filter(Boolean)
    .slice(0, 6);

  // Build the recents strip (top 6, ingredients only). De-dup against
  // Project Picks so the same chip doesn't appear twice.
  const projectIdSet = new Set(projectIngs.map(i => i.id));
  const recentIds = _recentIngredientsGet();
  const recentIngs = recentIds
    .map(id => db.ingredients.find(i => i.id === id))
    .filter(Boolean)
    .filter(i => !projectIdSet.has(i.id))
    .slice(0, 6);
  const recents = document.getElementById('fm-pick-recents');
  const chipRowHtml = (label, list, kind) => list.length ? `
      <div style="font-size:9px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:var(--text-muted);margin-bottom:4px">${esc(label)}</div>
      <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:${kind==='project'?'8px':'0'}">
        ${list.map(i => `<button type="button" data-pick="ing:${esc(i.id)}"
                                       title="${esc(i.name)}${kind==='project' ? ' · used '+(projectCounts.get(i.id)||0)+'×' : ''}"
                                       onclick="_fmPickerChoose('ing:${escJsAttr(i.id)}')"
                                       style="padding:3px 9px;border:1px solid ${kind==='project'?'#bfdbfe':'#cbd5e1'};background:${kind==='project'?'var(--dk-blue-bg, #eff6ff)':'var(--dk-surface, #fff)'};border-radius:9999px;font-size:11px;color:${kind==='project'?'var(--dk-blue-fg, #1e40af)':'var(--text)'};cursor:pointer;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(i.name)}</button>`).join('')}
      </div>` : '';
  const recentsHtml = (projectIngs.length || recentIngs.length)
    ? chipRowHtml('Used in this project', projectIngs, 'project') + chipRowHtml('Recently used', recentIngs, 'recent')
    : '';
  if (recentsHtml) {
    recents.innerHTML = recentsHtml;
    recents.style.display = '';
  } else {
    recents.style.display = 'none';
  }

  // Function chips — now with counts. Tells the user how many
  // ingredients are in each bucket so they can decide whether to
  // narrow before scrolling.
  const fnCounts = new Map();
  db.ingredients.forEach(i => {
    const fn = (i.function || '').trim();
    if (fn) fnCounts.set(fn, (fnCounts.get(fn) || 0) + 1);
  });
  const functionCats = [...fnCounts.keys()].sort((a, b) => a.localeCompare(b));
  const chipsEl = document.getElementById('fm-pick-fnchips');
  if (functionCats.length) {
    chipsEl.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.801d7b58d3", { defaultValue: "<div style=\"display:flex;flex-wrap:wrap;gap:4px\"> <button type=\"button\" class=\"fm-pick-fn-chip fm-pick-fn-active\" data-fn=\"\" onclick=\"_fmPickerSetFn('')\" style=\"padding:2px 9px;border:1px solid var(--primary);background:var(--primary);color:#fff;border-radius:9999px;font-size:10.5px;font-weight:500;cursor:pointer\">All ({{p0}})</button> {{p1}} </div>", p0: db.ingredients.length, p1: functionCats.map(fn => `<button type="button" class="fm-pick-fn-chip" data-fn="${esc(fn)}"
                                          onclick="_fmPickerSetFn('${escJsAttr(fn)}')"
                                          style="padding:2px 9px;border:1px solid var(--border);background:var(--dk-surface, #fff);color:var(--text-muted);border-radius:9999px;font-size:10.5px;font-weight:500;cursor:pointer">${esc(fn)} <span style="color:var(--dk-faint, #94a3b8);font-weight:400">(${fnCounts.get(fn)})</span></button>`).join('') }) : (`
      <div style="display:flex;flex-wrap:wrap;gap:4px">
        <button type="button" class="fm-pick-fn-chip fm-pick-fn-active" data-fn=""
                onclick="_fmPickerSetFn('')"
                style="padding:2px 9px;border:1px solid var(--primary);background:var(--primary);color:#fff;border-radius:9999px;font-size:10.5px;font-weight:500;cursor:pointer">All (${db.ingredients.length})</button>
        ${functionCats.map(fn => `<button type="button" class="fm-pick-fn-chip" data-fn="${esc(fn)}"
                                          onclick="_fmPickerSetFn('${escJsAttr(fn)}')"
                                          style="padding:2px 9px;border:1px solid var(--border);background:var(--dk-surface, #fff);color:var(--text-muted);border-radius:9999px;font-size:10.5px;font-weight:500;cursor:pointer">${esc(fn)} <span style="color:var(--dk-faint, #94a3b8);font-weight:400">(${fnCounts.get(fn)})</span></button>`).join('')}
      </div>`));
  }
  // Show/hide the whole chip block via its wrapper (keeps the collapse toggle
  // grouped with the chips); the collapse is applied after the popover lays out.
  const _fnWrap = document.getElementById('fm-pick-fnchips-wrap');
  if (_fnWrap) _fnWrap.style.display = functionCats.length ? '' : 'none';

  // List = ingredients + eligible sub-formulas (same shape as the
  // legacy <optgroup> dropdown, just rendered as rich rows).
  const ingSorted = db.ingredients.slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  const subSorted = db.formulations
    .filter(g => g.id !== parentId)
    .slice()
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  const list = document.getElementById('fm-pick-list');
  list.setAttribute('data-fn-filter', '');
  list.innerHTML = `
    ${ingSorted.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.55ebf6c79f", { defaultValue: "<div style=\"padding:5px 10px;background:var(--dk-subtle, #f8fafc);font-size:9.5px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:var(--text-muted);border-bottom:1px solid var(--dk-line-soft, #f1f5f9)\">Ingredients</div>" }) : (`<div style="padding:5px 10px;background:var(--dk-subtle, #f8fafc);font-size:9.5px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:var(--text-muted);border-bottom:1px solid var(--dk-line-soft, #f1f5f9)">Ingredients</div>`)) : ''}
    ${ingSorted.map(i => _fmPickIngRowHtml(i, currentVal === 'ing:' + i.id)).join('')}
    ${subSorted.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.4cc6ec7b3e", { defaultValue: "<div data-section=\"sub\" style=\"padding:5px 10px;background:var(--dk-subtle, #f8fafc);font-size:9.5px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:var(--text-muted);border-top:1px solid var(--dk-line-soft, #f1f5f9);border-bottom:1px solid var(--dk-line-soft, #f1f5f9)\">Sub-formulas</div>" }) : (`<div data-section="sub" style="padding:5px 10px;background:var(--dk-subtle, #f8fafc);font-size:9.5px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:var(--text-muted);border-top:1px solid var(--dk-line-soft, #f1f5f9);border-bottom:1px solid var(--dk-line-soft, #f1f5f9)">Sub-formulas</div>`)) : ''}
    ${subSorted.map(g => {
      let gate = (parentId && typeof canIncludeSubFormula === 'function') ? canIncludeSubFormula(parentId, g.id) : { ok: true };
      if (gate.ok && typeof flSubFormulaWallGate === 'function') gate = flSubFormulaWallGate(g, flFormProjectId(parentId), currentVal === 'sub:' + g.id) || gate;   // 2F: locked, with the reason
      return _fmPickSubRowHtml(g, currentVal === 'sub:' + g.id, gate);
    }).join('')}`;

  // Anchor on the side with more vertical space (above or below the
  // trigger). Previously this preferred "below" and only flipped above
  // when the popover would overflow — which left it squished against
  // the viewport bottom when the row was in the lower half of the
  // modal. Now we measure both sides and pick whichever has more room,
  // then size max-height to actually USE that space (up to 70vh) so
  // many more rows are visible. Min 320px keeps it usable even at the
  // worst pinch.
  const GAP = 6;
  const MIN_H = 320;
  const MAX_H = Math.floor(window.innerHeight * 0.7);
  const rect = triggerBtn.getBoundingClientRect();
  const vw = window.innerWidth, vh = window.innerHeight;
  const spaceBelow = vh - rect.bottom - 8 - GAP;
  const spaceAbove = rect.top - 8 - GAP;
  const useBelow = spaceBelow >= spaceAbove;
  const availableH = useBelow ? spaceBelow : spaceAbove;
  // Cap to MAX_H, but never go below MIN_H — better to overflow viewport
  // slightly than show a 100px popover with one ingredient row.
  const targetH = Math.max(MIN_H, Math.min(MAX_H, availableH));
  pop.style.maxHeight = targetH + 'px';
  pop.style.display = 'flex';
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  let left = rect.left;
  let top  = useBelow ? (rect.bottom + GAP) : (rect.top - ph - GAP);
  if (left + pw > vw - 8) left = Math.max(8, vw - pw - 8);
  // Final viewport clamp in case the chosen side is still too small
  // and the popover would spill off the top/bottom edge.
  if (top < 8) top = 8;
  if (top + ph > vh - 8) top = Math.max(8, vh - ph - 8);
  pop.style.left = left + 'px';
  // Opened above its row, it hangs from the row: a search that leaves two matches shrinks it toward the row, not
  // away from it (17 Nov: it floated at the top of the window, the form's name between it and its row).
  if (!useBelow && top === rect.top - ph - GAP) { pop.style.top = 'auto'; pop.style.bottom = (vh - rect.top + GAP) + 'px'; }
  else { pop.style.bottom = 'auto'; pop.style.top = top + 'px'; }
  _fmApplyFnChipsCollapse();   // collapse the function-chip row now that it's laid out

  // Focus search field for keyboard-first picking, then wire up arrow-
  // key navigation. The shared helper handles highlight + scroll-into-
  // view + Enter-to-pick; we just hand it our list/row selectors and a
  // choose() callback that routes to _fmPickerChoose.
  const searchEl = document.getElementById('fm-pick-search');
  const listEl = document.getElementById('fm-pick-list');
  setTimeout(() => searchEl?.focus(), 0);
  // Reset prior handler so reopening doesn't double-bind.
  _attachPickerKbdNav(searchEl, listEl, '.fm-pick-row', _fmPickerChoose);
  // Enter with no match left creates it, as the "+ Create" button offers (DF-1214b #7: Enter did nothing).
  if (searchEl) {
    if (searchEl._fmCreateKey) searchEl.removeEventListener('keydown', searchEl._fmCreateKey);
    searchEl._fmCreateKey = e => {
      if (e.key !== 'Enter' || e.isComposing) return;
      const q = (searchEl.value || '').trim();
      // Filtered-out rows stay in the list, hidden: only a visible one is a match.
      if (!q || (listEl && [...listEl.querySelectorAll('.fm-pick-row')].some(el => el.style.display !== 'none' && el.offsetParent !== null))) return;
      e.preventDefault();
      _fmPickerCreateInline(q);
    };
    searchEl.addEventListener('keydown', searchEl._fmCreateKey);
  }
}

// Inline-create an ingredient with the name the user typed. Minimal
// shape — name only; user enriches CAS / supplier / cost later from the
// Ingredients page. This kills the worst context switch in the formula
// authoring flow (open Ingredients → create → come back → re-open
// composition → re-find your row). Caught in the picker stress test —
// users were leaving the modal to add ingredients, losing draft state.
// Examples a picker search would find (DF-1214c #4: "sunflower" offered only a blank Create, though Examples holds
// Sunflower seed oil). Up to five not already in the library, by name, INCI or common name; each adds the Example
// with its typical values, like a pasted row does. The list loads once; the search reruns when it arrives.
function _fmExampleHits(q) {
  const list = (typeof _ingExCache !== 'undefined' && _ingExCache && _ingExCache.ingredients) || [];
  const n = String(q || '').trim().toLowerCase();
  if (n.length < 2 || !list.length) return [];
  const idx = typeof _ingExIndex === 'function' ? _ingExIndex() : null;
  const words = n.split(/\s+/).filter(Boolean);
  const hit = e => { const t = [e.name, e.inci, ...(e.aliases || [])].filter(Boolean).join(' | ').toLowerCase(); return words.every(w => t.includes(w)); };
  const starts = e => String(e.name || '').toLowerCase().startsWith(n) ? 0 : 1;
  return list.filter(e => hit(e) && !(idx && typeof _ingExMatch === 'function' && _ingExMatch(e, idx)))
    .sort((a, b) => starts(a) - starts(b) || String(a.name).localeCompare(String(b.name))).slice(0, 5);
}
function _fmExampleOffersHtml(q, searchId) {
  if (typeof _ingExCache !== 'undefined' && !_ingExCache && typeof _ingExLoad === 'function') {
    _ingExLoad().then(() => { const el = document.getElementById(searchId); if (el && el.value.trim() === String(q || '').trim()) el.dispatchEvent(new Event('input', { bubbles: true })); });
    return '';
  }
  const hits = _fmExampleHits(q);
  if (!hits.length) return '';
  return `<div class="fm-ex-offer" style="margin-top:12px;text-align:left"><div style="font-size:11px;font-weight:600;color:var(--text-muted);margin-bottom:4px">From Examples, typical values filled in</div>${hits.map(e =>
    `<button type="button" class="fm-ex-pick" onclick="_fmPickerCreateInline('${escJsAttr(e.name)}','${escJsAttr(e.key)}')" style="display:block;width:100%;text-align:left;padding:5px 8px;margin-top:2px;border:1px solid var(--border);background:var(--surface);border-radius:6px;font-size:12px;cursor:pointer">+ ${esc(e.name)}${e.function ? ` <span style="color:var(--text-muted);font-size:11px">· ${esc(e.function)}</span>` : ''}</button>`).join('')}</div>`;
}
function _fmPickerCreateInline(name, exampleKey) {
  const trimmed = String(name || '').trim();
  if (!trimmed) return;
  if (typeof createIngredient !== 'function') {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.77965b16ed", { defaultValue: "Cannot create ingredient — please refresh and try again." }) : ('Cannot create ingredient — please refresh and try again.')));
    return;
  }
  const ex = exampleKey && typeof _ingExCache !== 'undefined' && _ingExCache ? (_ingExCache.ingredients || []).find(e => e.key === exampleKey) : null;
  const ing = createIngredient(ex && typeof _ingExRecord === 'function' ? _ingExRecord(ex) : { name: trimmed });
  _recentIngredientsPush(ing.id);
  // Two paths: from the inline-grid popover (fm-row-picker) and from
  // the row-modal picker (ci-pane-ingredient). Detect by checking which
  // hidden input exists in the active modal.
  const triggerOpen = !!document.getElementById('fm-row-picker') && document.getElementById('fm-row-picker').style.display === 'flex';
  if (triggerOpen && _fmPickerTrigger) {
    _fmPickerChoose('ing:' + ing.id);
  } else {
    // Row-modal path — write the hidden input + refresh preview pane.
    const hidden = document.getElementById('ci-ing');
    if (hidden) hidden.value = ing.id;
    const prev = document.getElementById('ci-ing-preview');
    if (prev) prev.innerHTML = renderIngredientPreview(ing.id);
    // Also rebuild the row list so the new ingredient is visible
    // and the empty-state hint goes away.
    const list = document.getElementById('ci-ing-list');
    if (list) {
      const all = db.ingredients.slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''));
      list.innerHTML = all.map(i => _ciIngRowHtml(i, ing.id === i.id)).join('');
    }
    // Clear the search input so the new item is visible.
    const s = document.getElementById('ci-ing-search');
    if (s) s.value = '';
  }
  // The library just stopped being empty — swap the "add to the library first"
  // warning for the real + Add Row button so a second row is reachable.
  _fmSyncCompAddSlot();
  toast(ex ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.8d4be0bf5e", { defaultValue: "Added \"{{p0}}\" from Examples, with its typical values. Add your price and supplier on its page.", p0: trimmed }) : (`Added "${trimmed}" from Examples, with its typical values. Add your price and supplier on its page.`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.1e68cf89c7", { defaultValue: "Added \"{{p0}}\". Open the Ingredients page later to fill in CAS, supplier, cost, etc.", p0: trimmed }) : (`Added "${trimmed}". Open the Ingredients page later to fill in CAS, supplier, cost, etc.`)));
}

let _fmTwinMemo = null;
function _fmPickNameTwins() {
  const list = db.ingredients || [];
  if (_fmTwinMemo && _fmTwinMemo.src === list && _fmTwinMemo.n === list.length) return _fmTwinMemo.set;
  const seen = new Set(), set = new Set();
  list.forEach(x => { const k = (x && x.name || '').trim().toLowerCase(); if (!k) return; if (seen.has(k)) set.add(k); else seen.add(k); });
  _fmTwinMemo = { src: list, n: list.length, set };
  return set;
}
function _fmPickIngRowHtml(i, isSelected) {
  const sel = isSelected ? ' style="background:var(--dk-blue-bg, #eff6ff);padding:6px 10px;border-bottom:1px solid var(--dk-line-soft, #f1f5f9);cursor:pointer"' : ' style="padding:6px 10px;border-bottom:1px solid var(--dk-line-soft, #f1f5f9);cursor:pointer"';
  const fn = (i.function || '').trim();
  const fnChip = fn ? `<span style="display:inline-block;padding:0 6px;border-radius:9999px;background:var(--dk-indigo-bg, #eef2ff);color:var(--dk-indigo-fg, #4338ca);font-size:9.5px;font-weight:500">${esc(fn)}</span>` : '';
  const stk = parseFloat(i.stockOnHand);
  const thr = parseFloat(i.reorderThreshold);
  let stockChip = '';
  if (isFinite(stk) && stk <= 0) stockChip = `<span style="display:inline-block;padding:0 6px;border-radius:9999px;background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #b91c1c);font-size:9.5px;font-weight:600;margin-left:4px">out</span>`;
  else if (isFinite(stk) && isFinite(thr) && stk < thr) stockChip = `<span style="display:inline-block;padding:0 6px;border-radius:9999px;background:var(--dk-amber-bg2, #fef3c7);color:var(--dk-amber-fg, #92400e);font-size:9.5px;font-weight:600;margin-left:4px">low</span>`;
  // Two ingredients with one name (21 Nov sim: a tracked one and an untracked copy looked the same): the twins show
  // their ID and whether they carry stock.
  const twin = _fmPickNameTwins().has((i.name || '').trim().toLowerCase());
  const twinMeta = twin ? [i.uid && `<span translate="no">${esc(i.uid)}</span>`, i.stockUnit ? `${+parseFloat(i.stockOnHand || 0).toFixed(2)} ${esc(i.stockUnit)} in stock` : 'not stock-tracked'] : [];
  const meta = [...twinMeta, i.cas && `CAS ${esc(i.cas)}`, i.supplier && esc(i.supplier)].filter(Boolean).join(' · ');
  return `<div class="fm-pick-row${isSelected ? ' on' : ''}" data-pick="ing:${esc(i.id)}" data-name="${esc((i.name || '').toLowerCase())}"
                data-cas="${esc((i.cas || '').toLowerCase())}" data-sup="${esc((i.supplier || '').toLowerCase())}"
                data-fn="${esc(fn)}" data-kind="ing"
                onclick="_fmPickerChoose('ing:${escJsAttr(i.id)}')" ${sel}>
            <div style="font-weight:500;font-size:12.5px;color:var(--text);display:flex;align-items:center;gap:6px">
              <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(i.name || '—')}</span>
              ${fnChip}${stockChip}
            </div>
            ${meta ? `<div style="font-size:11px;color:var(--text-muted);margin-top:2px">${meta}</div>` : ''}
          </div>`;
}

function _fmPickSubRowHtml(g, isSelected, gate) {
  const disabled = !gate.ok;
  const bg = isSelected ? 'var(--dk-blue-bg, #eff6ff)' : 'var(--dk-surface, #fff)';
  const cursor = disabled ? 'not-allowed' : 'pointer';
  const opacity = disabled ? '0.55' : '1';
  const reason = disabled ? `<div style="font-size:10px;color:var(--dk-amber-fg, #d97706);margin-top:2px"><span class="fl-warn" aria-hidden="true"></span> ${esc(gate.reason)}</div>` : '';
  return `<div class="fm-pick-row${isSelected ? ' on' : ''}" data-pick="sub:${esc(g.id)}" data-name="${esc((g.name || '').toLowerCase())}"
                data-kind="sub" data-fn=""
                ${disabled ? '' : `onclick="_fmPickerChoose('sub:${escJsAttr(g.id)}')"`}
                style="background:${bg};padding:6px 10px;border-bottom:1px solid var(--dk-line-soft, #f1f5f9);cursor:${cursor};opacity:${opacity}">
            <div style="font-weight:500;font-size:12.5px;color:var(--text);display:flex;align-items:center;gap:6px">
              <button type="button" class="fm-pick-tri" onclick="event.stopPropagation();_fmPickToggleSubPreview(event,'${escJsAttr(g.id)}')" title="Peek at this sub-formula's ingredients (does not select it)" style="background:none;border:none;cursor:pointer;color:var(--text-muted);padding:0 2px 0 0;font-size:11px;line-height:1;flex:0 0 auto"><span class="fl-tri fl-tri-right"></span></button>
              <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(g.name || g.uid || '—')}</span>
              ${g.uid ? `<span style="font-size:10.5px;color:var(--dk-faint, #94a3b8)">${esc(g.uid)}</span>` : ''}
            </div>
            ${reason}
          </div>`;
}

// Peek at a sub-formula's composition inline in the picker, WITHOUT selecting
// it. The triangle used to be a decorative glyph on a row that selected on any
// click — a false disclosure affordance. Now it's a real toggle: expand to see
// what you'd be nesting (catches duplicate ingredients / surprises / near-cycles
// before you commit), collapse to hide. Selecting still happens by clicking the
// name/body. Works even on a cyclic-disabled row, since seeing its contents is
// exactly what explains why it's blocked.
function _fmPickToggleSubPreview(ev, subId) {
  if (ev && ev.stopPropagation) ev.stopPropagation();
  const list = document.getElementById('fm-pick-list');
  if (!list) return;
  const row = list.querySelector(`.fm-pick-row[data-pick="sub:${subId}"]`);
  if (!row) return;
  const tri = row.querySelector('.fm-pick-tri .fl-tri');
  const existing = list.querySelector(`.fm-pick-subpreview[data-preview-for="${subId}"]`);
  if (existing) {
    existing.remove();
    if (tri) { tri.classList.remove('fl-tri-down'); tri.classList.add('fl-tri-right'); }
    return;
  }
  const g = db.formulations.find(f => f.id === subId);
  if (!g) return;
  row.insertAdjacentHTML('afterend', _fmSubPreviewHtml(g));
  if (tri) { tri.classList.remove('fl-tri-right'); tri.classList.add('fl-tri-down'); }
}

// The indented "Contains …" preview block for one sub-formula. Non-interactive
// (deliberately NOT a .fm-pick-row, so it never gets picked, filtered, or hit
// by keyboard nav). Caps the list so a big recipe can't flood the popover.
function _fmSubPreviewHtml(g) {
  const comp = Array.isArray(g.composition) ? g.composition : [];
  const CAP = 8;
  const line = (c) => {
    let name, nested = false;
    if (c.ingredientId) {
      const ing = db.ingredients.find(i => i.id === c.ingredientId);
      name = ing ? ing.name : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.60fa278b58", { defaultValue: "(ingredient)" }) : ('(ingredient)'));
    } else if (c.formulationId) {
      nested = true;
      const sub = db.formulations.find(f => f.id === c.formulationId);
      name = sub ? (sub.name || sub.uid) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.374ac0d21c", { defaultValue: "(sub-formula)" }) : ('(sub-formula)'));
    } else {
      name = c.name || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.8365e16df9", { defaultValue: "(row)" }) : ('(row)'));
    }
    const amt = (c.amount != null && c.amount !== '') ? `${esc(String(c.amount))} ${esc(c.unit || 'wt%')}` : '';
    return `<div style="display:flex;gap:8px;padding:1px 0"><span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${nested ? '<span style="color:var(--dk-faint, #94a3b8)">↳ </span>' : ''}${esc(name || '—')}</span><span style="color:var(--dk-faint, #94a3b8);font-variant-numeric:tabular-nums;flex:0 0 auto">${amt}</span></div>`;
  };
  const body = comp.length
    ? comp.slice(0, CAP).map(line).join('') + (comp.length > CAP ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.cce5e544d9", { defaultValue: "<div style=\"color:var(--dk-faint, #94a3b8);padding-top:1px\">+ {{p0}} more</div>", p0: comp.length - CAP }) : (`<div style="color:var(--dk-faint, #94a3b8);padding-top:1px">+ ${comp.length - CAP} more</div>`)) : '')
    : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.7ca618da09", { defaultValue: "<div style=\"color:var(--dk-faint, #94a3b8);font-style:italic\">No ingredients yet</div>" }) : (`<div style="color:var(--dk-faint, #94a3b8);font-style:italic">No ingredients yet</div>`));
  return `<div class="fm-pick-subpreview" data-preview-for="${esc(g.id)}" style="padding:5px 10px 7px 28px;background:var(--dk-subtle, #fafbff);border-bottom:1px solid var(--dk-line-soft, #f1f5f9);font-size:11px;color:var(--text-muted)">
      <div style="font-size:9px;text-transform:uppercase;letter-spacing:0.05em;color:var(--dk-faint, #94a3b8);margin-bottom:3px">Contains</div>
      ${body}
    </div>`;
}

function _fmPickerFilter(q) {
  const list = document.getElementById('fm-pick-list');
  if (!list) return;
  // Any open sub-formula peek is anchored to a specific row; a filter can hide
  // that row, so collapse every preview (and reset its triangle) when the query
  // changes rather than leave an orphaned "Contains …" block floating.
  list.querySelectorAll('.fm-pick-subpreview').forEach(el => el.remove());
  list.querySelectorAll('.fm-pick-tri .fl-tri').forEach(t => { t.classList.remove('fl-tri-down'); t.classList.add('fl-tri-right'); });
  const needle = (q || '').toLowerCase().trim();
  // Searching → reclaim vertical space: hide the browse aids (recents + function
  // chips) so the result list gets the full panel height. Restore them when the
  // box is cleared (only if they actually have content). Any active function
  // filter still applies via data-fn-filter while the chips are hidden.
  const _rec = document.getElementById('fm-pick-recents');
  const _chips = document.getElementById('fm-pick-fnchips');
  const _chipsWrap = document.getElementById('fm-pick-fnchips-wrap');
  if (_rec)   _rec.style.display   = needle ? 'none' : ((_rec.innerHTML || '').trim() ? '' : 'none');
  if (_chipsWrap) {
    const hasChips = _chips && (_chips.innerHTML || '').trim();
    _chipsWrap.style.display = needle ? 'none' : (hasChips ? '' : 'none');
    if (!needle && hasChips) _fmApplyFnChipsCollapse();
  }
  const fnFilter = list.getAttribute('data-fn-filter') || '';
  // Ingredient lookup map for the synonym / fuzzy matcher. Sub-formula
  // rows fall back to the simpler name-substring (data-name attr) so
  // user-named sub-formulas don't pick up chemistry synonyms.
  const ingMap = new Map(db.ingredients.map(i => [i.id, i]));
  const rows = [...list.querySelectorAll('.fm-pick-row')];
  let visibleIng = 0, visibleSub = 0;
  rows.forEach(el => {
    const kind = el.getAttribute('data-kind') || 'ing';
    const fn   = el.getAttribute('data-fn')   || '';
    const fnOk = !fnFilter || (kind === 'ing' && fn === fnFilter);
    if (kind === 'sub' && fnFilter) { el.style.display = 'none'; return; }
    let textOk;
    if (kind === 'ing') {
      const pick = el.getAttribute('data-pick') || '';
      const ingId = pick.startsWith('ing:') ? pick.slice(4) : '';
      const ing = ingMap.get(ingId);
      textOk = ing ? _ingMatchesQuery(ing, needle) : false;
    } else {
      const name = (el.getAttribute('data-name') || '');
      textOk = !needle || name.includes(needle);
    }
    const show = textOk && fnOk;
    el.style.display = show ? '' : 'none';
    if (show) (kind === 'ing' ? visibleIng++ : visibleSub++);
  });
  // Fuzzy fallback for ingredient rows when L1+L2 returned zero.
  let usedFuzzy = false;
  if (!visibleIng && !visibleSub && needle.length >= 3) {
    rows.forEach(el => {
      if (el.getAttribute('data-kind') !== 'ing') return;
      const pick = el.getAttribute('data-pick') || '';
      const ingId = pick.startsWith('ing:') ? pick.slice(4) : '';
      const ing = ingMap.get(ingId);
      if (!ing) return;
      const fn = el.getAttribute('data-fn') || '';
      const fnOk = !fnFilter || fn === fnFilter;
      if (fnOk && _ingFuzzyMatches(ing, needle)) {
        el.style.display = '';
        visibleIng++;
        usedFuzzy = true;
      }
    });
  }
  // Hide the Sub-formulas section header when nothing matches there
  // (or when a function filter is active, which is ingredient-only).
  const subSection = list.querySelector('[data-section="sub"]');
  if (subSection) subSection.style.display = visibleSub ? '' : 'none';
  // Fuzzy banner — mirrors the row-modal picker behavior.
  let fuzzyBanner = document.getElementById('fm-pick-fuzzy-banner');
  if (usedFuzzy) {
    if (!fuzzyBanner) {
      fuzzyBanner = document.createElement('div');
      fuzzyBanner.id = 'fm-pick-fuzzy-banner';
      fuzzyBanner.style.cssText = 'padding:6px 10px;background:var(--dk-amber-bg2, #fef3c7);border-bottom:1px solid var(--dk-amber-line, #fde68a);color:var(--dk-amber-fg, #92400e);font-size:11px';
      list.insertBefore(fuzzyBanner, list.firstChild);
    }
    fuzzyBanner.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.8ff8df77db", { defaultValue: "No exact matches — showing close spellings of \"{{p0}}\".", p0: needle }) : (`No exact matches — showing close spellings of "${needle}".`));
  } else if (fuzzyBanner) {
    fuzzyBanner.remove();
  }

  // Empty-state with inline create. Shows only when search is non-empty
  // (we don't want to encourage "create" on an empty search) and at
  // least 2 chars are typed (avoids accidental creates from single
  // letters). Re-rendered every keystroke so the displayed query stays
  // current.
  let empty = document.getElementById('fm-pick-empty');
  const noMatches = visibleIng + visibleSub === 0;
  if (noMatches) {
    if (!empty) {
      empty = document.createElement('div');
      empty.id = 'fm-pick-empty';
      empty.style.cssText = 'padding:14px 12px;color:var(--text-muted);font-size:12px;text-align:center';
      list.appendChild(empty);
    }
    const searchQ = (q || '').trim();
    if (searchQ.length >= 2) {
      // An Example that fits comes first; a blank record is the fallback (DF-1214c #4).
      const offers = _fmExampleOffersHtml(searchQ, 'fm-pick-search');
      empty.innerHTML = offers
        ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.36efe5f585", { defaultValue: "No matches in your library for <strong>{{p0}}</strong>.{{p1}} <button type=\"button\" onclick=\"_fmPickerCreateInline('{{p2}}')\" style=\"margin-top:8px;padding:3px 10px;border:1px solid var(--border);background:transparent;color:var(--text-muted);border-radius:6px;font-size:11.5px;cursor:pointer\">+ Create \"{{p3}}\" empty instead</button>", p0: esc(searchQ), p1: offers, p2: escJsAttr(searchQ), p3: esc(searchQ) }) : (`No matches in your library for <strong>${esc(searchQ)}</strong>.${offers}
        <button type="button" onclick="_fmPickerCreateInline('${escJsAttr(searchQ)}')" style="margin-top:8px;padding:3px 10px;border:1px solid var(--border);background:transparent;color:var(--text-muted);border-radius:6px;font-size:11.5px;cursor:pointer">+ Create "${esc(searchQ)}" empty instead</button>`))
        : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.46da45c7b1", { defaultValue: "No matches for <strong>{{p0}}</strong>.<br> <button type=\"button\" onclick=\"_fmPickerCreateInline('{{p1}}')\" style=\"margin-top:8px;padding:5px 12px;border:1px solid var(--primary);background:var(--primary);color:#fff;border-radius:6px;font-size:12px;font-weight:500;cursor:pointer\">+ Create \"{{p2}}\" as new ingredient</button> <div style=\"font-size:10.5px;color:var(--dk-faint, #94a3b8);margin-top:5px\">You can fill in CAS, supplier, cost later from the Ingredients page.</div>", p0: esc(searchQ), p1: escJsAttr(searchQ), p2: esc(searchQ) }) : (`No matches for <strong>${esc(searchQ)}</strong>.<br>
        <button type="button" onclick="_fmPickerCreateInline('${escJsAttr(searchQ)}')"
                style="margin-top:8px;padding:5px 12px;border:1px solid var(--primary);background:var(--primary);color:#fff;border-radius:6px;font-size:12px;font-weight:500;cursor:pointer">+ Create "${esc(searchQ)}" as new ingredient</button>
        <div style="font-size:10.5px;color:var(--dk-faint, #94a3b8);margin-top:5px">You can fill in CAS, supplier, cost later from the Ingredients page.</div>`));
    } else {
      empty.innerHTML = searchQ
        ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.cdc0ae5103", { defaultValue: "Type 2+ characters to search or create." }) : (`Type 2+ characters to search or create.`))
        : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.7a814bb89c", { defaultValue: "Nothing matches the active function filter." }) : (`Nothing matches the active function filter.`));
    }
  } else if (empty) {
    empty.remove();
  }
}

// Collapsible function-chip row in the ingredient picker — same one-row-default
// + "Show all filters" toggle as the equipment picker (see _chipRowCollapse).
let _fmFnChipsExpanded = false;
function _fmApplyFnChipsCollapse() {
  _chipRowCollapse(document.getElementById('fm-pick-fnchips'), document.getElementById('fm-pick-fnchips-toggle'),
    _fmFnChipsExpanded, '_fmToggleFnChips()');
}
function _fmToggleFnChips() { _fmFnChipsExpanded = !_fmFnChipsExpanded; _fmApplyFnChipsCollapse(); }

function _fmPickerSetFn(fn) {
  const list = document.getElementById('fm-pick-list');
  if (!list) return;
  list.setAttribute('data-fn-filter', fn || '');
  document.querySelectorAll('.fm-pick-fn-chip').forEach(el => {
    const elFn = el.getAttribute('data-fn') || '';
    const active = elFn === (fn || '');
    el.style.background = active ? 'var(--primary)' : '#fff';
    el.style.color = active ? '#fff' : 'var(--text-muted)';
    el.style.borderColor = active ? 'var(--primary)' : 'var(--border)';
    el.classList.toggle('fm-pick-fn-active', active);
  });
  _fmPickerFilter(document.getElementById('fm-pick-search')?.value || '');
}

// Make sure the row's hidden <select> actually has an <option> for `val`
// before anything assigns it.
//
// The grid's <select> is the save path's source of truth (see fmCompRowHtml),
// but its options are built once, when the formula modal opens. Anything minted
// afterwards — an ingredient inline-created from the picker's empty state, a
// sub-formula created in another tab — has no option, and assigning an unknown
// value to a <select> is a silent no-op: the value stays "". The trigger label
// still showed the picked name, so the row LOOKED filled while the save read it
// as empty and aborted with "At least one row… is required" (user report,
// 2026-07-19). Minting the option here fixes every caller at once, and it
// self-heals other rows too since each pick runs through this.
function _fmEnsureRowOption(sel, val) {
  if (!sel || !val) return;
  if (Array.from(sel.options).some(o => o.value === val)) return;
  const groupLabel = val.startsWith('sub:') ? 'Sub-formulas' : 'Ingredients';
  let group = Array.from(sel.querySelectorAll('optgroup')).find(g => g.label === groupLabel);
  if (!group) {
    group = document.createElement('optgroup');
    group.label = groupLabel;
    sel.appendChild(group);
  }
  const opt = document.createElement('option');
  opt.value = val;
  opt.textContent = _fmRowDisplayLabel(val);
  group.appendChild(opt);
}

function _fmPickerChoose(val) {
  const trigger = _fmPickerTrigger;
  if (!trigger) return _fmClosePicker();
  const tr = trigger.closest('tr');
  const sel = tr?.querySelector('.ff-ing');
  if (sel) {
    _fmEnsureRowOption(sel, val);
    sel.value = val;
  }
  const labelEl = trigger.querySelector('.ff-ing-trigger-label');
  if (labelEl) labelEl.textContent = _fmRowDisplayLabel(val);
  trigger.style.color = val ? 'var(--text)' : 'var(--text-muted)';
  // Bump recents on actual pick — keeps recents tight to user intent.
  if (val.startsWith('ing:')) _recentIngredientsPush(val.slice(4));
  _fmPieceUnitDefault(tr, val);
  _fmRoleDefault(tr, val);
  _fmClosePicker();
  fmUpdateTotal();
}

// Picking an ingredient fills the row's Role from its Function, as pasting does (DF-1214b #3: Water and Glycerin
// picked from search kept "— role —"). Only a blank role, or one this same rule filled for the previous pick;
// a role you chose stays.
function _fmRoleDefault(tr, val) {
  const wrap = tr && tr.querySelector('.role-field');
  if (!wrap || !val) return;
  const cur = _readRoleField(tr, 'ff-role');
  if (cur && cur !== tr.dataset.roleAuto) return;
  const ctx = [...document.querySelectorAll('#ff-comp-body .ff-ing')].map(x => String(x.value || '')).filter(v => v.startsWith('ing:') && v !== val).map(v => v.slice(4));
  const role = val.startsWith('ing:') ? _fmRoleFromIngredient(val.slice(4), ctx) : '';
  if (role === cur) return;
  const holder = document.createElement('div');
  holder.innerHTML = _roleFieldHtml(_compRoleGroups(role), role, 'ff-role');
  wrap.replaceWith(holder.firstElementChild);
  if (role) tr.dataset.roleAuto = role; else delete tr.dataset.roleAuto;
}

// A part counted in pieces and Not mixed in (a wick, a jar) picked into a fresh row takes its count unit, so the row
// reads "1 piece" instead of "1 wt%" (dogfood 5 Dec). Only a row still on the default wt% with no amount typed.
function _fmPieceUnitDefault(tr, val) {
  if (!tr || !val || !val.startsWith('ing:')) return;
  const ing = (db.ingredients || []).find(i => i.id === val.slice(4));
  const u = ing && ing.notMixedIn && ing.stockUnit;
  if (!u || typeof flIsPieceUnit !== 'function' || !flIsPieceUnit(u)) return;
  const sel = tr.querySelector('.ff-unit'), amt = tr.querySelector('.ff-amt');
  if (!sel || sel.value !== 'wt%' || (amt && amt.value !== '' && parseFloat(amt.value) !== 0)) return;
  if (![...sel.options].some(o => o.value === u)) return;
  sel.value = u;
  sel.dataset.prevUnit = u;
  const lab = tr.querySelector('.ff-cell-trigger-label');
  if (lab) lab.textContent = u;
}

// The reactive index while composing (DF-1216 P3): a 2K PU's NCO:OH, an epoxy's index or a soap's superfat showed
// only once the formula was saved, so the hardener was guessed and fixed after. One muted line under the rows, from
// the same flRxPairsFor the summary strip uses; amber outside 95–110 (superfat outside 2–10 %, red on lye excess).
function _fmRxLiveRows(rows) {
  return rows.map(tr => {
    const raw = tr.querySelector('.ff-ing')?.value || '', amount = tr.querySelector('.ff-amt')?.value;
    if (!raw || amount === '' || amount == null) return null;
    const [kind, id] = raw.split(':');
    if (!id) return null;
    const unit = tr.querySelector('.ff-unit')?.value || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.1db68b9a5c", { defaultValue: "wt%" }) : ('wt%'));
    return kind === 'sub' ? { formulationId: id, amount, unit } : { ingredientId: id, amount, unit };
  }).filter(Boolean);
}
function _fmRxLiveText(comp) {
  if (typeof flRxPairsFor !== 'function' || comp.length < 2) return '';
  if (typeof flRxMixedUnits === 'function' && flRxMixedUnits(comp)) return '';
  const found = flRxPairsFor(comp);
  if (!found.length) return '';
  return found.map(({ pair, index }) => {
    if (index == null || !Number.isFinite(index)) return '';
    if (pair.soap) {
      const sf = flRxShown(pair, index), bad = typeof flRxLyeExcess === 'function' && flRxLyeExcess(pair, index);
      const col = bad ? 'var(--dk-red-fg, #b91c1c)' : (sf < 2 || sf > 10) ? 'var(--dk-amber-fg, #b45309)' : '';
      // An oil with no SAP value counts as no oil: say so here too, as the page does (dogfood 17 Dec, round 8: shea
      // swapped for a food-grade sunflower oil read "Superfat 0.9 %" in the form with no reason).
      const miss = typeof _flRxMissHtml === 'function' ? _flRxMissHtml(comp) : '';
      return `Superfat <b class="fl-val"${col ? ` style="color:${col}"` : ''}>${_flRxPct(sf)} %</b>${bad ? ' (lye excess)' : ''}${miss ? ' · ' + miss : ''}`;
    }
    const off = !pair.unit && (index < 95 || index > 110);
    return `${esc(pair.label)} <b class="fl-val"${off ? ' style="color:var(--dk-amber-fg, #b45309)"' : ''}>${flRxFmtIndex(index)}</b>${pair.unit ? ' ' + esc(pair.unit) : ''}`;
  }).filter(Boolean).join(' · ');
}
function _fmRxLive(rows) {
  const el = document.getElementById('ff-rx-live');
  if (!el) return;
  let html = '';
  try { html = _fmRxLiveText(_fmRxLiveRows(rows)); } catch (_) { html = ''; }
  el.innerHTML = html;
  el.style.display = html ? '' : 'none';
}
// Cost of the rows as they stand (24 Dec: a cost-down meant saving to see each price). "was" = when the form opened.
function _fmCostLive(rows) {
  const el = document.getElementById('ff-cost-live');
  if (!el) return;
  let html = '';
  try {
    const id = document.getElementById('ff-comp-body')?.dataset.parentId, f = (id && db.formulations.find(x => x.id === id)) || {};
    const c = computeFormulationCost({ ...f, composition: _fmRxLiveRows(rows) }, undefined, flCostBasisFor(f));
    if (c && !c.nonePriced && c.basisOk && c.perBasis > 0) {
      const money = v => formatMoney(v, c.currency) + ' / ' + esc(c.basisUnit);
      const now = money(c.perBasis), miss = (c.missing || []).length;
      if (el._was === undefined) el._was = id ? now : null;
      html = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.892b5e3301", { defaultValue: "Cost <b class=\"fl-val\">{{p0}}</b>{{p1}}{{p2}}", p0: now, p1: el._was && el._was !== now ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.54bb929241", { defaultValue: ", was {{p0}}", p0: el._was }) : (`, was ${el._was}`)) : '', p2: miss ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.e3ec6a9211", { defaultValue: "· {{p0}} row{{p1}} not priced", p0: miss, p1: miss === 1 ? '' : 's' }) : (` · ${miss} row${miss === 1 ? '' : 's'} not priced`)) : '' }) : (`Cost <b class="fl-val">${now}</b>${el._was && el._was !== now ? `, was ${el._was}` : ''}${miss ? ` · ${miss} row${miss === 1 ? '' : 's'} not priced` : ''}`));
    }
  } catch (_) { html = ''; }
  el.innerHTML = html;
  el.style.display = html ? '' : 'none';
}
// The Finished density placeholder is the ideal-mix estimate, and it was worked out once from the SAVED formula:
// change the amounts and it still showed the old number (dogfood 25 Dec: 1.4576 est. beside a recipe now at 1.411).
// Recomputed from the rows on screen, like the cost line above it.
function _fmDensityLive(rows) {
  const el = document.getElementById('ff-fin-density');
  if (!el) return;
  try {
    const id = document.getElementById('ff-comp-body')?.dataset.parentId, f = (id && db.formulations.find(x => x.id === id)) || {};
    const est = (typeof _idealMixDensity === 'function') ? _idealMixDensity({ ...f, composition: _fmRxLiveRows(rows) }) : null;
    el.placeholder = (est != null && isFinite(est)) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.attr.placeholder.c04a16efa3", { defaultValue: "{{p0}} est.", p0: +est.toFixed(4) }) : ((+est.toFixed(4)) + ' est.')) : '';
  } catch (_) { /* leave the placeholder as it is */ }
}
// Amounts summed by kind, as text: "3.67 kg + 250 mL", "100 wt% + 1 piece". Adding 1.2 kg, 1850 g, and 250 mL as
// bare numbers gave a total that meant nothing (round 12).
function _flTotalKind(unit) {
  const u = String(unit || 'wt%').trim();
  if (/^(%|wt)/i.test(u)) return 'wt%';
  if (typeof MASS_TO_KG !== 'undefined' && u in MASS_TO_KG) return 'mass';
  if (typeof VOL_TO_L !== 'undefined' && u in VOL_TO_L) return 'vol';
  return u;
}
function flKindTotals(rows) {
  const by = new Map();
  (rows || []).forEach(r => {
    const n = parseFloat(r.amount); if (!isFinite(n)) return;
    const u = String(r.unit || 'wt%').trim(), k = _flTotalKind(u);
    const g = by.get(k) || { sum: 0, unit: k === 'wt%' ? 'wt%' : u };
    g.sum += k === 'mass' ? n * MASS_TO_KG[u] / MASS_TO_KG[g.unit] : k === 'vol' ? n * VOL_TO_L[u] / VOL_TO_L[g.unit] : n;
    by.set(k, g);
  });
  return [...by].map(([k, g]) => {
    const mu = k === 'mass' && typeof flReadableMassUnit === 'function' ? flReadableMassUnit(g.sum * MASS_TO_KG[g.unit], g.unit) : g.unit;
    const v = mu !== g.unit ? g.sum * MASS_TO_KG[g.unit] / MASS_TO_KG[mu] : g.sum;
    return `${+v.toFixed(2)} ${typeof flUnitN === 'function' ? flUnitN(v, mu) : mu}`;
  }).join(' + ');
}
// "Not mixed in" from where it is missed: a wick or jar counted in pieces beside a mix (round 12: the total turned to
// a red 101.00, and the tick box is on the ingredient, hidden until its stock unit is a piece).
function flMarkNotMixedIn(formulationId, ingredientId) {
  const f = (db.formulations || []).find(x => x.id === formulationId), ing = (db.ingredients || []).find(x => x.id === ingredientId);
  if (!f || !ing) return;
  if (updateIngredient(ing.id, { notMixedIn: true, ...(ing.stockUnit ? {} : { stockUnit: 'piece' }) }) === false) return;
  _refreshCompositionTable(f);
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.0697bba0fa", { defaultValue: "{{p0}} is counted per piece, outside the total, in every formula.", p0: ing.name }) : (`${ing.name} is counted per piece, outside the total, in every formula.`)));
}
function fmUpdateTotal() {
  _fmHistSchedule();
  // Arm the q.s. follow (below) on the first touch of this composition. Hooked
  // on the first run, which is the form opening, so the first edit counts.
  {
    const body = document.getElementById('ff-comp-body');
    if (body && !body._qsArmHook) {
      body._qsArmHook = true;
      const arm = () => { body._qsArmed = true; };
      ['input', 'change', 'click'].forEach(ev => body.addEventListener(ev, arm, true));
    }
  }
  const rows = Array.from(document.querySelectorAll('#ff-comp-body tr'));
  _fmRxLive(rows);
  _fmCostLive(rows);
  _fmDensityLive(rows);
  let total = 0;
  let allPercent = rows.length > 0;
  let anyPopulated = false;
  // Live mixed-basis detection (same rule as cost.js): a populated row is a
  // FRACTION (wt%/vol%) or an ABSOLUTE mass/volume (g, lb, mL…); mixing the two
  // has no shared 100% basis. Count units are neither. Warn before save.
  let anyFrac = false, anyAbsMassVol = false;
  const _mass = { ok: true, kg: 0, unit: '', pieces: false };
  // A Not mixed in part (a wick, a jar) sits outside the mix: not in the total, the 100 % or the basis check, as on
  // the Composition tab (flMixRows). Every row marked (a kit) keeps them all. Dogfood 5 Dec: 226.8 g of candle read
  // "Total: 407.3 g" once its 180 g jar was added.
  const _rowMarked = tr => { const id = (tr.querySelector('.ff-ing')?.value || ''); if (!id.startsWith('ing:')) return false;
    const ing = (db.ingredients || []).find(i => i.id === id.slice(4)); return !!(ing && ing.notMixedIn); };
  const _filled = rows.filter(tr => { const v = tr.querySelector('.ff-amt')?.value; return v !== '' && v != null && parseFloat(v) !== 0; });
  const _skipMarked = _filled.some(tr => !_rowMarked(tr));
  rows.forEach(tr => {
    if (_skipMarked && _rowMarked(tr)) return;
    const unit = tr.querySelector('.ff-unit')?.value || '';
    const rawAmt = tr.querySelector('.ff-amt')?.value;
    const amt = parseFloat(rawAmt) || 0;
    if (rawAmt !== '' && amt !== 0) anyPopulated = true;
    if (rawAmt !== '' && unit !== 'wt%' && unit !== 'vol%') allPercent = false;
    if (rawAmt !== '' && amt !== 0) {
      if (unit === 'wt%' || unit === 'vol%') anyFrac = true;
      else if ((typeof MASS_TO_KG !== 'undefined' && unit in MASS_TO_KG) || (typeof VOL_TO_L !== 'undefined' && unit in VOL_TO_L)
        || (typeof flIsPieceUnit === 'function' && flIsPieceUnit(unit))) anyAbsMassVol = true;   // a piece (1 wick) is absolute too (2 Dec)
    }
    total += amt;
    // Grams plus counted rows (1 wick): also a real weight, through the weight per piece (2 Dec).
    if (rawAmt !== '' && amt !== 0 && _mass.ok) {
      const mk = (typeof MASS_TO_KG !== 'undefined' && unit in MASS_TO_KG) ? amt * MASS_TO_KG[unit]
        : (typeof flPieceRowKg === 'function' ? flPieceRowKg({ ingredientId: (tr.querySelector('.ff-ing')?.value || '').replace(/^ing:/, ''), amount: amt, unit }) : null);
      if (mk == null) _mass.ok = false; else { _mass.kg += mk; if (unit in MASS_TO_KG) _mass.unit = _mass.unit || unit; else _mass.pieces = true; }
    }
  });
  const mixEl = document.getElementById('ff-mixed-basis-warning');
  if (mixEl) {
    const wasHidden = mixEl.style.display === 'none';
    const mixed = anyFrac && anyAbsMassVol;
    mixEl.style.display = mixed ? '' : 'none';
    // On first appearance, draw the eye: scroll the warning into view and flash
    // the offending (minority-basis) rows so the user sees which rows to fix.
    if (mixed && wasHidden) _fmFlashMixedRows(rows);
  }

  // Clear the "at least one row…" warning the moment the user satisfies it.
  // The save handler is the only thing that hides it, so a user who saved with
  // an empty row, then filled the row in, kept staring at a red error under a
  // form that was already valid — it reads as "the app is still broken" when
  // clicking Save again would have worked. Reported as exactly that, 2026-07-19.
  // Mirrors the save-time condition: a row counts only with BOTH a selection
  // and a non-empty amount.
  const warnEl = document.getElementById('ff-comp-warning');
  if (warnEl && warnEl.style.display !== 'none') {
    const anySaveable = rows.some(tr =>
      (tr.querySelector('.ff-ing')?.value || '') !== '' &&
      (tr.querySelector('.ff-amt')?.value ?? '') !== '');
    if (anySaveable) warnEl.style.display = 'none';
  }

  // Per-row ⚖ (build 31q): while a percentage composition is off 100%, any
  // row can absorb the difference in one click, not only a Balance (q.s.) row
  // or an EMPTY last row (the two cases the total line already covers).
  {
    const off = allPercent && anyPopulated && Math.abs(total - 100) >= 0.01;
    rows.forEach(tr => {
      const b = tr.querySelector('.ff-bal'); if (!b) return;
      b.style.display = off ? '' : 'none';
      if (!off) return;
      const own = parseFloat(tr.querySelector('.ff-amt')?.value) || 0;
      const target = +(100 - (total - own)).toFixed(4);
      b.disabled = target < 0;
      b.style.opacity = target < 0 ? '.4' : '';
      b.style.cursor = target < 0 ? 'not-allowed' : 'pointer';
      b.setAttribute('data-tip', target < 0 ? `The other rows already total ${(total - own).toFixed(2)}%, over 100%` : `Set to ${target}% so the total is 100%`);
    });
  }

  const el = document.getElementById('ff-total-label');
  if (!el) return;
  const within = Math.abs(total - 100) < 0.01;
  const lastRow = rows[rows.length - 1];
  const lastAmtInput = lastRow?.querySelector('.ff-amt');
  const lastAmtEmpty = lastAmtInput && (lastAmtInput.value === '' || parseFloat(lastAmtInput.value) === 0);
  const gap = +(100 - total).toFixed(4);

  // Prefer rebalancing an explicit "Balance (q.s.)" carrier row: in a real
  // recipe the slack to reach 100% belongs to ONE carrier (water / solvent),
  // never the fixed actives. This absorbs the gap in EITHER direction (over or
  // under 100), unlike the last-row fill which can only add to an empty row.
  let qsInput = null, qsTarget = null;
  if (allPercent && anyPopulated && !within) {
    for (const tr of rows) {
      if (_readRoleField(tr, 'ff-role') === 'Balance (q.s.)') { qsInput = tr.querySelector('.ff-amt'); break; }
    }
    if (qsInput) {
      const others = total - (parseFloat(qsInput.value) || 0);
      qsTarget = +(100 - others).toFixed(4);
      if (qsTarget < 0) qsInput = null;   // can't drive the carrier negative
    }
    // The q.s. row follows the rest (dogfood 11 Dec: picking "Balance (q.s.)"
    // left the total at 86% until a separate chip was clicked). Once the user
    // has touched the composition, a change anywhere else re-fills the carrier;
    // typing in the q.s. row itself is left alone, and so is a formula just
    // opened off 100% (nothing touched yet, so nothing moves behind your back).
    const body = document.getElementById('ff-comp-body');
    if (qsInput && body && body._qsArmed && document.activeElement !== qsInput && !fmUpdateTotal._qsBusy) {
      qsInput.value = qsTarget;
      fmUpdateTotal._qsBusy = true;
      try { return fmUpdateTotal(); } finally { fmUpdateTotal._qsBusy = false; }
    }
  }

  // Show "Fill last row to 100% (+X%)" when:
  //   - every populated row uses wt% or vol%
  //   - at least one row has an amount already
  //   - we're under 100 and the last row is empty (so we don't silently overwrite)
  const showFillBtn = allPercent && anyPopulated && !within && gap > 0 && lastAmtEmpty;
  const _setAside = _skipMarked && _filled.some(_rowMarked);
  const _kindRows = _filled.filter(tr => !(_skipMarked && _rowMarked(tr))).map(tr => ({ amount: tr.querySelector('.ff-amt').value, unit: tr.querySelector('.ff-unit')?.value || 'wt%' }));
  const _kinds = new Set(_kindRows.map(r => _flTotalKind(r.unit)));
  const _mu = _mass.unit && flReadableMassUnit(_mass.kg, _mass.unit);
  // Every row a weight: the total says its unit (DF-1214c #11: grams read "Total: 139.00").
  const totalStr = (_mass.ok && _mu && anyPopulated && !anyFrac) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.93ab582660", { defaultValue: "Total: {{p0}} {{p1}}", p0: +(_mass.kg / MASS_TO_KG[_mu]).toFixed(2), p1: _mu }) : (`Total: ${+(_mass.kg / MASS_TO_KG[_mu]).toFixed(2)} ${_mu}`))
    : _kinds.size > 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.0c88acfb02", { defaultValue: "Total: {{p0}}", p0: flKindTotals(_kindRows) }) : (`Total: ${flKindTotals(_kindRows)}`))   // kg + mL + pieces: each kind its own sum, never one number (round 12)
    : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.ee09fc9966", { defaultValue: "Total: {{p0}}{{p1}}", p0: total.toFixed(2), p1: allPercent && anyPopulated ? '%' : '' }) : (`Total: ${total.toFixed(2)}${allPercent && anyPopulated ? '%' : ''}`));
  const dirStr = gap > 0 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.dc75267c02", { defaultValue: "{{p0}}% short of 100%", p0: gap }) : (`${gap}% short of 100%`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.e7c8c5167c", { defaultValue: "{{p0}}% over 100%", p0: -gap }) : (`${(-gap)}% over 100%`));
  if (qsInput) {
    el.style.color = '';
    el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.f9b329b083", { defaultValue: "<span style=\"color:var(--dk-amber-fg, #b45309);font-weight:500\"><span class=\"fl-warn\" aria-hidden=\"true\"></span> {{p0}} — {{p1}}</span> <button type=\"button\" onclick=\"fmBalanceQs()\" title=\"Set the Balance (q.s.) row to {{p2}}% so the total reaches 100%\" style=\"margin-left:10px;font-size:11px;padding:2px 8px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);color:var(--dk-blue-fg, #1e40af);border-radius:9999px;cursor:pointer\">{{p3}} Balance q.s. to 100% (→ {{p4}}%)</button>", p0: totalStr, p1: dirStr, p2: qsTarget, p3: _flScaleIcon(), p4: qsTarget }) : (`<span style="color:var(--dk-amber-fg, #b45309);font-weight:500"><span class="fl-warn" aria-hidden="true"></span> ${totalStr} — ${dirStr}</span>
      <button type="button" onclick="fmBalanceQs()" title="Set the Balance (q.s.) row to ${qsTarget}% so the total reaches 100%"
        style="margin-left:10px;font-size:11px;padding:2px 8px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);color:var(--dk-blue-fg, #1e40af);border-radius:9999px;cursor:pointer">${_flScaleIcon()} Balance q.s. to 100% (→ ${qsTarget}%)</button>`));
  } else if (showFillBtn) {
    el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.a447c58ce3", { defaultValue: "<span style=\"color:var(--text-muted)\">{{p0}}</span> <button type=\"button\" onclick=\"fmFillLastRowToHundred()\" title=\"Fill the last row's amount with {{p1}}% so the total reaches 100%\" style=\"margin-left:10px;font-size:11px;padding:2px 8px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);color:var(--dk-blue-fg, #1e40af);border-radius:9999px;cursor:pointer\">{{p2}} Fill last row to 100% (+{{p3}}%)</button>", p0: totalStr, p1: gap, p2: _flScaleIcon(), p3: gap }) : (`<span style="color:var(--text-muted)">${totalStr}</span>
      <button type="button" onclick="fmFillLastRowToHundred()" title="Fill the last row's amount with ${gap}% so the total reaches 100%"
        style="margin-left:10px;font-size:11px;padding:2px 8px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);color:var(--dk-blue-fg, #1e40af);border-radius:9999px;cursor:pointer">${_flScaleIcon()} Fill last row to 100% (+${gap}%)</button>`));
  } else if (allPercent && anyPopulated && !within) {
    // Off-target in percentage mode and no clean auto-fill (over 100, or
    // the last row is already filled) — warn explicitly. Amber + the
    // direction matches the mixed-unit warnings used elsewhere; a stray
    // 95% or 105% is otherwise easy to miss against muted-grey text.
    const dir = gap > 0 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.dc75267c02", { defaultValue: "{{p0}}% short of 100%", p0: gap }) : (`${gap}% short of 100%`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.e7c8c5167c", { defaultValue: "{{p0}}% over 100%", p0: -gap }) : (`${(-gap)}% over 100%`));
    el.style.color = '';
    // Scale all (51a): every row × 100 / total, so the ratios stay. Only when the rows share one percent unit.
    const units = new Set(rows.filter(tr => (tr.querySelector('.ff-amt')?.value || '') !== '').map(tr => tr.querySelector('.ff-unit')?.value || ''));
    const f = total > 0 ? 100 / total : 0;
    const scaleBtn = (units.size === 1 && total > 0)
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.ed531bfa3c", { defaultValue: "<button type=\"button\" class=\"ff-scale-all\" onclick=\"fmScaleAllToHundred()\" data-tip=\"Every row × {{p0}}, so the ratios stay the same\" style=\"margin-left:6px;font-size:11px;padding:2px 8px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);color:var(--dk-blue-fg, #1e40af);border-radius:9999px;cursor:pointer\">{{p1}} Scale all to 100%</button>", p0: +f.toFixed(4), p1: _flScaleIcon() }) : (` <button type="button" class="ff-scale-all" onclick="fmScaleAllToHundred()" data-tip="Every row × ${+f.toFixed(4)}, so the ratios stay the same"
        style="margin-left:6px;font-size:11px;padding:2px 8px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);color:var(--dk-blue-fg, #1e40af);border-radius:9999px;cursor:pointer">${_flScaleIcon()} Scale all to 100%</button>`)) : '';
    el.innerHTML = `<span style="color:var(--dk-amber-fg, #b45309);font-weight:500"><span class="fl-warn" aria-hidden="true"></span> ${totalStr}, ${dir}</span>${scaleBtn}`;
    // The "or the row icon takes up the difference" hint made this line wrap the toolbar, moving + Add Row from
    // under the pointer mid-click (DF-1214b #8). It lives on the row icon's own tooltip.
  } else {
    el.textContent = totalStr;
    el.style.color = within ? 'var(--success)' : 'var(--text-muted)';
  }
}

// Look up a density (kg/L) for a composition row — ingredient density for
// ingredient rows, rolled-up density for sub-formula rows. Returns null if
// the density isn't computable.
function _fmRowDensity(c) {
  if (c.ingredientId) {
    const ing = db.ingredients.find(i => i.id === c.ingredientId);
    return ing && typeof _densityToKgPerL === 'function'
      ? _densityToKgPerL(ing.density, ing.densityUnit) : null;
  }
  if (c.formulationId) {
    const sub = db.formulations.find(g => g.id === c.formulationId);
    return sub && typeof _rolledUpDensity === 'function' ? _rolledUpDensity(sub) : null;
  }
  return null;
}

// For a recipe that mixes wt% and vol% rows, estimate the total mass fraction
// (which should be 1.0, or 100%, for a complete recipe). Uses volume
// conservation: a basis of 1 kg of formula must have its mass-rows and its
// vol-rows agree on the same total volume.
//
//   wt% row i: mass_i = w_i/100,  vol_i = mass_i / d_i
//   vol% row k: vol_k = (v_k/100) * V_total = (v_k/100) / F   (F = formula density)
//
// Total volume = sum_i (w_i/100 / d_i) + sum_k (v_k/100) / F = 1/F
//   => sum_wt(w/100 / d) = (1 - sumV) / F  =>  F = (1 - sumV) / sum_wt(w/100/d)
//
// Mass total = sumW + sum_vol(v/100 * d) / F.
//
// Returns:
//   { ok: true, total: <% number> } when conversion succeeded
//   { ok: false, reason } when missing densities or degenerate inputs
function _mixedBasisMassTotal(composition) {
  const wtRows = [], volRows = [];
  for (const c of composition) {
    const u = String(c.unit || '').toLowerCase();
    const amt = parseFloat(c.amount) || 0;
    if (u === 'vol%') volRows.push({ amount: amt, density: _fmRowDensity(c) });
    else if (u === 'wt%' || u === '%') wtRows.push({ amount: amt, density: _fmRowDensity(c) });
    else return { ok: false, reason: 'non-percent unit present' };
  }
  if (!wtRows.length || !volRows.length) return { ok: false, reason: 'not mixed' };
  if (wtRows.some(r => !r.density) || volRows.some(r => !r.density)) {
    return { ok: false, reason: 'missing densities' };
  }
  const sumW = wtRows.reduce((s, r) => s + r.amount / 100, 0);
  const sumV = volRows.reduce((s, r) => s + r.amount / 100, 0);
  const sumWoverD = wtRows.reduce((s, r) => s + (r.amount / 100) / r.density, 0);
  if (sumV >= 1 - 1e-6 || sumWoverD <= 0) return { ok: false, reason: 'degenerate' };
  const F = (1 - sumV) / sumWoverD;
  if (F <= 0 || !isFinite(F)) return { ok: false, reason: 'degenerate' };
  const sumVtimesD = volRows.reduce((s, r) => s + (r.amount / 100) * r.density, 0);
  const total = (sumW + sumVtimesD / F) * 100;
  return { ok: true, total };
}

function fmFillLastRowToHundred() {
  const rows = Array.from(document.querySelectorAll('#ff-comp-body tr'));
  if (!rows.length) return;
  let total = 0;
  rows.forEach(tr => { total += parseFloat(tr.querySelector('.ff-amt')?.value) || 0; });
  const gap = +(100 - total).toFixed(4);
  if (gap <= 0) return;
  const lastInput = rows[rows.length - 1].querySelector('.ff-amt');
  if (lastInput) {
    lastInput.value = gap;
    lastInput.focus();
    fmUpdateTotal();
  }
}

// Scale every filled row by 100 / total (51a): the ratios stay, the total is
// exactly 100 (rounding left on the largest row). Rows in one percent unit only.
function fmScaleAllToHundred() {
  const inputs = Array.from(document.querySelectorAll('#ff-comp-body tr'))
    .map(tr => ({ inp: tr.querySelector('.ff-amt'), unit: tr.querySelector('.ff-unit')?.value || '' }))
    .filter(x => x.inp && x.inp.value !== '' && Number.isFinite(parseFloat(x.inp.value)));
  if (!inputs.length || new Set(inputs.map(x => x.unit)).size !== 1 || !/^(wt|vol)%$/.test(inputs[0].unit)) return;
  const amts = inputs.map(x => parseFloat(x.inp.value));
  const total = amts.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return;
  const f = 100 / total;
  const next = amts.map(a => +(a * f).toFixed(4));
  let big = 0; next.forEach((v, i) => { if (v > next[big]) big = i; });
  next[big] = +(next[big] + (100 - next.reduce((a, b) => a + b, 0))).toFixed(4);
  inputs.forEach((x, i) => { x.inp.value = next[i]; });
  fmUpdateTotal();
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.ed60ded567", { defaultValue: "✓ Every row × {{p0}}: total 100%.", p0: +f.toFixed(4) }) : (`✓ Every row × ${+f.toFixed(4)}: total 100%.`)));
}

// Balance-scale icon for the composition "balance to 100%" controls (build
// 31v): a drawn line icon in the undo / redo style; the ⚖ glyph rendered as a
// blurry "≈" at 12px.
function _flScaleIcon() {
  return '<svg class="fl-scale-ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v11M5 13.5h6M2.5 4.5h11"/><path d="M3.5 4.5 1.8 9.2M3.5 4.5l1.7 4.7M12.5 4.5l-1.7 4.7M12.5 4.5l1.7 4.7"/><path d="M1.6 9.2h3.8a1.9 1.4 0 0 1-3.8 0zM10.6 9.2h3.8a1.9 1.4 0 0 1-3.8 0z"/></svg>';
}
// Per-row ⚖: set THIS row to whatever makes the composition total 100%,
// leaving every other row untouched. No-op if it would go negative.
function fmBalanceRow(btn) {
  const tr = btn && btn.closest('tr');
  const inp = tr && tr.querySelector('.ff-amt');
  if (!inp) return;
  let others = 0;
  document.querySelectorAll('#ff-comp-body tr .ff-amt').forEach(i => { if (i !== inp) others += parseFloat(i.value) || 0; });
  const target = +(100 - others).toFixed(4);
  if (target < 0) return;
  inp.value = target;
  inp.focus();
  fmUpdateTotal();
}

// Drive the "Balance (q.s.)" carrier row to whatever value makes the whole
// composition total 100% — reducing it if we're over, raising it if under.
// Leaves every other (fixed) row untouched. No-op if the carrier would go
// negative.
function fmBalanceQs() {
  const rows = Array.from(document.querySelectorAll('#ff-comp-body tr'));
  let qsInput = null;
  for (const tr of rows) {
    if (_readRoleField(tr, 'ff-role') === 'Balance (q.s.)') { qsInput = tr.querySelector('.ff-amt'); break; }
  }
  if (!qsInput) return;
  let others = 0;
  rows.forEach(tr => { const inp = tr.querySelector('.ff-amt'); if (inp && inp !== qsInput) others += parseFloat(inp.value) || 0; });
  const target = +(100 - others).toFixed(4);
  if (target < 0) return;
  qsInput.value = target;
  qsInput.focus();
  fmUpdateTotal();
}

// ============================================================
// FORMULATION DETAIL
// ============================================================
// Landing tab by origin ("smart landing", 2026-09-15): callers that know why
// the user is drilling down pass {id, tab} — analysis surfaces (DOE, Design
// Space, Find by Results, Compare, Test Analytics, the Formulas Analyze panel)
// land on Composition; Inventory surfaces (Overview / Finished goods rows, the
// dashboard's Finished Goods panel) land on Stock. Plain opens keep the sticky
// tab. The object form is normalised back to the id in _currentParams so a
// later plain navigate('formulation-detail', id) is the same destination.
function fdParams(id, tab) { return `{id:'${id}',tab:'${tab}'}`; }
// Worst stability verdict against this formula's shelf life, as a small chip
// beside Shelf Life that opens the trend behind it (Stability's shared rule).
// DF-1215b L3: a formula with no release panel, whose reports already use one. The panel used most on its samples'
// reports (latest breaks a tie), offered on the Overview so the CoA and New Test Report stop guessing.
function _fdReleasePanelSuggestion(f) {
  if (!f || f.releasePanelId) return null;
  const sids = new Set((db.samples || []).filter(x => x && x.formulationId === f.id).map(x => x.id));
  const n = new Map(), last = new Map();
  (db.testResults || []).forEach(t => {
    if (!t || t._trashed || !t.templateId || !sids.has(t.sampleId)) return;
    n.set(t.templateId, (n.get(t.templateId) || 0) + 1);
    const d = String(t.testDate || t.createdAt || '');
    if (d > (last.get(t.templateId) || '')) last.set(t.templateId, d);
  });
  const id = [...n.keys()].sort((a, b) => (n.get(b) - n.get(a)) || String(last.get(b)).localeCompare(String(last.get(a))))
    .find(x => (db.templates || []).some(t => t && t.id === x && !t._trashed && (t.parameters || []).length));
  return id ? (db.templates || []).find(t => t.id === id) : null;
}
function flSetReleasePanel(fid, tid) {
  const f = (db.formulations || []).find(x => x.id === fid);
  const t = (db.templates || []).find(x => x.id === tid && !x._trashed);
  if (!f || !t) return;
  if (updateFormulation(fid, { releasePanelId: tid }) === false) return;
  if (typeof renderFormulationDetail === 'function') renderFormulationDetail(fid);
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.cd5b02518c", { defaultValue: "{{p0}} is now this formula's release panel.", p0: t.name || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.d46f02eade", { defaultValue: "Panel" }) : ('Panel')) }) : (`${t.name || 'Panel'} is now this formula's release panel.`)));
}

function _fdShelfLifeVerdictHtml(f) {
  if (typeof _stabWatchScan !== 'function') return '';
  let w; try { w = _stabWatchScan({ formulaId: f.id }).filter(x => x.kind === 'projected' && x.verdict); } catch (_) { return ''; }
  if (!w.length) return '';
  // Free: that a projection exists, never its verdict or months.
  if (typeof _stabSpcLocked === 'function' && _stabSpcLocked()) return ` <a onclick="proUpsell('stability.spcPlots',{copy:'stability.shelfLife'})" title="Projected shelf life vs this target" style="cursor:pointer;display:inline-block;margin-left:6px;font-size:11px;font-weight:600;padding:1px 7px;border-radius:9999px;background:var(--dk-raised, #f1f5f9);color:var(--dk-muted, #64748b)">Projection <span class="fl-pro" aria-hidden="true"></span></a>`;
  const top = w[0];
  const tone = top.verdict === 'short' ? 'background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #991b1b)' : top.verdict === 'marginal' ? 'background:var(--dk-amber-bg2, #fef3c7);color:var(--dk-amber-fg, #92400e)' : 'background:var(--dk-green-bg2, #dcfce7);color:var(--dk-green-fg, #166534)';
  const word = (top.verdict === 'short' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.04c2765b06", { defaultValue: "Short" }) : ('Short')) : top.verdict === 'marginal' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.4b0e9468eb", { defaultValue: "Marginal" }) : ('Marginal')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.e8c682badc", { defaultValue: "Meets" }) : ('Meets'))) + (top.overdue ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.c66830478e", { defaultValue: "· overdue" }) : (' · overdue')) : '');
  const tip = `${top.param}: projected shelf life ~${_stabFmtMonths(top.shelfLifeMonths)} from T0${top.ci95Months != null ? ` (95% ~${_stabFmtMonths(top.ci95Months)})` : ''} vs ${_stabFmtMonths(top.targetMonths)} target.${top.overdue ? ` Projected to have crossed spec ~${top.crossDate}: re-test.` : ''} Opens the trend.`;
  return ` <a onclick="perfOpenTrend('formulation',${JSON.stringify(f.id).replace(/"/g, '&quot;')},${JSON.stringify(top.param).replace(/"/g, '&quot;')},{spec:true})" title="${esc(tip)}" style="cursor:pointer;display:inline-block;margin-left:6px;font-size:11px;font-weight:600;padding:1px 7px;border-radius:9999px;${tone}">${word} · ${esc(top.param)}</a>`;
}

// A sub-formula row whose formula this device doesn't have (Kai, 19 Oct: the raw id and "? missing").
// Someone who may have hidden projects can't tell a deleted one from one in a restricted project, so the
// row says neither until the server does (js/pro explainMissingRefs: "Restricted sub-formula" or
// "Deleted sub-formula"). Trash and everyone who sees every project keep the usual label. The amount and role are
// this formula's own, so they stay.
function _compHiddenSubHtml(id) {
  const caps = typeof window !== 'undefined' ? window.flMyCaps : null;
  const walls = Array.isArray(caps) && caps.indexOf('project.see_all') < 0;
  if (!walls || resolveEntityRef('formulations', id).state !== 'missing') return entityRefHtml('formulations', id);
  setTimeout(() => { try { window.__pro && window.__pro.explainMissingRefs && window.__pro.explainMissingRefs(); } catch (_) {} }, 0);
  // Plain inline text: the Ingredient column is capped (220 px, ellipsis), and a flex box that doesn't fit is
  // replaced by "…" whole.
  return `<span class="orphan-hidden fl-ref-why" data-short="1" data-table="formulations" data-id="${esc(id)}" title="A sub-formula you can't open: permanently deleted, or in a restricted project you aren't on">Sub-formula you can\u2019t open</span>`;
}

function renderFormulationDetail(params) {
  const id = (params && typeof params === 'object') ? params.id : params;
  const wantTab = (params && typeof params === 'object' && params.tab) ? params.tab : null;
  if (wantTab && typeof _currentParams !== 'undefined' && _currentParams === params) _currentParams = id;
  const f = getFormulation(id);
  if (!f) { navigate('formulations'); return; }
  _compSeedSweep(id);
  if (id !== _lastFormDetailId) {
    // Sticky tab across formulas — but only the two primary tabs. Someone doing
    // recipe work across many formulas stays on Composition instead of being
    // bounced back to Overview each time; someone reviewing metadata stays on
    // Overview. A deep tab (Safety, Versions, an audit log) is NOT carried over —
    // landing a fresh formula there is disorienting — so it falls back to
    // Overview. Session-memory only (a page reload starts fresh on Overview).
    if (_activeFormTab !== 'overview' && _activeFormTab !== 'composition') _activeFormTab = 'overview';
    _lastFormDetailId = id;
    _flattenViewOpen = false;
  }
  if (wantTab) _activeFormTab = wantTab;   // explicit landing wins for this visit
  // Continuity: if the user came back here from "Open full detail →"
  // inside the composition picker, reopen the modal with the same
  // row + the entity they were researching pre-selected. We consume
  // the stash only on EXACT fId match. Mismatch means the user is
  // exploring a related sub-formula — leave the stash alone so the
  // eventual goBack to the original formula still fires the reopen.
  // (Discard on real divergence — dashboard, ingredients list, etc.
  //  — is handled in the navigate() wrapper below.)
  if (_pendingCompositionReopen && _pendingCompositionReopen.fId === id) {
    const { rowIdx, preselectIngredientId, preselectSubFormulaId } = _pendingCompositionReopen;
    _pendingCompositionReopen = null;
    requestAnimationFrame(() => {
      openCompositionModal(id, rowIdx, {
        ingredientId: preselectIngredientId,
        subFormulaId: preselectSubFormulaId,
      });
    });
  }
  // Inline favorites star — continuity with list views (which already
  // show a ★ next to every name). Lets users pin from the detail page
  // mid-investigation instead of back-buttoning to the list.
  const _favStar = (typeof favStarHtml === 'function') ? favStarHtml('formulation', f.id) + ' ' : '';
  document.getElementById('page-title').innerHTML = _favStar + esc(f.name || '') + flRecordLockHtml(f.projectId);
  // Action order matches the canonical workflow: design (Edit/Duplicate)
  // → make (Batch) → test (Sample). Batch is the primary action because
  // the natural next step after viewing a formula in the lab is to mix
  // it. "+ Add Sample" stays available as a secondary for the lab
  // mini-prep path where you skip the batch step entirely.
  document.getElementById('topbar-actions').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.bafb575fc6", { defaultValue: "<button class=\"btn btn-secondary\" onclick=\"openFormulationModal('{{p0}}')\" title=\"Edit this formula's composition, version, or metadata\">{{p1}} Edit</button> <!-- The bar keeps the everyday pair, Edit and Make Batch (Discuss joins it until the formula has a thread); the rest lives in ⋯ (Jun, 30 Nov: \"too many buttons, make it cleaner\"). Menu order (data-of=always, source order): next steps (Add Sample, Duplicate) · documents (Print, Report, Issue package) · sharing. Delete sorts last. --> <button class=\"btn btn-secondary\" data-of=\"always\" onclick=\"openSampleModal(null,'{{p2}}')\" title=\"Create a sample directly from this formula (skips the batch, for lab mini-preps where there isn't a separate mixing event)\"><img class=\"svg-icon\" src=\"icns-svg/menu-bar/samples.svg?v=1159df3feb\" alt=\"\" aria-hidden=\"true\"> Add Sample</button> <button class=\"btn btn-secondary\" data-of=\"always\" onclick=\"duplicateFormulationUI('{{p3}}', true)\">{{p4}} Duplicate</button> {{p5}} <button class=\"btn btn-secondary\" data-of=\"always\" data-of-sep=\"before\" onclick=\"openFormulaPrintConfig('{{p6}}')\" title=\"Print / Save as PDF. A bench prep sheet with optional batch-scaled amounts, ranges, and sign-off columns\"><img class=\"print-icon\" src=\"icns-svg/actions/printer.svg?v=c22bc95dcb\" alt=\"\"> Print</button> {{p7}} {{p8}} {{p9}} {{p10}} <button class=\"btn btn-primary\" data-tour=\"formula.new-batch\" aria-label=\"Make Batch\" onclick=\"openBatchModal(null,'{{p11}}')\" title=\"Mix a batch of this formula. The batch carries the as-prepared composition; samples pulled from it inherit those actuals.\"><img class=\"svg-icon\" src=\"icns-svg/menu-bar/batches.svg?v=75566534c3\" alt=\"\" style=\"filter:brightness(0)invert(1)\"><span class=\"tb-cta-label\">&nbsp;Make Batch</span></button> <button class=\"btn btn-danger\" data-of=\"always\" onclick=\"deleteFormulationAndBack('{{p12}}','{{p13}}')\">✕ Delete</button>", p0: f.id, p1: ICON.edit, p2: f.id, p3: f.id, p4: ICON.dup, p5: typeof asmDoeGenFromFormula === 'function' && (f.composition || []).some(c => c && c.ingredientId) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.3d274b99a1", { defaultValue: "<button class=\"btn btn-secondary\" data-of=\"always\" onclick=\"asmDoeGenFromFormula('{{p0}}')\"><img class=\"svg-icon\" src=\"icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e\" alt=\"\" aria-hidden=\"true\"> Design a DOE from it</button>", p0: escJsAttr(f.id) }) : (`<button class="btn btn-secondary" data-of="always" onclick="asmDoeGenFromFormula('${escJsAttr(f.id)}')"><img class="svg-icon" src="icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e" alt="" aria-hidden="true"> Design a DOE from it</button>`)) : '', p6: f.id, p7: typeof openReportModal === 'function' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.af7fb25f84", { defaultValue: "<button class=\"btn btn-secondary\" data-of=\"always\" onclick=\"openReportModal('formulation','{{p0}}')\"><img class=\"print-icon\" src=\"icns-svg/actions/report.svg?v=2a4ccf44a0\" alt=\"\"> Report</button>", p0: f.id }) : (`<button class="btn btn-secondary" data-of="always" onclick="openReportModal('formulation','${f.id}')"><img class="print-icon" src="icns-svg/actions/report.svg?v=2a4ccf44a0" alt=""> Report</button>`)) : '', p8: typeof flIssuePackageBtnHtml === 'function' ? flIssuePackageBtnHtml(f) : '', p9: typeof scReportIdsOfFormula === 'function' && scReportIdsOfFormula(f.id).length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.6bd7e7882e", { defaultValue: "<button class=\"btn btn-secondary\" data-of=\"always\" onclick=\"openSpecChangeModal(scForFormula('{{p0}}'))\" title=\"Change a parameter's spec on this formula's test reports (the ones you pick), without touching other reports\"><img class=\"svg-icon\" src=\"icns-svg/menu-bar/test-reports.svg?v=c10516d302\" alt=\"\" aria-hidden=\"true\"> Change spec on its reports…</button>", p0: escJsAttr(f.id) }) : (`<button class="btn btn-secondary" data-of="always" onclick="openSpecChangeModal(scForFormula('${escJsAttr(f.id)}'))" title="Change a parameter's spec on this formula's test reports (the ones you pick), without touching other reports"><img class="svg-icon" src="icns-svg/menu-bar/test-reports.svg?v=c10516d302" alt="" aria-hidden="true"> Change spec on its reports…</button>`)) : '', p10: typeof flShareTrioHtml === 'function' ? flShareTrioHtml('formulation', f.id, 'formula', false) : '', p11: f.id, p12: f.id, p13: escJsAttr(f.name) }) : (`
    <button class="btn btn-secondary" onclick="openFormulationModal('${f.id}')" title="Edit this formula's composition, version, or metadata">${ICON.edit} Edit</button>
    <!-- The bar keeps the everyday pair, Edit and Make Batch (Discuss joins it until the formula has a thread); the
         rest lives in ⋯ (Jun, 30 Nov: "too many buttons, make it cleaner"). Menu order (data-of=always, source order):
         next steps (Add Sample, Duplicate) · documents (Print, Report, Issue package) · sharing. Delete sorts last. -->
    <button class="btn btn-secondary" data-of="always" onclick="openSampleModal(null,'${f.id}')" title="Create a sample directly from this formula (skips the batch, for lab mini-preps where there isn't a separate mixing event)"><img class="svg-icon" src="icns-svg/menu-bar/samples.svg?v=1159df3feb" alt="" aria-hidden="true"> Add Sample</button>
    <button class="btn btn-secondary" data-of="always" onclick="duplicateFormulationUI('${f.id}', true)">${ICON.dup} Duplicate</button>
    ${typeof asmDoeGenFromFormula === 'function' && (f.composition || []).some(c => c && c.ingredientId) ? `<button class="btn btn-secondary" data-of="always" onclick="asmDoeGenFromFormula('${escJsAttr(f.id)}')"><img class="svg-icon" src="icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e" alt="" aria-hidden="true"> Design a DOE from it</button>` : ''}
    <button class="btn btn-secondary" data-of="always" data-of-sep="before" onclick="openFormulaPrintConfig('${f.id}')" title="Print / Save as PDF. A bench prep sheet with optional batch-scaled amounts, ranges, and sign-off columns"><img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> Print</button>
    ${typeof openReportModal === 'function' ? `<button class="btn btn-secondary" data-of="always" onclick="openReportModal('formulation','${f.id}')"><img class="print-icon" src="icns-svg/actions/report.svg?v=2a4ccf44a0" alt=""> Report</button>` : ''}
    ${typeof flIssuePackageBtnHtml === 'function' ? flIssuePackageBtnHtml(f) : ''}
    ${typeof scReportIdsOfFormula === 'function' && scReportIdsOfFormula(f.id).length ? `<button class="btn btn-secondary" data-of="always" onclick="openSpecChangeModal(scForFormula('${escJsAttr(f.id)}'))" title="Change a parameter's spec on this formula's test reports (the ones you pick), without touching other reports"><img class="svg-icon" src="icns-svg/menu-bar/test-reports.svg?v=c10516d302" alt="" aria-hidden="true"> Change spec on its reports…</button>` : ''}
    ${typeof flShareTrioHtml === 'function' ? flShareTrioHtml('formulation', f.id, 'formula', false) : ''}
    <button class="btn btn-primary" data-tour="formula.new-batch" aria-label="Make Batch" onclick="openBatchModal(null,'${f.id}')" title="Mix a batch of this formula. The batch carries the as-prepared composition; samples pulled from it inherit those actuals."><img class="svg-icon" src="icns-svg/menu-bar/batches.svg?v=75566534c3" alt="" style="filter:brightness(0)invert(1)"><span class="tb-cta-label">&nbsp;Make Batch</span></button>
    <button class="btn btn-danger" data-of="always" onclick="deleteFormulationAndBack('${f.id}','${escJsAttr(f.name)}')">✕ Delete</button>
  `));

  // Newest-first by default so the most recently prepared sample sits at the
  // top (same convention as the Batches sub-table just below). User-driven
  // sort via thSort('formSamples', ...) overrides this baseline.
  const _samplesRaw = db.samples.filter(s => s.formulationId === f.id);
  // Next pull: only on a formula with a stability study that has a pull ahead (Jun, 3 Nov).
  const _nextPulls = typeof stabNextPullsBySample === 'function' ? stabNextPullsBySample(f.id) : new Map();
  const samples = (typeof getSortState === 'function' && getSortState('formSamples').length && typeof sortData === 'function')
    ? sortData(_samplesRaw, 'formSamples', (s, col) => {
        switch (col) {
          case 'uid':          return s.uid || '';
          case 'batch':        { const b = db.batches.find(x => x.id === s.batchId); return b ? b.uid : ''; }
          case 'preparedDate': return s.preparedDate || '';
          case 'preparedBy':   return s.preparedBy || '';
          case 'quantity':     return parseFloat(s.quantity) || 0;
          case 'status':       return s.status || '';
          case 'tests':        return db.testResults.filter(t => t.sampleId === s.id).length;
          case 'nextPull':     { const p = _nextPulls.get(s.id); return p ? (p[0].pulled ? 1e8 : p[0].days) : 1e9; }
          default:             return '';
        }
      })
    : _samplesRaw.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  // Batches list for the Batches card. Sorted newest-first by createdAt
  // so the most recent mixing event sits at the top — usually what the
  // user is checking on.
  const batches = (db.batches || [])
    .filter(b => b.formulationId === f.id)
    .slice()
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  // Apply the user's chosen sort (or the createdAt-desc baseline when no
  // sort key is active) for the Batches sub-table. Accessor mirrors what
  // the cells display — uid string, derived numeric counts, parent uid for
  // lineage grouping.
  const _formBatchSortAccessor = (b, col) => {
    const bSamps = db.samples.filter(s => s.batchId === b.id);
    switch (col) {
      case 'uid': return b.uid || '';
      case 'lineage': {
        if (b.parentBatchId) {
          const p = db.batches.find(x => x.id === b.parentBatchId);
          return (p?.uid || '') + ' ' + (b.process || '');
        }
        return b.process || '';
      }
      case 'preparedDate': return b.preparedDate || '';
      case 'preparedBy': return (b.preparedBy || '').toLowerCase();
      case 'targetQuantity': {
        const v = parseFloat(b.targetQuantity);
        return Number.isFinite(v) ? v : -Infinity;
      }
      case 'status': return b.status || '';
      case 'actuals': return (Array.isArray(b.actualComposition) && b.actualComposition.length) ? 1 : 0;
      case 'sampleCount': return bSamps.length;
      case 'testCount': {
        const ids = new Set(bSamps.map(s => s.id));
        return db.testResults.filter(t => ids.has(t.sampleId)).length;
      }
      default: return '';
    }
  };
  const sortedBatches = sortData(batches, 'formBatches', _formBatchSortAccessor);

  const _fromSamples = _fromSamplesView;
  _fromSamplesView = false;

  document.getElementById('content').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.e32fcc743f", { defaultValue: "{{p0}} <div class=\"breadcrumb\"> <a onclick=\"navigate('formulations')\">Formulas</a> <span class=\"sep\">›</span> <span>{{p1}}</span> {{p2}} </div> {{p3}} {{p4}} {{p5}} {{p6}} {{p7}} {{p8}} <!-- Tab order (Jun, 22 Oct): the recipe (Composition, Procedure) · what it is (Params, Properties, Safety) · what came of it (Stock, Documents, Packages) · its past (Versions, then History: every change, who, when, what). switchFormTab matches by data-tab, not position. --> <div class=\"tabs\" id=\"form-tabs\"> <div class=\"tab active\" data-tab=\"overview\" onclick=\"switchFormTab('overview')\">Overview</div> <div class=\"tab\" data-tab=\"composition\" onclick=\"switchFormTab('composition')\">Composition</div> <div class=\"tab\" data-tab=\"steps\" onclick=\"switchFormTab('steps')\">Procedure</div> <div class=\"tab\" data-tab=\"params\" onclick=\"switchFormTab('params')\">Params</div> <div class=\"tab\" data-tab=\"properties\" onclick=\"switchFormTab('properties')\">Properties</div> <div class=\"tab\" data-tab=\"safety\" onclick=\"switchFormTab('safety')\">Safety</div> {{p9}} {{p10}} <div class=\"tab\" data-tab=\"stock\" onclick=\"switchFormTab('stock')\">Stock</div> <div class=\"tab\" data-tab=\"documents\" onclick=\"switchFormTab('documents')\">Documents</div> {{p11}} <div class=\"tab\" data-tab=\"versions\" onclick=\"switchFormTab('versions')\">Versions{{p12}}</div> <div class=\"tab\" data-tab=\"history\" onclick=\"switchFormTab('history')\">{{p13}}</div> </div> <!-- Tab panels wrapper: a full-bleed bottom border closes the tabbed section (mirroring the #form-tabs underline above) so the section reads as one bracketed unit, separated from the Batches/Samples cards that follow. --> <div id=\"form-tab-panels\"> <!-- Stock Tab — produced-stock aggregation across the formula's batches. --> <div id=\"tab-stock\" style=\"display:none\">{{p14}}</div> <!-- Composition Tab — header buttons toggle between the editable nested table (default) and the read-only flattened view in place. Same card, swapped body, so the user sees the table itself change rather than a second card materializing below. + Add Row is hidden while flattened (the rows are derived, not editable). --> <div id=\"tab-composition\" style=\"display:none\"> {{p15}} {{p16}} <div class=\"card\" style=\"margin-bottom:16px\"> <div class=\"card-header\"> <h2 style=\"display:flex;align-items:center;gap:8px;flex-wrap:wrap\"> <span>Composition Table</span> {{p17}} </h2> <div style=\"display:flex;gap:8px;align-items:center\"> {{p18}} {{p19}} {{p20}} </div> </div> <div class=\"card-body\"> {{p21}} {{p22}} </div> </div> <!-- Pricing & Margin was a tab of its own holding this one panel. It reads the same cost the table above computes — and the table's own toolbar already carries Cost basis and Currency — so it belongs here rather than behind a category that only ever had one thing in it. --> {{p23}} </div> <!-- Label Tab (food formulas only): Nutrition Facts, ingredient statement, allergens (js/views/nutrition-label.js) --> <!-- One Label tab: Nutrition Facts for a food, the INCI list for a cosmetic, a switch when both apply. --> {{p24}} <!-- Fragrance Tab (formulas with fragrance materials): IFRA limits and EU allergens (js/fragrance.js) --> {{p25}} <!-- Theoretical Params Tab --> <div id=\"tab-params\" style=\"display:none\"> {{p26}} </div> <!-- Procedure Tab --> <div id=\"tab-steps\" style=\"display:none\"> <div class=\"card\" style=\"margin-bottom:16px\"> <div class=\"card-header\"> <h2>Manufacturing Procedure</h2> <button class=\"btn btn-primary btn-sm\" onclick=\"openStepModal('{{p27}}')\">+ Add Step</button> </div> <div class=\"card-body\"> {{p28}} </div> </div> </div> <!-- Safety Tab — aggregated ingredient hazard summary --> <div id=\"tab-safety\" style=\"display:none\"> {{p29}} </div> <!-- Properties Tab --> <div id=\"tab-properties\" style=\"display:none\"> {{p30}} </div> <!-- Versions Tab --> <div id=\"tab-versions\" style=\"display:none\"> {{p31}} </div> <!-- Packages Tab (Team, 3B): issued tech-transfer packages, read from the server when opened --> {{p32}} <!-- Overview — everything that used to render BELOW the tab system and stay on screen under every tab: 1520px of Batches / Samples / Test Performance / Notebook / History that had nothing to do with whichever tab you had picked. It is a tab now, and the default one, so the page opens on the formula's state and every other tab shows only its own content. Placed last in the DOM purely to avoid moving these blocks — only one panel is ever visible, so source order is not display order. --> <div id=\"tab-overview\"> <!-- Identification — the same grid that used to sit in a card above the tabs, where it was permanently on screen no matter which tab you were reading. It is Overview's content now. --> <div class=\"card\" style=\"margin-bottom:16px\"> <div class=\"card-body\"> <div class=\"detail-grid\" style=\"grid-template-columns:repeat(4,1fr)\"> <div class=\"detail-field\"><div class=\"label\">ID</div><div class=\"value\">{{p33}}</div></div> {{p34}} <div class=\"detail-field\"><div class=\"label\">Version label</div><div class=\"value\">{{p35}}</div></div> <div class=\"detail-field\"><div class=\"label\">Status</div><div class=\"value\">{{p36}}{{p37}}</div></div> {{p38}} <div class=\"detail-field\"><div class=\"label\">Type</div><div class=\"value\">{{p39}}</div></div> {{p40}} {{p41}} {{p42}} {{p43}} {{p44}} {{p45}} {{p46}} {{p47}} {{p48}} {{p49}} <div class=\"detail-field\" style=\"grid-column:1 / -1\"><div class=\"label\">Description</div><div class=\"value\">{{p50}}</div></div> {{p51}} </div> {{p52}} </div> </div> {{p53}} <!-- Batches card — sits between the Composition tab content and the Samples card. The lab's mental flow on this page is: design the recipe (above) <span class=\"fl-ar fl-ar-e\"></span> make a batch (this card) <span class=\"fl-ar fl-ar-e\"></span> pull samples from that batch (below). Putting Batches between Composition and Samples mirrors that flow. Sub-table sort + column-resize: matches the main /batches list conventions (thSort headers, applyColConfig on the table id). Sort key 'formBatches' (registered below in _SORT_RENDER_MAP) re-renders the whole detail page on column-header click; _withScrollPreserved in sorting.js keeps the user's scroll position so they don't snap back to the top of the formula. --> <div class=\"card\" style=\"margin-bottom:16px\"> <div class=\"card-header\"><h2>Batches ({{p54}})</h2> <div style=\"display:flex;gap:8px;align-items:center\"> {{p55}} <button class=\"btn btn-primary btn-sm\" onclick=\"openBatchModal(null,'{{p56}}')\" title=\"Mix a batch of this formula. The batch carries the as-prepared composition; samples pulled from it inherit those actuals.\"><img class=\"svg-icon\" src=\"icns-svg/menu-bar/batches.svg?v=75566534c3\" alt=\"\" style=\"filter:brightness(0)invert(1)\"> Make Batch</button> </div> </div> <div class=\"table-wrap\"> <table id=\"form-batches-table\" data-no-freeze> <thead><tr> {{p57}} {{p58}} {{p59}} {{p60}} {{p61}} {{p62}} {{p63}} {{p64}} {{p65}} <th data-col=\"actions\">Actions</th> </tr></thead> <tbody> {{p66}} </tbody> </table> </div> </div> <!-- Samples — standalone card below the tab content. Uses bottom- margin (not top) to match the rest of the page's card-stack convention: every card owns its own bottom-space. The tab content above already carries its own margin-bottom:16px, so we don't need to duplicate that here. --> <div class=\"card\" style=\"margin-bottom:16px\"> <div class=\"card-header\"><h2>Samples ({{p67}})</h2> <div style=\"display:flex;gap:8px;align-items:center\"> {{p68}} <button class=\"btn btn-primary btn-sm\" onclick=\"openSampleModal(null,'{{p69}}')\">+ Add Sample</button> </div> </div> <div class=\"table-wrap\"> <table id=\"form-samples-table\" class=\"resizable-cols\" data-no-freeze> <thead><tr> {{p70}} {{p71}} {{p72}} {{p73}} {{p74}} {{p75}} {{p76}} {{p77}} <th data-col=\"actions\">Actions</th> </tr></thead> <tbody> {{p78}} </tbody> </table> </div> </div> {{p79}} {{p80}} </div><!-- /#tab-overview --> <!-- History: every change, newest first (Jun, 22 Oct: its own tab; it was the last card on Overview). --> <div id=\"tab-history\" style=\"display:none\"> {{p81}} </div> <!-- Documents — Attachments only. Kept out of Overview deliberately: files are reference material you go looking for, not part of reading the formula's current state. --> <div id=\"tab-documents\" style=\"display:none\"> {{p82}} </div> </div><!-- /#form-tab-panels -->", p0: _fromSamples ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.835ccc5fac", { defaultValue: "<div style=\"background:var(--dk-amber-bg, #fffbeb);border:1px solid #f59e0b;border-radius:8px;padding:12px 16px;margin-bottom:16px;display:flex;gap:12px;align-items:flex-start\"> <span style=\"font-size:18px;flex-shrink:0\"><span class=\"fl-warn\" aria-hidden=\"true\"></span></span> <div style=\"font-size:13px;color:var(--dk-amber-fg, #92400e);line-height:1.5\"> <strong>You are viewing a global Formula, not a Sample record.</strong> Any edits made here will affect the Formula Library and all samples linked to this formula. To record sample-specific composition or test data, go to the <a style=\"color:var(--dk-amber-fg, #b45309);text-decoration:underline;cursor:pointer\" onclick=\"navigate('samples')\">Samples library</a> and edit the sample directly. </div> </div>" }) : (`
    <div style="background:var(--dk-amber-bg, #fffbeb);border:1px solid #f59e0b;border-radius:8px;padding:12px 16px;margin-bottom:16px;display:flex;gap:12px;align-items:flex-start">
      <span style="font-size:18px;flex-shrink:0"><span class="fl-warn" aria-hidden="true"></span></span>
      <div style="font-size:13px;color:var(--dk-amber-fg, #92400e);line-height:1.5">
        <strong>You are viewing a global Formula, not a Sample record.</strong>
        Any edits made here will affect the Formula Library and all samples linked to this formula.
        To record sample-specific composition or test data, go to the <a style="color:var(--dk-amber-fg, #b45309);text-decoration:underline;cursor:pointer" onclick="navigate('samples')">Samples library</a> and edit the sample directly.
      </div>
    </div>`)) : '', p1: esc(f.name), p2: typeof flReviewQuietHtml === 'function' ? flReviewQuietHtml('formulation', f) : '', p3: typeof flStatusOpen === 'function' ? flStatusOpen('formulation', f.id) : '', p4: typeof flReviewBarHtml === 'function' ? flReviewBarHtml('formulation', f) : '', p5: typeof flPackageReleaseHtml === 'function' ? flPackageReleaseHtml(f) : '', p6: typeof flTalkBarHtml === 'function' ? flTalkBarHtml('formulation', f) : '', p7: typeof flStatusClose === 'function' ? flStatusClose() : '', p8: typeof formulationRegBannerHtml === 'function' ? formulationRegBannerHtml(f) : '', p9: typeof flLabelTabButtonHtml === 'function' ? flLabelTabButtonHtml(f) : '', p10: typeof flFrTabButtonHtml === 'function' ? flFrTabButtonHtml(f) : '', p11: typeof flPackagesTabButtonHtml === 'function' ? flPackagesTabButtonHtml(f) : '', p12: flTabCount(getFormulaVersions(f.id).length), p13: typeof flHistoryTabLabel === 'function' ? flHistoryTabLabel('formulation', f.id) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.14888f8cfe", { defaultValue: "History" }) : ('History')), p14: typeof formulaStockTabHtml === 'function' ? formulaStockTabHtml(f) : '', p15: typeof mobileWarnBannerHtml === 'function' ? mobileWarnBannerHtml('This table is wider than your screen. Swipe it sideways to see every column.') : '', p16: typeof flMissingRefsBannerHtml === 'function' ? flMissingRefsBannerHtml(f, 'formula') : '', p17: ((f.composition || []).some(c => c.formulationId) && _flattenViewOpen)
              ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.1e302fa538", { defaultValue: "<span style=\"font-size:11px;color:var(--text-muted);font-weight:400\">flattened · read-only · same data the cost / properties / consumption engines use</span>" }) : (`<span style="font-size:11px;color:var(--text-muted);font-weight:400">flattened · read-only · same data the cost / properties / consumption engines use</span>`))
              : '', p18: (f.composition || []).some(c => c.formulationId) ? `<button class="btn btn-secondary btn-sm" onclick="toggleFormFlattenView()" title="${_flattenViewOpen ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.4b3e2601d1", { defaultValue: "Switch back to the editable nested view" }) : ('Switch back to the editable nested view')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.56be6be83b", { defaultValue: "Switch to the rolled-up read-only ingredient list" }) : ('Switch to the rolled-up read-only ingredient list'))}">${_flattenViewOpen ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.4dbd19c0ef", { defaultValue: "<span class=\"fl-tri fl-tri-up\"></span> Show nested" }) : ('<span class="fl-tri fl-tri-up"></span> Show nested')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.81cd9e3974", { defaultValue: "<span class=\"fl-tri fl-tri-down\"></span> Show flattened" }) : ('<span class="fl-tri fl-tri-down"></span> Show flattened'))}</button>` : '', p19: _flattenViewOpen ? '' : _fmInlineHistButtonsHtml(f.id), p20: _flattenViewOpen ? '' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.891453b639", { defaultValue: "<button class=\"btn btn-primary btn-sm\" onclick=\"openCompositionModal('{{p0}}')\">+ Add Row</button>", p0: f.id }) : (`<button class="btn btn-primary btn-sm" onclick="openCompositionModal('${f.id}')">+ Add Row</button>`)), p21: typeof flRxStripWrapHtml === 'function' ? flRxStripWrapHtml(f) : '', p22: _flattenViewOpen && (f.composition || []).some(c => c.formulationId)
            ? _renderFlattenedCompositionHtml(f)
            : renderCompositionTable(f), p23: _marginPanelHtml(f), p24: typeof flLabelTabHtml === 'function' && flLabelHasData(f) ? `<div id="tab-label" data-fid="${esc(f.id)}" style="display:none">${flLabelTabHtml(f)}</div>` : '', p25: typeof flFrTabHtml === 'function' && flFrHasData(f) ? `<div id="tab-fragrance" data-fid="${esc(f.id)}" style="display:none">${flFrTabHtml(f)}</div>` : '', p26: typeof renderTheoreticalParamsHtml === 'function' ? renderTheoreticalParamsHtml('formulation', f) : '', p27: f.id, p28: renderStepsTable(f), p29: renderFormulaSafetyHtml(f), p30: typeof renderFormulaPropertiesHtml === 'function' ? renderFormulaPropertiesHtml(f) : (typeof renderFormulaPropertiesCompactHtml === 'function' ? renderFormulaPropertiesCompactHtml(f) : ''), p31: _renderFormVersionsHtml(f), p32: typeof flPackagesTabHtml === 'function' ? flPackagesTabHtml(f) : '', p33: uidBadge(f.uid), p34: (() => {
              // Project (35s): the formula page never said which project it belongs
              // to, nor that the project was in Trash. Always shown, so "no project"
              // reads as a fact, not a missing field.
              const p = f.projectId ? (db.projects || []).find(x => x.id === f.projectId) : null;
              const v = p
                ? `<a class="proj-chip" onclick="navigate('project-detail','${escJsAttr(p.id)}')"><span aria-hidden="true">▣</span> ${esc(p.name || p.uid || '')}${flProjLockHtml(p)}</a>`
                : flMissingRefHtml('project', f.projectId);
              return `<div class="detail-field"><div class="label">Project</div><div class="value">${v}</div></div>`;
            })(), p35: esc(f.version||'—'), p36: statusBadge(f.status), p37: typeof flReviewBadgeHtml === 'function' ? flReviewBadgeHtml('formulation', f) : '', p38: f.startedFromId ? (() => {
              const s0 = db.formulations.find(x => x.id === f.startedFromId);
              const sv = s0 ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('formulation-detail','${escJsAttr(s0.id)}')" title="The formula this one was copied from">${esc(s0.uid || '')} · ${esc(s0.name || '')}</a>` : flMissingRefHtml('formulation', f.startedFromId);
              return `<div class="detail-field"><div class="label">Started from</div><div class="value">${sv}</div></div>`;
            })() : '', p39: esc(f.type||'—'), p40: f.family ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.019b944857", { defaultValue: "<div class=\"detail-field\"><div class=\"label\">Family</div><div class=\"value\">{{p0}}</div></div>", p0: esc(f.family) }) : (`<div class="detail-field"><div class="label">Family</div><div class="value">${esc(f.family)}</div></div>`)) : '', p41: f.application ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.47e67f4eb8", { defaultValue: "<div class=\"detail-field\"><div class=\"label\">Application</div><div class=\"value\">{{p0}}</div></div>", p0: esc(f.application) }) : (`<div class="detail-field"><div class="label">Application</div><div class="value">${esc(f.application)}</div></div>`)) : '', p42: f.owner ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.900c585463", { defaultValue: "<div class=\"detail-field\"><div class=\"label\">Owner</div><div class=\"value\">{{p0}}</div></div>", p0: esc(f.owner) }) : (`<div class="detail-field"><div class="label">Owner</div><div class="value">${esc(f.owner)}</div></div>`)) : '', p43: f.regulatoryCategory ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.47fda2d18b", { defaultValue: "<div class=\"detail-field\"><div class=\"label\">Reg Category</div><div class=\"value\">{{p0}}</div></div>", p0: esc(f.regulatoryCategory) }) : (`<div class="detail-field"><div class="label">Reg Category</div><div class="value">${esc(f.regulatoryCategory)}</div></div>`)) : '', p44: typeof flFrOverviewHtml === 'function' ? flFrOverviewHtml(f) : '', p45: (() => {
              const fd = f.finishedDensity, v = fd ? parseFloat(fd.value) : NaN;
              if (!isFinite(v) || v <= 0) return '';
              const b = fd.batchId ? db.batches.find(x => x.id === fd.batchId) : null;
              const src = (fd.source === 'measured' ? 'measured' : 'entered') + (b ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.cd8981dd56", { defaultValue: "on <a href=\"#\" onclick=\"navigate('batch-detail','{{p0}}');return false\" style=\"color:var(--dk-blue-fg, #2563eb)\">{{p1}}</a>", p0: escJsAttr(b.id), p1: esc(b.uid) }) : (` on <a href="#" onclick="navigate('batch-detail','${escJsAttr(b.id)}');return false" style="color:var(--dk-blue-fg, #2563eb)">${esc(b.uid)}</a>`)) : '');
              const temp = (fd.temp != null && fd.temp !== '') ? ` @ ${esc(String(fd.temp))} °C` : '';
              return `<div class="detail-field"><div class="label">Finished Density</div><div class="value" title="Density of the mixed product. Volume-targeted batches (e.g. 250 mL) scale by this instead of the ideal-mix estimate.">${+v.toFixed(4)} g/mL${temp} <span style="font-size:11px;color:var(--text-muted)">(${src})</span></div></div>`;
            })(), p46: (() => { const rp = f.releasePanelId ? (db.templates || []).find(t => t && t.id === f.releasePanelId) : null;
              if (!f.releasePanelId) { const sug = _fdReleasePanelSuggestion(f); const may = !(typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) && !(Array.isArray(window.flMyCaps) && !window.flMyCaps.includes('formula.edit')); if (sug && !may) return `<div class="detail-field"><div class="label">Release panel</div><div class="value"><span style="color:var(--text-muted)">Not set</span></div></div>`; if (sug) return `<div class="detail-field"><div class="label">Release panel</div><div class="value"><span style="color:var(--text-muted)">Not set</span> · <a style="color:var(--primary);cursor:pointer" onclick="flSetReleasePanel('${escJsAttr(f.id)}','${escJsAttr(sug.id)}')">Use ${esc(sug.name || sug.uid)}</a></div></div>`; }
              return f.releasePanelId ? `<div class="detail-field"><div class="label">Release panel</div><div class="value">${rp ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('template-detail','${escJsAttr(rp.id)}')">${esc(rp.name || rp.uid)}</a>` : '<span style="color:var(--text-muted)">(deleted panel)</span>'}</div></div>` : ''; })(), p47: (f.shelfLifeMonths != null && f.shelfLifeMonths !== '') ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.0a404359e4", { defaultValue: "<div class=\"detail-field\"><div class=\"label\">Shelf Life</div><div class=\"value\">{{p0}} month{{p1}}{{p2}}</div></div>", p0: esc(String(f.shelfLifeMonths)), p1: (+f.shelfLifeMonths === 1) ? '' : 's', p2: _fdShelfLifeVerdictHtml(f) }) : (`<div class="detail-field"><div class="label">Shelf Life</div><div class="value">${esc(String(f.shelfLifeMonths))} month${(+f.shelfLifeMonths === 1) ? '' : 's'}${_fdShelfLifeVerdictHtml(f)}</div></div>`)) : '', p48: (() => {   // set in Edit, or Stability → Time points → Pull schedule
              const sp = f.stabilityPulls, l = sp && Array.isArray(sp.long) ? sp.long : [], a = sp && Array.isArray(sp.accel) ? sp.accel : [];
              if (!l.length && !a.length) return '';
              const txt = x => typeof _stabPullsText === 'function' ? _stabPullsText(x) : x.join(', ');
              const mo = x => x.some(e => typeof e !== 'string') ? ' mo' : '';   // "1 wk, 2 wk" carries its own unit
              const v = [l.length ? `${txt(l)}${mo(l)}` : '', a.length ? `35 °C and up: ${txt(a)}${mo(a)}` : ''].filter(Boolean).join(' · ');
              return `<div class="detail-field"><div class="label">Stability pulls</div><div class="value" data-tip="Set in Edit, or Stability & Trends → Time points → Pull schedule">${esc(v)}</div></div>`;
            })(), p49: (Array.isArray(f.tags) && f.tags.length) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.ac74374f69", { defaultValue: "<div class=\"detail-field\" style=\"grid-column:span 2\"><div class=\"label\">Tags</div><div class=\"value\" style=\"display:flex;flex-wrap:wrap;gap:4px\">{{p0}}</div></div>", p0: f.tags.map(t => `<span style="background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);color:var(--dk-blue-fg, #1e40af);font-size:11px;padding:2px 7px;border-radius:10px;font-weight:500">${esc(t)}</span>`).join('') }) : (`<div class="detail-field" style="grid-column:span 2"><div class="label">Tags</div><div class="value" style="display:flex;flex-wrap:wrap;gap:4px">${f.tags.map(t => `<span style="background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);color:var(--dk-blue-fg, #1e40af);font-size:11px;padding:2px 7px;border-radius:10px;font-weight:500">${esc(t)}</span>`).join('')}</div></div>`)) : '', p50: esc(f.description||'—'), p51: (f.customFields||[]).map(cf => `<div class="detail-field"><div class="label">${esc(cf.name)}</div><div class="value">${(cf.value != null && String(cf.value) !== '') ? esc(String(cf.value)) : '—'}</div></div>`).join(''), p52: typeof renderEntityAuditFooterHtml === 'function' ? renderEntityAuditFooterHtml('formulation', f.id, { historyJs: "switchFormTab('history')" }) : '', p53: _formulaSummaryBarHtml(f), p54: batches.length, p55: typeof openInListBtnHtml === 'function' ? openInListBtnHtml('batches', batches) : '', p56: f.id, p57: thSort('formBatches','uid','Batch'), p58: thSort('formBatches','lineage','Lineage / Process'), p59: thSort('formBatches','preparedDate','Prepared'), p60: thSort('formBatches','preparedBy','Prepared By'), p61: thSort('formBatches','targetQuantity','Target Qty'), p62: thSort('formBatches','status','Status'), p63: thSort('formBatches','actuals','Actuals'), p64: thSort('formBatches','sampleCount','Samples'), p65: thSort('formBatches','testCount','Tests'), p66: sortedBatches.length ? sortedBatches.map(b => {
              // Lineage cell: "↩ from PARENT-UID · via Process" when derived,
              // free-text Process alone when origin-with-process, or em-dash
              // when neither.
              let lineageCell = '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
              if (b.parentBatchId) {
                const parent = db.batches.find(x => x.id === b.parentBatchId);
                const parentUid = parent ? esc(parent.uid || parent.id) : '(deleted)';
                const processStr = b.process ? ` <span style="color:var(--text-muted)">· ${esc(b.process)}</span>` : '';
                lineageCell = `<span style="font-size:12px"><span style="cursor:pointer;color:var(--primary)" onclick="event.stopPropagation();navigate('batch-detail','${parent ? parent.id : ''}')" title="Open parent batch"><span class="fl-ar fl-undo" aria-hidden="true"></span> from ${parentUid}</span>${processStr}</span>`;
              } else if (b.process) {
                lineageCell = `<span style="font-size:12px;color:var(--text-muted)">${esc(b.process)}</span>`;
              }
              // Per-batch counts. Sample count + test count (rolled up
              // across this batch's samples — same scoping as the batch
              // detail page's Samples section uses).
              const bSamples = db.samples.filter(s => s.batchId === b.id);
              const sampleIdSet = new Set(bSamples.map(s => s.id));
              const bTests = db.testResults.filter(t => sampleIdSet.has(t.sampleId)).length;
              const hasActual = Array.isArray(b.actualComposition) && b.actualComposition.length > 0;
              const actualsCell = hasActual
                ? `<span title="As-prepared composition logged on this batch" style="font-size:10.5px;background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);color:var(--dk-green-fg, #15803d);padding:1px 6px;border-radius:4px;font-weight:600">⚖ logged</span>`
                : `<span style="color:var(--dk-dim, #cbd5e1);font-size:11px">—</span>`;
              return `<tr data-row-id="${b.id}">
                <td data-col="uid"><a style="color:var(--primary);cursor:pointer;font-weight:500;white-space:nowrap" onclick="navigate('batch-detail','${b.id}')">${esc(b.uid || '—')}</a>${_fmBatchVerTag(b, f)}</td>
                <td data-col="lineage">${lineageCell}</td>
                <td data-col="preparedDate">${esc(b.preparedDate || '—')}</td>
                <td data-col="preparedBy">${esc(b.preparedBy || '—')}</td>
                <td data-col="targetQuantity">${b.targetQuantity != null ? (typeof _batchQtyDisplay === 'function' ? _batchQtyDisplay(b.id, b.targetQuantity, b.unit) : (b.targetQuantity + ' ' + esc(b.unit || ''))) : '—'}</td>
                <td data-col="status">${batchStatusBadge(b.status)}${typeof flBatchHoldTagHtml === 'function' ? flBatchHoldTagHtml(b) : ''}</td>
                <td data-col="actuals">${actualsCell}</td>
                <td data-col="sampleCount" style="font-variant-numeric:tabular-nums">${bSamples.length}</td>
                <td data-col="testCount" style="font-variant-numeric:tabular-nums">${bTests}</td>
                <td data-col="actions" style="white-space:nowrap">
                  <button class="btn btn-secondary btn-sm btn-icon" onclick="navigate('batch-detail','${b.id}')" title="View">${ICON.open}</button>
                  <button class="btn btn-secondary btn-sm btn-icon" onclick="openSampleModal(null,'${b.formulationId}','${b.id}')" title="Add a sample pulled from this batch (auto-fills the Batch field)">+ Sample</button>
                  <button class="btn btn-danger btn-sm btn-icon" onclick="confirmDelete('batch','${b.id}','${escJsAttr(b.uid||b.id)}')" title="Delete"><span class="fl-cross" aria-hidden="true"></span></button>
                </td>
              </tr>`;
            }).join('') : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.d727cc0afd", { defaultValue: "<tr class=\"empty-row\"><td colspan=\"10\">No batches yet — click <strong>Make Batch</strong> to mix one. The batch will own the as-prepared composition, and any samples pulled from it inherit those actuals automatically.</td></tr>" }) : (`<tr class="empty-row"><td colspan="10">No batches yet — click <strong>Make Batch</strong> to mix one. The batch will own the as-prepared composition, and any samples pulled from it inherit those actuals automatically.</td></tr>`)), p67: samples.length, p68: typeof openInListBtnHtml === 'function' ? openInListBtnHtml('samples', samples) : '', p69: f.id, p70: thSort('formSamples','uid','Sample'), p71: thSort('formSamples','batch','Batch'), p72: thSort('formSamples','preparedDate','Prepared'), p73: thSort('formSamples','preparedBy','Prepared By'), p74: thSort('formSamples','quantity','Quantity'), p75: thSort('formSamples','status','Status'), p76: thSort('formSamples','tests','Tests'), p77: _nextPulls.size ? thSort('formSamples','nextPull','Next pull') : '', p78: samples.length ? samples.map(s => {
              const tests = db.testResults.filter(t => t.sampleId === s.id);
              const sb = db.batches.find(x => x.id === s.batchId);
              return `<tr data-row-id="${s.id}">
                <td data-col="uid"><a style="color:var(--primary);cursor:pointer" onclick="navigate('sample-detail','${s.id}')" data-sample-popover-id="${s.id}">${esc(s.uid||'—')}</a>${s.name ? `<div style="font-size:11px;color:var(--text-muted);margin-top:2px">${esc(s.name)}</div>` : ''}</td>
                <td data-col="batch">${sb ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('batch-detail','${sb.id}')">${esc(sb.uid)}</a>` : '—'}${typeof flBatchHoldTagHtml === 'function' ? flBatchHoldTagHtml(sb) : ''}</td>
                <td data-col="preparedDate">${esc(s.preparedDate || '—')}</td>
                <td data-col="preparedBy">${esc(s.preparedBy||'—')}</td>
                <td data-col="quantity">${s.quantity ? esc(s.quantity + ' ' + (s.unit||'')) : '—'}</td>
                <td data-col="status">${sampleStatusBadge(s.status)}</td>
                <td data-col="tests">${tests.length}</td>
                ${_nextPulls.size ? `<td data-col="nextPull">${stabNextPullCellHtml(f.id, _nextPulls.get(s.id), s.id)}</td>` : ''}
                <td data-col="actions">
                  <button class="btn btn-secondary btn-sm btn-icon" onclick="navigate('sample-detail','${s.id}')" title="View">${ICON.open}</button>
                  <button class="btn btn-danger btn-sm btn-icon" onclick="confirmDelete('sample','${s.id}','${escJsAttr(s.uid||s.id)}')" title="Delete"><span class="fl-cross" aria-hidden="true"></span></button>
                </td>
              </tr>`;
            }).join('') : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.3b0853b802", { defaultValue: "<tr class=\"empty-row\"><td colspan=\"8\">No samples for this formula.</td></tr>" }) : ('<tr class="empty-row"><td colspan="8">No samples for this formula.</td></tr>')), p79: _formulaPerformanceCardHtml(f), p80: typeof renderNotebookHtml === 'function' ? renderNotebookHtml('formulation', f.id) : '', p81: typeof flHistoryPanelHtml === 'function' ? flHistoryPanelHtml('formulation', f.id, { hostId: 'fm-history' }) : '', p82: typeof attachSectionHtml === 'function' ? attachSectionHtml('formulation', f.id) : '' }) : (`
    ${_fromSamples ? `
    <div style="background:var(--dk-amber-bg, #fffbeb);border:1px solid #f59e0b;border-radius:8px;padding:12px 16px;margin-bottom:16px;display:flex;gap:12px;align-items:flex-start">
      <span style="font-size:18px;flex-shrink:0"><span class="fl-warn" aria-hidden="true"></span></span>
      <div style="font-size:13px;color:var(--dk-amber-fg, #92400e);line-height:1.5">
        <strong>You are viewing a global Formula, not a Sample record.</strong>
        Any edits made here will affect the Formula Library and all samples linked to this formula.
        To record sample-specific composition or test data, go to the <a style="color:var(--dk-amber-fg, #b45309);text-decoration:underline;cursor:pointer" onclick="navigate('samples')">Samples library</a> and edit the sample directly.
      </div>
    </div>` : ''}
    <div class="breadcrumb">
      <a onclick="navigate('formulations')">Formulas</a>
      <span class="sep">›</span>
      <span>${esc(f.name)}</span>
      ${typeof flReviewQuietHtml === 'function' ? flReviewQuietHtml('formulation', f) : ''}
    </div>
    ${typeof flStatusOpen === 'function' ? flStatusOpen('formulation', f.id) : ''}
    ${typeof flReviewBarHtml === 'function' ? flReviewBarHtml('formulation', f) : ''}
    ${typeof flPackageReleaseHtml === 'function' ? flPackageReleaseHtml(f) : ''}
    ${typeof flTalkBarHtml === 'function' ? flTalkBarHtml('formulation', f) : ''}
    ${typeof flStatusClose === 'function' ? flStatusClose() : ''}

    ${typeof formulationRegBannerHtml === 'function' ? formulationRegBannerHtml(f) : ''}

    <!-- Tab order (Jun, 22 Oct): the recipe (Composition, Procedure) · what it is (Params, Properties, Safety) · what came
         of it (Stock, Documents, Packages) · its past (Versions, then History: every change, who, when, what).
         switchFormTab matches by data-tab, not position. -->
    <div class="tabs" id="form-tabs">
      <div class="tab active" data-tab="overview" onclick="switchFormTab('overview')">Overview</div>
      <div class="tab" data-tab="composition" onclick="switchFormTab('composition')">Composition</div>
      <div class="tab" data-tab="steps" onclick="switchFormTab('steps')">Procedure</div>
      <div class="tab" data-tab="params" onclick="switchFormTab('params')">Params</div>
      <div class="tab" data-tab="properties" onclick="switchFormTab('properties')">Properties</div>
      <div class="tab" data-tab="safety" onclick="switchFormTab('safety')">Safety</div>
      ${typeof flLabelTabButtonHtml === 'function' ? flLabelTabButtonHtml(f) : ''}
      ${typeof flFrTabButtonHtml === 'function' ? flFrTabButtonHtml(f) : ''}
      <div class="tab" data-tab="stock" onclick="switchFormTab('stock')">Stock</div>
      <div class="tab" data-tab="documents" onclick="switchFormTab('documents')">Documents</div>
      ${typeof flPackagesTabButtonHtml === 'function' ? flPackagesTabButtonHtml(f) : ''}
      <div class="tab" data-tab="versions" onclick="switchFormTab('versions')">Versions${flTabCount(getFormulaVersions(f.id).length)}</div>
      <div class="tab" data-tab="history" onclick="switchFormTab('history')">${typeof flHistoryTabLabel === 'function' ? flHistoryTabLabel('formulation', f.id) : 'History'}</div>
    </div>

    <!-- Tab panels wrapper: a full-bleed bottom border closes the tabbed
         section (mirroring the #form-tabs underline above) so the section
         reads as one bracketed unit, separated from the Batches/Samples
         cards that follow. -->
    <div id="form-tab-panels">

    <!-- Stock Tab — produced-stock aggregation across the formula's batches. -->
    <div id="tab-stock" style="display:none">${typeof formulaStockTabHtml === 'function' ? formulaStockTabHtml(f) : ''}</div>

    <!-- Composition Tab — header buttons toggle between the editable
         nested table (default) and the read-only flattened view in
         place. Same card, swapped body, so the user sees the table
         itself change rather than a second card materializing below.
         + Add Row is hidden while flattened (the rows are derived, not
         editable). -->
    <div id="tab-composition" style="display:none">
      ${typeof mobileWarnBannerHtml === 'function' ? mobileWarnBannerHtml('This table is wider than your screen. Swipe it sideways to see every column.') : ''}
      ${typeof flMissingRefsBannerHtml === 'function' ? flMissingRefsBannerHtml(f, 'formula') : ''}
      <div class="card" style="margin-bottom:16px">
        <div class="card-header">
          <h2 style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span>Composition Table</span>
            ${((f.composition || []).some(c => c.formulationId) && _flattenViewOpen)
              ? `<span style="font-size:11px;color:var(--text-muted);font-weight:400">flattened · read-only · same data the cost / properties / consumption engines use</span>`
              : ''}
          </h2>
          <div style="display:flex;gap:8px;align-items:center">
            ${(f.composition || []).some(c => c.formulationId) ? `<button class="btn btn-secondary btn-sm" onclick="toggleFormFlattenView()" title="${_flattenViewOpen ? 'Switch back to the editable nested view' : 'Switch to the rolled-up read-only ingredient list'}">${_flattenViewOpen ? '<span class="fl-tri fl-tri-up"></span> Show nested' : '<span class="fl-tri fl-tri-down"></span> Show flattened'}</button>` : ''}
            ${_flattenViewOpen ? '' : _fmInlineHistButtonsHtml(f.id)}
            ${_flattenViewOpen ? '' : `<button class="btn btn-primary btn-sm" onclick="openCompositionModal('${f.id}')">+ Add Row</button>`}
          </div>
        </div>
        <div class="card-body">
          ${typeof flRxStripWrapHtml === 'function' ? flRxStripWrapHtml(f) : ''}
          ${_flattenViewOpen && (f.composition || []).some(c => c.formulationId)
            ? _renderFlattenedCompositionHtml(f)
            : renderCompositionTable(f)}
        </div>
      </div>
      <!-- Pricing & Margin was a tab of its own holding this one panel. It reads
           the same cost the table above computes — and the table's own toolbar
           already carries Cost basis and Currency — so it belongs here rather
           than behind a category that only ever had one thing in it. -->
      ${_marginPanelHtml(f)}
    </div>

    <!-- Label Tab (food formulas only): Nutrition Facts, ingredient statement, allergens (js/views/nutrition-label.js) -->
    <!-- One Label tab: Nutrition Facts for a food, the INCI list for a cosmetic, a switch when both apply. -->
    ${typeof flLabelTabHtml === 'function' && flLabelHasData(f) ? `<div id="tab-label" data-fid="${esc(f.id)}" style="display:none">${flLabelTabHtml(f)}</div>` : ''}

    <!-- Fragrance Tab (formulas with fragrance materials): IFRA limits and EU allergens (js/fragrance.js) -->
    ${typeof flFrTabHtml === 'function' && flFrHasData(f) ? `<div id="tab-fragrance" data-fid="${esc(f.id)}" style="display:none">${flFrTabHtml(f)}</div>` : ''}

    <!-- Theoretical Params Tab -->
    <div id="tab-params" style="display:none">
      ${typeof renderTheoreticalParamsHtml === 'function' ? renderTheoreticalParamsHtml('formulation', f) : ''}
    </div>

    <!-- Procedure Tab -->
    <div id="tab-steps" style="display:none">
      <div class="card" style="margin-bottom:16px">
        <div class="card-header">
          <h2>Manufacturing Procedure</h2>
          <button class="btn btn-primary btn-sm" onclick="openStepModal('${f.id}')">+ Add Step</button>
        </div>
        <div class="card-body">
          ${renderStepsTable(f)}
        </div>
      </div>
    </div>

    <!-- Safety Tab — aggregated ingredient hazard summary -->
    <div id="tab-safety" style="display:none">
      ${renderFormulaSafetyHtml(f)}
    </div>

    <!-- Properties Tab -->
    <div id="tab-properties" style="display:none">
      ${typeof renderFormulaPropertiesHtml === 'function' ? renderFormulaPropertiesHtml(f) : (typeof renderFormulaPropertiesCompactHtml === 'function' ? renderFormulaPropertiesCompactHtml(f) : '')}
    </div>

    <!-- Versions Tab -->
    <div id="tab-versions" style="display:none">
      ${_renderFormVersionsHtml(f)}
    </div>

    <!-- Packages Tab (Team, 3B): issued tech-transfer packages, read from the server when opened -->
    ${typeof flPackagesTabHtml === 'function' ? flPackagesTabHtml(f) : ''}

    <!-- Overview — everything that used to render BELOW the tab system and stay
         on screen under every tab: 1520px of Batches / Samples / Test
         Performance / Notebook / History that had nothing to do with whichever
         tab you had picked. It is a tab now, and the default one, so the page
         opens on the formula's state and every other tab shows only its own
         content. Placed last in the DOM purely to avoid moving these blocks —
         only one panel is ever visible, so source order is not display order. -->
    <div id="tab-overview">
      <!-- Identification — the same grid that used to sit in a card above the
           tabs, where it was permanently on screen no matter which tab you were
           reading. It is Overview's content now. -->
      <div class="card" style="margin-bottom:16px">
        <div class="card-body">
          <div class="detail-grid" style="grid-template-columns:repeat(4,1fr)">
            <div class="detail-field"><div class="label">ID</div><div class="value">${uidBadge(f.uid)}</div></div>
            ${(() => {
              // Project (35s): the formula page never said which project it belongs
              // to, nor that the project was in Trash. Always shown, so "no project"
              // reads as a fact, not a missing field.
              const p = f.projectId ? (db.projects || []).find(x => x.id === f.projectId) : null;
              const v = p
                ? `<a class="proj-chip" onclick="navigate('project-detail','${escJsAttr(p.id)}')"><span aria-hidden="true">▣</span> ${esc(p.name || p.uid || '')}${flProjLockHtml(p)}</a>`
                : flMissingRefHtml('project', f.projectId);
              return `<div class="detail-field"><div class="label">Project</div><div class="value">${v}</div></div>`;
            })()}
            <div class="detail-field"><div class="label">Version label</div><div class="value">${esc(f.version||'—')}</div></div>
            <div class="detail-field"><div class="label">Status</div><div class="value">${statusBadge(f.status)}${typeof flReviewBadgeHtml === 'function' ? flReviewBadgeHtml('formulation', f) : ''}</div></div>
            ${f.startedFromId ? (() => {
              const s0 = db.formulations.find(x => x.id === f.startedFromId);
              const sv = s0 ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('formulation-detail','${escJsAttr(s0.id)}')" title="The formula this one was copied from">${esc(s0.uid || '')} · ${esc(s0.name || '')}</a>` : flMissingRefHtml('formulation', f.startedFromId);
              return `<div class="detail-field"><div class="label">Started from</div><div class="value">${sv}</div></div>`;
            })() : ''}
            <div class="detail-field"><div class="label">Type</div><div class="value">${esc(f.type||'—')}</div></div>
            ${f.family ? `<div class="detail-field"><div class="label">Family</div><div class="value">${esc(f.family)}</div></div>` : ''}
            ${f.application ? `<div class="detail-field"><div class="label">Application</div><div class="value">${esc(f.application)}</div></div>` : ''}
            ${f.owner ? `<div class="detail-field"><div class="label">Owner</div><div class="value">${esc(f.owner)}</div></div>` : ''}
            ${f.regulatoryCategory ? `<div class="detail-field"><div class="label">Reg Category</div><div class="value">${esc(f.regulatoryCategory)}</div></div>` : ''}
            ${typeof flFrOverviewHtml === 'function' ? flFrOverviewHtml(f) : ''}
            ${(() => {
              const fd = f.finishedDensity, v = fd ? parseFloat(fd.value) : NaN;
              if (!isFinite(v) || v <= 0) return '';
              const b = fd.batchId ? db.batches.find(x => x.id === fd.batchId) : null;
              const src = (fd.source === 'measured' ? 'measured' : 'entered') + (b ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.cd8981dd56", { defaultValue: "on <a href=\"#\" onclick=\"navigate('batch-detail','{{p0}}');return false\" style=\"color:var(--dk-blue-fg, #2563eb)\">{{p1}}</a>", p0: escJsAttr(b.id), p1: esc(b.uid) }) : (` on <a href="#" onclick="navigate('batch-detail','${escJsAttr(b.id)}');return false" style="color:var(--dk-blue-fg, #2563eb)">${esc(b.uid)}</a>`)) : '');
              const temp = (fd.temp != null && fd.temp !== '') ? ` @ ${esc(String(fd.temp))} °C` : '';
              return `<div class="detail-field"><div class="label">Finished Density</div><div class="value" title="Density of the mixed product. Volume-targeted batches (e.g. 250 mL) scale by this instead of the ideal-mix estimate.">${+v.toFixed(4)} g/mL${temp} <span style="font-size:11px;color:var(--text-muted)">(${src})</span></div></div>`;
            })()}
            ${(() => { const rp = f.releasePanelId ? (db.templates || []).find(t => t && t.id === f.releasePanelId) : null;
              if (!f.releasePanelId) { const sug = _fdReleasePanelSuggestion(f); const may = !(typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) && !(Array.isArray(window.flMyCaps) && !window.flMyCaps.includes('formula.edit')); if (sug && !may) return `<div class="detail-field"><div class="label">Release panel</div><div class="value"><span style="color:var(--text-muted)">Not set</span></div></div>`; if (sug) return `<div class="detail-field"><div class="label">Release panel</div><div class="value"><span style="color:var(--text-muted)">Not set</span> · <a style="color:var(--primary);cursor:pointer" onclick="flSetReleasePanel('${escJsAttr(f.id)}','${escJsAttr(sug.id)}')">Use ${esc(sug.name || sug.uid)}</a></div></div>`; }
              return f.releasePanelId ? `<div class="detail-field"><div class="label">Release panel</div><div class="value">${rp ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('template-detail','${escJsAttr(rp.id)}')">${esc(rp.name || rp.uid)}</a>` : '<span style="color:var(--text-muted)">(deleted panel)</span>'}</div></div>` : ''; })()}
            ${(f.shelfLifeMonths != null && f.shelfLifeMonths !== '') ? `<div class="detail-field"><div class="label">Shelf Life</div><div class="value">${esc(String(f.shelfLifeMonths))} month${(+f.shelfLifeMonths === 1) ? '' : 's'}${_fdShelfLifeVerdictHtml(f)}</div></div>` : ''}
            ${(() => {   // set in Edit, or Stability → Time points → Pull schedule
              const sp = f.stabilityPulls, l = sp && Array.isArray(sp.long) ? sp.long : [], a = sp && Array.isArray(sp.accel) ? sp.accel : [];
              if (!l.length && !a.length) return '';
              const txt = x => typeof _stabPullsText === 'function' ? _stabPullsText(x) : x.join(', ');
              const mo = x => x.some(e => typeof e !== 'string') ? ' mo' : '';   // "1 wk, 2 wk" carries its own unit
              const v = [l.length ? `${txt(l)}${mo(l)}` : '', a.length ? `35 °C and up: ${txt(a)}${mo(a)}` : ''].filter(Boolean).join(' · ');
              return `<div class="detail-field"><div class="label">Stability pulls</div><div class="value" data-tip="Set in Edit, or Stability & Trends → Time points → Pull schedule">${esc(v)}</div></div>`;
            })()}
            ${(Array.isArray(f.tags) && f.tags.length) ? `<div class="detail-field" style="grid-column:span 2"><div class="label">Tags</div><div class="value" style="display:flex;flex-wrap:wrap;gap:4px">${f.tags.map(t => `<span style="background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);color:var(--dk-blue-fg, #1e40af);font-size:11px;padding:2px 7px;border-radius:10px;font-weight:500">${esc(t)}</span>`).join('')}</div></div>` : ''}
            <div class="detail-field" style="grid-column:1 / -1"><div class="label">Description</div><div class="value">${esc(f.description||'—')}</div></div>
            ${(f.customFields||[]).map(cf => `<div class="detail-field"><div class="label">${esc(cf.name)}</div><div class="value">${(cf.value != null && String(cf.value) !== '') ? esc(String(cf.value)) : '—'}</div></div>`).join('')}
          </div>
          ${typeof renderEntityAuditFooterHtml === 'function' ? renderEntityAuditFooterHtml('formulation', f.id, { historyJs: "switchFormTab('history')" }) : ''}
        </div>
      </div>

      ${_formulaSummaryBarHtml(f)}


    <!-- Batches card — sits between the Composition tab content and the
         Samples card. The lab's mental flow on this page is: design the
         recipe (above) <span class="fl-ar fl-ar-e"></span> make a batch (this card) <span class="fl-ar fl-ar-e"></span> pull samples from
         that batch (below). Putting Batches between Composition and
         Samples mirrors that flow.

         Sub-table sort + column-resize: matches the main /batches list
         conventions (thSort headers, applyColConfig on the table id).
         Sort key 'formBatches' (registered below in _SORT_RENDER_MAP)
         re-renders the whole detail page on column-header click;
         _withScrollPreserved in sorting.js keeps the user's scroll
         position so they don't snap back to the top of the formula. -->
    <div class="card" style="margin-bottom:16px">
      <div class="card-header"><h2>Batches (${batches.length})</h2>
        <div style="display:flex;gap:8px;align-items:center">
          ${typeof openInListBtnHtml === 'function' ? openInListBtnHtml('batches', batches) : ''}
          <button class="btn btn-primary btn-sm" onclick="openBatchModal(null,'${f.id}')" title="Mix a batch of this formula. The batch carries the as-prepared composition; samples pulled from it inherit those actuals."><img class="svg-icon" src="icns-svg/menu-bar/batches.svg?v=75566534c3" alt="" style="filter:brightness(0)invert(1)"> Make Batch</button>
        </div>
      </div>
      <div class="table-wrap">
        <table id="form-batches-table" data-no-freeze>
          <thead><tr>
            ${thSort('formBatches','uid','Batch')}
            ${thSort('formBatches','lineage','Lineage / Process')}
            ${thSort('formBatches','preparedDate','Prepared')}
            ${thSort('formBatches','preparedBy','Prepared By')}
            ${thSort('formBatches','targetQuantity','Target Qty')}
            ${thSort('formBatches','status','Status')}
            ${thSort('formBatches','actuals','Actuals')}
            ${thSort('formBatches','sampleCount','Samples')}
            ${thSort('formBatches','testCount','Tests')}
            <th data-col="actions">Actions</th>
          </tr></thead>
          <tbody>
            ${sortedBatches.length ? sortedBatches.map(b => {
              // Lineage cell: "↩ from PARENT-UID · via Process" when derived,
              // free-text Process alone when origin-with-process, or em-dash
              // when neither.
              let lineageCell = '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
              if (b.parentBatchId) {
                const parent = db.batches.find(x => x.id === b.parentBatchId);
                const parentUid = parent ? esc(parent.uid || parent.id) : '(deleted)';
                const processStr = b.process ? ` <span style="color:var(--text-muted)">· ${esc(b.process)}</span>` : '';
                lineageCell = `<span style="font-size:12px"><span style="cursor:pointer;color:var(--primary)" onclick="event.stopPropagation();navigate('batch-detail','${parent ? parent.id : ''}')" title="Open parent batch"><span class="fl-ar fl-undo" aria-hidden="true"></span> from ${parentUid}</span>${processStr}</span>`;
              } else if (b.process) {
                lineageCell = `<span style="font-size:12px;color:var(--text-muted)">${esc(b.process)}</span>`;
              }
              // Per-batch counts. Sample count + test count (rolled up
              // across this batch's samples — same scoping as the batch
              // detail page's Samples section uses).
              const bSamples = db.samples.filter(s => s.batchId === b.id);
              const sampleIdSet = new Set(bSamples.map(s => s.id));
              const bTests = db.testResults.filter(t => sampleIdSet.has(t.sampleId)).length;
              const hasActual = Array.isArray(b.actualComposition) && b.actualComposition.length > 0;
              const actualsCell = hasActual
                ? `<span title="As-prepared composition logged on this batch" style="font-size:10.5px;background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);color:var(--dk-green-fg, #15803d);padding:1px 6px;border-radius:4px;font-weight:600">⚖ logged</span>`
                : `<span style="color:var(--dk-dim, #cbd5e1);font-size:11px">—</span>`;
              return `<tr data-row-id="${b.id}">
                <td data-col="uid"><a style="color:var(--primary);cursor:pointer;font-weight:500;white-space:nowrap" onclick="navigate('batch-detail','${b.id}')">${esc(b.uid || '—')}</a>${_fmBatchVerTag(b, f)}</td>
                <td data-col="lineage">${lineageCell}</td>
                <td data-col="preparedDate">${esc(b.preparedDate || '—')}</td>
                <td data-col="preparedBy">${esc(b.preparedBy || '—')}</td>
                <td data-col="targetQuantity">${b.targetQuantity != null ? (typeof _batchQtyDisplay === 'function' ? _batchQtyDisplay(b.id, b.targetQuantity, b.unit) : (b.targetQuantity + ' ' + esc(b.unit || ''))) : '—'}</td>
                <td data-col="status">${batchStatusBadge(b.status)}${typeof flBatchHoldTagHtml === 'function' ? flBatchHoldTagHtml(b) : ''}</td>
                <td data-col="actuals">${actualsCell}</td>
                <td data-col="sampleCount" style="font-variant-numeric:tabular-nums">${bSamples.length}</td>
                <td data-col="testCount" style="font-variant-numeric:tabular-nums">${bTests}</td>
                <td data-col="actions" style="white-space:nowrap">
                  <button class="btn btn-secondary btn-sm btn-icon" onclick="navigate('batch-detail','${b.id}')" title="View">${ICON.open}</button>
                  <button class="btn btn-secondary btn-sm btn-icon" onclick="openSampleModal(null,'${b.formulationId}','${b.id}')" title="Add a sample pulled from this batch (auto-fills the Batch field)">+ Sample</button>
                  <button class="btn btn-danger btn-sm btn-icon" onclick="confirmDelete('batch','${b.id}','${escJsAttr(b.uid||b.id)}')" title="Delete"><span class="fl-cross" aria-hidden="true"></span></button>
                </td>
              </tr>`;
            }).join('') : `<tr class="empty-row"><td colspan="10">No batches yet — click <strong>Make Batch</strong> to mix one. The batch will own the as-prepared composition, and any samples pulled from it inherit those actuals automatically.</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>

    <!-- Samples — standalone card below the tab content. Uses bottom-
         margin (not top) to match the rest of the page's card-stack
         convention: every card owns its own bottom-space. The tab
         content above already carries its own margin-bottom:16px, so
         we don't need to duplicate that here. -->
    <div class="card" style="margin-bottom:16px">
      <div class="card-header"><h2>Samples (${samples.length})</h2>
        <div style="display:flex;gap:8px;align-items:center">
          ${typeof openInListBtnHtml === 'function' ? openInListBtnHtml('samples', samples) : ''}
          <button class="btn btn-primary btn-sm" onclick="openSampleModal(null,'${f.id}')">+ Add Sample</button>
        </div>
      </div>
      <div class="table-wrap">
        <table id="form-samples-table" class="resizable-cols" data-no-freeze>
          <thead><tr>
            ${thSort('formSamples','uid','Sample')}
            ${thSort('formSamples','batch','Batch')}
            ${thSort('formSamples','preparedDate','Prepared')}
            ${thSort('formSamples','preparedBy','Prepared By')}
            ${thSort('formSamples','quantity','Quantity')}
            ${thSort('formSamples','status','Status')}
            ${thSort('formSamples','tests','Tests')}
            ${_nextPulls.size ? thSort('formSamples','nextPull','Next pull') : ''}
            <th data-col="actions">Actions</th>
          </tr></thead>
          <tbody>
            ${samples.length ? samples.map(s => {
              const tests = db.testResults.filter(t => t.sampleId === s.id);
              const sb = db.batches.find(x => x.id === s.batchId);
              return `<tr data-row-id="${s.id}">
                <td data-col="uid"><a style="color:var(--primary);cursor:pointer" onclick="navigate('sample-detail','${s.id}')" data-sample-popover-id="${s.id}">${esc(s.uid||'—')}</a>${s.name ? `<div style="font-size:11px;color:var(--text-muted);margin-top:2px">${esc(s.name)}</div>` : ''}</td>
                <td data-col="batch">${sb ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('batch-detail','${sb.id}')">${esc(sb.uid)}</a>` : '—'}${typeof flBatchHoldTagHtml === 'function' ? flBatchHoldTagHtml(sb) : ''}</td>
                <td data-col="preparedDate">${esc(s.preparedDate || '—')}</td>
                <td data-col="preparedBy">${esc(s.preparedBy||'—')}</td>
                <td data-col="quantity">${s.quantity ? esc(s.quantity + ' ' + (s.unit||'')) : '—'}</td>
                <td data-col="status">${sampleStatusBadge(s.status)}</td>
                <td data-col="tests">${tests.length}</td>
                ${_nextPulls.size ? `<td data-col="nextPull">${stabNextPullCellHtml(f.id, _nextPulls.get(s.id), s.id)}</td>` : ''}
                <td data-col="actions">
                  <button class="btn btn-secondary btn-sm btn-icon" onclick="navigate('sample-detail','${s.id}')" title="View">${ICON.open}</button>
                  <button class="btn btn-danger btn-sm btn-icon" onclick="confirmDelete('sample','${s.id}','${escJsAttr(s.uid||s.id)}')" title="Delete"><span class="fl-cross" aria-hidden="true"></span></button>
                </td>
              </tr>`;
            }).join('') : '<tr class="empty-row"><td colspan="8">No samples for this formula.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>

    ${_formulaPerformanceCardHtml(f)}

    ${typeof renderNotebookHtml === 'function' ? renderNotebookHtml('formulation', f.id) : ''}

    </div><!-- /#tab-overview -->

    <!-- History: every change, newest first (Jun, 22 Oct: its own tab; it was the last card on Overview). -->
    <div id="tab-history" style="display:none">
      ${typeof flHistoryPanelHtml === 'function' ? flHistoryPanelHtml('formulation', f.id, { hostId: 'fm-history' }) : ''}
    </div>

    <!-- Documents — Attachments only. Kept out of Overview deliberately: files
         are reference material you go looking for, not part of reading the
         formula's current state. -->
    <div id="tab-documents" style="display:none">
      ${typeof attachSectionHtml === 'function' ? attachSectionHtml('formulation', f.id) : ''}
    </div>

    </div><!-- /#form-tab-panels -->
  `));

  // Restore active tab (persists across re-renders triggered by row edits, step adds, etc.)
  if (_activeFormTab && _activeFormTab !== 'overview') switchFormTab(_activeFormTab);
  else _applyFormTableCaps();

  // If saved margin/price exists, populate Profit / Markup readout. persist:false
  // — this is a display recompute on render, NOT a user edit, so it must not write
  // back to the formula (that caused redundant syncs, and for a view-only member
  // it tripped the write-gate "View-only" toast on every remote pricing change).
  requestAnimationFrame(() => {
    if (document.getElementById('margin-price')?.value) updateMarginCalc(f.id, 'price', false);
    else if (document.getElementById('margin-pct')?.value) updateMarginCalc(f.id, 'margin', false);
    _setupCompTableResize();
    // Wire up the flattened-view's column resize + persisted widths. Only
    // present when the user has "Show flattened" toggled on; no-op otherwise.
    _setupFlatCompTableResize();
    // Wire up the Batches / Samples / Test Performance sub-tables' column
    // resize + persisted widths. applyColConfig reads db.colConfig[viewKey]
    // and applies stored widths, then adds drag handles (col-rh) to each
    // <th data-col>. Each sub-table is rendered conditionally — guard so
    // we only wire what's mounted.
    if (typeof applyColConfig === 'function') {
      if (document.getElementById('form-batches-table'))  applyColConfig('form-batches-table',  'formBatches');
      if (document.getElementById('form-samples-table'))  applyColConfig('form-samples-table',  'formSamples');
      if (document.getElementById('form-perf-table'))     applyColConfig('form-perf-table',     'formPerformance');
    }
    _perfWireReturnFlash(document.getElementById('form-perf-table'), { level: 'formulation', entityId: f.id });
    // Populate the attachments list — async because IDB is async,
    // and the rest of the render is synchronous string-building.
    if (typeof attachRenderInto === 'function') {
      attachRenderInto(`attach-list-${f.id}`, 'formulation', f.id);
    }
  });
}

// Register the formula-detail Batches sub-table with the sort engine so
// header clicks re-render this view. _withScrollPreserved in sorting.js
// keeps the user's scroll position; we don't need a partial rerender
// like projects.js does because applyColConfig re-wires resize on the
// fresh DOM after a full detail-page re-render.
if (typeof _SORT_RENDER_MAP !== 'undefined') {
  _SORT_RENDER_MAP.formBatches = () => {
    if (typeof currentView !== 'undefined' && currentView === 'formulation-detail'
        && typeof _currentParams !== 'undefined' && _currentParams) {
      renderFormulationDetail(_currentParams);
    }
  };
}

let _activeFormTab = 'overview';
let _lastFormDetailId = null;
// Read-only flattened composition view toggle — ephemeral per page
// load. Shown only when the formula has at least one sub-formula row;
// closes itself on navigate-away so users open it for a spot check
// rather than as a persisted preference.
let _flattenViewOpen = false;
function toggleFormFlattenView() {
  _flattenViewOpen = !_flattenViewOpen;
  if (typeof currentView !== 'undefined' && currentView === 'formulation-detail'
      && typeof _currentParams !== 'undefined' && _currentParams
      && typeof renderFormulationDetail === 'function') {
    renderFormulationDetail(_currentParams);
    // Scroll-into-view nudge: if the user triggered the toggle while the
    // Composition card top is below the viewport (e.g. they were
    // scrolled down inside the editable table when they clicked the
    // header button — possible on mobile or with a tall ingredient
    // list), bring the card top into view so the swap is visible. Two
    // RAFs let layout settle before we measure. Account for the 56 px
    // sticky topbar + a small visual buffer so the heading sits just
    // below it rather than flush against it.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const card = document.querySelector('#tab-composition > .card');
      if (!card) return;
      const rect = card.getBoundingClientRect();
      const viewport = window.innerHeight || document.documentElement.clientHeight;
      // Only scroll when the card top is below the visible region — if
      // it's already in view or scrolled past (user is reading further
      // down), leave the scroll position alone so the toggle doesn't
      // hijack their reading position.
      if (rect.top > viewport - 60) {
        const targetY = window.scrollY + rect.top - 64;
        window.scrollTo({ top: Math.max(0, targetY), behavior: 'smooth' });
      }
    }));
  }
}

// Render the read-only flattened composition view: groups every leaf
// ingredient by ingredientId (matching the consolidation
// computeBatchConsumption already does via perIng), shows total
// effective wt-fraction, rolled-up role, and source path. Multi-path
// rows get "+N more" with a tooltip listing all paths so users can see
// which sub-formula chain each contribution came through. Unresolved
// entries (deleted sub-formula, missing density, cycle, depth-limit)
// surface as a yellow banner so users understand WHY a leaf might be
// missing from the rollup.
function _renderFlattenedCompositionHtml(f) {
  if (!f || typeof _flattenComposition !== 'function') return '';
  const flat = _flattenComposition(f);
  if (!flat.rows.length && !flat.unresolved.length) {
    return `<div style="padding:14px;color:var(--text-muted);font-size:13px">No composition rows to flatten.</div>`;
  }
  const byIng = new Map();
  flat.rows.forEach(r => {
    if (!r.ingredientId) return;
    const cur = byIng.get(r.ingredientId) || { weight: 0, sources: [] };
    cur.weight += (typeof r._weight === 'number' && isFinite(r._weight)) ? r._weight : 0;
    const pathIds = (r._path || []).slice(1);
    const labels = pathIds.map(pid => {
      const pf = db.formulations.find(x => x.id === pid);
      return pf ? (pf.name || pf.uid || pid) : pid;
    });
    cur.sources.push({ labels, role: r.role || '' });
    byIng.set(r.ingredientId, cur);
  });
  const consolidated = [...byIng.entries()].map(([ingId, info]) => {
    const ing = db.ingredients.find(i => i.id === ingId);
    return { ing, ingId, weight: info.weight, sources: info.sources };
  }).sort((a, b) => b.weight - a.weight);

  // Apply user-driven sort if they clicked a header; otherwise fall through
  // with the default weight-desc order above. Keys match the data-col values
  // wired into the headers below.
  const _flatSortKeys = (typeof getSortState === 'function') ? getSortState('flatComposition') : [];
  const sortedRows = _flatSortKeys.length && typeof sortData === 'function'
    ? sortData(consolidated, 'flatComposition', (r, col) => {
        switch (col) {
          case 'ingredient': return r.ing ? r.ing.name : r.ingId;
          case 'weight':     return r.weight;
          case 'role':       return r.sources.reduce((a, s) => a || s.role, '');
          case 'source':     return (r.sources[0]?.labels || []).join(' <span class="fl-tri fl-tri-right"></span> ');
          default:           return '';
        }
      })
    : consolidated;

  const rowsHtml = sortedRows.map(r => {
    const wtPct = r.weight * 100;
    const wtCell = `${(+wtPct.toFixed(2)).toString()} %`;
    const sources = r.sources;
    const firstPath = sources[0]?.labels || [];
    const firstLabel = firstPath.length ? `via ${firstPath.map(l => esc(l)).join(' <span class="fl-tri fl-tri-right"></span> ')}` : '<span style="color:var(--text-muted)">(direct)</span>';
    const extraN = sources.length - 1;
    const tooltipLines = sources.map(s => s.labels.length ? 'via ' + s.labels.join(' <span class="fl-tri fl-tri-right"></span> ') : '(direct)').join('\n');
    const sourceCell = extraN > 0
      ? `${firstLabel} <span style="color:var(--text-muted);font-size:11px;cursor:help" title="${esc(tooltipLines)}">+ ${extraN} more</span>`
      : firstLabel;
    const role = sources.reduce((acc, s) => acc || s.role, '') || '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
    const nameCell = r.ing
      ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('ingredient-detail','${r.ing.id}')">${esc(r.ing.name)}</a>`
      : `<span style="color:var(--text-muted)">${esc(r.ingId)} (missing)</span>`;
    return `<tr>
      <td data-col="ingredient">${nameCell}</td>
      <td data-col="weight" class="num">${wtCell}</td>
      <td data-col="role" style="color:var(--text-muted)">${role}</td>
      <td data-col="source">${sourceCell}</td>
    </tr>`;
  }).join('');

  let warningHtml = '';
  if (flat.unresolved.length) {
    const reasonLabel = {
      'deleted-subformula':              (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.object.2d84a8dfe7", { defaultValue: "Sub-formula deleted" }) : ('Sub-formula deleted')),
      'no-density':                      (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.object.648c070ce6", { defaultValue: "Ingredient density missing" }) : ('Ingredient density missing')),
      'no-subformula-density':           (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.object.d28de91d6d", { defaultValue: "Sub-formula density unresolvable" }) : ('Sub-formula density unresolvable')),
      'cycle':                           (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.object.f9be9ee6da", { defaultValue: "Cycle detected" }) : ('Cycle detected')),
      'depth-limit':                     (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.object.a42a875543", { defaultValue: "Nesting depth limit reached" }) : ('Nesting depth limit reached')),
      'subformula-vol-not-yet-supported':(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.object.6c64df8065", { defaultValue: "Sub-formula volume unsupported (legacy data)" }) : ('Sub-formula volume unsupported (legacy data)')),
      'bad-amount':                      (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.object.c120011eca", { defaultValue: "Amount can’t be used" }) : ('Amount can’t be used')),
    };
    const groups = new Map();
    flat.unresolved.forEach(u => {
      const lbl = reasonLabel[u.reason] || u.reason;
      groups.set(lbl, (groups.get(lbl) || 0) + 1);
    });
    const items = [...groups.entries()].map(([lbl, n]) => `<li>${esc(lbl)} (${n})</li>`).join('');
    warningHtml = `<div style="margin:0 0 12px 0;padding:8px 12px;background:var(--dk-yellow-bg2, #fef9c3);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:12px;color:var(--dk-amber-fg, #78350f)">
      <strong>${flat.unresolved.length}</strong> rollup issue${flat.unresolved.length === 1 ? '' : 's'} — some leaves are missing or incomplete:
      <ul style="margin:6px 0 0 18px;padding:0">${items}</ul>
    </div>`;
  }

  const totalWt = consolidated.reduce((a, r) => a + r.weight, 0);

  // Header cells: use thSort so they get the sort-arrow indicator + onclick
  // wiring that the rest of the app uses. Fall back to a plain <th> if the
  // sorting module isn't loaded (defensive). The shared header styling stays
  // identical via extraStyle.
  const _thFlat = (typeof thSort === 'function') ? thSort : (v, c, l, s) => `<th data-col="${c}" style="${s||''}">${l}</th>`;
  // The app's own table header (Jun, 26 Dec); only the number's side is set here.
  const _hdrStyleL = '';
  const _hdrStyleR = 'text-align:right';

  return `${warningHtml}
    <div class="table-wrap" style="overflow-x:auto">
      <table id="flat-comp-table" class="resizable-cols fl-band" style="width:100%">
        <thead><tr>
          ${_thFlat('flatComposition', 'ingredient', 'Ingredient',    _hdrStyleL)}
          ${_thFlat('flatComposition', 'weight',     'Effective wt%', _hdrStyleR)}
          ${_thFlat('flatComposition', 'role',       'Role',          _hdrStyleL)}
          ${_thFlat('flatComposition', 'source',     'Source',        _hdrStyleL)}
        </tr></thead>
        <tbody>${rowsHtml}</tbody>
        <tfoot><tr style="border-top:2px solid var(--border);background:var(--dk-subtle, #f8fafc);font-weight:600">
          <td>Total</td>
          <td style="font-variant-numeric:tabular-nums;text-align:right">${(+(totalWt * 100).toFixed(2)).toString()} %</td>
          <td colspan="2" style="font-size:11px;color:var(--text-muted);font-weight:400">${consolidated.length} unique ingredient${consolidated.length === 1 ? '' : 's'} · ${flat.rows.length} leaf${flat.rows.length === 1 ? '' : 's'}${flat.rows.length > consolidated.length ? ' (consolidated)' : ''}</td>
        </tr></tfoot>
      </table>
    </div>`;
}

// Apply persisted column widths + wire up drag-handles for the flattened
// composition table. Mirrors _setupCompTableResize for the main comp-table.
// Idempotent — checks for the table's presence first, since the flat view
// is only mounted when the user toggles "Show flattened" and only when the
// formula has at least one sub-formula.
const _FLAT_COMP_DEFAULT_WIDTHS = { ingredient: 260, weight: 120, role: 140, source: 220 };
function _setupFlatCompTableResize() {
  const table = document.getElementById('flat-comp-table');
  if (!table || typeof enableColResize !== 'function') return;
  if (typeof getColConfig === 'function') {
    const cfg = getColConfig('flatComposition');
    cfg.widths = cfg.widths || {};
    // Seed unset columns with a default so the fixed-layout table has an
    // authoritative width for each; user-resized widths win. Apply via the
    // shared _renderColWidths <style> (not inline th styles) so the resize
    // handle's live updates aren't overridden by a higher-priority inline width.
    table.querySelectorAll('thead th[data-col]').forEach(th => {
      const col = th.dataset.col;
      if (cfg.widths[col] == null && _FLAT_COMP_DEFAULT_WIDTHS[col] != null) cfg.widths[col] = _FLAT_COMP_DEFAULT_WIDTHS[col];
    });
    if (typeof _renderColWidths === 'function') _renderColWidths(table, 'flatComposition');
  }
  enableColResize(table, 'flatComposition');
}

// Register the flattened-table, Samples, and Test Performance sub-tables
// with the sort engine so header clicks re-render this formulation-detail
// view. _withScrollPreserved in sorting.js keeps the user's scroll
// position; the post-render rAF below re-applies stored widths + re-wires
// drag handles on the fresh DOM.
if (typeof _SORT_RENDER_MAP !== 'undefined') {
  const _rerenderFormDetail = () => {
    if (typeof currentView !== 'undefined' && currentView === 'formulation-detail'
        && typeof _currentParams !== 'undefined' && _currentParams) {
      renderFormulationDetail(_currentParams);
    }
  };
  _SORT_RENDER_MAP.flatComposition = _rerenderFormDetail;
  _SORT_RENDER_MAP.formSamples     = _rerenderFormDetail;
  _SORT_RENDER_MAP.formPerformance = _rerenderFormDetail;
}

// How many rows a long table shows before it starts scrolling.
const FORM_TABLE_ROW_CAP = 8;
// The composition gets more room (Jun, 23 Nov: a 13-row formula scrolled inside an 8-row box with its Total out of
// sight; "pricing table can be pushed further down"). Up to 20 rows show in full, the Total with them; a longer one
// still scrolls in place so Pricing & Margin stays reachable. The Procedure keeps 8: its steps are much taller.
const COMP_TABLE_ROW_CAP = 20;

// Cap a table's wrapper at N rows. Measured rather than computed from a row
// height: rows vary (a wrapped ingredient name or a two-line role chip makes
// one taller), so a fixed px cap would slice through the middle of a row.
// The element must be VISIBLE when this runs — a display:none tab measures 0 —
// which is why switchFormTab re-applies it as each panel is revealed.
function _capTableAtRows(wrapEl, n) {
  if (!wrapEl) return;
  const table = wrapEl.querySelector('table');
  const body = table && table.tBodies[0];
  if (!body) return;
  const rows = [...body.rows];
  // Nothing to cap — leave the table at its natural height so a short one
  // doesn't gain a scrollbar or a sticky header it has no use for.
  if (rows.length <= n) { wrapEl.style.maxHeight = ''; wrapEl.classList.remove('fl-rowcap'); return; }
  const headH = table.tHead ? table.tHead.getBoundingClientRect().height : 0;
  const firstTop = rows[0].getBoundingClientRect().top;
  const cutTop = rows[n].getBoundingClientRect().top;   // top of the first row past the cap
  if (!(cutTop > firstTop)) return;                      // not laid out yet
  wrapEl.classList.add('fl-rowcap');
  wrapEl.style.maxHeight = Math.round(headH + (cutTop - firstTop)) + 'px';
}

// Same cap for a container whose "rows" are elements, not <tr>s — the Procedure
// is a drag-reorderable list of step cards, not a table. Steps vary in height a
// lot more than table rows do (chips, notes, equipment), so measuring matters
// here even more than it does above.
function _capListAtRows(listEl, n) {
  if (!listEl) return;
  const items = [...listEl.children];
  if (items.length <= n) { listEl.style.maxHeight = ''; listEl.classList.remove('fl-rowcap'); return; }
  const firstTop = items[0].getBoundingClientRect().top;
  const cutTop = items[n].getBoundingClientRect().top;
  if (!(cutTop > firstTop)) return;
  listEl.classList.add('fl-rowcap');
  listEl.style.maxHeight = Math.round(cutTop - firstTop) + 'px';
}

// Re-apply the caps for whichever panel is on screen.
function _applyFormTableCaps() {
  const comp = document.getElementById('tab-composition');
  if (comp && comp.style.display !== 'none') {
    comp.querySelectorAll('.table-wrap').forEach(w => _capTableAtRows(w, COMP_TABLE_ROW_CAP));
  }
  const steps = document.getElementById('tab-steps');
  if (steps && steps.style.display !== 'none') {
    _capListAtRows(document.getElementById('steps-list'), FORM_TABLE_ROW_CAP);
  }
}

function switchFormTab(tab) {
  // Old persisted state may still name a tab that no longer exists — 'notebook'
  // from when it was one, and 'pricing', which now sits inside Composition
  // beside the cost column that feeds it. Both fall through to Overview.
  const tabs = ['overview','composition','steps','params','properties','safety','label','fragrance','stock','documents','packages','versions','history'];
  if (!tabs.includes(tab) || ((tab === 'packages' || tab === 'label' || tab === 'fragrance') && !document.getElementById('tab-' + tab))) tab = 'overview';
  _activeFormTab = tab;
  // By name, not position: the Packages tab shows only on Team, and the order may change again.
  document.querySelectorAll('#form-tabs .tab').forEach(el => {
    el.classList.toggle('active', el.dataset.tab === tab);
  });
  tabs.forEach(t => {
    const el = document.getElementById('tab-' + t);
    if (el) el.style.display = t === tab ? '' : 'none';
  });
  // Now that the panel is visible it can be measured — see _capTableAtRows.
  _applyFormTableCaps();
  // The composition table is drawn while its tab is hidden when the formula opens on another tab: the column fit
  // measured nothing and left the browser's split (Cost 309 px, Ingredient cut, a sideways scroll). Fit it now (25l).
  if (tab === 'composition') _compRefit();
  if (typeof flRecordTabOpened === 'function') flRecordTabOpened('tab-' + tab);
  // Packages live on the server only (3B): read them each time the tab opens.
  // The Label tab reads the sell price and the ingredient costs: redraw it on the way in, so a price set on Composition shows (11h).
  if (tab === 'label' && typeof flNlRepaint === 'function') flNlRepaint();
  if (tab === 'fragrance' && typeof flFrRepaint === 'function') flFrRepaint();
  if (tab === 'packages' && typeof _flPkgRefreshTab === 'function') { const b = document.getElementById('fl-pkg-list'); if (b) _flPkgRefreshTab(b.dataset.formula); }
}

// One-line summary that sits between the meta card and the tab bar so the
// formula's key computed numbers (cost, ingredient count, sub-formula count,
// latest version) stay visible regardless of which tab is active.
function _formulaSummaryBarHtml(f) {
  const ccy   = (typeof getDisplayCurrency === 'function' && getDisplayCurrency()) || f.costCurrency || 'USD';
  const basis = flCostBasisFor(f);
  // Priced in the basis the strip LABELS (dogfood 25 Dec: a paint set to litres read "$1.33 / L", the per-kg
  // number under an L label). computeFormulationCost falls back to the formula's own saved basis, which is
  // not the one this viewer picked.
  const cost  = (typeof computeFormulationCost === 'function') ? computeFormulationCost(f, ccy, basis) : null;
  // Parts Not mixed in are priced per piece, not per kg (Jun, 5 Dec: "$2.43 / kg" on a recipe with a $3,200 part per
  // piece). Say the mix, and give the piece.
  const _parts = cost && cost.countedPerPiece > 0;
  const _piece = _parts && typeof _pricingCostPer === 'function' ? _pricingCostPer(f, 'each', ccy).cost : null;
  // A per-piece cost read at a fill the recipe no longer makes says so here, not only in the Pricing card (dogfood 6 Dec:
  // a duplicated 8 oz candle doubled to 16 oz showed $3.21 / piece at the old 226.8 g fill; at 453.6 g it is $4.95).
  const _stale = _piece > 0 && typeof _pricingFillMismatchHtml === 'function' && _pricingFillMismatchHtml(f) ? _pricingFill(f) : null;
  const _rg = _stale ? _pricingRecipeOnePiece(f) : null;
  const _staleHtml = _stale && _rg ? ` <span class="fl-fill-stale" style="color:var(--dk-amber-fg, #92400e);font-weight:400;font-size:11px"><span class="fl-warn" aria-hidden="true"></span> at a ${esc(String(_stale.value))} ${esc(_stale.unit)} fill; the recipe makes ${_rg >= 1000 ? +(_rg / 1000).toFixed(3) + ' kg' : +_rg.toFixed(1) + ' g'}</span>` : '';
  const costStr = cost && cost.nonePriced ? 'no prices yet'
    : cost && cost.basisOk && cost.perBasis != null
    ? `${formatMoney(cost.perBasis, ccy)} / ${basis}${_parts ? ' of mix' : ''}${_piece > 0 ? ` · ${formatMoney(_piece, ccy)} / piece` : ''}`
    : '—';
  const ingredientCount = (f.composition || []).filter(c => c.ingredientId).length;
  const subCount        = (f.composition || []).filter(c => c.formulationId).length;
  const versionCount    = (typeof getFormulaVersions === 'function') ? getFormulaVersions(f.id).length : 0;
  const missing         = cost?.missing?.length || 0;
  const pinnedChips     = (typeof _tpPinnedChipsHtml === 'function') ? _tpPinnedChipsHtml('formulation', f) : '';
  return `
    <div class="fm-cost-strip" style="display:flex;flex-wrap:wrap;gap:18px;align-items:baseline;padding:10px 14px;margin-bottom:14px;border:1px solid var(--border);border-radius:8px;font-size:12.5px">
      <div class="fl-cost"><span style="color:var(--text-muted);font-size:11px;text-transform:uppercase;letter-spacing:0.04em;margin-right:6px">Cost</span>${missing && typeof switchFormTab === 'function'
        ? `<a href="#" class="fm-cost-go" style="color:var(--primary);font-weight:600" onclick="switchFormTab('composition');return false">${costStr}</a>`   // blue meant a link, and wasn't one (dogfood 11 Dec)
        : `<strong style="color:var(--primary)">${costStr}</strong>`}${_staleHtml}${missing ? ` <span style="color:var(--dk-amber-fg, #d97706);font-size:10.5px" title="${missing} row(s) unpriced"><span class="fl-warn" aria-hidden="true"></span> ${missing}</span>` : ''}</div>
      <div><span style="color:var(--text-muted);font-size:11px;text-transform:uppercase;letter-spacing:0.04em;margin-right:6px">Ingredients</span><strong>${ingredientCount}</strong></div>
      ${_fmRxStripHtml(f)}
      ${subCount ? `<div><span style="color:var(--text-muted);font-size:11px;text-transform:uppercase;letter-spacing:0.04em;margin-right:6px">Sub-formulas</span><strong>${subCount}</strong></div>` : ''}
      <div title="Saved versions: every save is kept in the Versions tab${f.version ? ` · your label: ${esc(f.version)}` : ''}"><span style="color:var(--text-muted);font-size:11px;text-transform:uppercase;letter-spacing:0.04em;margin-right:6px">History</span><strong>v${versionCount || 1}</strong></div>
    </div>
    ${pinnedChips ? `<div style="margin:-6px 0 14px">${pinnedChips}</div>` : ''}
  `;
}

// The reacting pair on the Overview (DF-1215b E8): the index, or a soap's superfat, beside cost. Colored only against
// the formula's own target (no target, no color), and red for lye excess. A click opens the Composition strip.
function _fmRxStripHtml(f) {
  if (typeof flRxBalance !== 'function') return '';
  let list;
  try { list = flRxBalance(f.composition || []); } catch (_) { return ''; }
  if (!Array.isArray(list) || !list.length || list[0].index == null) return '';
  const x = list[0], pair = (typeof FL_RX_PAIRS !== 'undefined' ? FL_RX_PAIRS : []).find(p => p.key === x.pair);
  const soap = x.superfat != null;
  const v = soap ? x.superfat : x.index;
  const band = !soap && typeof flRxBand === 'function' && typeof flRxTarget === 'function' ? flRxBand(x.index, flRxTarget(f, x.pair)) : '';
  const color = x.lyeExcess ? 'var(--danger)' : band === 'off' ? 'var(--dk-amber-fg, #b45309)' : 'inherit';
  const label = soap ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.a826e3411d", { defaultValue: "Superfat" }) : ('Superfat')) : (pair && pair.label) || x.label;
  const txt = `${(+v).toFixed(1)}${soap || (pair && pair.unit) ? '%' : ''}`;
  return `<div><span style="color:var(--text-muted);font-size:11px;text-transform:uppercase;letter-spacing:0.04em;margin-right:6px">${esc(label)}</span>${typeof switchFormTab === 'function'
    ? `<a href="#" style="color:${color};font-weight:600;text-decoration:none" onclick="switchFormTab('composition');return false">${txt}</a>` : `<strong style="color:${color}">${txt}</strong>`}${x.lyeExcess ? ' <span style="color:var(--danger);font-size:11px">lye excess</span>' : ''}</div>`;
}

// ============================================================
// FORMULA SAFETY SUMMARY — aggregated ingredient hazard profile
// ============================================================
// Rolls up the GHS safety data of every leaf ingredient (sub-formulas
// flattened) into a single hazard view: union of pictograms, the most
// severe signal word, consolidated H/P codes (with which ingredients
// contribute each), a coverage-gap flag, and a per-ingredient table.
//
// IMPORTANT: this is a constituent-hazard summary, NOT a regulatory
// mixture classification (which depends on concentrations + thresholds).
// The disclaimer is rendered prominently at the top.
function renderFormulaSafetyHtml(f) {
  const flat = (typeof _flattenComposition === 'function')
    ? _flattenComposition(f)
    : { rows: (f.composition || []).filter(c => c.ingredientId).map(c => ({ ingredientId: c.ingredientId, _weight: 0 })), unresolved: [] };

  // Distinct leaf ingredients, weight summed across any duplicate paths.
  const byIng = new Map();
  flat.rows.forEach(r => {
    if (!r.ingredientId) return;
    byIng.set(r.ingredientId, (byIng.get(r.ingredientId) || 0) + (r._weight || 0));
  });
  const ingList = [...byIng.entries()]
    .map(([id, weight]) => ({ ing: db.ingredients.find(i => i.id === id), weight }))
    .filter(x => x.ing)
    .sort((a, b) => b.weight - a.weight);

  const card = inner => `<div class="card" style="margin-bottom:16px"><div class="card-body">${inner}</div></div>`;
  if (!ingList.length) {
    return card(`<div style="text-align:center;color:var(--text-muted);padding:24px">No resolvable ingredients in this formula yet.</div>`);
  }

  const G = (typeof GHS_PICTOGRAMS !== 'undefined') ? GHS_PICTOGRAMS : {};
  const sigRank = w => w === 'Danger' ? 2 : w === 'Warning' ? 1 : 0;
  const picto = new Map();   // key -> Set(names)
  const hMap  = new Map();   // code -> { desc, names:Set }
  const pMap  = new Map();   // code -> { desc, names:Set }
  let topSignal = '';
  const missing = [], foodNone = [];

  ingList.forEach(({ ing }) => {
    const s = ing.safety || {};
    const hasAny = (s.pictograms || []).length || (s.hazardStatements || []).length || s.signalWord;
    if (!hasAny) { (_fmIsFoodIng(ing) ? foodNone : missing).push(ing.name); return; }
    const sw = (typeof ghsSignalWordOf === 'function' ? ghsSignalWordOf(s) : s.signalWord);
    if (sigRank(sw) > sigRank(topSignal)) topSignal = sw;
    (s.pictograms || []).forEach(k => { if (!picto.has(k)) picto.set(k, new Set()); picto.get(k).add(ing.name); });
    (s.hazardStatements || []).forEach(c => {
      if (!hMap.has(c)) hMap.set(c, { desc: (s.hazardDescriptions || {})[c] || '', names: new Set() });
      else if (!hMap.get(c).desc && (s.hazardDescriptions || {})[c]) hMap.get(c).desc = (s.hazardDescriptions || {})[c];
      hMap.get(c).names.add(ing.name);
    });
    (s.precautionaryStatements || []).forEach(c => {
      if (!pMap.has(c)) pMap.set(c, { desc: (s.precautionaryDescriptions || {})[c] || '', names: new Set() });
      pMap.get(c).names.add(ing.name);
    });
  });

  const pictoBtn = (typeof ghsPictogramHtml === 'function') ? ghsPictogramHtml : () => '';
  const pictoHtml = picto.size
    ? `<div style="display:flex;flex-wrap:wrap;gap:14px;margin-top:6px">${[...picto.entries()].map(([k, names]) => {
        const label = G[k]?.label || k;
        const t = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.aeaec089a2", { defaultValue: "{{p0}} From {{p1}} ingredient(s): {{p2}}", p0: label, p1: names.size, p2: [...names].join(', ') }) : (`${label}\nFrom ${names.size} ingredient(s): ${[...names].join(', ')}`));
        return `<div title="${esc(t)}" style="text-align:center">${pictoBtn(k, { size: 44, withLabel: true })}<div style="font-size:10px;color:var(--text-muted);margin-top:2px">${names.size} ingr.</div></div>`;
      }).join('')}</div>`
    : `<div style="font-size:13px;color:var(--text-muted);font-style:italic;margin-top:6px">No GHS pictograms across ingredients.</div>`;

  const codeBlock = (map, color) => map.size
    ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">${[...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([c, info]) => {
        const t = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.7bf1013cf8", { defaultValue: "{{p0}}{{p1}} From: {{p2}}", p0: c, p1: info.desc ? ': ' + info.desc : '', p2: [...info.names].join(', ') }) : (`${c}${info.desc ? ': ' + info.desc : ''}\nFrom: ${[...info.names].join(', ')}`));
        return `<span class="ghs-code-pill" style="border-color:${color};color:${color}" title="${esc(t)}">${esc(c)} <span style="opacity:.55">×${info.names.size}</span></span>`;
      }).join('')}</div>`
    : `<div style="font-size:12px;color:var(--text-muted);font-style:italic;margin-top:6px">None across ingredients.</div>`;

  const signalBadge = topSignal
    ? `<span class="badge ${topSignal === 'Danger' ? 'badge-red' : 'badge-amber'}" style="font-size:13px">${esc(topSignal)}</span>`
    : `<span style="color:var(--text-muted);font-style:italic">No signal word on file</span>`;

  const gapHtml = missing.length
    ? `<div style="margin-top:14px;font-size:12.5px;color:var(--dk-amber-fg, #b45309);background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;padding:8px 10px;line-height:1.5"><span class="fl-warn" aria-hidden="true"></span> <strong>${missing.length} of ${ingList.length}</strong> ingredient(s) have no safety data — this summary is incomplete:<br>${esc(missing.join(', '))}<br><span style="color:var(--text-muted)">Add data via each ingredient's Safety tab <span class="fl-ar fl-ar-e"></span> “Lookup safety (PubChem)”.</span></div>`
    : foodNone.length ? '' : `<div style="margin-top:14px;font-size:12px;color:var(--dk-green-fg, #15803d)">✓ All ${ingList.length} ingredient(s) have safety data on file.</div>`;
  // Food ingredients (flour, butter) carry no GHS hazards: not a gap to fill from PubChem (dogfood 12 Dec, the cookie).
  const foodHtml = foodNone.length ? `<div style="margin-top:${missing.length ? 8 : 14}px;font-size:12px;color:var(--text-muted)">No hazards on file for ${foodNone.length === ingList.length ? 'these' : foodNone.length} food ingredient${foodNone.length === 1 ? '' : 's'}${foodNone.length === ingList.length ? '' : `: ${esc(foodNone.join(', '))}`}. Foods usually have none.</div>` : '';

  const unresolvedNote = flat.unresolved?.length
    ? `<div style="font-size:11px;color:var(--text-muted);margin-top:6px">Note: ${flat.unresolved.length} nested reference(s) could not be resolved (deleted sub-formula, cycle, or depth limit).</div>`
    : '';

  const labelStyle = 'font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600';

  const profileCard = card(`
    <div style="font-size:12px;color:var(--dk-amber-fg, #92400e);background:var(--dk-amber-bg, #fffbeb);border:1px solid #f59e0b;border-radius:6px;padding:10px 12px;margin-bottom:16px;line-height:1.5">
      <strong><span class="fl-warn" aria-hidden="true"></span> Constituent-hazard summary — not a mixture classification.</strong>
      This rolls up the GHS data of the individual ingredients. A finished mixture's actual
      classification depends on component concentrations and regulatory thresholds, and can differ.
      Use this as a handling aid, not as a substitute for a mixture SDS.
    </div>
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:16px">
      <div style="${labelStyle}">Most severe signal word</div>${signalBadge}
      ${typeof flGhsLabel === 'function' ? `<button class="btn btn-primary btn-sm fl-ghs-btn" style="margin-left:auto" onclick="flGhsLabel('${f.id}')">GHS label</button>` : ''}
    </div>
    <div style="margin-bottom:16px">
      <div style="${labelStyle}">GHS Pictograms (combined)</div>${pictoHtml}
    </div>
    <div style="margin-bottom:16px">
      <div style="${labelStyle}">Hazard Statements (H-codes)</div>${codeBlock(hMap, 'var(--dk-red-fg, var(--danger))')}
    </div>
    <div>
      <div style="${labelStyle}">Precautionary Statements (P-codes)</div>${codeBlock(pMap, 'var(--dk-blue-fg, var(--primary))')}
    </div>
    ${gapHtml}${foodHtml}
    ${unresolvedNote}
  `);

  const rows = ingList.map(({ ing, weight }) => {
    const s = ing.safety || {};
    const pics = (s.pictograms || []).length
      ? (s.pictograms || []).map(k => pictoBtn(k, { size: 20, withLabel: false })).join(' ')
      : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
    const hcodes = (s.hazardStatements || []).length
      ? (s.hazardStatements || []).map(c => `<span class="ghs-code-pill" style="border-color:var(--danger);color:var(--dk-red-fg, var(--danger))" title="${esc((typeof ghsDescribe === 'function' ? ghsDescribe(c, s.hazardDescriptions) : (s.hazardDescriptions || {})[c]) || '')}">${esc(c)}</span>`).join(' ')
      : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
    const sw = typeof ghsSignalWordOf === 'function' ? ghsSignalWordOf(s) : s.signalWord;
    const sig = sw
      ? `<span class="badge ${sw === 'Danger' ? 'badge-red' : 'badge-amber'}">${esc(sw)}</span>`
      : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
    return `<tr>
      <td><a style="color:var(--primary);cursor:pointer" onclick="navigate('ingredient-detail','${ing.id}')" data-ing-popover-id="${ing.id}">${esc(ing.name)}</a></td>
      <td class="num" data-sort="${weight}">${weight > 0 ? _fmPctTxt(weight) + '%' : '—'}</td>
      <td data-sort="${sw === 'Danger' ? 0 : sw ? 1 : 2}">${sig}</td>
      <td><div style="display:flex;gap:3px;flex-wrap:wrap;align-items:center">${pics}</div></td>
      <td><div style="display:flex;gap:3px;flex-wrap:wrap">${hcodes}</div></td>
    </tr>`;
  }).join('');

  const breakdownCard = `<div class="card" style="margin-bottom:16px">
    <div class="card-header"><h2>By Ingredient (${ingList.length})</h2></div>
    <div class="table-wrap">
      <table data-std="safetyIng">
        <thead><tr><th>Ingredient</th><th class="num">wt %</th><th>Signal</th><th>Pictograms</th><th>H-codes</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  </div>`;

  return profileCard + breakdownCard;
}

// ============================================================
// FORMULA TEST PERFORMANCE — feedback loop from samples + tests
// ============================================================
// "How is this recipe performing in the lab?" rolled up from every
// test result on every sample tied to this formulation. Closes the
// loop between formulation work and test data — instead of navigating
// to Test Reports and filtering, the answer is right there on the
// formulation detail page.

// Aggregate test data for one formulation. Returns:
//   { sampleCount, testCount, paramCount, monthsSpan,
//     paramSummaries: [{ name, n, latest, drift, values, passCount, failCount, unit, spec, pf }],
//     highlights:     [{ severity: 'high'|'med', text }],
//     hasData:        bool }
// Shared Test Performance rollup, used by the formula, sample and batch cards
// (all three render rows with _formulaPerfRowHtml, so they must agree on what a
// point means). `entries` = one item per numeric reading:
//   { test, m, date (ms), value, reduced?, redLabel?, pf, spec }
// Returns one row per parameter × CONDITION. A row's timepoint is one DATE:
// every reading on it is averaged (mean ± SD, consensus pass/fail), so two
// samples measured the same day are one point, not a zigzag, and "Latest" is
// that date, not whichever sample sorted last. Conditions stay separate series
// (ambient vs accelerated), matching the Stability view.
// Test Performance rows for what has no number (13r): ranked scales, text
// results, and distributions with no D50 bin. The numeric rollup dropped them,
// so a formula tested only for Appearance showed an empty table. One row per
// parameter × run condition, one point per test DATE: several readings on a
// date → the lower-median grade (ordinal) / the most frequent text, a tie to a
// failing one; the date fails if any reading fails. A ranked row's sparkline is
// its grades' places on the scale. Kept apart from paramSummaries, whose
// readers (Needs Attention, drift alerts) expect numbers.
function _perfGradedSummaries(entries) {
  entries = typeof _perfDropRetested === 'function' ? _perfDropRetested(entries) : entries;
  const by = new Map();
  (entries || []).forEach(e => {
    if (!e || !e.m || Number.isFinite(e.value)) return;
    const type = flMeasType(e.m);
    const isBins = type === 'distribution' && Array.isArray(e.m.bins) && e.m.bins.length;
    if (type !== 'ordinal' && type !== 'categorical' && !isBins) return;
    const label = isBins ? e.m.bins.map(b => `${b.label} ${b.value}`).join(' · ') : String(e.m.value == null ? '' : e.m.value).trim();
    if (!label) return;
    const name = (e.m.parameter || '').trim(); if (!name) return;
    // A reading with no conditions of its own takes its sample's storage condition, so a 40 °C pull is its own row and
    // never the release row's Latest (STAB-VS-RELEASE-1211).
    const cond = (typeof _condSummary === 'function' ? _condSummary(e.m) : '')
      || (e.test && typeof flStorageCondLabel === 'function' && typeof db !== 'undefined' ? flStorageCondLabel((db.samples || []).find(x => x && x.id === e.test.sampleId)) : '') || '';
    const key = name + '\u0000' + cond;
    if (!by.has(key)) by.set(key, { name, cond, kind: isBins ? 'bins' : type, rows: [] });
    const r = flMeasNum(e.m, { ordinal: 'rank' }).value;
    by.get(key).rows.push({ ...e, label, rank: Number.isFinite(r) ? r : null });
  });
  const out = [];
  by.forEach(({ name, cond, kind, rows }) => {
    rows.sort((a, b) => a.date - b.date);
    const days = new Map();
    rows.forEach(r => { if (!days.has(r.date)) days.set(r.date, []); days.get(r.date).push(r); });
    const points = [...days.values()].map(g => {
      let pick;
      if (kind === 'ordinal') { const rk = g.filter(r => r.rank != null).sort((a, b) => a.rank - b.rank); pick = rk.length ? rk[Math.floor((rk.length - 1) / 2)] : g[g.length - 1]; }
      else if (kind === 'categorical') { const k = r => r.label.toLowerCase(); const cnt = new Map(); g.forEach(r => cnt.set(k(r), (cnt.get(k(r)) || 0) + 1)); const top = Math.max(...cnt.values()); const tied = g.filter(r => cnt.get(k(r)) === top); pick = tied.find(r => r.pf === 'fail') || tied[0]; }
      else pick = g[g.length - 1];
      const pf = g.some(r => r.pf === 'fail') ? 'fail' : g.some(r => r.pf === 'pass') ? 'pass' : g[0].pf;
      return { date: g[0].date, label: pick.label, rank: pick.rank, pf, repCount: g.length, readings: g.map(r => r.label), m: pick.m, test: pick.test, spec: pick.spec };
    });
    const latest = points[points.length - 1];
    const ranks = kind === 'ordinal' ? points.map(p => p.rank).filter(v => v != null) : [];
    out.push({
      name, cond, graded: true, kind, parameterId: (latest.m && latest.m.parameterId) || '',
      n: points.length, readingCount: rows.length,
      latest: { date: latest.date, value: NaN, label: latest.label, rank: latest.rank, repCount: latest.repCount, readings: latest.readings, m: latest.m, test: latest.test, sd: 0 },
      values: ranks.length === points.length ? ranks : [],
      drift: ranks.length >= 2 ? Math.sign(ranks[ranks.length - 1] - ranks[ranks.length - 2]) : 0,
      pf: latest.pf, spec: latest.spec || null, unit: '', reduced: false,
      passCount: points.filter(p => p.pf === 'pass').length, failCount: points.filter(p => p.pf === 'fail').length,
    });
  });
  return out;
}

// Test Performance rows in the shared order (13r): type groups — numbers,
// curves, distributions, ranked scales, text — the test panel's order within a
// group, a parameter's no-condition row first, then its conditions. The cards
// were A–Z.
function _perfOrder(list) {
  const pairs = (list || []).filter(p => p && p.latest && p.latest.m).map(p => ({ m: p.latest.m, t: p.latest.test || null }));
  const order = (typeof flParamGroupsOf === 'function') ? flParamGroupsOf(pairs).flatMap(g => g.params) : [];
  const oi = (n) => { const i = order.indexOf(String(n || '').trim()); return i < 0 ? 1e6 : i; };
  return (list || []).slice().sort((a, b) => (oi(a.name) - oi(b.name)) || String(a.name).localeCompare(String(b.name))
    || ((a.cond ? 1 : 0) - (b.cond ? 1 : 0)) || String(a.cond || '').localeCompare(String(b.cond || '')));
}

// A reading a linked retest repeated (retestOf, 21p) is replaced by it, not averaged with it (Jun, 29 Nov: KU 112 and
// its retest showed as one point, 111.5 ± 0.7). The first report keeps its value; its page says "Retested in …".
function _perfDropRetested(entries) {
  const done = new Set();
  if (typeof db === 'undefined' || !db) return entries || [];
  (db.testResults || []).forEach(t => { if (t && t.retestOf && !t._trashed) (t.measurements || []).forEach(m => { if (m) done.add(t.retestOf + '|' + (m.parameterId || String(m.parameter || '').trim())); }); });
  if (!done.size) return entries || [];
  return (entries || []).filter(e => !(e && e.test && e.m && done.has(e.test.id + '|' + (e.m.parameterId || String(e.m.parameter || '').trim()))));
}
function _perfParamSummaries(entries) {
  entries = typeof _perfDropRetested === 'function' ? _perfDropRetested(entries) : entries;
  // A sample by id, indexed during a draw (12a): a scan of every sample per
  // reading made this the Dashboard's top self-time at 20k records.
  const _sampleOf = (id) => (typeof getSample === 'function') ? getSample(id) : (db.samples || []).find(x => x.id === id);
  const byKey = new Map();
  (entries || []).forEach(e => {
    if (!e || !Number.isFinite(e.value)) return;
    const name = (e.m && (e.m.parameter || '').trim()) || e.name || '';
    if (!name) return;
    // A reading with no conditions of its own takes its sample's storage condition, so a 40 °C pull is its own row and
    // never the release row's Latest (STAB-VS-RELEASE-1211).
    const cond = (typeof _condSummary === 'function' ? _condSummary(e.m) : '')
      || (e.test && typeof flStorageCondLabel === 'function' && typeof db !== 'undefined' ? flStorageCondLabel((db.samples || []).find(x => x && x.id === e.test.sampleId)) : '') || '';
    const key = name + '\u0000' + cond;
    if (!byKey.has(key)) byKey.set(key, { name, cond, rows: [] });
    byKey.get(key).rows.push(e);
  });
  const out = [];
  byKey.forEach(({ name, cond, rows }) => {
    rows.sort((x, y) => x.date - y.date);
    const _tp = new Map(); const _order = [];
    rows.forEach(r => { const k = r.date; if (!_tp.has(k)) { _tp.set(k, []); _order.push(k); } _tp.get(k).push(r); });
    // Same-day readings average only under one spec (Jun, 30 Nov: SAMP-0174 pH 8.4 on Cleaner QC and 8.6 on Floor
    // Polish QC read 8.5 "Fail" against the first report's 5.5–7.5). When a day's reports judge the parameter against
    // different specs (different panels), the day's later report stands, as a retest stands for what it repeats; true
    // replicates (one spec) still average.
    _tp.forEach((g, k) => { if (typeof flSameDayOneSpec === 'function') _tp.set(k, flSameDayOneSpec(g, x => x.spec, x => x.test)); });
    const timepoints = _order.map(k => {
      const g = _tp.get(k);
      const vals = g.map(x => x.value);
      const mean = vals.reduce((a2, b2) => a2 + b2, 0) / vals.length;
      const sd = vals.length >= 2 ? Math.sqrt(vals.reduce((s2, v) => s2 + (v - mean) ** 2, 0) / (vals.length - 1)) : 0;
      // The point IS the day's mean, so the verdict is the mean's. Readings under one spec average (the line above),
      // and 244.1 and 229.6 cSt pooled to 236.8, inside 198-242, still read Fail because one reading was out
      // (dogfood 25 Dec). Only for a numeric min/max spec and a real replicate: anything else keeps "any fail".
      const _sp = g[0].spec;
      const _numSpec = g.length >= 2 && _sp && (Number.isFinite(+_sp.min) || Number.isFinite(+_sp.max))
        && g.every(x => x.spec && String(x.spec.min) === String(_sp.min) && String(x.spec.max) === String(_sp.max)) && Number.isFinite(mean);
      const pf = _numSpec
        ? ((Number.isFinite(+_sp.min) && mean < +_sp.min) || (Number.isFinite(+_sp.max) && mean > +_sp.max) ? 'fail' : 'pass')
        : (g.some(x => x.pf === 'fail') ? 'fail' : g.some(x => x.pf === 'pass') ? 'pass' : g[0].pf);
      // True when the day's own readings disagree with the pooled verdict, so the UI can say the spread straddles.
      const spread = _numSpec && g.some(x => x.pf !== pf);
      const sampleIds = [...new Set(g.map(x => (x.test && x.test.sampleId) || ''))];
      // In doubt (Jun, 30 Nov): any reading of this date taken on an instrument in doubt.
      const doubt = typeof flReadingDoubt === 'function' ? (g.map(x => flReadingDoubt(x.m, x.test)).find(Boolean) || null) : null;
      return { date: g[0].date, value: mean, sd, m: g[0].m, test: g[0].test, reduced: g[0].reduced, redLabel: g[0].redLabel, pf, spread, spec: g[0].spec, repCount: g.length, sampleIds, doubt };
    }).sort((x, y) => x.date - y.date);
    const latest = timepoints[timepoints.length - 1];
    const prev = timepoints.length >= 2 ? timepoints[timepoints.length - 2] : null;
    const _cd = (typeof _condDiffDetail === 'function') ? _condDiffDetail(rows.map(r => r.m)) : { mixed: false, detail: '' };
    // Lineage colouring needs one batch per point; a date pooling two batches
    // has no single source, so the whole series drops it rather than guess.
    const srcOf = (t) => {
      const ids = [...new Set(t.sampleIds.filter(Boolean).map(id => { const sm = _sampleOf(id); return sm ? sm.batchId : null; }))];
      return ids.length === 1 ? { sampleId: t.sampleIds[0], batchId: ids[0] } : null;
    };
    const srcs = timepoints.map(srcOf);
    // Shared mapper: raw rows -> the readings-menu shape. Used for BOTH the
    // latest date's own readings and the full series (see readings/
    // latestReadings below) so the two never drift out of shape.
    const toMenuReadings = (rs) => rs.map(r => {
      const sm = _sampleOf(r.test && r.test.sampleId);
      const d = new Date(r.date);
      return { value: r.value, unit: (r.m && r.m.unit) || '', testId: r.test && r.test.id,
        reportName: r.test && (r.test.reportName || r.test.uid), sampleUid: sm && sm.uid,
        date: Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : '', pf: r.pf };
    });
    out.push({
      name, cond,
      parameterId: (latest.m && latest.m.parameterId) || '',
      n: timepoints.length,                 // timepoints (dates), not raw readings
      readingCount: rows.length,
      latest,
      drift: prev ? Math.sign(latest.value - prev.value) : 0,
      condMixed: _cd.mixed, condDetail: _cd.detail,
      values: timepoints.map(t => t.value),
      pointSources: srcs.some(x => !x) ? null : srcs,
      pooledDates: timepoints.filter(t => t.sampleIds.length > 1).length,
      passCount: timepoints.filter(t => t.pf === 'pass').length,
      failCount: timepoints.filter(t => t.pf === 'fail').length,
      unit: (latest.m && latest.m.unit) || '',
      spec: latest.spec, pf: latest.pf, spread: latest.spread || false, reduced: latest.reduced, redLabel: latest.redLabel, doubt: latest.doubt || null,
      // Full series, oldest first — the "see full history" escalation, NOT
      // what the N badge opens by default (see latestReadings: a readings-
      // menu popup auto-computes "mean of N" from whatever list it's given,
      // and averaging across the whole series produced a headline number
      // that disagreed with the row's own LATEST value — confusing on its
      // own terms, found live 2026-09-22).
      readings: toMenuReadings(rows),
      // Just the LATEST date's own readings (its replicates, if any) — what
      // the N badge opens by default, so the popup's "mean of N" always
      // matches the LATEST column that badge sits next to.
      latestReadings: toMenuReadings(_tp.get(_order[_order.length - 1]) || []),
    });
  });
  return out.sort((x, y) => x.name.localeCompare(y.name) || String(x.cond).localeCompare(String(y.cond)));
}

function _formulationTestSummary(formulationId, scopeSampleId) {
  const samples = (typeof flGroupBy === 'function') ? (flGroupBy('samples', 'formulationId').get(formulationId) || [])
    : (db.samples || []).filter(s => s.formulationId === formulationId);
  const sampleIds = new Set(samples.map(s => s.id));
  // Optional per-sample scope: restrict the rollup to one sample's reports so the
  // pooled card can be narrowed to a single sample (de-conflates "Latest"/Trend
  // across samples). A blank/invalid id means "All samples" (pooled — default).
  // With no pick, the results are those of the newest tested recipe: averaging the recipe before a change with the one
  // after gave a number neither made (DF-1222). 'v:1' = that version's recipe, 'all' = every version pooled.
  const scoped = !!(scopeSampleId && sampleIds.has(scopeSampleId));
  const _allTests = (typeof flWhereIn === 'function') ? flWhereIn('testResults', 'sampleId', sampleIds)
    : (db.testResults || []).filter(t => sampleIds.has(t.sampleId));
  const _f = (typeof flFindById === 'function') ? flFindById('formulations', formulationId) : (db.formulations || []).find(x => x && x.id === formulationId);
  const recipes = (typeof flRecipeGroups === 'function' && _f) ? flRecipeGroups(_f, _allTests) : [];
  const recipe = scoped || scopeSampleId === 'all' || !recipes.length || recipes[0].version == null ? null
    : (recipes.find(g => scopeSampleId === 'v:' + g.version) || recipes[0]);
  const tests = scoped ? _allTests.filter(t => t.sampleId === scopeSampleId) : recipe ? recipe.tests : _allTests;

  // Cross-file globals from testing.js — guard in case load order changes.
  const resolveSpec = (typeof _resolveSpec === 'function') ? _resolveSpec : null;
  const evalPF      = (typeof _evalPassFail === 'function') ? _evalPassFail : null;

  const byParam = new Map();
  tests.forEach(t => {
    (t.measurements || []).forEach(m => {
      const name = (m.parameter || '').trim();
      if (!name) return;
      // One row per parameter × CONDITION: ambient and 40 °C storage are
      // different series (Stability splits them the same way), so a single
      // row would interleave them into one zigzag sparkline and take
      // "Latest" from whichever condition happened to be measured last.
      const _c = (typeof _condSummary === 'function' ? _condSummary(m) : '') || '';
      const key = name + (_c ? '\u0000' + _c : '');
      if (!byParam.has(key)) byParam.set(key, []);
      const date = t.testDate ? new Date(t.testDate).getTime()
                              : (t.createdAt ? new Date(t.createdAt).getTime() : 0);
      const spec = resolveSpec ? resolveSpec(m, t.templateId).spec : (m.acceptanceCriteria || null);
      const ts = _perfTrendScalar(m, spec);
      const pf   = spec && evalPF ? evalPF(m, t.templateId) : 'no-criteria';
      byParam.get(key).push({ test: t, m, date, value: ts.value, reduced: ts.reduced, redLabel: ts.redLabel, pf, spec, cond: _c });
    });
  });
  byParam.forEach(arr => arr.sort((a, b) => a.date - b.date));

  const _entries = [...byParam.values()].flat();
  const paramSummaries = _perfOrder(_perfParamSummaries(_entries));
  const gradedSummaries = _perfGradedSummaries(_entries);

  // Date span across all tests
  const allDates = tests.map(t => t.testDate ? new Date(t.testDate).getTime() : 0).filter(Boolean);
  const daysSpan = allDates.length >= 2 ? Math.round((Math.max(...allDates) - Math.min(...allDates)) / 86400000) : 0;
  const monthsSpan = daysSpan ? Math.max(1, Math.round(daysSpan / 30.4)) : 0;   // tests on one day span nothing

  const highlights = _perfHighlights(paramSummaries);

  return {
    sampleCount: scoped ? 1 : recipe ? new Set(tests.map(t => t.sampleId)).size : samples.length,
    recipes, recipe,
    testCount:   tests.length,
    paramCount:  new Set(paramSummaries.concat(gradedSummaries).map(p => p.name)).size,
    monthsSpan, daysSpan,
    paramSummaries,
    gradedSummaries,
    rows:        _perfOrder(paramSummaries.concat(gradedSummaries)),   // what the card lists
    highlights:  _perfTopHighlights(_perfTextFailHighlights(tests).concat(highlights)),
    alerts:      _perfTextFailHighlights(tests).concat(highlights),   // every one: Needs Attention counts them all (48z)
    hasData:     tests.length > 0,
    scoped,
  };
}

// Drift highlights, one rule for the formula, batch, and sample cards: the latest reading failed, or it passes within
// 15% of a limit (specNearEdge, the report's "near limit").
function _perfHighlights(paramSummaries) {
  const highlights = [];
  paramSummaries.forEach(p => {
    if (p.pf === 'fail') {
      highlights.push({
        severity: 'high', kind: 'fail',
        // param + testId: the dashboard's Needs Attention links straight to the
        // report holding this reading, not just the formula.
        param: p.name, testId: (p.latest && p.latest.test && p.latest.test.id) || null,
        text: `<strong>${esc(p.name)}</strong> latest reading failed${Number.isFinite(p.latest?.value) ? `: ${_fmtPerfValue(p.latest.value)} ${esc(p.unit || '')}`.trimEnd() : ''}${p.failCount > 1 ? ` (${p.failCount} of ${p.n} failed overall)` : ''}`,
      });
      return;
    }
    // Near a limit: the shared specNearEdge rule (testing.js), same as the
    // report's "✓ Pass · near limit" cell, so the alert and the report agree.
    // The latest reading passes (QA sweep, 48z): an older failure no longer hides a reading at the edge now.
    if (p.pf === 'pass' && p.spec && Number.isFinite(p.latest.value)) {
      const v = p.latest.value;
      const ne = (typeof specNearEdge === 'function') ? specNearEdge(v, p.spec, p.unit) : null;
      if (ne) {
        highlights.push({
          severity: 'med', kind: 'near',
          param: p.name, testId: (p.latest && p.latest.test && p.latest.test.id) || null,
          value: v, unit: p.unit, side: ne.side, limit: ne.limit, dist: ne.dist,
          text: `<strong>${esc(p.name)}</strong> near its ${ne.side} spec limit: ${_fmtPerfValue(v)} ${esc(p.unit)} vs ${_fmtPerfValue(ne.limit)} (${ne.twoSided ? `${Math.round(ne.frac * 100)}% of the range away` : `${_fmtPerfValue(ne.dist)} ${esc(p.unit)} ${ne.side === 'upper' ? 'below' : 'above'} it`.trim()})`,
        });
      }
    }
  });
  return highlights;
}
// What a card shows: failures first and all of them, then near-limit ones up to three in all.
function _perfTopHighlights(list) {
  const fails = list.filter(h => h.kind === 'fail');
  return fails.concat(list.filter(h => h.kind !== 'fail').slice(0, Math.max(0, 3 - fails.length)));
}
// Results with no number — text (Appearance "Hazy" vs "= Clear") and ranked
// scales (pencil "HB" vs ">= 2H") — judged by their latest date's verdict
// (12v). The numeric rollup drops them, so a failing Appearance never reached
// Needs Attention or Drift alerts, which then said "every parameter is within
// spec". One entry per parameter × condition whose latest date failed:
//   { severity:'high', kind:'fail', param, testId, value, text }
function _perfTextFailHighlights(tests) {
  const resolveSpec = (typeof _resolveSpec === 'function') ? _resolveSpec : null;
  const evalPF = (typeof _evalPassFail === 'function') ? _evalPassFail : null;
  if (!resolveSpec || !evalPF) return [];
  const byKey = new Map();
  (tests || []).forEach(t => {
    const date = t.testDate ? new Date(t.testDate).getTime() : (t.createdAt ? new Date(t.createdAt).getTime() : 0);
    (t.measurements || []).forEach(m => {
      const name = (m.parameter || '').trim();
      if (!name) return;
      const r = flMeasNum(m);
      if (Number.isFinite(r.value) || (r.type !== 'ordinal' && r.type !== 'categorical')) return;
      if (!resolveSpec(m, t.templateId).spec) return;
      const cond = (typeof _condSummary === 'function' ? _condSummary(m) : '') || '';
      const key = name + '\u0000' + cond;
      if (!byKey.has(key)) byKey.set(key, { name, cond, rows: [] });
      byKey.get(key).rows.push({ t, m, date, pf: evalPF(m, t.templateId) });
    });
  });
  const out = [];
  byKey.forEach(({ name, cond, rows }) => {
    const last = Math.max(...rows.map(r => r.date));
    const latest = rows.filter(r => r.date === last);
    const bad = latest.find(r => r.pf === 'fail');
    if (!bad) return;
    const failDates = new Set(rows.filter(r => r.pf === 'fail').map(r => r.date)).size;
    const dates = new Set(rows.map(r => r.date)).size;
    out.push({
      severity: 'high', kind: 'fail', param: name, testId: bad.t.id, value: String(bad.m.value == null ? '' : bad.m.value),
      text: `<strong>${esc(name)}</strong>${cond ? ' (' + esc(cond) + ')' : ''} latest reading failed: ${esc(String(bad.m.value == null ? '—' : bad.m.value))}${failDates > 1 ? ` (${failDates} of ${dates} dates failed)` : ''}`,
    });
  });
  return out.sort((a, b) => a.param.localeCompare(b.param));
}

// Number formatting that mirrors the rest of the testing/stability UI.
function _fmtPerfValue(v) {
  if (!Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a === 0)    return '0';
  if (a >= 100)   return v.toFixed(1);
  if (a >= 1)     return v.toFixed(2);
  if (a >= 0.01)  return v.toFixed(3);
  return v.toPrecision(2);
}

// Reduce a measurement to a single scalar for cross-run trending: a wrapper on
// flMeasNum (js/utils.js, 12v). Scalars use their value; time-series and
// distributions collapse to final / D50; ordinal and categorical have no
// meaningful scalar → NaN (excluded). Until 12v the ordinal case fell through
// to parseFloat(m.value), so "6B" trended as 6 and "2H" as 2.
// Returns { value, reduced, redLabel }.
// `spec` (optional): a distribution whose spec names a statistic ("D90 <=30")
// is read at that statistic, the value it is judged on (13p) — it showed the
// D50 beside a verdict made on the D90, and near-limit checks used the D50.
function _perfTrendScalar(m, spec) {
  const stat = (spec && spec.stat && flMeasType(m) === 'distribution') ? String(spec.stat) : '';
  const r = stat ? flMeasNum(m, { dist: stat }) : flMeasNum(m);
  return { value: r.value, reduced: r.kind === 'reduced', redLabel: r.kind === 'reduced' ? r.red : '' };
}

// Shared representative-scalar DISPLAY for a measurement, so every analysis
// surface (Compare, Report engine, Test Analytics) collapses a time_series /
// distribution the SAME way and never renders it blank next to a scalar.
// Wraps _perfTrendScalar and formats:
//   { num, text, reduced, redLabel, title }
//   num      — representative number (NaN for ordinal/categorical/empty)
//   text     — num at 2-3 sig figs ('' when num is NaN)
//   reduced  — true when a series/distribution was collapsed to one point
//   redLabel — 'final' (time_series last point) | 'D50' (distribution median)
//   title    — human explanation of the reduction (for tooltip / footnote)
function _measScalarDisplay(m) {
  const r = (typeof _perfTrendScalar === 'function')
    ? _perfTrendScalar(m)
    : { value: parseFloat(m && m.value), reduced: false, redLabel: '' };
  if (!Number.isFinite(r.value)) return { num: NaN, text: '', reduced: false, redLabel: '', title: '' };
  const a = Math.abs(r.value);
  const text = a === 0 ? '0' : a >= 100 ? String(+r.value.toFixed(1)) : a >= 1 ? String(+r.value.toFixed(2)) : String(+r.value.toFixed(3));
  const title = r.reduced
    ? 'Representative value — ' + (typeof flRedText === 'function' ? flRedText(r.redLabel) : r.redLabel)
    : '';
  return { num: r.value, text, reduced: r.reduced, redLabel: r.redLabel, title };
}

// Inline HTML for a screen table cell: the representative number plus a small
// muted tag ("final" / "D50") when it's a collapsed series/distribution, so the
// value is never silently shown as if it were a raw reading. '' when there's no
// numeric representative (ordinal / categorical / untested).
function _measScalarCellHtml(m) {
  const d = _measScalarDisplay(m);
  if (d.text === '') return '';
  return d.reduced
    ? `${esc(d.text)}<span style="font-size:0.8em;color:var(--dk-faint, #94a3b8);margin-left:2px" title="${esc(d.title)}">${esc(d.redLabel)}</span>`
    : esc(d.text);
}

// Tiny inline SVG sparkline — last N readings of one parameter.
// Lightweight (no Chart.js instance per row, just static SVG). The
// last point gets a colored dot whose color tracks pass/fail.
//
// When the optional `pointSources` array is supplied (one entry per
// value, holding the source measurement's batchId or sampleId), each
// segment is colored by lineage: orange when consecutive points span
// a parent→child batch transition (process-induced drift — same
// material, different process step), gray otherwise (independent
// mixing events — recipe / raw-material variance). The tooltip
// summarises the legend so users don't have to guess.
function _formulaSparklineSvg(values, latestPf, pointSources) {
  if (!values.length) return '';
  const W = 80, H = 22, PAD = 2;
  const min = Math.min(...values), max = Math.max(...values);
  const range = (max - min) || 1;
  const xs = values.map((_, i) => PAD + (i / Math.max(1, values.length - 1)) * (W - 2 * PAD));
  const ys = values.map(v => PAD + (1 - (v - min) / range) * (H - 2 * PAD));
  const dotColor = latestPf === 'fail' ? '#dc2626'
                  : latestPf === 'pass' ? '#16a34a'
                  : '#64748b';
  const useLineage = Array.isArray(pointSources) && pointSources.length === values.length
                     && typeof getBatchAncestors === 'function';
  // Decide per-segment color. Two consecutive points share a lineage
  // edge when either point's batch is an ancestor (or descendant) of
  // the other's. Anything else is "independent."
  let segmentsHtml;
  if (!useLineage || values.length < 2) {
    const d = xs.map((x, i) => `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${ys[i].toFixed(1)}`).join(' ');
    segmentsHtml = `<path d="${d}" fill="none" stroke="#94a3b8" stroke-width="1.2"/>`;
  } else {
    const ancestorIds = new Map(); // batchId -> Set(ancestorIds + self)
    const getChain = (bid) => {
      if (!bid) return new Set();
      if (ancestorIds.has(bid)) return ancestorIds.get(bid);
      const chain = new Set([bid]);
      getBatchAncestors(bid).forEach(a => chain.add(a.id));
      ancestorIds.set(bid, chain);
      return chain;
    };
    const isLineageRelated = (aBid, bBid) => {
      if (!aBid || !bBid || aBid === bBid) return aBid === bBid;
      const aChain = getChain(aBid), bChain = getChain(bBid);
      // Related if one's chain contains the other's root or vice versa.
      // Quick check: share any batch in the ancestry path (since each
      // chain includes self + ancestors, intersection ≠ ∅ means one
      // descends from a common ancestor visible in at least one chain).
      for (const id of aChain) if (bChain.has(id)) return true;
      return false;
    };
    const segs = [];
    for (let i = 1; i < values.length; i++) {
      const prev = pointSources[i - 1], cur = pointSources[i];
      const related = isLineageRelated(prev?.batchId, cur?.batchId);
      const color = related ? '#f97316' : '#94a3b8';
      segs.push(`<line x1="${xs[i-1].toFixed(1)}" y1="${ys[i-1].toFixed(1)}" x2="${xs[i].toFixed(1)}" y2="${ys[i].toFixed(1)}" stroke="${color}" stroke-width="1.2"/>`);
    }
    segmentsHtml = segs.join('');
  }
  const title = useLineage
    ? `<title>Trend across ${values.length} reading${values.length===1?'':'s'}. Orange segments span a parent→child batch edge (same material, different process step); gray segments are independent batches.</title>`
    : '';
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="vertical-align:middle">${title}
    ${segmentsHtml}
    <circle cx="${xs[xs.length - 1].toFixed(1)}" cy="${ys[ys.length - 1].toFixed(1)}" r="2.4" fill="${dotColor}"/>
  </svg>`;
}

// Shared drift-highlights banner — same on Formulation / Sample /
// Batch Test Performance cards. Collapsible (header click hides the
// list, click again to reveal). State persists in localStorage so the
// user's "I don't want to see this spam" preference holds across
// detail-page navigation. Empty highlights → return '' (no banner).
const _DRIFT_HIGHLIGHTS_LS_KEY = 'formlab_drift_highlights_collapsed';
function _driftHighlightsHtml(highlights) {
  if (!highlights?.length) return '';
  const collapsed = localStorage.getItem(_DRIFT_HIGHLIGHTS_LS_KEY) === '1';
  return `
    <div class="drift-highlights-wrap" style="background:var(--dk-amber-bg2, #fef3c7);border-bottom:1px solid var(--dk-amber-line, #fde68a)">
      <button onclick="toggleDriftHighlights(this)" type="button"
              style="display:flex;align-items:center;gap:6px;width:100%;background:none;border:none;cursor:pointer;font-family:inherit;padding:10px 14px;text-align:left">
        <span class="drift-highlights-arrow" style="font-size:11px;color:var(--dk-amber-fg, #92400e);line-height:1">${collapsed ? '<span class="fl-tri fl-tri-right"></span>' : '<span class="fl-tri fl-tri-down"></span>'}</span>
        <span style="font-size:10.5px;color:var(--dk-amber-fg, #92400e);text-transform:uppercase;letter-spacing:.05em;font-weight:700">ⓘ ${highlights.some(h => h && h.kind !== 'fail' && h.kind !== 'text-fail') ? 'Drift highlights' : 'Out of spec'} (${highlights.length})</span>
        ${collapsed ? `<span style="font-size:10.5px;color:var(--dk-amber-fg, #92400e);opacity:0.7;margin-left:6px">click to expand</span>` : ''}
      </button>
      <div class="drift-highlights-body" style="${collapsed ? 'display:none' : 'display:flex'};flex-direction:column;gap:4px;padding:0 14px 10px 30px">
        ${highlights.map(h => `<div style="font-size:12.5px;color:var(--dk-text, #1e293b);line-height:1.45"><span style="color:${h.severity==='high'?'var(--dk-red-fg, #dc2626)':'var(--dk-amber-fg, #d97706)'};font-weight:700;margin-right:4px">${h.severity==='high'?'⚠':'⚡'}</span>${h.text}</div>`).join('')}
      </div>
    </div>`;
}

// Header-click toggle for the drift-highlights banner. Updates both
// the visible state AND persists to localStorage so other Test
// Performance cards on other pages adopt the same preference.
function toggleDriftHighlights(btn) {
  const wrap = btn.closest('.drift-highlights-wrap');
  if (!wrap) return;
  const body = wrap.querySelector('.drift-highlights-body');
  const arrow = wrap.querySelector('.drift-highlights-arrow');
  const willCollapse = body.style.display !== 'none';
  body.style.display = willCollapse ? 'none' : 'flex';
  if (arrow) arrow.innerHTML = willCollapse ? '<span class="fl-tri fl-tri-right"></span>' : '<span class="fl-tri fl-tri-down"></span>';
  // Toggle the "click to expand" hint span
  const hint = btn.querySelector('span:last-child');
  if (hint && hint !== arrow) {
    // (the hint span lives at the end ONLY when collapsed — easier to
    //  just re-render on next render than fight the DOM here)
  }
  localStorage.setItem(_DRIFT_HIGHLIGHTS_LS_KEY, willCollapse ? '1' : '0');
}

// Drill-out / come-back for the Test Performance table (formula + sample
// detail): clicking a parameter's Test Method link navigates away; on the way
// back the row you left is flashed and scrolled into view, like the measurements
// table on a test report (testing.js _trReturnFlash). Remembered on the way out
// (capture phase — paramRefHtml's onclick stops propagation), consumed on mount.
let _perfReturnFlash = null;
function _perfWireReturnFlash(table, ctx) {
  if (!table || !ctx || !ctx.entityId) return;
  if (_perfReturnFlash && _perfReturnFlash.level === (ctx.level || 'formulation') && _perfReturnFlash.entityId === ctx.entityId) {
    const want = _perfReturnFlash.param;
    _perfReturnFlash = null;
    const back = [...table.querySelectorAll('tr[data-perf-param]')].find(tr => tr.dataset.perfParam === want);
    if (back && typeof flFlashRow === 'function') flFlashRow(back);
  }
  if (table._perfFlashWired) return;
  table._perfFlashWired = true;
  table.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a');
    if (!a) return;
    const tr = a.closest('tr[data-perf-param]');
    if (tr) _perfReturnFlash = { level: ctx.level || 'formulation', entityId: ctx.entityId, param: tr.dataset.perfParam };
  }, true);
}
function _formulaPerfRowHtml(p, ctx) {
  const v = p.latest.value;
  // A distribution's spec names the statistic it is judged on ("D90 ≤ 30", 13p).
  const _st = p.spec && p.spec.stat ? esc(String(p.spec.stat)) + ' ' : '';
  // A ranked scale's floor / a text result's required value (13r).
  const _gSpec = p.graded && p.spec ? (p.spec.minValue != null ? `≥ ${esc(String(p.spec.minValue))}` : p.spec.requiredValue != null ? `= ${esc(String(p.spec.requiredValue))}` : '') : '';
  const specStr = _gSpec ? _gSpec : !p.spec ? '—'
    : _st + ((p.spec.min != null && p.spec.max != null) ? `${_fmtPerfValue(p.spec.min)}–${_fmtPerfValue(p.spec.max)}`   // as on paper (29 Nov), not "8.00..9.50"
    : (p.spec.max != null) ? `≤ ${_fmtPerfValue(p.spec.max)}`
    : (p.spec.min != null) ? `≥ ${_fmtPerfValue(p.spec.min)}`
    : '—');
  const pfBadge = p.pf === 'pass' ? '<span style="display:inline-block;padding:1px 7px;border-radius:9999px;background:var(--dk-green-bg2, #dcfce7);color:var(--dk-green-fg, #15803d);font-size:11px;font-weight:500"><span class="fl-check" aria-hidden="true"></span></span>'
                : p.pf === 'fail' ? '<span style="display:inline-block;padding:1px 7px;border-radius:9999px;background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #b91c1c);font-size:11px;font-weight:500"><span class="fl-cross" aria-hidden="true"></span></span>'
                : '<span style="color:var(--dk-dim, #cbd5e1);font-size:11px">—</span>';
  const driftArrow = p.drift > 0 ? '<span style="color:var(--dk-faint, #94a3b8)" title="trending up"><span class="fl-ar fl-ar-ne" aria-hidden="true"></span></span>'
                   : p.drift < 0 ? '<span style="color:var(--dk-faint, #94a3b8)" title="trending down"><span class="fl-ar fl-ar-se" aria-hidden="true"></span></span>'
                   : '';
  const reducedTag = p.reduced
    ? ` <span style="font-size:9.5px;font-weight:600;color:var(--dk-sky-fg, #0e7490);background:var(--dk-sky-bg2, #cffafe);border:1px solid var(--dk-sky-line, #a5f3fc);border-radius:4px;padding:0 4px;vertical-align:middle" title="Time-series / distribution parameter, reduced to its ${esc(p.redLabel)} value for cross-run trending. See the test report for the full curve."><span class="fl-tri fl-tri-down"></span> ${esc(p.redLabel)}</span>`
    : '';
  // Mixed run conditions across the trend → part of the drift is method, not
  // material. Flag it so the sparkline isn't over-read.
  const condTitle = p.condDetail
    ? `Timepoints measured under different run conditions — ${p.condDetail}. Part of this trend may be method; one condition at a time shows drift alone.`
    : 'Measured under different run conditions across these timepoints; part of this trend may be method.';
  const condTag = p.condMixed
    ? ` <span style="font-size:9.5px;font-weight:600;color:var(--dk-amber-fg, #b45309);background:var(--dk-amber-bg2, #fef3c7);border:1px solid var(--dk-amber-line, #fde68a);border-radius:4px;padding:0 5px;vertical-align:middle;cursor:help" title="${esc(condTitle)}">⚠ mixed conditions</span>`
    : '';
  return `<tr data-perf-param="${esc(p.name)}">
    <td data-col="param" style="padding:7px 12px;font-weight:500;color:var(--dk-text, #0f172a)">${typeof paramRefHtml === 'function' ? paramRefHtml(p.name, p.parameterId) : esc(p.name)}${p.cond ? ` <span style="font-size:10.5px;font-weight:500;color:var(--dk-text-3, #475569);background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:5px;padding:0 5px;vertical-align:middle" title="Measured under ${esc(p.cond)} — its own series, not pooled with the other conditions">${esc(p.cond)}</span>` : ''}${reducedTag}${condTag}</td>
    <td data-col="latest" style="padding:7px 12px;text-align:right;font-variant-numeric:tabular-nums">
      ${p.graded ? `<strong title="${esc(p.latest.repCount > 1 ? `${p.latest.repCount} readings on this date: ${(p.latest.readings || []).join(', ')} → ${p.kind === 'ordinal' ? 'the middle grade' : p.kind === 'categorical' ? 'the most frequent (a tie: the failing one)' : 'the latest'}` : (p.kind === 'bins' ? 'A distribution with no D50 bin: its bins' : ''))}">${esc(p.latest.label)}</strong>${p.latest.repCount > 1 ? ` <span style="font-size:11px;color:var(--dk-faint, #94a3b8)">×${p.latest.repCount}</span>` : ''}` : `<strong>${_fmtPerfValue(v)}</strong>`}${(!p.graded && p.latest && p.latest.repCount > 1 && p.latest.sd > 0) ? ` <span style="font-size:11px;color:var(--dk-faint, #94a3b8)" title="Mean ± SD of the ${p.latest.repCount} readings on ${new Date(p.latest.date).toISOString().slice(0, 10)}${(p.latest.sampleIds || []).length > 1 ? ` (${p.latest.sampleIds.length} samples)` : ''}">± ${_fmtPerfValue(p.latest.sd)}</span>` : ''}${p.unit ? ` <span translate="no" style="font-size:11px;color:var(--dk-faint, #94a3b8)">${esc(p.unit)}</span>` : ''}
    </td>
    <td data-col="spec" style="padding:7px 12px;font-size:11.5px;color:var(--dk-text-3, #475569);font-variant-numeric:tabular-nums">${specStr}</td>
    <td data-col="result" style="padding:7px 12px;text-align:center">${pfBadge}${p.spread ? ` <span style="font-size:9.5px;font-weight:600;color:var(--dk-amber-fg, #b45309);background:var(--dk-amber-bg2, #fef3c7);border:1px solid var(--dk-amber-line, #fde68a);border-radius:4px;padding:0 5px;vertical-align:middle;cursor:help" data-tip="${esc(`The day's mean is ${p.pf === 'pass' ? 'in' : 'out of'} spec, but its readings straddle the limit.`)}">straddles</span>` : ''}${p.doubt && typeof flDoubtPillHtml === 'function' ? flDoubtPillHtml(p.doubt) : ''}</td>
    <td data-col="trend" style="padding:7px 12px">${(() => {
      const spark = _formulaSparklineSvg(p.values, p.pf, p.pointSources);
      // Clickable → open the full, interactive Stability View for this
      // entity+parameter (zoom via axes, overlays, by-condition). Only when
      // there are ≥2 points to plot and we know the entity to scope to.
      // Clickable when we know the entity to scope to and there's at least one
      // reading. Opens the parameter drill-down (readings + per-timepoint mean ±
      // SD), which itself offers "Open in Stability" when there are 2+ timepoints.
      const canOpen = ctx && ctx.entityId && p.n >= 1 && typeof openParamDetailFromEl === 'function';
      if (!canOpen) return `${spark} ${driftArrow}`;
      // Values go in data-* attributes (HTML-escaped) and read by the handler —
      // NOT interpolated into the onclick string (a parameter name with a quote
      // would otherwise break the attribute, as it did before this fix).
      return `<span role="button" tabindex="0" class="perf-trend-open"
        data-tl-level="${esc(ctx.level || 'formulation')}" data-tl-id="${esc(ctx.entityId)}" data-tl-param="${esc(p.name)}" data-tl-cond="${esc(p.cond || '')}"
        onclick="openParamDetailFromEl(this)"
        onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();this.click();}"
        title="Show this parameter's readings — every data point, per-timepoint mean ± SD, and a link to the interactive trend"
        style="cursor:pointer;display:inline-flex;align-items:center;gap:4px;border-radius:5px;padding:1px 3px">${spark} ${driftArrow}<span class="fl-ar fl-ar-ne" aria-hidden="true" data-noprint style="color:var(--dk-dim, #cbd5e1);font-size:10px"></span></span>`;
    })()}</td>
    <td data-col="n" style="padding:7px 12px;text-align:right;color:var(--dk-faint, #94a3b8);font-size:11.5px;font-variant-numeric:tabular-nums">${(() => {
      const nTxt = `${p.n}${(p.readingCount && p.readingCount > p.n) ? `<span style="font-size:9.5px;color:var(--dk-faint, #cbd5e1)"> (${p.readingCount})</span>` : ''}`;
      const tip = (p.readingCount && p.readingCount > p.n)
        ? `${p.n} timepoint${p.n === 1 ? '' : 's'} · ${p.readingCount} readings (replicates)`
        : `${p.n} timepoint${p.n === 1 ? '' : 's'}`;
      // N opens the readings behind the LATEST value (the same menu every
      // other aggregated value in the app uses), so the count isn't a dead
      // number. Scoped to the latest date's own readings, not the whole
      // series — flReadingsMenu auto-headlines "mean of N", and averaging
      // across all N.readingCount readings produced a number that disagreed
      // with LATEST right next to it (confusing on its own terms, found live
      // 2026-09-22). "See full history" escalates to every timepoint.
      const latestList = p.latestReadings || [];
      if (!latestList.length || typeof flReadingsMenu !== 'function') return `<span title="${esc(tip)}">${nTxt}</span>`;
      const key = `p:${(ctx && ctx.entityId) || ''}|${p.name}`;
      _perfReadReg.set(key, {
        title: p.name, unit: p.unit, readings: latestList,
        full: p.readings || [], n: p.n, readingCount: p.readingCount,
        level: (ctx && ctx.level) || 'formulation', entityId: (ctx && ctx.entityId) || '', cond: p.cond || '',
      });
      return `<button type="button" class="fl-n-badge perf-n-btn" data-badge-key="${esc(key)}" onclick="event.stopPropagation();flArmBadgeReturn(this);_perfOpenReadings(this)" title="${esc(tip)} — click for the latest reading(s)">${nTxt}</button>`;
    })()}</td>
  </tr>`;
}

// Readings behind each Test Performance row, rebuilt on every card render and
// opened from the N column (shared readings menu). Defaults to the LATEST
// date's own readings (see the badge's own comment for why); "See full
// history" escalates to every timepoint via the same by-timepoint modal the
// row's sparkline opens, so there's exactly one place that shows the whole
// series instead of two components disagreeing about what "the mean" is.
const _perfReadReg = new Map();
function _perfOpenReadings(btn) {
  const e = btn && _perfReadReg.get(btn.getAttribute('data-badge-key'));
  if (!e || typeof flReadingsMenu !== 'function') return;
  const hasMore = (e.full || []).length > (e.readings || []).length;
  const q = (v) => JSON.stringify(v).replace(/"/g, "'");
  const actions = hasMore ? [{
    label: 'See full history',
    sub: `${e.readingCount} readings across ${e.n} date${e.n === 1 ? '' : 's'}`,
    title: 'Every timepoint for this parameter (mean ± SD), plus every raw reading',
    onclick: `flMenuClose();${typeof openParamDetail === 'function' ? `openParamDetail(${q(e.level)},${q(e.entityId)},${q(e.title)},${q(e.cond || '')})` : ''}`,
  }] : [];
  flReadingsMenu(btn, e.readings, { title: esc(e.title), unit: e.unit, actions });
}

// Per-sample scope for the Test Performance card. '' = All samples (pooled,
// the default). One formulation detail is open at a time, so a single module
// var suffices; the card ignores it when the id isn't one of THIS formula's
// tested samples (e.g. after navigating to a different formula).
let _formPerfScopeSampleId = '';
function _formPerfSetScope(sampleId) {
  _formPerfScopeSampleId = sampleId || '';
  if (typeof currentView !== 'undefined' && currentView === 'formulation-detail'
      && typeof _currentParams !== 'undefined' && typeof renderFormulationDetail === 'function') {
    renderFormulationDetail(_currentParams);
  }
}

function _formulaPerformanceCardHtml(f) {
  // Samples of this formula that actually have test reports — the scope options.
  const testedSamples = (db.samples || [])
    .filter(sm => sm.formulationId === f.id && (db.testResults || []).some(t => t.sampleId === sm.id))
    .sort((a, b) => (a.uid || '').localeCompare(b.uid || '', undefined, { numeric: true }));
  // Honor the current scope only if it's one of THIS formula's tested samples.
  const scope = testedSamples.some(sm => sm.id === _formPerfScopeSampleId) ? _formPerfScopeSampleId : '';
  const _pick = scope || (/^(all$|v:)/.test(_formPerfScopeSampleId) ? _formPerfScopeSampleId : '');
  const s = _formulationTestSummary(f.id, _pick);
  const _multi = s.recipes.length > 1;   // reports on more than one recipe
  if (!s.hasData) {
    return `<div class="card" style="margin-bottom:16px">
      <div class="card-header"><h2><img class="emoji-icon" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt=""> Test Performance</h2></div>
      <div class="card-body" style="text-align:center;color:var(--dk-faint, #94a3b8);padding:24px;font-size:13px;line-height:1.55">
        No test data yet for this formula. Once you log test reports on its samples, performance will roll up here automatically.
      </div>
    </div>`;
  }
  const headerMeta = [
    `<strong>${s.testCount}</strong> test report${s.testCount===1?'':'s'}`,
    `<strong>${s.sampleCount}</strong> sample${s.sampleCount===1?'':'s'}`,
    `<strong>${s.paramCount}</strong> param${s.paramCount===1?'':'s'} tracked`,
    s.recipe && !s.recipe.current ? `made on <strong>v${s.recipe.version}</strong>, an earlier recipe` : '',
    s.daysSpan >= 30 ? `<strong>${s.monthsSpan}</strong>-month span` : s.daysSpan > 0 ? `<strong>${s.daysSpan}</strong>-day span` : '',
  ].filter(Boolean).join(' · ');
  const highlightsHtml = _driftHighlightsHtml(s.highlights);
  // Per-sample scope selector — only meaningful when there's more than one tested
  // sample. Default "All samples (pooled)" is the existing recipe-wide rollup;
  // picking a sample scopes Latest / Spec / Result / Trend / n to that sample.
  const scopeSelector = testedSamples.length >= 2
    ? `<label style="display:inline-flex;align-items:center;gap:5px;font-size:11.5px;color:var(--dk-muted, #64748b)">
         <span>${_multi ? 'Results' : 'Samples'}:</span>
         <select onchange="_formPerfSetScope(this.value)" style="padding:2px 6px;border:1px solid var(--border);border-radius:5px;font-size:11.5px;background:var(--dk-surface, #fff);color:var(--text)">
           ${_multi ? s.recipes.map((g, i) => `<option value="${i ? 'v:' + g.version : ''}" ${s.recipe === g ? 'selected' : ''}>${g.current ? `Current recipe (v${g.version})` : i ? `Recipe v${g.version}` : `Latest tested recipe (v${g.version})`}</option>`).join('')
             + `<option value="all" ${_pick === 'all' ? 'selected' : ''}>All versions (pooled)</option>`
             : `<option value="" ${!scope ? 'selected' : ''}>All samples (pooled)</option>`}
           ${testedSamples.map(sm => {
             const n = (db.testResults || []).filter(t => t.sampleId === sm.id).length;
             return `<option value="${sm.id}" ${scope === sm.id ? 'selected' : ''}>${esc(sm.uid || sm.id)} (${n})</option>`;
           }).join('')}
         </select>
       </label>`
    : '';
  return `<div class="card" style="margin-bottom:16px">
    <div class="card-header" style="flex-wrap:wrap;gap:8px">
      <h2><img class="emoji-icon" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt=""> Test Performance</h2>
      <span style="flex:1"></span>
      ${scopeSelector}
      <span style="font-size:11.5px;color:var(--dk-muted, #64748b)">${headerMeta}</span>
    </div>
    <div class="card-body" style="padding:0">
      ${highlightsHtml}
      <div class="table-wrap" style="overflow-x:auto">
        <table id="form-perf-table" class="resizable-cols perf-table" data-no-freeze style="width:100%;border-collapse:collapse;font-size:12.5px">
          <thead>
            <tr style="background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border)">
              ${thSort('formPerformance','param','Parameter','text-align:left;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em')}
              ${thSort('formPerformance','latest','Latest','text-align:right;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em')}
              ${thSort('formPerformance','spec','Spec','text-align:left;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em')}
              ${thSort('formPerformance','result','Result','text-align:center;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em')}
              ${thSort('formPerformance','trend','Trend','text-align:left;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em')}
              ${thSort('formPerformance','n','n','text-align:right;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em')}
            </tr>
          </thead>
          <tbody>
            ${(() => {
              // Default order preserved (param-importance / drift). User-driven
              // sort via thSort overrides via getSortState('formPerformance').
              const keys = (typeof getSortState === 'function') ? getSortState('formPerformance') : [];
              const rows = keys.length && typeof sortData === 'function'
                ? sortData(s.rows || s.paramSummaries, 'formPerformance', (p, col) => {
                    switch (col) {
                      case 'param':  return p.name || '';
                      case 'latest': { if (p.graded) return p.latest?.rank != null ? p.latest.rank : String(p.latest?.label || ''); const x = parseFloat(p.latest?.value); return isFinite(x) ? x : -Infinity; }
                      // Spec sorted by the lower bound (or the upper if only max set).
                      case 'spec':   return (p.spec?.min ?? p.spec?.max ?? -Infinity);
                      // Result: rank pass > none > fail so pass surfaces on asc,
                      // fail on desc — matches how users want to "find failures".
                      case 'result': return p.pf === 'fail' ? 0 : (p.pf === 'pass' ? 2 : 1);
                      case 'trend':  return p.drift || 0;
                      case 'n':      return p.n || 0;
                      default:       return '';
                    }
                  })
                : (s.rows || s.paramSummaries);
              const _tctx = { level: scope ? 'sample' : 'formulation', entityId: scope || f.id };
              return rows.map(p => _formulaPerfRowHtml(p, _tctx)).join('');
            })()}
          </tbody>
        </table>
      </div>
      <div data-noprint style="padding:10px 14px;border-top:1px solid var(--border);background:var(--dk-subtle, #fafbff);display:flex;gap:10px;align-items:center;font-size:12px;flex-wrap:wrap">
        <span style="color:var(--dk-muted, #64748b)">Pivot to deeper analysis:</span>
        <button type="button" class="btn btn-secondary btn-sm" onclick="_formulaOpenInStability('${f.id}')"><img class="emoji-icon-sm" src="icns-svg/menu-bar/sine-wave.svg?v=6b4bf12c00" alt=""> Stability view</button>
        <button type="button" class="btn btn-secondary btn-sm" onclick="_formulaOpenInCompare('${f.id}')"><span class="fl-compare" aria-hidden="true"></span> Compare</button>
        ${(() => {
          // Drill DOWN to the raw reports feeding this card (the two buttons above
          // roll UP into analysis, and are promoted over this one for it — Jun,
          // 2026-09-22: real button weight for the higher-value pre-seeded analysis
          // pivots, a plain link for "just show me the list"). Honors the sample
          // scope: scoped → just that sample's reports, pooled → every report
          // across the formula's samples. Reuses openRecordsInList (uid in [...]
          // smart-search, Back returns here).
          const _sids = scope ? [scope] : s.recipe ? s.recipe.tests.map(t => t.sampleId) : (db.samples || []).filter(sm => sm.formulationId === f.id).map(sm => sm.id);
          const _set = new Set(_sids);
          const _uids = (db.testResults || []).filter(t => _set.has(t.sampleId)).map(t => t.uid).filter(Boolean);
          if (!_uids.length) return '';
          const _one = _uids.length === 1;
          return `<span style="color:var(--dk-dim, #cbd5e1)">·</span>
        <a onclick="openRecordsInList('test','${escJsAttr(_uids.join(','))}')" style="color:var(--primary);cursor:pointer;text-decoration:underline" title="Open ${_one ? 'this report' : `these ${_uids.length} reports`} in the Test Reports list — sort, filter, bulk-set status, print labels, or open one. Back returns here."><img class="emoji-icon-sm" src="icns-svg/menu-bar/test-reports.svg?v=c10516d302" alt=""> Test Reports (${_uids.length})</a>`;
        })()}
      </div>
    </div>
  </div>`;
}

// Pivot to Stability view with this formulation pre-selected.
function _formulaOpenInStability(formulationId) {
  // Seed THEN navigate, so the first render already has the pick (stability.js
  // loads at startup). Navigating first and seeding on an 80 ms timer rendered
  // the old, possibly empty, selection first — and from an empty one the
  // parameter stayed blank, so the chart never drew until a filter changed.
  // Fresh entry at the formula level; clears any prior-session cross-level
  // stash so switching to Sample/Batch won't resurrect stale picks.
  const go = (ids) => {
    if (typeof _stabSeedFormulation === 'function') _stabSeedFormulation(ids);
    navigate('stability');
  };
  if (typeof stabOpenWithCheck === 'function') stabOpenWithCheck([formulationId], 'formulation', go); else go([formulationId]);
}

// Pivot from a formulation's Test Performance card into the Compare workspace.
// The old behaviour opened 'formulations' mode with just THIS formula selected —
// but the comparison plots need 2+ items, so a single formula rendered an empty
// "Select 2+ formulations" chart. From one recipe the meaningful comparison is
// among its own SAMPLES (this is also the per-sample breakdown of the pooled
// card): open 'samples' mode seeded with the formula's samples that have tests.
// If it's really one sample with several reports, compare the REPORTS instead —
// either way we seed 2+ items so the plot actually renders.
function _formulaOpenInCompare(formulationId) {
  const testedSamples = (db.samples || []).filter(s =>
    s.formulationId === formulationId &&
    (db.testResults || []).some(t => t.sampleId === s.id));
  const reports = (db.testResults || []).filter(t =>
    testedSamples.some(s => s.id === t.sampleId));

  let mode, ids;
  if (testedSamples.length >= 2)      { mode = 'samples'; ids = testedSamples.map(s => s.id); }
  else if (reports.length >= 2)       { mode = 'tests';   ids = reports.map(t => t.id); }
  else                                { mode = 'samples'; ids = testedSamples.map(s => s.id); } // <2 items: lands on the picker with a clear prompt

  if (typeof openTestCompareWith === 'function') {
    openTestCompareWith(mode, ids);
  } else if (typeof openTestCompare === 'function') {
    openTestCompare();
    setTimeout(() => {
      if (typeof _testCompareMode === 'undefined') return;
      _testCompareMode = mode;
      _testCompareIds = ids.slice();
      if (typeof _testCompareRefreshPage === 'function') _testCompareRefreshPage();
    }, 80);
  } else {
    navigate('test-compare');
  }
}

// ============================================================
// FORMULA VERSIONS — history list, view, diff, restore
// ============================================================
// Who saved a version, by name (Jun, 24 Nov: the By column showed the account's email). `snapshotBy` stays the
// email; the name is the sync stamp's when it is the same person, else what flNameForAccount finds, else the email.
function _fvByName(v) {
  const by = String((v && v.snapshotBy) || '');
  if (!by) return '—';
  if (!by.includes('@')) return by;
  const sb = v._savedBy;
  if (sb && sb.name && String(sb.email || '').toLowerCase() === by.toLowerCase()) return sb.name;
  const n = typeof flNameForAccount === 'function' ? flNameForAccount(by) : '';
  return n || by;
}
// The account on hover, when the cell shows a name.
function _fvByTitle(v) {
  const by = String((v && v.snapshotBy) || '');
  return by.includes('@') && _fvByName(v) !== by ? ` title="${esc(by)}"` : '';
}
function _renderFormVersionsHtml(f) {
  const versions = getFormulaVersions(f.id);
  // The member list (names) arrives a moment after the first lookup: once it has, draw the tab again so an email
  // that has a name shows the name.
  if (versions.some(v => String(v.snapshotBy || '').includes('@')) && typeof _flMembers !== 'undefined' && !_flMembers && typeof setTimeout === 'function') {
    setTimeout(() => {
      const el = typeof document !== 'undefined' && document.getElementById('tab-versions');
      if (el && typeof _flMembers !== 'undefined' && _flMembers) el.innerHTML = _renderFormVersionsHtml(f);
    }, 1500);
  }
  if (!versions.length) {
    return `<div class="card"><div class="card-body" style="text-align:center;padding:32px;color:var(--text-muted)">
      No history yet. Every save creates a new version automatically.
    </div></div>`;
  }
  const rows = versions.map((v, i) => {
    const isLatest = i === 0;
    const ingCount = (v.snapshot.composition || []).length;
    const stepCount = (v.snapshot.steps || []).length;
    return `<tr>
      <td style="white-space:nowrap"><strong>v${v.versionNumber}</strong>${isLatest ? ' <span class="badge badge-blue" style="font-size:10px">latest</span>' : ''}</td>
      <td style="white-space:nowrap;font-size:12.5px" title="The Version label the formula had at this save">${(v.snapshot && v.snapshot.version) ? esc(v.snapshot.version) : '<span style="color:var(--text-muted)">—</span>'}</td>
      <td style="white-space:nowrap;font-size:12px;color:var(--text-muted)" data-sort="${esc(v.snapshotAt)}" title="${esc(v.snapshotAt)}">${shortDate(v.snapshotAt)}</td>
      <td style="font-size:12.5px"${_fvByTitle(v)}>${esc(_fvByName(v))}</td>
      <td style="font-size:12.5px">${v.changeNote ? esc(v.changeNote) : '<em style="color:var(--text-muted)">no note</em>'}</td>
      <td style="font-size:12px;color:var(--text-muted)">${ingCount} ing, ${stepCount} steps</td>
      <td style="white-space:nowrap">
        <button class="btn btn-secondary btn-sm" onclick="viewFormulaVersion('${v.id}')" title="See this snapshot read-only">⊙ View</button>
        ${isLatest ? '' : `<button class="btn btn-secondary btn-sm" onclick="diffFormulaVersion('${v.id}')" title="Show what's different from the current version"><span class="fl-compare" aria-hidden="true"></span> Diff</button>
                          <button class="btn btn-secondary btn-sm" onclick="restoreFormulaVersionUI('${v.id}')" title="Replace current with this version (creates a new save)"><span class="fl-ar fl-undo"></span> Restore</button>`}
      </td>
    </tr>`;
  }).join('');
  return `<div class="card">
    <div class="card-header"><h2>Version History (${versions.length})</h2>
      <span style="font-size:11px;color:var(--text-muted)">Every save creates a snapshot (v1, v2…), append-only. Label is your own Version label at that save.</span>
    </div>
    <div class="table-wrap">
      <table data-std="formVersions">
        <thead><tr><th>Version</th><th title="Your Version label at this save (Edit → Version label)">Label</th><th>When</th><th>By</th><th>Note</th><th>Size</th><th data-nosort style="white-space:nowrap">Actions</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  </div>`;
}

function viewFormulaVersion(versionId) {
  const v = getFormulaVersion(versionId);
  if (!v) return;
  const s = v.snapshot;
  const proj = db.projects.find(p => p.id === s.projectId);
  const compRows = (s.composition || []).map((c, i) => {
    let nameHtml;
    if (c.formulationId) {
      // Resolve the pinned sub-formula version captured at snapshot time.
      // Falls back to the live sub-formula name if the pointer is missing
      // (legacy snapshots) or the version was somehow purged.
      const pinned = c.subFormulaVersionId ? getFormulaVersion(c.subFormulaVersionId) : null;
      const subName = pinned?.snapshot?.name
        || db.formulations.find(g => g.id === c.formulationId)?.name
        || '[deleted sub-formula]';
      const pinTag = pinned ? `<span style="font-size:10px;color:var(--dk-faint, #94a3b8);margin-left:6px">v${pinned.versionNumber}</span>` : '';
      nameHtml = `<span style="color:var(--text-muted);margin-right:4px"><span class="fl-tri fl-tri-down"></span></span><em>${esc(subName)}</em>${pinTag}`;
    } else {
      const ing = db.ingredients.find(x => x.id === c.ingredientId);
      nameHtml = esc(ing?.name || c.ingredientId);
    }
    return `<tr>
      <td style="color:var(--text-muted)">${i+1}</td>
      <td>${nameHtml}</td>
      <td>${esc(c.amount ?? '—')}</td>
      <td>${esc(c.unit||'—')}</td>
      <td>${esc(c.role||'—')}</td>
    </tr>`;
  }).join('');
  const stepRows = (s.steps || []).map((st, i) =>
    `<tr><td style="color:var(--text-muted)">${i+1}</td><td>${esc(st.description||'')}</td><td style="white-space:nowrap;color:var(--text-muted);font-size:11px">${st.duration ? st.duration + ' min ' : ''}${flHasNum(st.temperature) ? st.temperature + '°C ' : ''}${flHasNum(st.rpm) && +st.rpm ? st.rpm + ' RPM ' : ''}${st.equipment ? esc(st.equipment) : ''}</td></tr>`
  ).join('');
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.a68de12b98", { defaultValue: "v{{p0}} — {{p1}}", p0: v.versionNumber, p1: esc(s.name) }) : (`v${v.versionNumber} — ${esc(s.name)}`)), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.2fef7ea329", { defaultValue: "<div style=\"display:grid;grid-template-columns:repeat(4,1fr);gap:10px 14px;margin-bottom:14px;font-size:12.5px\"> <div><div style=\"font-size:10px;color:var(--text-muted);text-transform:uppercase\">Version</div><div style=\"font-weight:600\">v{{p0}}</div></div> <div><div style=\"font-size:10px;color:var(--text-muted);text-transform:uppercase\">Saved</div><div>{{p1}}</div></div> <div><div style=\"font-size:10px;color:var(--text-muted);text-transform:uppercase\">By</div><div{{p2}}>{{p3}}</div></div> <div><div style=\"font-size:10px;color:var(--text-muted);text-transform:uppercase\">Note</div><div>{{p4}}</div></div> <div><div style=\"font-size:10px;color:var(--text-muted);text-transform:uppercase\">Version label</div><div>{{p5}}</div></div> <div><div style=\"font-size:10px;color:var(--text-muted);text-transform:uppercase\">Status</div><div>{{p6}}</div></div> <div><div style=\"font-size:10px;color:var(--text-muted);text-transform:uppercase\">Type</div><div>{{p7}}</div></div> <div><div style=\"font-size:10px;color:var(--text-muted);text-transform:uppercase\">Project</div><div>{{p8}}</div></div> <div style=\"grid-column:span 4\"><div style=\"font-size:10px;color:var(--text-muted);text-transform:uppercase\">Description</div><div>{{p9}}</div></div> </div> <h4 style=\"font-size:13px;margin:14px 0 6px\">Composition ({{p10}})</h4> <div class=\"table-wrap\" style=\"max-height:240px;overflow-y:auto\"><table style=\"font-size:12px\"><thead><tr><th>#</th><th>Ingredient</th><th>Amount</th><th>Unit</th><th>Role</th></tr></thead><tbody>{{p11}}</tbody></table></div> <h4 style=\"font-size:13px;margin:14px 0 6px\">Procedure ({{p12}})</h4> <div class=\"table-wrap\" style=\"max-height:240px;overflow-y:auto\"><table style=\"font-size:12px\"><thead><tr><th>#</th><th>Step</th><th>Conditions</th></tr></thead><tbody>{{p13}}</tbody></table></div>", p0: v.versionNumber, p1: shortDate(v.snapshotAt), p2: _fvByTitle(v), p3: esc(_fvByName(v)), p4: esc(v.changeNote||'—'), p5: esc(s.version||'—'), p6: esc(s.status||'—'), p7: esc(s.type||'—'), p8: esc(proj?.name||'—'), p9: esc(s.description||'—'), p10: (s.composition||[]).length, p11: compRows || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.bb589d0a71", { defaultValue: "<tr class=\"empty-row\"><td colspan=\"5\">No ingredients in this version.</td></tr>" }) : ('<tr class="empty-row"><td colspan="5">No ingredients in this version.</td></tr>')), p12: (s.steps||[]).length, p13: stepRows || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.9ce29cc0f0", { defaultValue: "<tr class=\"empty-row\"><td colspan=\"3\">No steps in this version.</td></tr>" }) : ('<tr class="empty-row"><td colspan="3">No steps in this version.</td></tr>')) }) : (`
    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px 14px;margin-bottom:14px;font-size:12.5px">
      <div><div style="font-size:10px;color:var(--text-muted);text-transform:uppercase">Version</div><div style="font-weight:600">v${v.versionNumber}</div></div>
      <div><div style="font-size:10px;color:var(--text-muted);text-transform:uppercase">Saved</div><div>${shortDate(v.snapshotAt)}</div></div>
      <div><div style="font-size:10px;color:var(--text-muted);text-transform:uppercase">By</div><div${_fvByTitle(v)}>${esc(_fvByName(v))}</div></div>
      <div><div style="font-size:10px;color:var(--text-muted);text-transform:uppercase">Note</div><div>${esc(v.changeNote||'—')}</div></div>
      <div><div style="font-size:10px;color:var(--text-muted);text-transform:uppercase">Version label</div><div>${esc(s.version||'—')}</div></div>
      <div><div style="font-size:10px;color:var(--text-muted);text-transform:uppercase">Status</div><div>${esc(s.status||'—')}</div></div>
      <div><div style="font-size:10px;color:var(--text-muted);text-transform:uppercase">Type</div><div>${esc(s.type||'—')}</div></div>
      <div><div style="font-size:10px;color:var(--text-muted);text-transform:uppercase">Project</div><div>${esc(proj?.name||'—')}</div></div>
      <div style="grid-column:span 4"><div style="font-size:10px;color:var(--text-muted);text-transform:uppercase">Description</div><div>${esc(s.description||'—')}</div></div>
    </div>
    <h4 style="font-size:13px;margin:14px 0 6px">Composition (${(s.composition||[]).length})</h4>
    <div class="table-wrap" style="max-height:240px;overflow-y:auto"><table style="font-size:12px"><thead><tr><th>#</th><th>Ingredient</th><th>Amount</th><th>Unit</th><th>Role</th></tr></thead><tbody>${compRows || '<tr class="empty-row"><td colspan="5">No ingredients in this version.</td></tr>'}</tbody></table></div>
    <h4 style="font-size:13px;margin:14px 0 6px">Procedure (${(s.steps||[]).length})</h4>
    <div class="table-wrap" style="max-height:240px;overflow-y:auto"><table style="font-size:12px"><thead><tr><th>#</th><th>Step</th><th>Conditions</th></tr></thead><tbody>${stepRows || '<tr class="empty-row"><td colspan="3">No steps in this version.</td></tr>'}</tbody></table></div>
  `)), null, true);
}

// The cost change a composition change makes, both priced at TODAY's ingredient prices, so the line shows what
// the change did (dogfood 11 Dec: a price-rise swap read as Removed + Added with no cost in sight).
// The version a batch was made on, once the formula has more than one; amber when it has moved on since
// (dogfood 11 Dec: after a glycerin swap, two in-progress batches were still on the old composition, unmarked).
function _fmBatchVerTag(b, f) {
  const n = b && b.formulaVersionNumber;
  if (!n || !f) return '';
  const last = (db.formulaVersions || []).reduce((m, v) => v && v.formulationId === f.id && v.versionNumber > m ? v.versionNumber : m, 0);
  if (last < 2) return '';
  const old = n < last;
  return ` <span class="fl-val" translate="no" style="font-size:11px;margin-left:4px;${old ? 'color:var(--dk-amber-fg, #b45309)' : 'color:var(--text-muted)'}"${old ? ` title="Made on v${n}; the formula is now v${last}"` : ''}>v${n}</span>`;
}

function _fvDiffCostHtml(oldSnap, newSnap) {
  if (typeof computeFormulationCost !== 'function' || typeof formatMoney !== 'function') return '';
  let a, b;
  try { a = computeFormulationCost({ ...newSnap, composition: oldSnap.composition || [] }, null, 'kg'); b = computeFormulationCost(newSnap, null, 'kg'); } catch (_) { return ''; }
  if (!a || !b || a.hidden || !(a.perKg > 0) || !(b.perKg > 0)) return '';
  const d = b.perKg - a.perKg;
  if (Math.abs(d) < 0.005) return '';
  const pct = 100 * d / a.perKg, col = d < 0 ? 'var(--success)' : 'var(--danger)';
  return `<div style="display:flex;gap:10px;align-items:baseline;padding:6px 0 0;font-size:12.5px"><span style="font-weight:600;min-width:80px">Cost / kg</span>
    <span translate="no">${formatMoney(a.perKg, a.currency)} <span class="fl-ar fl-ar-e"></span> <strong style="color:${col}">${formatMoney(b.perKg, b.currency)}</strong> (${d > 0 ? '+' : ''}${pct.toFixed(1)}%)</span>
    <span style="color:var(--text-muted);font-size:11.5px">at today's prices</span></div>`;
}

function diffFormulaVersion(versionId) {
  const v = getFormulaVersion(versionId);
  if (!v) return;
  const live = db.formulations.find(f => f.id === v.formulationId);
  if (!live) return;
  const oldSnap = v.snapshot;
  const newSnap = live;
  // Metadata diff
  const metaFields = ['name','version','status','type','description'];
  const metaRows = metaFields.map(field => {
    const a = (oldSnap[field] || '').toString();
    const b = (newSnap[field] || '').toString();
    if (a === b) return '';
    return `<tr><td><strong>${field}</strong></td><td style="color:var(--danger);text-decoration:line-through;font-family:monospace;font-size:12px">${esc(a) || '<em>empty</em>'}</td><td style="color:var(--success);font-family:monospace;font-size:12px">${esc(b) || '<em>empty</em>'}</td></tr>`;
  }).filter(Boolean).join('');
  // Composition diff — key by ingredientId or formulationId. Sub-formula
  // rows also report a pinned-version bump as a change ("v3 → v4").
  const compKey = c => c.ingredientId ? `ing:${c.ingredientId}` : `sub:${c.formulationId}`;
  const oldComp = new Map((oldSnap.composition || []).map(c => [compKey(c), c]));
  const newComp = new Map((newSnap.composition || []).map(c => [compKey(c), c]));
  const allKeys = new Set([...oldComp.keys(), ...newComp.keys()]);
  const compChanges = [];
  for (const key of allKeys) {
    const o = oldComp.get(key);
    const n = newComp.get(key);
    const c = o || n;
    const rowName = c.formulationId
      ? (db.formulations.find(g => g.id === c.formulationId)?.name || '[deleted sub-formula]')
      : (db.ingredients.find(x => x.id === c.ingredientId)?.name || c.ingredientId);
    if (o && !n) compChanges.push({ kind: 'removed', name: rowName, detail: `was ${o.amount} ${o.unit || ''}` });
    else if (!o && n) compChanges.push({ kind: 'added', name: rowName, detail: `${n.amount} ${n.unit || ''}` });
    else {
      const parts = [];
      if (o.amount !== n.amount) parts.push(`amount ${o.amount} → ${n.amount}`);
      if (o.unit   !== n.unit)   parts.push(`unit ${o.unit || '–'} → ${n.unit || '–'}`);
      if (o.role   !== n.role)   parts.push(`role ${o.role || '–'} → ${n.role || '–'}`);
      // Sub-formula version drift: pinned id in old vs live latest version of the sub.
      if (o.formulationId && o.subFormulaVersionId) {
        const liveVersions = db.formulaVersions.filter(v => v.formulationId === o.formulationId);
        const liveLatest = liveVersions[liveVersions.length - 1];
        const oldPinned  = getFormulaVersion(o.subFormulaVersionId);
        if (liveLatest && oldPinned && liveLatest.id !== oldPinned.id) {
          parts.push(`sub-formula v${oldPinned.versionNumber} → v${liveLatest.versionNumber}`);
        }
      }
      if (parts.length) compChanges.push({ kind: 'changed', name: rowName, detail: parts.join(' · ') });
    }
  }
  const kindColor = { added: 'var(--success)', removed: 'var(--danger)', changed: 'var(--primary)' };
  const kindLabel = { added: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.object.8200091e40", { defaultValue: "+ Added" }) : ('+ Added')), removed: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.object.3423bb929d", { defaultValue: "− Removed" }) : ('− Removed')), changed: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.object.7b5f87ab1c", { defaultValue: "∼ Changed" }) : ('∼ Changed')) };
  const compHtml = compChanges.length
    ? compChanges.map(c => `<div style="display:flex;gap:10px;align-items:baseline;padding:4px 0;border-bottom:1px solid var(--dk-line-soft, #f1f5f9)"><span style="color:${kindColor[c.kind]};font-weight:600;font-size:11.5px;min-width:80px">${kindLabel[c.kind]}</span><span style="font-weight:500">${esc(c.name)}</span><span style="color:var(--text-muted);font-size:12px">${esc(c.detail)}</span></div>`).join('')
    : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.3f553a6e60", { defaultValue: "<div style=\"color:var(--text-muted);font-style:italic\">No composition changes.</div>" }) : ('<div style="color:var(--text-muted);font-style:italic">No composition changes.</div>'));
  // Steps diff — match by position only
  const oldSteps = oldSnap.steps || [];
  const newSteps = newSnap.steps || [];
  const stepChanges = [];
  const maxLen = Math.max(oldSteps.length, newSteps.length);
  for (let i = 0; i < maxLen; i++) {
    const o = oldSteps[i];
    const n = newSteps[i];
    if (o && !n) stepChanges.push({ kind: 'removed', name: `Step ${i+1}`, detail: (o.description || '').slice(0, 80) });
    else if (!o && n) stepChanges.push({ kind: 'added', name: `Step ${i+1}`, detail: (n.description || '').slice(0, 80) });
    else if (JSON.stringify(o) !== JSON.stringify(n)) stepChanges.push({ kind: 'changed', name: `Step ${i+1}`, detail: `${(o.description || '').slice(0,40)} → ${(n.description || '').slice(0,40)}` });
  }
  const stepsHtml = stepChanges.length
    ? stepChanges.map(c => `<div style="display:flex;gap:10px;align-items:baseline;padding:4px 0;border-bottom:1px solid var(--dk-line-soft, #f1f5f9)"><span style="color:${kindColor[c.kind]};font-weight:600;font-size:11.5px;min-width:80px">${kindLabel[c.kind]}</span><span style="font-weight:500">${esc(c.name)}</span><span style="color:var(--text-muted);font-size:12px">${esc(c.detail)}</span></div>`).join('')
    : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.e8b1a80e43", { defaultValue: "<div style=\"color:var(--text-muted);font-style:italic\">No procedure changes.</div>" }) : ('<div style="color:var(--text-muted);font-style:italic">No procedure changes.</div>'));
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.9d7d283577", { defaultValue: "Diff — v{{p0}} <span class=\"fl-ar fl-ar-e\"></span> current", p0: v.versionNumber }) : (`Diff — v${v.versionNumber} <span class="fl-ar fl-ar-e"></span> current`)), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.0c38790f80", { defaultValue: "<div style=\"font-size:12px;color:var(--text-muted);margin-bottom:14px\">Comparing <strong>v{{p0}}</strong> ({{p1}} by {{p2}}) to the current saved state.{{p3}}</div> {{p4}} <h4 style=\"font-size:13px;margin:14px 0 6px\">Composition</h4> <div>{{p5}}</div>{{p6}}{{p7}} <h4 style=\"font-size:13px;margin:14px 0 6px\">Procedure</h4> <div>{{p8}}</div>", p0: v.versionNumber, p1: shortDate(v.snapshotAt), p2: esc(_fvByName(v)), p3: (() => {
      // Why it changed, in the editor's own words: the newest version's note describes the current state.
      const _all = (db.formulaVersions || []).filter(x => x && x.formulationId === v.formulationId && x.snapshot).sort((a, b) => (a.versionNumber || 0) - (b.versionNumber || 0));
      const _n = String((_all[_all.length - 1] || {}).changeNote || '').trim();
      return _n ? `<div style="margin-top:5px;font-style:italic;color:var(--dk-text-3, #475569)">“${esc(_n)}”</div>` : '';
    })(), p4: metaRows ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.7d00b5459b", { defaultValue: "<h4 style=\"font-size:13px;margin:0 0 6px\">Metadata</h4><table style=\"width:100%;font-size:12.5px;margin-bottom:14px\"><thead><tr><th style=\"text-align:left;padding-bottom:4px\">Field</th><th style=\"text-align:left;padding-bottom:4px\">Old</th><th style=\"text-align:left;padding-bottom:4px\">New</th></tr></thead><tbody>{{p0}}</tbody></table>", p0: metaRows }) : (`<h4 style="font-size:13px;margin:0 0 6px">Metadata</h4><table style="width:100%;font-size:12.5px;margin-bottom:14px"><thead><tr><th style="text-align:left;padding-bottom:4px">Field</th><th style="text-align:left;padding-bottom:4px">Old</th><th style="text-align:left;padding-bottom:4px">New</th></tr></thead><tbody>${metaRows}</tbody></table>`)) : '', p5: compHtml, p6: _fvDiffAllergenHtml(live, oldSnap, newSnap), p7: _fvDiffCostHtml(oldSnap, newSnap), p8: stepsHtml }) : (`
    <div style="font-size:12px;color:var(--text-muted);margin-bottom:14px">Comparing <strong>v${v.versionNumber}</strong> (${shortDate(v.snapshotAt)} by ${esc(_fvByName(v))}) to the current saved state.${(() => {
      // Why it changed, in the editor's own words: the newest version's note describes the current state.
      const _all = (db.formulaVersions || []).filter(x => x && x.formulationId === v.formulationId && x.snapshot).sort((a, b) => (a.versionNumber || 0) - (b.versionNumber || 0));
      const _n = String((_all[_all.length - 1] || {}).changeNote || '').trim();
      return _n ? `<div style="margin-top:5px;font-style:italic;color:var(--dk-text-3, #475569)">“${esc(_n)}”</div>` : '';
    })()}</div>
    ${metaRows ? `<h4 style="font-size:13px;margin:0 0 6px">Metadata</h4><table style="width:100%;font-size:12.5px;margin-bottom:14px"><thead><tr><th style="text-align:left;padding-bottom:4px">Field</th><th style="text-align:left;padding-bottom:4px">Old</th><th style="text-align:left;padding-bottom:4px">New</th></tr></thead><tbody>${metaRows}</tbody></table>` : ''}
    <h4 style="font-size:13px;margin:14px 0 6px">Composition</h4>
    <div>${compHtml}</div>${_fvDiffAllergenHtml(live, oldSnap, newSnap)}${_fvDiffCostHtml(oldSnap, newSnap)}
    <h4 style="font-size:13px;margin:14px 0 6px">Procedure</h4>
    <div>${stepsHtml}</div>
  `)), null, true);
}

// Allergens the change adds or takes away, as rows like the composition's (dogfood 12 Dec). Nothing when none moved.
function _fvDiffAllergenHtml(f, oldSnap, newSnap) {
  if (typeof flAllergenDelta !== 'function') return '';
  const d = flAllergenDelta(f, oldSnap.composition, newSnap.composition);
  const row = (kind, x) => `<div class="fv-diff-alg" style="display:flex;gap:10px;align-items:baseline;padding:4px 0"><span style="color:${kind === 'added' ? 'var(--danger)' : 'var(--text-muted)'};font-weight:600;font-size:11.5px;min-width:72px">${kind === 'added' ? '+ New' : '− Gone'}</span><span style="font-weight:600">${esc(x.label)}</span>${x.from.length ? `<span style="color:var(--text-muted);font-size:12px">from ${esc(x.from.join(', '))}</span>` : ''}</div>`;
  const rows = d.added.map(x => row('added', x)).concat(d.removed.map(x => row('removed', x)));
  return rows.length ? `<h4 style="font-size:13px;margin:14px 0 6px">Allergens</h4><div>${rows.join('')}</div>` : '';
}

// A food ingredient: nutrition on it (energy per 100 g, the Examples' food rows) or made from a Food & nutrition example.
function _fmIsFoodIng(ing) {
  if (!ing) return false;
  if ((ing.customFields || []).some(c => c && /^(energy|calories)$/i.test(String(c.name || '').trim()) && String(c.value ?? '').trim() !== '')) return true;
  const ex = ing.exampleKey && typeof _ingExCache !== 'undefined' && _ingExCache ? (_ingExCache.ingredients || []).find(e => e.key === ing.exampleKey) : null;
  return !!(ex && ex.category === 'Food & nutrition');
}

function restoreFormulaVersionUI(versionId) {
  const v = getFormulaVersion(versionId);
  if (!v) return;
  const f = (db.formulations || []).find(x => x.id === v.formulationId);
  // Approved (or released) work under Part 11 controls: a restore is a change like any other, so it asks for the
  // reason here, in place of the plain confirm (3C-6).
  if (f && typeof flReasonNeeded === 'function' && flReasonNeeded('formulation', f) && window.__pro && window.__pro.setReason) {
    const approved = flReviewState(f) === 'approved';
    promptModal({
      title: 'Reason for change',
      message: `Restore ${esc(f.uid || '')} · ${esc(f.name || '')} to v${v.versionNumber}? It ${approved ? 'is approved' : 'has an issued tech-transfer package'}. ` +
        `Restoring ${approved ? 'drops the approval and ' : ''}is recorded in the audit trail with your reason (Part 11 controls). The current state is kept as the next version.`,
      placeholder: 'e.g. v3 cracked in the cold-cure test; back to v2',
      confirmLabel: 'Restore',
      onSubmit: why => { window.__pro.setReason('formulation', f.id, why); restoreFormulaVersion(versionId); renderFormulationDetail(v.formulationId); },
    });
    return;
  }
  confirmDataAction({
    title: 'Restore version',
    message: `Restore this formula to v${v.versionNumber}? The current state will be preserved as the next version, so this is reversible.`,
    confirmLabel: 'Restore',
    onConfirm: () => { restoreFormulaVersion(versionId); renderFormulationDetail(v.formulationId); }
  });
}

// ============================================================
// MARGIN / TARGET-PRICE CALCULATOR
// Two-way: enter target price → see margin; or enter target margin
// → see suggested price. Saves to formulation.pricing.
// ============================================================
// Pricing per piece of product ('each', 1.16.20 26j): fill = how much goes in one piece ({value, unit}, 250 g or 50 mL),
// saved on f.pricing.fill. A piece costs the cost per fill unit × the fill, so a mL fill takes the same density the L basis does.
const FL_PRICING_FILL_UNITS = ['g', 'kg', 'oz', 'lb', 'mL', 'L'];
function _pricingFill(f) {
  const fl = f && f.pricing && f.pricing.fill, v = fl ? parseFloat(fl.value) : NaN;
  return (isFinite(v) && v > 0 && FL_PRICING_FILL_UNITS.includes(fl.unit)) ? { value: v, unit: fl.unit } : null;
}
// Cost of the formula per `basis` in `ccy`: { cost, summary } (cost null when it can't be worked out: no prices, no
// density for a volume basis, or 'each' with no fill yet).
function _pricingCostPer(f, basis, ccy) {
  if (basis === 'each') {
    const fill = _pricingFill(f);
    if (!fill) return { cost: null, summary: null, noFill: true };
    const summary = computeFormulationCost(f, ccy, fill.unit);
    // + parts counted per piece (1 wick per candle, 3 Dec).
    return { cost: summary.basisOk && summary.perBasis != null ? summary.perBasis * fill.value + (summary.countedPerPiece || 0) : null, summary };
  }
  const summary = computeFormulationCost(f, ccy, basis);
  return { cost: summary.basisOk ? summary.perBasis : null, summary };
}
// A first fill for 'each': this formula's latest batch made in pieces with a mass per piece, else nothing.
function _pricingFillGuess(f) {
  const bs = (db.batches || []).filter(b => b && b.formulationId === f.id && b.unitMass && parseFloat(b.unitMass.value) > 0 && FL_PRICING_FILL_UNITS.includes(b.unitMass.unit))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  if (bs.length) return { value: +bs[0].unitMass.value, unit: bs[0].unitMass.unit };
  // Else a recipe written by weight is one piece (226.8 g of candle, 1 wick, 1 jar): its mix weight (dogfood 5 Dec).
  const g = (typeof flOnePieceGrams === 'function') ? flOnePieceGrams({ ...f, pricing: null }) : null;
  return (g != null && isFinite(g) && g > 0) ? { value: +g.toFixed(2), unit: 'g' } : null;
}
// One piece by the recipe itself: a recipe that counts parts (1 egg, 1 jar, 1 wick) is written for one piece, so its
// mix weight is the fill. Null for a recipe with no counted row (10 kg of lotion makes many bottles).
function _pricingRecipeOnePiece(f) {
  const comp = (f && f.composition) || [];
  if (!comp.some(c => c && typeof flIsPieceUnit === 'function' && flIsPieceUnit(c.unit))) return null;
  const g = (typeof flOnePieceGrams === 'function') ? flOnePieceGrams({ ...f, pricing: null }) : null;
  return (g != null && isFinite(g) && g > 0) ? g : null;
}
// The saved fill disagrees with the recipe (Jun, 5 Dec: "of 1 kg" on a 384 g egg drink, so the per-piece cost
// counted 2.6x the mix). Offer the recipe's weight; never change it unasked.
function _pricingFillMismatchHtml(f) {
  const rg = _pricingRecipeOnePiece(f), fg = flOnePieceGrams(f), fill = _pricingFill(f);
  if (!rg || !fg || !fill || Math.abs(fg - rg) / rg <= 0.02) return '';
  const show = rg >= 1000 ? { v: +(rg / 1000).toFixed(3), u: 'kg' } : { v: +rg.toFixed(1), u: 'g' };
  return `<div id="margin-fill-mismatch" style="margin:-8px 0 12px;font-size:12px;color:var(--dk-amber-fg, #92400e)">The recipe makes ${show.v} ${show.u} per piece, not ${esc(String(fill.value))} ${esc(fill.unit)}. <button class="btn btn-secondary btn-sm btn-mini" style="font-size:11px;padding:1px 8px;margin-left:4px" onclick="_pricingUseRecipeFill('${f.id}', ${show.v}, '${show.u}')">Use ${show.v} ${show.u}</button></div>`;
}
function _pricingUseRecipeFill(formulationId, v, u) {
  const a = document.getElementById('margin-fill-val'), b = document.getElementById('margin-fill-unit');
  if (!a || !b) return;
  a.value = v; b.value = u;
  setPricingFill(formulationId);
}
function _marginPanelHtml(f) {
  if (typeof computeFormulationCost !== 'function' || (typeof flCostHidden === 'function' && flCostHidden())) return '';   // 0267: no sell price or margin for a Viewer with cost hidden
  const pricing = f.pricing || {};
  const priceBasis = pricing.basisUnit || flCostBasisFor(f);
  const priceCcy   = pricing.currency  || f.costCurrency  || 'USD';
  // Recompute cost in the chosen pricing basis + currency so the
  // displayed "cost basis" matches what target price / profit use.
  const pc = _pricingCostPer(f, priceBasis, priceCcy);
  const cost = pc.cost;
  if (!pc.noFill && (cost == null || cost <= 0)) return '';
  // Without a priced recipe the panel stays hidden; with 'each' and no fill it shows and asks for the fill.
  if (pc.noFill && !(computeFormulationCost(f, priceCcy, 'kg').perKg > 0)) return '';
  const targetPrice  = pricing.targetPrice != null ? +(+pricing.targetPrice).toPrecision(6) : '';   // never 0.32828250000000003
  const targetMargin = pricing.targetMargin ?? '';
  const basisLabel = priceBasis === 'each' ? 'piece' : priceBasis;
  const fill = _pricingFill(f);

  const basisOptions = (typeof COST_BASIS_UNITS !== 'undefined' ? COST_BASIS_UNITS : ['kg','lb','ton','L']).concat(['each'])
    .map(u => `<option value="${u}"${u===priceBasis?' selected':''}>${u === 'each' ? 'each (piece)' : u}</option>`).join('');
  const fillHtml = priceBasis !== 'each' ? '' : `
          <span class="pbb-label">of</span>
          <input id="margin-fill-val" type="number" step="any" min="0" value="${fill ? fill.value : ''}" placeholder="e.g. 250" aria-label="Fill per piece"
                 onchange="setPricingFill('${f.id}')" style="width:80px;padding:3px 8px;border:1px solid var(--border);border-radius:6px;font-size:13px" />
          <select id="margin-fill-unit" class="cost-basis-select pbb-select" style="min-width:60px" onchange="setPricingFill('${f.id}')" aria-label="Fill unit">${FL_PRICING_FILL_UNITS.map(u => `<option value="${u}"${(fill ? fill.unit : 'g') === u ? ' selected' : ''}>${u}</option>`).join('')}</select>`;
  const ccyOptions = (typeof COST_CURRENCIES !== 'undefined' ? COST_CURRENCIES : [{code:'USD',symbol:'$'}])
    .map(c => `<option value="${c.code}"${c.code===priceCcy?' selected':''}>${c.code} ${c.symbol}</option>`).join('');

  return `
    <div class="card" id="form-margin-panel" style="margin-bottom:16px">
      <div class="card-header">
        <h2>Pricing &amp; Margin</h2>
        <span id="margin-saved" class="fl-saved-tick" role="status"></span>
      </div>
      <div class="card-body">
        <div class="pricing-basis-bar">
          <span class="pbb-label">Cost basis</span>
          <strong class="pbb-value">${cost != null && cost > 0 ? formatMoney(cost, priceCcy) : '—'}</strong>
          <span class="pbb-label">per</span>
          <select class="cost-basis-select pbb-select" onchange="setPricingBasis('${f.id}', this.value)" title="Per-unit basis for target price and profit">${basisOptions}</select>${fillHtml}
          <span class="pbb-label">in</span>
          <select class="cost-basis-select pbb-select" onchange="setPricingCurrency('${f.id}', this.value)" title="Currency for target price and profit">${ccyOptions}</select>
          <span class="pbb-hint">All four fields below use this per-unit &amp; currency</span>
        </div>
        ${priceBasis === 'each' && !pc.noFill ? _pricingFillMismatchHtml(f) : ''}
        ${pc.noFill ? `<div id="margin-fill-ask" style="margin:-8px 0 12px;font-size:12px;color:var(--dk-amber-fg, #92400e)">Enter how much goes in one piece to price it.</div>` : ''}
        ${priceBasis === 'each' && pc.summary && !pc.summary.basisOk ? `<div style="margin:-8px 0 12px;font-size:12px;color:var(--dk-amber-fg, #92400e)">A fill in ${esc(fill.unit)} needs a density for every ingredient.</div>` : ''}
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:14px 18px;align-items:end">
          <div>
            <label style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em">Target sell price / ${esc(basisLabel)}</label>
            <input id="margin-price" type="number" step="0.01" min="0" value="${targetPrice}"
                   oninput="updateMarginCalc('${f.id}', 'price', false)" onchange="updateMarginCalc('${f.id}', 'price')"
                   style="width:100%;padding:6px 8px;border:1px solid var(--border);border-radius:10px;font-size:14px;margin-top:4px" />
          </div>
          <div>
            <label style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em">Target margin (%)</label>
            <input id="margin-pct" type="number" step="0.1" min="-99" max="99" value="${targetMargin}"
                   oninput="updateMarginCalc('${f.id}', 'margin', false)" onchange="updateMarginCalc('${f.id}', 'margin')"
                   style="width:100%;padding:6px 8px;border:1px solid var(--border);border-radius:10px;font-size:14px;margin-top:4px" />
          </div>
          <div>
            <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em">Profit / ${esc(basisLabel)}</div>
            <div id="margin-profit" style="font-size:18px;font-weight:700;color:var(--text);margin-top:8px">—</div>
          </div>
          <div>
            <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em">Markup</div>
            <div id="margin-markup" style="font-size:18px;font-weight:700;margin-top:8px">—</div>
          </div>
        </div>
        <div style="margin-top:10px;font-size:11px;color:var(--text-muted)">
          Type a price OR a margin — the other field is computed. Change the per-unit or currency in the header to switch bases; saved values auto-convert.
        </div>
      </div>
    </div>`;
}

// Persist a direct-mutation formulation edit AND enqueue a cloud sync.
// These setters deliberately bypass updateFormulation (to skip its
// audit-log entry for high-frequency UI tweaks like cost basis / pricing),
// but the change must still propagate to other workspace members — so
// stamp updatedAt (for LWW) and fire the Pro sync hook.
// "✓ Saved" beside a field that saves on its own (pricing, the label's serving): shown for a moment after the save.
function flSavedTick(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.dbb661fb98", { defaultValue: "✓ Saved" }) : ('✓ Saved'));
  el.classList.remove('on'); void el.offsetWidth; el.classList.add('on');
  clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('on'), 2200);
}
function _fmlSyncSave(f, keys) { return _persistAndSync('formulation', f, keys) === true; }   // see _persistAndSync (db.js); true = saved

function updateMarginCalc(formulationId, driver, persist) {
  // Typing recomputes the display only (oninput passes false); the value is saved once, when the field is done
  // (onchange: Enter, Tab or clicking away). It used to save on every keystroke: "12.50" was five saves, five History
  // rows, and the first one dropped an approved formula's approval (Jun, 22 Oct).
  if (persist === undefined) persist = true;
  const f = db.formulations.find(x => x.id === formulationId);
  if (!f) return;
  const pricing = f.pricing || {};
  const priceBasis = pricing.basisUnit || flCostBasisFor(f);
  const priceCcy   = pricing.currency  || f.costCurrency  || 'USD';
  const cost = _pricingCostPer(f, priceBasis, priceCcy).cost;
  if (cost == null || cost <= 0) return;

  const priceEl  = document.getElementById('margin-price');
  const marginEl = document.getElementById('margin-pct');
  const profitEl = document.getElementById('margin-profit');
  const markupEl = document.getElementById('margin-markup');

  let price = parseFloat(priceEl.value);
  let margin = parseFloat(marginEl.value);

  if (driver === 'price' && isFinite(price)) {
    margin = (price - cost) / price * 100;
    marginEl.value = isFinite(margin) ? margin.toFixed(1) : '';
  } else if (driver === 'margin' && isFinite(margin)) {
    if (margin >= 100) margin = 99.9;
    price = cost / (1 - margin / 100);
    priceEl.value = isFinite(price) ? price.toFixed(2) : '';
  }

  if (isFinite(price) && price > 0) {
    const profit = price - cost;
    const markup = (profit / cost) * 100;
    profitEl.textContent = formatMoney(profit, priceCcy);
    profitEl.style.color = profit >= 0 ? 'var(--primary)' : 'var(--danger)';
    markupEl.textContent = isFinite(markup) ? markup.toFixed(1) + '%' : '—';
  } else {
    profitEl.textContent = '—';
    profitEl.style.color = 'var(--primary)';
    markupEl.textContent = '—';
  }

  // Display-only recompute (render-init): never write back to the formula.
  if (!persist) return;

  f.pricing = {
    ...(pricing.fill ? { fill: pricing.fill } : {}),
    targetPrice:  isFinite(price)  ? price  : null,
    targetMargin: isFinite(margin) ? margin : null,
    currency:     priceCcy,
    basisUnit:    priceBasis,
    updatedAt:    new Date().toISOString(),
  };
  if (_fmlSyncSave(f, ['pricing'])) flSavedTick('margin-saved');
}

function setPricingBasis(formulationId, basis) {
  const f = db.formulations.find(x => x.id === formulationId);
  if (!f) return;
  const prev = f.pricing?.basisUnit || flCostBasisFor(f);
  // Convert saved target price to the new per-basis so the meaning stays the
  // same (e.g. "$1.50/kg" → "$0.68/lb" — still the same target).
  if (basis === 'each' && !_pricingFill(f)) {
    const guess = _pricingFillGuess(f);
    if (guess) f.pricing = { ...(f.pricing||{}), fill: guess };
  }
  if (f.pricing?.targetPrice != null && prev !== basis) {
    // Convert through the cost in each basis, so a piece, a mL fill or an estimated density convert the way the panel
    // shows them. No cost either side (an 'each' with no fill yet): the number stays as typed.
    const ccy = f.pricing.currency || f.costCurrency || 'USD';
    const cFrom = _pricingCostPer(f, prev, ccy).cost, cTo = _pricingCostPer(f, basis, ccy).cost;
    const conv = (cFrom > 0 && cTo > 0) ? f.pricing.targetPrice * cTo / cFrom : null;
    if (conv != null) f.pricing = { ...f.pricing, targetPrice: +conv.toFixed(4), basisUnit: basis };
    else f.pricing = { ...(f.pricing||{}), basisUnit: basis };
  } else {
    f.pricing = { ...(f.pricing||{}), basisUnit: basis };
  }
  const saved = _fmlSyncSave(f, ['pricing']);
  renderFormulationDetail(f.id);
  if (saved) flSavedTick('margin-saved');
}

// The fill per piece changed: the sell price per piece stays as typed and the margin follows the new cost.
function _pricingFillConvert(v, from, to) {
  const M = typeof MASS_TO_KG !== 'undefined' ? MASS_TO_KG : {}, V = typeof VOL_TO_L !== 'undefined' ? VOL_TO_L : {};
  const x = (from in M && to in M) ? v * M[from] / M[to] : (from in V && to in V) ? v * V[from] / V[to] : null;
  return (x != null && isFinite(x) && x > 0) ? Number(x.toPrecision(4)) : null;
}
function setPricingFill(formulationId) {
  const f = db.formulations.find(x => x.id === formulationId);
  if (!f) return;
  let v = parseFloat(document.getElementById('margin-fill-val')?.value);
  const unit = document.getElementById('margin-fill-unit')?.value || 'g';
  // A unit switch converts the fill (dogfooding 3 Dec: 226.8 g switched to oz stayed 226.8, so a candle cost
  // $48.76 and a -306% margin was saved). Mass to mass and volume to volume; across the two the number stays.
  const old = f.pricing && f.pricing.fill;
  if (old && old.unit !== unit && isFinite(v) && v === parseFloat(old.value)) {
    const conv = _pricingFillConvert(v, old.unit, unit);
    if (conv != null) v = conv;
  }
  const pr = { ...(f.pricing||{}) };
  if (isFinite(v) && v > 0) pr.fill = { value: v, unit }; else delete pr.fill;
  const ccy = pr.currency || f.costCurrency || 'USD';
  f.pricing = pr;
  const cost = _pricingCostPer(f, 'each', ccy).cost, price = parseFloat(pr.targetPrice);
  if (cost > 0 && isFinite(price) && price > 0) f.pricing = { ...pr, targetMargin: (price - cost) / price * 100 };
  const saved = _fmlSyncSave(f, ['pricing']);
  renderFormulationDetail(f.id);
  if (saved) flSavedTick('margin-saved');
}

function setPricingCurrency(formulationId, currency) {
  const f = db.formulations.find(x => x.id === formulationId);
  if (!f) return;
  const prev = f.pricing?.currency || f.costCurrency || 'USD';
  if (f.pricing?.targetPrice != null && prev !== currency) {
    const conv = convertCurrencySync(f.pricing.targetPrice, prev, currency);
    if (conv != null) f.pricing = { ...f.pricing, targetPrice: +conv.toFixed(4), currency };
    else f.pricing = { ...(f.pricing||{}), currency };
  } else {
    f.pricing = { ...(f.pricing||{}), currency };
  }
  const saved = _fmlSyncSave(f, ['pricing']);
  renderFormulationDetail(f.id);
  if (saved) flSavedTick('margin-saved');
}

// Scale-to-batch state, keyed by formula id, persisted to localStorage
// (kept out of the formula record so it doesn't bloat exports / cloud
// sync). { [formulaId]: { amount: number, unit: string } }. Absent =
// column hidden.
let _compScale = (function () {
  try { return JSON.parse(localStorage.getItem('formlab_comp_scale') || '{}') || {}; }
  catch { return {}; }
})();
function _persistCompScale() {
  try { localStorage.setItem('formlab_comp_scale', JSON.stringify(_compScale)); } catch {}
}
// Mass + volume units offered in the Scale-to control. Curated subset
// of the cost engine's known units (the ones a formulator picks for a
// batch size).
const _COMP_SCALE_UNITS = ['g', 'kg', 'mg', 'lb', 'oz', 'ton', 'mL', 'L', 'gal'];

// Canonical default unit when no scale state exists yet for this formula.
// MUST match what the unit <select> renders below (its first option) so the
// dropdown the user sees and the state we save always agree.
const _COMP_SCALE_DEFAULT_UNIT = _COMP_SCALE_UNITS[0];

// Read the unit <select>'s current DOM value. Source of truth for the
// user's visible choice. Fall back to the canonical default in the
// (defensive) case where the select isn't in the DOM (early call, tests).
function _compScaleDomUnit() {
  const dom = (typeof document !== 'undefined') ? document.getElementById('comp-scale-unit') : null;
  return (dom && dom.value) || _COMP_SCALE_DEFAULT_UNIT;
}
function setCompScaleAmount(fId, val) {
  const amt = parseFloat(val);
  const cur = _compScale[fId] || { unit: _compScaleDomUnit() };
  if (!isFinite(amt) || amt <= 0) { delete _compScale[fId]; }
  else _compScale[fId] = { amount: amt, unit: cur.unit || _compScaleDomUnit(), ...(cur.forceUnit ? { forceUnit: true } : {}) };   // typed: yours, no longer seeded
  _persistCompScale();
  if (typeof document !== 'undefined') document.querySelectorAll('.comp-scale-seed').forEach(el => el.remove());
  const f = db.formulations.find(x => x.id === fId);
  if (f) _refreshCompositionTable(f);
}
function setCompScaleUnit(fId, unit) {
  const cur = _compScale[fId];
  if (!cur) { _compScale[fId] = { amount: 0, unit }; }   // unit chosen before amount
  else cur.unit = unit;
  _persistCompScale();
  // Clear per-cell unit overrides on global-unit change — they were
  // chosen RELATIVE to the previous global unit and no longer carry
  // meaningful intent. Without this, rows that had a sticky cell-
  // level override (e.g. user clicked to lock that row to 'g') would
  // keep showing in the old unit while siblings flip to the new
  // global, looking like a half-broken refresh.
  // Matches the clear-on-clear behavior in clearCompScale below.
  if (typeof _batchCellUnit !== 'undefined') {
    const prefix = fId + '::';
    [..._batchCellUnit.keys()].forEach(k => { if (k.startsWith(prefix)) _batchCellUnit.delete(k); });
  }
  const f = db.formulations.find(x => x.id === fId);
  if (f && _compScale[fId]?.amount > 0) _refreshCompositionTable(f);
}

// Toggle smartScaleAmount auto-pick on/off for the Batch column. When
// off (forceUnit=true), every row displays in the global unit so the
// column reads uniformly ("everything's in kg") at the cost of trace
// rows getting tiny decimals like 0.000006 kg. When on (forceUnit=false,
// the default), each row picks the most readable unit independently so
// 0.6 kg flips to 600 g — easier to read at human scale but mixes
// units across rows. Persists per-formula via _compScale.
function setCompScaleForceUnit(fId, force) {
  const cur = _compScale[fId];
  if (!cur) { _compScale[fId] = { amount: 0, unit: _COMP_SCALE_DEFAULT_UNIT, forceUnit: !!force }; }
  else cur.forceUnit = !!force;
  _persistCompScale();
  // Also drop per-cell overrides — when forcing uniform display, any
  // sticky locked cells should release; when releasing forcing, the
  // user gets the auto-pick back from a clean slate.
  if (typeof _batchCellUnit !== 'undefined') {
    const prefix = fId + '::';
    [..._batchCellUnit.keys()].forEach(k => { if (k.startsWith(prefix)) _batchCellUnit.delete(k); });
  }
  const f = db.formulations.find(x => x.id === fId);
  if (f && _compScale[fId]?.amount > 0) _refreshCompositionTable(f);
}
// Into a sub-formula with the parent scaled (Jun 16 Dec): the sub-formula opens scaled to what this batch needs of it
// (20 kg of paint at 58% mill base → 11.6 kg of mill base), in the parent's unit, with a chip saying so. The seed lives
// only while you are on that page from here: back on the parent (its own scale untouched) or anywhere else, it goes,
// and a scale the sub-formula had of its own comes back.
let _compSeedLive = null;
function _compOpenSub(parentId, origIdx, subId, rowSel) {
  const f = db.formulations.find(x => x.id === parentId), st = _compScale[parentId];
  if (f && st && st.amount > 0 && typeof scaleToWeighout === 'function') {
    const row = (f.composition || [])[origIdx];
    const sc = scaleToWeighout(f, st.amount, st.unit);
    const v = row && sc && sc.byRow ? sc.byRow.get(row) : null;
    if (v != null && isFinite(v) && v > 0) {
      _compSeedScale(f, subId, v, st, _compRowShown(f, origIdx, v, st));
      navigateWithReturn('formulation-detail', { id: subId, tab: 'composition' }, rowSel);   // where the scaled amounts are
      return;
    }
  }
  navigateWithReturn('formulation-detail', subId, rowSel);
}
// A sub-sub-formula from an expanded row (Jun 16 Dec): its share of the whole formula (by mass) times the top formula's
// batch. A batch in a volume unit goes through the rolled-up densities (top's volume → kg → its share → the sub's L).
function _compOpenSubAt(topId, subId, frac) {
  const top = db.formulations.find(x => x.id === topId), st = _compScale[topId];
  const sub = db.formulations.find(x => x.id === subId);
  let amt = null;
  if (top && sub && st && st.amount > 0 && frac > 0 && typeof MASS_TO_KG !== 'undefined') {
    if (MASS_TO_KG[st.unit]) amt = st.amount * frac;
    else if (typeof VOL_TO_L !== 'undefined' && VOL_TO_L[st.unit] && typeof _rolledUpDensity === 'function') {
      const dTop = _rolledUpDensity(top), dSub = _rolledUpDensity(sub);   // kg/L
      if (dTop > 0 && dSub > 0) amt = st.amount * VOL_TO_L[st.unit] * dTop * frac / dSub / VOL_TO_L[st.unit];
    }
  }
  if (amt != null && isFinite(amt) && amt > 0) {
    _compSeedScale(top, subId, amt, st, _compRowShown(top, null, amt, st));
    navigateWithReturn('formulation-detail', { id: subId, tab: 'composition' });
    return;
  }
  navigate('formulation-detail', subId);
}
// The amount as the parent's Batch column shows it for that row (Jun 16 Dec: "can we carry row's unit too?"): a row
// picked into mL, auto-picked into g (0.6 kg → 600 g), or the batch unit when Force global unit is on.
function _compRowShown(f, origIdx, v, st) {
  const ok = u => _COMP_SCALE_UNITS.includes(u);
  const picked = origIdx != null && typeof _batchCellUnit !== 'undefined' ? _batchCellUnit.get(_batchCellKey(f.id, origIdx)) : null;
  if (picked && picked !== 'auto' && ok(picked) && typeof MASS_TO_KG !== 'undefined') {
    const bM = st.unit in MASS_TO_KG, tM = picked in MASS_TO_KG;
    const bF = bM ? MASS_TO_KG[st.unit] : VOL_TO_L[st.unit], tF = tM ? MASS_TO_KG[picked] : VOL_TO_L[picked];
    if (bF && tF && bM === tM) return { value: v * bF / tF, unit: picked };
    const row = (f.composition || [])[origIdx], d = row && typeof _fmRowDensity === 'function' ? _fmRowDensity(row) : null;
    if (bF && tF && d > 0) return { value: (bM ? v * bF / d : v * bF * d) / tF, unit: picked };
  }
  if (st.forceUnit || typeof smartScaleAmount !== 'function') return { value: v, unit: st.unit };
  const s = smartScaleAmount(v, st.unit);
  return s && ok(s.unit) && isFinite(s.value) ? s : { value: v, unit: st.unit };
}
function _compSeedScale(f, subId, v, st, shown) {
  if (shown && shown.unit && shown.unit !== st.unit) { v = shown.value; st = { ...st, unit: shown.unit }; }
  const prev = _compScale[subId] && !_compScale[subId].seeded ? _compScale[subId] : (_compScale[subId] && _compScale[subId].seeded ? _compScale[subId].seeded.prev : null);
  const top = _compScale[f.id] || st;   // the chip names the parent's own batch
  _compScale[subId] = { amount: +v.toPrecision(6), unit: st.unit, forceUnit: !!st.forceUnit,
    seeded: { from: f.id, name: f.name || f.uid || '', amount: top.amount, unit: top.unit, prev: prev || null } };
  _compSeedLive = subId;
  _persistCompScale();
}
// Each formula page render: a seed survives only on the sub-formula it was made for, reached from its parent.
function _compSeedSweep(id) {
  let changed = false;
  Object.keys(_compScale).forEach(k => {
    const e = _compScale[k];
    if (!e || !e.seeded || (k === id && _compSeedLive === id)) return;
    if (e.seeded.prev) _compScale[k] = e.seeded.prev; else delete _compScale[k];
    changed = true;
  });
  if (_compSeedLive !== id) _compSeedLive = null;
  if (changed) _persistCompScale();
}
function clearCompScale(fId) {
  delete _compScale[fId];
  _persistCompScale();
  // Reset the scale input's visible text. Without this, the value the
  // user typed (e.g. "500") stays in the box even after × clear wipes
  // the state — the cursor-fix refactor (#26) intentionally never
  // rebuilds this input, so we have to clear it explicitly. Otherwise
  // the next keystroke appends to the old number ("500" + "3" → 5003).
  const inp = document.getElementById('comp-scale-input');
  if (inp) inp.value = '';
  // Drop any per-cell unit overrides for this formula's Batch column.
  // They're no longer visible (Batch column gone) and would surprise
  // the user if they re-activate scale-to-batch later and find cells
  // still locked to a unit they don't remember picking.
  if (typeof _batchCellUnit !== 'undefined') {
    const prefix = fId + '::';
    [..._batchCellUnit.keys()].forEach(k => { if (k.startsWith(prefix)) _batchCellUnit.delete(k); });
  }
  const f = db.formulations.find(x => x.id === fId);
  if (f) _refreshCompositionTable(f);
}

// Build a "show your work" tooltip for the % of Total cell. Returns '' for
// the trivial case where the row's input unit already IS the basis (a wt%
// row shown as weight %, a vol% row shown as volume %) — those need no
// explanation. Otherwise spells out the conversion: absolute amount →
// mass/volume (via density where needed) → divided by the total.
function _pctCalcTitle(fr, basis, pctStr, totals) {
  if (!fr || pctStr === '—') return '';
  const nf = n => (n == null || !isFinite(n)) ? '?' : String(+(+n).toPrecision(4));
  const unit = fr.unit || '';
  if (basis === 'amount') {
    return `${nf(fr.amount)} ${unit} ÷ ${nf(totals.totalAmount)} (sum of all amounts) = ${pctStr}`;
  }
  if (basis === 'mass') {
    if (fr.kind === 'wt-frac') return '';  // input wt% already is the mass %
    if (fr.kind === 'mass-abs')
      return `Mass %\n${nf(fr.amount)} ${unit} = ${nf(fr.massKg)} kg\n${nf(fr.massKg)} kg ÷ ${nf(totals.totalMassKg)} kg (total) = ${pctStr}`;
    if (fr.kind === 'vol-abs')
      return `Mass % (converted via density)\n${nf(fr.amount)} ${unit} × ${nf(fr.density)} kg/L = ${nf(fr.massKg)} kg\n${nf(fr.massKg)} kg ÷ ${nf(totals.totalMassKg)} kg (total) = ${pctStr}`;
    if (fr.kind === 'vol-frac')
      return `Mass % (converted from vol% via density ${nf(fr.density)} kg/L) = ${pctStr}`;
    return '';
  }
  if (basis === 'volume') {
    if (fr.kind === 'vol-frac') return '';  // input vol% already is the volume %
    if (fr.kind === 'vol-abs')
      return `Volume %\n${nf(fr.amount)} ${unit} = ${nf(fr.volL)} L\n${nf(fr.volL)} L ÷ ${nf(totals.totalVolL)} L (total) = ${pctStr}`;
    if (fr.kind === 'mass-abs')
      return `Volume % (converted via density)\n${nf(fr.amount)} ${unit} ÷ ${nf(fr.density)} kg/L = ${nf(fr.volL)} L\n${nf(fr.volL)} L ÷ ${nf(totals.totalVolL)} L (total) = ${pctStr}`;
    if (fr.kind === 'wt-frac')
      return `Volume % (converted from wt% via density ${nf(fr.density)} kg/L) = ${pctStr}`;
    return '';
  }
  return '';
}

// Build a multi-unit tooltip for a Batch-column cell. Shows the value in
// 4-5 readable units within its dimension plus a "% of batch" line so a
// formulator can quickly cross-read one row's amount without changing
// the whole column's display unit. Cross-dimension equivalents
// (mass ↔ volume) are intentionally NOT included here — they need the
// row's ingredient density and most users already have the % of Total
// (by weight / volume / amount) column for that comparison.
//
// Returns '' when the unit isn't mass or volume, or value is not finite.
// Uses real newlines — most browsers render those as line breaks inside
// the title attribute, giving a multi-line popover.
// Per-cell display-unit override for the Batch column. Click any Batch
// cell to cycle through a small unit ladder for that row; choice lasts
// the session but isn't persisted (no schema change, no localStorage —
// behaves like a transient view setting). Key: `${formulaId}::${origIdx}`.
// Value: a unit name from _BATCH_CELL_CYCLE_MASS or _VOL, or 'auto' to
// fall back to smartScaleAmount.
const _BATCH_CELL_CYCLE_MASS = ['auto', 'mg', 'g', 'kg', 'oz', 'lb'];
const _BATCH_CELL_CYCLE_VOL  = ['auto', 'mL', 'L', 'fl_oz', 'qt', 'gal'];
const _batchCellUnit = new Map();
function _batchCellKey(formulaId, origIdx) { return `${formulaId}::${origIdx}`; }

// Which units a cell can cycle through. Default = the batch's OWN category
// (a weight batch → weights, a volume batch → volumes), which is a pure,
// always-valid conversion. When the ingredient carries a DENSITY, also offer
// the OTHER category — real batches mix solids into liquids, and a technician
// may weigh a solid but dispense a liquid by volume. Cells without a density
// stay category-locked (there's no honest way to cross-convert them).
function _batchCellCycleFor(batchUnit, hasDensity) {
  const isMass = (typeof MASS_TO_KG !== 'undefined') && (batchUnit in MASS_TO_KG);
  const own = isMass ? _BATCH_CELL_CYCLE_MASS : _BATCH_CELL_CYCLE_VOL;
  if (!hasDensity) return own;
  const other = (isMass ? _BATCH_CELL_CYCLE_VOL : _BATCH_CELL_CYCLE_MASS).slice(1); // drop the extra 'auto'
  return own.concat(other);
}

// Click handler for a Batch cell. Cycles the cell's display unit forward,
// then surgically refreshes just the table region so the input above
// keeps its focus (matches the cursor-fix pattern). Called from the
// cell's onclick attribute.
function _cycleBatchCellUnit(formulaId, origIdx, batchUnit) {
  const f = (typeof db !== 'undefined') && (db.formulations || []).find(x => x.id === formulaId);
  const c = f && (f.composition || [])[origIdx];
  const d = (c && typeof _fmRowDensity === 'function') ? _fmRowDensity(c) : null;
  const cycle = _batchCellCycleFor(batchUnit, !!(d && d > 0));
  const key = _batchCellKey(formulaId, origIdx);
  const cur = _batchCellUnit.get(key) || 'auto';
  const curIdx = cycle.indexOf(cur);
  const next = cycle[((curIdx < 0 ? 0 : curIdx) + 1) % cycle.length];
  if (next === 'auto') _batchCellUnit.delete(key);
  else _batchCellUnit.set(key, next);
  if (f && typeof _refreshCompositionTable === 'function') _refreshCompositionTable(f);
}

function _batchCellTooltip(value, batchUnit, batchTotal) {
  if (!isFinite(value)) return '';
  const massSet = (typeof MASS_TO_KG !== 'undefined') ? MASS_TO_KG : null;
  const volSet  = (typeof VOL_TO_L   !== 'undefined') ? VOL_TO_L   : null;
  const isMass = massSet && (batchUnit in massSet);
  const isVol  = volSet  && (batchUnit in volSet);
  if (!isMass && !isVol) return '';
  // Curated unit ladders — broadly familiar across regions, span 6 orders
  // of magnitude. Imperial units alongside SI so a US formulator and a
  // metric formulator both see something they recognize.
  const units = isMass ? ['mg', 'g', 'kg', 'oz', 'lb'] : ['mL', 'L', 'fl_oz', 'qt', 'gal'];
  const table = isMass ? massSet : volSet;
  const baseFactor = table[batchUnit];
  const baseValue = value * baseFactor; // kg or L

  const fmt = (n) => {
    if (n === 0) return '0';
    const a = Math.abs(n);
    if (a >= 1000)  return (+n.toFixed(0)).toString();
    if (a >= 100)   return (+n.toFixed(1)).toString();
    if (a >= 1)     return (+n.toFixed(2)).toString();
    if (a >= 0.01)  return (+n.toFixed(3)).toString();
    if (a >= 0.001) return (+n.toFixed(4)).toString();
    return n.toPrecision(3);
  };

  const equivLine = units
    .filter(u => table[u])
    .map(u => `${fmt(baseValue / table[u])} ${u}`)
    .join('  ·  ');

  const lines = [equivLine];
  const tot = parseFloat(batchTotal);
  if (isFinite(tot) && tot > 0) {
    const pct = (value / tot) * 100;
    lines.push(`${fmt(pct)}% of ${fmt(tot)} ${batchUnit} batch`);
  }
  return lines.join('\n');
}

function renderCompositionTable(f) {
  const comp = f.composition || [];
  // Reactive groups (js/reactive.js): an eq column while the formula holds a reacting pair.
  const rxGroups = typeof flRxEqGroups === 'function' ? flRxEqGroups(f) : null;
  const rxEq = rxGroups ? flRxRowEq(comp, rxGroups) : null;
  // A counted row beside % rows (1 wick) stays out of the total (flCountedAside, Jun 3 Dec).
  const _compAside = typeof flCountedAside === 'function' ? flCountedAside(comp) : new Set();
  const _compAsideNoun = comp.some(c => /^(%|wt|vol)/i.test(String(c.unit || 'wt%').trim())) ? '100%' : 'total';
  const totalAmount = comp.reduce((s, c) => s + (_compAside.has(c) ? 0 : (parseFloat(c.amount) || 0)), 0);
  // Scale-to-batch column state for this formula.
  const scaleState = _compScale[f.id] || null;
  const scaleActive = !!(scaleState && scaleState.amount > 0);
  const scaled = scaleActive && typeof scaleToWeighout === 'function'
    ? scaleToWeighout(f, scaleState.amount, scaleState.unit)
    : null;
  // Format a scaled amount (given in the batch unit) for display.
  //
  // Display-unit resolution priority:
  //   1. Per-cell override from _batchCellUnit (user clicked the cell)
  //   2a. "Force global unit" mode (scaleState.forceUnit) → render in
  //       scaleState.unit verbatim, no auto-pick. Uniform column at the
  //       cost of trace rows showing 0.000006 kg.
  //   2b. Default → smartScaleAmount auto-pick — most readable unit in
  //       the dimension so tiny values read as "9.12 g" instead of
  //       "0.00912 kg" but rows mix units across the column.
  //
  // Hover shows alt-units + % of batch (_batchCellTooltip).
  // Click cycles the display unit for THIS cell only — session-scoped.
  const forceGlobal = !!scaleState?.forceUnit;
  const _scaledCellHtml = (v, origIdx) => {
    if (v == null || !isFinite(v)) return '<span style="color:var(--dk-dim, #cbd5e1)" title="Needs density to convert in this unit">—</span>';
    const c = (origIdx != null) ? comp[origIdx] : null;
    const picked = (origIdx != null) ? _batchCellUnit.get(_batchCellKey(f.id, origIdx)) : null;
    let s;
    if (picked && picked !== 'auto') {
      // Convert v (in scaleState.unit) → picked unit.
      const baseIsMass = scaleState.unit in MASS_TO_KG;
      const tgtIsMass  = picked in MASS_TO_KG;
      const baseFactor = baseIsMass ? MASS_TO_KG[scaleState.unit] : VOL_TO_L[scaleState.unit];
      const tgtFactor  = tgtIsMass  ? MASS_TO_KG[picked]          : VOL_TO_L[picked];
      if (baseFactor && tgtFactor && baseIsMass === tgtIsMass) {
        s = { value: (v * baseFactor) / tgtFactor, unit: picked };   // same category — pure conversion
      } else if (baseFactor && tgtFactor) {
        // Cross-category (e.g. a solid shown in mL inside a weight batch) — needs
        // the ingredient's density (kg/L). Convert base→canonical→other category.
        const d = (c && typeof _fmRowDensity === 'function') ? _fmRowDensity(c) : null;
        if (d && d > 0) {
          const canon = v * baseFactor;                          // kg (mass) or L (vol)
          const crossed = baseIsMass ? (canon / d) : (canon * d);  // kg→L or L→kg
          s = { value: crossed / tgtFactor, unit: picked };
        } else {
          return `<span style="color:var(--dk-dim, #cbd5e1)" title="Needs an ingredient density to show this in ${esc(picked)}">—</span>`;
        }
      } else {
        s = (typeof smartScaleAmount === 'function') ? smartScaleAmount(v, scaleState.unit) : { value: v, unit: scaleState.unit };
      }
    } else if (forceGlobal) {
      // Force every row into the global unit — skip the auto-pick.
      s = { value: v, unit: scaleState.unit };
    } else {
      s = (typeof smartScaleAmount === 'function') ? smartScaleAmount(v, scaleState.unit) : { value: v, unit: scaleState.unit };
    }
    const a = Math.abs(s.value);
    // Force-global mode often produces tiny values (a row at 6 mg in a
    // kg batch is 0.000006). The default 3-decimal cap would round
    // those to "0" — give them more precision by falling back to a
    // toPrecision(2) representation so small magnitudes stay legible
    // ("6.0e-6" instead of "0"). Auto-pick mode never sees these
    // because it flips to a smaller unit before precision runs out.
    let num;
    if (forceGlobal && a > 0 && a < 0.01) {
      num = s.value.toPrecision(2);
    } else if (a >= 100) num = String(+s.value.toFixed(1));
    else if (a >= 1)    num = String(+s.value.toFixed(2));
    else                num = String(+s.value.toFixed(3));
    const _wh = c && scaled.weigh ? scaled.weigh.get(c) : null;
    const tip = _batchCellTooltip(v, scaleState.unit, scaleState.amount)
      + (_wh && _wh.purity != null ? `\nWeighed at ${+_wh.purity} % purity, for ${+(+_wh.activeAmount).toPrecision(4)} ${scaleState.unit} of the pure ingredient.` : '');
    const _rowD = (c && typeof _fmRowDensity === 'function') ? _fmRowDensity(c) : null;
    const _cyc = _batchCellCycleFor(scaleState.unit, !!(_rowD && _rowD > 0));
    const _nextUnit = _cyc[((_cyc.indexOf(picked) < 0 ? 0 : _cyc.indexOf(picked)) + 1) % _cyc.length];
    const lockedTitleSuffix = picked && picked !== 'auto'
      ? `\n\nClick to cycle display unit (currently locked to ${picked}; next click → ${_nextUnit}).`
      : (_rowD && _rowD > 0
          ? `\n\nClick to lock this cell to a unit — cycles through weight AND volume (this ingredient has a density).`
          : `\n\nClick to lock this cell to a specific unit (cycles through mg / g / kg / oz / lb…).`);
    const titleAttr = tip ? ` title="${esc(tip + lockedTitleSuffix)}"` : '';
    const clickAttr = (origIdx != null) ? ` onclick="event.stopPropagation();_cycleBatchCellUnit('${f.id}', ${origIdx}, '${escJsAttr(scaleState.unit)}')"` : '';
    const lockedStyle = picked && picked !== 'auto' ? ';color:var(--primary);font-weight:600' : '';
    return `<span${titleAttr}${clickAttr} style="white-space:nowrap;cursor:pointer;border-bottom:1px dotted var(--dk-line, #cbd5e1)${lockedStyle}">${num} <span translate="no" style="font-size:10px;color:var(--dk-faint, #94a3b8)">${esc(s.unit)}</span><span style="font-size:9px;color:var(--dk-dim, #cbd5e1);margin-left:2px"><span class="fl-tri fl-tri-down"></span></span></span>`;
  };
  if (!comp.length) return `<div style="text-align:center;color:var(--text-muted);padding:24px">No ingredients added yet.</div>`;

  // Resolve the user-selected basis unit; default to kg.
  const basisUnit = flCostBasisFor(f);
  const costSummary = (typeof computeFormulationCost === 'function')
    ? computeFormulationCost(f, undefined, basisUnit)
    : null;
  const perRow = {};
  (costSummary?.breakdown || []).forEach(b => {
    const key = b.ingredient?.id || b.subFormula?.id;
    if (key) perRow[key] = b;
  });
  const missingMap = new Map();
  (costSummary?.missing || []).forEach(m => {
    const key = m.ingredient?.id || m.subFormula?.id;
    if (key) missingMap.set(key, m.reason);
  });

  const ccy = costSummary?.currency || 'USD';
  const basisOptions = (typeof COST_BASIS_UNITS !== 'undefined' ? COST_BASIS_UNITS : ['kg','lb','ton','L'])
    .map(u => `<option value="${u}"${u===basisUnit?' selected':''}>${u}</option>`)
    .join('');
  const currencyOptions = (typeof COST_CURRENCIES !== 'undefined' ? COST_CURRENCIES : [{code:'USD',symbol:'$'}])
    .map(c => `<option value="${c.code}"${c.code===ccy?' selected':''}>${c.code} ${c.symbol}</option>`)
    .join('');

  // % of Total — basis is mass / volume / raw amount. Default is auto-picked
  // by the highest-cost ingredient's unit dimension.
  const fractions = (typeof computeCompositionFractions === 'function')
    ? computeCompositionFractions(f) : { rows: [] };
  const mixedBasis = !!fractions.mixedBasis;
  // Diagnose the mix so the banner can be concrete (how many of each kind, and
  // whether the % rows already close at 100 — the tell-tale of the classic
  // "percentages done, then a weight got added" case).
  const _pctRows = fractions.rows.filter(r => r.kind === 'wt-frac' || r.kind === 'vol-frac');
  const _absRows = fractions.rows.filter(r => r.kind === 'mass-abs' || r.kind === 'vol-abs');
  const _pctAmtSum = _pctRows.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0);
  const _pctClose100 = Math.abs(_pctAmtSum - 100) < 0.5;
  // Amounts that can't be used (a typo or an import): left out of the percentages and the cost, and named here.
  const _badRows = (f.composition || []).filter(c => c && (c.ingredientId || c.formulationId) && flBadAmount(c.amount, c.unit));
  const badAmountBanner = _badRows.length ? `<div class="fd-bad-amounts" style="margin:0 0 10px;padding:7px 10px;font-size:12px;color:var(--dk-amber-fg, #b45309);background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px">Amount can’t be used: ${_badRows.map(c => {
      const name = c.ingredientId ? ((db.ingredients || []).find(i => i.id === c.ingredientId) || {}).name : ((db.formulations || []).find(x => x.id === c.formulationId) || {}).name;
      return `<strong>${esc(name || '?')}</strong> (${esc(String(c.amount))})`;
    }).join(', ')}. Left out of the percentages and cost.</div>` : '';
  const mixedBasisBanner = mixedBasis ? `
    <div style="display:flex;gap:8px;align-items:flex-start;margin-bottom:10px;padding:9px 12px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);border-radius:6px;font-size:12.5px;color:var(--dk-amber-fg, #92400e);line-height:1.45">
      <span class="fl-warn" aria-hidden="true" style="margin-top:1px"></span>
      <div><strong>Mixed units — the % total isn't meaningful.</strong>
        This formula combines ${_pctRows.length} percentage row${_pctRows.length===1?'':'s'} (wt% / vol%)
        with ${_absRows.length} absolute-weight row${_absRows.length===1?'':'s'} (g, lb, …).
        Percentages and absolute amounts don't share a single 100&#37; basis, so per-row % shows &ldquo;—&rdquo; and no total is computed.
        ${_pctClose100
          ? `Your percentage rows already total ${(+_pctAmtSum.toFixed(2))}&#37;, so the weight row${_absRows.length===1?'':'s'} won't fit that basis. `
          : ''}<strong>Put every row on one basis:</strong> make them all percentages, or all weights. <a onclick="openFormulationModal('${f.id}')" style="color:var(--dk-amber-fg, #92400e);font-weight:600;text-decoration:underline;cursor:pointer" title="Open the composition editor to put every row on one basis">✎&nbsp;Edit&nbsp;composition</a>
        <div style="margin-top:6px;padding-top:6px;border-top:1px solid var(--dk-amber-line, #fde68a);font-size:12px">
          Actually want to combine a recipe with a fixed amount of something? Make a batch — that pins real weights — then
          <a onclick="navigate('batches');openBlendBatchesModal()" style="color:var(--dk-amber-fg, #92400e);font-weight:600;text-decoration:underline;cursor:pointer" title="Blend two or more batches (all in real weights) into a new batch, no basis conflict, then register it back as a formula.">⊞&nbsp;Blend&nbsp;Batches</a>.
          The blend is all-weight, so there's no basis conflict, and you can register it back as a new formula.</div></div>
    </div>` : '';
  const fracByCompId = new Map();
  const fracByOrigIdx = new Map();
  fractions.rows.forEach((r, idx) => { fracByCompId.set(comp[idx], r); fracByOrigIdx.set(idx, r); });
  // Totals for the % "show your work" tooltips (built per row below).
  const fracTotals = {
    totalMassKg: fractions.totalMassKg, totalVolL: fractions.totalVolL,
    totalLengthM: fractions.totalLengthM, totalAmount,
  };
  const percentBasis = flPercentBasisFor(f)
    || (typeof defaultPercentBasis === 'function' ? defaultPercentBasis(f, costSummary) : 'mass');
  // A toggle row (Jun, 21 Nov): three fixed, short choices. Was a select. No <label> around it: a click on
  // the label text would press the first button.
  const percentSeg = `<span class="asm-toggle-group stab-seg" role="group" aria-label="Percent basis">${[['mass', 'Weight'], ['volume', 'Volume'], ['amount', 'Amount']].map(([v, label]) =>
    `<button type="button" class="asm-toggle${v === percentBasis ? ' on' : ''}" aria-pressed="${v === percentBasis}" onclick="flSegPick(this);setPercentBasis('${f.id}', '${v}')">${label}</button>`).join('')}</span>`;

  // Attach original index then sort. _origIdx is what the edit/delete
  // handlers refer to when calling openCompositionModal / deleteCompositionRow.
  const compWithIdx = comp.map((c, origIdx) => ({ ...c, _origIdx: origIdx }));
  const sortedComp = sortData(compWithIdx, 'composition', (c, col) => {
    if (col === 'ingredient') {
      if (c.formulationId) return (db.formulations.find(g => g.id === c.formulationId)?.name || '').toLowerCase();
      return (db.ingredients.find(i => i.id === c.ingredientId)?.name || '').toLowerCase();
    }
    if (col === 'amount')     return parseFloat(c.amount) || 0;
    if (col === 'pct') {
      if (percentBasis === 'amount') return totalAmount > 0 ? (parseFloat(c.amount) || 0) / totalAmount : 0;
      const fr = fracByOrigIdx.get(c._origIdx);
      if (percentBasis === 'mass') return fr?.massFraction ?? 0;
      return fr?.volFraction ?? 0;
    }
    if (col === 'cost') {
      const row = perRow[c.ingredientId];
      return row?.perBasis ?? -1;   // unpriced rows fall to the bottom on asc
    }
    return c[col] ?? '';
  });

  // Build a sortable header that can contain interactive children (a select
  // for the pct/cost basis pickers). Children stop propagation so opening
  // the dropdown doesn't trigger sort.
  // Scale-to-batch control. Lives above the table; entering an amount
  // reveals the "Batch" column. Unit dropdown + clear chip.
  //
  // Why the wrapper `#comp-scale-control` exists: refreshes triggered by
  // typing in this input (oninput) only update `#comp-table-region`
  // below — the scale control itself never gets rebuilt mid-keystroke,
  // so the cursor stays inside and the user can keep typing. The clear
  // button + warning chip get surgical visibility updates from
  // _refreshCompScaleAuxiliary, not a full re-render.
  // Always mark a real option `selected` — relying on the browser's
  // implicit "first option wins" caused a subtle bug where the dropdown
  // visually showed 'g' but the JS fallback was hardcoded to 'kg', so
  // typing an amount with no prior state silently computed in kg.
  // Use scaleState.unit when state exists, else the canonical default.
  const _scaleEffectiveUnit = (scaleState && scaleState.unit) || _COMP_SCALE_DEFAULT_UNIT;
  const scaleUnitOpts = _COMP_SCALE_UNITS
    .map(u => `<option value="${u}"${u === _scaleEffectiveUnit ? ' selected' : ''}>${u}</option>`).join('');
  const scaleControl = `
    <div id="comp-scale-control" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;font-size:12.5px;color:var(--text-muted)">
      <span title="Show each ingredient's amount scaled to a batch of this size. Uses weight fractions for a mass unit, volume fractions for a volume unit.">Scale to batch:</span>
      <input id="comp-scale-input" type="number" min="0" step="any" value="${scaleActive ? scaleState.amount : ''}" placeholder="amount"
             oninput="setCompScaleAmount('${f.id}', this.value)"
             style="width:90px;padding:4px 8px;border:1px solid var(--border);border-radius:5px;font-size:12.5px" />
      <select id="comp-scale-unit" class="fl-unit-select" onchange="setCompScaleUnit('${f.id}', this.value)" style="width:auto;flex:0 0 auto;padding:4px 8px;border:1px solid var(--border);border-radius:5px;font-size:12.5px">${scaleUnitOpts}</select>
      <label style="display:inline-flex;align-items:center;gap:3px;font-size:11.5px;color:var(--text-muted);cursor:pointer;user-select:none;white-space:nowrap;margin-right:-4px" title="On: every row in the global unit.&#10;Off: each row in its most readable unit (0.6 kg shows as 600 g).">
        <input type="checkbox" id="comp-scale-force-unit" ${scaleState?.forceUnit ? 'checked' : ''} onchange="setCompScaleForceUnit('${f.id}', this.checked)" style="margin:0">Force global unit</label>
      ${scaleActive && scaleState.seeded ? `<span class="comp-scale-seed">for ${esc(scaleState.seeded.name)} at ${esc(String(scaleState.seeded.amount))} ${esc(scaleState.seeded.unit)}</span>` : ''}
      <button id="comp-scale-clear" class="btn btn-secondary btn-sm btn-mini" onclick="clearCompScale('${f.id}')" style="font-size:11px;padding:2px 8px;display:${scaleActive ? 'inline-flex' : 'none'}">× clear</button>
      <span id="comp-scale-warning" style="color:var(--dk-amber-fg, #d97706);font-size:11px;display:${scaleActive && scaled?.anyNull ? 'inline' : 'none'}"><span class="fl-warn" aria-hidden="true"></span> some rows need density to scale in ${esc(scaleState?.unit || '')}</span>
      <span style="flex:0 0 auto;width:1px;height:16px;background:var(--border);margin:0 2px"></span>
      <span style="display:inline-flex;align-items:center;gap:4px;white-space:nowrap"><span title="Basis the % of Total column is computed against.">% by</span>
        ${percentSeg}</span>
      <label class="fl-cost" style="display:inline-flex;align-items:center;gap:4px;white-space:nowrap" title="Common basis unit for all per-row cost numbers.">Cost basis
        <select class="cost-basis-select" onchange="setCostBasisUnit('${f.id}', this.value)">${basisOptions}</select></label>
      <label class="fl-cost" style="display:inline-flex;align-items:center;gap:4px;white-space:nowrap" title="Display currency for all cost figures — live FX. Applies everywhere.">Currency
        <select class="cost-basis-select" onchange="setDisplayCurrency(this.value);renderFormulationDetail('${f.id}')">${currencyOptions}</select></label>
    </div>`;

  return `
    ${scaleControl}
    ${badAmountBanner}
    ${mixedBasisBanner}
    ${(typeof flCostHidden === 'function' && flCostHidden()) ? '<style>#comp-table [data-col="cost"]{display:none}</style>' : ''}<!-- 0267: no Cost column for a Viewer with cost hidden -->
    <div id="comp-table-region"><div class="table-wrap">
      <table id="comp-table" class="resizable-cols" data-formula-id="${f.id}">
        <thead><tr>
          <th data-col="drag-grip" class="desktop-only" style="width:20px;padding:0 4px"></th>
          <th data-col="idx">#</th>
          ${thSort('composition','ingredient','Ingredient')}
          ${thSort('composition','role','Role')}
          ${thSort('composition','amount','Amount')}
          ${thSort('composition','unit','Unit')}
          ${rxEq ? `<th data-col="eq" style="text-align:right" title="Equivalents per 100 g of formula: amount × meq/g ÷ 1000. Hover a value for its numbers.">eq / 100 g</th>` : ''}
          ${scaleActive ? `<th data-col="scaled" title="Amounts to weigh for a ${esc(String(scaleState.amount))} ${esc(scaleState.unit)} batch, purity included.\nHover any cell to see the value in alternate units (g · kg · lb · oz · etc.) + % of batch.">Batch (${esc(String(scaleState.amount))} ${esc(scaleState.unit)}) <span style="color:var(--dk-faint, #cbd5e1);font-weight:400;font-size:10px">ⓘ</span></th>` : ''}
          ${thSort('composition', 'pct', '% of Total', '', `% of formula by ${esc(percentBasis)} — change the basis in the toolbar above. Click to sort.`)}
          ${thSort('composition', 'cost', `Cost per ${esc(basisUnit)} of mix`, 'text-align:right;white-space:nowrap', `Each row's share of the cost of 1 ${esc(basisUnit)} of mix. Change the basis and currency in the toolbar above.`)}
          ${thSort('composition','notes','Notes')}
          <th data-col="actions">Actions</th>
        </tr></thead>
        <tbody ondragover="_compTbodyDragOver(event)" ondrop="_compTbodyDrop(event)">
          ${sortedComp.map((c, idx) => {
            const isSub = !!c.formulationId;
            const subF  = isSub ? db.formulations.find(g => g.id === c.formulationId) : null;
            const ing   = !isSub ? db.ingredients.find(i => i.id === c.ingredientId) : null;
            const fr = fracByOrigIdx.get(c._origIdx);
            let pctNum;
            if (_compAside.has(comp[c._origIdx])) {
              pctNum = null;
            } else if (percentBasis === 'amount') {
              pctNum = totalAmount > 0 ? (parseFloat(c.amount) || 0) / totalAmount : null;
            } else if (percentBasis === 'mass') {
              pctNum = fr?.massFraction;
            } else {
              pctNum = fr?.volFraction;
            }
            const pct = (pctNum != null && isFinite(pctNum)) ? _fmPctTxt(pctNum) : '—';
            const lookupId = isSub ? subF?.id : ing?.id;
            const row = lookupId ? perRow[lookupId] : null;
            const missingReason = lookupId ? missingMap.get(lookupId) : null;
            // Defensive cycle detection — see comment near the name-cell branch below.
            const isCyclic = isSub && subF && typeof hasCycle === 'function' && hasCycle(f.id, subF.id);

            let costCell;
            const _ccySign = f.costCurrency && f.costCurrency !== 'USD' ? f.costCurrency + ' ' : '$';
            // Counted in pieces beside a mix and not marked: ask, in place of a hint about weights.
            const _askAside = ing && !ing.notMixedIn && typeof flIsPieceUnit === 'function' && flIsPieceUnit(c.unit) && flPieceRowKg(c) == null
              && comp.some(x => x !== comp[c._origIdx] && !flIsPieceUnit(x.unit || 'wt%'));
            if (isCyclic) {
              costCell = `<span style="color:var(--dk-red-fg, #b91c1c);font-style:italic" title="Cyclic sub-formula, excluded from cost rollup">— cycle</span>`;
            } else if (_compAside.has(comp[c._origIdx])) {
              // Its price, per piece of product (Jun, 5 Dec: "counted, not in total — what does it mean"): the cell named
              // no money, so a $3,500 part looked free.
              const _cr = (costSummary && costSummary.countedRows || []).find(r => r.row === comp[c._origIdx]);
              const _tip = `Not mixed in: added once per piece of product, not to the cost per ${esc(basisUnit)} of mix.`;
              costCell = _cr && isFinite(_cr.perPiece)
                ? `<span style="font-weight:500" data-tip="${_tip}">${formatMoney(_cr.perPiece, ccy)} / piece</span><div class="fl-comp-counted-note" style="font-size:10px;color:var(--dk-faint, #94a3b8);margin-top:2px">not in the ${_compAsideNoun}</div>`
                : `<input type="number" step="0.01" min="0" placeholder="Price ${esc(_ccySign)}/piece" aria-label="${esc(ing.name)} price per piece"
                          data-fl-price="1" onkeydown="_flPriceKey(event, this)"
                          onchange="setIngredientPriceFromFormula('${f.id}','${ing.id}', this.value, 'piece')"
                          style="width:110px;padding:3px 6px;border:1px solid var(--dk-amber-line, #fcd34d);background:var(--dk-amber-bg, #fffbeb);border-radius:4px;font-size:12px;text-align:right" />
                   <div class="fl-comp-counted-note" style="font-size:10px;color:var(--dk-faint, #94a3b8);margin-top:2px" data-tip="${_tip}">not in the ${_compAsideNoun}</div>`;
            } else if (_askAside && !(row && row.overridden)) {
              costCell = `<button type="button" class="btn btn-secondary btn-sm btn-mini" onclick="flMarkNotMixedIn('${f.id}','${ing.id}')" data-tip="For a wick or a jar: one per piece of product, outside the total">Not mixed in</button>
                <div style="font-size:10px;color:var(--dk-faint, #94a3b8);margin-top:3px;white-space:normal">or <a onclick="navigate('ingredient-detail','${ing.id}')" style="color:var(--primary);cursor:pointer;text-decoration:underline">add its weight per piece</a></div>`;
            } else if (row && !row.overridden) {
              const perBasisStr = row.perBasis != null ? formatMoney(row.perBasis, ccy) : '—';
              const rateStr = row.perBasisRate != null ? formatMoney(row.perBasisRate, ccy) : (row.perKgDisplay != null ? formatMoney(row.perKgDisplay, ccy) + '/kg' : '');
              costCell = `<span style="font-weight:500">${perBasisStr}</span>` +
                         (rateStr ? `<div style="font-size:10px;color:var(--dk-faint, #94a3b8);margin-top:2px">@ ${rateStr}/${basisUnit}</div>` : '');
            } else if (row && row.overridden) {
              const valStr = row.overrideStale
                ? `<span title="Override was entered in ${esc(row.overrideUnit)}; re-enter to use the new basis" style="color:var(--danger)">${formatMoney(row.overrideValue, ccy)} / ${esc(row.overrideUnit)} ⚠</span>`
                : `<span style="font-weight:500;color:var(--primary)" title="Manual override">${formatMoney(row.contribution, ccy)} <span style="font-size:10px;color:var(--dk-faint, #94a3b8)"><span class="fl-edit" aria-hidden="true"></span> manual</span></span>`;
              costCell = `${valStr}` +
                (ing ? `<div style="margin-top:3px"><button class="btn btn-secondary btn-sm btn-mini" style="font-size:10px;padding:2px 6px" onclick="clearCostOverride('${f.id}','${ing.id}')" title="Remove manual override"><span class="fl-ar fl-undo"></span> clear</button></div>` : '');
            } else {
              // If the failure is "unsupported composition unit X", surface a
              // 'Define {X}' link that opens the unit-definition modal. The unit
              // is raw composition-row text (synced, imported, AI-written), so it
              // goes in as a JSON literal escaped for the attribute, never '…'.
              const unsupportedUnitMatch = missingReason?.match(/unsupported composition unit "([^"]+)"/);
              const defineLink = unsupportedUnitMatch
                ? `<div style="font-size:10px;margin-top:2px"><a style="color:var(--primary);cursor:pointer;text-decoration:underline" onclick="openDefineUnitModal(${esc(JSON.stringify(unsupportedUnitMatch[1]))}, () => renderFormulationDetail(${esc(JSON.stringify(f.id))}))">+ Define '${esc(unsupportedUnitMatch[1])}'</a></div>`
                : '';
              // No price on file (dogfood 11 Dec: a Free user typed her supplier prices here and the lotion came to
              // $30.50/kg, the six prices added up): the box is the ingredient's price, so every formula uses it.
              // Other reasons (a unit that needs a density) keep the manual share of the mix.
              const _askPrice = missingReason === 'no cost on file';
              costCell = ing && _askPrice
                ? `<input type="number" step="0.01" min="0" placeholder="Price $/${basisUnit}" aria-label="${esc(ing.name)} price per ${basisUnit}"
                          data-fl-price="1" onkeydown="_flPriceKey(event, this)"
                          onchange="setIngredientPriceFromFormula('${f.id}','${ing.id}', this.value)"
                          style="width:110px;padding:3px 6px;border:1px solid var(--dk-amber-line, #fcd34d);background:var(--dk-amber-bg, #fffbeb);border-radius:4px;font-size:12px;text-align:right" />
                   <div style="font-size:10px;color:var(--dk-amber-fg, #d97706);margin-top:2px"><span class="fl-warn" aria-hidden="true"></span> no price on file</div>`
                : ing
                ? `<input type="number" step="0.01" min="0" placeholder="Set $/${basisUnit}"
                          onchange="setCostOverride('${f.id}','${ing.id}', this.value)"
                          style="width:110px;padding:3px 6px;border:1px solid var(--dk-amber-line, #fcd34d);background:var(--dk-amber-bg, #fffbeb);border-radius:4px;font-size:12px;text-align:right"
                          title="${missingReason ? 'Auto-price unavailable: ' + esc(missingReason) + '. Enter the per-unit contribution manually.' : 'Enter the per-unit contribution manually.'}" />
                   <div style="font-size:10px;color:var(--dk-amber-fg, #d97706);margin-top:2px"><span class="fl-warn" aria-hidden="true"></span> ${esc(missingReason || 'unpriced')}</div>
                   ${defineLink}`
                : `<span style="color:var(--dk-dim, #cbd5e1)">—</span>`;
            }

            let ingHtml;
            // isCyclic was hoisted above the cost-cell branch (cycles are blocked
            // at add-time, but stale data or a direct DB edit could slip a cyclic
            // row through; we flag it visually so the user can clean it up).
            const isExpanded = isSub && !isCyclic && _compExpandedRows.has(`${f.id}:${c._origIdx}`);
            const rowSel = `#comp-table tr[data-row-idx=r${c._origIdx}]`;
            if (isSub) {
              const caret = subF && !isCyclic
                ? `<button onclick="toggleCompositionRowExpand('${f.id}',${c._origIdx})" title="${isExpanded ? 'Collapse' : 'Expand inline'}" style="background:none;border:none;cursor:pointer;color:var(--text-muted);padding:0 4px 0 0;font-size:11px;line-height:1">${isExpanded ? '<span class="fl-tri fl-tri-down"></span>' : '<span class="fl-tri fl-tri-right"></span>'}</button>`
                : `<span style="color:var(--text-muted);margin-right:4px"><span class="fl-tri fl-tri-down"></span></span>`;
              const cycleBadge = isCyclic
                ? ` <span style="background:var(--dk-red-bg2, #fee2e2);border:1px solid var(--dk-red-line, #fecaca);color:var(--dk-red-fg, #b91c1c);border-radius:9999px;padding:1px 6px;font-size:10px;font-weight:600;margin-left:4px" title="This sub-formula references the parent, creating a cycle. Delete and re-add to fix."><span class="fl-warn" aria-hidden="true"></span> cycle</span>`
                : '';
              ingHtml = subF
                ? `${caret}<a style="color:var(--primary);cursor:pointer;font-style:italic" onclick="_compOpenSub('${f.id}',${c._origIdx},'${subF.id}','${rowSel}')" title="${isCyclic ? 'Cyclic sub-formula, references the parent' : 'Open sub-formula in full detail'}">${esc(subF.name || subF.uid || '—')}</a>${flRecordLockHtml(subF.projectId)}${cycleBadge}`
                : `${caret}${_compHiddenSubHtml(c.formulationId)}`;
            } else {
              ingHtml = ing
                ? `<a style="color:var(--primary);cursor:pointer" onclick="navigateWithReturn('ingredient-detail','${ing.id}','${rowSel}')" title="View ingredient">${esc(ing.name)}</a>`
                : entityRefHtml('ingredients', c.ingredientId);
            }
            const rowBg = isCyclic ? 'style="background:var(--dk-red-bg, #fef2f2)"' : (isSub ? 'style="background:var(--dk-subtle, #fafbff)"' : '');
            const childRowsHtml = isExpanded && subF
              ? _renderSubFormulaChildRows(f, subF, perRow[subF.id], basisUnit, ccy, scaleActive, rxEq ? { amount: ((rxEq.get(c._origIdx) || [])[0] || {}).amount, groups: rxGroups } : null, fracByOrigIdx.get(c._origIdx)?.massFraction, { key: `${f.id}:${c._origIdx}`, depth: 1, seen: [f.id, subF.id] })
              : '';
            return `<tr data-row-idx="r${c._origIdx}" data-comp-orig-idx="${c._origIdx}" data-row-tag="${esc(flRowTag(comp, c._origIdx))}" draggable="true" ondragstart="_compDragStart(event)" ondragend="_compDragEnd(event)" ${rowBg}>
              <td data-col="drag-grip" class="comp-drag-grip desktop-only" style="text-align:center;color:var(--dk-dim, #cbd5e1);font-size:18px;line-height:1;user-select:none;cursor:grab;padding:0 4px" title="Drag to reorder">⠿</td>
              <td data-col="idx" style="color:var(--text-muted)">${idx+1}</td>
              <td data-col="ingredient"><strong>${ingHtml}</strong></td>
              <td data-col="role">${c.role ? `<span class="badge badge-blue fl-val">${esc(c.role)}</span>` : '—'}</td>
              <td data-col="amount">${(c.amount != null && c.amount !== '')
                ? `<span class="amt-convert" data-amt="${esc(String(c.amount))}" data-unit="${esc(c.unit||'')}" data-ing="${esc(!isSub && ing ? ing.id : '')}" data-formula-id="${esc(f.id)}" onclick="event.stopPropagation();_showAmountConvert(this)" title="Click to view this amount in other units${scaleActive ? ' (materialized at current batch size)' : ''}">${esc(String(c.amount))}</span>`
                : '—'}${(c.minAmount != null || c.maxAmount != null)
                  ? `<span style="font-size:10.5px;color:var(--dk-faint, #94a3b8);display:block;white-space:nowrap" title="Allowable range (${c.minAmount ?? '…'}–${c.maxAmount ?? '…'} ${esc(c.unit||'')})">(${c.minAmount ?? '…'}–${c.maxAmount ?? '…'})</span>`
                  : ''}</td>
              <td data-col="unit">${esc(c.unit||'—')}</td>
              ${rxEq ? `<td data-col="eq" style="text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums">${flRxEqCellHtml(rxEq.get(c._origIdx))}</td>` : ''}
              ${scaleActive ? `<td data-col="scaled" style="white-space:nowrap;font-variant-numeric:tabular-nums">${_scaledCellHtml(scaled?.byRow.get(comp[c._origIdx]), c._origIdx)}${scaled?.weigh?.get(comp[c._origIdx])?.purity != null ? `<div style="font-size:10.5px;color:var(--dk-muted, #64748b)">at ${+scaled.weigh.get(comp[c._origIdx]).purity} % purity</div>` : ''}${scaled?.pieces && scaled.pieces.has(comp[c._origIdx]) ? `<div style="font-size:10.5px;color:var(--dk-muted, #64748b)">${esc(String(scaled.pieces.get(comp[c._origIdx])))} ${esc(comp[c._origIdx].unit === 'piece' && scaled.pieces.get(comp[c._origIdx]) !== 1 ? 'pieces' : comp[c._origIdx].unit)}</div>` : ''}</td>` : ''}
              <td data-col="pct"><div style="display:flex;align-items:center;gap:6px">
                <div style="margin-left:auto;flex:1 1 0;min-width:40px;max-width:60px;background:var(--dk-raised-2, #e2e8f0);border-radius:2px;height:6px;overflow:hidden"><div style="width:${pctNum != null ? Math.min(100, pctNum * 100) : 0}%;background:var(--primary);height:6px;border-radius:0 2px 2px 0"></div></div>
                <span class="comp-pct-num">${(() => {
                  if (pct === '—') return `<span style="color:var(--dk-dim, #cbd5e1)" title="${mixedBasis ? 'Mixed % and absolute units — no shared 100% basis to compute a percentage. Use one basis for all rows.' : 'Cannot compute — needs density on every row for this basis'}">—</span>`;
                  const calc = _pctCalcTitle(fr, percentBasis, pct + '%', fracTotals);
                  return calc
                    ? `<span title="${esc(calc)}" style="border-bottom:1px dotted #94a3b8;cursor:help">${pct}%</span>`
                    : pct + '%';
                })()}</span>
              </div></td>
              <td data-col="cost" style="text-align:right;white-space:nowrap">${costCell}</td>
              <td data-col="notes"><input class="comp-note-input" type="text" value="${esc(c.notes||'')}" placeholder="+ note" onclick="event.stopPropagation()" onkeydown="if(event.key==='Enter')this.blur()" onchange="setCompositionNote('${f.id}',${c._origIdx},this.value,this)" title="Edit note, saves on Enter or when you click away" /></td>
              <td data-col="actions" style="white-space:nowrap">
                <button class="btn btn-secondary btn-sm btn-icon" onclick="openCompositionModal('${f.id}',${c._origIdx},null,this)" title="Edit">${ICON.edit}</button>
                <button class="btn btn-danger btn-sm btn-icon" onclick="deleteCompositionRow('${f.id}',${c._origIdx},this)" title="Remove"><span class="fl-cross" aria-hidden="true"></span></button>
              </td>
            </tr>${childRowsHtml}`;
          }).join('')}
          ${(() => {
            // Warn on the TOTAL amount when the rows don't share one unit: the
            // total just adds the raw numbers, so g + kg (or wt% + g) isn't a
            // single physical quantity. Distinct non-empty units > 1 = mixed.
            const _unitSet = new Set(comp.filter(c => !_compAside.has(c)).map(c => (c.unit || '').trim()).filter(Boolean));
            const _unitsMixed = _unitSet.size > 1;
            // Mass rows plus counted rows (1 wick at its weight per piece): a real total in the first mass unit (2 Dec).
            const _massTotalHtml = (() => {
              const fr = fractions && fractions.rows;
              // Volumes too, through density (Jun, 5 Dec: 1 egg + 50 mL + 250 mL read "⚠ 301.00", not 384 g).
              const mix = fr ? fr.filter(r => r.kind !== 'counted') : [];
              if (!_unitsMixed || !mix.length || !mix.some(r => r.pieces || r.kind === 'vol-abs')
                || !mix.every(r => (r.kind === 'mass-abs' || r.kind === 'vol-abs') && r.massKg != null)) return null;
              const mu = flReadableMassUnit(fractions.totalMassKg, [..._unitSet].find(u => u in MASS_TO_KG) || (fractions.totalMassKg >= 1 ? 'kg' : 'g'));
              return `<span title="Total weight: counted rows at their weight per piece, volumes through density">${+(fractions.totalMassKg / MASS_TO_KG[mu]).toFixed(2)} <span translate="no" style="font-size:10px;color:var(--dk-faint, #94a3b8);font-weight:400">${esc(mu)}</span></span>`;
            })();
            // Compute the TOTAL row's "% of Total" sum (should be ~100% when
            // every row contributes a fraction; less when some are missing).
            let pctSum = 0;
            let anyMissing = false;
            comp.forEach(c => {
              if (_compAside.has(c)) return;
              const fr = fracByCompId.get(c);
              const v = percentBasis === 'amount'
                ? (totalAmount > 0 ? (parseFloat(c.amount) || 0) / totalAmount : null)
                : percentBasis === 'mass'   ? fr?.massFraction
                                            : fr?.volFraction;
              if (v != null && isFinite(v)) pctSum += v;
              else anyMissing = true;
            });
            // Percent rows that don't add to 100 (DF-1215b E3: a DOE run at 115.6 wt% read "116%" with no warning).
            const _offHundred = !mixedBasis && [..._unitSet].length > 0 && [..._unitSet].every(u => /%/.test(String(u))) && Math.abs(totalAmount - 100) > 0.05;
            // Mixed % + absolute basis: any sum here is meaningless (see the
            // banner above the table), so refuse to print a number.
            const pctLabel = _offHundred
              ? `<span style="color:var(--dk-amber-fg, #b45309);font-weight:500"><span class="fl-warn" aria-hidden="true"></span> ${+totalAmount.toFixed(2)}%</span>`
              : mixedBasis
              ? `<span style="color:var(--dk-amber-fg, #b45309);font-weight:500" title="Percentage rows and absolute-weight rows can't share one 100% basis; put every row on a single basis (all % or all weights)."><span class="fl-warn" aria-hidden="true"></span> mixed basis</span>`
              : anyMissing
              ? `<span title="Some rows have no fraction in this basis; try switching to another basis or add densities">${(pctSum*100).toFixed(0)}% <span style="color:var(--dk-amber-fg, #d97706);font-weight:500;font-size:10px"><span class="fl-warn" aria-hidden="true"></span></span></span>`
              : `${(pctSum*100).toFixed(0)}%`;
            // Scaled-total = the batch amount itself (rows sum to it,
            // minus any rows that couldn't be scaled).
            let scaledTotal = null;
            if (scaleActive && scaled) {
              scaledTotal = 0;
              scaled.byRow.forEach((v, c) => { if (scaled.counted && scaled.counted.has(c)) return; if (v != null && isFinite(v)) scaledTotal += v; });   // a wick: counted, not in the total (27c)
            }
            return `<tr style="background:var(--dk-subtle, #f8fafc);font-weight:600">
            <td data-col="drag-grip" class="desktop-only" style="padding:0 4px"></td>
            <td data-col="idx"></td>
            <td data-col="ingredient">TOTAL</td>
            <td data-col="role"></td>
            <td data-col="amount">${_massTotalHtml != null ? _massTotalHtml : (!_unitsMixed && _offHundred)
              ? `<span style="color:var(--dk-amber-fg, #b45309);font-weight:600" title="Percent rows should add to 100. Set one row's role to Balance (q.s.), or edit the amounts."><span class="fl-warn" aria-hidden="true"></span> ${totalAmount.toFixed(2)}</span>`
              : _unitsMixed
              ? `<span style="white-space:normal" title="Each kind of unit is added on its own. Use one kind, or add densities, for one total.">${esc(flKindTotals(comp.filter(c => !_compAside.has(c) && !flBadAmount(c.amount, c.unit))))}</span>`
              : totalAmount.toFixed(2)}</td>
            <td data-col="unit"></td>
            ${rxEq ? `<td data-col="eq" style="text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums">${(() => { const t = {}; rxEq.forEach(l => l.forEach(x => { t[x.group] = (t[x.group] || 0) + x.eq; })); return flRxEqCellHtml(Object.entries(t).map(([group, eq]) => ({ group, eq }))); })()}</td>` : ''}
            ${scaleActive ? `<td data-col="scaled" style="white-space:nowrap;font-variant-numeric:tabular-nums">${scaledTotal != null ? (+scaledTotal.toFixed(2)) + ` <span translate="no" style="font-size:10px;color:var(--dk-faint, #94a3b8);font-weight:400">${esc(scaleState.unit)}</span>` : '—'}</td>` : ''}
            <td data-col="pct">${pctLabel}</td>`;
          })()}
            <td data-col="cost" style="text-align:right;white-space:nowrap">
              ${costSummary && costSummary.basisOk && costSummary.nonePriced
                ? `<span style="color:var(--text-muted)">—</span><div style="font-size:10px;color:var(--dk-amber-fg, #d97706);font-weight:500;margin-top:2px;white-space:normal" title="Set $/kg on each row, or use Ingredients › Data › Import prices">No prices yet</div>`
                : costSummary && costSummary.basisOk
                ? `<span style="color:var(--primary)">${formatMoney(costSummary.perBasis, ccy)} / ${basisUnit}</span>` +
                  (costSummary.missing.length ? `<div style="font-size:10px;color:var(--dk-amber-fg, #d97706);font-weight:500;margin-top:2px" title="${esc(costSummary.missing.map(m => (m.ingredient?.name || m.subFormula?.name || '(deleted)') + ': ' + m.reason).join('; '))}"><span class="fl-warn" aria-hidden="true"></span> ${costSummary.missing.length} row${costSummary.missing.length>1?'s':''} unpriced</div>` : '')
                : costSummary
                  ? `<span style="color:var(--danger)">Cannot convert to ${basisUnit}</span><div style="font-size:10px;color:var(--dk-amber-fg, #d97706);font-weight:500;margin-top:2px">Need formula density for volume basis</div>`
                  : '—'}
            </td>
            <td data-col="notes"></td>
            <td data-col="actions"></td>
          </tr>
        </tbody>
      </table>
    </div></div>
  `;
}

// Toggle inline expansion of a sub-formula row. Re-renders just the
// composition table so the user keeps their scroll position.
function toggleCompositionRowExpand(fId, origIdx) {
  const key = `${fId}:${origIdx}`;
  if (_compExpandedRows.has(key)) _compExpandedRows.delete(key);
  else _compExpandedRows.add(key);
  const f = getFormulation(fId);
  if (f) _refreshCompositionTable(f);
}

// Build the indented child rows for a sub-formula row. Renders a header
// strip ("from <name>") and one row per direct composition entry of the
// sub-formula, with its amount, unit, % within the sub-formula, and its
// contribution back-scaled to the parent's cost basis.
// A sub-formula inside a sub-formula opens in place too (Jun 16 Dec: "make sure sub-sub formula works too"): its key is
// the path from the top row ("{formulaId}:{origIdx}/{childIdx}/…"), and its rows read % in it · % of the whole formula.
function toggleCompositionSubExpand(fId, key) {
  if (_compExpandedRows.has(key)) _compExpandedRows.delete(key);
  else _compExpandedRows.add(key);
  const f = getFormulation(fId);
  if (f) _refreshCompositionTable(f);
}
function _renderSubFormulaChildRows(parentFormula, subFormula, parentBreakdownRow, basisUnit, ccy, scaleActive, rxSub, parentFrac, nest) {
  nest = nest || { key: '', depth: 1, seen: [parentFormula.id, subFormula.id] };
  const ind = (nest.depth - 1) * 18;   // each level in a little further
  const rxOn = !!rxSub;   // the parent's eq column: each row's share of the sub row's eq
  const subEq = rxOn ? flRxSubRowEq(subFormula, rxSub.amount, rxSub.groups) : null;
  const subFracs = (typeof computeCompositionFractions === 'function')
    ? computeCompositionFractions(subFormula) : { rows: [] };
  // Parent's contribution from this sub-row in current basis ($/basisUnit).
  // For overridden rows, perBasis already in basis terms; otherwise scale.
  const subContributionPerBasis = parentBreakdownRow?.perBasis ?? null;
  // Each row's share of the sub-formula's cost (not its share of the mass: wax at $4/kg and fragrance at $40/kg
  // split 92/8 before), its parts Not mixed in included per kg through one piece (a wick, 12-04).
  const subShare = new Map(); let subSplit = false;
  if (subContributionPerBasis != null && typeof computeFormulationCost === 'function') {
    const sc = computeFormulationCost(subFormula, ccy, 'kg');
    const g = (sc && sc.countedRows && sc.countedRows.length && typeof flOnePieceGrams === 'function') ? flOnePieceGrams(subFormula) : null;
    const parts = [];
    (sc && sc.breakdown || []).forEach(b => { if (b.row && isFinite(b.contribution)) parts.push([b.row, b.contribution]); });
    if (g > 0) sc.countedRows.forEach(r => { if (isFinite(r.perPiece)) parts.push([r.row, r.perPiece / (g / 1000)]); });
    const tot = parts.reduce((s, p) => s + p[1], 0);
    if (tot > 0) { subSplit = true; parts.forEach(([row, v]) => subShare.set(row, (subShare.get(row) || 0) + v / tot)); }
  }

  const subFormulaName = subFormula.name || subFormula.uid || '—';
  const ingHeader = `<tr style="background:var(--dk-subtle, #f8fafc);border-top:2px solid var(--border)">
    <td colspan="${(scaleActive ? 11 : 10) + (rxOn ? 1 : 0)}" style="padding:6px 14px 6px ${36 + ind}px;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.04em">
      from <strong style="color:var(--text);text-transform:none;letter-spacing:0">${esc(subFormulaName)}</strong>${parentFrac != null && isFinite(parentFrac) ? `<span style="text-transform:none;letter-spacing:0"> · % in it, then of the total</span>` : ''}
    </td>
  </tr>`;

  const rows = (subFormula.composition || []).map((cc, i) => {
    const fr = subFracs.rows[i];
    const childIsSub = !!cc.formulationId;
    const childIng   = !childIsSub ? db.ingredients.find(x => x.id === cc.ingredientId) : null;
    const childSubF  = childIsSub   ? db.formulations.find(g => g.id === cc.formulationId) : null;

    // % within the sub-formula (so the sub's child rows sum to 100%).
    let pctNum;
    if (fr && fr.massFraction != null && isFinite(fr.massFraction)) {
      pctNum = fr.massFraction;
    } else if (fr && fr.kind === 'wt-frac') {
      pctNum = (parseFloat(cc.amount) || 0) / 100;
    } else {
      pctNum = null;
    }
    // Both shares (Jun 16 Dec): within the sub-formula (its rows sum to 100%), then of the whole formula.
    const ofTotal = pctNum != null && parentFrac != null && isFinite(parentFrac) ? pctNum * parentFrac : null;
    const pctStr = pctNum != null ? _fmPctTxt(pctNum) + '%'
      + (ofTotal != null ? `<span class="comp-sub-oftotal"> · ${_fmPctTxt(ofTotal)}% of total</span>` : '') : '—';

    // Cost contribution back-scaled to the parent's basis.
    // parent's perBasis from sub-row × child's wt-fraction within sub.
    let costStr = '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
    const share = subSplit ? (subShare.has(cc) ? subShare.get(cc) : null) : pctNum;
    let childPerBasis = null;
    if (subContributionPerBasis != null && share != null && isFinite(share)) {
      childPerBasis = subContributionPerBasis * share;
      costStr = `<span style="color:var(--text-muted)">${formatMoney(childPerBasis, ccy)}</span>`;
    }

    const cKey = nest.key ? `${nest.key}/${i}` : '';
    const cLoop = childSubF && nest.seen.includes(childSubF.id);   // a loop never opens
    const cOpen = !!(childSubF && cKey && !cLoop && nest.depth < 8 && _compExpandedRows.has(cKey));
    const cCaret = childSubF && cKey && !cLoop && nest.depth < 8
      ? `<button type="button" class="comp-sub-caret" onclick="toggleCompositionSubExpand('${escJsAttr(nest.key.split(':')[0])}','${escJsAttr(cKey)}')" aria-label="${cOpen ? 'Collapse' : 'Expand'} ${esc(childSubF.name || '')}" aria-expanded="${cOpen}"><span class="fl-tri ${cOpen ? 'fl-tri-down' : 'fl-tri-right'}"></span></button>`
      : `<span style="color:var(--text-muted);margin-right:4px"><span class="fl-tri fl-tri-down"></span></span>`;
    const nameHtml = childIsSub
      ? (childSubF
          ? `${cCaret}<a style="color:var(--primary);cursor:pointer;font-style:italic" onclick="_compOpenSubAt('${escJsAttr(nest.key.split(':')[0])}','${childSubF.id}',${ofTotal != null ? +ofTotal.toPrecision(9) : 'null'})" data-formula-popover-id="${childSubF.id}">${esc(childSubF.name || childSubF.uid || '—')}</a>`
          : `<span style="color:var(--text-muted);margin-right:4px"><span class="fl-tri fl-tri-down"></span></span><em style="color:var(--text-muted)">[deleted sub-formula]</em>`)
      : (childIng
          ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('ingredient-detail','${childIng.id}')" title="View ingredient">${esc(childIng.name)}</a>`
          : `<em style="color:var(--text-muted)">[deleted]</em>`);

    return `<tr style="background:var(--dk-subtle, #fcfcfd)">
      <td data-col="drag-grip" class="desktop-only" style="padding:0 4px"></td>
      <td data-col="idx" style="color:var(--dk-dim, #cbd5e1);text-align:right;padding-right:4px">↳</td>
      <td data-col="ingredient" style="padding-left:${28 + ind}px;font-size:12px">${nameHtml}</td>
      <td data-col="role"><span style="font-size:11px;color:var(--text-muted)">${esc(cc.role || '')}</span></td>
      <td data-col="amount" style="font-size:12px;color:var(--text-muted)">${esc(cc.amount ?? '—')}</td>
      <td data-col="unit" style="font-size:12px;color:var(--text-muted)">${esc(cc.unit || '—')}</td>
      ${rxOn ? `<td data-col="eq" style="text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;font-size:12px;color:var(--text-muted)">${flRxEqCellHtml(subEq.get(i))}</td>` : ''}
      ${scaleActive ? '<td data-col="scaled"></td>' : ''}
      <td data-col="pct" style="font-size:12px;color:var(--text-muted)">${pctStr}</td>
      <td data-col="cost" style="text-align:right;font-size:12px">${costStr}</td>
      <td data-col="notes" style="font-size:11px;color:var(--text-muted)">${esc(cc.notes || '')}</td>
      <td data-col="actions"></td>
    </tr>${cOpen ? _renderSubFormulaChildRows(parentFormula, childSubF, childPerBasis != null ? { perBasis: childPerBasis } : null, basisUnit, ccy, scaleActive, null, ofTotal, { key: cKey, depth: nest.depth + 1, seen: [...nest.seen, childSubF.id] }) : ''}`;
  }).join('');

  return ingHeader + rows;
}

// Re-render the composition card body and re-wire the column resize
// handles. Has two code paths:
//   - First render (no `#comp-scale-control` yet): full card-body fill.
//   - Live update (control exists): only swap `#comp-table-region`
//     innerHTML so the scale-to-batch <input> keeps its focus + caret
//     mid-keystroke (the bug fix). Auxiliary scale-control bits — the
//     "× clear" button and the density-missing warning chip — get a
//     surgical visibility update that never touches the input element.
function _refreshCompositionTable(f) {
  const tab = document.getElementById('tab-composition');
  if (!tab) return;
  const cardBody = tab.querySelector('.card-body');
  if (!cardBody) return;
  const liveTableRegion = document.getElementById('comp-table-region');
  if (!liveTableRegion) {
    // First render — fill the entire card body in one pass.
    cardBody.innerHTML = renderCompositionTable(f);
    _setupCompTableResize();
    return;
  }
  // Live update — build fresh HTML into a detached container, then
  // transfer ONLY the table region. The detached element is GC'd
  // immediately; the live scale-control input is untouched, so focus +
  // caret + IME composition state all stay intact across keystrokes.
  const tmp = document.createElement('div');
  tmp.innerHTML = renderCompositionTable(f);
  const newRegion = tmp.querySelector('#comp-table-region');
  if (newRegion) liveTableRegion.innerHTML = newRegion.innerHTML;
  _setupCompTableResize();
  _refreshCompScaleAuxiliary(f);
  // Pricing & Margin reads the same cost: redraw it too unless someone is typing in it (dogfood 11 Dec: it kept
  // $30.50 / kg while the table above said $0.65).
  const mp = document.getElementById('form-margin-panel');
  if (mp && !mp.contains(document.activeElement) && typeof _marginPanelHtml === 'function') {
    const t2 = document.createElement('div'); t2.innerHTML = _marginPanelHtml(f);
    const fresh = t2.querySelector('#form-margin-panel');
    if (fresh) mp.replaceWith(fresh); else mp.remove();
  } else if (!mp && typeof _marginPanelHtml === 'function') {
    // The first price typed in the table is what gives it something to show (24 Dec: it waited for a reload).
    tab.insertAdjacentHTML('beforeend', _marginPanelHtml(f));
  }
  // The Overview's cost strip reads it too (dogfood 17 Dec, F4: ten prices typed here, and Overview still said
  // "no prices yet · 10" until the page was left and opened again).
  const strip = document.querySelector('.fm-cost-strip');
  if (strip && typeof _formulaSummaryBarHtml === 'function') {
    const t3 = document.createElement('div'); t3.innerHTML = _formulaSummaryBarHtml(f);
    const fresh = t3.querySelector('.fm-cost-strip'); if (fresh) strip.replaceWith(fresh);
  }
}

// Surgical refresh of the scale-control's mutable presentational bits
// (clear-button visibility + density-missing warning chip) WITHOUT
// re-rendering the input or unit dropdown. Called by the partial-update
// path of _refreshCompositionTable.
function _refreshCompScaleAuxiliary(f) {
  const state = _compScale[f.id] || null;
  const active = !!(state && state.amount > 0);
  const scaled = active && typeof scaleToWeighout === 'function'
    ? scaleToWeighout(f, state.amount, state.unit) : null;
  const clearBtn = document.getElementById('comp-scale-clear');
  if (clearBtn) clearBtn.style.display = active ? 'inline-flex' : 'none';
  const warning = document.getElementById('comp-scale-warning');
  if (warning) {
    if (active && scaled && scaled.anyNull) {
      warning.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.adf3b13cdb", { defaultValue: "⚠ some rows need density to scale in {{p0}}", p0: esc(state.unit) }) : (`⚠ some rows need density to scale in ${esc(state.unit)}`));
      warning.style.display = 'inline';
    } else {
      warning.style.display = 'none';
    }
  }
}

// Apply persisted widths + attach drag-to-resize handles to the composition
// table's <th> cells. Saves widths under db.colConfig.composition.widths
// so the choice survives navigation and reload.
function _setupCompTableResize() {
  const table = document.getElementById('comp-table');
  if (!table) return;
  const cfg = (typeof getColConfig === 'function') ? getColConfig('composition') : { widths: {} };
  cfg.widths = cfg.widths || {};
  // Widths seeded from the defaults before 28 Oct were kept in cfg.widths as if the user had chosen them; a stored
  // width equal to its old default is no choice, so it goes and the column is fitted like any other.
  Object.keys(cfg.widths).forEach(col => { if ((_COMP_LEGACY_WIDTHS[col] || []).includes(cfg.widths[col])) delete cfg.widths[col]; });
  // Until 25 Dec a drag stored EVERY column's width, not just the one dragged, so nothing was left to fit and a
  // narrower pane pushed the table out of its card. Those saves go once; the fit takes over again.
  if (!cfg.fit2) {
    const cols = [...table.querySelectorAll('thead th[data-col]')].map(th => th.dataset.col).filter(c => c !== 'drag-grip');
    if (cols.length > 2 && cols.every(c => cfg.widths[c] != null)) cfg.widths = {};
    cfg.fit2 = 1;
    if (typeof db !== 'undefined' && db.colConfig) { db.colConfig.composition = cfg; if (typeof _saveColConfig === 'function') _saveColConfig(); }
  }
  _compAutoFit(table, cfg);
  if (typeof _renderColWidths === 'function') _renderColWidths(table, 'composition');
  // Wire up the standard resize-handle (same widget every other table uses)
  if (typeof enableColResize === 'function') enableColResize(table, 'composition');
  // The pane changes width (sidebar, window, a panel): fit again, so the table stays inside its card.
  if (typeof ResizeObserver === 'function' && table.parentElement && !table.parentElement._compRo) {
    let w0 = table.parentElement.clientWidth, raf = 0;
    const ro = new ResizeObserver(() => {
      const wrap = table.parentElement; if (!wrap || !table.isConnected) { ro.disconnect(); return; }
      if (window._colResizing || Math.abs(wrap.clientWidth - w0) < 2) return;
      w0 = wrap.clientWidth;
      cancelAnimationFrame(raf); raf = requestAnimationFrame(_compRefit);
    });
    ro.observe(table.parentElement); table.parentElement._compRo = ro;
  }
}
// Fit again once the table can be measured: the user's widths stay, only unsized columns move.
function _compRefit() {
  const table = document.getElementById('comp-table');
  if (!table || !table.getClientRects().length || typeof getColConfig !== 'function') return;
  _compAutoFit(table, getColConfig('composition'));
  if (typeof _renderColWidths === 'function') _renderColWidths(table, 'composition');
}
// The widths the defaults used to seed (amount was 80 until 42u, eq 120 / 96 during the reactive build).
const _COMP_LEGACY_WIDTHS = { idx: [44], ingredient: [180], role: [130], amount: [80, 90], unit: [90], pct: [120], cost: [140], notes: [150], actions: [96], eq: [96, 120] };
// Jun, 28 Oct: "composition table default should show as much filled in content as possible to start". A column the
// user hasn't sized gets what its content needs (whole names; an empty Notes column only its header), the leftover
// goes to Ingredient, and only a pane too narrow for all of it shrinks the widest columns first. The fit is never
// stored (window.__flAutoColWidths, read by _renderColWidths): a drag pins what's on screen as the user's own.
const _COMP_AUTO_CAP = { ingredient: 420, notes: 320, role: 220, cost: 240, pct: 170, eq: 150 };
// Only these give way; buttons, badges, amounts and eq values keep their whole width (clipped they'd be unreadable).
const _COMP_AUTO_GIVE = ['notes', 'cost', 'pct', 'idx', 'scaled', 'ingredient'];
const _COMP_AUTO_MIN = { cost: 136, pct: 146 };   // the Set $/kg input stays whole, and the % bar with its number
function _compAutoFit(table, cfg) {
  const auto = (window.__flAutoColWidths = window.__flAutoColWidths || {});
  const sq = (window.__flSqueezeColWidths = window.__flSqueezeColWidths || {});
  delete auto[table.id]; delete sq[table.id];
  const wrap = table.parentElement, avail = wrap ? wrap.clientWidth : 0;
  const ths = [...table.querySelectorAll('thead th[data-col]')].filter(th => th.offsetParent !== null || th.getClientRects().length);
  const free = ths.map(th => th.dataset.col).filter(c => cfg.widths[c] == null && c !== 'drag-grip');   // the grip keeps its 20px
  const mine = ths.map(th => th.dataset.col).filter(c => cfg.widths[c] != null && c !== 'drag-grip');
  if (!avail || !(free.length || mine.length)) return;
  // Content widths in one pass: free columns squeezed to 1px, headers single-line, so scrollWidth is the content.
  // The table fills its pane (min-width:100%), which would hand the squeezed columns the slack: off while measuring.
  const minW = table.style.minWidth;
  table.style.minWidth = '0';
  auto[table.id] = Object.fromEntries(free.map(c => [c, 1]));
  sq[table.id] = Object.fromEntries(mine.map(c => [c, 1]));
  _renderColWidths(table, 'composition');
  const nat = {}, head = {};
  // scrollWidth of an overflowing cell leaves out its right padding: add it back.
  const padR = el => parseFloat(getComputedStyle(el).paddingRight) || 0;
  free.concat(mine).forEach(c => {
    const th = table.querySelector(`thead th[data-col="${c}"]`);
    const ws = th.style.whiteSpace; th.style.whiteSpace = 'nowrap';
    head[c] = th.scrollWidth + padR(th); th.style.whiteSpace = ws;
    let w = head[c];
    // Recipe rows only: the TOTAL row's notes ("4 rows unpriced — enter manually…") can wrap; names can't.
    table.querySelectorAll(`tbody tr[data-row-idx] td[data-col="${c}"]`).forEach(td => {
      if (td.colSpan > 1) return;
      w = Math.max(w, td.scrollWidth + padR(td));
      // An input's text isn't content to scrollWidth (a note): measure its value.
      td.querySelectorAll('input[type=text]').forEach(inp => { if (inp.value) w = Math.max(w, _compTextWidth(inp.value, inp) + 40); });
    });
    nat[c] = Math.ceil(w) + 2;
  });
  table.style.minWidth = minW;
  delete sq[table.id];
  // What the fit can't move: the user's widths and the grip, as they stand.
  const fixed = ths.filter(th => !free.includes(th.dataset.col)).reduce((t, th) => t + (cfg.widths[th.dataset.col] != null ? cfg.widths[th.dataset.col] : th.getBoundingClientRect().width), 0);
  const room = avail - fixed;
  const want = c => Math.min(nat[c], _COMP_AUTO_CAP[c] || 260);
  const min = c => Math.max(40, Math.min(want(c), Math.max(head[c], _COMP_AUTO_MIN[c] || 0)));
  let out = Object.fromEntries(free.map(c => [c, want(c)]));
  const total = () => free.reduce((t, c) => t + out[c], 0);
  if (total() > room) {
    // Too narrow for everything: what holds the least filled-in content gives way first (an empty Notes, the
    // unpriced Cost inputs, the % bar), long names last, each no narrower than its header. Past that the table scrolls.
    let short = total() - room;
    // Notes holding text, or Cost holding prices, are content too: they wait with the recipe.
    const cells = c => [...table.querySelectorAll(`tbody tr[data-row-idx] td[data-col="${c}"]`)];
    const filled = { notes: cells('notes').some(td => (td.querySelector('input') || {}).value), cost: cells('cost').some(td => !td.querySelector('input')) };
    const order = [..._COMP_AUTO_GIVE.filter(c => !filled[c]), ...Object.keys(filled).filter(c => filled[c])].filter(c => c !== 'ingredient').concat(['ingredient']);
    order.filter(c => out[c] != null).forEach(c => { const cut = Math.min(short, out[c] - min(c)); if (cut > 0) { out[c] -= cut; short -= cut; } });
  } else if (out.ingredient != null) {
    out.ingredient += room - total();   // the leftover: whole names first
  }
  auto[table.id] = Object.fromEntries(free.map(c => [c, Math.floor(out[c])]));
  // Still wider than the pane: the user's own widths give way too, down to the same floors, so the table stays in its
  // card; their stored widths come back as soon as there is room.
  let over = fixed + free.reduce((t, c) => t + Math.floor(out[c]), 0) - avail;
  if (over > 0 && mine.length) {
    const s = {};
    mine.slice().sort((a, b) => (cfg.widths[b] - min(b)) - (cfg.widths[a] - min(a))).forEach(c => {
      const cut = Math.min(over, Math.max(0, cfg.widths[c] - min(c)));
      if (cut > 0) { s[c] = Math.floor(cfg.widths[c] - cut); over -= cut; }
    });
    if (Object.keys(s).length) sq[table.id] = s;
  }
}
let _compMeasureCtx = null;
function _compTextWidth(text, el) {
  try {
    _compMeasureCtx = _compMeasureCtx || document.createElement('canvas').getContext('2d');
    const cs = getComputedStyle(el);
    _compMeasureCtx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    return _compMeasureCtx.measureText(String(text)).width;
  } catch (_) { return String(text).length * 7; }
}

// My own view of this formula (Jun, 18 Oct): the formula itself doesn't change, so anyone may switch.
function setCostBasisUnit(formulationId, unit) {
  const f = db.formulations.find(x => x.id === formulationId);
  if (!f) return;
  flSetFmlBasis(f.id, 'cost', unit);
  _refreshCompositionTable(f);
}

function setPercentBasis(formulationId, basis) {
  const f = db.formulations.find(x => x.id === formulationId);
  if (!f) return;
  flSetFmlBasis(f.id, 'pct', basis);
  _refreshCompositionTable(f);
}


function setCostOverride(formulationId, ingredientId, value) {
  const f = db.formulations.find(x => x.id === formulationId);
  if (!f) return;
  const v = parseFloat(value);
  if (!isFinite(v)) return;
  f.costOverrides = f.costOverrides || {};
  f.costOverrides[ingredientId] = {
    value: v,
    basisUnit: flCostBasisFor(f),
    currency: f.costCurrency || 'USD',
    updatedAt: new Date().toISOString(),
  };
  _fmlSyncSave(f);
  _refreshCompositionTable(f);
}

// The ingredient's own price, typed on a formula's Composition tab (11 Dec). Per the table's basis unit and currency.
function setIngredientPriceFromFormula(formulationId, ingredientId, value, perUnit) {
  const f = db.formulations.find(x => x.id === formulationId);
  const ing = db.ingredients.find(x => x.id === ingredientId);
  const v = parseFloat(value);
  if (!f || !ing || !isFinite(v) || v < 0) return;
  const unit = perUnit || flCostBasisFor(f), currency = f.costCurrency || 'USD';
  updateIngredient(ing.id, { cost: { value: v, currency, unit, source: 'manual', updatedAt: new Date().toISOString() } });
  const next = _flPriceKey._next; _flPriceKey._next = false;
  _refreshCompositionTable(f);
  // Tab or Enter moved on: the table redrew, so focus the next price still asked for (it was lost to the page).
  if (next) { const nx = document.querySelector('input[data-fl-price]'); if (nx) nx.focus(); }
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.2db0d40c52", { defaultValue: "{{p0}}: {{p1}} / {{p2}} saved to the ingredient", p0: ing.name, p1: typeof formatMoney === 'function' ? formatMoney(v, currency) : v, p2: unit }) : (`${ing.name}: ${typeof formatMoney === 'function' ? formatMoney(v, currency) : v} / ${unit} saved to the ingredient`)), null, { key: 'fl-price-saved' });
}
// A price box on the Composition table (dogfooding 14 Dec, DF-1214 #2): Enter saves it, as Tab does; both then go
// to the next row still without a price. Before, Enter did nothing and Tab dropped focus to the page.
function _flPriceKey(e, el) {
  if (e.key !== 'Enter' && !(e.key === 'Tab' && !e.shiftKey)) return;
  if (String(el.value).trim() === '') return;
  e.preventDefault();
  _flPriceKey._next = true;
  el.blur();   // fires change → setIngredientPriceFromFormula
  if (_flPriceKey._next) _flPriceKey._next = false;   // the value did not change: nothing redrew
}

function clearCostOverride(formulationId, ingredientId) {
  const f = db.formulations.find(x => x.id === formulationId);
  if (!f || !f.costOverrides) return;
  delete f.costOverrides[ingredientId];
  _fmlSyncSave(f);
  _refreshCompositionTable(f);
}

function renderStepsTable(f) {
  const steps = f.steps || [];
  if (!steps.length) return `<div style="text-align:center;color:var(--text-muted);padding:24px">No steps added yet.</div>`;
  return `<div id="steps-list" data-formula-id="${f.id}"
    ondragover="_stepListDragOver(event)"
    ondrop="_stepListDrop(event)">
    ${steps.map((s, idx) => {
      const ingChips = (s.ingredientIds || [])
        .map(id => db.ingredients.find(x => x.id === id))
        .filter(Boolean)
        .map(ing => `<a onclick="navigate('ingredient-detail','${ing.id}')" style="display:inline-flex;align-items:center;padding:2px 8px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:9999px;font-size:11.5px;color:var(--dk-blue-fg, #1e3a8a);cursor:pointer;text-decoration:none">${esc(ing.name)}</a>`);
      const subChips = (s.subFormulaIds || [])
        .map(id => db.formulations.find(g => g.id === id))
        .filter(Boolean)
        .map(sub => `<a onclick="navigate('formulation-detail','${sub.id}')" data-formula-popover-id="${sub.id}" style="display:inline-flex;align-items:center;padding:2px 8px;background:var(--dk-violet-bg, #f5f3ff);border:1px solid var(--dk-violet-line, #ddd6fe);border-radius:9999px;font-size:11.5px;color:var(--dk-violet-fg, #6d28d9);cursor:pointer;text-decoration:none;font-style:italic"><span class="fl-tri fl-tri-down"></span> ${esc(sub.name || sub.uid || '—')}</a>`);
      const ingredientChips = [...ingChips, ...subChips].join(' ');
      return `
      <div class="step-row" draggable="true" data-step-idx="${idx}"
        ondragstart="_stepDragStart(event)" ondragend="_stepDragEnd(event)"
        style="display:flex;gap:12px;align-items:start;padding:12px;border:1px solid var(--border);border-radius:8px;margin-bottom:8px;background:var(--dk-surface, #fff)">
        <div style="display:flex;flex-direction:row;align-items:center;gap:8px">
          <span class="step-drag-grip desktop-only" title="Drag to reorder" style="cursor:grab;color:var(--dk-dim, #cbd5e1);font-size:18px;line-height:1;user-select:none">⠿</span>
          <div class="step-num">${idx+1}</div>
        </div>
        <div style="flex:1">
          <div class="step-title" style="font-weight:500;margin-bottom:4px">${esc(s.description)}</div>
          ${ingredientChips ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:4px">${ingredientChips}</div>` : ''}
          <div style="display:flex;gap:16px;font-size:12px;color:var(--text-muted)">
            ${flStepCondHtml(s)}
            ${_stepEquipmentRefsHtml(s)}
          </div>
          ${s.notes ? `<div style="margin-top:4px;font-size:12px;color:var(--text-muted)">${esc(s.notes)}</div>` : ''}
        </div>
        <div style="display:flex;gap:4px">
          <button class="btn btn-secondary btn-sm btn-icon" onclick="openStepModal('${f.id}',${idx})" title="Edit">${ICON.edit}</button>
          <button class="btn btn-danger btn-sm btn-icon" onclick="deleteStep('${f.id}',${idx})" title="Remove"><span class="fl-cross" aria-hidden="true"></span></button>
        </div>
      </div>`;
    }).join('')}
  </div>`;
}

// HTML5 drag-and-drop wiring for procedure-step reordering. The drag source
// stores its index on a module-level variable; dragover paints a thin line
// above or below the hovered row to indicate the insertion point; drop
// computes the target index and hands off to moveStepByDrag.
let _stepDragFromIdx = null;
function _stepDragStart(e) {
  const row = e.target.closest('.step-row');
  if (!row) return;
  _stepDragFromIdx = parseInt(row.dataset.stepIdx, 10);
  row.style.opacity = '0.4';
  e.dataTransfer.effectAllowed = 'move';
  // Required for Firefox to fire drag events
  try { e.dataTransfer.setData('text/plain', String(_stepDragFromIdx)); } catch {}
}
function _stepDragEnd(e) {
  const row = e.target.closest('.step-row');
  if (row) row.style.opacity = '';
  _stepDragFromIdx = null;
  document.querySelectorAll('.step-row').forEach(r => {
    r.style.borderTop = '';
    r.style.borderBottom = '';
  });
}
function _stepListDragOver(e) {
  if (_stepDragFromIdx == null) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  // Highlight the insertion point.
  const row = e.target.closest('.step-row');
  document.querySelectorAll('.step-row').forEach(r => {
    r.style.borderTop = '';
    r.style.borderBottom = '';
  });
  if (!row) return;
  const rect = row.getBoundingClientRect();
  const above = (e.clientY - rect.top) < rect.height / 2;
  row.style[above ? 'borderTop' : 'borderBottom'] = '2px solid var(--primary)';
}
function _stepListDrop(e) {
  if (_stepDragFromIdx == null) return;
  e.preventDefault();
  const list = e.currentTarget;
  const fId = list.dataset.formulaId;
  const bId = list.dataset.batchId;   // batch-override list uses this instead
  const row = e.target.closest('.step-row');
  let toIdx;
  const totalSteps = fId
    ? (getFormulation(fId)?.steps || []).length
    : (typeof getBatch === 'function' ? (getBatch(bId)?.stepsOverride || []).length : 0);
  if (!row) {
    toIdx = totalSteps;
  } else {
    const rect = row.getBoundingClientRect();
    const above = (e.clientY - rect.top) < rect.height / 2;
    toIdx = parseInt(row.dataset.stepIdx, 10) + (above ? 0 : 1);
  }
  const fromIdx = _stepDragFromIdx;
  _stepDragFromIdx = null;
  if (fId) moveStepByDrag(fId, fromIdx, toIdx);
  else if (bId) moveBatchStepByDrag(bId, fromIdx, toIdx);
}

// HTML5 drag-and-drop wiring for composition-row reordering. Mirrors the
// step-row drag implementation above. The grip cell (⠿) is hidden on mobile
// via .desktop-only so accidental touch drags don't clobber order on small
// screens. On drop, the canonical f.composition array is rewritten to match
// the new visual order and any active column sort is cleared.
let _compDragFromOrigIdx = null;
function _compDragStart(e) {
  const row = e.target.closest('tr[data-comp-orig-idx]');
  if (!row) return;
  _compDragFromOrigIdx = parseInt(row.dataset.compOrigIdx, 10);
  row.style.opacity = '0.4';
  e.dataTransfer.effectAllowed = 'move';
  try { e.dataTransfer.setData('text/plain', String(_compDragFromOrigIdx)); } catch {}
}
function _compDragEnd(e) {
  const row = e.target.closest('tr[data-comp-orig-idx]');
  if (row) row.style.opacity = '';
  _compDragFromOrigIdx = null;
  document.querySelectorAll('tr[data-comp-orig-idx]').forEach(r => {
    r.style.borderTop = '';
    r.style.borderBottom = '';
  });
}
function _compTbodyDragOver(e) {
  if (_compDragFromOrigIdx == null) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  const row = e.target.closest('tr[data-comp-orig-idx]');
  document.querySelectorAll('tr[data-comp-orig-idx]').forEach(r => {
    r.style.borderTop = '';
    r.style.borderBottom = '';
  });
  if (!row) return;
  const rect = row.getBoundingClientRect();
  const above = (e.clientY - rect.top) < rect.height / 2;
  row.style[above ? 'borderTop' : 'borderBottom'] = '2px solid var(--primary)';
}
function _compTbodyDrop(e) {
  if (_compDragFromOrigIdx == null) return;
  e.preventDefault();
  const tbody = e.currentTarget;
  const fId = tbody.closest('table')?.dataset?.formulaId;
  if (!fId) return;
  const targetRow = e.target.closest('tr[data-comp-orig-idx]');
  const allRows = [...tbody.querySelectorAll('tr[data-comp-orig-idx]')];
  const fromOrigIdx = _compDragFromOrigIdx;
  _compDragFromOrigIdx = null;
  allRows.forEach(r => { r.style.borderTop = ''; r.style.borderBottom = ''; r.style.opacity = ''; });
  let toOrigIdx = null;
  let above = true;
  if (targetRow) {
    toOrigIdx = parseInt(targetRow.dataset.compOrigIdx, 10);
    const rect = targetRow.getBoundingClientRect();
    above = (e.clientY - rect.top) < rect.height / 2;
  }
  moveCompRowByDrag(fId, fromOrigIdx, toOrigIdx, above, allRows);
}

// Returns the list of <option> elements for the composition row's Unit
// dropdown: built-in fractional/mass/volume/count units, then any custom
// units in db.customUnits, then a "+ Define new unit…" entry that opens
// the unit-definition modal.
// Composition unit picker — used by the formula composition row (which
// owns the "+ Define new unit…" flow via fmHandleUnitChange) AND by
// inline cell editors on sample variants + batch actualComposition
// (which can't host the modal because their onchange immediately saves
// the cell). Pass { allowDefine: false } from inline contexts to drop
// the define-new option; without that, picking it would save the
// literal '__define__' string as the unit.
function _compositionUnitOptions(currentUnit, opts = {}) {
  const { allowDefine = true } = opts;
  const cur = currentUnit || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.1db68b9a5c", { defaultValue: "wt%" }) : ('wt%'));
  const fractional = ['wt%', 'vol%'];
  const massBuiltins   = ['mg', 'g', 'kg', 'ton', 'lb', 'oz'];
  const volBuiltins    = ['µL', 'mL', 'L', 'tsp', 'tbsp', 'cup', 'fl_oz', 'pt', 'qt', 'gal', 'drum'];
  const lengthBuiltins = ['mm', 'cm', 'm', 'in', 'ft', 'yd'];
  const chem  = ['ppm', 'ppb', 'eq', 'mol'];
  const count = ['each', 'piece'];   // with a Weight per piece on the ingredient, a counted row costs and weighs out (2 Dec)
  const custom = Object.keys((typeof db !== 'undefined' && db?.customUnits) || {});
  // The lab's own counted stock units (dogfood 6 Dec: a jar stocked in "jar" could only be written "1 piece"): a recipe
  // can say 1 jar. Each is a piece unit, so it costs and weighs through the ingredient's Weight per jar.
  ((typeof db !== 'undefined' && db?.ingredients) || []).forEach(i => {
    const u = i && typeof i.stockUnit === 'string' ? i.stockUnit.trim() : '';
    if (u && u.length <= 24 && count.length < 22 && !count.includes(u) && !custom.includes(u) && typeof flIsPieceUnit === 'function' && flIsPieceUnit(u)) count.push(u);
  });
  const groups = [
    { label: 'Fractional',    units: fractional },
    { label: 'Mass',          units: massBuiltins },
    { label: 'Volume',        units: volBuiltins },
    { label: 'Length',        units: lengthBuiltins },
    { label: 'Chemistry',     units: chem },
    { label: 'Count',         units: count },
  ];
  if (custom.length) groups.push({ label: 'Custom (yours)', units: custom });
  const groupsHtml = groups.map(g =>
    `<optgroup label="${esc(g.label)}">${g.units.map(u =>
      `<option value="${esc(u)}"${u===cur?' selected':''}>${esc(u)}</option>`).join('')}</optgroup>`
  ).join('');
  // Make sure the current value is selected even if it's a free-typed unit
  // not in any group (e.g. legacy data).
  const allKnown = new Set([...fractional, ...massBuiltins, ...volBuiltins, ...lengthBuiltins, ...chem, ...count, ...custom]);
  const orphan = (cur && !allKnown.has(cur))
    ? `<optgroup label="In use"><option value="${esc(cur)}" selected>${esc(cur)}</option></optgroup>`
    : '';
  const defineOpt = allowDefine
    ? `<optgroup label="—"><option value="__define__">+ Define new unit…</option></optgroup>`
    : '';
  return orphan + groupsHtml + defineOpt;
}

// Dialog asking the user to declare what a custom unit means. Saves via
// addCustomUnit() and (optionally) calls onSaved with the unit name.
// Build 31y: it STACKS over whatever form is open (its own backdrop, like the
// confirm dialog) instead of going through showModal, which replaced the open
// modal. Opening it from Add Ingredient's cost "＋" swapped the ingredient
// draft out, and Cancel then closed everything, draft lost. The composition
// editors used to warn "this closes your draft" for the same reason.
function openDefineUnitModal(prefillName, onSaved) {
  document.getElementById('define-unit-backdrop')?.remove();
  const el = document.createElement('div');
  el.className = 'modal-backdrop';
  el.id = 'define-unit-backdrop';
  el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.e1d116f1db", { defaultValue: "<div class=\"modal\" onclick=\"event.stopPropagation()\" style=\"max-width:520px\"> <div class=\"modal-header\"> <h3>Define custom unit</h3> {{p0}} </div> <div class=\"modal-body\"> <div class=\"form-grid\"> <div class=\"form-group span-2\"> <div style=\"font-size:13px;color:var(--text-muted);line-height:1.5;margin-bottom:6px\"> Define your custom unit relative to the standard base (kilograms for mass, liters for volume) to enable automatic cost calculations and conversions across TTLab. </div> </div> <div class=\"form-group\"> <label>Unit name *</label> <input id=\"cu-name\" value=\"{{p1}}\" placeholder=\"e.g. bag-50kg, pail, scoop\" /> </div> <div class=\"form-group\"> <label>Dimension *</label> <select id=\"cu-dim\" onchange=\"(()=>{const v=this.value;document.getElementById('cu-base-label').textContent = v==='volume' ? 'L' : v==='length' ? 'm' : v==='count' ? '(no conversion)' : 'kg'; document.getElementById('cu-factor-wrap').style.opacity = v==='count' ? 0.4 : 1;}).call(this);\"> <option value=\"mass\">Mass</option> <option value=\"volume\">Volume</option> <option value=\"length\">Length</option> <option value=\"count\">Count (no conversion — only allows manual override pricing)</option> </select> </div> <div id=\"cu-factor-wrap\" class=\"form-group span-2\"> <label>1 of this unit equals…</label> <div style=\"display:flex;gap:8px;align-items:center\"> <input id=\"cu-factor\" type=\"number\" step=\"0.000001\" min=\"0\" placeholder=\"50\" style=\"width:140px\" /> <strong id=\"cu-base-label\" style=\"color:var(--primary)\">kg</strong> </div> <div style=\"font-size:11px;color:var(--text-muted);margin-top:4px\"> e.g. a \"bag-50kg\" = <strong>50</strong> kg; a \"pail-5gal\" = <strong>18.927</strong> L. </div> </div> </div> </div> <div class=\"modal-footer\"> <button class=\"btn btn-secondary\" onclick=\"_closeDefineUnit()\">Cancel</button> <button class=\"btn btn-primary\" id=\"cu-save\">Save unit</button> </div> </div>", p0: typeof flModalX === 'function' ? flModalX('_closeDefineUnit()') : '<button class="btn btn-secondary btn-sm" onclick="_closeDefineUnit()">✕</button>', p1: esc(prefillName || '') }) : (`
    <div class="modal" onclick="event.stopPropagation()" style="max-width:520px">
      <div class="modal-header">
        <h3>Define custom unit</h3>
        ${typeof flModalX === 'function' ? flModalX('_closeDefineUnit()') : '<button class="btn btn-secondary btn-sm" onclick="_closeDefineUnit()">✕</button>'}
      </div>
      <div class="modal-body">
        <div class="form-grid">
          <div class="form-group span-2">
            <div style="font-size:13px;color:var(--text-muted);line-height:1.5;margin-bottom:6px">
              Define your custom unit relative to the standard base (kilograms for mass,
              liters for volume) to enable automatic cost calculations and conversions
              across TTLab.
            </div>
          </div>
          <div class="form-group">
            <label>Unit name *</label>
            <input id="cu-name" value="${esc(prefillName || '')}" placeholder="e.g. bag-50kg, pail, scoop" />
          </div>
          <div class="form-group">
            <label>Dimension *</label>
            <select id="cu-dim" onchange="(()=>{const v=this.value;document.getElementById('cu-base-label').textContent = v==='volume' ? 'L' : v==='length' ? 'm' : v==='count' ? '(no conversion)' : 'kg'; document.getElementById('cu-factor-wrap').style.opacity = v==='count' ? 0.4 : 1;}).call(this);">
              <option value="mass">Mass</option>
              <option value="volume">Volume</option>
              <option value="length">Length</option>
              <option value="count">Count (no conversion — only allows manual override pricing)</option>
            </select>
          </div>
          <div id="cu-factor-wrap" class="form-group span-2">
            <label>1 of this unit equals…</label>
            <div style="display:flex;gap:8px;align-items:center">
              <input id="cu-factor" type="number" step="0.000001" min="0" placeholder="50" style="width:140px" />
              <strong id="cu-base-label" style="color:var(--primary)">kg</strong>
            </div>
            <div style="font-size:11px;color:var(--text-muted);margin-top:4px">
              e.g. a "bag-50kg" = <strong>50</strong> kg; a "pail-5gal" = <strong>18.927</strong> L.
            </div>
          </div>
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" onclick="_closeDefineUnit()">Cancel</button>
        <button class="btn btn-primary" id="cu-save">Save unit</button>
      </div>
    </div>`));
  // Close only when the press STARTED on the backdrop (same guard as the others).
  let _down = null;
  el.addEventListener('mousedown', e => { _down = e.target; });
  el.addEventListener('click', e => { if (e.target === el && _down === el) _closeDefineUnit(); });
  el.querySelector('#cu-save').addEventListener('click', () => {
    const name = (document.getElementById('cu-name')?.value || '').trim();
    if (!name) { flRefuse('Enter a unit name.', 'cu-name'); return; }
    const dim = document.getElementById('cu-dim')?.value;
    const factor = parseFloat(document.getElementById('cu-factor')?.value);
    if ((dim === 'mass' || dim === 'volume' || dim === 'length') && (!isFinite(factor) || factor <= 0)) {
      flRefuse('Enter a positive conversion factor.', 'cu-factor');
      return;
    }
    if (!addCustomUnit(name, dim, factor)) { flRefuse('Could not save unit. Check inputs.'); return; }
    _closeDefineUnit();
    if (onSaved) onSaved(name);
  });
  el.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target && e.target.tagName === 'INPUT') { e.preventDefault(); el.querySelector('#cu-save').click(); }
  });
  document.body.appendChild(el);
  requestAnimationFrame(() => document.getElementById('cu-name')?.focus());
}
function _closeDefineUnit() { document.getElementById('define-unit-backdrop')?.remove(); }

// PURE. The toast after saving a composition row names the formula, and a swap shows old → new. Dogfood 11 Dec:
// "Updated Benzyl alcohol + DHA blend" read as if the ingredient itself had changed.
function _fmRowSaveToastText(formulaName, prevName, newName) {
  if (prevName == null) return `Added ${newName} to ${formulaName}`;
  if (prevName && prevName !== newName) return `${formulaName}: ${prevName} → ${newName}`;
  return `${formulaName}: ${newName} row updated`;
}

function openCompositionModal(fId, rowIdx, _preselect, el) {
  const f = getFormulation(fId);
  if (rowIdx != null) { rowIdx = flRowAt(f?.composition, rowIdx, el, () => renderFormulationDetail(fId)); if (rowIdx < 0) return; }   // (11v)
  const row = rowIdx != null ? f.composition[rowIdx] : null;
  const rowTag = rowIdx != null ? flRowTag(f.composition, rowIdx) : null;
  // Formula-total context for the balance affordance in the shared fields
  // below. "Others" = every composition row EXCEPT the one being edited; a
  // percentage total is only meaningful when they're all wt%/vol% (mirrors the
  // full-editor gate). Fixed at open — the other rows aren't editable here.
  {
    // A part Not mixed in (1 wick) is outside the total (12-04).
    const _ciAside = typeof flCountedAside === 'function' ? flCountedAside(f.composition || []) : new Set();
    const otherRows = (f.composition || []).filter((r, i) => i !== rowIdx && !_ciAside.has(r));
    const othersAllPercent = otherRows.every(r => {
      const a = parseFloat(r.amount);
      return !a || r.unit === 'wt%' || r.unit === 'vol%';
    });
    const othersTotal = otherRows.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0);
    // Basis of the OTHER rows, for the mixed-units warning: does this row's unit
    // clash with a % / an absolute-weight row elsewhere in the formula?
    const _isAbs = u => (typeof MASS_TO_KG !== 'undefined' && u in MASS_TO_KG) || (typeof VOL_TO_L !== 'undefined' && u in VOL_TO_L);
    const othersAnyPct = otherRows.some(r => parseFloat(r.amount) && (r.unit === 'wt%' || r.unit === 'vol%'));
    const othersAnyAbs = otherRows.some(r => parseFloat(r.amount) && (_isAbs(r.unit) || (typeof flIsPieceUnit === 'function' && flIsPieceUnit(r.unit))));
    // The formula's Balance (q.s.) row, when it is another row: saving this
    // one refills it so the total stays 100% (dogfood 11 Dec).
    const qsRow = otherRows.find(r => r.role === 'Balance (q.s.)' && (r.unit === 'wt%' || r.unit === 'vol%'));
    const qs = qsRow ? { name: _fmCompRowName(qsRow), amount: parseFloat(qsRow.amount) || 0 } : null;
    _ciBalanceCtx = { othersTotal: +othersTotal.toFixed(4), othersAllPercent, othersAnyPct, othersAnyAbs, qs };
  }
  // _preselect (optional): { ingredientId?, subFormulaId? } — applied
  // after the modal mounts. Used by the Back-from-detail continuity
  // path so the picker auto-selects the ingredient the user was
  // researching pre-navigation.
  // Capture context for the "Open full detail" helper to read.
  _ciActiveContext = { fId, rowIdx };
  const startMode = (row && row.formulationId) || (_preselect && _preselect.subFormulaId) ? 'subformula' : 'ingredient';

  // Eligible sub-formula candidates (excludes self, cycles, depth violations).
  const subCandidates = db.formulations
    .filter(g => g.id !== fId)
    .map(g => ({ f: g, status: canIncludeSubFormula(fId, g.id) }))
    .sort((a, b) => (a.f.name || '').localeCompare(b.f.name || ''));

  const roleOpts = _compRoleGroups();

  // ---- Ingredient picker ----
  // Replaces the legacy <select> that listed every ingredient in
  // insertion order with no metadata. New shape mirrors the
  // sub-formula picker right below it: 2-col layout with a
  // searchable + filtered list on the left and a preview pane on
  // the right. Adds Recently Used (persisted to localStorage) +
  // function-category filter chips so 50+ ingredients become
  // approachable.
  const ingSortedAll = db.ingredients
    .slice()
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  // Used-in-this-project picks come from the formula's projectId
  // (this is the row modal on formula detail, so the formula always
  // exists). Excludes the formula itself so users don't just see
  // its own composition mirrored back.
  const projectCounts = _projectIngredientCounts(f?.projectId, fId);
  const projectIngs = [...projectCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => ingSortedAll.find(i => i.id === id))
    .filter(Boolean)
    .slice(0, 6);
  const projectIdSet = new Set(projectIngs.map(i => i.id));
  const recentIds = _recentIngredientsGet();
  const recentIngs = recentIds
    .map(id => ingSortedAll.find(i => i.id === id))
    .filter(Boolean)
    .filter(i => !projectIdSet.has(i.id))
    .slice(0, 6);
  // Function chip counts so users can size each bucket at a glance.
  const fnCounts = new Map();
  ingSortedAll.forEach(i => {
    const fn = (i.function || '').trim();
    if (fn) fnCounts.set(fn, (fnCounts.get(fn) || 0) + 1);
  });
  const functionCats = [...fnCounts.keys()].sort((a, b) => a.localeCompare(b));
  const chipRow = (label, list, kind) => list.length ? `
      <div style="padding:6px 10px 4px;border-bottom:1px solid var(--dk-line-soft, #f1f5f9);background:${kind==='project'?'#f8fbff':'var(--dk-subtle, #fafbfc)'}">
        <div style="font-size:9px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:var(--text-muted);margin-bottom:4px">${esc(label)}</div>
        <div style="display:flex;flex-wrap:wrap;gap:4px">
          ${list.map(i => `<button type="button" data-iid="${esc(i.id)}"
                                       title="${esc(i.name)}${i.cas?' · CAS '+esc(i.cas):''}${kind==='project'?' · used '+(projectCounts.get(i.id)||0)+'×':''}"
                                       onclick="ci_selectIngredient('${escJsAttr(i.id)}')"
                                       style="padding:3px 9px;border:1px solid ${kind==='project'?'#bfdbfe':'#cbd5e1'};background:${kind==='project'?'var(--dk-blue-bg, #eff6ff)':'var(--dk-surface, #fff)'};border-radius:9999px;font-size:11px;color:${kind==='project'?'var(--dk-blue-fg, #1e40af)':'var(--text)'};cursor:pointer;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(i.name)}</button>`).join('')}
        </div>
      </div>` : '';
  const recentsHtml = chipRow('Used in this project', projectIngs, 'project') + chipRow('Recently used', recentIngs, 'recent');
  // Function filter (build 31t): ONE searchable dropdown beside the search box.
  // It was ~50 chips (most matching a single ingredient) that took ~150px of
  // the column and left room for about 7 list rows.
  const fnFilterHtml = functionCats.length ? `
    <span style="flex:0 0 auto;display:inline-flex;min-width:0;max-width:46%">
      <select id="ci-fn-filter" style="display:none" onchange="ci_setFnFilter(this.value)">
        <option value="">All functions (${ingSortedAll.length})</option>
        ${functionCats.map(fn => `<option value="${esc(fn)}">${esc(fn)} (${fnCounts.get(fn)})</option>`).join('')}
      </select>
      <button type="button" class="ff-cell-trigger" data-force-search onclick="fmOpenCellPicker(this)" data-tip="Filter by function" style="height:28px;font-size:12px;min-width:0">
        <span class="ff-cell-trigger-label" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">All functions (${ingSortedAll.length})</span>
        <span style="color:var(--dk-faint, #94a3b8);font-size:10px;flex-shrink:0"><span class="fl-tri fl-tri-down"></span></span>
      </button>
    </span>` : '';
  const ingRowsHtml = ingSortedAll.length
    ? ingSortedAll.map(i => _ciIngRowHtml(i, row?.ingredientId === i.id)).join('')
    : `<div style="padding:14px;color:var(--text-muted);font-size:12px;text-align:center">No ingredients in library. Add ingredients first.</div>`;

  // Layout (build 31t): the pane is the LIST column only; its preview lives in
  // the right column (below), where Add also puts the editable fields.
  const ingredientPanel = `
    <div id="ci-pane-ingredient" style="${startMode==='ingredient'?'':(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.bcddfaaf8b", { defaultValue: "display:none" }) : ('display:none'))}">
        <div style="border:1px solid var(--border);border-radius:10px;overflow:hidden;background:var(--dk-surface, #fff)">
          <div class="ci-search-bar" style="padding:8px 10px;border-bottom:1px solid var(--border);background:var(--dk-subtle, #f8fafc);display:flex;gap:6px;align-items:center">
            <input id="ci-ing-search" type="search" placeholder="Search name, CAS, supplier…"
                   autocomplete="off"
                   style="flex:1;min-width:0;padding:6px 8px;border:1px solid var(--border);border-radius:10px;font-size:12px"
                   oninput="ci_filterIngList(this.value)" />
            ${fnFilterHtml}
          </div>
          ${recentsHtml}
          <div id="ci-ing-list" style="max-height:220px;overflow-y:auto;background:var(--dk-surface, #fff)">
            ${ingRowsHtml}
          </div>
          <input type="hidden" id="ci-ing" value="${row?.ingredientId || ''}" />
        </div>
    </div>
  `;
  const ingredientPreview = `
    <div id="ci-prev-ing" style="${startMode==='ingredient'?'':(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.bcddfaaf8b", { defaultValue: "display:none" }) : ('display:none'))}">
      <div id="ci-ing-preview" style="border:1px solid var(--border);border-radius:10px;background:var(--dk-surface, #fff);padding:10px 12px;font-size:12px;color:var(--text-muted)">${row?.ingredientId ? renderIngredientPreview(row.ingredientId) : ''}</div>
    </div>`;

  const subListHtml = subCandidates.length
    ? subCandidates.map(({ f: g, status }) => {
        const disabled = !status.ok;
        // One style attribute only — see the ingredient row above.
        const subStyle = `padding:8px 10px;border-bottom:1px solid var(--dk-line-soft, #f1f5f9);cursor:${disabled ? 'not-allowed' : 'pointer'};${disabled ? 'opacity:0.6;' : ''}${row?.formulationId === g.id ? 'background:var(--dk-blue-bg, #eff6ff);' : ''}`;
        const reason = disabled ? `<div style="font-size:10px;color:var(--dk-amber-fg, #d97706);margin-top:2px"><span class="fl-warn" aria-hidden="true"></span> ${esc(status.reason)}</div>` : '';
        return `<div class="ci-sub-row" data-fid="${g.id}" data-disabled="${disabled}"
                      style="${subStyle}"
                      onclick="${disabled?'':`ci_selectSubFormula('${g.id}')`}" ondblclick="${disabled?'':`ci_selectSubFormula('${g.id}');ci_focusAmount()`}">
                  <div style="font-weight:500;font-size:13px;color:${disabled?'var(--dk-faint, #94a3b8)':'var(--text)'}">
                    ${esc(g.name || g.uid || '—')}
                    <span style="font-size:11px;color:var(--dk-faint, #94a3b8);font-weight:400;margin-left:6px">${esc(g.uid||'')}</span>
                  </div>
                  ${reason}
                </div>`;
      }).join('')
    : `<div style="padding:14px;color:var(--text-muted);font-size:12px;text-align:center">No other formulas available.</div>`;

  const subformulaPanel = `
    <div id="ci-pane-subformula" style="${startMode==='subformula'?'':(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.bcddfaaf8b", { defaultValue: "display:none" }) : ('display:none'))}">
        <div style="border:1px solid var(--border);border-radius:10px;overflow:hidden;background:var(--dk-surface, #fff)">
          <div style="padding:8px 10px;border-bottom:1px solid var(--border);background:var(--dk-subtle, #f8fafc)">
            <input id="ci-sub-search" type="search" placeholder="Search formulas…"
                   style="width:100%;padding:6px 8px;border:1px solid var(--border);border-radius:10px;font-size:12px"
                   oninput="ci_filterSubList(this.value)" />
          </div>
          <div id="ci-sub-list" style="max-height:220px;overflow-y:auto;background:var(--dk-surface, #fff)">
            ${subListHtml}
          </div>
          <input type="hidden" id="ci-sub-id" value="${row?.formulationId || ''}" />
        </div>
    </div>
  `;
  const subformulaPreview = `
    <div id="ci-prev-sub" style="${startMode==='subformula'?'':(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.bcddfaaf8b", { defaultValue: "display:none" }) : ('display:none'))}">
      <div id="ci-sub-preview" style="border:1px solid var(--border);border-radius:10px;background:var(--dk-surface, #fff);padding:10px 12px;font-size:12px;color:var(--text-muted)">${row?.formulationId ? renderSubFormulaPreview(row.formulationId) : ''}</div>
    </div>`;

  const sharedFields = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.2dd8bf2f96", { defaultValue: "<div class=\"form-grid\" style=\"margin-top:14px\"> <div class=\"form-group\"> <label>Amount *</label> <input id=\"ci-amount\" type=\"number\" step=\"0.001\" min=\"0\" value=\"{{p0}}\" placeholder=\"0.00\" oninput=\"ci_updateTotalHint()\" /> </div> <div class=\"form-group\"> <label>Unit</label> <select id=\"ci-unit\" class=\"fl-unit-select\" onchange=\"ci_onUnitChange(this, '{{p1}}')\"> {{p2}} </select> </div> <div class=\"form-group span-2\" style=\"margin-top:-6px\"> <div id=\"ci-total-hint\" style=\"font-size:12px;min-height:18px\"></div> <div id=\"ci-mixed-basis-warning\" style=\"display:none;margin-top:4px;padding:7px 10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);border-radius:6px;font-size:12px;color:var(--dk-amber-fg, #92400e);line-height:1.45\"><span class=\"fl-warn\" aria-hidden=\"true\"></span> <strong>Mixed units.</strong> This row's unit doesn't share a 100% basis with the other rows in this formula (some are percentages, some absolute weights). Put every row on one basis (all % or all weights).</div> </div> <div class=\"form-group span-2\"> <label>Allowable range <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:11px\">— optional, same unit as Amount. Documents the operating window and seeds DOE factor low/high.</span></label> <div style=\"display:flex;align-items:center;gap:8px\"> <input id=\"ci-min\" type=\"number\" step=\"0.001\" value=\"{{p3}}\" placeholder=\"min\" style=\"flex:1;min-width:0\" /> <span style=\"color:var(--text-muted)\">–</span> <input id=\"ci-max\" type=\"number\" step=\"0.001\" value=\"{{p4}}\" placeholder=\"max\" style=\"flex:1;min-width:0\" /> </div> </div> <div class=\"form-group span-2\"> <label>Role / Function</label> {{p5}} </div> <div class=\"form-group span-2\"> <label>Notes</label> <input id=\"ci-notes\" value=\"{{p6}}\" placeholder=\"Any notes for this entry\" /> </div> </div>", p0: esc(row?.amount ?? ''), p1: escJsAttr(row?.unit||'wt%'), p2: _compositionUnitOptions(row?.unit), p3: row?.minAmount ?? '', p4: row?.maxAmount ?? '', p5: _roleFieldHtml(roleOpts, row?.role || '', 'ci-role', { idMode: true }), p6: esc(row?.notes||'') }) : (`
    <div class="form-grid" style="margin-top:14px">
      <div class="form-group">
        <label>Amount *</label>
        <input id="ci-amount" type="number" step="0.001" min="0" value="${esc(row?.amount ?? '')}" placeholder="0.00" oninput="ci_updateTotalHint()" />
      </div>
      <div class="form-group">
        <label>Unit</label>
        <select id="ci-unit" class="fl-unit-select" onchange="ci_onUnitChange(this, '${escJsAttr(row?.unit||'wt%')}')">
          ${_compositionUnitOptions(row?.unit)}
        </select>
      </div>
      <div class="form-group span-2" style="margin-top:-6px">
        <div id="ci-total-hint" style="font-size:12px;min-height:18px"></div>
        <div id="ci-mixed-basis-warning" style="display:none;margin-top:4px;padding:7px 10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);border-radius:6px;font-size:12px;color:var(--dk-amber-fg, #92400e);line-height:1.45"><span class="fl-warn" aria-hidden="true"></span> <strong>Mixed units.</strong> This row's unit doesn't share a 100% basis with the other rows in this formula (some are percentages, some absolute weights). Put every row on one basis (all % or all weights).</div>
      </div>
      <div class="form-group span-2">
        <label>Allowable range <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:11px">— optional, same unit as Amount. Documents the operating window and seeds DOE factor low/high.</span></label>
        <div style="display:flex;align-items:center;gap:8px">
          <input id="ci-min" type="number" step="0.001" value="${row?.minAmount ?? ''}" placeholder="min" style="flex:1;min-width:0" />
          <span style="color:var(--text-muted)">–</span>
          <input id="ci-max" type="number" step="0.001" value="${row?.maxAmount ?? ''}" placeholder="max" style="flex:1;min-width:0" />
        </div>
      </div>
      <div class="form-group span-2">
        <label>Role / Function</label>
        ${_roleFieldHtml(roleOpts, row?.role || '', 'ci-role', { idMode: true })}
      </div>
      <div class="form-group span-2">
        <label>Notes</label>
        <input id="ci-notes" value="${esc(row?.notes||'')}" placeholder="Any notes for this entry" />
      </div>
    </div>
  `));

  // Edit (build 31s): what you came to change comes first. The picker (search,
  // chips, list, preview) filled the view and pushed Amount ~170px below the
  // fold, so an edit opens on a one-line "Ingredient: X · Change…" summary with
  // Amount / Unit / Role / Range / Notes right under it; Change… unfolds the
  // picker. Add keeps the picker first (choosing is the first job there).
  const _ciCollapsible = !!row && !_preselect;
  const _pickedLine = _ciCollapsible ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.2310954a53", { defaultValue: "<div id=\"ci-picked-line\" style=\"display:flex;align-items:center;gap:10px;padding:9px 12px;border:1px solid var(--border);border-radius:10px;background:var(--dk-subtle, #f8fafc)\"> <span id=\"ci-picked-kind\" style=\"font-size:10.5px;font-weight:700;color:var(--dk-faint, #94a3b8);text-transform:uppercase;letter-spacing:.04em\"></span> <strong id=\"ci-picked-name\" style=\"font-size:13.5px;color:var(--text);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap\"></strong> <code id=\"ci-picked-uid\" translate=\"no\" style=\"font-size:11px;color:var(--dk-muted, #64748b)\"></code> <span style=\"flex:1\"></span> <button type=\"button\" id=\"ci-change-btn\" class=\"btn btn-secondary btn-sm\" onclick=\"ci_toggleChange()\">Change…</button> </div>" }) : (`
    <div id="ci-picked-line" style="display:flex;align-items:center;gap:10px;padding:9px 12px;border:1px solid var(--border);border-radius:10px;background:var(--dk-subtle, #f8fafc)">
      <span id="ci-picked-kind" style="font-size:10.5px;font-weight:700;color:var(--dk-faint, #94a3b8);text-transform:uppercase;letter-spacing:.04em"></span>
      <strong id="ci-picked-name" style="font-size:13.5px;color:var(--text);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></strong>
      <code id="ci-picked-uid" translate="no" style="font-size:11px;color:var(--dk-muted, #64748b)"></code>
      <span style="flex:1"></span>
      <button type="button" id="ci-change-btn" class="btn btn-secondary btn-sm" onclick="ci_toggleChange()">Change…</button>
    </div>`)) : '';
  const _pickerWrap = (inner) => `<div id="ci-picker-wrap" style="${_ciCollapsible ? 'display:none;margin-top:16px;padding-top:14px;border-top:1px solid var(--border)' : ''}">${inner}</div>`;
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.d28bd8ee6e", { defaultValue: "{{p0}} Composition Entry", p0: row ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.7792265732", { defaultValue: "Edit" }) : ('Edit')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.adb9240e4b", { defaultValue: "Add" }) : ('Add')) }) : (`${row ? 'Edit' : 'Add'} Composition Entry`)), `
    ${_pickedLine}
    ${_ciCollapsible ? sharedFields : ''}
    ${_pickerWrap(`
    <div style="display:flex;gap:6px;margin-bottom:14px;padding:4px;background:var(--dk-raised, #f1f5f9);border-radius:6px;width:fit-content">
      <button type="button" id="ci-mode-ingredient" onclick="ci_setMode('ingredient')"
              class="btn btn-sm"
              style="padding:4px 14px;background:${startMode==='ingredient'?'var(--dk-surface, #fff)':'transparent'};color:${startMode==='ingredient'?'var(--text)':'var(--text-muted)'};box-shadow:${startMode==='ingredient'?'0 1px 2px rgba(0,0,0,0.06)':'none'};border:none;border-radius:4px;font-size:12px;font-weight:500;cursor:pointer">
        Ingredient
      </button>
      <button type="button" id="ci-mode-subformula" onclick="ci_setMode('subformula')"
              class="btn btn-sm"
              style="padding:4px 14px;background:${startMode==='subformula'?'var(--dk-surface, #fff)':'transparent'};color:${startMode==='subformula'?'var(--text)':'var(--text-muted)'};box-shadow:${startMode==='subformula'?'0 1px 2px rgba(0,0,0,0.06)':'none'};border:none;border-radius:4px;font-size:12px;font-weight:500;cursor:pointer">
        <span class="fl-tri fl-tri-down"></span> Sub-formula
      </button>
    </div>
    <div style="display:grid;grid-template-columns:minmax(0,1fr);gap:12px">
      <div>${ingredientPanel}${subformulaPanel}</div>
      <div>${ingredientPreview}${subformulaPreview}${_ciCollapsible ? '' : sharedFields}</div>
    </div>`)}
  `, () => {
    const mode = document.getElementById('ci-pane-subformula').style.display === 'none' ? 'ingredient' : 'subformula';
    const amount = v('ci-amount');
    if (!amount) { flRefuse('Amount is required.', 'ci-amount'); return false; }
    const amt = parseFloat(amount);
    if (Number.isFinite(amt) && amt < 0) { flRefuse('Amount can’t be negative.', 'ci-amount'); return false; }
    // Optional allowable-range. Validate target ∈ [min,max] and min ≤ max.
    const minA = nv('ci-min'), maxA = nv('ci-max');
    if (minA != null && minA < 0) { flRefuse('Range Min can’t be negative.', 'ci-min'); return false; }
    if (maxA != null && maxA < 0) { flRefuse('Range Max can’t be negative.', 'ci-max'); return false; }
    if (minA != null && maxA != null && minA > maxA) { flRefuse('Range Min cannot be greater than Max.', 'ci-min'); return false; }
    if (minA != null && amt < minA) { flRefuse(`Amount (${amt}) is below the range Min (${minA}).`, 'ci-amount'); return false; }
    if (maxA != null && amt > maxA) { flRefuse(`Amount (${amt}) is above the range Max (${maxA}).`, 'ci-amount'); return false; }
    const range = {};
    if (minA != null) range.minAmount = minA;
    if (maxA != null) range.maxAmount = maxA;
    let entry;
    if (mode === 'ingredient') {
      const ingId = v('ci-ing');
      if (!ingId) { flRefuse('Please select an ingredient.', 'ci-ing-search'); return false; }
      entry = { ingredientId: ingId, amount: amt, unit: v('ci-unit'), role: _readRoleField(document, 'ci-role'), notes: v('ci-notes'), ...range };
      // Bump the "recently used" list so this ingredient surfaces at
      // the top of the picker next time. We bump on save (not on
      // selection) so cancelled modals don't pollute recency.
      _recentIngredientsPush(ingId);
    } else {
      const subId = document.getElementById('ci-sub-id').value;
      if (!subId) { flRefuse('Please select a sub-formula.', 'ci-sub-search'); return false; }
      const gate = canIncludeSubFormula(fId, subId);
      if (!gate.ok) { flRefuse(gate.reason, 'ci-sub-search'); return false; }
      entry = { formulationId: subId, amount: amt, unit: v('ci-unit'), role: _readRoleField(document, 'ci-role'), notes: v('ci-notes'), ...range };
    }
    // The formula as it is NOW: the copy taken when this opened may be older
    // (a teammate's save landed meanwhile), and writing it back would undo
    // their rows. The edited row is found by its tag (11v).
    const fNow = getFormulation(fId) || f;
    let at = rowIdx;
    if (rowIdx != null) { at = flRowAt(fNow.composition, rowIdx, rowTag, () => renderFormulationDetail(fId)); if (at < 0) return; }   // gone: the form closes, the list is redrawn
    const comp = [...(fNow.composition || [])];
    const _prevComp = JSON.parse(JSON.stringify(fNow.composition || []));
    if (at != null) comp[at] = entry; else comp.push(entry);
    _fmRefillQs(comp, at != null ? at : comp.length - 1);
    updateFormulation(fId, { composition: comp });
    renderFormulationDetail(fId);
    _fmCompUndoToast(fId, _prevComp, _fmRowSaveToastText(fNow.name || fNow.uid || 'formula', at != null && rowIdx != null ? _fmCompRowName(_prevComp[at] || {}) : null, _fmCompRowName(entry)));
  }); // standard 640, picker stacked over the fields (Jun, 30 Nov: Add dialogs review)
  // Keyboard nav on the ingredient search — ↑↓ moves a highlight
  // through visible rows, Enter selects, scrolls into view. Deferred
  // to next frame so showModal's DOM is mounted. We also apply any
  // pending preselect from the Back-from-detail continuity path here:
  // by this point the picker rows are in the DOM and ci_selectIngredient
  // can highlight + populate the preview pane in one call.
  requestAnimationFrame(() => {
    ci_updateTotalHint();
    const searchEl = document.getElementById('ci-ing-search');
    const listEl = document.getElementById('ci-ing-list');
    if (searchEl && listEl) {
      _attachPickerKbdNav(searchEl, listEl, '.ci-ing-row', (id) => { ci_selectIngredient(id); ci_focusAmount(); });
    }
    _ciUpdatePicked();
    if (_ciCollapsible) ci_focusAmount();
    if (_preselect && _preselect.ingredientId && typeof ci_selectIngredient === 'function') {
      ci_setMode('ingredient');
      ci_selectIngredient(_preselect.ingredientId);
      // Scroll the highlighted row into view so the user sees it
      // immediately, not three pages down in the list.
      const row = listEl?.querySelector(`.ci-ing-row[data-iid="${_preselect.ingredientId}"]`);
      row?.scrollIntoView({ block: 'center' });
    }
    if (_preselect && _preselect.subFormulaId && typeof ci_selectSubFormula === 'function') {
      ci_setMode('subformula');
      ci_selectSubFormula(_preselect.subFormulaId);
      const row = document.querySelector(`#ci-sub-list .ci-sub-row[data-fid="${_preselect.subFormulaId}"]`);
      row?.scrollIntoView({ block: 'center' });
    }
  });
}

// Unit <select> handler for the single-row modal: routes the "+ Define unit…"
// sentinel to the define-unit modal, then refreshes the total hint (the unit
// determines whether a percentage total is even meaningful).
function ci_onUnitChange(sel, fallback) {
  if (sel.value === '__define__') {
    // Revert first, then warn — opening the unit-define modal TEARS THIS ROW
    // EDITOR DOWN (the modal system allows one modal at a time). The old code
    // passed a callback that assigned the new unit back to `sel`, but by then
    // `sel` was detached, so the assignment did nothing and the user silently
    // lost their in-progress row edit while the unit itself was created. Two
    // separate faults in one line: a write to a dead node, and no warning that
    // the editor was about to close. This mirrors fmHandleUnitChange, which
    // already guards the same flow on the composition grid.
    // Since build 31y the Define-unit dialog stacks over this editor, so the
    // row edit survives and the new unit is selected here once saved.
    sel.value = sel.dataset.prevUnit || fallback || 'wt%';
    ci_updateTotalHint();
    openDefineUnitModal('', name => {
      if (!name || !sel.isConnected) return;
      _flSelectNewUnit(sel, name);
      ci_updateTotalHint();
    });
    return;
  }
  sel.dataset.prevUnit = sel.value;
  ci_updateTotalHint();
}

// Live "formula total after this change" readout for the single-row editor —
// the missing feedback that let an edited row silently push the formula off
// 100%. Only shown when a percentage total is meaningful (this row + every
// other row are wt%/vol%). Offers a one-click balance when the slack can be
// absorbed by THIS row without going negative.
function ci_updateTotalHint() {
  const el = document.getElementById('ci-total-hint');
  const unit = document.getElementById('ci-unit')?.value || '';
  const amt = parseFloat(document.getElementById('ci-amount')?.value) || 0;
  const isPct = unit === 'wt%' || unit === 'vol%';
  // Mixed-units warning: this row's unit clashes with another row's basis
  // (a percentage vs an absolute weight → no shared 100% basis).
  const mixW = document.getElementById('ci-mixed-basis-warning');
  if (mixW && _ciBalanceCtx) {
    const isAbs = (typeof MASS_TO_KG !== 'undefined' && unit in MASS_TO_KG) || (typeof VOL_TO_L !== 'undefined' && unit in VOL_TO_L);
    const mix = !!amt && ((isAbs && _ciBalanceCtx.othersAnyPct) || (isPct && _ciBalanceCtx.othersAnyAbs));
    const wasHidden = mixW.style.display === 'none';
    mixW.style.display = mix ? '' : 'none';
    // Scroll it into view on first appearance — in this tall modal it can sit
    // below the fold, so surface it so the warning is actually seen.
    if (mix && wasHidden) requestAnimationFrame(() => requestAnimationFrame(() => mixW.scrollIntoView({ behavior: 'smooth', block: 'center' })));
  }
  if (!el || !_ciBalanceCtx) return;
  if (!_ciBalanceCtx.othersAllPercent || !isPct) { el.innerHTML = ''; return; }
  const total = +(_ciBalanceCtx.othersTotal + amt).toFixed(4);
  const within = Math.abs(total - 100) < 0.01;
  const qs = _ciBalanceCtx.qs;
  const role = _readRoleField(document, 'ci-role');
  if (!within && qs && role !== 'Balance (q.s.)') {
    const qsNew = +(100 - (_ciBalanceCtx.othersTotal - qs.amount + amt)).toFixed(4);
    if (qsNew >= 0) {
      el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.ff9a848b13", { defaultValue: "<span style=\"color:var(--success)\">{{p0}} (q.s.) moves to {{p1}}% so the formula stays at 100% ✓</span>", p0: esc(qs.name), p1: qsNew }) : (`<span style="color:var(--success)">${esc(qs.name)} (q.s.) moves to ${qsNew}% so the formula stays at 100% ✓</span>`));
      return;
    }
  }
  if (within) {
    el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.01182f9b6d", { defaultValue: "<span style=\"color:var(--success)\">Formula total after this change: {{p0}}% ✓</span>", p0: total.toFixed(2) }) : (`<span style="color:var(--success)">Formula total after this change: ${total.toFixed(2)}% ✓</span>`));
    return;
  }
  const gap = +(100 - total).toFixed(4);
  const dir = gap > 0 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.dc75267c02", { defaultValue: "{{p0}}% short of 100%", p0: gap }) : (`${gap}% short of 100%`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.e7c8c5167c", { defaultValue: "{{p0}}% over 100%", p0: -gap }) : (`${(-gap)}% over 100%`));
  const target = +(100 - _ciBalanceCtx.othersTotal).toFixed(4);
  const btn = target >= 0
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.d8fffeeec2", { defaultValue: "<button type=\"button\" onclick=\"ci_balanceToHundred()\" title=\"Set this row's amount to {{p0}}% so the whole formula totals 100%\" style=\"margin-left:8px;font-size:11px;padding:2px 8px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);color:var(--dk-blue-fg, #1e40af);border-radius:9999px;cursor:pointer;vertical-align:middle\">{{p1}} Balance to 100% (set {{p2}}%)</button>", p0: target, p1: _flScaleIcon(), p2: target }) : (` <button type="button" onclick="ci_balanceToHundred()" title="Set this row's amount to ${target}% so the whole formula totals 100%"
         style="margin-left:8px;font-size:11px;padding:2px 8px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);color:var(--dk-blue-fg, #1e40af);border-radius:9999px;cursor:pointer;vertical-align:middle">${_flScaleIcon()} Balance to 100% (set ${target}%)</button>`))
    : '';
  el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.55ad524e02", { defaultValue: "<span style=\"color:var(--dk-amber-fg, #b45309);font-weight:500\"><span class=\"fl-warn\" aria-hidden=\"true\"></span> Formula total after this change: {{p0}}% — {{p1}}</span>{{p2}}", p0: total.toFixed(2), p1: dir, p2: btn }) : (`<span style="color:var(--dk-amber-fg, #b45309);font-weight:500"><span class="fl-warn" aria-hidden="true"></span> Formula total after this change: ${total.toFixed(2)}% — ${dir}</span>${btn}`));
}

// Refill the formula's Balance (q.s.) row so a percentage formula stays at
// 100% after another row changed (dogfood 11 Dec: editing two rows left the
// lotion at 98%). Only when every counted row is wt%/vol%, the q.s. row is not
// the one just edited, and the refill isn't negative. Mutates comp in place.
function _fmRefillQs(comp, editedIdx) {
  const aside = typeof flCountedAside === 'function' ? flCountedAside(comp) : new Set();
  const counted = comp.filter(r => r && !aside.has(r));
  const isPct = r => !parseFloat(r.amount) || r.unit === 'wt%' || r.unit === 'vol%';
  if (!counted.every(isPct)) return false;
  const qi = comp.findIndex((r, i) => i !== editedIdx && r && !aside.has(r) && r.role === 'Balance (q.s.)');
  if (qi < 0) return false;
  const others = counted.reduce((s, r) => s + (r === comp[qi] ? 0 : (parseFloat(r.amount) || 0)), 0);
  const target = +(100 - others).toFixed(4);
  if (target < 0 || Math.abs((parseFloat(comp[qi].amount) || 0) - target) < 1e-9) return false;
  comp[qi] = { ...comp[qi], amount: target };
  return true;
}

// Make THIS row absorb the balance so the whole formula totals 100%. The
// natural one-click when you're actively editing this row's amount; leaves
// every other row untouched. No-op if it would go negative.
function ci_balanceToHundred() {
  if (!_ciBalanceCtx) return;
  const target = +(100 - _ciBalanceCtx.othersTotal).toFixed(4);
  if (target < 0) return;
  const inp = document.getElementById('ci-amount');
  if (inp) { inp.value = target; inp.focus(); ci_updateTotalHint(); }
}

// "Open full detail" continuity helpers. Stash the modal's context and
// the entity the user clicked into; the back-navigation hook in
// renderFormulationDetail consumes the stash and reopens the modal
// with the same row + pre-selected entity. Without these, clicking
// "Open full detail" was a one-way trip — Back left the user stranded
// on the formula page with no modal, no in-progress amount, no recall
// of which ingredient they had been researching.
function _ciOpenIngredientFromPicker(ingredientId) {
  if (_ciActiveContext) {
    _pendingCompositionReopen = {
      fId: _ciActiveContext.fId,
      rowIdx: _ciActiveContext.rowIdx,
      preselectIngredientId: ingredientId,
    };
  }
  closeModal();
  navigate('ingredient-detail', ingredientId);
}
function _ciOpenSubFormulaFromPicker(subFormulationId) {
  if (_ciActiveContext) {
    _pendingCompositionReopen = {
      fId: _ciActiveContext.fId,
      rowIdx: _ciActiveContext.rowIdx,
      preselectSubFormulaId: subFormulationId,
    };
  }
  closeModal();
  navigate('formulation-detail', subFormulationId);
}

// Modal helpers — exposed globally so inline onclick can find them.
function ci_setMode(mode) {
  const paneIng = document.getElementById('ci-pane-ingredient');
  const paneSub = document.getElementById('ci-pane-subformula');
  const btnIng  = document.getElementById('ci-mode-ingredient');
  const btnSub  = document.getElementById('ci-mode-subformula');
  if (!paneIng || !paneSub) return;
  const isSub = mode === 'subformula';
  paneIng.style.display = isSub ? 'none' : '';
  paneSub.style.display = isSub ? '' : 'none';
  const prevIng = document.getElementById('ci-prev-ing'), prevSub = document.getElementById('ci-prev-sub');
  if (prevIng) prevIng.style.display = isSub ? 'none' : '';
  if (prevSub) prevSub.style.display = isSub ? '' : 'none';
  if (btnIng) { btnIng.style.background = isSub ? 'transparent' : '#fff'; btnIng.style.color = isSub ? 'var(--text-muted)' : 'var(--text)'; btnIng.style.boxShadow = isSub ? 'none' : '0 1px 2px rgba(0,0,0,0.06)'; }
  if (btnSub) { btnSub.style.background = isSub ? '#fff' : 'transparent'; btnSub.style.color = isSub ? 'var(--text)' : 'var(--text-muted)'; btnSub.style.boxShadow = isSub ? '0 1px 2px rgba(0,0,0,0.06)' : 'none'; }
  if (typeof _ciUpdatePicked === 'function') _ciUpdatePicked();
}

function ci_selectSubFormula(id) {
  const hidden = document.getElementById('ci-sub-id');
  if (hidden) hidden.value = id;
  // Visual highlight
  document.querySelectorAll('#ci-sub-list .ci-sub-row').forEach(el => {
    el.style.background = el.getAttribute('data-fid') === id ? 'var(--dk-blue-bg, #eff6ff)' : '';
  });
  // Populate preview pane
  const prev = document.getElementById('ci-sub-preview');
  if (prev) prev.innerHTML = renderSubFormulaPreview(id);
  _ciUpdatePicked();
}

function ci_filterSubList(q) {
  const needle = (q || '').toLowerCase().trim();
  document.querySelectorAll('#ci-sub-list .ci-sub-row').forEach(el => {
    const name = (el.textContent || '').toLowerCase();
    el.style.display = (!needle || name.includes(needle)) ? '' : 'none';
  });
}

// ============================================================
// Ingredient picker — recents + search + function chips + preview
// ============================================================
// Replaces the legacy <select> in the composition modal. Lives
// alongside the sub-formula picker and shares the same 2-col layout.
//
// State is split between:
//   - localStorage `formlab_recent_ingredients` — list of ids,
//     newest first, capped at 12. Bumped at composition-save time.
//   - hidden <input id="ci-ing"> — the selected id (the modal
//     save handler reads via v('ci-ing'), unchanged from the old
//     <select> behavior, so no callers had to be touched).
//   - dataset on the list container — `data-fn-filter` for the
//     active function chip (filter joined with text search via AND).
// ============================================================
const RECENT_INGREDIENTS_KEY = 'formlab_recent_ingredients';
const RECENT_INGREDIENTS_MAX = 12;

// Continuity bridge — when the user clicks "Open full detail →" from
// the picker's preview pane, they jump to ingredient-detail (or another
// formula-detail). Hitting Back should land them back inside the
// composition entry modal with the same row + the ingredient they were
// researching pre-selected — not stranded on the formula page.
//
// _ciActiveContext: { fId, rowIdx } — captured when openCompositionModal
//   opens. Used by the "Open full detail" helper to stash where to
//   return to.
// _pendingCompositionReopen: { fId, rowIdx, preselectIngredientId? |
//   preselectSubFormulaId? } — set by the helper, consumed by
//   renderFormulationDetail. One-shot: cleared on the next formula-
//   detail render whether it matches or not, so a stash never lingers.
let _ciActiveContext = null;
let _ciBalanceCtx = null;   // { othersTotal, othersAllPercent } for the single-row balance hint
let _pendingCompositionReopen = null;

// Navigation wrapper — discards the reopen stash whenever the user
// truly diverges from the picker → detail-page → back chain. Allowed
// "related" views are the two destinations Open-full-detail can lead
// to: ingredient-detail and formulation-detail (so the user can hop
// between sub-formula details and still return). Anything else
// (dashboard, ingredients list, samples, etc.) clears the stash so
// circling back to the original formula doesn't surprise-pop a modal
// the user already abandoned. One-time wrap; idempotent on reloads.
(function _wrapNavigateForPickerContinuity() {
  if (typeof window === 'undefined' || typeof navigate !== 'function') return;
  if (navigate._ciContinuityWrapped) return;
  const orig = navigate;
  window.navigate = function(view, params, _skipHistory, _returnHint) {
    if (_pendingCompositionReopen
        && view !== 'ingredient-detail'
        && view !== 'formulation-detail') {
      _pendingCompositionReopen = null;
    }
    return orig.call(this, view, params, _skipHistory, _returnHint);
  };
  window.navigate._ciContinuityWrapped = true;
})();

// "Used in this project" — count ingredient frequency across all OTHER
// formulas in the given project. Surfaces the most-relevant ingredients
// (the ones the user's project family already leans on) above the
// global Recents strip. Excludes the formula being edited so a user
// iterating on a chassis doesn't just see its own composition.
function _projectIngredientCounts(projectId, excludeFormulationId) {
  const counts = new Map();
  if (!projectId) return counts;
  (db.formulations || []).forEach(f => {
    if (!f.projectId || f.projectId !== projectId) return;
    if (excludeFormulationId && f.id === excludeFormulationId) return;
    (f.composition || []).forEach(c => {
      if (!c || !c.ingredientId) return;
      counts.set(c.ingredientId, (counts.get(c.ingredientId) || 0) + 1);
    });
  });
  return counts;
}

// Shared keyboard-navigation wiring for the picker lists. Up/Down moves
// a highlight through visible rows, Enter selects, Esc closes. The
// search input stays focused so typing continues to filter even while
// navigating. Works for both the row-modal picker (#ci-ing-*) and the
// inline-grid popover (#fm-pick-*) — caller supplies the selectors and
// a `choose(idVal)` callback.
// ArrowDown (or Alt+ArrowDown) on a closed composition trigger opens its picker,
// as it does on every other menu button in the app (32w).
document.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const t = e.target && e.target.closest && e.target.closest('.ff-cell-trigger, .ff-ing-trigger');
  if (!t || t.disabled) return;
  e.preventDefault();
  t.click();
});

function _attachPickerKbdNav(searchEl, listEl, rowSelector, choose) {
  if (!searchEl || !listEl) return;
  // One wiring per element: the Unit / Role popover is reused, and binding it
  // again on every open stacked handlers whose stale cursors picked the wrong
  // row on Enter (31e). A reopen only resets the cursor.
  if (searchEl._flKbdNav) { searchEl._flKbdNav.reset(); return; }
  let activeIdx = -1;
  const visible = () => [...listEl.querySelectorAll(rowSelector)].filter(el => el.style.display !== 'none');
  // The cursor opens on the current value (.active / .on), so Down moves to
  // the next choice instead of jumping to the top of the list (32w).
  const startIdx = () => visible().findIndex(el => el.classList.contains('active') || el.classList.contains('on'));
  // The cursor is a fill (.fl-kbd-act), the one marker the mouse moves too.
  function paint(rows, scroll) {
    listEl.querySelectorAll('.fl-kbd-act').forEach(el => el.classList.remove('fl-kbd-act'));
    if (activeIdx >= 0 && rows[activeIdx]) {
      rows[activeIdx].classList.add('fl-kbd-act');
      if (scroll) rows[activeIdx].scrollIntoView({ block: 'nearest' });
    }
  }
  // Keys come from the search box, or from the list itself when the popup
  // shows no search (a short Role / Unit list): it takes focus then (32w).
  // Arrows stop at the ends like every other menu in the app; Home / End jump.
  const onKey = (e) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter'].includes(e.key)) return;
    if ((e.key === 'Home' || e.key === 'End') && e.target === searchEl) return;   // caret moves in the search box
    const rows = visible();
    if (!rows.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); activeIdx = Math.min(activeIdx + 1, rows.length - 1); paint(rows, true); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); activeIdx = Math.max(activeIdx - 1, 0); paint(rows, true); }
    else if (e.key === 'Home') { e.preventDefault(); activeIdx = 0; paint(rows, true); }
    else if (e.key === 'End') { e.preventDefault(); activeIdx = rows.length - 1; paint(rows, true); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      const target = activeIdx >= 0 ? rows[activeIdx] : rows[0];
      const idVal = target.getAttribute('data-pick') || target.getAttribute('data-iid');
      if (idVal) choose(idVal);
    }
  };
  searchEl.addEventListener('keydown', onKey);
  if (!listEl.hasAttribute('tabindex')) { listEl.tabIndex = -1; listEl.classList.add('fl-kbd-list'); }
  listEl.addEventListener('keydown', onKey);
  // Reset highlight when search changes (filter shuffled the list).
  searchEl.addEventListener('input', () => { activeIdx = -1; paint(visible()); });
  // The mouse moves the same cursor; only a real pointer move counts, so a
  // list scrolled under a still mouse leaves the keyboard's row alone.
  let lastXY = '';
  listEl.addEventListener('mousemove', (e) => {
    const xy = e.clientX + ',' + e.clientY;
    if (xy === lastXY) return;
    lastXY = xy;
    const row = e.target.closest && e.target.closest(rowSelector);
    if (!row || !listEl.contains(row)) return;
    const rows = visible();
    const i = rows.indexOf(row);
    if (i < 0 || i === activeIdx) return;
    activeIdx = i; paint(rows);
  });
  searchEl._flKbdNav = { reset() { activeIdx = startIdx(); lastXY = ''; paint(visible()); } };
  activeIdx = startIdx(); paint(visible());
}

// ============================================================
// Generic searchable cell dropdown (Unit, Role)
// ------------------------------------------------------------
// A lightweight cousin of the ingredient picker: fronts a hidden <select>
// (kept as the save-path source of truth) with a scrollable popover built
// from the select's <option>/<optgroup>s. The search box only appears when
// there are enough options to warrant it (>8), so short lists (roles) show a
// plain list and long ones (units) get a filter. Selecting writes back to the
// select and fires its onchange, so fmHandleUnitChange / _roleSelectChange
// keep working unchanged.
let _fmCellPickerSel = null, _fmCellPickerTrig = null;

function _fmEnsureCellPicker() {
  let pop = document.getElementById('fm-cell-picker');
  if (pop) return pop;
  pop = document.createElement('div');
  pop.id = 'fm-cell-picker';
  pop.style.cssText = 'position:fixed;z-index:10001;width:200px;max-height:300px;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:8px;box-shadow:0 10px 32px rgba(15,23,42,0.18);display:none;flex-direction:column;overflow:hidden';
  pop.innerHTML =
    '<div id="fm-cell-pick-searchwrap" style="padding:7px 8px;border-bottom:1px solid var(--border);background:var(--dk-subtle, #f8fafc)">' +
      '<input id="fm-cell-pick-search" type="search" placeholder="Search…" autocomplete="off" style="width:100%;padding:5px 8px;border:1px solid var(--border);border-radius:4px;font-size:12px" oninput="_fmCellPickerFilter(this.value)" />' +
    '</div>' +
    '<div id="fm-cell-pick-list" style="flex:1;overflow-y:auto;background:var(--dk-surface, #fff);padding:4px"></div>';
  document.body.appendChild(pop);
  // Capture-phase so clicks inside the modal (whose .modal stops propagation) still close it.
  document.addEventListener('mousedown', (e) => {
    if (pop.style.display === 'none') return;
    if (e.target.closest('#fm-cell-picker') || e.target.closest('.ff-cell-trigger')) return;
    _fmCloseCellPicker();
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pop.style.display !== 'none') _fmCloseCellPicker(); });
  return pop;
}

function _fmCellRowHtml(opt, cur) {
  const v = opt.value, t = opt.textContent;
  const active = v === cur ? ' active' : '';
  // Optional enrichment carried on the <option>: data-meta renders a muted
  // secondary line (e.g. status · date · project); data-search adds hidden
  // tokens the filter matches without cluttering the visible label.
  const meta = opt.getAttribute('data-meta');
  const search = opt.getAttribute('data-search');
  const searchAttr = search ? ` data-search="${esc(search)}"` : '';
  if (meta) {
    return `<div class="fm-cell-row fm-cell-row-2l${active}" role="option" data-pick="${esc(v)}"${searchAttr} onclick="_fmCellPickerChoose(this.getAttribute('data-pick'))"><span class="fm-cell-main">${esc(t)}</span><span class="fm-cell-meta">${esc(meta)}</span></div>`;
  }
  return `<div class="fm-cell-row${active}" role="option" data-pick="${esc(v)}"${searchAttr} onclick="_fmCellPickerChoose(this.getAttribute('data-pick'))">${esc(t)}</div>`;
}

function fmOpenCellPicker(trigger) {
  const sel = trigger.parentElement.querySelector('select');
  if (!sel) return;
  const pop = _fmEnsureCellPicker();
  if (pop.style.display !== 'none' && _fmCellPickerTrig === trigger) { _fmCloseCellPicker(); return; }
  _fmCellPickerSel = sel; _fmCellPickerTrig = trigger;
  const cur = sel.value;
  const optCount = sel.querySelectorAll('option').length;
  // Force the search bar on for triggers that opt in (e.g. auto-enhanced unit
  // dropdowns), regardless of how few options they have.
  const showSearch = optCount > 8 || (trigger && trigger.hasAttribute && trigger.hasAttribute('data-force-search'));
  document.getElementById('fm-cell-pick-searchwrap').style.display = showSearch ? '' : 'none';
  let html = '';
  Array.prototype.forEach.call(sel.children, (node) => {
    if (node.tagName === 'OPTGROUP') {
      const opts = node.querySelectorAll('option');
      if (!opts.length) return;
      if (node.label && node.label !== '—') html += `<div class="fm-cell-group">${esc(node.label)}</div>`;
      html += Array.prototype.map.call(opts, (o) => _fmCellRowHtml(o, cur)).join('');
    } else if (node.tagName === 'OPTION') {
      html += _fmCellRowHtml(node, cur);
    }
  });
  const listEl = document.getElementById('fm-cell-pick-list');
  listEl.innerHTML = html;
  // Position under the trigger, clamped to the viewport (flip up if no room).
  const r = trigger.getBoundingClientRect();
  pop.style.display = 'flex';
  // A record picker (fl-search-select: blend parents) may be wider than its cell, so names and their second line read
  // whole (Jun, 10 Dec); unit pickers keep the cell's width.
  const _wide = trigger.previousElementSibling && trigger.previousElementSibling.classList && trigger.previousElementSibling.classList.contains('fl-search-select');
  const w = Math.min(window.innerWidth - 16, Math.max(180, r.width, _wide ? 440 : 0));
  pop.style.width = w + 'px';
  pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
  const ph = pop.offsetHeight;
  pop.style.top = ((window.innerHeight - r.bottom < ph + 8 && r.top > ph + 8) ? (r.top - ph - 4) : (r.bottom + 4)) + 'px';
  const searchEl = document.getElementById('fm-cell-pick-search');
  if (showSearch) { searchEl.value = ''; setTimeout(() => searchEl.focus(), 0); }
  else setTimeout(() => listEl.focus({ preventScroll: true }), 0);   // keys need a home with no search box (32w)
  const act = listEl.querySelector('.fm-cell-row.active');
  if (act) act.scrollIntoView({ block: 'nearest' });
  _attachPickerKbdNav(searchEl, listEl, '.fm-cell-row', _fmCellPickerChoose);
}

function _fmCellPickerChoose(val) {
  if (val === '__use__') { const u = document.getElementById('fm-cell-pick-use'); if (u) _fmCellPickerUseRole(u.getAttribute('data-word')); return; }
  const sel = _fmCellPickerSel, trig = _fmCellPickerTrig;
  if (sel) {
    sel.value = val;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    // Re-read: an onchange (e.g. unit '__define__') may have reverted the value.
    if (trig) {
      const lbl = trig.querySelector('.ff-cell-trigger-label');
      const opt = sel.options[sel.selectedIndex];
      if (lbl) lbl.textContent = (opt && opt.value && opt.value !== '__define__') ? opt.textContent : (sel.value || '');
    }
  }
  _fmCloseCellPicker();
}

function _fmCellPickerFilter(q) {
  q = (q || '').trim().toLowerCase();
  const list = document.getElementById('fm-cell-pick-list');
  if (!list) return;
  Array.prototype.forEach.call(list.querySelectorAll('.fm-cell-row'), (el) => {
    const hay = (el.textContent + ' ' + (el.getAttribute('data-search') || '')).toLowerCase();
    el.style.display = (!q || hay.indexOf(q) >= 0) ? '' : 'none';
  });
  // A role picker with no match: use the typed word as the role (DF-1214c #6: "Epoxy" found nothing, and Other was hidden).
  let use = document.getElementById('fm-cell-pick-use');
  const sel = _fmCellPickerSel, roleWrap = sel && sel.closest && sel.closest('.role-field');
  const anyShown = Array.prototype.some.call(list.querySelectorAll('.fm-cell-row'), el => el.style.display !== 'none' && el.id !== 'fm-cell-pick-use');
  if (roleWrap && q && !anyShown && sel.querySelector('option[value="Other"]')) {
    const raw = (document.getElementById('fm-cell-pick-search') || {}).value || q;
    const word = raw.trim();
    if (!use) { use = document.createElement('div'); use.id = 'fm-cell-pick-use'; use.className = 'fm-cell-row'; list.appendChild(use); }
    use.style.display = '';
    use.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.cf4ba31513", { defaultValue: "Use \"{{p0}}\" as the role", p0: word }) : (`Use "${word}" as the role`));
    use.onclick = () => _fmCellPickerUseRole(word);
    use.setAttribute('data-pick', '__use__'); use.setAttribute('data-word', word);
  } else if (use) use.remove();
  // Hide a group label when all its rows are filtered out.
  Array.prototype.forEach.call(list.querySelectorAll('.fm-cell-group'), (g) => {
    let n = g.nextElementSibling, any = false;
    while (n && !n.classList.contains('fm-cell-group')) { if (n.style.display !== 'none' && n.id !== 'fm-cell-pick-use') { any = true; break; } n = n.nextElementSibling; }
    g.style.display = any ? '' : 'none';
  });
}

function _fmCellPickerUseRole(word) {
  const sel = _fmCellPickerSel, wrap = sel && sel.closest('.role-field');
  if (!wrap || !word) return;
  _fmCellPickerChoose('Other');
  const inp = wrap.querySelector('input[data-role-custom="1"]');
  if (inp) { inp.value = word; inp.style.display = ''; inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); }
}
function _fmCloseCellPicker() {
  const pop = document.getElementById('fm-cell-picker');
  if (pop) pop.style.display = 'none';
  _fmCellPickerSel = null; _fmCellPickerTrig = null;
}

// ── Auto-upgrade unit <select>s into the searchable cell-picker ─────────────
// Any <select class="fl-unit-select"> is fronted by a ff-cell-trigger that opens
// fmOpenCellPicker with the search bar forced on (data-force-search) regardless
// of option count. The native <select> stays in the DOM (hidden) as the source
// of truth, so every existing value read and onchange handler keeps working. A
// MutationObserver upgrades selects added by any later render (modals, views),
// so it covers every site without touching each render path.
function _flSelectedOptText(sel) {
  const o = sel.options[sel.selectedIndex];
  return (o ? o.textContent : sel.value) || '';
}
function _flEnhanceUnitSelect(sel) {
  if (!sel || sel.tagName !== 'SELECT' || sel.dataset.flUnitEnhanced) return;
  sel.dataset.flUnitEnhanced = '1';
  // display:contents wrapper → the trigger + hidden select participate in the
  // original parent's layout directly (no extra box), so table cells, flex bars
  // and form-groups all lay out as before.
  const wrap = document.createElement('span');
  wrap.style.display = 'contents';
  sel.parentNode.insertBefore(wrap, sel);
  wrap.appendChild(sel);
  sel.style.display = 'none';
  const trig = document.createElement('button');
  trig.type = 'button';
  trig.className = 'ff-cell-trigger';
  trig.setAttribute('data-force-search', '1');
  // Title is unit-specific for fl-unit-select; generic fl-search-select
  // selects can name their own search scope via data-search-title.
  trig.title = sel.classList.contains('fl-unit-select')
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.attr.title.d17bc1f99d", { defaultValue: "Search units" }) : ('Search units'))
    : (sel.getAttribute('data-search-title') || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.attr.title.29ad5ea28b", { defaultValue: "Search" }) : ('Search')));
  // Carry the select's own inline sizing (width, font-size, padding…) so the
  // trigger matches it; strip display so the class's flex layout for the
  // label + caret stands.
  const inline = sel.getAttribute('style');
  if (inline) trig.style.cssText = inline.replace(/display\s*:[^;]+;?/gi, '');
  const lbl = document.createElement('span');
  lbl.className = 'ff-cell-trigger-label';
  lbl.textContent = _flSelectedOptText(sel);
  const tri = document.createElement('span');
  tri.style.cssText = 'color:var(--dk-faint, #94a3b8);font-size:10px;flex-shrink:0';
  tri.innerHTML = '<span class="fl-tri fl-tri-down"></span>';
  trig.appendChild(lbl);
  trig.appendChild(tri);
  trig.addEventListener('click', (ev) => { ev.stopPropagation(); fmOpenCellPicker(trig); });
  wrap.appendChild(trig);
  // Keep the label in sync when the value changes by any path (picker or code).
  sel.addEventListener('change', () => { lbl.textContent = _flSelectedOptText(sel); });
}
function _flScanUnitSelects(root) {
  // Enhances unit selects AND any select opting into the searchable
  // picker via fl-search-select (e.g. long batch/sample parent pickers).
  const SEL = 'select.fl-unit-select:not([data-fl-unit-enhanced]),select.fl-search-select:not([data-fl-unit-enhanced])';
  const scope = (root && root.querySelectorAll) ? root : document;
  scope.querySelectorAll(SEL).forEach(_flEnhanceUnitSelect);
  if (root && root.matches && root.matches(SEL)) _flEnhanceUnitSelect(root);
}
(function _flStartUnitSelectObserver() {
  if (typeof MutationObserver !== 'function' || (typeof window !== 'undefined' && window._flUnitObserver)) return;
  const obs = new MutationObserver((muts) => {
    for (const m of muts) {
      if (!m.addedNodes) continue;
      m.addedNodes.forEach((n) => { if (n.nodeType === 1) _flScanUnitSelects(n); });
    }
  });
  const start = () => { obs.observe(document.body, { childList: true, subtree: true }); _flScanUnitSelects(document); };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
  if (typeof window !== 'undefined') window._flUnitObserver = obs;
})();

// ============================================================
// Synonym matching — chemistry shorthand + fuzzy fallback
// ------------------------------------------------------------
// Three layers, applied in order, on top of the existing substring
// search:
//
//   L1. Extended haystack — also search chemicalName, uid, catalog,
//       function, and grade. Most ingredients already store the
//       canonical chemicalName when the name field is a tradename or
//       in-house code; this means "cellulose" finds "HEC Thickener"
//       without any data work.
//
//   L2. Static synonym dictionary — ~65 bidirectional clusters of
//       chemistry shorthand. Typing "TiO2" matches "Titanium Dioxide"
//       AND typing "titanium" matches an ingredient stored as "TiO2
//       Grade A". Cluster expansion is one-step (no transitive
//       lookups), keeping behavior predictable.
//
//   L4. Levenshtein fuzzy fallback — only when L1+L2 return ZERO
//       matches across the entire list. Threshold scales by query
//       length (max(1, q.length / 4)); tokens shorter than 3 chars
//       are skipped. Catches typos like "ttanium" → "titanium".
//
// L3 (per-ingredient aliases[] field) is deferred — needs a UI
// design pass and migration story.
//
// Both the row-modal picker and the inline-grid popover delegate to
// the same _ingMatchesQuery + _ingFuzzyMatches helpers, so the
// matching behavior is identical across entry points.
// ============================================================
const _CHEM_SYNONYMS = [
  // ---- Inorganic acids / bases / salts ----
  ['nacl', 'sodium chloride', 'salt', 'table salt'],
  ['kcl', 'potassium chloride'],
  ['cacl2', 'calcium chloride'],
  ['mgso4', 'magnesium sulfate', 'epsom salt'],
  ['nahco3', 'sodium bicarbonate', 'baking soda', 'bicarb'],
  ['na2co3', 'sodium carbonate', 'soda ash', 'washing soda'],
  ['caco3', 'calcium carbonate', 'chalk', 'whiting', 'calcite'],
  ['naoh', 'sodium hydroxide', 'caustic soda', 'lye'],
  ['koh', 'potassium hydroxide', 'caustic potash'],
  ['hcl', 'hydrochloric acid', 'muriatic acid'],
  ['h2so4', 'sulfuric acid'],
  ['hno3', 'nitric acid'],
  ['h3po4', 'phosphoric acid'],
  ['ch3cooh', 'acetic acid', 'glacial acetic'],
  ['nh3', 'ammonia', 'ammonium hydroxide', 'nh4oh'],
  ['h2o2', 'hydrogen peroxide'],
  ['h2o', 'water', 'aqua'],

  // ---- Solvents ----
  ['ethanol', 'ethyl alcohol', 'etoh'],
  ['methanol', 'methyl alcohol', 'meoh'],
  ['ipa', 'isopropyl alcohol', 'isopropanol', '2-propanol'],
  ['acetone', 'propanone', '2-propanone', 'dimethyl ketone'],
  ['mek', 'methyl ethyl ketone', '2-butanone'],
  ['dmso', 'dimethyl sulfoxide'],
  ['dmf', 'dimethylformamide'],
  ['thf', 'tetrahydrofuran'],
  ['toluene', 'methylbenzene'],
  ['xylene', 'dimethylbenzene'],
  ['hexane', 'n-hexane'],
  ['etoac', 'ethyl acetate'],
  ['dcm', 'dichloromethane', 'methylene chloride'],
  ['chloroform', 'trichloromethane'],

  // ---- Inorganic pigments / fillers ----
  ['tio2', 'titanium dioxide', 'titania'],
  ['zno', 'zinc oxide'],
  ['fe2o3', 'iron oxide', 'red iron oxide', 'hematite'],
  ['fe3o4', 'iron oxide black', 'magnetite'],
  ['carbon black', 'lampblack'],

  // ---- Polymer / film-former abbreviations ----
  ['hec', 'hydroxyethyl cellulose'],
  ['hpmc', 'hydroxypropyl methylcellulose'],
  ['cmc', 'carboxymethyl cellulose', 'sodium carboxymethyl cellulose'],
  ['mc', 'methyl cellulose'],
  ['peg', 'polyethylene glycol', 'macrogol'],
  ['ppg', 'polypropylene glycol'],
  ['pvp', 'polyvinylpyrrolidone', 'povidone'],
  ['pva', 'polyvinyl alcohol'],
  ['pvac', 'polyvinyl acetate'],
  ['pvc', 'polyvinyl chloride'],
  ['pmma', 'polymethyl methacrylate'],
  ['ptfe', 'polytetrafluoroethylene', 'teflon'],
  ['hdpe', 'high density polyethylene'],
  ['ldpe', 'low density polyethylene'],
  ['pp', 'polypropylene'],

  // ---- Surfactants ----
  ['sls', 'sds', 'sodium lauryl sulfate', 'sodium dodecyl sulfate'],
  ['sles', 'sodium laureth sulfate'],
  ['capb', 'cocamidopropyl betaine'],
  ['ctab', 'cetyltrimethylammonium bromide'],

  // ---- Chelating agents ----
  ['edta', 'ethylenediaminetetraacetic acid', 'edetic acid'],
  ['nta', 'nitrilotriacetic acid'],
  ['dtpa', 'diethylenetriaminepentaacetic acid'],

  // ---- Vitamins / cosmetic actives ----
  ['vitamin a', 'retinol', 'retinyl palmitate'],
  ['vitamin b3', 'niacinamide', 'nicotinamide'],
  ['vitamin b5', 'panthenol', 'd-panthenol', 'pro-vitamin b5'],
  ['vitamin b7', 'biotin'],
  ['vitamin c', 'ascorbic acid', 'l-ascorbic acid'],
  ['vitamin e', 'tocopherol', 'alpha-tocopherol'],
  ['ha', 'hyaluronic acid', 'sodium hyaluronate'],
  ['aha', 'alpha hydroxy acid'],
  ['bha', 'beta hydroxy acid', 'salicylic acid'],
  ['caffeine', '1,3,7-trimethylxanthine'],

  // ---- Humectants / emollients ----
  ['glycerin', 'glycerine', 'glycerol'],
  ['squalane', 'squalene'],
  ['shea', 'shea butter', 'butyrospermum parkii'],
  ['coconut oil', 'cocos nucifera oil'],
  ['jojoba', 'jojoba oil', 'simmondsia chinensis'],

  // ---- Preservatives ----
  ['phenoxyethanol', '2-phenoxyethanol'],
  ['benzyl alcohol', 'phenylmethanol'],

  // ---- Fatty acids ----
  ['stearic acid', 'octadecanoic acid'],
  ['palmitic acid', 'hexadecanoic acid'],
  ['oleic acid', 'cis-9-octadecenoic acid'],
  ['lauric acid', 'dodecanoic acid'],
];

// Lowercased searchable strings for an ingredient. Pulled fresh from
// the live record each filter call so renames + alias edits surface
// instantly (no data attribute cache to invalidate).
function _ingSearchableHaystack(ing) {
  return [
    ing.name, ing.uid, ing.cas, ing.supplier, ing.catalog,
    ing.chemicalName, ing.function, ing.grade,
    ...(Array.isArray(ing.aliases) ? ing.aliases : []),  // L3: per-ingredient aliases
    // Tier 1 expansion additions — let users find peptide actives by
    // typing "KTTKS" (matches Pal-KTTKS / Matrixyl), and botanicals by
    // scientific name ("Centella asiatica"). Ingredient class drives
    // fallback render rather than search relevance, so it's not in
    // the haystack — but the class label can still appear via the
    // function field which IS searched.
    ing.sequence?.raw,
    ing.taxon?.scientificName,
  ].filter(Boolean).map(s => String(s).toLowerCase());
}

// Cluster expansion: returns the query plus any sibling terms from
// clusters the query matches. Match condition is q === term OR q
// contains the cluster term as substring — keeps "salt" from being
// expanded by clusters that only mention "salt" as part of a longer
// phrase, and avoids the over-expansion of "ti" pulling in titanium.
function _expandSynonyms(q) {
  const out = new Set([q]);
  if (q.length < 2) return [...out];
  for (const cluster of _CHEM_SYNONYMS) {
    if (cluster.some(term => q === term || q.includes(term))) {
      cluster.forEach(t => out.add(t));
    }
  }
  return [...out];
}

// L1 + L2 matcher. Returns true if the ingredient's haystack contains
// the query OR any of its synonym expansions.
function _ingMatchesQuery(ing, rawQuery) {
  const q = (rawQuery || '').toLowerCase().trim();
  if (!q) return true;
  const haystack = _ingSearchableHaystack(ing);
  if (haystack.some(s => s.includes(q))) return true;
  const expansions = _expandSynonyms(q);
  for (const exp of expansions) {
    if (exp === q) continue;
    if (haystack.some(s => s.includes(exp))) return true;
  }
  return false;
}

// L4 fuzzy fallback. Tokenizes the haystack and checks each token
// against the query via Levenshtein with a length-scaled threshold.
// Fast pre-filter via length difference — Levenshtein can't be less
// than |len(a) - len(b)|, so we skip tokens that can't possibly hit
// the threshold without computing the full matrix.
function _ingFuzzyMatches(ing, rawQuery) {
  if (typeof _smartEditDist !== 'function') return false;
  const q = (rawQuery || '').toLowerCase().trim();
  if (q.length < 3) return false;
  const threshold = Math.max(1, Math.floor(q.length / 4));
  const haystack = _ingSearchableHaystack(ing);
  const tokens = haystack.flatMap(s => s.split(/[\s\-_(),./]+/)).filter(t => t.length >= 3);
  return tokens.some(t => {
    if (Math.abs(t.length - q.length) > threshold) return false;
    return _smartEditDist(q, t) <= threshold;
  });
}

function _recentIngredientsGet() {
  try {
    const raw = localStorage.getItem(RECENT_INGREDIENTS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter(x => typeof x === 'string') : [];
  } catch { return []; }
}
function _recentIngredientsPush(id) {
  if (!id) return;
  let arr = _recentIngredientsGet().filter(x => x !== id);
  arr.unshift(id);
  if (arr.length > RECENT_INGREDIENTS_MAX) arr = arr.slice(0, RECENT_INGREDIENTS_MAX);
  try { localStorage.setItem(RECENT_INGREDIENTS_KEY, JSON.stringify(arr)); } catch (_) {}
}

// One row in the picker list. Renders name + UID prominently, with a
// muted second line for CAS / supplier / function / cost / stock so
// the user can decide without leaving the picker.
function _ciIngRowHtml(i, isSelected) {
  // ONE style attribute: a second `style=` on the same element is ignored by the
  // HTML parser (first wins), so emitting the selected background separately
  // silently dropped this row's padding — the selected row sat 10px left of
  // every other row.
  const rowStyle = `padding:8px 10px;border-bottom:1px solid var(--dk-line-soft, #f1f5f9);cursor:pointer${isSelected ? ';background:var(--dk-blue-bg, #eff6ff)' : ''}`;
  const fn = (i.function || '').trim();
  const cas = (i.cas || '').trim();
  const sup = (i.supplier || '').trim();
  // Cost is shown if defined; unit defaults to /kg or whatever the
  // ingredient stores. Keeping it compact — full unit shows up in
  // the preview pane.
  const costStr = (i.cost != null && isFinite(parseFloat(i.cost)) && !(typeof flCostHidden === 'function' && flCostHidden()))   // 0267
    ? `<span style="color:var(--dk-text-3, #475569)">${formatMoney(parseFloat(i.cost), i.costCurrency || 'USD')}</span>`
    : '';
  // Stock badge — mirrors the ingredients-list `_stockBadgeHtml` if
  // present; otherwise a lightweight inline chip. Out-of-stock items
  // stay clickable but get a red chip so the user is warned before
  // they design a formula around something they can't make today.
  let stockChip = '';
  const stk = parseFloat(i.stockOnHand);
  const thr = parseFloat(i.reorderThreshold);
  if (isFinite(stk)) {
    if (stk <= 0) {
      stockChip = `<span title="Out of stock" style="display:inline-block;padding:0 6px;border-radius:9999px;background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #b91c1c);font-size:9.5px;font-weight:600">out</span>`;
    } else if (isFinite(thr) && stk < thr) {
      stockChip = `<span title="Below reorder threshold (${thr})" style="display:inline-block;padding:0 6px;border-radius:9999px;background:var(--dk-amber-bg2, #fef3c7);color:var(--dk-amber-fg, #92400e);font-size:9.5px;font-weight:600">low</span>`;
    }
  }
  const metaBits = [
    cas && `CAS ${esc(cas)}`,
    sup && esc(sup),
    fn && `<span style="display:inline-block;padding:0 6px;border-radius:9999px;background:var(--dk-indigo-bg, #eef2ff);color:var(--dk-indigo-fg, #4338ca);font-size:9.5px;font-weight:500">${esc(fn)}</span>`,
    costStr,
    stockChip,
  ].filter(Boolean).join(' · ');
  return `<div class="ci-ing-row${isSelected ? ' on' : ''}" data-iid="${esc(i.id)}" data-name="${esc((i.name || '').toLowerCase())}"
                data-cas="${esc(cas.toLowerCase())}" data-sup="${esc(sup.toLowerCase())}"
                data-fn="${esc(fn)}"
                style="${rowStyle}"
                onclick="ci_selectIngredient('${escJsAttr(i.id)}')" ondblclick="ci_selectIngredient('${escJsAttr(i.id)}');ci_focusAmount()">
            <div style="font-weight:500;font-size:13px;color:var(--text)">
              ${esc(i.name || '—')}
              ${i.uid ? `<span style="font-size:11px;color:var(--dk-faint, #94a3b8);font-weight:400;margin-left:6px">${esc(i.uid)}</span>` : ''}
            </div>
            ${metaBits ? `<div style="font-size:11px;color:var(--text-muted);margin-top:2px">${metaBits}</div>` : ''}
          </div>`;
}

function ci_selectIngredient(id) {
  const hidden = document.getElementById('ci-ing');
  if (hidden) hidden.value = id;
  document.querySelectorAll('#ci-ing-list .ci-ing-row').forEach(el => {
    const on = el.getAttribute('data-iid') === id;
    el.style.background = on ? 'var(--dk-blue-bg, #eff6ff)' : '';
    el.classList.toggle('on', on);
  });
  const prev = document.getElementById('ci-ing-preview');
  if (prev) prev.innerHTML = renderIngredientPreview(id);
  _ciUpdatePicked();
}

// Edit layout helpers (build 31s). The summary line mirrors the current pick;
// Change… / Done folds the picker; choosing (double-click / Enter) folds it and
// puts the cursor in Amount.
function _ciUpdatePicked() {
  const nameEl = document.getElementById('ci-picked-name');
  if (!nameEl) return;
  const sub = document.getElementById('ci-pane-subformula')?.style.display !== 'none';
  const id = sub ? document.getElementById('ci-sub-id')?.value : document.getElementById('ci-ing')?.value;
  const rec = id ? (sub ? db.formulations : db.ingredients).find(x => x.id === id) : null;
  document.getElementById('ci-picked-kind').textContent = sub ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.db0d8f4331", { defaultValue: "Sub-formula" }) : ('Sub-formula')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.a935e96583", { defaultValue: "Ingredient" }) : ('Ingredient'));
  nameEl.textContent = rec ? (rec.name || rec.uid || '—') : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.9be39fb5af", { defaultValue: "— none selected —" }) : ('— none selected —'));
  document.getElementById('ci-picked-uid').textContent = rec && rec.uid ? rec.uid : '';
}
function ci_toggleChange(forceOpen) {
  const wrap = document.getElementById('ci-picker-wrap'), btn = document.getElementById('ci-change-btn');
  if (!wrap) return;
  const open = forceOpen != null ? forceOpen : wrap.style.display === 'none';
  wrap.style.display = open ? '' : 'none';
  if (btn) btn.textContent = open ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.01200c7f9f", { defaultValue: "Done" }) : ('Done')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.943116c99f", { defaultValue: "Change…" }) : ('Change…'));
  if (open) {
    wrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const q = document.getElementById(document.getElementById('ci-pane-subformula')?.style.display !== 'none' ? 'ci-sub-search' : 'ci-ing-search');
    if (q) setTimeout(() => q.focus({ preventScroll: true }), 250);
  }
}
function ci_focusAmount() {
  if (document.getElementById('ci-picked-line')) ci_toggleChange(false);
  const a = document.getElementById('ci-amount');
  if (!a) return;
  a.scrollIntoView({ behavior: 'smooth', block: 'center' });
  setTimeout(() => { a.focus({ preventScroll: true }); if (a.select) a.select(); }, 200);
}

// Text + function-chip filters are ANDed. Function chip lives on
// the list container via a data attribute so search input changes
// don't blow it away (and vice versa). Text matching uses the shared
// _ingMatchesQuery (extended haystack + synonym expansion) with a
// fuzzy fallback when nothing matches across the whole list.
function ci_filterIngList(q) {
  const list = document.getElementById('ci-ing-list');
  if (!list) return;
  const needle = (q || '').toLowerCase().trim();
  const fnFilter = list.getAttribute('data-fn-filter') || '';
  const ingMap = new Map(db.ingredients.map(i => [i.id, i]));
  const rows = [...list.querySelectorAll('.ci-ing-row')];
  let visibleCount = 0;
  rows.forEach(el => {
    const ing = ingMap.get(el.getAttribute('data-iid'));
    if (!ing) { el.style.display = 'none'; return; }
    const fn = el.getAttribute('data-fn') || '';
    const fnOk = !fnFilter || fn === fnFilter;
    const textOk = _ingMatchesQuery(ing, needle);
    const show = textOk && fnOk;
    el.style.display = show ? '' : 'none';
    if (show) visibleCount++;
  });
  // L4 fuzzy fallback — only runs when the strict pass found nothing.
  // Keeps fuzzy behavior predictable: users see exact matches when
  // they exist, fuzzy matches only when they've truly typed something
  // off. We also stamp a flag on the list so the empty state can show
  // a "did you mean" hint instead of the create CTA.
  let usedFuzzy = false;
  if (!visibleCount && needle.length >= 3) {
    rows.forEach(el => {
      const ing = ingMap.get(el.getAttribute('data-iid'));
      if (!ing) return;
      const fn = el.getAttribute('data-fn') || '';
      const fnOk = !fnFilter || fn === fnFilter;
      if (fnOk && _ingFuzzyMatches(ing, needle)) {
        el.style.display = '';
        visibleCount++;
        usedFuzzy = true;
      }
    });
  }
  // Fuzzy banner — show a "did you mean" hint when fuzzy matches are
  // the only thing surfacing results. Helps users understand that the
  // matches they're seeing aren't exact and gives them a chance to
  // correct the typo. Removed on every filter call so it doesn't
  // linger after the user fixes their input.
  let fuzzyBanner = document.getElementById('ci-ing-fuzzy-banner');
  if (usedFuzzy) {
    if (!fuzzyBanner) {
      fuzzyBanner = document.createElement('div');
      fuzzyBanner.id = 'ci-ing-fuzzy-banner';
      fuzzyBanner.style.cssText = 'padding:6px 10px;background:var(--dk-amber-bg2, #fef3c7);border-bottom:1px solid var(--dk-amber-line, #fde68a);color:var(--dk-amber-fg, #92400e);font-size:11px';
      list.insertBefore(fuzzyBanner, list.firstChild);
    }
    fuzzyBanner.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.8ff8df77db", { defaultValue: "No exact matches — showing close spellings of \"{{p0}}\".", p0: (q || '').trim() }) : (`No exact matches — showing close spellings of "${(q || '').trim()}".`));
  } else if (fuzzyBanner) {
    fuzzyBanner.remove();
  }
  // Empty-state with inline create. When search has 2+ chars and
  // nothing matches (not even fuzzy), we surface a primary-styled
  // "+ Create" CTA that mints a minimal ingredient record (name only)
  // and selects it. The user can enrich CAS / supplier / cost later
  // from the Ingredients page — keeps them inside the composition flow.
  let empty = document.getElementById('ci-ing-empty');
  if (!visibleCount) {
    if (!empty) {
      empty = document.createElement('div');
      empty.id = 'ci-ing-empty';
      empty.style.cssText = 'padding:14px;color:var(--text-muted);font-size:12px;text-align:center';
      list.appendChild(empty);
    }
    const searchQ = (q || '').trim();
    if (searchQ.length >= 2) {
      // An Example that fits comes first; a blank record is the fallback (DF-1214c #4).
      const offers = _fmExampleOffersHtml(searchQ, 'ci-ing-search');
      empty.innerHTML = offers
        ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.36efe5f585", { defaultValue: "No matches in your library for <strong>{{p0}}</strong>.{{p1}} <button type=\"button\" onclick=\"_fmPickerCreateInline('{{p2}}')\" style=\"margin-top:8px;padding:3px 10px;border:1px solid var(--border);background:transparent;color:var(--text-muted);border-radius:6px;font-size:11.5px;cursor:pointer\">+ Create \"{{p3}}\" empty instead</button>", p0: esc(searchQ), p1: offers, p2: escJsAttr(searchQ), p3: esc(searchQ) }) : (`No matches in your library for <strong>${esc(searchQ)}</strong>.${offers}
        <button type="button" onclick="_fmPickerCreateInline('${escJsAttr(searchQ)}')" style="margin-top:8px;padding:3px 10px;border:1px solid var(--border);background:transparent;color:var(--text-muted);border-radius:6px;font-size:11.5px;cursor:pointer">+ Create "${esc(searchQ)}" empty instead</button>`))
        : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.46da45c7b1", { defaultValue: "No matches for <strong>{{p0}}</strong>.<br> <button type=\"button\" onclick=\"_fmPickerCreateInline('{{p1}}')\" style=\"margin-top:8px;padding:5px 12px;border:1px solid var(--primary);background:var(--primary);color:#fff;border-radius:6px;font-size:12px;font-weight:500;cursor:pointer\">+ Create \"{{p2}}\" as new ingredient</button> <div style=\"font-size:10.5px;color:var(--dk-faint, #94a3b8);margin-top:5px\">You can fill in CAS, supplier, cost later from the Ingredients page.</div>", p0: esc(searchQ), p1: escJsAttr(searchQ), p2: esc(searchQ) }) : (`No matches for <strong>${esc(searchQ)}</strong>.<br>
        <button type="button" onclick="_fmPickerCreateInline('${escJsAttr(searchQ)}')"
                style="margin-top:8px;padding:5px 12px;border:1px solid var(--primary);background:var(--primary);color:#fff;border-radius:6px;font-size:12px;font-weight:500;cursor:pointer">+ Create "${esc(searchQ)}" as new ingredient</button>
        <div style="font-size:10.5px;color:var(--dk-faint, #94a3b8);margin-top:5px">You can fill in CAS, supplier, cost later from the Ingredients page.</div>`));
    } else {
      empty.innerHTML = searchQ
        ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.cdc0ae5103", { defaultValue: "Type 2+ characters to search or create." }) : ('Type 2+ characters to search or create.'))
        : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.7ec612ca1f", { defaultValue: "No ingredients match the active filter." }) : ('No ingredients match the active filter.'));
    }
  } else if (empty) {
    empty.remove();
  }
}

function ci_setFnFilter(fn) {
  const list = document.getElementById('ci-ing-list');
  if (!list) return;
  list.setAttribute('data-fn-filter', fn || '');
  // (The Function filter is a dropdown since build 31t; the cell picker keeps
  // its own label in sync, so there are no chips to repaint here.)
  // Re-apply text filter to merge filters
  const searchEl = document.getElementById('ci-ing-search');
  ci_filterIngList(searchEl ? searchEl.value : '');
}

// Right-pane ingredient preview — mirrors renderSubFormulaPreview
// in shape but pulls ingredient-specific fields: CAS, supplier,
// grade, function, cost, stock, density, MW, hazard pictograms.
function renderIngredientPreview(ingredientId) {
  const i = db.ingredients.find(x => x.id === ingredientId);
  if (!i) return `<div style="color:var(--text-muted)">[deleted ingredient]</div>`;
  const fmtVal = v => (v == null || v === '') ? `<span style="color:var(--text-muted)">—</span>` : esc(String(v));
  // The cost object ({ value, currency, unit }) or the older bare number. Dogfood 11 Dec: the object read as "unpriced".
  const _pc = (i.cost && typeof i.cost === 'object')
    ? { v: parseFloat(i.cost.value), ccy: i.cost.currency, unit: i.cost.unit }
    : { v: parseFloat(i.cost), ccy: i.costCurrency, unit: i.costUnit };
  const costLine = (isFinite(_pc.v) && !(typeof flCostHidden === 'function' && flCostHidden()))   // 0267
    ? `${formatMoney(_pc.v, _pc.ccy || 'USD')} ${_pc.unit ? '/ ' + esc(_pc.unit) : ''}`
    : `<span style="color:var(--text-muted)">unpriced</span>`;
  const stk = parseFloat(i.stockOnHand);
  const thr = parseFloat(i.reorderThreshold);
  let stockLine = `<span style="color:var(--text-muted)">—</span>`;
  if (isFinite(stk)) {
    const unit = esc(i.unit || '');
    if (stk <= 0) {
      stockLine = `<span style="color:var(--dk-red-fg, #b91c1c);font-weight:500">0 ${unit}</span> <span style="color:var(--dk-red-fg, #b91c1c);font-size:10px">· out of stock</span>`;
    } else if (isFinite(thr) && stk < thr) {
      stockLine = `<span style="color:var(--dk-amber-fg, #b45309);font-weight:500">${stk} ${unit}</span> <span style="color:var(--dk-amber-fg, #b45309);font-size:10px">· below reorder (${thr})</span>`;
    } else {
      stockLine = `${stk} ${unit}`;
    }
  }
  const pictograms = Array.isArray(i.safety?.pictograms) ? i.safety.pictograms : [];
  const picHtml = pictograms.length
    ? pictograms.map(p => (typeof ghsPictogramHtml === 'function') ? ghsPictogramHtml(p, { size: 18, withLabel: false }) : esc(p)).join(' ')
    : `<span style="color:var(--text-muted)">—</span>`;
  return `
    <div style="font-size:13px;color:var(--text)">
      <div style="display:flex;align-items:baseline;gap:8px;margin-bottom:2px">
        <span style="font-weight:600;font-size:14px">${esc(i.name || '—')}</span>
        ${i.uid ? `<span style="font-size:11px;color:var(--dk-faint, #94a3b8)">${esc(i.uid)}</span>` : ''}
      </div>
      ${i.chemicalName ? `<div style="color:var(--text-muted);font-size:11.5px;margin-bottom:10px;font-style:italic">${esc(i.chemicalName)}</div>` : '<div style="margin-bottom:10px"></div>'}

      <div class="ci-prev-facts" style="display:grid;grid-template-columns:auto minmax(0,1fr) auto minmax(0,1fr);gap:4px 12px;font-size:12px;margin-bottom:8px">
        <div style="color:var(--text-muted)">CAS</div><div>${fmtVal(i.cas)}</div>
        <div style="color:var(--text-muted)">Supplier</div><div>${fmtVal(i.supplier)}${i.catalog ? ' · ' + esc(i.catalog) : ''}</div>
        <div style="color:var(--text-muted)">Function</div><div>${fmtVal(i.function)}</div>
        ${i.ingredientClass ? `<div style="color:var(--text-muted)">Class</div><div><span style="display:inline-block;padding:1px 7px;border-radius:9999px;background:var(--dk-indigo-bg, #eef2ff);color:var(--dk-indigo-fg, #4338ca);font-size:11px;font-weight:500;border:1px solid var(--dk-indigo-line, #c7d2fe)">${esc(i.ingredientClass)}</span></div>` : ''}
        ${i.sequence?.raw ? `<div style="color:var(--text-muted)">${esc(i.sequence.type === 'oligo' ? 'Oligo' : 'Peptide')}</div><div><code style="font-family:ui-monospace,monospace;font-size:11.5px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:1px 5px;word-break:break-all">${esc(i.sequence.raw)}</code></div>` : ''}
        ${i.taxon?.scientificName || i.taxon?.ncbiId ? `<div style="color:var(--text-muted)">Taxon</div><div>${i.taxon.scientificName ? `<em>${esc(i.taxon.scientificName)}</em>` : ''}${i.taxon.scientificName && i.taxon.ncbiId ? ' ' : ''}${i.taxon.ncbiId ? `<a href="https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=${i.taxon.ncbiId}" target="_blank" rel="noopener" style="color:var(--primary);font-size:11px;font-family:monospace">#${i.taxon.ncbiId} <span class="fl-ar fl-ar-ne"></span></a>` : ''}</div>` : ''}
        <div style="color:var(--text-muted)">Grade</div><div>${fmtVal(i.grade)}</div>
        <div style="color:var(--text-muted)">Cost</div><div>${costLine}</div>
        <div style="color:var(--text-muted)">Stock</div><div>${stockLine}</div>
        <div style="color:var(--text-muted)">Density</div><div>${i.density != null ? `${esc(String(i.density))} ${esc(i.densityUnit || 'g/mL')}` : fmtVal(null)}</div>
        <div style="color:var(--text-muted)">MW</div><div>${fmtVal(i.mw)}</div>
        <div style="color:var(--text-muted)">GHS</div><div>${picHtml}</div>
      </div>

      ${i.notes ? `<div style="font-size:11.5px;color:var(--text-muted);border-top:1px solid var(--dk-line-soft, #f1f5f9);padding-top:8px;margin-top:4px;white-space:pre-wrap">${esc(i.notes)}</div>` : ''}

      <a style="font-size:11px;color:var(--primary);cursor:pointer;display:inline-block;margin-top:10px" onclick="_ciOpenIngredientFromPicker('${escJsAttr(i.id)}')">Open full detail <span style="display:inline-block;width:10px;height:10px;background:currentColor;vertical-align:-1px;margin-left:4px;-webkit-mask:url(icns-svg/arrows/arrow-E.svg?v=849ef8ad3d) center/contain no-repeat;mask:url(icns-svg/arrows/arrow-E.svg?v=849ef8ad3d) center/contain no-repeat"></span></a>
    </div>
  `;
}

// Read-only preview pane for a candidate sub-formula. Shows enough
// detail for the user to decide whether to include it: name + version,
// composition (first 8 rows with %), cost, allergens, dietary flags.
function renderSubFormulaPreview(formulationId) {
  const g = db.formulations.find(x => x.id === formulationId);
  if (!g) return `<div style="color:var(--text-muted)">[deleted formula]</div>`;
  const versions = (db.formulaVersions || []).filter(v => v.formulationId === formulationId);
  const vNum = versions.length ? versions[versions.length - 1].versionNumber : 1;
  const updated = g.updatedAt ? new Date(g.updatedAt).toLocaleDateString() : '—';

  const comp = (g.composition || []);
  const flat = (typeof _flattenComposition === 'function') ? _flattenComposition(g) : { rows: [], unresolved: [] };
  const ingCount = new Set(flat.rows.map(r => r.ingredientId)).size;
  const subTreeDepth = (typeof _subTreeDepth === 'function') ? _subTreeDepth(g) : 0;

  const fractions = (typeof computeCompositionFractions === 'function')
    ? computeCompositionFractions(g) : { rows: [] };
  // Same basis the detail strip shows, so the hover card doesn't quote a different number (25 Dec).
  const _hoverBasis = (typeof flCostBasisFor === 'function') ? flCostBasisFor(g) : 'kg';
  const costSummary = (typeof computeFormulationCost === 'function')
    ? computeFormulationCost(g, undefined, _hoverBasis) : null;
  const ccy = costSummary?.currency || 'USD';

  const rowsHtml = comp.slice(0, 8).map((c, idx) => {
    const fr = fractions.rows[idx];
    const pct = (fr && fr.massFraction != null && isFinite(fr.massFraction))
      ? _fmPctTxt(fr.massFraction) + '%' : '—';
    if (c.formulationId) {
      const child = db.formulations.find(x => x.id === c.formulationId);
      const childName = child ? child.name : '[deleted]';
      return `<tr><td style="padding:3px 6px;color:var(--text-muted)"><span class="fl-tri fl-tri-down"></span></td>
                  <td style="padding:3px 6px;font-style:italic">${esc(childName)}</td>
                  <td style="padding:3px 6px;text-align:right">${pct}</td></tr>`;
    }
    const ing = db.ingredients.find(i => i.id === c.ingredientId);
    return `<tr><td style="padding:3px 6px;color:var(--dk-dim, #cbd5e1)">·</td>
                <td style="padding:3px 6px">${esc(ing?.name || '[deleted]')}</td>
                <td style="padding:3px 6px;text-align:right">${pct}</td></tr>`;
  }).join('');
  const moreRows = comp.length > 8 ? `<tr><td colspan="3" style="padding:3px 6px;color:var(--text-muted);font-style:italic">+ ${comp.length - 8} more row${comp.length - 8 > 1 ? 's' : ''}</td></tr>` : '';

  let costLine = '<span style="color:var(--text-muted)">—</span>';
  if (costSummary && costSummary.nonePriced) costLine = '<span style="color:var(--text-muted)">no prices yet</span>';
  else if (costSummary && costSummary.basisOk && costSummary.perBasis != null) {
    costLine = `${formatMoney(costSummary.perBasis, ccy)} / ${esc(_hoverBasis)}`;
    if (costSummary.missing && costSummary.missing.length) {
      costLine += ` <span style="color:var(--dk-amber-fg, #d97706);font-size:10px"><span class="fl-warn" aria-hidden="true"></span> ${costSummary.missing.length} row(s) unpriced</span>`;
    }
  }

  // Rollups recurse through sub-formulas to leaf ingredients.
  const allergens  = (typeof rollupFormulaAllergens === 'function')  ? [...rollupFormulaAllergens(g).keys()]  : [];
  const dietary    = (typeof rollupFormulaDietary === 'function')    ? [...rollupFormulaDietary(g).keys()]    : [];
  const pictograms = (typeof rollupFormulaPictograms === 'function') ? [...rollupFormulaPictograms(g).keys()] : [];

  return `
    <div style="font-size:13px;color:var(--text)">
      <div style="display:flex;align-items:baseline;gap:8px;margin-bottom:2px">
        <span style="font-weight:600;font-size:14px">${esc(g.name || g.uid || '—')}</span>
        <span style="font-size:11px;color:var(--dk-faint, #94a3b8)">v${vNum}</span>
      </div>
      <div style="color:var(--text-muted);font-size:11px;margin-bottom:10px">
        Updated ${updated} · ${ingCount} unique ingredient${ingCount===1?'':'s'} · depth ${subTreeDepth}
      </div>

      <div style="font-weight:500;font-size:11px;text-transform:uppercase;letter-spacing:0.05em;color:var(--text-muted);margin-bottom:4px">Composition</div>
      <table style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:10px">
        <tbody>${rowsHtml}${moreRows}</tbody>
      </table>

      <div style="display:grid;grid-template-columns:auto 1fr;gap:6px 12px;font-size:12px;margin-bottom:10px">
        <div style="color:var(--text-muted)">Cost</div><div>${costLine}</div>
        <div style="color:var(--text-muted)">Allergens</div><div>${allergens.length ? allergens.map(a => `<span class="badge badge-blue" style="font-size:10px">${esc(a)}</span>`).join(' ') : '<span style="color:var(--text-muted)">none</span>'}</div>
        <div style="color:var(--text-muted)">Dietary</div><div>${dietary.length ? dietary.map(d => `<span class="badge" style="font-size:10px">${esc(d)}</span>`).join(' ') : '<span style="color:var(--text-muted)">—</span>'}</div>
        <div style="color:var(--text-muted)">GHS</div><div>${pictograms.length ? pictograms.map(p => (typeof ghsPictogramHtml === 'function' ? ghsPictogramHtml(p, { size: 18, withLabel: false }) : esc(p))).join(' ') : '<span style="color:var(--text-muted)">—</span>'}</div>
      </div>

      <a style="font-size:11px;color:var(--primary);cursor:pointer" onclick="_ciOpenSubFormulaFromPicker('${g.id}')">Open full detail <span style="display:inline-block;width:10px;height:10px;background:currentColor;vertical-align:-1px;margin-left:4px;-webkit-mask:url(icns-svg/arrows/arrow-E.svg?v=849ef8ad3d) center/contain no-repeat;mask:url(icns-svg/arrows/arrow-E.svg?v=849ef8ad3d) center/contain no-repeat"></span></a>
    </div>
  `;
}

// Inline notes editor for composition rows. Notes are free-text
// annotations that change often (supplier swap, lot number, "+0.5%
// for stability"), so they're editable directly in the table cell
// without opening the full row modal. Saves on blur / Enter
// (onchange) — no table re-render, so editing focus is preserved.
// Structural fields (ingredient / amount / unit / role) stay in the
// modal since changing them ripples into cost + % calculations.
function setCompositionNote(fId, idx, value, el) {
  const f = getFormulation(fId);
  idx = flRowAt(f?.composition, idx, el, () => renderFormulationDetail(fId));   // the row by its tag, not its old position (11v)
  const row = (f?.composition || [])[idx];
  if (!row) return;
  const next = (value || '').trim();
  if ((row.notes || '') === next) return;   // no-op when unchanged
  const prev = JSON.parse(JSON.stringify(f.composition || []));
  row.notes = next;
  _fmlSyncSave(f);
  _fmInlineHistRecord(fId, prev, `Note on ${_fmCompRowName(row)}`);
}

function deleteCompositionRow(fId, idx, el) {
  const f = getFormulation(fId);
  idx = flRowAt(f?.composition, idx, el, () => renderFormulationDetail(fId));   // (11v)
  const row = (f?.composition || [])[idx];
  if (!row) return;
  const tag = flRowTag(f.composition, idx);
  // Build a descriptive label so the user knows exactly what they're removing.
  let label;
  if (row.formulationId) {
    const sub = db.formulations.find(g => g.id === row.formulationId);
    label = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.d2cd044f97", { defaultValue: "sub-formula \"{{p0}}\"", p0: esc(sub?.name || sub?.uid || '?') }) : (`sub-formula "${esc(sub?.name || sub?.uid || '?')}"`));
  } else {
    const ing = db.ingredients.find(i => i.id === row.ingredientId);
    label = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.7fdc1afc45", { defaultValue: "ingredient \"{{p0}}\"", p0: esc(ing?.name || ing?.uid || '?') }) : (`ingredient "${esc(ing?.name || ing?.uid || '?')}"`));
  }
  const amt = row.amount != null ? ` (${esc(row.amount)} ${esc(row.unit || '')})` : '';
  confirmDataAction({
    title: 'Remove ingredient',
    message: `Remove ${label}${amt} from this composition?`,
    confirmLabel: 'Remove',
    danger: true,
    onConfirm: () => {
      // Read again: a pull while the confirm was up replaces the record, and
      // splicing the old copy would put the old composition back.
      const fNow = getFormulation(fId);
      const at = flRowAt(fNow?.composition, idx, tag, () => renderFormulationDetail(fId));
      if (at < 0) return;
      const comp = [...(fNow.composition || [])];
      const _prevComp = JSON.parse(JSON.stringify(fNow.composition || []));
      const _removed = comp[at];
      comp.splice(at, 1);
      updateFormulation(fId, { composition: comp });
      renderFormulationDetail(fId);
      _fmCompUndoToast(fId, _prevComp, `Removed ${_fmCompRowName(_removed)}`);
    }
  });
}

function openStepModal(fId, rowIdx) {
  const f = getFormulation(fId);
  const s = rowIdx != null ? f.steps[rowIdx] : null;
  const initialIngIds = Array.isArray(s?.ingredientIds) ? s.ingredientIds : [];
  const initialSubIds = Array.isArray(s?.subFormulaIds) ? s.subFormulaIds : [];
  // Equipment is now multi-select. Prefer the new equipmentList; fall back to
  // the legacy single equipment/equipmentId so existing steps still load.
  const initialEquip = (Array.isArray(s?.equipmentList) && s.equipmentList.length)
    ? s.equipmentList.map(e => ({ name: e.name || '', equipmentId: e.equipmentId || '' })).filter(e => e.name)
    : (s?.equipment ? [{ name: s.equipment, equipmentId: s.equipmentId || '' }] : []);
  const _procTemplates = (db.procedureTemplates || []).slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.1885962545", { defaultValue: "{{p0}} Step", p0: s ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.7792265732", { defaultValue: "Edit" }) : ('Edit')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.adb9240e4b", { defaultValue: "Add" }) : ('Add')) }) : (`${s ? 'Edit' : 'Add'} Step`)), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.dd29e4664a", { defaultValue: "<div class=\"form-grid\"> {{p0}} <div class=\"form-group span-2\"> <label>Step Description *</label> <textarea id=\"st-desc\" style=\"min-height:80px\">{{p1}}</textarea> </div> <div class=\"form-group span-2\"> <label>Ingredients / Sub-formulas Used <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">(add as many as needed)</span></label> <div style=\"display:flex;gap:6px;align-items:center;margin-bottom:6px\"> <!-- The <select> stays the source of truth (read by addStepIngredient) but is hidden behind a searchable cell-picker trigger so a long ingredient/sub-formula library is filterable, matching the composition grid's ingredient field. --> <div style=\"flex:1;min-width:0;display:flex\"> <select id=\"st-ing-picker\" data-parent-formula-id=\"{{p2}}\" style=\"display:none\"> {{p3}} </select> <button type=\"button\" class=\"ff-cell-trigger\" onclick=\"fmOpenCellPicker(this)\" title=\"Search ingredients & sub-formulas\" style=\"flex:1;min-width:0\"> <span class=\"ff-cell-trigger-label\">— Select ingredient or sub-formula —</span> <span style=\"color:var(--dk-faint, #94a3b8);font-size:10px;flex-shrink:0\"><span class=\"fl-tri fl-tri-down\"></span></span> </button> </div> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"addStepIngredient()\">+ Add</button> </div> <div id=\"st-ing-chips\" style=\"display:flex;flex-wrap:wrap;gap:6px;min-height:24px\"> {{p4}}{{p5}} </div> <div id=\"st-ing-empty\" style=\"font-size:11px;color:var(--text-muted);margin-top:4px;display:none\">Nothing left to add — add an ingredient to the library, or create another formula to use as a sub-formula.</div> </div> <!-- Duration, Temperature, and Mixing speed on one row (Jun, 30 Nov: Add dialogs review) --> <div class=\"fl-grid-full st-conds\" style=\"display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px\"> <div class=\"form-group\"> <label>Duration (min)</label> <input id=\"st-dur\" type=\"number\" step=\"1\" value=\"{{p6}}\" /> </div> <div class=\"form-group\"> <label>Temperature (°C)</label> <input id=\"st-temp\" type=\"number\" step=\"0.1\" data-unit=\"°C\" value=\"{{p7}}\" /> </div> <div class=\"form-group\"> <label>Mixing Speed (RPM)</label> <input id=\"st-rpm\" type=\"number\" value=\"{{p8}}\" /> </div> </div> <div class=\"form-group span-2\"> <label>Equipment <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">(add as many as needed)</span></label> <button type=\"button\" class=\"eq-pick-trigger btn btn-secondary btn-sm\" onclick=\"eqOpenPicker(this,'st-eq-chips',_stepEquipmentChipHtml)\"><span class=\"fl-gear\" aria-hidden=\"true\"></span> Add equipment…</button> <div id=\"st-eq-chips\" style=\"display:flex;flex-wrap:wrap;gap:6px\"> {{p9}} </div> </div> <div class=\"form-group span-2\"> <label>Notes / Critical Points</label> <textarea id=\"st-notes\">{{p10}}</textarea> </div> </div>", p0: _procTemplates.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.dialog.modal.6cf51ca3d3", { defaultValue: "<div class=\"form-group span-2\"> <label>Use preset <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">(optional; fills the fields below from a saved step preset)</span></label> <select id=\"st-template\" onchange=\"if(this.value){applyProcedureTemplate(this.value); this.value='';}\"> <option value=\"\">— Pick a saved preset —</option> {{p0}} </select> </div>", p0: _procTemplates.map(t => `<option value="${t.id}">${esc(t.name)}${t.description ? ' — ' + esc(t.description.slice(0, 50)) : ''}</option>`).join('') }) : (`<div class="form-group span-2">
        <label>Use preset <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(optional; fills the fields below from a saved step preset)</span></label>
        <select id="st-template" onchange="if(this.value){applyProcedureTemplate(this.value); this.value='';}">
          <option value="">— Pick a saved preset —</option>
          ${_procTemplates.map(t => `<option value="${t.id}">${esc(t.name)}${t.description ? ' — ' + esc(t.description.slice(0, 50)) : ''}</option>`).join('')}
        </select>
      </div>`)) : '', p1: esc(s?.description||''), p2: fId, p3: _stepIngredientOptions(initialIngIds, initialSubIds, fId), p4: initialIngIds.map(_stepIngredientChipHtml).join(''), p5: initialSubIds.map(_stepSubFormulaChipHtml).join(''), p6: s?.duration||'', p7: s?.temperature ?? '', p8: s?.rpm||'', p9: initialEquip.map(e => _stepEquipmentChipHtml(e.name, e.equipmentId)).join(''), p10: esc(s?.notes||'') }) : (`
    <div class="form-grid">
      ${_procTemplates.length ? `<div class="form-group span-2">
        <label>Use preset <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(optional; fills the fields below from a saved step preset)</span></label>
        <select id="st-template" onchange="if(this.value){applyProcedureTemplate(this.value); this.value='';}">
          <option value="">— Pick a saved preset —</option>
          ${_procTemplates.map(t => `<option value="${t.id}">${esc(t.name)}${t.description ? ' — ' + esc(t.description.slice(0, 50)) : ''}</option>`).join('')}
        </select>
      </div>` : ''}
      <div class="form-group span-2">
        <label>Step Description *</label>
        <textarea id="st-desc" style="min-height:80px">${esc(s?.description||'')}</textarea>
      </div>
      <div class="form-group span-2">
        <label>Ingredients / Sub-formulas Used <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(add as many as needed)</span></label>
        <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px">
          <!-- The <select> stays the source of truth (read by addStepIngredient)
               but is hidden behind a searchable cell-picker trigger so a long
               ingredient/sub-formula library is filterable, matching the
               composition grid's ingredient field. -->
          <div style="flex:1;min-width:0;display:flex">
            <select id="st-ing-picker" data-parent-formula-id="${fId}" style="display:none">
              ${_stepIngredientOptions(initialIngIds, initialSubIds, fId)}
            </select>
            <button type="button" class="ff-cell-trigger" onclick="fmOpenCellPicker(this)" title="Search ingredients & sub-formulas" style="flex:1;min-width:0">
              <span class="ff-cell-trigger-label">— Select ingredient or sub-formula —</span>
              <span style="color:var(--dk-faint, #94a3b8);font-size:10px;flex-shrink:0"><span class="fl-tri fl-tri-down"></span></span>
            </button>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" onclick="addStepIngredient()">+ Add</button>
        </div>
        <div id="st-ing-chips" style="display:flex;flex-wrap:wrap;gap:6px;min-height:24px">
          ${initialIngIds.map(_stepIngredientChipHtml).join('')}${initialSubIds.map(_stepSubFormulaChipHtml).join('')}
        </div>
        <div id="st-ing-empty" style="font-size:11px;color:var(--text-muted);margin-top:4px;display:none">Nothing left to add — add an ingredient to the library, or create another formula to use as a sub-formula.</div>
      </div>
      <!-- Duration, Temperature, and Mixing speed on one row (Jun, 30 Nov: Add dialogs review) -->
      <div class="fl-grid-full st-conds" style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px">
        <div class="form-group">
          <label>Duration (min)</label>
          <input id="st-dur" type="number" step="1" value="${s?.duration||''}" />
        </div>
        <div class="form-group">
          <label>Temperature (°C)</label>
          <input id="st-temp" type="number" step="0.1" data-unit="°C" value="${s?.temperature ?? ''}" />
        </div>
        <div class="form-group">
          <label>Mixing Speed (RPM)</label>
          <input id="st-rpm" type="number" value="${s?.rpm||''}" />
        </div>
      </div>
      <div class="form-group span-2">
        <label>Equipment <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(add as many as needed)</span></label>
        <button type="button" class="eq-pick-trigger btn btn-secondary btn-sm" onclick="eqOpenPicker(this,'st-eq-chips',_stepEquipmentChipHtml)"><span class="fl-gear" aria-hidden="true"></span> Add equipment…</button>
        <div id="st-eq-chips" style="display:flex;flex-wrap:wrap;gap:6px">
          ${initialEquip.map(e => _stepEquipmentChipHtml(e.name, e.equipmentId)).join('')}
        </div>
      </div>
      <div class="form-group span-2">
        <label>Notes / Critical Points</label>
        <textarea id="st-notes">${esc(s?.notes||'')}</textarea>
      </div>
    </div>
  `)), () => {
    const desc = v('st-desc').trim();
    if (!desc) { flRefuse('Step description is required.', 'st-desc'); return false; }
    const ingredientIds = Array.from(document.querySelectorAll('#st-ing-chips [data-ing-id]'))
      .map(el => el.getAttribute('data-ing-id'))
      .filter(id => db.ingredients.some(i => i.id === id));
    const subFormulaIds = Array.from(document.querySelectorAll('#st-ing-chips [data-sub-id]'))
      .map(el => el.getAttribute('data-sub-id'))
      .filter(id => db.formulations.some(g => g.id === id));
    const equipmentList = _readStepEquipment();
    // Keep the legacy single fields populated (joined names + first linked id)
    // so the print/summary table and any older readers still work.
    const equipment = equipmentList.map(e => e.name).join(', ');
    const equipmentId = (equipmentList.find(e => e.equipmentId) || {}).equipmentId || '';
    const entry = { description: desc, duration: nv('st-dur'), temperature: nv('st-temp'), equipment, equipmentId, equipmentList, rpm: nv('st-rpm'), notes: v('st-notes'), ingredientIds, subFormulaIds };
    const steps = [...(f.steps || [])];
    if (rowIdx != null) steps[rowIdx] = entry; else steps.push(entry);
    updateFormulation(fId, { steps });
    renderFormulationDetail(fId);
    switchFormTab('steps');
  });
  // The hint ships hidden and is driven by _stepPickerHintSync; run it once now
  // that showModal has put the markup in the DOM, so an empty picker explains
  // itself on open rather than only after the first add/remove.
  _stepPickerHintSync();
}

// Step ref picker: builds option groups for ingredients + sub-formulas,
// excluding any already chosen. Values are prefixed "ing:" or "sub:" so
// the save handler knows which bucket to write into.
//
// Members of the parent formula's composition are surfaced first under
// "In this composition" — most step references hit a recipe ingredient,
// so they should be one click away. Anything else (catalysts, pH
// adjusters, solvents that don't end up in the final product) appears
// below under "Other …".
function _stepIngredientOptions(excludeIngIds, excludeSubIds, parentFormulaId) {
  const exIng = new Set(excludeIngIds || []);
  const exSub = new Set(excludeSubIds || []);
  const parent = parentFormulaId ? db.formulations.find(f => f.id === parentFormulaId) : null;
  const compIngIds = new Set();
  const compSubIds = new Set();
  for (const c of (parent?.composition || [])) {
    if (c.ingredientId)  compIngIds.add(c.ingredientId);
    if (c.formulationId) compSubIds.add(c.formulationId);
  }
  const byName = (a, b) => (a.name || '').localeCompare(b.name || '');
  const ingsInComp = [], ingsOther = [];
  db.ingredients.forEach(i => {
    if (exIng.has(i.id)) return;
    (compIngIds.has(i.id) ? ingsInComp : ingsOther).push(i);
  });
  ingsInComp.sort(byName); ingsOther.sort(byName);
  const subsInComp = [], subsOther = [];
  db.formulations.forEach(g => {
    if (g.id === parentFormulaId) return;   // never list the parent itself
    if (exSub.has(g.id)) return;
    (compSubIds.has(g.id) ? subsInComp : subsOther).push(g);
  });
  subsInComp.sort(byName); subsOther.sort(byName);
  const ingOpt = i => `<option value="ing:${i.id}">${esc(i.name)}${i.cas ? ' — ' + esc(i.cas) : ''}</option>`;
  const subOpt = g => `<option value="sub:${g.id}"><span class="fl-tri fl-tri-down"></span> ${esc(g.name || g.uid || '—')}</option>`;
  let html = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.c38b2d7f96", { defaultValue: "<option value=\"\">— Select ingredient or sub-formula —</option>" }) : (`<option value="">— Select ingredient or sub-formula —</option>`));
  if (ingsInComp.length) html += `<optgroup label="In this composition — Ingredients">${ingsInComp.map(ingOpt).join('')}</optgroup>`;
  if (subsInComp.length) html += `<optgroup label="In this composition — Sub-formulas">${subsInComp.map(subOpt).join('')}</optgroup>`;
  if (ingsOther.length)  html += `<optgroup label="Other ingredients">${ingsOther.map(ingOpt).join('')}</optgroup>`;
  if (subsOther.length)  html += `<optgroup label="Other sub-formulas">${subsOther.map(subOpt).join('')}</optgroup>`;
  return html;
}

function _stepIngredientChipHtml(id) {
  const ing = db.ingredients.find(x => x.id === id);
  if (!ing) return '';
  return `<span class="step-ref-chip" data-ing-id="${id}" style="display:inline-flex;align-items:center;gap:6px;padding:3px 6px 3px 10px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:9999px;font-size:12px;color:var(--dk-blue-fg, #1e3a8a)">
    <span>${esc(ing.name)}</span>
    <button type="button" onclick="removeStepRef(this)" style="background:none;border:none;cursor:pointer;color:var(--dk-blue-fg, #1e3a8a);padding:0 2px;line-height:1" title="Remove"><span class="fl-cross" aria-hidden="true"></span></button>
  </span>`;
}

function _stepSubFormulaChipHtml(id) {
  const sub = db.formulations.find(g => g.id === id);
  if (!sub) return '';
  return `<span class="step-ref-chip" data-sub-id="${id}" style="display:inline-flex;align-items:center;gap:6px;padding:3px 6px 3px 10px;background:var(--dk-violet-bg, #f5f3ff);border:1px solid var(--dk-violet-line, #ddd6fe);border-radius:9999px;font-size:12px;color:var(--dk-violet-fg, #6d28d9);font-style:italic">
    <span><span class="fl-tri fl-tri-down"></span> ${esc(sub.name || sub.uid || '—')}</span>
    <button type="button" onclick="removeStepRef(this)" style="background:none;border:none;cursor:pointer;color:var(--dk-violet-fg, #6d28d9);padding:0 2px;line-height:1" title="Remove"><span class="fl-cross" aria-hidden="true"></span></button>
  </span>`;
}

function addStepIngredient() {
  const sel = document.getElementById('st-ing-picker');
  const raw = sel?.value;
  if (!raw) return;
  const chips = document.getElementById('st-ing-chips');
  if (!chips) return;
  const [kind, id] = raw.split(':');
  if (!id) return;
  const dupSel = kind === 'sub' ? `[data-sub-id="${id}"]` : `[data-ing-id="${id}"]`;
  if (chips.querySelector(dupSel)) return;
  chips.insertAdjacentHTML('beforeend', kind === 'sub' ? _stepSubFormulaChipHtml(id) : _stepIngredientChipHtml(id));
  _refreshStepPicker();
}

function removeStepRef(btn) {
  const chip = btn?.closest('.step-ref-chip');
  if (chip) chip.remove();
  _refreshStepPicker();
}

// Show the "nothing to add" hint exactly when the picker has nothing to offer.
// Derived from the picker's OWN options rather than a second predicate: the
// previous hint asked `db.formulations.length === 0`, but _stepIngredientOptions
// excludes the parent formula ("never list the parent itself") — and this modal
// is only reachable FROM a formula, so that could never be true and the hint
// never rendered. The case it should have covered is a first formula with an
// empty ingredient library: the dropdown opens with nothing in it and no
// explanation. Counting real options keeps this honest even as chips are added
// and removed, since already-picked entries are excluded too.
function _stepPickerHintSync() {
  const sel = document.getElementById('st-ing-picker');
  const hint = document.getElementById('st-ing-empty');
  if (!sel || !hint) return;
  const pickable = Array.from(sel.querySelectorAll('option')).filter(o => o.value).length;
  hint.style.display = pickable ? 'none' : '';
}

function _refreshStepPicker() {
  const chips = document.getElementById('st-ing-chips');
  const sel = document.getElementById('st-ing-picker');
  if (!chips || !sel) return;
  const ingIds = Array.from(chips.querySelectorAll('[data-ing-id]')).map(el => el.getAttribute('data-ing-id'));
  const subIds = Array.from(chips.querySelectorAll('[data-sub-id]')).map(el => el.getAttribute('data-sub-id'));
  sel.innerHTML = _stepIngredientOptions(ingIds, subIds, sel.dataset.parentFormulaId || null);
  // The rebuilt <select> falls back to the placeholder option; sync the
  // searchable trigger's label so it doesn't keep showing the just-added pick.
  const lbl = sel.parentElement?.querySelector('.ff-cell-trigger-label');
  if (lbl) lbl.textContent = (sel.options[sel.selectedIndex]?.textContent) || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.621dec2e1b", { defaultValue: "— Select ingredient or sub-formula —" }) : ('— Select ingredient or sub-formula —'));
  _stepPickerHintSync();
}

// ── Step equipment (multi-select) ──────────────────────────────────────────
// A step (and a Step Preset) can use several pieces of equipment. Picks land as
// chips in the target chip row (#st-eq-chips / #pt-eq-chips), which is the source
// of truth read at save time. The chips are fed by the rich equipment picker
// popover (eqOpenPicker) below. Legacy single `equipment` strings render as a
// chip too. The chip markup is shared; its remove button targets the chip only.
function _stepEquipmentChipHtml(name, equipmentId) {
  const nm = String(name || '').trim();
  if (!nm) return '';
  const e = equipmentId ? (db.equipment || []).find(x => x.id === equipmentId) : null;
  const glyph = (e && typeof equipmentCoverHtml === 'function')
    ? equipmentCoverHtml(e, 16, { radius: 3 })
    : '<span class="fl-gear" aria-hidden="true"></span>';
  return `<span class="step-ref-chip" data-eq-name="${esc(nm)}" data-eq-id="${esc(equipmentId || '')}" style="display:inline-flex;align-items:center;gap:6px;padding:3px 6px 3px 6px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--dk-line, #cbd5e1);border-radius:9999px;font-size:12px;color:var(--dk-text-2, #334155)">
    ${glyph}
    <span>${esc(nm)}</span>${(!e && equipmentId && typeof flTrashEntryFor === 'function' && flTrashEntryFor('equipment', equipmentId)) ? '<span style="color:var(--text-muted)" title="This equipment is in Trash; saving keeps the link, and restoring it reconnects this step">(in Trash)</span>' : ''}
    <button type="button" onclick="removeStepEquipment(this)" style="background:none;border:none;cursor:pointer;color:var(--dk-text-2, #334155);padding:0 2px;line-height:1" title="Remove"><span class="fl-cross" aria-hidden="true"></span></button>
  </span>`;
}

function removeStepEquipment(btn) {
  const chip = btn?.closest('.step-ref-chip');
  if (chip) chip.remove();
}

// Read ANY equipment chip row (by container id) into [{ name, equipmentId }].
// Shared by the Step modal, Step-Preset modal, and the Batch modals — all use
// the same .step-ref-chip markup + eqOpenPicker chip mode.
function _readEquipmentChips(chipsId) {
  const chips = document.getElementById(chipsId);
  if (!chips) return [];
  return Array.from(chips.querySelectorAll('.step-ref-chip')).map(c => ({
    name: c.getAttribute('data-eq-name') || '',
    equipmentId: c.getAttribute('data-eq-id') || '',
  })).filter(e => e.name);
}
// Read the chip row into [{ name, equipmentId }] at save time.
function _readStepEquipment() { return _readEquipmentChips('st-eq-chips'); }

// ── Rich equipment picker popover (shared: Step modal + Step-Preset modal) ───
// One searchable popover that mirrors the ingredient row picker: search bar,
// category filter chips, a recently-used section, and equipment rows showing the
// category-monogram/photo tile + name + category + status + meta. Clicking a row
// toggles it in/out of the target chip row. A non-matching search offers inline
// "create new equipment". The library is small, so the whole set renders.
// _eqPick holds the active picker config. Two modes:
//   chip mode     — { chipsId, chipFn }  picks toggle chips in a target row
//                   (Step + Step-Preset modals; chips are the save source).
//   callback mode — { onPick(equipment), isSelected(equipment) }  picks invoke a
//                   callback (Test Method instruments editor adds prefilled rows).
let _eqPick = null;
let _eqUsageCache = null;   // id → usage total, per picker-open (see _eqUsageOf)

function _eqRecents() {
  try { return JSON.parse(localStorage.getItem('formlab_eq_recents') || '[]'); } catch (_) { return []; }
}
function _eqPushRecent(id) {
  if (!id) return;
  let r = _eqRecents().filter(x => x !== id);
  r.unshift(id);
  try { localStorage.setItem('formlab_eq_recents', JSON.stringify(r.slice(0, 8))); } catch (_) {}
}

function _eqEnsurePicker() {
  let pop = document.getElementById('eq-multi-picker');
  if (pop) return pop;
  pop = document.createElement('div');
  pop.id = 'eq-multi-picker';
  pop.style.cssText = 'position:fixed;z-index:10000;width:420px;max-height:78vh;min-height:300px;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:8px;box-shadow:0 10px 32px rgba(15,23,42,0.18);display:none;flex-direction:column;overflow:hidden';
  pop.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.0a8679b9e5", { defaultValue: "<div style=\"padding:8px 10px;border-bottom:1px solid var(--border);background:var(--dk-subtle, #f8fafc);display:flex;align-items:center;gap:6px\"> <input id=\"eq-pick-search\" type=\"search\" placeholder=\"Search or type a new name…\" autocomplete=\"off\" style=\"flex:1;min-width:0;padding:6px 8px;border:1px solid var(--border);border-radius:10px;font-size:12px\" oninput=\"_eqPickerFilter(this.value)\" /> <button type=\"button\" onclick=\"_eqClosePicker()\" title=\"Done, your picks are already applied (Esc)\" aria-label=\"Done\" style=\"flex:0 0 auto;padding:5px 14px;border:1px solid var(--primary);background:var(--primary);color:#fff;border-radius:4px;font-size:12px;font-weight:600;line-height:1;cursor:pointer\">Done</button> </div> <div id=\"eq-pick-catwrap\" style=\"display:none;background:var(--dk-surface, #fff);border-bottom:1px solid var(--dk-line-soft, #f1f5f9);flex-shrink:0\"> <div id=\"eq-pick-cats\" style=\"padding:6px 10px 2px;display:flex;flex-wrap:wrap;gap:5px;overflow:hidden\"></div> <div id=\"eq-pick-cats-toggle\" style=\"display:none;padding:0 10px 5px\"></div> </div> <div id=\"eq-pick-list\" style=\"flex:1;overflow-y:auto;background:var(--dk-surface, #fff)\"></div>" }) : (`
    <div style="padding:8px 10px;border-bottom:1px solid var(--border);background:var(--dk-subtle, #f8fafc);display:flex;align-items:center;gap:6px">
      <input id="eq-pick-search" type="search" placeholder="Search or type a new name…" autocomplete="off"
             style="flex:1;min-width:0;padding:6px 8px;border:1px solid var(--border);border-radius:10px;font-size:12px"
             oninput="_eqPickerFilter(this.value)" />
      <button type="button" onclick="_eqClosePicker()" title="Done, your picks are already applied (Esc)" aria-label="Done"
              style="flex:0 0 auto;padding:5px 14px;border:1px solid var(--primary);background:var(--primary);color:#fff;border-radius:4px;font-size:12px;font-weight:600;line-height:1;cursor:pointer">Done</button>
    </div>
    <div id="eq-pick-catwrap" style="display:none;background:var(--dk-surface, #fff);border-bottom:1px solid var(--dk-line-soft, #f1f5f9);flex-shrink:0">
      <div id="eq-pick-cats" style="padding:6px 10px 2px;display:flex;flex-wrap:wrap;gap:5px;overflow:hidden"></div>
      <div id="eq-pick-cats-toggle" style="display:none;padding:0 10px 5px"></div>
    </div>
    <div id="eq-pick-list" style="flex:1;overflow-y:auto;background:var(--dk-surface, #fff)"></div>`));
  document.body.appendChild(pop);
  document.addEventListener('click', (e) => {
    if (pop.style.display !== 'flex') return;
    if (pop.contains(e.target)) return;
    if (e.target.closest('.eq-pick-trigger')) return;
    _eqClosePicker();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && pop.style.display === 'flex') _eqClosePicker();
  });
  return pop;
}

function eqOpenPicker(trigger, arg2, arg3) {
  const pop = _eqEnsurePicker();
  if (pop.style.display === 'flex' && _eqPick && _eqPick.trigger === trigger) { _eqClosePicker(); return; }
  // arg2 is either a chipsId string (chip mode) or a config object (callback mode).
  const cfg = (arg2 && typeof arg2 === 'object') ? arg2 : { chipsId: arg2, chipFn: arg3 };
  _eqPick = Object.assign({ trigger, query: '', cat: null }, cfg);
  _eqUsageCache = new Map();   // recompute usage fresh each open
  _eqPickerRender();
  const rect = trigger.getBoundingClientRect();
  const vw = window.innerWidth, vh = window.innerHeight, GAP = 6, MIN_H = 300, MAX_H = Math.floor(vh * 0.78);
  pop.style.display = 'flex';
  const spaceBelow = vh - rect.bottom - 8 - GAP, spaceAbove = rect.top - 8 - GAP;
  const useBelow = spaceBelow >= spaceAbove;
  pop.style.maxHeight = Math.max(MIN_H, Math.min(MAX_H, useBelow ? spaceBelow : spaceAbove)) + 'px';
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  let left = rect.left; if (left + pw > vw - 8) left = Math.max(8, vw - pw - 8);
  let top = useBelow ? (rect.bottom + GAP) : (rect.top - ph - GAP);
  if (top < 8) top = 8;
  if (top + ph > vh - 8) top = Math.max(8, vh - ph - 8);
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
  _eqApplyCatsCollapse();   // re-measure now that the popover is laid out (visible)
  const s = document.getElementById('eq-pick-search');
  if (s) { s.value = ''; setTimeout(() => s.focus(), 0); }
}

function _eqClosePicker() {
  const pop = document.getElementById('eq-multi-picker');
  if (pop) pop.style.display = 'none';
  _eqPick = null;
}

function _eqPickerFilter(q) { if (_eqPick) { _eqPick.query = q || ''; _eqPickerRender(); } }
function _eqPickerSetCat(cat) { if (_eqPick) { _eqPick.cat = (cat === '__all__') ? null : cat; _eqPickerRender(); } }

// Selected = already in the target chip row (chip mode) or per the caller's
// isSelected predicate (callback mode).
function _eqIsSelected(e) {
  if (!_eqPick || !e) return false;
  if (typeof _eqPick.isSelected === 'function') return !!_eqPick.isSelected(e);
  const chips = document.getElementById(_eqPick.chipsId);
  return !!(chips && chips.querySelector(`[data-eq-id="${e.id}"]`));
}

// Usage total ("used in N"), cached per picker-open so filtering doesn't rescan
// formulas/batches/panels on every keystroke.
function _eqUsageOf(e) {
  if (!e) return 0;
  if (!_eqUsageCache) _eqUsageCache = new Map();
  if (_eqUsageCache.has(e.id)) return _eqUsageCache.get(e.id);
  let n = 0;
  try { if (typeof _equipUsage === 'function' && typeof _equipUsageSummary === 'function') n = _equipUsageSummary(_equipUsage(e)).total; } catch (_) {}
  _eqUsageCache.set(e.id, n);
  return n;
}

const _eqRetired = (e) => /retire|out of service|decommiss/i.test(e && e.status || '');

function _eqPickerRowHtml(e, selected) {
  const tile = (typeof equipmentCoverHtml === 'function') ? equipmentCoverHtml(e, 30, { radius: 5 }) : '';
  const cat = e.category ? `<span style="font-size:9.5px;padding:0 6px;border-radius:9999px;background:var(--dk-indigo-bg, #eef2ff);color:var(--dk-indigo-fg, #4338ca);flex-shrink:0">${esc(e.category)}</span>` : '';
  const ret = _eqRetired(e) ? `<span style="font-size:9.5px;color:var(--dk-faint, #94a3b8);flex-shrink:0">${/out of service/i.test(e.status || '') ? 'out of service' : 'retired'}</span>` : '';
  const used = _eqUsageOf(e);
  const meta = [e.model, e.location, e.uid].filter(Boolean).map(esc).concat(used ? [`used in ${used}`] : []).join(' · ');
  // Native hover tooltip — surfaces details the row doesn't show (maker, serial,
  // notes) without a separate tooltip DOM.
  const hover = [e.manufacturer && ('Maker: ' + e.manufacturer), e.serial && ('S/N: ' + e.serial), e.notes].filter(Boolean).join('  ·  ');
  const check = selected ? '<span class="fl-check" aria-hidden="true" style="color:var(--dk-blue-fg, #2563eb)"></span>' : '';
  return `<div class="eq-pick-row" data-eq-id="${esc(e.id)}" onclick="_eqPickerChoose('${escJsAttr(e.id)}')" title="${esc(hover)}"
       style="display:flex;align-items:center;gap:10px;padding:7px 10px;border-bottom:1px solid var(--dk-line-soft, #f1f5f9);cursor:pointer;${selected ? 'background:var(--dk-sky-bg, #f0f9ff);' : ''}${_eqRetired(e) ? 'opacity:.6;' : ''}">
      ${tile}
      <span style="flex:1;min-width:0">
        <span style="display:flex;align-items:center;gap:6px">
          <span style="font-size:12.5px;font-weight:500;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(e.name || '(unnamed)')}</span>${cat}${ret}
        </span>
        ${meta ? `<span style="display:block;font-size:11px;color:var(--text-muted);margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${meta}</span>` : ''}
      </span>
      <span style="flex-shrink:0;width:18px;text-align:center">${check}</span>
    </div>`;
}

function _eqPickerRender() {
  if (!_eqPick) return;
  const listEl = document.getElementById('eq-pick-list');
  const catsEl = document.getElementById('eq-pick-cats');
  if (!listEl) return;
  const q = (_eqPick.query || '').trim().toLowerCase();
  const all = (db.equipment || []).slice();

  const counts = new Map();
  all.forEach(e => { const c = (e.category || '').trim(); if (c) counts.set(c, (counts.get(c) || 0) + 1); });
  const cats = Array.from(counts.keys()).sort();
  const catChip = (label, val, on, n) => `<button type="button" onclick="_eqPickerSetCat('${escJsAttr(val)}')" style="font-size:11px;padding:2px 9px;border-radius:9999px;border:1px solid ${on ? '#bfdbfe' : '#e2e8f0'};background:${on ? 'var(--dk-blue-bg2, #dbeafe)' : 'var(--dk-surface, #fff)'};color:${on ? 'var(--dk-blue-fg, #1e40af)' : 'var(--dk-text-3, #475569)'};cursor:pointer">${esc(label)}${n != null ? ' ' + n : ''}</button>`;
  if (catsEl) {
    catsEl.innerHTML = catChip('All', '__all__', _eqPick.cat == null, all.length) + cats.map(c => catChip(c, c, _eqPick.cat === c, counts.get(c))).join('');
    const wrap = document.getElementById('eq-pick-catwrap');
    if (wrap) wrap.style.display = cats.length ? '' : 'none';
  }

  let rows = all;
  if (_eqPick.cat) rows = rows.filter(e => (e.category || '') === _eqPick.cat);
  if (q) rows = rows.filter(e => [e.name, e.model, e.serial, e.location, e.category, e.manufacturer].some(v => String(v || '').toLowerCase().includes(q)));
  rows.sort((a, b) => (_eqRetired(a) - _eqRetired(b)) || (a.name || '').localeCompare(b.name || ''));

  let recentsHtml = '';
  if (!q && !_eqPick.cat) {
    const rec = _eqRecents().map(id => all.find(e => e.id === id)).filter(Boolean).slice(0, 4);
    if (rec.length) recentsHtml = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.a000888777", { defaultValue: "<div style=\"padding:5px 10px;background:var(--dk-subtle, #f8fafc);font-size:9.5px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;color:var(--text-muted)\">Recently used</div>{{p0}}", p0: rec.map(e => _eqPickerRowHtml(e, _eqIsSelected(e))).join('') }) : (`<div style="padding:5px 10px;background:var(--dk-subtle, #f8fafc);font-size:9.5px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;color:var(--text-muted)">Recently used</div>` + rec.map(e => _eqPickerRowHtml(e, _eqIsSelected(e))).join('')));
  }

  const exact = q && all.some(e => (e.name || '').trim().toLowerCase() === q);
  const createRow = (q && !exact) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.d3624413c5", { defaultValue: "<div onclick=\"_eqPickerCreateNew()\" style=\"display:flex;align-items:center;gap:10px;padding:8px 10px;cursor:pointer;background:var(--dk-blue-bg, #eff6ff);border-bottom:1px solid var(--dk-line-soft, #f1f5f9)\"> <span style=\"width:30px;height:30px;border-radius:5px;border:1px dashed var(--dk-blue-line, #93c5fd);display:inline-flex;align-items:center;justify-content:center;color:var(--dk-blue-fg, #2563eb);flex-shrink:0;font-size:17px;line-height:1\">+</span> <span style=\"font-size:12.5px;color:var(--dk-blue-fg, #1e40af)\">Add “<strong>{{p0}}</strong>” as new equipment</span> </div>", p0: esc(_eqPick.query.trim()) }) : (`<div onclick="_eqPickerCreateNew()" style="display:flex;align-items:center;gap:10px;padding:8px 10px;cursor:pointer;background:var(--dk-blue-bg, #eff6ff);border-bottom:1px solid var(--dk-line-soft, #f1f5f9)">
      <span style="width:30px;height:30px;border-radius:5px;border:1px dashed var(--dk-blue-line, #93c5fd);display:inline-flex;align-items:center;justify-content:center;color:var(--dk-blue-fg, #2563eb);flex-shrink:0;font-size:17px;line-height:1">+</span>
      <span style="font-size:12.5px;color:var(--dk-blue-fg, #1e40af)">Add “<strong>${esc(_eqPick.query.trim())}</strong>” as new equipment</span>
    </div>`)) : '';

  const header = rows.length ? `<div style="padding:5px 10px;background:var(--dk-subtle, #f8fafc);font-size:9.5px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;color:var(--text-muted)">${esc(_eqPick.cat || (q ? 'Matches' : 'All equipment'))}</div>` : '';
  const body = rows.length
    ? rows.map(e => _eqPickerRowHtml(e, _eqIsSelected(e))).join('')
    : (q ? '' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.var.e7e49ca3be", { defaultValue: "<div style=\"padding:18px 12px;text-align:center;color:var(--text-muted);font-size:12px\">No equipment in your library yet.<br>Type a name above to add one.</div>" }) : (`<div style="padding:18px 12px;text-align:center;color:var(--text-muted);font-size:12px">No equipment in your library yet.<br>Type a name above to add one.</div>`)));
  listEl.innerHTML = recentsHtml + createRow + header + body;
  _eqApplyCatsCollapse();
}

// Collapse a wrapping chip row to one row by default, with a "Show all / fewer"
// toggle that appears ONLY when the chips actually overflow — so a long filter
// row doesn't steal the popover's list space. Shared (see _eqApplyCatsCollapse,
// _fmApplyFnChipsCollapse). Measurement needs the row to be laid out + visible.
function _chipRowCollapse(chipsEl, toggleEl, expanded, onToggleCall) {
  if (!chipsEl || !toggleEl) return;
  chipsEl.style.maxHeight = expanded ? '116px' : '30px';
  chipsEl.style.overflowY = expanded ? 'auto' : 'hidden';
  const overflowing = chipsEl.scrollHeight > chipsEl.clientHeight + 2;
  if (chipsEl.offsetParent !== null && (expanded || overflowing)) {
    toggleEl.style.display = 'block';
    toggleEl.innerHTML = `<button type="button" onclick="${onToggleCall}" style="background:none;border:none;color:var(--dk-blue-fg, #2563eb);font-size:11px;cursor:pointer;padding:3px 0;font-weight:500">${expanded ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.e73dd883af", { defaultValue: "▴ Show fewer" }) : ('▴ Show fewer')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.html.template.033f29bdbf", { defaultValue: "▾ Show all filters" }) : ('▾ Show all filters'))}</button>`;
  } else {
    toggleEl.style.display = 'none';
  }
}

function _eqApplyCatsCollapse() {
  _chipRowCollapse(document.getElementById('eq-pick-cats'), document.getElementById('eq-pick-cats-toggle'),
    !!(_eqPick && _eqPick.catsExpanded), '_eqToggleCats()');
}
function _eqToggleCats() { if (_eqPick) { _eqPick.catsExpanded = !_eqPick.catsExpanded; _eqApplyCatsCollapse(); } }

function _eqPickerChoose(id) {
  if (!_eqPick) return;
  const e = (db.equipment || []).find(x => x.id === id);
  if (!e) return;
  if (typeof _eqPick.onPick === 'function') {
    // Single-select mode (e.g. Test Method equipment field): pick + close.
    if (_eqPick.single) { _eqPick.onPick(e); _eqPushRecent(id); _eqClosePicker(); return; }
    // Multi callback mode (e.g. Test Method instruments rows): add-only —
    // picking an already-added item is a no-op so a typed role/notes row
    // isn't clobbered.
    if (!_eqIsSelected(e)) { _eqPick.onPick(e); _eqPushRecent(id); }
  } else {
    const chips = document.getElementById(_eqPick.chipsId);
    if (!chips) return;
    const existing = chips.querySelector(`[data-eq-id="${id}"]`);
    if (existing) existing.remove();
    else if (typeof _eqPick.chipFn === 'function') { chips.insertAdjacentHTML('beforeend', _eqPick.chipFn(e.name, e.id)); _eqPushRecent(id); }
  }
  _eqPickerRender();
}

function _eqPickerCreateNew() {
  if (!_eqPick) return;
  const name = (_eqPick.query || '').trim();
  if (!name || typeof createEquipment !== 'function') return;
  let e = (db.equipment || []).find(x => (x.name || '').trim().toLowerCase() === name.toLowerCase());
  if (!e) { e = createEquipment({ name }); if (e && typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.1b6dff5b57", { defaultValue: "Added “{{p0}}” to your Equipment library.", p0: e.name }) : (`Added “${e.name}” to your Equipment library.`))); }
  if (!e) return;
  if (typeof _eqPick.onPick === 'function') {
    if (_eqPick.single) { _eqPick.onPick(e); _eqPushRecent(e.id); _eqClosePicker(); return; }
    if (!_eqIsSelected(e)) _eqPick.onPick(e);
  } else {
    const chips = document.getElementById(_eqPick.chipsId);
    if (chips && !chips.querySelector(`[data-eq-id="${e.id}"]`) && typeof _eqPick.chipFn === 'function') {
      chips.insertAdjacentHTML('beforeend', _eqPick.chipFn(e.name, e.id));
    }
  }
  _eqPushRecent(e.id);
  _eqPick.query = '';
  const s = document.getElementById('eq-pick-search');
  if (s) { s.value = ''; s.focus(); }
  _eqPickerRender();
}

// Display-time: render a step's equipment (new multi list, or the legacy
// single string) as comma-separated equipment refs (linked when in library).
function _stepEquipmentRefsHtml(s) {
  const list = (Array.isArray(s?.equipmentList) && s.equipmentList.length)
    ? s.equipmentList
    : (s?.equipment ? [{ name: s.equipment, equipmentId: s.equipmentId || '' }] : []);
  if (!list.length) return '';
  return list
    .filter(e => e && e.name)
    .map(e => (typeof equipmentRefHtml === 'function') ? equipmentRefHtml(e.name, e.equipmentId) : `⚙︎ ${esc(e.name)}`)
    .join(', ');
}

function deleteStep(fId, idx) {
  const f = getFormulation(fId);
  const step = (f?.steps || [])[idx];
  if (!step) return;
  const desc = (step.description || '').slice(0, 60);
  confirmDataAction({
    title: 'Remove step',
    message: `Remove step ${idx + 1}${desc ? `: "${esc(desc)}${(step.description || '').length > 60 ? '…' : ''}"` : ''}?`,
    confirmLabel: 'Remove',
    danger: true,
    onConfirm: () => {
      const steps = [...(f.steps || [])];
      steps.splice(idx, 1);
      updateFormulation(fId, { steps });
      renderFormulationDetail(fId);
      switchFormTab('steps');
    }
  });
}

// Drag-and-drop reorder: move a step from one index to another and persist.
function moveStepByDrag(fId, fromIdx, toIdx) {
  if (fromIdx === toIdx) return;
  const f = getFormulation(fId);
  if (!f) return;
  const steps = [...(f.steps || [])];
  if (fromIdx < 0 || fromIdx >= steps.length || toIdx < 0 || toIdx > steps.length) return;
  const [moved] = steps.splice(fromIdx, 1);
  // Adjust target index if removing the earlier element shifted indices
  const insertAt = fromIdx < toIdx ? toIdx - 1 : toIdx;
  steps.splice(insertAt, 0, moved);
  updateFormulation(fId, { steps });
  renderFormulationDetail(fId);
  switchFormTab('steps');
}

// Reorder composition rows after a drag-drop. allRows is the live NodeList of
// tr[data-comp-orig-idx] elements captured from the DOM at drop-time — it
// reflects the current VISUAL order (which may differ from the stored order
// when a column sort is active). We adopt that visual order as the new
// canonical order, then clear any composition sort so the user's manual
// arrangement is what they see next.
function moveCompRowByDrag(fId, fromOrigIdx, toOrigIdx, above, allRows) {
  const f = getFormulation(fId);
  if (!f) return;
  const comp = f.composition || [];
  if (comp.length < 2) return;
  // Build current visual order from the DOM snapshot.
  const order = allRows.map(r => parseInt(r.dataset.compOrigIdx, 10));
  // Remove the dragged item from its current visual position.
  const srcPos = order.indexOf(fromOrigIdx);
  if (srcPos === -1) return;
  order.splice(srcPos, 1);
  // Determine insertion point.
  let insertAt;
  if (toOrigIdx == null) {
    insertAt = order.length;           // dropped on empty space <span class="fl-ar fl-ar-e"></span> append
  } else {
    const tgtPos = order.indexOf(toOrigIdx);
    insertAt = tgtPos === -1 ? order.length : (above ? tgtPos : tgtPos + 1);
  }
  order.splice(insertAt, 0, fromOrigIdx);
  // Guard: no-op if nothing actually moved.
  if (order.every((v, i) => v === allRows.map(r => parseInt(r.dataset.compOrigIdx, 10))[i])) return;
  // Reconstruct composition in the new order.
  const newComp = order.map(idx => comp[idx]).filter(Boolean);
  if (newComp.length !== comp.length) return; // safety: never truncate
  // Clear composition column sort so manual order is preserved on re-render.
  if (typeof clearSort === 'function') clearSort('composition');
  const _prevComp = JSON.parse(JSON.stringify(comp));
  updateFormulation(fId, { composition: newComp });
  renderFormulationDetail(fId);
  switchFormTab('composition');
  _fmCompUndoToast(fId, _prevComp, 'Reordered the composition');
}

// Composition-tab edits save at once (each is a new version), so their undo is
// an action on the "saved" notice (build 31r): Undo puts the previous
// composition back AS A NEW VERSION (history stays truthful) and offers Redo.
// Guarded: if the composition changed again since (another edit, a sync), Undo
// would silently drop that change, so it refuses and points at Version history.
function _fmCompRowName(row) {
  if (!row) return 'a row';
  if (row.formulationId) { const g = db.formulations.find(x => x.id === row.formulationId); return g ? (g.name || g.uid) : 'a sub-formula'; }
  const i = db.ingredients.find(x => x.id === row.ingredientId);
  return i ? (i.name || i.uid) : 'a row';
}
// The toast after an inline composition change. A new change is recorded in
// the table's undo history (11y); the toast's Undo / Redo step that history, so
// the toast and the ↶ ↷ buttons in the Composition Table header are one thing.
// One at a time: an older toast's Undo would step back a different change by now.
let _fmCompToastEl = null;
function _fmCompUndoToast(fId, prevComp, msg, action) {
  if (!action) _fmInlineHistRecord(fId, prevComp, msg);
  action = action || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.8c68fb32e3", { defaultValue: "Undo" }) : ('Undo'));
  const f = db.formulations.find(x => x.id === fId);
  if (!f || typeof toast !== 'function') return;
  try { if (_fmCompToastEl && _fmCompToastEl.isConnected) _fmCompToastEl.querySelector('.toast-close')?.click(); } catch (_) {}
  const el = toast('✓ ' + msg, 'success', { duration: 12000 });
  _fmCompToastEl = el || null;
  if (!el || typeof document === 'undefined') return;
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'toast-action'; btn.textContent = action;
  btn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const x = el.querySelector('.toast-close'); if (x) x.click();
    if (action === 'Undo') fmInlineUndo(fId); else fmInlineRedo(fId);
  });
  el.insertBefore(btn, el.querySelector('.toast-close') || null);
}

// ---- Undo / redo for the inline composition table (build 11y) -------------
// Every change made on the formula page itself (Add / Edit row, Remove, drag to
// reorder, a row note) is a step; ↶ ↷ in the Composition Table header (and ⌘Z /
// ⇧⌘Z there) walk them for as long as you're in this session, after the 12 s
// toast has gone. Each undo or redo is a normal save, so it is also a version
// in Version history. A step undoes only onto the composition it left: if the
// table changed some other way since (a teammate, the Edit Formula form), the
// history starts over from what is there now rather than discard that change.
const _fmInlineHist = {};   // fId → { stack: [{ json, label }], idx }
const _FM_INLINE_HIST_MAX = 50;
function _fmInlineHistRecord(fId, prevComp, label) {
  const f = (db.formulations || []).find(x => x.id === fId);
  if (!f) return;
  const cur = JSON.stringify(f.composition || []), prev = JSON.stringify(prevComp || []);
  if (cur === prev) return;
  let h = _fmInlineHist[fId];
  if (!h || !h.stack[h.idx] || h.stack[h.idx].json !== prev) h = _fmInlineHist[fId] = { stack: [{ json: prev, label: '' }], idx: 0 };
  h.stack = h.stack.slice(0, h.idx + 1);
  h.stack.push({ json: cur, label: label || 'Change' });
  if (h.stack.length > _FM_INLINE_HIST_MAX + 1) h.stack.shift();
  h.idx = h.stack.length - 1;
  _fmInlineHistButtons(fId);
}
// Still on the composition the history last left? Otherwise start over from now.
function _fmInlineHistCurrent(fId) {
  const h = _fmInlineHist[fId];
  const f = (db.formulations || []).find(x => x.id === fId);
  if (!h || !f) return null;
  const cur = JSON.stringify(f.composition || []);
  if (h.stack[h.idx] && h.stack[h.idx].json === cur) return h;
  _fmInlineHist[fId] = { stack: [{ json: cur, label: '' }], idx: 0 };
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.message.toast.a01403a42a", { defaultValue: "The composition changed since (another edit, or a teammate), so the undo history starts over here. Version history has everything before." }) : ('The composition changed since (another edit, or a teammate), so the undo history starts over here. Version history has everything before.')), 'error');
  _fmInlineHistButtons(fId);
  return null;
}
function _fmInlineHistApply(fId, json, note) {
  const sc = document.getElementById('content'), top = sc ? sc.scrollTop : 0;
  updateFormulation(fId, { composition: JSON.parse(json), versionNote: note });
  renderFormulationDetail(fId);
  if (typeof switchFormTab === 'function') switchFormTab('composition');
  if (sc) sc.scrollTop = top;   // stay where you were in the table
  _fmInlineHistButtons(fId);
}
function fmInlineUndo(fId) {
  const h = _fmInlineHistCurrent(fId);
  if (!h || h.idx <= 0) return;
  const label = h.stack[h.idx].label;
  h.idx--;
  _fmInlineHistApply(fId, h.stack[h.idx].json, `Undo: ${label}`);
  _fmCompUndoToast(fId, null, `Undone: ${label}`, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.ui.call.8893967000", { defaultValue: "Redo" }) : ('Redo')));
}
function fmInlineRedo(fId) {
  const h = _fmInlineHistCurrent(fId);
  if (!h || h.idx >= h.stack.length - 1) return;
  h.idx++;
  const label = h.stack[h.idx].label;
  _fmInlineHistApply(fId, h.stack[h.idx].json, `Redo: ${label}`);
  _fmCompUndoToast(fId, null, `Redone: ${label}`, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.formulations.text.assigned.8c68fb32e3", { defaultValue: "Undo" }) : ('Undo')));
}
function _fmInlineCan(fId, dir) {
  const h = _fmInlineHist[fId];
  if (!h) return false;
  return dir === 'undo' ? h.idx > 0 : h.idx < h.stack.length - 1;
}
function _fmInlineHistTip(fId, dir) {
  const h = _fmInlineHist[fId];
  if (!_fmInlineCan(fId, dir)) return dir === 'undo' ? 'Undo (⌘Z): nothing to undo yet' : 'Redo (⇧⌘Z)';
  return dir === 'undo' ? `Undo: ${h.stack[h.idx].label} (⌘Z)` : `Redo: ${h.stack[h.idx + 1].label} (⇧⌘Z)`;
}
function _fmInlineHistButtonsHtml(fId) {
  const q = `'${escJsAttr(fId)}'`;
  return `<span class="fl-undo-group" id="fc-undo-group" data-fid="${esc(fId)}" role="group" aria-label="Undo / redo">
    <button type="button" id="fc-undo" onclick="fmInlineUndo(${q})"${_fmInlineCan(fId, 'undo') ? '' : ' disabled'} data-tip="${esc(_fmInlineHistTip(fId, 'undo'))}" aria-label="Undo"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3.5 2.5 6.5l3 3"/><path d="M3 6.5h6.75a3.75 3.75 0 0 1 0 7.5H7.5"/></svg></button>
    <button type="button" id="fc-redo" onclick="fmInlineRedo(${q})"${_fmInlineCan(fId, 'redo') ? '' : ' disabled'} data-tip="${esc(_fmInlineHistTip(fId, 'redo'))}" aria-label="Redo"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 3.5l3 3-3 3"/><path d="M13 6.5H6.25a3.75 3.75 0 0 0 0 7.5H8.5"/></svg></button>
  </span>`;
}
// A change that doesn't redraw the page (a note) still updates the buttons.
function _fmInlineHistButtons(fId) {
  const g = typeof document !== 'undefined' && document.getElementById('fc-undo-group');
  if (!g || g.dataset.fid !== fId) return;
  g.outerHTML = _fmInlineHistButtonsHtml(fId);
}
if (typeof document !== 'undefined') {
  // ⌘Z / ⇧⌘Z on the formula page's Composition tab (no form open, not typing).
  document.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || document.getElementById('modal-backdrop')) return;
    const g = document.getElementById('fc-undo-group');
    if (!g || !g.offsetParent) return;
    const k = (e.key || '').toLowerCase();
    const redo = (k === 'z' && e.shiftKey) || (k === 'y' && !e.metaKey);
    if (k !== 'z' && !redo) return;
    const t = e.target, tag = (t && t.tagName) || '';
    if (tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && !/^(checkbox|radio|button)$/i.test(t.type || '')) || (t && t.isContentEditable)) return;
    e.preventDefault();
    if (redo) fmInlineRedo(g.dataset.fid); else fmInlineUndo(g.dataset.fid);
  });
}
