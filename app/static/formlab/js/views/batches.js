// ============================================================
// BATCHES
// ============================================================
let _batchViewMode = lsNormalizeViewMode(localStorage.getItem('formlab_batch_view_mode'), 'table');
let _batchGroupField = localStorage.getItem('formlab_batch_group_field') || 'status';
let _batchGroupColumnSort = localStorage.getItem('formlab_batch_group_col_sort') || 'auto';
registerViewPrefRehydrator(function () {   // Pro cross-device view-pref sync
  _batchViewMode = lsNormalizeViewMode(localStorage.getItem('formlab_batch_view_mode'), 'table');
  _batchGroupField = localStorage.getItem('formlab_batch_group_field') || 'status';
  _batchGroupColumnSort = localStorage.getItem('formlab_batch_group_col_sort') || 'auto';
});
let _batchSearchQuery = '';
let _batchFilterRowVisible = false;
const _batchFilters = { status: new Set(), formulationId: new Set(), preparedBy: new Set(), stock: new Set() };   // stock: 'owed' (23i), 'hold' (28 Nov)
// Multi-select selection shared across Table / Cards / Group (mirrors Formulas'
// _fCompareIds). The registered hooks keep it in sync with whichever region's
// checkboxes changed, so a selection survives the view-mode toggle and filtering;
// the two renderers reflect it via each row/card checkbox's `checked` state.
let _batchSelectedIds = [];
function _batchBulkRegion() { return _batchViewMode === 'table' ? 'batch-tbody' : 'batch-visual-region'; }
registerBulkSelHook('batch-tbody',         ids => { _batchSelectedIds = ids.slice(); });
registerBulkSelHook('batch-visual-region', ids => { _batchSelectedIds = ids.slice(); });
// One bulk bar per region (table vs cards/group). Actions resolve the active
// region so the same buttons work in every view. Delete is intentionally omitted
// (batches are deleted individually / via detail), matching the prior bar.
function _batchBulkBarHtml(regionId) {
  return _bulkBarHtml(regionId, null,
    `<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="batchCompareSelection('${regionId}')" title="Compare the selected batches side by side — actual composition, yield, cost and deviations. Best for reproducibility (2+ runs of the same formula)."><span class="fl-compare" aria-hidden="true"></span> Compare</button>`
    + `<button class="btn btn-secondary btn-sm" onclick="bulkSetBatchesStatus('${regionId}')" title="Set the same status on every selected batch">⇲ Set Status</button>`
    + bulkMoreMenuHtml([
      { icon: '<span class="fl-ar fl-ar-ne" aria-hidden="true"></span>', label: 'Send to DOE', onclick: `asmSendSelectionToDoe('batch', getBulkSelected('${regionId}'))` },
      { icon: (typeof ICON !== 'undefined' ? ICON.barcode : ''), label: 'Print labels', onclick: `openLabelPrintModal('batch', getBulkSelected('${regionId}'))` },
      { icon: '↓', label: 'Take stock…', onclick: `batchTakeOwedStock(getBulkSelected('${regionId}'), () => { if (currentView === 'batches') renderBatches(); })` },
    ]));
}
const _BATCH_GROUP_OPTIONS = [
  { value: 'status',          label: 'Status' },
  { value: 'formulationName', label: 'Formula' },
  { value: 'preparedBy',      label: 'Prepared By' },
  { value: 'projectName',     label: 'Project' },
];
const _BATCH_STATUSES = ['Planned','In Progress','Completed','Failed','Cancelled'];
const _BATCH_FILTER_LS_KEY = 'formlab_batch_filter_v1';

(function _loadBatchFiltersFromLS() {
  try {
    const raw = localStorage.getItem(_BATCH_FILTER_LS_KEY);
    if (!raw) return;
    const s = JSON.parse(raw) || {};
    ['status','formulationId','preparedBy','stock'].forEach(k => {
      if (Array.isArray(s[k])) _batchFilters[k] = new Set(s[k]);
    });
    _batchFilterRowVisible = !!s.rowVisible;
  } catch {}
})();

function _persistBatchFilters() {
  try {
    localStorage.setItem(_BATCH_FILTER_LS_KEY, JSON.stringify({
      status:        [..._batchFilters.status],
      formulationId: [..._batchFilters.formulationId],
      preparedBy:    [..._batchFilters.preparedBy],
      stock:         [..._batchFilters.stock],
      rowVisible:    _batchFilterRowVisible,
    }));
  } catch {}
}

function _batchActiveFilterCount() {
  return _batchFilters.status.size + _batchFilters.formulationId.size + _batchFilters.preparedBy.size + _batchFilters.stock.size;
}

function _batchChipsHtml(field, values, labelFn) {
  if (!values.length) return `<span style="color:var(--dk-faint, #94a3b8);font-size:12px;font-style:italic">none</span>`;
  return values.map(v => {
    const on = _batchFilters[field].has(v);
    const safe = escJsAttr(v);
    return `<button class="ing-filter-chip${on ? ' on' : ''}" onclick="toggleBatchFilter('${field}','${safe}')">${esc(labelFn ? labelFn(v) : String(v))}</button>`;
  }).join('');
}

function _batchFilterRowHtml() {
  const formulationLabel = id => db.formulations.find(f => f.id === id)?.name || id;
  // Chips carry a formula NAME, so they sort by that. The set of ids is in
  // record order, which reads as no order at all past a handful of formulas.
  const usedFormulationIds = flSortByLabel([...new Set(db.batches.map(b => b.formulationId).filter(Boolean))], formulationLabel);
  const preparedByVals = [...new Set(db.batches.map(b => b.preparedBy).filter(Boolean))].sort();
  return `<div class="ing-filter-row" id="batch-filter-row" style="${_batchFilterRowVisible ? '' : 'display:none'}">${flFilterRowCloseHtml('toggleBatchFilterRow()')}
    <div class="ing-filter-group"><span class="ing-filter-label">Status</span><div class="ing-filter-chips">${_batchChipsHtml('status', _BATCH_STATUSES)}</div></div>
    <div class="ing-filter-group"><span class="ing-filter-label">Formula</span><div class="ing-filter-chips">${_batchChipsHtml('formulationId', usedFormulationIds, formulationLabel)}</div></div>
    <div class="ing-filter-group"><span class="ing-filter-label">Prepared By</span><div class="ing-filter-chips">${_batchChipsHtml('preparedBy', preparedByVals)}</div></div>
    ${typeof batchOwesStock === 'function' && typeof _inventoryFeatureOn === 'function' && _inventoryFeatureOn() ? (() => {
      // Started batches whose stock was declined and is still owed (23i).
      // On hold (28 Nov): batches with a hold standing, shipped out or not.
      const n = db.batches.filter(b => !b._trashed && batchOwesStock(b)).length;
      const nHold = typeof flBatchOnHold === 'function' ? db.batches.filter(b => !b._trashed && flBatchOnHold(b)).length : 0;
      return `<div class="ing-filter-group"><span class="ing-filter-label">Stock</span><div class="ing-filter-chips">${_batchChipsHtml('stock', ['owed', 'hold'], v => v === 'hold' ? `On hold${nHold ? ' · ' + nHold : ''}` : `Not taken yet${n ? ' · ' + n : ''}`)}</div></div>`;
    })() : ''}
    <div class="ing-filter-group" style="margin-left:auto"><button class="btn btn-secondary btn-sm" onclick="clearBatchFilters()">× Clear all</button></div>
  </div>`;
}

function toggleBatchFilterRow() {
  _batchFilterRowVisible = !_batchFilterRowVisible;
  const row = document.getElementById('batch-filter-row');
  if (row) { if (typeof flFilterRowShow === 'function') flFilterRowShow(row, _batchFilterRowVisible); else row.style.display = _batchFilterRowVisible ? '' : 'none'; }
  _updateBatchFilterBadge();
  _persistBatchFilters();
}

function toggleBatchFilter(field, value) {
  const set = _batchFilters[field];
  if (!set) return;
  if (set.has(value)) set.delete(value);
  else set.add(value);
  const wrap = document.getElementById('batch-filter-row');
  if (wrap) wrap.outerHTML = _batchFilterRowHtml();
  filterBatches();
}

// Open Batches showing only the started batches that still owe their stock (Needs Attention).
function batchOpenOwedList() {
  _batchFilters.status.clear(); _batchFilters.formulationId.clear(); _batchFilters.preparedBy.clear();
  _batchFilters.stock = new Set(['owed']);
  _batchFilterRowVisible = true;
  _persistBatchFilters();
  navigate('batches');
}

function clearBatchFilters() {
  _batchFilters.status.clear();
  _batchFilters.formulationId.clear();
  _batchFilters.preparedBy.clear();
  _batchFilters.stock.clear();
  const wrap = document.getElementById('batch-filter-row');
  if (wrap) wrap.outerHTML = _batchFilterRowHtml();
  filterBatches();
}

function _updateBatchFilterBadge() {
  const btn = document.getElementById('batch-filter-toggle');
  if (!btn) return;
  _applyFilterToggleVisualState(btn, _batchFilterRowVisible, _batchActiveFilterCount(), true);
}

function setBatchViewMode(mode) {
  const next = (mode === 'cards' || mode === 'group') ? mode : 'table';
  if (next === _batchViewMode) return;
  // In place, like Test Reports and Projects (Jun, 30 Oct): a view change is a preference, not a page, so it adds
  // no history entry and Back can't replay an old one.
  _batchViewMode = next;
  saveViewPref('formlab_batch_view_mode', next);
  renderBatches();
}
function setBatchGroupField(field) {
  _batchGroupField = field;
  saveViewPref('formlab_batch_group_field', field);
  filterBatches();
}
function setBatchGroupColumnSort(mode) {
  _batchGroupColumnSort = mode;
  saveViewPref('formlab_batch_group_col_sort', mode);
  filterBatches();
}

function renderBatches() {
  _clearBatchCostMemo();
  // Back after a Pivot drill-down: restore the pre-drill filter state BEFORE the
  // list renders (so its filter chips/badge match), then reopen the Pivot in the
  // rAF below. _bpReturn is set by _bpDrillDown and travels via the nav history.
  if (_currentParams && _currentParams._bpReturn) {
    const r = _currentParams._bpReturn;
    try {
      _batchFilters.status = new Set((r.filters && r.filters.status) || []);
      _batchFilters.formulationId = new Set((r.filters && r.filters.formulationId) || []);
      _batchFilters.preparedBy = new Set((r.filters && r.filters.preparedBy) || []);
      _batchFilterRowVisible = _batchActiveFilterCount() > 0;
    } catch (_) {}
    if (typeof _persistBatchFilters === 'function') _persistBatchFilters();
  }
  if (_currentParams?.viewMode) {
    _batchViewMode = _currentParams.viewMode;
    saveViewPref('formlab_batch_view_mode', _batchViewMode);
    // Applied once (an asked-for view: the AI's open_list, a hand-off), then dropped from the page's params, so its
    // history entry never carries a view to replay on Back (Jun, 30 Oct).
    const { viewMode: _vmDone, ...rest } = _currentParams; _currentParams = rest;
  }
  _updateBatchHeaderCount(db.batches.length);   // count now lives in the page title
  document.getElementById('topbar-actions').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.03bc74c736", { defaultValue: "<button class=\"btn btn-secondary\" onclick=\"openBatchAnalyze()\" title=\"Analyze batches — side-by-side Compare (reproducibility) and production Pivots (yield, output, cost, count by formula / status / month / preparer).\"><img class=\"svg-icon\" src=\"icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e\" alt=\"\"> Analyze</button><button class=\"btn btn-secondary\" onclick=\"openBlendBatchesModal()\" title=\"Mix two or more batches into a new one with the combined composition.\">⊞ Blend Batches</button>{{p0}}<button class=\"btn btn-primary\" onclick=\"openBatchModal()\" title=\"New Batch\" aria-label=\"New Batch\">+<span class=\"tb-cta-label\">&nbsp;Batch</span></button>", p0: typeof lsExportMenuHtml === 'function' ? lsExportMenuHtml({ tableId: 'batch-table', csvFilename: 'batches', pdfOnclick: 'printBatchesView()', btnClass: 'btn btn-secondary', wrapClass: 'batch-list-export' }) : '' }) : (`<button class="btn btn-secondary" onclick="openBatchAnalyze()" title="Analyze batches — side-by-side Compare (reproducibility) and production Pivots (yield, output, cost, count by formula / status / month / preparer)."><img class="svg-icon" src="icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e" alt=""> Analyze</button><button class="btn btn-secondary" onclick="openBlendBatchesModal()" title="Mix two or more batches into a new one with the combined composition.">⊞ Blend Batches</button>${typeof lsExportMenuHtml === 'function' ? lsExportMenuHtml({ tableId: 'batch-table', csvFilename: 'batches', pdfOnclick: 'printBatchesView()', btnClass: 'btn btn-secondary', wrapClass: 'batch-list-export' }) : ''}<button class="btn btn-primary" onclick="openBatchModal()" title="New Batch" aria-label="New Batch">+<span class="tb-cta-label">&nbsp;Batch</span></button>`));
  const viewToggle = lsViewToggleHtml(_batchViewMode, 'setBatchViewMode');
  const groupSelector = _batchViewMode === 'group'
    ? `<span class="ing-group-ctl">${lsGroupFieldHtml(_BATCH_GROUP_OPTIONS, _batchGroupField, 'setBatchGroupField')
      + lsGroupColSortHtml(_batchGroupColumnSort, 'setBatchGroupColumnSort')}</span>`
    : '';
  const _initialSorted = _sortBatches(db.batches);
  const activeFilterCount = _batchActiveFilterCount();
  document.getElementById('content').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.44dc6416b8", { defaultValue: "<div class=\"card list-card\"> <div class=\"card-header\"> <div class=\"ing-toolbar\" style=\"display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;flex:1\"> <span class=\"ing-search-wrap\"><input id=\"batch-search\" type=\"text\" placeholder=\"Search & filter\" oninput=\"flFilterDebounced('batch', filterBatches)\" title=\"Search, or a query: status == Completed AND Viscosity > 100. Test results are fields, plus _mean / _min / _max / _n.\" /><button type=\"button\" class=\"ing-search-clear\" onclick=\"_sfClear('batch-search')\" title=\"Clear search\" aria-label=\"Clear search\">✕</button><button type=\"button\" class=\"ing-search-info\" aria-label=\"Search and filter help\" data-help=\"<strong>Search &amp; filter</strong><div style='margin-top:4px'>Filter by uid / description / formula / status, or write a query.</div><div style='margin-top:8px'><b>Try:</b></div><div>• status == 'Completed' AND tests &gt; 0</div><div>• pH &gt;= 3.0 AND pH &lt;= 4.0</div><div style='margin-top:8px;opacity:.8'>Per-test fields: each parameter (latest) + _mean / _min / _max / _n. Other: uid, status, preparedBy, formula, project, process, isOrigin, samples, tests, parent.</div>\" onmouseenter=\"_ingSearchInfoEnter(this)\" onmouseleave=\"_ingSearchInfoHide()\" onclick=\"_ingSearchInfoToggle(this)\"><span class=\"fl-info\" aria-hidden=\"true\" style=\"width:15px;height:15px\"></span></button></span> {{p0}} <button id=\"batch-filter-toggle\" class=\"btn btn-secondary btn-sm ing-filter-btn\" onclick=\"toggleBatchFilterRow()\" title=\"Show filters\" aria-label=\"Filter\">{{p1}}{{p2}}</button> {{p3}} {{p4}} </div> </div> {{p5}} <div id=\"batch-search-status\" style=\"display:none\"></div> <div id=\"bulk-bar-batch-tbody-wrap\" style=\"display:{{p6}}\">{{p7}}</div> <div id=\"bulk-bar-batch-visual-wrap\" style=\"display:{{p8}}\">{{p9}}</div> <div id=\"batch-table-region\" style=\"display:{{p10}}\">{{p11}}</div> <div id=\"batch-visual-region\" style=\"display:{{p12}}\">{{p13}}</div> </div> <div id=\"batch-analysis-panel\" style=\"display:none\"></div>", p0: groupSelector, p1: ICON.funnel, p2: activeFilterCount ? ` <span class="ing-filter-badge">${activeFilterCount}</span>` : '', p3: viewToggle, p4: _batchesToolbarHtml(), p5: _batchFilterRowHtml(), p6: _batchViewMode==='table'?'':'none', p7: _batchBulkBarHtml('batch-tbody'), p8: _batchViewMode!=='table'?'':'none', p9: _batchBulkBarHtml('batch-visual-region'), p10: _batchViewMode==='table'?'':'none', p11: _renderBatchTableHtml(_initialSorted), p12: _batchViewMode==='table'?'none':'', p13: _batchViewMode==='table'?'':_renderBatchVisualContent(_initialSorted) }) : (`
    <div class="card list-card">
      <div class="card-header">
        <div class="ing-toolbar" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;flex:1">
          <span class="ing-search-wrap"><input id="batch-search" type="text" placeholder="Search & filter" oninput="flFilterDebounced('batch', filterBatches)" title="Search, or a query: status == Completed AND Viscosity > 100. Test results are fields, plus _mean / _min / _max / _n." /><button type="button" class="ing-search-clear" onclick="_sfClear('batch-search')" title="Clear search" aria-label="Clear search">✕</button><button type="button" class="ing-search-info" aria-label="Search and filter help" data-help="<strong>Search &amp; filter</strong><div style='margin-top:4px'>Filter by uid / description / formula / status, or write a query.</div><div style='margin-top:8px'><b>Try:</b></div><div>• status == 'Completed' AND tests &gt; 0</div><div>• pH &gt;= 3.0 AND pH &lt;= 4.0</div><div style='margin-top:8px;opacity:.8'>Per-test fields: each parameter (latest) + _mean / _min / _max / _n. Other: uid, status, preparedBy, formula, project, process, isOrigin, samples, tests, parent.</div>" onmouseenter="_ingSearchInfoEnter(this)" onmouseleave="_ingSearchInfoHide()" onclick="_ingSearchInfoToggle(this)"><span class="fl-info" aria-hidden="true" style="width:15px;height:15px"></span></button></span>
          ${groupSelector}
          <button id="batch-filter-toggle" class="btn btn-secondary btn-sm ing-filter-btn" onclick="toggleBatchFilterRow()" title="Show filters" aria-label="Filter">${ICON.funnel}${activeFilterCount ? ` <span class="ing-filter-badge">${activeFilterCount}</span>` : ''}</button>
          ${viewToggle}
          ${_batchesToolbarHtml()}
        </div>
      </div>
      ${_batchFilterRowHtml()}
      <div id="batch-search-status" style="display:none"></div>
      <div id="bulk-bar-batch-tbody-wrap" style="display:${_batchViewMode==='table'?'':'none'}">${_batchBulkBarHtml('batch-tbody')}</div>
      <div id="bulk-bar-batch-visual-wrap" style="display:${_batchViewMode!=='table'?'':'none'}">${_batchBulkBarHtml('batch-visual-region')}</div>
      <div id="batch-table-region" style="display:${_batchViewMode==='table'?'':'none'}">${_renderBatchTableHtml(_initialSorted)}</div>
      <div id="batch-visual-region" style="display:${_batchViewMode==='table'?'none':''}">${_batchViewMode==='table'?'':_renderBatchVisualContent(_initialSorted)}</div>
    </div>
    <div id="batch-analysis-panel" style="display:none"></div>`));
  const _searchInput = document.getElementById('batch-search');
  if (_searchInput && _batchSearchQuery) _searchInput.value = _batchSearchQuery;
  if (_batchSearchQuery || _batchActiveFilterCount()) filterBatches();
  // Returning from a batch detail that was opened FROM Batch Compare: the view
  // params carry the compared ids (folded in by _batchCompareDrillIn), so re-open
  // the comparison over the freshly-rendered list instead of dropping to root.
  const _reopenCompare = (_currentParams && Array.isArray(_currentParams.compareIds) && _currentParams.compareIds.length >= 2)
    ? _currentParams.compareIds.slice() : null;
  const _reopenPivot = (_currentParams && _currentParams._bpReturn) ? _currentParams._bpReturn : null;
  requestAnimationFrame(() => {
    applyColConfig('batch-table','batches');
    _stripeBatchRows();
    if (typeof _bulkSyncRowSel === 'function') _bulkSyncRowSel(document.getElementById('batch-tbody'));
    if (typeof _bulkUpdateBar === 'function') _bulkUpdateBar(_batchBulkRegion());   // paint bar + group-head tri-state from restored selection
    if (_reopenCompare && typeof _batchCompareOpen === 'function') _batchCompareOpen(_reopenCompare);
    else if (_reopenPivot && typeof _batchPivotReopen === 'function') _batchPivotReopen(_reopenPivot);
  });
}

function _batchesToolbarHtml() {
  const fieldsBtn = `<span class="ing-cols-btn">${(_batchViewMode === 'cards' || _batchViewMode === 'group')
    ? colsBtn('batches-cards', 'Card fields', true)
    : colsBtn('batches', 'Columns', true)}</span>`;
  return lsListToolbarHtml({
    view: 'batches',
    tableId: 'batch-table',
    csvFilename: 'batches',
    pdfOnclick: 'printBatchesView()',
    fieldsBtn,
    exportMenu: false,   // CSV/PDF live in the top action bar's Export ▾
    compact: true,
  });
}

// Page title carries the count: "Batches (N)" / "(X of Y)" when filtered.
// `shown` is supplied by filterBatches (which does the filtering inline).
function _updateBatchHeaderCount(total, shown) {
  const el = document.getElementById('page-title');
  if (!el) return;
  el.textContent = (shown != null && shown !== total) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.text.assigned.95a8ae41ae", { defaultValue: "Batches ({{p0}} of {{p1}})", p0: shown, p1: total }) : (`Batches (${shown} of ${total})`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.text.assigned.08929c9998", { defaultValue: "Batches ({{p0}})", p0: total }) : (`Batches (${total})`));
}

// Zebra-band the visible table rows (table mode only; skips group-header and
// empty rows). Mirrors the library views; .row-band styling from the list CSS.
function _stripeBatchRows() { flStripeRows('#batch-table tbody'); }

function _renderBatchTableHtml(list) {
  return `<div class="table-wrap">
    <table id="batch-table">
      <thead><tr>
        ${bulkCheckboxTh('batch-tbody')}
        ${thSort('batches','uid','ID')}
        ${thSort('batches','projectName','Project')}
        ${thSort('batches','description','Description')}
        ${thSort('batches','lineage','Lineage')}
        ${thSort('batches','formulationName','Formula')}
        ${thSort('batches','preparedDate','Prepared Date')}
        ${thSort('batches','preparedBy','Prepared By')}
        ${thSort('batches','targetQuantity','Target Qty')}
        ${thSort('batches','actualYield','Actual Yield')}
        ${thSort('batches','actualVolume','Actual Volume')}
        ${thSort('batches','expiry','Best by')}
        ${thSort('batches','cost','Cost')}
        ${thSort('batches','status','Status')}
        ${thSort('batches','sampleCount','Samples')}
        ${thSort('batches','lastTested','Last tested')}
        <th data-col="actions" style="text-align:right">Actions</th>
      </tr></thead>
      <tbody id="batch-tbody">${renderBatchRows(list)}</tbody>
    </table>
  </div>`;
}

function _renderBatchVisualContent(list) {
  if (_batchViewMode === 'cards') return _renderBatchCardsHtml(list);
  if (_batchViewMode === 'group') return _renderBatchGroupsHtml(list, _batchGroupField);
  return '';
}

function _renderBatchCardsHtml(list) {
  if (!list.length) return `<div style="text-align:center;padding:32px;color:var(--text-muted);font-size:13px">${flNoMatchMsg('batches', 'batches')}</div>`;
  const hidden = flColHidden('batches-cards');
  return `<div class="ing-card-grid">${list.map(b => _renderBatchCardHtml(b, hidden)).join('')}</div>`;
}

// Scaled, click-to-convert quantity display for a batch — reuses the inventory
// on-hand cell (_invOnHandInner) so a batch reads like its finished-goods stock:
// auto-scaled to a readable unit (900000 g → 900 kg) and clickable to cycle units.
// The id is namespaced ('bq-') so the remembered unit never collides with an
// inventory row's. Falls back to a plain "value unit" if the helper isn't loaded
// or the unit isn't convertible (e.g. a count unit like tablet).
function _batchQtyDisplay(id, qty, unit) {
  const v = parseFloat(qty);
  if (isFinite(v) && typeof _invOnHandInner === 'function') {
    // tracked:true — the shared renderer shows 'not tracked' for rows without
    // it (inventory 'Not tracked' KPI); a batch's target qty is always a number.
    return _invOnHandInner({ id: 'bq-' + id, onHand: v, stockUnit: unit || '', tracked: true });
  }
  return esc(String(qty)) + (unit ? ' <span style="font-size:11px;color:var(--dk-faint, #94a3b8)">' + esc(unit) + '</span>' : '');
}

function _renderBatchCardHtml(b, hidden) {
  hidden = hidden || flColHidden('batches-cards');
  const show = k => !hidden.has(k);
  const f = db.formulations.find(x => x.id === b.formulationId);
  const parts = _batchCardParts(b, f);
  const safeLabel = escJsAttr(b.uid || b.id);
  return `<div class="ing-card" data-row-id="${b.id}" onclick="navigate('batch-detail','${b.id}')">
      <label class="card-select" onclick="event.stopPropagation()" title="Select for bulk actions"><input type="checkbox" class="bulk-row-cb" value="${b.id}"${_batchSelectedIds.includes(b.id)?' checked':''} onclick="event.stopPropagation()" onchange="bulkCbChange('batch-visual-region')"></label>
    <div class="card-kebab-wrap" onclick="event.stopPropagation()">
      <button class="card-kebab" onclick="event.stopPropagation();_toggleCardKebab(this)" title="More actions" aria-label="More actions">⋮</button>
      <div class="card-kebab-menu">
        <button onclick="event.stopPropagation();_closeCardKebab(this);openBatchModal('${b.id}')">${ICON.edit} Edit</button>
        <button onclick="event.stopPropagation();_closeCardKebab(this);duplicateBatchUI('${b.id}')">${ICON.dup} Duplicate</button>
        <button class="danger" onclick="event.stopPropagation();_closeCardKebab(this);confirmDelete('batch','${b.id}','${safeLabel}',event)">✕ Delete</button>
      </div>
    </div>
    <div class="ing-card-body" style="padding:12px">
      ${coverThumbMini(b)}
      <!-- Title row: full-width title, no UID badge fighting for horizontal space.
           Long titles wrap cleanly; the UID gets its own dedicated line below.
           Star sits inline INSIDE the title div (not in a wrapping flex
           container) so the title's word-break:break-word governs how
           the line wraps without min-content constraints from a flex
           parent — keeps long descriptions filling the card width. -->
      <div class="fl-card-name" style="font-weight:600;font-size:14px;line-height:1.3;color:var(--text);word-break:break-word;padding-right:22px" data-tip-cropped data-tip="${esc(b.description || b.uid || '')}"><span onclick="event.stopPropagation()" style="margin-right:4px">${favStarHtml('batch', b.id)}</span>${esc(b.description || b.uid || '(untitled)')}${flNameLockHtml(_projectOfRecord(b), show('projectName'))}</div>
      ${show('projectName') && _projectOfRecord(b) ? `<div style="font-size:11.5px;color:var(--dk-violet-fg, #7e22ce);margin-top:2px">▣ ${esc(_projectOfRecord(b).name)}${flProjLockHtml(_projectOfRecord(b))}</div>` : ''}
      ${show('formulationName') && f ? `<div style="font-size:11.5px;color:var(--primary);margin-top:2px">${esc(f.name)}</div>`
        : (show('formulationName') && b.formulationId && typeof flTrashEntryFor === 'function' && flTrashEntryFor('formulation', b.formulationId))
          ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:2px">${esc(flMissingRefText('formulation', b.formulationId))}</div>` : ''}
      ${show('uid') ? `<div style="margin-top:6px"><span style="font-family:monospace;font-size:10.5px;color:var(--text-muted);background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:1px 6px;display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(b.uid || '')}</span></div>` : ''}

      ${show('status') || (show('actualsStatus') && parts.actualsChip) ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;align-items:center">
        ${show('status') ? batchStatusBadge(b.status) + (typeof flBatchUnapprovedTagHtml === 'function' ? flBatchUnapprovedTagHtml(b) : '') + (typeof flBatchHoldTagHtml === 'function' ? flBatchHoldTagHtml(b) : '') + (typeof flBatchReworkTagHtml === 'function' ? flBatchReworkTagHtml(b) : '') : ''}
        ${show('actualsStatus') ? parts.actualsChip : ''}
      </div>` : ''}

      ${show('lineage') && parts.lineageChip ? parts.lineageChip : ''}
      ${show('descendants') && parts.descendantsChip ? parts.descendantsChip : ''}

      ${parts.metaRow1Items.length ? `<div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:8px;font-size:11.5px;color:var(--text-muted)">${parts.metaRow1Items.join('')}</div>` : ''}
      ${show('preparedBy') && b.preparedBy ? `<div style="margin-top:6px;font-size:11.5px;color:var(--text-muted)">By ${ntr(esc(b.preparedBy))}</div>` : ''}
      <div class="card-select-gutter" aria-hidden="true"></div>
    </div>
  </div>`;
}

// Shared between card + group-card renderers. Builds the chips and meta
// fragments that depend on derived state (lineage lookups, sample/test
// counts, actuals presence). Keeping this here means the two renderers
// stay structurally consistent — adding a new field to one automatically
// makes it available to the other.
function _batchCardParts(b, f) {
  const hidden = flColHidden('batches-cards');
  const show = k => !hidden.has(k);
  const sCount = db.samples.filter(s => s.batchId === b.id).length;
  const sampleIds = new Set(db.samples.filter(s => s.batchId === b.id).map(s => s.id));
  const tCount = db.testResults.filter(t => sampleIds.has(t.sampleId)).length;
  const hasActual = Array.isArray(b.actualComposition) && b.actualComposition.length > 0;

  // Lineage chip: "↩ from BATCH-NA-A1 · via Coat onto Al panel · 100μm DFT".
  // Only renders for derived batches. The parent UID is a click-target.
  let lineageChip = '';
  if (b.parentBatchId) {
    const parent = db.batches.find(x => x.id === b.parentBatchId);
    const parentUid = parent ? esc(parent.uid || parent.id) : '(deleted parent)';
    const processStr = b.process ? ` · via ${esc(b.process)}` : '';
    lineageChip = `<div style="margin-top:6px;font-size:11px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);color:var(--dk-blue-fg, #1e40af);padding:4px 8px;border-radius:6px;line-height:1.4">
      <span title="Click to open the parent batch" style="cursor:pointer;font-weight:600" onclick="event.stopPropagation();navigate('batch-detail','${parent ? parent.id : ''}')"><span class="fl-ar fl-undo" aria-hidden="true"></span> from ${parentUid}</span><span style="color:var(--dk-text-3, #475569)">${processStr}</span>
    </div>`;
  }

  // Descendants chip: shown on origin batches that have children, OR on
  // intermediate derived batches that have children. Surfaces the tree
  // size without forcing a click into the Lineage card.
  let descendantsChip = '';
  if (typeof getBatchDescendants === 'function') {
    const desc = getBatchDescendants(b.id);
    if (desc.length) {
      const maxDepth = Math.max(...desc.map(d => d.depth));
      descendantsChip = `<div style="margin-top:6px;font-size:11px;background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);color:var(--dk-green-fg, #15803d);padding:4px 8px;border-radius:6px" title="${desc.length} downstream batch${desc.length === 1 ? '' : 'es'} derived from this one; tree is ${maxDepth} level${maxDepth === 1 ? '' : 's'} deep"><span class="fl-ar fl-redo" aria-hidden="true"></span> ${desc.length} derived${maxDepth > 1 ? ` (${maxDepth} levels)` : ''}</div>`;
    }
  }

  // Compact "actuals logged" indicator next to status. Only the green
  // affirmative is shown; absence is the default state and doesn't need
  // its own chip (would clutter cards for the common case).
  const actualsChip = hasActual
    ? `<span title="As-prepared composition logged on this batch" style="font-size:10.5px;background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);color:var(--dk-green-fg, #15803d);padding:1px 6px;border-radius:4px;font-weight:600">⚖ actuals</span>`
    : '';

  // Meta row uses inline labels instead of bare icons — "2 samples"
  // beats "⊙ 2" for scannability.
  const metaRow1Items = [];
  if (show('targetQuantity') && b.targetQuantity != null) {
    metaRow1Items.push(`<span title="Target quantity">⚖ ${_batchQtyDisplay(b.id, b.targetQuantity, b.unit)}</span>`);
  }
  if (show('sampleCount')) {
    metaRow1Items.push(`<span title="Samples pulled from this batch">${sCount} sample${sCount === 1 ? '' : 's'}</span>`);
  }
  if (show('lastTested')) metaRow1Items.push(`<span>Last tested ${flLastTestedHtml(flLastTestedIndex().batch.get(b.id))}</span>`);
  if (show('testCount') && tCount > 0) {
    metaRow1Items.push(`<span title="Test reports on this batch's samples">${tCount} test${tCount === 1 ? '' : 's'}</span>`);
  }
  if (show('preparedDate') && b.preparedDate) {
    metaRow1Items.push(`<span title="Prepared">${esc(b.preparedDate)}</span>`);
  }
  if (show('actualYield') && b.actualYield != null && b.actualYield !== '') {
    metaRow1Items.push(`<span>yield ${esc(String(b.actualYield))} ${esc(b.unit || '')}${_batchYieldPctHtml(b)}</span>`);
  }
  if (show('actualVolume')) {
    const av = _batchActualVolume(b);
    const ev = av ? null : _batchEstimatedVolume(b);
    if (ev) metaRow1Items.push(`<span style="color:var(--dk-faint, #94a3b8)" title="${esc(_batchEstimatedVolumeTitle(ev))}">vol ≈ ${esc(_fmtBatchVol(ev.liters))} est.</span>`);
    if (av) metaRow1Items.push(`<span title="Actual volume (${av.source === 'measured' ? 'measured' : 'derived from measured density'})">vol ${esc(_fmtBatchVol(av.liters))}${av.source === 'measured' ? '' : ' ≈'}</span>`);
  }
  if (show('cost')) {
    metaRow1Items.push(_batchCostCell(b));
  }
  if (show('expiry')) {
    // "Best by" = prepared date + the formula's shelf life, or the batch's own
    // adjusted date (49p). Self-hides when there's neither.
    const iso = (typeof batchBestByISO === 'function') ? batchBestByISO(b, f) : null;
    if (iso) metaRow1Items.push(`<span title="Best by">${typeof shelfLifeBadgeHtml === 'function' ? shelfLifeBadgeHtml(iso) : ('best by ' + String(iso).slice(0, 10))}${batchBestByTagHtml(b, f)}${typeof batchLotsWarnMarkHtml === 'function' ? batchLotsWarnMarkHtml(b, iso) : ''}</span>`);
  }

  return { lineageChip, descendantsChip, actualsChip, metaRow1Items, sCount, tCount, hasActual };
}

function _renderBatchGroupsHtml(list, field) {
  if (!list.length) return `<div style="text-align:center;padding:32px;color:var(--text-muted);font-size:13px">${flNoMatchMsg('batches', 'batches')}</div>`;
  const keyFor = b => {
    if (field === 'projectName') { const _p = _projectOfRecord(b); return _p ? _p.name : ''; }
    if (field === 'formulationName') return flFormulaNameAny(b.formulationId);
    return (b[field] || '').toString().trim();
  };
  const groups = new Map();
  for (const b of list) {
    const key = keyFor(b).trim() || 'Unspecified';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(b);
  }
  let sortedKeys = [...groups.keys()];
  const mode = _batchGroupColumnSort || 'auto';
  if (mode === 'az') sortedKeys.sort((a, b) => a.localeCompare(b));
  else if (mode === 'za') sortedKeys.sort((a, b) => b.localeCompare(a));
  else if (mode === 'count-desc') sortedKeys.sort((a, b) => groups.get(b).length - groups.get(a).length || a.localeCompare(b));
  else if (mode === 'count-asc')  sortedKeys.sort((a, b) => groups.get(a).length - groups.get(b).length || a.localeCompare(b));
  const unspecIdx = sortedKeys.indexOf('Unspecified');
  if (unspecIdx >= 0) { sortedKeys.splice(unspecIdx, 1); sortedKeys.push('Unspecified'); }
  const fieldLabel = _BATCH_GROUP_OPTIONS.find(o => o.value === field)?.label || field;
  const hidden = flColHidden('batches-cards');
  return `<div class="ing-group-board">
    ${sortedKeys.map(key => `
      <div class="ing-group-col" data-fl-group>
        <div class="ing-group-head" style="display:flex;align-items:flex-end;gap:8px">
          <div style="flex:1;min-width:0">
            <div style="font-size:11px;letter-spacing:normal;color:rgba(255,255,255,0.7);font-weight:600">${esc(fieldLabel)}</div>
            <div style="font-weight:600;font-size:13.5px;margin-top:2px;color:#fff">${esc(key)}</div>
            <div style="font-size:11px;color:rgba(255,255,255,0.7);margin-top:2px">${groups.get(key).length} batch${groups.get(key).length===1?'':'es'}</div>
          </div>
          <label class="fl-group-all" title="Select all in this group for bulk actions" onclick="event.stopPropagation()"><input type="checkbox" class="fl-group-all-cb" onclick="event.stopPropagation();flGroupSelectToggle(this,'batch-visual-region')"></label>
        </div>
        <div class="ing-group-list">
          ${groups.get(key).map(b => _renderBatchGroupCardHtml(b, hidden)).join('')}
        </div>
      </div>
    `).join('')}
  </div>`;
}

function _renderBatchGroupCardHtml(b, hidden) {
  hidden = hidden || flColHidden('batches-cards');
  const show = k => !hidden.has(k);
  const f = db.formulations.find(x => x.id === b.formulationId);
  const parts = _batchCardParts(b, f);
  const safeLabel = escJsAttr(b.uid || b.id);
  return `<div class="ing-group-card" data-row-id="${b.id}" onclick="navigate('batch-detail','${b.id}')">
      <label class="card-select" onclick="event.stopPropagation()" title="Select for bulk actions"><input type="checkbox" class="bulk-row-cb" value="${b.id}"${_batchSelectedIds.includes(b.id)?' checked':''} onclick="event.stopPropagation()" onchange="bulkCbChange('batch-visual-region')"></label>
    <div class="card-kebab-wrap" onclick="event.stopPropagation()">
      <button class="card-kebab" onclick="event.stopPropagation();_toggleCardKebab(this)" title="More actions" aria-label="More actions">⋮</button>
      <div class="card-kebab-menu">
        <button onclick="event.stopPropagation();_closeCardKebab(this);openBatchModal('${b.id}')">${ICON.edit} Edit</button>
        <button onclick="event.stopPropagation();_closeCardKebab(this);duplicateBatchUI('${b.id}')">${ICON.dup} Duplicate</button>
        <button class="danger" onclick="event.stopPropagation();_closeCardKebab(this);confirmDelete('batch','${b.id}','${safeLabel}',event)">✕ Delete</button>
      </div>
    </div>
    <div style="font-weight:500;font-size:13px;line-height:1.3;color:var(--text);word-break:break-word;padding-right:22px">${esc(b.description || b.uid || '(untitled)')}${flNameLockHtml(_projectOfRecord(b), show('projectName'))}</div>
    ${show('projectName') && _projectOfRecord(b) ? `<div style="font-size:11px;color:var(--dk-violet-fg, #7e22ce);margin-top:1px">▣ ${esc(_projectOfRecord(b).name)}${flProjLockHtml(_projectOfRecord(b))}</div>` : ''}
    ${show('formulationName') && f ? `<div style="font-size:11px;color:var(--primary);margin-top:1px">${esc(f.name)}</div>` : ''}
    ${show('uid') ? `<div style="margin-top:4px"><span style="font-family:monospace;font-size:10px;color:var(--text-muted);background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:0 5px;display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(b.uid || '')}</span></div>` : ''}
    ${show('status') || (show('actualsStatus') && parts.actualsChip) ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;align-items:center">
      ${show('status') ? batchStatusBadge(b.status) + (typeof flBatchUnapprovedTagHtml === 'function' ? flBatchUnapprovedTagHtml(b) : '') + (typeof flBatchHoldTagHtml === 'function' ? flBatchHoldTagHtml(b) : '') + (typeof flBatchReworkTagHtml === 'function' ? flBatchReworkTagHtml(b) : '') : ''}
      ${show('actualsStatus') ? parts.actualsChip : ''}
    </div>` : ''}
    ${show('lineage') && parts.lineageChip ? parts.lineageChip : ''}
    ${show('descendants') && parts.descendantsChip ? parts.descendantsChip : ''}
    ${parts.metaRow1Items.length ? `<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:4px;font-size:11px;color:var(--text-muted)">${parts.metaRow1Items.join('')}</div>` : ''}
    ${show('preparedBy') && b.preparedBy ? `<div style="margin-top:3px;font-size:11px;color:var(--text-muted)">By ${ntr(esc(b.preparedBy))}</div>` : ''}
      <div class="card-select-gutter" aria-hidden="true"></div>
  </div>`;
}

function printBatchesView() {
  if (_batchViewMode === 'table') return printTable('batch-table', 'Batches');
  const region = document.getElementById('batch-visual-region');
  if (!region || !region.children.length) return printTable('batch-table', 'Batches');
  const count = _batchViewMode === 'cards'
    ? region.querySelectorAll('.ing-card').length
    : region.querySelectorAll('.ing-group-card').length;
  const extraMeta = _batchViewMode === 'group'
    ? `grouped by ${_BATCH_GROUP_OPTIONS.find(o => o.value === _batchGroupField)?.label || _batchGroupField}`
    : '';
  lsPrintViewWindow({ title: 'Batches', regionHtml: region.innerHTML, mode: _batchViewMode, count, extraMeta });
}

// Batch total-cost, memoized per render. The 'cost' column (default-on) is read
// by the sort accessor, the table row, AND the card atom — up to 3× per batch,
// and each call rolls up the formulation cost. The memo is cleared at the top of
// every render/filter so it never serves a stale price after an edit.
let _batchCostMemo = new Map();
function _clearBatchCostMemo() { _batchCostMemo = new Map(); }
function _batchCostSummary(b) {
  if (!b) return null;
  if (_batchCostMemo.has(b.id)) return _batchCostMemo.get(b.id);
  // The version the batch was made from, as the Batch Cost card prices it (replacement-lot sim, 21 Nov: a batch
  // pinned to v2 read $261.20 on Overview, the live v3, and $252.96 on its Stock tab).
  const f = (typeof flBatchFormula === 'function' && flBatchFormula(b)) || db.formulations.find(x => x.id === b.formulationId);
  // entityEffectiveCost = manual override when set, else live computed (shared
  // with the detail Cost field, so the list and detail always agree).
  const c = (typeof entityEffectiveCost === 'function')
    ? entityEffectiveCost(b.targetQuantity, b.unit, f, b.costOverride, b.costOverrideCcy, b.costOverrideNote)
    : null;
  _batchCostMemo.set(b.id, c);
  return c;
}
// Compact cost cell/atom HTML: total + a "manual" marker when overridden
// (amber when drifted from computed), or "—" when unpriceable.
function _batchCostCell(b) {
  return (typeof entityCostCellHtml === 'function')
    ? entityCostCellHtml(_batchCostSummary(b), 'Total batch cost') : '—';
}

// Centralised sort so table, cards, and group renderers see the same row order.
function _sortBatches(list) {
  return sortData(list, 'batches', (b, col) => {
    if (col === 'projectName') return _projectOfRecord(b)?.name || '';
    if (col === 'formulationName') return flFormulaNameAny(b.formulationId);
    if (col === 'sampleCount') return db.samples.filter(s => s.batchId === b.id).length;
    if (col === 'lastTested') return flLastTestedIndex().batch.get(b.id) || '';
    if (col === 'cost') { const c = _batchCostSummary(b); return (c && c.total != null) ? c.total : -1; }
    // Size columns sort by MASS (kg) so mixed units rank correctly (10 kg > 20 g,
    // tablets via unit mass). Unresolvable → -1, the same sentinel cost uses.
    if (col === 'targetQuantity') { const kg = _batchTargetMassKg(b); return kg != null ? kg : -1; }
    if (col === 'actualYield') { const m = _batchActualMassKg(b); if (m && m.source !== 'summed' && m.source !== 'vol-density') return m.kg; const y = parseFloat(b.actualYield); return isFinite(y) ? y : -1; }
    if (col === 'actualVolume') { const av = _batchActualVolume(b); return av ? av.liters : -1; }
    if (col === 'expiry') { const iso = (typeof batchBestByISO === 'function') ? batchBestByISO(b) : null; return iso ? Date.parse(iso) : Infinity; }
    if (col === 'lineage') {
      // Sort key: origin batches sort first (empty key), then derived
      // batches grouped by parent UID + process. Lets the user sort by
      // Lineage to cluster every batch under its parent.
      if (!b.parentBatchId) return '';
      const parent = db.batches.find(x => x.id === b.parentBatchId);
      return `${parent?.uid || b.parentBatchId} ${b.process || ''}`;
    }
    return b[col] ?? '';
  });
}

function renderBatchRows(list) {
  // colspan = checkbox + every COL_DEFS.batches column (was 13 of 16, so the
  // empty state stopped short of the right edge).
  if (!list.length) return (db.batches || []).length
    ? '<tr class="empty-row"><td colspan="17">No batches match. Search covers the ID, description, formula, who prepared it, and shipment notes.</td></tr>'
    : '<tr class="empty-row"><td colspan="17">No batches yet. Click "+ Batch" to start.</td></tr>';
  return list.map(b => {
    const f = db.formulations.find(x => x.id === b.formulationId);
    const sCount = db.samples.filter(s => s.batchId === b.id).length;
    // Derived-batch visual cues:
    //  • UID cell prefixed with "└─" + indent so the row reads as a
    //    child at a glance, even before scanning the Lineage column.
    //  • Lineage cell carries the parent UID (clickable) + process.
    //  • Origin batches: no prefix, lineage cell is a faint dash (build 31m).
    //    It said "origin" on nearly every row, so the column drew the eye
    //    everywhere instead of only where a real lineage exists. Exports and
    //    the tooltip still say "origin".
    const isDerived = !!b.parentBatchId;
    const parent = isDerived ? db.batches.find(x => x.id === b.parentBatchId) : null;
    const _bl = !isDerived && Array.isArray(b.sourceBlend) ? b.sourceBlend.length : 0;
    const lineageCell = _bl ? `<span style="font-size:12px;color:var(--text-muted)">Blend of ${_bl}</span>` : isDerived
      ? (parent
          ? `<span style="font-size:12px"><a style="color:var(--primary);cursor:pointer;font-family:monospace" onclick="event.stopPropagation();navigate('batch-detail','${parent.id}')" title="Open parent batch"><span class="fl-ar fl-undo" aria-hidden="true"></span> ${esc(parent.uid || parent.id)}</a>${b.process ? ` <span style="color:var(--text-muted)">· ${esc(b.process)}</span>` : ''}</span>`
          : `<span style="color:var(--dk-amber-fg, #d97706);font-size:12px"><span class="fl-warn" aria-hidden="true"></span> parent missing</span>`)
      : `<span style="color:var(--dk-dim, #cbd5e1)" title="Origin batch (not made from another batch)">—</span>`;
    const uidPrefix = isDerived
      ? `<span style="color:var(--dk-faint, #94a3b8);font-family:ui-monospace,monospace;font-size:11px;margin-right:4px" title="Derived from ${esc(parent?.uid || '?')}">└─</span>`
      : '';
    return `<tr id="batch-row-${b.id}" data-row-id="${b.id}">
      ${bulkCheckboxTd(b.id, 'batch-tbody', _batchSelectedIds.includes(b.id))}
      <td data-col="uid">${uidPrefix}<a style="cursor:pointer;font-family:monospace;font-size:12px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:2px 7px;color:var(--primary);text-decoration:none" onclick="navigate('batch-detail','${b.id}')">${esc(b.uid||'—')}</a>${flNameLockHtml(_projectOfRecord(b), flRowLockSpot('batches') !== 'id')}</td>
      <td data-col="projectName" style="white-space:nowrap">${(function(){ const _pr = _projectOfRecord(b); return _pr ? `<a class="proj-chip" onclick="event.stopPropagation();navigate('project-detail','${_pr.id}')"><span data-export-skip aria-hidden="true">▣</span> ${esc(_pr.name)}${flProjLockHtml(_pr)}</a>` : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'; })()}</td>
      <td data-col="description"><span onclick="event.stopPropagation()" style="margin-right:5px">${favStarHtml('batch', b.id)}</span>${flNameLockHtml(_projectOfRecord(b), flRowLockSpot('batches') !== 'name', true)}<a style="color:var(--primary);cursor:pointer;font-weight:500" onclick="navigate('batch-detail','${b.id}')">${esc(b.description||'—')}</a></td>
      <td data-col="lineage"${isDerived ? '' : ' data-export-value="origin"'}>${lineageCell}</td>
      <td data-col="formulationName">${formulaCellHtml(b.formulationId, f?.name)}</td>
      <td data-col="preparedDate">${esc(b.preparedDate ||'—')}</td>
      <td data-col="preparedBy">${esc(b.preparedBy||'—')}</td>
      <td data-col="targetQuantity" style="font-variant-numeric:tabular-nums;white-space:nowrap">${b.targetQuantity != null ? _batchQtyDisplay(b.id, b.targetQuantity, b.unit) : '—'}</td>
      <td data-col="actualYield" style="font-variant-numeric:tabular-nums;white-space:nowrap">${(b.actualYield != null && b.actualYield !== '') ? esc(String(b.actualYield)) + ' <span style="font-size:11px;color:var(--dk-faint, #94a3b8)">' + esc(b.unit||'') + '</span>' + _batchYieldPctHtml(b) : '—'}</td>
      <td data-col="actualVolume" style="font-variant-numeric:tabular-nums;white-space:nowrap">${(function(){ const av = _batchActualVolume(b); if (av) return esc(_fmtBatchVol(av.liters)) + (av.source === 'measured' ? '' : ' <span style="font-size:11px;color:var(--dk-faint, #94a3b8)" title="derived from measured density">≈</span>'); const ev = _batchEstimatedVolume(b); return ev ? `<span style="color:var(--dk-faint, #94a3b8)" title="${esc(_batchEstimatedVolumeTitle(ev))}">≈ ${esc(_fmtBatchVol(ev.liters))} <span style="font-size:10px">est.</span></span>` : '—'; })()}</td>
      <td data-col="expiry">${(function(){ const iso = (typeof batchBestByISO === 'function') ? batchBestByISO(b, f) : null; return iso ? (typeof shelfLifeBadgeHtml === 'function' ? shelfLifeBadgeHtml(iso) : iso) + batchBestByTagHtml(b, f) + (typeof batchLotsWarnMarkHtml === 'function' ? batchLotsWarnMarkHtml(b, iso) : '') : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'; })()}</td>
      <td data-col="cost" style="font-variant-numeric:tabular-nums;white-space:nowrap">${_batchCostCell(b)}</td>
      <td data-col="status">${batchStatusBadge(b.status)}${(typeof flBatchUnapprovedTagHtml === 'function' ? flBatchUnapprovedTagHtml(b) : '')}${(typeof flBatchHoldTagHtml === 'function' ? flBatchHoldTagHtml(b) : '') + (typeof flBatchReworkTagHtml === 'function' ? flBatchReworkTagHtml(b) : '')}</td>
      <td data-col="sampleCount" style="font-variant-numeric:tabular-nums">${sCount}</td>
      <td data-col="lastTested">${flLastTestedHtml(flLastTestedIndex().batch.get(b.id))}</td>
      <td data-col="actions" style="white-space:nowrap;text-align:right">${rowActionKebabHtml([
        { label: 'Add sample', icon: '＋', onclick: `openSampleModal(null,'${b.formulationId}','${b.id}')` },
        { label: 'Edit', icon: ICON.edit, onclick: `openBatchModal('${b.id}')` },
        { label: 'Duplicate', icon: ICON.dup, onclick: `duplicateBatchUI('${b.id}')` },
        { label: 'Delete', icon: '<span class="fl-cross" aria-hidden="true"></span>', danger: true, onclick: `confirmDelete('batch','${b.id}','${escJsAttr(b.uid)}',event)` },
      ])}</td>
    </tr>`;
  }).join('');
}

function filterBatches() {
  _clearBatchCostMemo();
  _batchSearchQuery = (document.getElementById('batch-search')?.value || '');
  const rawQ = _batchSearchQuery.trim();
  let filtered = db.batches;
  // Smart-query branch via shared engine
  const smart = (typeof runSmartFilter === 'function')
    ? runSmartFilter(rawQ, db.batches, _smartBatchView, _smartBatchVocab)
    : { filtered: db.batches, isSmart: false, error: '', analysis: null };
  if (smart.isSmart) {
    filtered = smart.filtered;
  } else if (rawQ) {
    const q = rawQ.toLowerCase();
    filtered = filtered.filter(b => {
      const f = db.formulations.find(x => x.id === b.formulationId);
      return (b.uid||'').toLowerCase().includes(q) ||
        (b.description||'').toLowerCase().includes(q) ||
        (b.preparedBy||'').toLowerCase().includes(q) ||
        (f?.name||'').toLowerCase().includes(q) ||
        // Complaint sim, 21 Nov: "Luma" and "7731" found nothing: who a batch shipped to lives in its ledger notes.
        (b.location||'').toLowerCase().includes(q) ||
        (Array.isArray(b.stockLedger) && b.stockLedger.some(e => e && ((e.note||'') + ' ' + (e.customer||'')).toLowerCase().includes(q)));
    });
  }
  _renderSmartStatusInto('batch-search-status', smart);
  if (_batchFilters.status.size)        filtered = filtered.filter(b => _batchFilters.status.has(b.status));
  if (_batchFilters.formulationId.size) filtered = filtered.filter(b => _batchFilters.formulationId.has(b.formulationId));
  if (_batchFilters.preparedBy.size)    filtered = filtered.filter(b => _batchFilters.preparedBy.has(b.preparedBy));
  if (_batchFilters.stock.has('owed') && typeof batchOwesStock === 'function') filtered = filtered.filter(batchOwesStock);
  if (_batchFilters.stock.has('hold') && typeof flBatchOnHold === 'function') filtered = filtered.filter(flBatchOnHold);
  const sorted = _sortBatches(filtered);
  const tableRegion = document.getElementById('batch-table-region');
  if (tableRegion) tableRegion.innerHTML = _renderBatchTableHtml(sorted);
  const visualRegion = document.getElementById('batch-visual-region');
  if (visualRegion) visualRegion.innerHTML = _renderBatchVisualContent(sorted);
  applyColConfig('batch-table','batches');
  _stripeBatchRows();   // after applyColConfig — it rewrites rows and would drop the band classes
  _bulkUpdateBar(_batchBulkRegion());   // active region (table vs cards/group)
  _updateBatchFilterBadge();
  _updateBatchHeaderCount(db.batches.length, filtered.length);
  _persistBatchFilters();
}

function bulkDeleteBatches(_confirmed) {
  const ids = getBulkSelected('batch-tbody');
  if (!ids.length) return;
  if (!_confirmed) {
    const imp = _batchDeleteImpact(ids);
    const tail = imp.lines.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.05244a47ce", { defaultValue: "This also affects: {{p0}}", p0: imp.lines.join('\n') }) : (`\n\nThis also affects:\n${imp.lines.join('\n')}`)) : '';
    confirmDataAction({ title: `Delete ${ids.length} batch${ids.length !== 1 ? 'es' : ''}?`, message: `${(ids.length === 1 ? 'You can recover this in Trash.' : 'You can recover these in Trash.')}${tail}`, confirmLabel: ids.length > 1 ? `Delete ${ids.length}` : 'Delete', danger: true, onConfirm: () => bulkDeleteBatches(true) });
    return;
  }
  ids.forEach(id => deleteBatch(id));
  flKeepScroll(renderBatches);
}

// Uses _BATCH_STATUSES from the top of this file. Pluralisation of
// "batch" → "batches" is handled inside bulkSetStatusPicker via the
// generic +'s' append; for the toast that produces "batchs" which
// reads slightly off, but the modal label uses our manual plural so
// the bigger surface is correct.
function bulkSetBatchesStatus(regionId) {
  bulkSetStatusPicker(
    regionId || _batchBulkRegion(),
    'batch',
    _BATCH_STATUSES,
    batchQueueStatus,
    () => { renderBatches(); batchFlushStartStock(() => { if (currentView === 'batches') renderBatches(); }); }
  );
}
// A status change outside the batch dialog (bulk Set status, the Columns view's status
// picker): batches that leave Planned are queued, then batchFlushStartStock() offers
// their stock in ONE confirmation (build 23h). A derived batch never draws.
const _batchStartedQueue = [];
function batchQueueStatus(id, patch) {
  const b = getBatch(id);
  const prev = b ? b.status : '';
  updateBatch(id, patch);
  if (b && !b.parentBatchId && patch && patch.status && typeof batchLeavesPlanned === 'function' && batchLeavesPlanned(prev, patch.status)) _batchStartedQueue.push(id);
}
function batchFlushStartStock(after) {
  const ids = _batchStartedQueue.splice(0);
  if (!ids.length || typeof confirmBatchesStartStock !== 'function') return;
  setTimeout(() => confirmBatchesStartStock(ids, { onDone: after }), 0);   // after the status dialog has closed
}

function _batchCostCardHtml(batch) {
  if ((typeof flCostHidden === 'function' && flCostHidden())) return '';   // 0267: no Batch Cost card for a Viewer with cost hidden
  if (typeof computeBatchCost !== 'function') return '';
  const c = computeBatchCost(batch);
  if (!c) return '';
  const sizeStr = c.sizeKg != null
    ? c.sizeKg.toFixed(c.sizeKg < 1 ? 4 : 2) + ' kg'
    : (batch.targetQuantity ? batch.targetQuantity + ' ' + (batch.unit || '') : '—');
  return `
    <div class="card" style="margin-bottom:16px">
      <div class="card-header">
        <h2>Batch Cost</h2>
        <span style="display:flex;align-items:center;gap:6px;font-size:11px;color:var(--text-muted)">${c.fromParent ? `From ${esc(c.fromParent.uid || 'the parent batch')}’s cost per kg${c.parentBasis === 'actual' ? ' (its lots’ prices)' : ''}` : 'Computed from current ingredient prices'}${typeof displayCurrencyControlHtml === 'function' ? ' · ' + displayCurrencyControlHtml(`renderBatchDetail('${batch.id}')`) : ''}</span>
      </div>
      <div class="card-body" style="display:grid;grid-template-columns:repeat(3,1fr);gap:14px 24px">
        <div>
          <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;margin-bottom:4px">${c.fromParent ? 'Cost / kg' : 'Formula cost / kg'}</div>
          <div style="font-size:18px;font-weight:600">${c.perKg ? formatMoney(c.perKg, c.currency) : '—'}</div>
        </div>
        <div>
          <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;margin-bottom:4px">Batch size</div>
          <div style="font-size:18px;font-weight:600">${sizeStr}</div>
        </div>
        <div>
          <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;margin-bottom:4px">Total batch cost</div>
          <div style="font-size:22px;font-weight:700;color:var(--text)">${c.total != null ? formatMoney(c.total, c.currency) : '—'}</div>
          ${(() => { const t = c.total != null ? flCostPerMadeText(batch, c.total, c.currency) : ''; return t ? `<div style="font-size:12px;color:var(--text-muted)">${esc(t)}</div>` : ''; })()}
        </div>
        ${(c.total != null && c.counted > 0 && c.perKg != null && c.sizeKg != null) ? `<div class="fl-batch-cost-parts" style="grid-column:1 / -1;font-size:12px;color:var(--text-muted)">${esc(formatMoney(c.perKg * c.sizeKg, c.currency))} of mix + ${c.countedText ? esc(c.countedText) : esc(formatMoney(c.counted, c.currency)) + ' of counted parts, priced per piece'}</div>` : ''}
        ${c.missing.length ? `<div style="grid-column:1 / -1;font-size:11px;color:var(--dk-amber-fg, #d97706)"><span class="fl-warn" aria-hidden="true"></span> ${c.missing.length} ingredient${c.missing.length>1?'s':''} could not be priced — totals may be incomplete.</div>` : ''}
        ${(c.total == null && c.perKg != null && typeof isVolUnit === 'function' && isVolUnit(batch.unit)) ? `<div style="grid-column:1 / -1;font-size:11px;color:var(--dk-amber-fg, #d97706)"><span class="fl-warn" aria-hidden="true"></span> Add a density to the formula to cost a volume (${esc(batch.unit)}) batch — cost is per kg, so the ${esc(batch.unit)} size needs a density to convert to mass.</div>` : ''}
        ${(c.total == null && c.perKg != null && batch.unit && !(typeof isMassUnit === 'function' && isMassUnit(batch.unit)) && !(typeof isVolUnit === 'function' && isVolUnit(batch.unit))) ? `<div style="grid-column:1 / -1;font-size:11px;color:var(--dk-amber-fg, #d97706)"><span class="fl-warn" aria-hidden="true"></span> Set a <strong>mass per unit</strong> (Edit → Mass per unit) to cost a ${esc(batch.unit)} batch — cost is per kg, so a count unit needs a per-unit weight to convert to mass.</div>` : ''}
        ${(c.total != null && typeof _batchUnitMassKg === 'function' && _batchUnitMassKg(batch) != null && batch.unit && !(typeof isMassUnit === 'function' && isMassUnit(batch.unit))) ? `<div style="grid-column:1 / -1;font-size:11px;color:var(--text-muted)">Size from ${(+batch.targetQuantity).toLocaleString()} ${esc(batch.unit)} × ${esc(batch.unitMass.value)} ${esc(batch.unitMass.unit)} per ${esc(batch.unit)}.</div>` : ''}
      </div>
    </div>`;
}

let _lastBatchDetailId = null;
// Back to a batch reopens the tab you left (a Stock movement's client link: its row flashes on the way back, 27l).
window._viewReturnCapturers = window._viewReturnCapturers || {};
window._viewReturnCapturers['batch-detail'] = () => (_lastBatchDetailId ? { id: _lastBatchDetailId, tab: (typeof _activeBatchTab !== 'undefined' && _activeBatchTab) || 'overview' } : null);
function renderBatchDetail(id) {
  // {id, tab} lands on a tab (the AI's open_record, a link); a bare id keeps the old rule.
  // Applied once per request: a re-render with the same params (a sort) must not pull
  // the user back to it after they changed tab.
  let _wantTab = null;
  if (id && typeof id === 'object') {
    if (!id._tabUsed) { _wantTab = id.tab || null; try { id._tabUsed = true; } catch (_) {} }
    id = id.id;
  }
  const b = getBatch(id);
  if (!b) { navigate('batches'); return; }
  const f = db.formulations.find(x => x.id === b.formulationId);
  const samples = db.samples.filter(s => s.batchId === b.id);
  // Stability jars from one batch differ only by where they are kept (dogfood 17 Dec, round 8): a Storage column
  // on the Samples table when any sample here has one.
  const _bsStore = samples.some(s => s && s.storageCondition);
  // Opening a different batch resets to Overview; an in-place re-render (e.g. after
  // recording a stock movement, which sets _activeBatchTab='stock') keeps the tab.
  if (typeof _activeBatchTab !== 'undefined') {
    if (_lastBatchDetailId !== id) _activeBatchTab = 'overview';
    _lastBatchDetailId = id;
    if (_wantTab && typeof BATCH_DETAIL_TABS !== 'undefined' && BATCH_DETAIL_TABS.includes(_wantTab)) _activeBatchTab = _wantTab;
  }

  {
    const _star = (typeof favStarHtml === 'function') ? favStarHtml('batch', b.id) + ' ' : '';
    document.getElementById('page-title').innerHTML = _star + esc(b.uid || '') + flRecordLockHtml(_projectOfRecord(b));
  }
  document.getElementById('topbar-actions').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.5f3ff1c621", { defaultValue: "<button class=\"btn btn-secondary\" onclick=\"openBatchModal('{{p0}}')\">{{p1}} Edit</button> <button class=\"btn btn-secondary\" data-of=\"always\" onclick=\"openBatchPrintConfig('{{p2}}')\" title=\"Print / Save as PDF. A batch record: as-prepared composition, procedure, and sign-off\"><img class=\"print-icon\" src=\"icns-svg/actions/printer.svg?v=c22bc95dcb\" alt=\"\"> Print</button> {{p3}} {{p4}} {{p5}} <button class=\"btn btn-secondary\" data-of=\"always\" onclick=\"openLabelPrintModal('batch',['{{p6}}'])\" title=\"Print a barcode / QR label for this batch\">{{p7}} Label</button> <button class=\"btn btn-secondary\" data-of=\"always\" onclick=\"duplicateBatchUI('{{p8}}', { open: true })\">{{p9}} Duplicate</button> {{p10}} {{p11}} <button class=\"btn btn-primary\" onclick=\"openSampleModal(null, '{{p12}}', '{{p13}}')\" title=\"Add Sample\" aria-label=\"Add Sample\">+<span class=\"tb-cta-label\">&nbsp;Sample</span></button> <button class=\"btn btn-danger\" data-of=\"always\" onclick=\"deleteBatchAndBack('{{p14}}','{{p15}}')\">✕ Delete</button>", p0: b.id, p1: ICON.edit, p2: b.id, p3: typeof openReportModal === 'function' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.558d71cb82", { defaultValue: "<button class=\"btn btn-secondary\" data-of=\"always\" onclick=\"openReportModal('batch','{{p0}}')\" title=\"Generate a batch summary report (PDF) with optional AI summary\"><img class=\"print-icon\" src=\"icns-svg/actions/report.svg?v=2a4ccf44a0\" alt=\"\"> Report</button>", p0: b.id }) : (`<button class="btn btn-secondary" data-of="always" onclick="openReportModal('batch','${b.id}')" title="Generate a batch summary report (PDF) with optional AI summary"><img class="print-icon" src="icns-svg/actions/report.svg?v=2a4ccf44a0" alt=""> Report</button>`)) : '', p4: typeof flBatchCoaUI === 'function' && Array.isArray(window.flMyCaps) && b.status && b.status !== 'Planned' && b.status !== 'Cancelled' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.6a2b42748b", { defaultValue: "<button class=\"btn btn-secondary\" data-of=\"always\" onclick=\"flBatchCoaUI('{{p0}}')\"><img class=\"print-icon\" src=\"icns-svg/actions/report.svg?v=2a4ccf44a0\" alt=\"\"> Certificate of Analysis</button>", p0: b.id }) : (`<button class="btn btn-secondary" data-of="always" onclick="flBatchCoaUI('${b.id}')"><img class="print-icon" src="icns-svg/actions/report.svg?v=2a4ccf44a0" alt=""> Certificate of Analysis</button>`)) : '', p5: typeof flShareBtnHtml === 'function' ? flShareBtnHtml('batch', b.id) : '', p6: b.id, p7: ICON.barcode, p8: b.id, p9: ICON.dup, p10: b.status && b.status !== 'Planned' && b.status !== 'Cancelled' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.6d76454a8a", { defaultValue: "<button class=\"btn btn-secondary\" data-of=\"always\" onclick=\"openBatchAddMaterialModal('{{p0}}',{rework:true})\"><img class=\"print-icon\" src=\"icns-svg/menu-bar/batches.svg?v=75566534c3\" alt=\"\"> Adjust batch</button>", p0: b.id }) : (`<button class="btn btn-secondary" data-of="always" onclick="openBatchAddMaterialModal('${b.id}',{rework:true})"><img class="print-icon" src="icns-svg/menu-bar/batches.svg?v=75566534c3" alt=""> Adjust batch</button>`)) : '', p11: typeof scReportIdsOfBatch === 'function' && scReportIdsOfBatch(b.id).length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.5055ac443e", { defaultValue: "<button class=\"btn btn-secondary\" data-of=\"always\" onclick=\"openSpecChangeModal(scForBatch('{{p0}}'))\" title=\"Change a parameter’s spec on this batch’s test reports only\"><img class=\"svg-icon\" src=\"icns-svg/menu-bar/test-reports.svg?v=c10516d302\" alt=\"\" aria-hidden=\"true\"> Change spec on its reports…</button>", p0: escJsAttr(b.id) }) : (`<button class="btn btn-secondary" data-of="always" onclick="openSpecChangeModal(scForBatch('${escJsAttr(b.id)}'))" title="Change a parameter\u2019s spec on this batch\u2019s test reports only"><img class="svg-icon" src="icns-svg/menu-bar/test-reports.svg?v=c10516d302" alt="" aria-hidden="true"> Change spec on its reports…</button>`)) : '', p12: b.formulationId, p13: b.id, p14: b.id, p15: escJsAttr(b.uid||'') }) : (`
    <button class="btn btn-secondary" onclick="openBatchModal('${b.id}')">${ICON.edit} Edit</button>
    <button class="btn btn-secondary" data-of="always" onclick="openBatchPrintConfig('${b.id}')" title="Print / Save as PDF. A batch record: as-prepared composition, procedure, and sign-off"><img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> Print</button>
    ${typeof openReportModal === 'function' ? `<button class="btn btn-secondary" data-of="always" onclick="openReportModal('batch','${b.id}')" title="Generate a batch summary report (PDF) with optional AI summary"><img class="print-icon" src="icns-svg/actions/report.svg?v=2a4ccf44a0" alt=""> Report</button>` : ''}
    ${typeof flBatchCoaUI === 'function' && Array.isArray(window.flMyCaps) && b.status && b.status !== 'Planned' && b.status !== 'Cancelled' ? `<button class="btn btn-secondary" data-of="always" onclick="flBatchCoaUI('${b.id}')"><img class="print-icon" src="icns-svg/actions/report.svg?v=2a4ccf44a0" alt=""> Certificate of Analysis</button>` : ''}
    ${typeof flShareBtnHtml === 'function' ? flShareBtnHtml('batch', b.id) : ''}
    <button class="btn btn-secondary" data-of="always" onclick="openLabelPrintModal('batch',['${b.id}'])" title="Print a barcode / QR label for this batch">${ICON.barcode} Label</button>
    <button class="btn btn-secondary" data-of="always" onclick="duplicateBatchUI('${b.id}', { open: true })">${ICON.dup} Duplicate</button>
    ${b.status && b.status !== 'Planned' && b.status !== 'Cancelled' ? `<button class="btn btn-secondary" data-of="always" onclick="openBatchAddMaterialModal('${b.id}',{rework:true})"><img class="print-icon" src="icns-svg/menu-bar/batches.svg?v=75566534c3" alt=""> Adjust batch</button>` : ''}
    ${typeof scReportIdsOfBatch === 'function' && scReportIdsOfBatch(b.id).length ? `<button class="btn btn-secondary" data-of="always" onclick="openSpecChangeModal(scForBatch('${escJsAttr(b.id)}'))" title="Change a parameter\u2019s spec on this batch\u2019s test reports only"><img class="svg-icon" src="icns-svg/menu-bar/test-reports.svg?v=c10516d302" alt="" aria-hidden="true"> Change spec on its reports…</button>` : ''}
    <button class="btn btn-primary" onclick="openSampleModal(null, '${b.formulationId}', '${b.id}')" title="Add Sample" aria-label="Add Sample">+<span class="tb-cta-label">&nbsp;Sample</span></button>
    <button class="btn btn-danger" data-of="always" onclick="deleteBatchAndBack('${b.id}','${escJsAttr(b.uid||'')}')">✕ Delete</button>
  `));

  document.getElementById('content').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.24d6a89b7f", { defaultValue: "<div class=\"breadcrumb\"> <a onclick=\"navigate('batches')\">Batches</a> <span class=\"sep\">›</span> <span>{{p0}}</span> </div> {{p1}} {{p2}} {{p3}} <!-- The same order as a formula's tabs (Jun, 22 Oct): the recipe (Composition, Procedure), then Params, Stock, Documents. --> <div class=\"tabs\" id=\"batch-tabs\"> <div class=\"tab active\" data-tab=\"overview\" onclick=\"batchTabClick('overview')\">Overview</div> <div class=\"tab\" data-tab=\"composition\" onclick=\"batchTabClick('composition')\">Composition</div> <div class=\"tab\" data-tab=\"steps\" onclick=\"batchTabClick('steps')\">Procedure</div> <div class=\"tab\" data-tab=\"params\" onclick=\"batchTabClick('params')\">Params</div> <div class=\"tab\" data-tab=\"stock\" onclick=\"batchTabClick('stock')\">Stock</div> <div class=\"tab\" data-tab=\"documents\" onclick=\"batchTabClick('documents')\">Documents</div> <div class=\"tab\" data-tab=\"history\" onclick=\"batchTabClick('history')\">{{p4}}</div> </div> <!-- Overview: the batch's facts, where it came from, how it tested and what was pulled from it. The working surfaces (composition, procedure) and reference material (files) have tabs of their own, as on the formula page; only one panel is visible at a time. --> <div id=\"tab-batch-overview\"> <div class=\"card\" style=\"margin-bottom:16px\"> <div class=\"card-body\"> <div style=\"display:flex;gap:14px;align-items:flex-start\"> {{p5}} <div style=\"flex:1;min-width:0\"> <div class=\"detail-grid\" style=\"grid-template-columns:repeat(4,1fr)\"> <div class=\"detail-field\"><div class=\"label\">ID</div><div class=\"value\">{{p6}}</div></div> <div class=\"detail-field\"><div class=\"label\">Formula</div><div class=\"value\">{{p7}}{{p8}}{{p9}}</div></div> <div class=\"detail-field\"><div class=\"label\">Status</div><div class=\"value\">{{p10}}{{p11}}{{p12}}</div></div> <div class=\"detail-field\"><div class=\"label\">Prepared</div><div class=\"value\"{{p13}}>{{p14}}</div></div> <div class=\"detail-field\" style=\"grid-column:span 2\"><div class=\"label\">Description</div><div class=\"value\">{{p15}}</div></div> <div class=\"detail-field\"><div class=\"label\">Prepared By</div><div class=\"value\">{{p16}}</div></div> <div class=\"detail-field\"><div class=\"label\">Target Quantity</div><div class=\"value\">{{p17}}</div></div> {{p18}} {{p19}} {{p20}} {{p21}} {{p22}} {{p23}} {{p24}} {{p25}} {{p26}} <div class=\"detail-field\"><div class=\"label\">Process</div><div class=\"value\">{{p27}}</div></div> <div class=\"detail-field\"><div class=\"label\">Equipment</div><div class=\"value\">{{p28}}</div></div> <div class=\"detail-field\"><div class=\"label\">Notes</div><div class=\"value\">{{p29}}</div></div> {{p30}} {{p31}} </div> </div></div> {{p32}} </div> </div> {{p33}} {{p34}} {{p35}} {{p36}} {{p37}} <div class=\"card\"> <div class=\"card-header\"> <h2>Samples ({{p38}})</h2> <div style=\"display:flex;gap:8px;align-items:center\"> {{p39}} <button class=\"btn btn-primary btn-sm\" data-tour=\"batch.add-sample\" onclick=\"openSampleModal(null,'{{p40}}','{{p41}}')\">+ Add Sample</button> </div> </div> <div class=\"table-wrap\"> <table id=\"batch-samples-table\"> <thead><tr> {{p42}} {{p43}} {{p44}} {{p45}} {{p46}} {{p47}} {{p48}} {{p49}} <th>Actions</th> </tr></thead> <tbody> {{p50}} </tbody> </table> </div> </div> {{p51}} </div><!-- /#tab-batch-overview --> <div id=\"tab-batch-composition\" style=\"display:none\">{{p52}}</div> <div id=\"tab-batch-params\" style=\"display:none\">{{p53}}</div> <div id=\"tab-batch-steps\" style=\"display:none\">{{p54}}</div> <div id=\"tab-batch-stock\" style=\"display:none\">{{p55}}</div> <!-- Documents: attachments only, kept out of Overview as on the formula page. --> <div id=\"tab-batch-documents\" style=\"display:none\">{{p56}}</div> <div id=\"tab-batch-history\" style=\"display:none\">{{p57}}</div>", p0: esc(b.uid), p1: typeof flTalkBarHtml === 'function' ? flTalkBarHtml('batch', b) : '', p2: typeof batchOwesStock === 'function' && batchOwesStock(b) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.48e27d1c1c", { defaultValue: "<div class=\"batch-owes-stock\" style=\"display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 12px;padding:10px 14px;border-radius:8px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);color:var(--dk-amber-fg, #92400e);font-size:13px\"> <span style=\"flex:1;min-width:220px\"><strong>Ingredients not taken from stock yet.</strong> This batch is {{p0}}, but its stock was not taken when it started.</span> <button class=\"btn btn-primary btn-sm\" onclick=\"batchTakeOwedStock('{{p1}}', () => renderBatchDetail('{{p2}}'))\">Take stock now</button> </div>", p0: esc(b.status), p1: escJsAttr(b.id), p2: escJsAttr(b.id) }) : (`<div class="batch-owes-stock" style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 12px;padding:10px 14px;border-radius:8px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);color:var(--dk-amber-fg, #92400e);font-size:13px">
      <span style="flex:1;min-width:220px"><strong>Ingredients not taken from stock yet.</strong> This batch is ${esc(b.status)}, but its stock was not taken when it started.</span>
      <button class="btn btn-primary btn-sm" onclick="batchTakeOwedStock('${escJsAttr(b.id)}', () => renderBatchDetail('${escJsAttr(b.id)}'))">Take stock now</button>
    </div>`)) : '', p3: typeof flBatchAlertsHtml === 'function' ? flBatchAlertsHtml(b) : '', p4: typeof flHistoryTabLabel === 'function' ? flHistoryTabLabel('batch', b.id) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.2fb19372fb", { defaultValue: "History" }) : ('History')), p5: coverThumbDetail(b), p6: uidBadge(b.uid), p7: f ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('formulation-detail','${f.id}')" data-formula-popover-id="${f.id}">${esc(f.name)}</a>` : flMissingRefHtml('formulation', b.formulationId), p8: typeof flBatchUnapprovedTagHtml === 'function' ? flBatchUnapprovedTagHtml(b) : '', p9: typeof flBatchVersionTagHtml === 'function' ? flBatchVersionTagHtml(b) : '', p10: batchStatusBadge(b.status), p11: typeof flBatchHoldTagHtml === 'function' ? flBatchHoldTagHtml(b) : '', p12: typeof flBatchReworkTagHtml === 'function' ? flBatchReworkTagHtml(b) : '', p13: b.tzOffset?` title="${esc(b.tzOffset)}"`:'', p14: esc(_fmtDateTime(b.preparedDate, b.preparedTime)), p15: esc(b.description||'—'), p16: esc(b.preparedBy||'—'), p17: b.targetQuantity != null ? esc(b.targetQuantity + ' ' + (b.unit||'')) : '—', p18: (b.unitMass && flHasNum(b.unitMass.value) && +b.unitMass.value > 0 && b.unit && !(typeof isMassUnit === 'function' && isMassUnit(b.unit))) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.7d0e99f5b8", { defaultValue: "<div class=\"detail-field\"><div class=\"label\">Mass per unit</div><div class=\"value\">{{p0}} {{p1}} per {{p2}}</div></div>", p0: esc(String(b.unitMass.value)), p1: esc(b.unitMass.unit || ''), p2: esc(b.unit || 'unit') }) : (`<div class="detail-field"><div class="label">Mass per unit</div><div class="value">${esc(String(b.unitMass.value))} ${esc(b.unitMass.unit || '')} per ${esc(b.unit || 'unit')}</div></div>`)) : '', p19: (typeof batchBestByISO === 'function' && batchBestByISO(b, f)) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.ff44b2c658", { defaultValue: "<div class=\"detail-field\"><div class=\"label\">Best by</div><div class=\"value\"{{p0}}>{{p1}}{{p2}}{{p3}}</div></div>", p0: batchBestByAdjusted(b) ? '' : ` title="Prepared date + the formula's ${esc(String(f.shelfLifeMonths))}-month shelf life"`, p1: shelfLifeBadgeHtml(batchBestByISO(b, f)), p2: batchBestByTagHtml(b, f), p3: typeof batchLotsWarnHtml === 'function' ? batchLotsWarnHtml(b, batchBestByISO(b, f)) : '' }) : (`<div class="detail-field"><div class="label">Best by</div><div class="value"${batchBestByAdjusted(b) ? '' : ` title="Prepared date + the formula's ${esc(String(f.shelfLifeMonths))}-month shelf life"`}>${shelfLifeBadgeHtml(batchBestByISO(b, f))}${batchBestByTagHtml(b, f)}${typeof batchLotsWarnHtml === 'function' ? batchLotsWarnHtml(b, batchBestByISO(b, f)) : ''}</div></div>`)) : '', p20: b.actualYield != null && b.actualYield !== '' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.5efe448341", { defaultValue: "<div class=\"detail-field\"><div class=\"label\">Actual Yield</div><div class=\"value\">{{p0}} {{p1}}{{p2}}</div>{{p3}}</div>", p0: b.actualYield, p1: esc(b.unit||''), p2: _batchYieldPctHtml(b, true), p3: (() => { const o = _batchYieldOver(b); return o ? `<div class="fl-yield-over-note">Above the ${esc(String(+o.ceiling.toFixed(4)))} ${esc(o.unit)} ${o.basis === 'inputs' ? 'of logged inputs' : 'mass target'}: a batch can’t weigh more than went in. Check the number or unit.</div>` : ''; })() }) : (`<div class="detail-field"><div class="label">Actual Yield</div><div class="value">${b.actualYield} ${esc(b.unit||'')}${_batchYieldPctHtml(b, true)}</div>${(() => { const o = _batchYieldOver(b); return o ? `<div class="fl-yield-over-note">Above the ${esc(String(+o.ceiling.toFixed(4)))} ${esc(o.unit)} ${o.basis === 'inputs' ? 'of logged inputs' : 'mass target'}: a batch can’t weigh more than went in. Check the number or unit.</div>` : ''; })()}</div>`)) : '', p21: (function(){
            const av = _batchActualVolume(b);
            if (!av) return '';
            const volStr = _fmtBatchVol(av.liters);
            const temp = (b.densityTemp != null && String(b.densityTemp).trim() !== '') ? ` @ ${esc(String(b.densityTemp))} °C` : '';
            let sub, title;
            if (av.source === 'measured') {
              // Volume is the ground truth; the dual is its density = mass ÷ volume.
              const d = parseFloat(b.measuredDensity), m = _batchActualMassKg(b);
              const impliedD = (m && av.liters > 0) ? m.kg / av.liters : null;
              if (isFinite(d) && d > 0 && impliedD != null) {
                // Density also logged → cross-check the two.
                const rel = Math.abs(impliedD - d) / d;
                sub = rel > 0.02
                  ? `measured · implied ${+impliedD.toFixed(3)} vs entered ${+d} g/mL`
                  : `measured · density ${+d} g/mL ✓`;
                title = 'Directly measured volume. Implied density (actual mass ÷ volume) cross-checked against the entered density.';
              } else if (impliedD != null) {
                // Only volume → derive and record the density.
                sub = `measured · density ${+impliedD.toFixed(3)} g/mL`;
                title = 'Directly measured volume (ground-truth reading). Density = actual mass ÷ this volume.';
              } else {
                // Volume but no actual mass to divide by.
                sub = 'measured';
                title = 'Directly measured volume (graduated vessel) — the ground-truth reading.';
              }
            } else {
              sub = `${av.mass.amount} ${esc(av.mass.unit)} ÷ ${+av.density} g/mL`;
              title = "Derived: actual mass ÷ measured finished-product density. Not a sum of per-ingredient volumes (those aren't additive).";
            }
            return `<div class="detail-field"><div class="label">Actual Volume</div><div class="value" title="${esc(title)}">${volStr}${temp} <span style="font-size:11px;color:var(--text-muted)">(${sub})</span></div></div>`;
          })(), p22: (function(){
            // No actual volume → an ESTIMATE at the formula's finished density,
            // in grey, labelled, never pretending to be a measurement.
            const ev = _batchEstimatedVolume(b);
            if (!ev) return '';
            return `<div class="detail-field"><div class="label">Est. Volume</div><div class="value" style="color:var(--text-muted)" title="${esc(_batchEstimatedVolumeTitle(ev))}">≈ ${_fmtBatchVol(ev.liters)} <span style="font-size:11px">(${ev.mass === 'actual' ? 'actual mass' : 'target mass'} ÷ formula density${ev.batchUid ? ', ' + esc(ev.batchUid) : ''})</span></div></div>`;
          })(), p23: (function(){
            // Actual Mass — surfaced for VOLUME-unit batches, where it's new
            // info (a mass-unit batch already shows its mass as Actual Yield).
            // For a volume batch mass = measured volume × density; that's the
            // conserved, additive quantity that carries into downstream analysis.
            if (!(typeof isVolUnit === 'function' && isVolUnit(b.unit))) return '';
            const m = _batchActualMassKg(b);
            if (!m) return '';
            const kg = m.kg;
            const disp = kg >= 1 ? `${+kg.toFixed(3)} kg` : `${+(kg * 1000).toFixed(1)} g`;
            const est = m.source === 'vol-density' && m.densitySource === 'estimate';
            const title = m.source === 'vol-density'
              ? `Actual mass = measured volume × ${m.densitySource === 'measured' ? 'measured density' : "the formula's estimated density"}. Mass is the conserved, additive quantity (volume isn't) — enter a measured density for an exact figure.`
              : 'Actual mass of the batch.';
            return `<div class="detail-field"><div class="label">Actual Mass</div><div class="value" title="${esc(title)}">${disp}${est ? ' <span style="font-size:11px;color:var(--dk-faint, #94a3b8)" title="from the formula’s estimated density — record a measured density for an exact mass">≈</span>' : ''}</div></div>`;
          })(), p24: (function(){
            const ad = _batchActualDensity(b);
            if (!ad) return '';
            const temp = (b.densityTemp != null && String(b.densityTemp).trim() !== '') ? ` <span style="font-size:11px;color:var(--text-muted)">@ ${esc(String(b.densityTemp))} °C</span>` : '';
            const note = ad.source === 'measured' ? '' : ' <span style="font-size:11px;color:var(--text-muted)">(from measured volume)</span>';
            const title = ad.source === 'measured' ? 'Measured density of the finished blend (used to derive actual volume).' : 'Density implied by the measured volume: actual mass ÷ measured volume.';
            // Learn loop: offer to make this the formula's finished density
            // (planning density for volume-targeted batches) unless it already is.
            const fdv = f && f.finishedDensity ? parseFloat(f.finishedDensity.value) : NaN;
            const isCurrent = f && f.finishedDensity && f.finishedDensity.batchId === b.id && Math.abs(fdv - ad.value) < 5e-5;
            const adopt = isCurrent
              ? ` <span style="font-size:11px;color:var(--dk-green-fg, #15803d)" title="This batch's density is the formula's finished density — volume-targeted batches scale by it.">✓ formula finished density</span>`
              : ` <button type="button" class="btn btn-secondary btn-sm btn-mini" style="padding:1px 7px;font-size:11px;margin-left:6px" onclick="_batchAdoptDensityToFormula('${escJsAttr(b.id)}')" title="Make this the formula's finished density, so a volume-targeted batch (e.g. 250 mL) weighs out exactly instead of by the ideal-mix estimate.">Use as formula finished density</button>`;
            return `<div class="detail-field"><div class="label">Density</div><div class="value" title="${esc(title)}">${+ad.value.toFixed(4)} g/mL${temp}${note}${adopt}</div></div>`;
          })(), p25: (function(){
            // Make-up-to-volume close-out: a volume-target batch whose as-prepared
            // rows resolve to a real mass, with no finished-product measurement yet
            // → one click records "made up to the mark" as the measured volume,
            // which yields the finished density (mass ÷ mark) and the adopt offer.
            if (!(typeof isVolUnit === 'function' && isVolUnit(b.unit))) return '';
            const q = parseFloat(b.targetQuantity);
            if (!isFinite(q) || q <= 0) return '';
            if (isFinite(parseFloat(b.measuredVolume)) || isFinite(parseFloat(b.measuredDensity))) return '';
            const m = _batchActualMassKg(b);
            if (!m || m.source !== 'rows') return '';
            const L = (typeof volToL === 'function') ? volToL(b.unit) : null;
            const dens = (L && L > 0) ? m.kg / (q * L) : null;
            if (dens == null || !isFinite(dens)) return '';
            const massStr = m.kg >= 1 ? `${+m.kg.toFixed(3)} kg` : `${+(m.kg * 1000).toFixed(1)} g`;
            return `<div class="detail-field" style="grid-column:span 2"><div class="label">Made up to volume?</div><div class="value" style="font-size:12.5px">Logged inputs weigh <strong>${massStr}</strong>. If the batch was filled to the <strong>${q} ${esc(b.unit)}</strong> mark, that is a finished density of <strong>${+dens.toFixed(4)} g/mL</strong>.
              <button type="button" class="btn btn-secondary btn-sm btn-mini" style="padding:1px 8px;font-size:11px;margin-left:6px" onclick="_batchRecordMadeUpToVolume('${escJsAttr(b.id)}')" title="Record ${q} ${esc(b.unit)} as the measured volume of this batch — the density then derives from the logged masses.">Record ${q} ${esc(b.unit)} as measured volume</button></div></div>`;
          })(), p26: b.targetQuantity != null && typeof entityCostValueHtml === 'function' && !(typeof flCostHidden === 'function' && flCostHidden()) ? `<div class="detail-field"><div class="label">${b.costOverride != null && b.costOverride !== '' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.ac400a1b6d", { defaultValue: "Cost" }) : ('Cost')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.0655ec891b", { defaultValue: "Cost at current prices" }) : ('Cost at current prices'))}</div><div class="value">${entityCostValueHtml(Object.assign({ kind: 'batch', id: b.id, qty: b.targetQuantity, unit: b.unit }, _batchCostQty(b), { formula: ((typeof flBatchFormula === 'function' && flBatchFormula(b)) || f), override: b.costOverride, overrideCcy: b.costOverrideCcy, note: b.costOverrideNote }))}</div></div>` : '', p27: esc(b.process||'—'), p28: (function(){
            const list = _batchInitialEquipment(b);
            if (!list.length) return '—';
            return list.map(e => (typeof equipmentRefHtml === 'function') ? equipmentRefHtml(e.name, e.equipmentId, { withGlyph: false }) : esc(e.name)).join(', ');
          })(), p29: esc(b.notes||'—'), p30: b.procedureNote ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.06f7f45c52", { defaultValue: "<div class=\"detail-field\"><div class=\"label\">Deviation</div><div class=\"value\">{{p0}}{{p1}}</div></div>", p0: esc(b.procedureNote), p1: _batchDeviationByHtml(b) ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:2px">${_batchDeviationByHtml(b)}</div>` : '' }) : (`<div class="detail-field"><div class="label">Deviation</div><div class="value">${esc(b.procedureNote)}${_batchDeviationByHtml(b) ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:2px">${_batchDeviationByHtml(b)}</div>` : ''}</div></div>`)) : '', p31: (Array.isArray(b.processFactors) && b.processFactors.filter(x => x && x.name && x.value != null && x.value !== '').length) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.3b71dd525a", { defaultValue: "<div class=\"detail-field\" style=\"grid-column:span 4\"><div class=\"label\">Process factors (DOE inputs)</div><div class=\"value\">{{p0}}</div></div>", p0: b.processFactors.filter(x => x && x.name && x.value != null && x.value !== '').map(x => `${esc(x.name)} = <strong>${esc(String(x.value))}</strong>${x.unit ? ' ' + esc(x.unit) : ''}`).join(' &nbsp;·&nbsp; ') }) : (`<div class="detail-field" style="grid-column:span 4"><div class="label">Process factors (DOE inputs)</div><div class="value">${b.processFactors.filter(x => x && x.name && x.value != null && x.value !== '').map(x => `${esc(x.name)} = <strong>${esc(String(x.value))}</strong>${x.unit ? ' ' + esc(x.unit) : ''}`).join(' &nbsp;·&nbsp; ')}</div></div>`)) : '', p32: typeof renderEntityAuditFooterHtml === 'function' ? renderEntityAuditFooterHtml('batch', b.id, { historyJs: "batchTabClick('history')" }) : '', p33: (typeof _tpPinnedChipsHtml === 'function' && _tpPinnedChipsHtml('batch', b)) ? `<div style="margin:-6px 0 16px">${_tpPinnedChipsHtml('batch', b)}</div>` : '', p34: _batchLineageCardHtml(b), p35: typeof batchBlendLineageCardHtml === 'function' ? batchBlendLineageCardHtml(b) : '', p36: typeof batchBlendChildrenCardHtml === 'function' ? batchBlendChildrenCardHtml(b) : '', p37: _batchPerformanceCardHtml(b), p38: samples.length, p39: typeof openInListBtnHtml === 'function' ? openInListBtnHtml('samples', samples) : '', p40: b.formulationId, p41: b.id, p42: thSort('batchSamples','uid','ID'), p43: thSort('batchSamples','name','Sample #'), p44: thSort('batchSamples','preparedDate','Prepared'), p45: thSort('batchSamples','preparedBy','Prepared By'), p46: thSort('batchSamples','quantity','Quantity'), p47: _bsStore ? thSort('batchSamples','storageCondition','Storage') : '', p48: thSort('batchSamples','status','Status'), p49: thSort('batchSamples','tests','Tests'), p50: samples.length ? sortData(samples, 'batchSamples', (s, col) => {
              if (col === 'tests') return db.testResults.filter(t => t.sampleId === s.id).length;
              if (col === 'quantity') { const q = parseFloat(s.quantity); return Number.isFinite(q) ? q : -1; }
              if (col === 'name') return s.name || s.uid || '';
              return s[col] ?? '';
            }).map(s => {
              const tests = db.testResults.filter(t => t.sampleId === s.id);
              return `<tr data-row-id="${s.id}">
                <td>${uidBadge(s.uid)}</td>
                <td><a style="color:var(--primary);cursor:pointer" onclick="navigate('sample-detail','${s.id}')" data-sample-popover-id="${s.id}">${esc(s.uid||'—')}</a>${s.name ? `<div style="font-size:11px;color:var(--text-muted);margin-top:2px">${esc(s.name)}</div>` : ''}</td>
                <td>${esc(s.preparedDate ||'—')}</td>
                <td>${esc(s.preparedBy||'—')}</td>
                <td>${s.quantity != null ? esc(s.quantity + ' ' + (s.unit||'')) : '—'}</td>
                ${_bsStore ? `<td class="fl-val">${esc(s.storageCondition || '—')}</td>` : ''}
                <td>${sampleStatusBadge(s.status)}</td>
                <td>${tests.length}</td>
                <td style="white-space:nowrap">
                  <button class="btn btn-secondary btn-sm btn-icon" onclick="navigate('sample-detail','${s.id}')" title="Open">${ICON.open}</button>
                  <button class="btn btn-danger btn-sm btn-icon" onclick="confirmDeleteSampleFromBatch('${s.id}','${b.id}')"><span class="fl-cross" aria-hidden="true"></span></button>
                </td>
              </tr>`;
            }).join('') : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.ea9638a34c", { defaultValue: "<tr class=\"empty-row\"><td colspan=\"8\">No samples linked to this batch yet.</td></tr>" }) : ('<tr class="empty-row"><td colspan="8">No samples linked to this batch yet.</td></tr>')), p51: typeof renderNotebookHtml === 'function' ? renderNotebookHtml('batch', b.id) : '', p52: _batchActualCompositionCardHtml(b, f), p53: typeof renderTheoreticalParamsHtml === 'function' ? renderTheoreticalParamsHtml('batch', b) : '', p54: _batchProcedureCardHtml(b, f), p55: typeof batchStockTabHtml === 'function' ? batchStockTabHtml(b, f) : '', p56: typeof attachSectionHtml === 'function' ? attachSectionHtml('batch', b.id) : '', p57: typeof flHistoryPanelHtml === 'function' ? flHistoryPanelHtml('batch', b.id, { hostId: 'batch-history' }) : '' }) : (`
    <div class="breadcrumb">
      <a onclick="navigate('batches')">Batches</a>
      <span class="sep">›</span>
      <span>${esc(b.uid)}</span>
    </div>
    ${typeof flTalkBarHtml === 'function' ? flTalkBarHtml('batch', b) : ''}

    ${typeof batchOwesStock === 'function' && batchOwesStock(b) ? `<div class="batch-owes-stock" style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 12px;padding:10px 14px;border-radius:8px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);color:var(--dk-amber-fg, #92400e);font-size:13px">
      <span style="flex:1;min-width:220px"><strong>Ingredients not taken from stock yet.</strong> This batch is ${esc(b.status)}, but its stock was not taken when it started.</span>
      <button class="btn btn-primary btn-sm" onclick="batchTakeOwedStock('${escJsAttr(b.id)}', () => renderBatchDetail('${escJsAttr(b.id)}'))">Take stock now</button>
    </div>` : ''}
    ${typeof flBatchAlertsHtml === 'function' ? flBatchAlertsHtml(b) : ''}
    <!-- The same order as a formula's tabs (Jun, 22 Oct): the recipe (Composition, Procedure), then Params, Stock, Documents. -->
    <div class="tabs" id="batch-tabs">
      <div class="tab active" data-tab="overview" onclick="batchTabClick('overview')">Overview</div>
      <div class="tab" data-tab="composition" onclick="batchTabClick('composition')">Composition</div>
      <div class="tab" data-tab="steps" onclick="batchTabClick('steps')">Procedure</div>
      <div class="tab" data-tab="params" onclick="batchTabClick('params')">Params</div>
      <div class="tab" data-tab="stock" onclick="batchTabClick('stock')">Stock</div>
      <div class="tab" data-tab="documents" onclick="batchTabClick('documents')">Documents</div>
      <div class="tab" data-tab="history" onclick="batchTabClick('history')">${typeof flHistoryTabLabel === 'function' ? flHistoryTabLabel('batch', b.id) : 'History'}</div>
    </div>

    <!-- Overview: the batch's facts, where it came from, how it tested and
         what was pulled from it. The working surfaces (composition, procedure)
         and reference material (files) have tabs of their own, as on the
         formula page; only one panel is visible at a time. -->
    <div id="tab-batch-overview">
    <div class="card" style="margin-bottom:16px">
      <div class="card-body">
        <div style="display:flex;gap:14px;align-items:flex-start">
        ${coverThumbDetail(b)}
        <div style="flex:1;min-width:0">
        <div class="detail-grid" style="grid-template-columns:repeat(4,1fr)">
          <div class="detail-field"><div class="label">ID</div><div class="value">${uidBadge(b.uid)}</div></div>
          <div class="detail-field"><div class="label">Formula</div><div class="value">${f ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('formulation-detail','${f.id}')" data-formula-popover-id="${f.id}">${esc(f.name)}</a>` : flMissingRefHtml('formulation', b.formulationId)}${(typeof flBatchUnapprovedTagHtml === 'function' ? flBatchUnapprovedTagHtml(b) : '')}${(typeof flBatchVersionTagHtml === 'function' ? flBatchVersionTagHtml(b) : '')}</div></div>
          <div class="detail-field"><div class="label">Status</div><div class="value">${batchStatusBadge(b.status)}${typeof flBatchHoldTagHtml === 'function' ? flBatchHoldTagHtml(b) : ''}${typeof flBatchReworkTagHtml === 'function' ? flBatchReworkTagHtml(b) : ''}</div></div>
          <div class="detail-field"><div class="label">Prepared</div><div class="value"${b.tzOffset?` title="${esc(b.tzOffset)}"`:''}>${esc(_fmtDateTime(b.preparedDate, b.preparedTime))}</div></div>
          <div class="detail-field" style="grid-column:span 2"><div class="label">Description</div><div class="value">${esc(b.description||'—')}</div></div>
          <div class="detail-field"><div class="label">Prepared By</div><div class="value">${esc(b.preparedBy||'—')}</div></div>
          <div class="detail-field"><div class="label">Target Quantity</div><div class="value">${b.targetQuantity != null ? esc(b.targetQuantity + ' ' + (b.unit||'')) : '—'}</div></div>
          ${(b.unitMass && flHasNum(b.unitMass.value) && +b.unitMass.value > 0 && b.unit && !(typeof isMassUnit === 'function' && isMassUnit(b.unit))) ? `<div class="detail-field"><div class="label">Mass per unit</div><div class="value">${esc(String(b.unitMass.value))} ${esc(b.unitMass.unit || '')} per ${esc(b.unit || 'unit')}</div></div>` : ''}
          ${(typeof batchBestByISO === 'function' && batchBestByISO(b, f)) ? `<div class="detail-field"><div class="label">Best by</div><div class="value"${batchBestByAdjusted(b) ? '' : ` title="Prepared date + the formula's ${esc(String(f.shelfLifeMonths))}-month shelf life"`}>${shelfLifeBadgeHtml(batchBestByISO(b, f))}${batchBestByTagHtml(b, f)}${typeof batchLotsWarnHtml === 'function' ? batchLotsWarnHtml(b, batchBestByISO(b, f)) : ''}</div></div>` : ''}
          ${b.actualYield != null && b.actualYield !== '' ? `<div class="detail-field"><div class="label">Actual Yield</div><div class="value">${b.actualYield} ${esc(b.unit||'')}${_batchYieldPctHtml(b, true)}</div>${(() => { const o = _batchYieldOver(b); return o ? `<div class="fl-yield-over-note">Above the ${esc(String(+o.ceiling.toFixed(4)))} ${esc(o.unit)} ${o.basis === 'inputs' ? 'of logged inputs' : 'mass target'}: a batch can’t weigh more than went in. Check the number or unit.</div>` : ''; })()}</div>` : ''}
          ${(function(){
            const av = _batchActualVolume(b);
            if (!av) return '';
            const volStr = _fmtBatchVol(av.liters);
            const temp = (b.densityTemp != null && String(b.densityTemp).trim() !== '') ? ` @ ${esc(String(b.densityTemp))} °C` : '';
            let sub, title;
            if (av.source === 'measured') {
              // Volume is the ground truth; the dual is its density = mass ÷ volume.
              const d = parseFloat(b.measuredDensity), m = _batchActualMassKg(b);
              const impliedD = (m && av.liters > 0) ? m.kg / av.liters : null;
              if (isFinite(d) && d > 0 && impliedD != null) {
                // Density also logged → cross-check the two.
                const rel = Math.abs(impliedD - d) / d;
                sub = rel > 0.02
                  ? `measured · implied ${+impliedD.toFixed(3)} vs entered ${+d} g/mL`
                  : `measured · density ${+d} g/mL ✓`;
                title = 'Directly measured volume. Implied density (actual mass ÷ volume) cross-checked against the entered density.';
              } else if (impliedD != null) {
                // Only volume → derive and record the density.
                sub = `measured · density ${+impliedD.toFixed(3)} g/mL`;
                title = 'Directly measured volume (ground-truth reading). Density = actual mass ÷ this volume.';
              } else {
                // Volume but no actual mass to divide by.
                sub = 'measured';
                title = 'Directly measured volume (graduated vessel) — the ground-truth reading.';
              }
            } else {
              sub = `${av.mass.amount} ${esc(av.mass.unit)} ÷ ${+av.density} g/mL`;
              title = "Derived: actual mass ÷ measured finished-product density. Not a sum of per-ingredient volumes (those aren't additive).";
            }
            return `<div class="detail-field"><div class="label">Actual Volume</div><div class="value" title="${esc(title)}">${volStr}${temp} <span style="font-size:11px;color:var(--text-muted)">(${sub})</span></div></div>`;
          })()}
          ${(function(){
            // No actual volume → an ESTIMATE at the formula's finished density,
            // in grey, labelled, never pretending to be a measurement.
            const ev = _batchEstimatedVolume(b);
            if (!ev) return '';
            return `<div class="detail-field"><div class="label">Est. Volume</div><div class="value" style="color:var(--text-muted)" title="${esc(_batchEstimatedVolumeTitle(ev))}">≈ ${_fmtBatchVol(ev.liters)} <span style="font-size:11px">(${ev.mass === 'actual' ? 'actual mass' : 'target mass'} ÷ formula density${ev.batchUid ? ', ' + esc(ev.batchUid) : ''})</span></div></div>`;
          })()}
          ${(function(){
            // Actual Mass — surfaced for VOLUME-unit batches, where it's new
            // info (a mass-unit batch already shows its mass as Actual Yield).
            // For a volume batch mass = measured volume × density; that's the
            // conserved, additive quantity that carries into downstream analysis.
            if (!(typeof isVolUnit === 'function' && isVolUnit(b.unit))) return '';
            const m = _batchActualMassKg(b);
            if (!m) return '';
            const kg = m.kg;
            const disp = kg >= 1 ? `${+kg.toFixed(3)} kg` : `${+(kg * 1000).toFixed(1)} g`;
            const est = m.source === 'vol-density' && m.densitySource === 'estimate';
            const title = m.source === 'vol-density'
              ? `Actual mass = measured volume × ${m.densitySource === 'measured' ? 'measured density' : "the formula's estimated density"}. Mass is the conserved, additive quantity (volume isn't) — enter a measured density for an exact figure.`
              : 'Actual mass of the batch.';
            return `<div class="detail-field"><div class="label">Actual Mass</div><div class="value" title="${esc(title)}">${disp}${est ? ' <span style="font-size:11px;color:var(--dk-faint, #94a3b8)" title="from the formula’s estimated density — record a measured density for an exact mass">≈</span>' : ''}</div></div>`;
          })()}
          ${(function(){
            const ad = _batchActualDensity(b);
            if (!ad) return '';
            const temp = (b.densityTemp != null && String(b.densityTemp).trim() !== '') ? ` <span style="font-size:11px;color:var(--text-muted)">@ ${esc(String(b.densityTemp))} °C</span>` : '';
            const note = ad.source === 'measured' ? '' : ' <span style="font-size:11px;color:var(--text-muted)">(from measured volume)</span>';
            const title = ad.source === 'measured' ? 'Measured density of the finished blend (used to derive actual volume).' : 'Density implied by the measured volume: actual mass ÷ measured volume.';
            // Learn loop: offer to make this the formula's finished density
            // (planning density for volume-targeted batches) unless it already is.
            const fdv = f && f.finishedDensity ? parseFloat(f.finishedDensity.value) : NaN;
            const isCurrent = f && f.finishedDensity && f.finishedDensity.batchId === b.id && Math.abs(fdv - ad.value) < 5e-5;
            const adopt = isCurrent
              ? ` <span style="font-size:11px;color:var(--dk-green-fg, #15803d)" title="This batch's density is the formula's finished density — volume-targeted batches scale by it.">✓ formula finished density</span>`
              : ` <button type="button" class="btn btn-secondary btn-sm btn-mini" style="padding:1px 7px;font-size:11px;margin-left:6px" onclick="_batchAdoptDensityToFormula('${escJsAttr(b.id)}')" title="Make this the formula's finished density, so a volume-targeted batch (e.g. 250 mL) weighs out exactly instead of by the ideal-mix estimate.">Use as formula finished density</button>`;
            return `<div class="detail-field"><div class="label">Density</div><div class="value" title="${esc(title)}">${+ad.value.toFixed(4)} g/mL${temp}${note}${adopt}</div></div>`;
          })()}
          ${(function(){
            // Make-up-to-volume close-out: a volume-target batch whose as-prepared
            // rows resolve to a real mass, with no finished-product measurement yet
            // → one click records "made up to the mark" as the measured volume,
            // which yields the finished density (mass ÷ mark) and the adopt offer.
            if (!(typeof isVolUnit === 'function' && isVolUnit(b.unit))) return '';
            const q = parseFloat(b.targetQuantity);
            if (!isFinite(q) || q <= 0) return '';
            if (isFinite(parseFloat(b.measuredVolume)) || isFinite(parseFloat(b.measuredDensity))) return '';
            const m = _batchActualMassKg(b);
            if (!m || m.source !== 'rows') return '';
            const L = (typeof volToL === 'function') ? volToL(b.unit) : null;
            const dens = (L && L > 0) ? m.kg / (q * L) : null;
            if (dens == null || !isFinite(dens)) return '';
            const massStr = m.kg >= 1 ? `${+m.kg.toFixed(3)} kg` : `${+(m.kg * 1000).toFixed(1)} g`;
            return `<div class="detail-field" style="grid-column:span 2"><div class="label">Made up to volume?</div><div class="value" style="font-size:12.5px">Logged inputs weigh <strong>${massStr}</strong>. If the batch was filled to the <strong>${q} ${esc(b.unit)}</strong> mark, that is a finished density of <strong>${+dens.toFixed(4)} g/mL</strong>.
              <button type="button" class="btn btn-secondary btn-sm btn-mini" style="padding:1px 8px;font-size:11px;margin-left:6px" onclick="_batchRecordMadeUpToVolume('${escJsAttr(b.id)}')" title="Record ${q} ${esc(b.unit)} as the measured volume of this batch — the density then derives from the logged masses.">Record ${q} ${esc(b.unit)} as measured volume</button></div></div>`;
          })()}
          ${b.targetQuantity != null && typeof entityCostValueHtml === 'function' && !(typeof flCostHidden === 'function' && flCostHidden()) ? `<div class="detail-field"><div class="label">${b.costOverride != null && b.costOverride !== '' ? 'Cost' : 'Cost at current prices'}</div><div class="value">${entityCostValueHtml(Object.assign({ kind: 'batch', id: b.id, qty: b.targetQuantity, unit: b.unit }, _batchCostQty(b), { formula: ((typeof flBatchFormula === 'function' && flBatchFormula(b)) || f), override: b.costOverride, overrideCcy: b.costOverrideCcy, note: b.costOverrideNote }))}</div></div>` : ''}
          <div class="detail-field"><div class="label">Process</div><div class="value">${esc(b.process||'—')}</div></div>
          <div class="detail-field"><div class="label">Equipment</div><div class="value">${(function(){
            const list = _batchInitialEquipment(b);
            if (!list.length) return '—';
            return list.map(e => (typeof equipmentRefHtml === 'function') ? equipmentRefHtml(e.name, e.equipmentId, { withGlyph: false }) : esc(e.name)).join(', ');
          })()}</div></div>
          <div class="detail-field"><div class="label">Notes</div><div class="value">${esc(b.notes||'—')}</div></div>
          ${b.procedureNote ? `<div class="detail-field"><div class="label">Deviation</div><div class="value">${esc(b.procedureNote)}${_batchDeviationByHtml(b) ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:2px">${_batchDeviationByHtml(b)}</div>` : ''}</div></div>` : ''}
          ${(Array.isArray(b.processFactors) && b.processFactors.filter(x => x && x.name && x.value != null && x.value !== '').length) ? `<div class="detail-field" style="grid-column:span 4"><div class="label">Process factors (DOE inputs)</div><div class="value">${b.processFactors.filter(x => x && x.name && x.value != null && x.value !== '').map(x => `${esc(x.name)} = <strong>${esc(String(x.value))}</strong>${x.unit ? ' ' + esc(x.unit) : ''}`).join(' &nbsp;·&nbsp; ')}</div></div>` : ''}
        </div>
        </div></div>
        ${typeof renderEntityAuditFooterHtml === 'function' ? renderEntityAuditFooterHtml('batch', b.id, { historyJs: "batchTabClick('history')" }) : ''}
      </div>
    </div>

    ${(typeof _tpPinnedChipsHtml === 'function' && _tpPinnedChipsHtml('batch', b)) ? `<div style="margin:-6px 0 16px">${_tpPinnedChipsHtml('batch', b)}</div>` : ''}

    ${_batchLineageCardHtml(b)}

    ${typeof batchBlendLineageCardHtml === 'function' ? batchBlendLineageCardHtml(b) : ''}
    ${typeof batchBlendChildrenCardHtml === 'function' ? batchBlendChildrenCardHtml(b) : ''}

    ${_batchPerformanceCardHtml(b)}

    <div class="card">
      <div class="card-header">
        <h2>Samples (${samples.length})</h2>
        <div style="display:flex;gap:8px;align-items:center">
          ${typeof openInListBtnHtml === 'function' ? openInListBtnHtml('samples', samples) : ''}
          <button class="btn btn-primary btn-sm" data-tour="batch.add-sample" onclick="openSampleModal(null,'${b.formulationId}','${b.id}')">+ Add Sample</button>
        </div>
      </div>
      <div class="table-wrap">
        <table id="batch-samples-table">
          <thead><tr>
            ${thSort('batchSamples','uid','ID')}
            ${thSort('batchSamples','name','Sample #')}
            ${thSort('batchSamples','preparedDate','Prepared')}
            ${thSort('batchSamples','preparedBy','Prepared By')}
            ${thSort('batchSamples','quantity','Quantity')}
            ${_bsStore ? thSort('batchSamples','storageCondition','Storage') : ''}
            ${thSort('batchSamples','status','Status')}
            ${thSort('batchSamples','tests','Tests')}
            <th>Actions</th>
          </tr></thead>
          <tbody>
            ${samples.length ? sortData(samples, 'batchSamples', (s, col) => {
              if (col === 'tests') return db.testResults.filter(t => t.sampleId === s.id).length;
              if (col === 'quantity') { const q = parseFloat(s.quantity); return Number.isFinite(q) ? q : -1; }
              if (col === 'name') return s.name || s.uid || '';
              return s[col] ?? '';
            }).map(s => {
              const tests = db.testResults.filter(t => t.sampleId === s.id);
              return `<tr data-row-id="${s.id}">
                <td>${uidBadge(s.uid)}</td>
                <td><a style="color:var(--primary);cursor:pointer" onclick="navigate('sample-detail','${s.id}')" data-sample-popover-id="${s.id}">${esc(s.uid||'—')}</a>${s.name ? `<div style="font-size:11px;color:var(--text-muted);margin-top:2px">${esc(s.name)}</div>` : ''}</td>
                <td>${esc(s.preparedDate ||'—')}</td>
                <td>${esc(s.preparedBy||'—')}</td>
                <td>${s.quantity != null ? esc(s.quantity + ' ' + (s.unit||'')) : '—'}</td>
                ${_bsStore ? `<td class="fl-val">${esc(s.storageCondition || '—')}</td>` : ''}
                <td>${sampleStatusBadge(s.status)}</td>
                <td>${tests.length}</td>
                <td style="white-space:nowrap">
                  <button class="btn btn-secondary btn-sm btn-icon" onclick="navigate('sample-detail','${s.id}')" title="Open">${ICON.open}</button>
                  <button class="btn btn-danger btn-sm btn-icon" onclick="confirmDeleteSampleFromBatch('${s.id}','${b.id}')"><span class="fl-cross" aria-hidden="true"></span></button>
                </td>
              </tr>`;
            }).join('') : '<tr class="empty-row"><td colspan="8">No samples linked to this batch yet.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>

    ${typeof renderNotebookHtml === 'function' ? renderNotebookHtml('batch', b.id) : ''}
    </div><!-- /#tab-batch-overview -->

    <div id="tab-batch-composition" style="display:none">${_batchActualCompositionCardHtml(b, f)}</div>

    <div id="tab-batch-params" style="display:none">${typeof renderTheoreticalParamsHtml === 'function' ? renderTheoreticalParamsHtml('batch', b) : ''}</div>

    <div id="tab-batch-steps" style="display:none">${_batchProcedureCardHtml(b, f)}</div>

    <div id="tab-batch-stock" style="display:none">${typeof batchStockTabHtml === 'function' ? batchStockTabHtml(b, f) : ''}</div>

    <!-- Documents: attachments only, kept out of Overview as on the formula page. -->
    <div id="tab-batch-documents" style="display:none">${typeof attachSectionHtml === 'function' ? attachSectionHtml('batch', b.id) : ''}</div>
    <div id="tab-batch-history" style="display:none">${typeof flHistoryPanelHtml === 'function' ? flHistoryPanelHtml('batch', b.id, { hostId: 'batch-history' }) : ''}</div>`));

  // Restore the active tab: Overview for a newly opened batch; the same tab on an
  // in-place re-render (a composition edit, a step added, a stock movement).
  if (typeof batchTabClick === 'function') batchTabClick(typeof _activeBatchTab !== 'undefined' ? _activeBatchTab : 'overview');

  // Populate attachments list async (IDB) — runs after the
  // detail page's synchronous render has painted.
  if (typeof attachRenderInto === 'function') {
    requestAnimationFrame(() => {
      attachRenderInto(`attach-list-${b.id}`, 'batch', b.id);
    });
  }
}

// Lineage card on the batch detail page. Answers two questions:
//   Upstream:   "where did this batch come from?" — chain of ancestors
//               via parentBatchId, oldest-first.
//   Downstream: "what was derived from this batch?" — every descendant
//               batch (children + grandchildren + …), indented by depth.
// "Derive new batch" button pre-fills the batch modal with this batch as
// parent and the same formula as default, so the next step in a workflow
// (split, fire, coat, test) is one click away. Hidden entirely when the
// batch has no parent AND no descendants — most batches start as
// origin-only; we only earn the card by becoming a node in a chain.
function _batchLineageCardHtml(b) {
  const ancestors   = (typeof getBatchAncestors   === 'function') ? getBatchAncestors(b.id)   : [];
  const descendants = (typeof getBatchDescendants === 'function') ? getBatchDescendants(b.id) : [];
  const hasParent  = !!b.parentBatchId;
  const hasMissingParent = hasParent && !db.batches.find(x => x.id === b.parentBatchId);

  // The Derive action is always available, even on origin-only batches —
  // it's the primary way to grow a lineage. The card itself only renders
  // when there's *something* lineage-related to show OR when this is
  // explicitly worth exposing. We always render so the Derive button is
  // discoverable; lab users without a chain still benefit from the
  // shortcut.

  const formulaName = (id) => {
    const f = db.formulations.find(x => x.id === id);
    return f ? esc(f.name) : '—';
  };

  // A repeat or scale-up made with Duplicate (DF-1216 S1): which batch it repeats, at what size, and one click to
  // compare the two runs side by side.
  const rep = b.repeatOf ? db.batches.find(x => x && x.id === b.repeatOf && !x._trashed) : null;
  const _sz = x => x && x.targetQuantity != null && x.targetQuantity !== '' ? `${+x.targetQuantity} ${esc(x.unit || '')}`.trim() : '';
  const repeatHtml = rep ? `<div style="font-size:13px;margin-top:${hasParent ? 8 : 0}px">Repeat of <a style="color:var(--primary);cursor:pointer;font-weight:500" translate="no" onclick="navigate('batch-detail','${escJsAttr(rep.id)}')">${esc(rep.uid || 'a batch')}</a>${_sz(rep) ? ` at ${_sz(rep)}` : ''}${_sz(b) && _sz(rep) !== _sz(b) ? `, this one ${_sz(b)}` : ''}. <a style="color:var(--primary);cursor:pointer" onclick="navigate('batches',{compareIds:['${escJsAttr(rep.id)}','${escJsAttr(b.id)}']})">Compare the two</a></div>` : '';
  const _blendUp = !hasParent && typeof flBlendParentsOf === 'function' ? flBlendParentsOf(b) : [];
  const _blendOut = (db.batches || []).filter(x => x && x.id !== b.id && !x._trashed && !x.deletedAt && typeof flBlendTook === 'function' && flBlendTook(x, b.id));
  const upstreamHtml = (!hasParent && rep) ? repeatHtml : _blendUp.length
    ? `<div style="font-size:13px">Blend of ${_blendUp.map(p => p.batch ? `<a style="color:var(--primary);cursor:pointer;font-weight:500" translate="no" onclick="navigate('batch-detail','${escJsAttr(p.batch.id)}')">${esc(p.batch.uid || 'a batch')}</a>` : 'a deleted batch').join(' and ')}</div>`
    : !hasParent
    ? `<div style="color:var(--text-muted);font-size:13px">Origin batch — not derived from another.</div>`
    : hasMissingParent
      ? `<div style="color:var(--dk-amber-fg, #d97706);font-size:13px"><span class="fl-warn" aria-hidden="true"></span> Parent batch ${flMissingRefHtml('batch', b.parentBatchId, 'missing (permanently deleted).')}</div>`
      : `<div style="display:flex;flex-direction:column;gap:4px">
          ${ancestors.map((a, i) => `
            <div style="display:flex;align-items:center;gap:8px;padding-left:${i * 16}px">
              <span style="color:var(--dk-faint, #94a3b8);font-size:13px;font-family:ui-monospace,monospace">${i === 0 ? '┌' : '├'}─</span>
              <a style="color:var(--primary);cursor:pointer;font-weight:500" onclick="navigate('batch-detail','${a.id}')">${esc(a.uid)}</a>
              <span style="color:var(--text-muted);font-size:12px">${formulaName(a.formulationId)}</span>
              ${a.process ? `<span class="badge badge-blue" style="font-size:10.5px">via ${esc(a.process)}</span>` : ''}
            </div>`).join('')}
          <div style="display:flex;align-items:center;gap:8px;padding-left:${ancestors.length * 16}px">
            <span style="color:var(--dk-faint, #94a3b8);font-size:13px;font-family:ui-monospace,monospace">└─</span>
            <span style="font-weight:600">${esc(b.uid)} <span style="color:var(--text-muted);font-weight:400;font-size:12px">(this batch)</span></span>
            ${b.process ? `<span class="badge badge-blue" style="font-size:10.5px">via ${esc(b.process)}</span>` : ''}
          </div>
        </div>`;

  // Intermediates (dogfood 17 Dec, round 8): the batches of a sub-formula that went into this one ("From batch" on an
  // as-prepared row), and the batches that took this one in. A recall walks both; the card names them too.
  const _imIn = (typeof flIntermediateSourcesOf === 'function' ? flIntermediateSourcesOf(b) : []).filter(x => x.src);
  const _imOut = (db.batches || []).filter(x => x && x.id !== b.id && !x._trashed && !x.deletedAt
    && (x.actualComposition || []).some(c => c && c.fromBatchId === b.id && c.formulationId));
  const _imQty = (x, c) => { const q = typeof flIntermediateQty === 'function' ? flIntermediateQty(x, c) : null; return q ? `${+(+q.amount).toFixed(3)} ${esc(q.unit || '')}` : ''; };
  const _imRow = (x, word, qty) => `<div style="display:flex;align-items:center;gap:8px;font-size:13px">
      <span style="color:var(--text-muted);font-size:12px;min-width:58px">${word}</span>
      <a style="color:var(--primary);cursor:pointer;font-weight:500" translate="no" onclick="navigate('batch-detail','${escJsAttr(x.id)}')">${esc(x.uid || 'a batch')}</a>
      <span style="color:var(--text-muted);font-size:12px">${formulaName(x.formulationId)}</span>
      ${qty ? `<span class="fl-val" style="color:var(--text-muted);font-size:11.5px;margin-left:auto">${qty}</span>` : ''}
    </div>`;
  const imInHtml = _imIn.length ? `<div style="display:flex;flex-direction:column;gap:4px;margin-top:8px">${_imIn.map(x => _imRow(x.src, 'Made with', _imQty(b, x.row))).join('')}</div>` : '';
  const imOutHtml = _imOut.length ? `<div style="display:flex;flex-direction:column;gap:4px;margin-top:${descendants.length ? 8 : 0}px">${_imOut.map(x => _imRow(x, 'Used in', _imQty(x, (x.actualComposition || []).find(c => c && c.fromBatchId === b.id)))).join('')}</div>` : '';

  const blendOutHtml = _blendOut.length ? `<div style="display:flex;flex-direction:column;gap:4px;margin-top:${descendants.length || _imOut.length ? 8 : 0}px">${_blendOut.map(x => { const r = flBlendParentsOf(x).find(p => p.batchId === b.id); return _imRow(x, 'Blended in', r && r.amount > 0 ? `${+(+r.amount).toFixed(3)} ${esc(r.unit)}` : ''); }).join('')}</div>` : '';
  const downstreamHtml = !descendants.length
    ? (imOutHtml || blendOutHtml ? '' : `<div style="color:var(--text-muted);font-size:13px">No batches derived from this one yet.</div>`)
    : `<div style="display:flex;flex-direction:column;gap:4px">
        ${descendants.map(({ batch: d, depth }) => {
          const sampleCount = db.samples.filter(s => s.batchId === d.id).length;
          const testCount   = db.testResults.filter(t => {
            const samp = db.samples.find(s => s.id === t.sampleId);
            return samp && samp.batchId === d.id;
          }).length;
          return `<div style="display:flex;align-items:center;gap:8px;padding-left:${(depth - 1) * 16}px;font-size:13px">
            <span style="color:var(--dk-faint, #94a3b8);font-family:ui-monospace,monospace">${'└─'}</span>
            <a style="color:var(--primary);cursor:pointer;font-weight:500" onclick="navigate('batch-detail','${d.id}')">${esc(d.uid)}</a>
            <span style="color:var(--text-muted);font-size:12px">${formulaName(d.formulationId)}</span>
            ${d.process ? `<span class="badge badge-blue" style="font-size:10.5px">via ${esc(d.process)}</span>` : ''}
            <span style="color:var(--text-muted);font-size:11.5px;margin-left:auto">${sampleCount} sample${sampleCount===1?'':'s'}${testCount ? ` · ${testCount} test${testCount===1?'':'s'}` : ''}</span>
          </div>`;
        }).join('')}
       </div>`;

  return `<div class="card" style="margin-bottom:16px">
    <div class="card-header">
      <h2>Lineage</h2>
      <button class="btn btn-primary btn-sm" onclick="deriveBatchFrom('${b.id}')" title="Create a new batch that uses this one as input (split, fire, coat, etc.)">+ Derive new batch</button>
    </div>
    <div class="card-body" style="display:grid;grid-template-columns:1fr 1fr;gap:24px">
      <div>
        <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;margin-bottom:8px;font-weight:600">Upstream</div>
        ${(imInHtml && !hasParent && !rep) ? '' : upstreamHtml}${imInHtml}
      </div>
      <div>
        <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;margin-bottom:8px;font-weight:600">Downstream (${descendants.length + _imOut.length + _blendOut.length})</div>
        ${downstreamHtml}${imOutHtml}${blendOutHtml}
      </div>
    </div>
  </div>`;
}

// Open the batch modal pre-filled to create a child of `parentId`. The
// formula defaults to the parent's formula so "split into 10 discs" is
// one save away; the user can override for transformations that change
// the material identity ("Fire @ 1400°C" might point at a new formula).
function deriveBatchFrom(parentId) {
  const parent = getBatch(parentId);
  if (!parent) return;
  openBatchModal(null, parent.formulationId, parent.id);
}

// Procedure card on the batch detail page. Shows the formula's default
// steps read-only by default; clicking "Customize" copies them to the
// batch as `stepsOverride`, after which they're locally editable on this
// batch only (reorder, edit, delete). "Reset to formula default" removes
// the override.
function _batchProcedureCardHtml(b, f) {
  const hasOverride = Array.isArray(b.stepsOverride);
  const steps = hasOverride ? b.stepsOverride : (f?.steps || []);
  const headerNote = hasOverride
    ? `<span class="badge badge-blue" style="margin-left:8px;font-size:11px" title="This batch's procedure has been customized">Override</span>`
    : `<span style="margin-left:8px;font-size:11px;color:var(--text-muted)" title="Shows the formula's default procedure">following formula default</span>`;

  const stepsRender = !steps.length
    ? `<div style="text-align:center;color:var(--text-muted);padding:24px">No procedure steps recorded yet.</div>`
    : (hasOverride
        ? _batchOverrideStepsHtml(b, steps)
        : _readonlyStepsHtml(steps));

  const actions = hasOverride
    ? `<button class="btn btn-primary btn-sm" onclick="openBatchStepModal('${b.id}')">+ Add Step</button>
       <button class="btn btn-secondary btn-sm" onclick="resetBatchProcedureToFormula('${b.id}')" title="Discard the override and follow the formula's steps again"><span class="fl-ar fl-undo"></span> Reset to formula</button>`
    : (f?.steps?.length
        ? `<button class="btn btn-secondary btn-sm" onclick="customizeBatchProcedure('${b.id}')" title="Copy the formula's steps into this batch so you can edit them locally">${ICON.edit} Customize for this batch</button>`
        : `<button class="btn btn-primary btn-sm" onclick="customizeBatchProcedure('${b.id}')" title="Start a procedure unique to this batch">+ Add custom procedure</button>`);

  const noteField = hasOverride
    ? `<div style="margin-top:12px">
        <label style="font-size:11px;letter-spacing:normal;color:var(--text-muted);font-weight:600;display:block;margin-bottom:4px">Procedure note <span style="font-weight:400">(why this batch deviates)</span></label>
        <input id="batch-proc-note" value="${esc(b.procedureNote || '')}" placeholder="e.g. tested single-stage emulsification instead of two-stage"
               onchange="saveBatchProcedureNote('${b.id}', this.value)"
               style="width:100%;padding:6px 10px;border:1px solid var(--border);border-radius:10px;font-size:13px" />
        ${_batchDeviationByHtml(b) ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:4px">${_batchDeviationByHtml(b)}</div>` : ''}
       </div>`
    : '';

  return `<div class="card" style="margin-bottom:16px">
    <div class="card-header">
      <h2>Procedure ${headerNote}</h2>
      <div style="display:flex;gap:6px">${actions}</div>
    </div>
    <div class="card-body">${stepsRender}${noteField}</div>
  </div>`;
}

// Read-only render of the formula's default steps when the batch hasn't
// overridden them. Compact card list, no action buttons.
function _readonlyStepsHtml(steps) {
  return steps.map((s, idx) => {
    const ingChips = (s.ingredientIds || []).map(id => db.ingredients.find(x => x.id === id)).filter(Boolean)
      .map(ing => `<a onclick="navigate('ingredient-detail','${ing.id}')" style="display:inline-flex;align-items:center;padding:2px 8px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:9999px;font-size:11.5px;color:var(--dk-blue-fg, #1e3a8a);cursor:pointer;text-decoration:none">${esc(ing.name)}</a>`);
    const subChips = (s.subFormulaIds || []).map(id => db.formulations.find(g => g.id === id)).filter(Boolean)
      .map(sub => `<a onclick="navigate('formulation-detail','${sub.id}')" data-formula-popover-id="${sub.id}" style="display:inline-flex;align-items:center;padding:2px 8px;background:var(--dk-violet-bg, #f5f3ff);border:1px solid var(--dk-violet-line, #ddd6fe);border-radius:9999px;font-size:11.5px;color:var(--dk-violet-fg, #6d28d9);cursor:pointer;text-decoration:none;font-style:italic"><span class="fl-tri fl-tri-down"></span> ${esc(sub.name || sub.uid || '—')}</a>`);
    const chips = [...ingChips, ...subChips].join(' ');
    return `<div style="display:flex;gap:12px;align-items:start;padding:12px;border:1px solid var(--border);border-radius:8px;margin-bottom:8px;background:var(--dk-subtle, #f8fafc)">
      <div class="step-num">${idx+1}</div>
      <div style="flex:1">
        <div class="step-title" style="font-weight:500;margin-bottom:4px">${esc(s.description||'')}</div>
        ${chips ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:4px">${chips}</div>` : ''}
        <div style="display:flex;gap:16px;font-size:12px;color:var(--text-muted)">
          ${flStepCondHtml(s)}
          ${s.equipment ? (typeof equipmentRefHtml === 'function' ? equipmentRefHtml(s.equipment, s.equipmentId) : `⚙︎ ${esc(s.equipment)}`) : ''}
        </div>
        ${s.notes ? `<div style="margin-top:4px;font-size:12px;color:var(--text-muted)">${esc(s.notes)}</div>` : ''}
      </div>
    </div>`;
  }).join('');
}

// Editable override render — drag handles, edit/delete buttons, plus
// data-batch-id so the existing _stepListDrop handler routes saves to
// moveBatchStepByDrag instead of moveStepByDrag.
function _batchOverrideStepsHtml(b, steps) {
  return `<div id="steps-list" data-batch-id="${b.id}"
    ondragover="_stepListDragOver(event)"
    ondrop="_stepListDrop(event)">
    ${steps.map((s, idx) => {
      const ingChips = (s.ingredientIds || []).map(id => db.ingredients.find(x => x.id === id)).filter(Boolean)
        .map(ing => `<a onclick="navigate('ingredient-detail','${ing.id}')" style="display:inline-flex;align-items:center;padding:2px 8px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:9999px;font-size:11.5px;color:var(--dk-blue-fg, #1e3a8a);cursor:pointer;text-decoration:none">${esc(ing.name)}</a>`);
      const subChips = (s.subFormulaIds || []).map(id => db.formulations.find(g => g.id === id)).filter(Boolean)
        .map(sub => `<a onclick="navigate('formulation-detail','${sub.id}')" data-formula-popover-id="${sub.id}" style="display:inline-flex;align-items:center;padding:2px 8px;background:var(--dk-violet-bg, #f5f3ff);border:1px solid var(--dk-violet-line, #ddd6fe);border-radius:9999px;font-size:11.5px;color:var(--dk-violet-fg, #6d28d9);cursor:pointer;text-decoration:none;font-style:italic"><span class="fl-tri fl-tri-down"></span> ${esc(sub.name || sub.uid || '—')}</a>`);
      const chips = [...ingChips, ...subChips].join(' ');
      return `<div class="step-row" draggable="true" data-step-idx="${idx}"
        ondragstart="_stepDragStart(event)" ondragend="_stepDragEnd(event)"
        style="display:flex;gap:12px;align-items:start;padding:12px;border:1px solid var(--border);border-radius:8px;margin-bottom:8px;background:var(--dk-surface, #fff)">
        <div style="display:flex;flex-direction:row;align-items:center;gap:8px">
          <span class="step-drag-grip desktop-only" title="Drag to reorder" style="cursor:grab;color:var(--dk-dim, #cbd5e1);font-size:18px;line-height:1;user-select:none">⠿</span>
          <div class="step-num">${idx+1}</div>
        </div>
        <div style="flex:1">
          <div class="step-title" style="font-weight:500;margin-bottom:4px">${esc(s.description||'')}${s.rework ? ` <span class="badge" style="font-size:10.5px;font-weight:600;background:var(--dk-amber-bg, #fffbeb);color:var(--dk-amber-fg, #92400e);margin-left:4px">${s.rework.afterTestId ? 'Rework' : 'Adjustment'} · ${esc(flLocalDay(s.rework.at))}</span>` : ''}</div>
          ${chips ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:4px">${chips}</div>` : ''}
          <div style="display:flex;gap:16px;font-size:12px;color:var(--text-muted)">
            ${flStepCondHtml(s)}
            ${s.equipment ? (typeof equipmentRefHtml === 'function' ? equipmentRefHtml(s.equipment, s.equipmentId) : `⚙︎ ${esc(s.equipment)}`) : ''}
          </div>
          ${s.notes ? `<div style="margin-top:4px;font-size:12px;color:var(--text-muted)">${esc(s.notes)}</div>` : ''}
        </div>
        <div style="display:flex;gap:4px">
          <button class="btn btn-secondary btn-sm btn-icon" onclick="openBatchStepModal('${b.id}',${idx})" title="Edit">${ICON.edit}</button>
          <button class="btn btn-danger btn-sm btn-icon" onclick="deleteBatchStep('${b.id}',${idx})" title="Remove"><span class="fl-cross" aria-hidden="true"></span></button>
        </div>
      </div>`;
    }).join('')}
  </div>`;
}

function customizeBatchProcedure(bId) {
  const b = getBatch(bId);
  if (!b) return;
  const f = db.formulations.find(x => x.id === b.formulationId);
  // Copy formula's steps (deep-clone via JSON) as the starting override.
  // If no formula steps yet, start with an empty array — user can build from scratch.
  const seed = f?.steps ? JSON.parse(JSON.stringify(f.steps)) : [];
  updateBatch(bId, { stepsOverride: seed });
  renderBatchDetail(bId);
}

function resetBatchProcedureToFormula(bId, _confirmed) {
  if (!_confirmed) { confirmDataAction({ title: 'Reset procedure', message: 'Discard this batch\'s procedure override and follow the formula\'s default steps again?', confirmLabel: 'Reset', danger: true, onConfirm: () => resetBatchProcedureToFormula(bId, true) }); return; }
  const b = getBatch(bId);
  if (!b) return;
  const next = { ...b };
  delete next.stepsOverride;
  delete next.procedureNote;
  // Persist via updateBatch which only merges; we need full replacement for delete.
  // Use a direct write to db.batches plus saveDB() for the delete semantics.
  const i = db.batches.findIndex(x => x.id === bId);
  if (i >= 0) {
    if (typeof now === 'function') next.updatedAt = now();
    db.batches[i] = next;
    saveDB();
    if (typeof _proHook === 'function') _proHook('batch', 'update', db.batches[i]);
    if (typeof _audit === 'function') _audit('update', 'batch', bId, 'Reset procedure override to formula default');
  }
  renderBatchDetail(bId);
}

// Who noted a deviation and when (DF-1216 S4: one unsigned free-text line was the whole record of a step run off spec).
// An equipment's max batch ("50 kg", "200 L") against a batch's size, both in mass or both in volume. Text to say, or ''.
function _batchOverCapacity(eqList, qty, unit) {
  const M = { mg: 0.001, g: 1, kg: 1000, lb: 453.59237, oz: 28.3495, t: 1e6, ton: 1e6 }, V = { ml: 1, mL: 1, l: 1000, L: 1000, gal: 3785.41 };
  const base = (n, u) => { u = String(u || '').trim(); return M[u] != null ? { k: 'm', v: n * M[u] } : V[u] != null ? { k: 'v', v: n * V[u] } : null; };
  const q = base(parseFloat(qty), unit);
  if (!q || !isFinite(q.v)) return '';
  for (const x of (eqList || [])) {
    const e = x && x.equipmentId ? (db.equipment || []).find(y => y && y.id === x.equipmentId) : null;
    const m = e && String(e.maxBatch || '').match(/^\s*([\d.]+)\s*([A-Za-z]+)\s*$/);
    const cap = m ? base(parseFloat(m[1]), m[2]) : null;
    if (cap && cap.k === q.k && q.v > cap.v * 1.0001) return `${+qty} ${unit} is more than ${e.name} holds (max ${String(e.maxBatch).trim()}).`;
  }
  return '';
}
function saveBatchProcedureNote(bId, note) {
  const t = (note || '').trim();
  updateBatch(bId, { procedureNote: t, procedureNoteBy: t ? (typeof flMyName === 'function' ? flMyName() : '') : '', procedureNoteAt: t ? (typeof now === 'function' ? now() : new Date().toISOString()) : '' });
  if (typeof renderBatchDetail === 'function' && typeof currentView !== 'undefined' && currentView === 'batch-detail') renderBatchDetail(bId);
}
function _batchDeviationByHtml(b) {
  if (!b || !b.procedureNote || !(b.procedureNoteBy || b.procedureNoteAt)) return '';
  const day = b.procedureNoteAt ? (typeof flLocalDay === 'function' ? flLocalDay(b.procedureNoteAt) : String(b.procedureNoteAt).slice(0, 10)) : '';
  return [b.procedureNoteBy ? 'Noted by ' + esc(b.procedureNoteBy) : 'Noted', day ? esc(day) : ''].filter(Boolean).join(' · ');
}

function openBatchStepModal(bId, rowIdx) {
  const b = getBatch(bId);
  if (!b || !Array.isArray(b.stepsOverride)) return;
  const s = rowIdx != null ? b.stepsOverride[rowIdx] : null;
  const initialIngIds = Array.isArray(s?.ingredientIds) ? s.ingredientIds : [];
  const initialSubIds = Array.isArray(s?.subFormulaIds) ? s.subFormulaIds : [];
  const _procTemplates = (db.procedureTemplates || []).slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.d813b417ae", { defaultValue: "{{p0}} Step (batch override)", p0: s ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.a029c6f6bc", { defaultValue: "Edit" }) : ('Edit')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.d6e1bb9ca7", { defaultValue: "Add" }) : ('Add')) }) : (`${s ? 'Edit' : 'Add'} Step (batch override)`)), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.6f6ec6ed74", { defaultValue: "<div class=\"form-grid\"> {{p0}} <div class=\"form-group span-2\"> <label>Step Description *</label> <textarea id=\"st-desc\" style=\"min-height:80px\">{{p1}}</textarea> </div> <div class=\"form-group span-2\"> <label>Ingredients / Sub-formulas Used</label> <div style=\"display:flex;gap:6px;align-items:center;margin-bottom:6px\"> <select id=\"st-ing-picker\" data-parent-formula-id=\"{{p2}}\" style=\"flex:1\"> {{p3}} </select> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"addStepIngredient()\">+ Add</button> </div> <div id=\"st-ing-chips\" style=\"display:flex;flex-wrap:wrap;gap:6px;min-height:24px\"> {{p4}}{{p5}} </div> </div> <div class=\"form-group\"><label>Duration (min)</label><input id=\"st-dur\" type=\"number\" step=\"1\" value=\"{{p6}}\" /></div> <div class=\"form-group\"><label>Temperature (°C)</label><input id=\"st-temp\" type=\"number\" step=\"0.1\" data-unit=\"°C\" value=\"{{p7}}\" /></div> <div class=\"form-group span-2\"><label>Equipment</label>{{p8}}{{p9}}</div> <div class=\"form-group span-2\"><label>Mixing Speed (RPM)</label><input id=\"st-rpm\" type=\"number\" value=\"{{p10}}\" /></div> <div class=\"form-group span-2\"><label>Notes / Critical Points</label><textarea id=\"st-notes\">{{p11}}</textarea></div> </div>", p0: _procTemplates.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.2fd0e4cd0a", { defaultValue: "<div class=\"form-group span-2\"> <label>Use preset <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">(optional; fills the fields below from a saved step preset)</span></label> <select id=\"st-template\" onchange=\"if(this.value){applyProcedureTemplate(this.value); this.value='';}\"> <option value=\"\">— Pick a saved preset —</option> {{p0}} </select> </div>", p0: _procTemplates.map(t => `<option value="${t.id}">${esc(t.name)}${t.description ? ' — ' + esc(t.description.slice(0, 50)) : ''}</option>`).join('') }) : (`<div class="form-group span-2">
        <label>Use preset <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(optional; fills the fields below from a saved step preset)</span></label>
        <select id="st-template" onchange="if(this.value){applyProcedureTemplate(this.value); this.value='';}">
          <option value="">— Pick a saved preset —</option>
          ${_procTemplates.map(t => `<option value="${t.id}">${esc(t.name)}${t.description ? ' — ' + esc(t.description.slice(0, 50)) : ''}</option>`).join('')}
        </select>
      </div>`)) : '', p1: esc(s?.description||''), p2: b.formulationId || '', p3: _stepIngredientOptions(initialIngIds, initialSubIds, b.formulationId), p4: initialIngIds.map(_stepIngredientChipHtml).join(''), p5: initialSubIds.map(_stepSubFormulaChipHtml).join(''), p6: s?.duration||'', p7: s?.temperature ?? '', p8: typeof equipmentDatalistHtml === 'function' ? equipmentDatalistHtml('equipment-suggestions') : '', p9: typeof equipmentPickerInputHtml === 'function' ? equipmentPickerInputHtml('st-eq', s?.equipment, s?.equipmentId, 'Mixer, Oven, Homogenizer…') : `<input id="st-eq" value="${esc(s?.equipment||'')}" placeholder="Mixer, Oven, Homogenizer…" />`, p10: s?.rpm||'', p11: esc(s?.notes||'') }) : (`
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
        <label>Ingredients / Sub-formulas Used</label>
        <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px">
          <select id="st-ing-picker" data-parent-formula-id="${b.formulationId || ''}" style="flex:1">
            ${_stepIngredientOptions(initialIngIds, initialSubIds, b.formulationId)}
          </select>
          <button type="button" class="btn btn-secondary btn-sm" onclick="addStepIngredient()">+ Add</button>
        </div>
        <div id="st-ing-chips" style="display:flex;flex-wrap:wrap;gap:6px;min-height:24px">
          ${initialIngIds.map(_stepIngredientChipHtml).join('')}${initialSubIds.map(_stepSubFormulaChipHtml).join('')}
        </div>
      </div>
      <div class="form-group"><label>Duration (min)</label><input id="st-dur" type="number" step="1" value="${s?.duration||''}" /></div>
      <div class="form-group"><label>Temperature (°C)</label><input id="st-temp" type="number" step="0.1" data-unit="°C" value="${s?.temperature ?? ''}" /></div>
      <div class="form-group span-2"><label>Equipment</label>${typeof equipmentDatalistHtml === 'function' ? equipmentDatalistHtml('equipment-suggestions') : ''}${typeof equipmentPickerInputHtml === 'function' ? equipmentPickerInputHtml('st-eq', s?.equipment, s?.equipmentId, 'Mixer, Oven, Homogenizer…') : `<input id="st-eq" value="${esc(s?.equipment||'')}" placeholder="Mixer, Oven, Homogenizer…" />`}</div>
      <div class="form-group span-2"><label>Mixing Speed (RPM)</label><input id="st-rpm" type="number" value="${s?.rpm||''}" /></div>
      <div class="form-group span-2"><label>Notes / Critical Points</label><textarea id="st-notes">${esc(s?.notes||'')}</textarea></div>
    </div>
  `)), () => {
    const desc = v('st-desc').trim();
    if (!desc) { flRefuse('Step description is required.', 'st-desc'); return false; }
    const ingredientIds = Array.from(document.querySelectorAll('#st-ing-chips [data-ing-id]')).map(el => el.getAttribute('data-ing-id'));
    const subFormulaIds = Array.from(document.querySelectorAll('#st-ing-chips [data-sub-id]')).map(el => el.getAttribute('data-sub-id'));
    const eqPick = (typeof equipmentPickerRead === 'function')
      ? equipmentPickerRead('st-eq') : { name: v('st-eq'), equipmentId: '' };
    const entry = { description: desc, duration: nv('st-dur'), temperature: nv('st-temp'), equipment: eqPick.name, equipmentId: eqPick.equipmentId, rpm: nv('st-rpm'), notes: v('st-notes'), ingredientIds, subFormulaIds };
    const steps = [...(b.stepsOverride || [])];
    if (rowIdx != null) steps[rowIdx] = entry; else steps.push(entry);
    updateBatch(bId, { stepsOverride: steps });
    renderBatchDetail(bId);
  });
}

function deleteBatchStep(bId, idx, _confirmed) {
  const b = getBatch(bId);
  if (!b || !Array.isArray(b.stepsOverride)) return;
  const step = b.stepsOverride[idx];
  if (!step) return;
  const desc = (step.description || '').slice(0, 60);
  if (!_confirmed) { confirmDataAction({ title: `Remove step ${idx + 1} from this batch's procedure?`, message: desc ? `"${esc(desc)}"` : '', confirmLabel: 'Remove', danger: true, onConfirm: () => deleteBatchStep(bId, idx, true) }); return; }
  const steps = [...b.stepsOverride];
  steps.splice(idx, 1);
  updateBatch(bId, { stepsOverride: steps });
  renderBatchDetail(bId);
}

function moveBatchStepByDrag(bId, fromIdx, toIdx) {
  if (fromIdx === toIdx) return;
  const b = getBatch(bId);
  if (!b || !Array.isArray(b.stepsOverride)) return;
  const steps = [...b.stepsOverride];
  if (fromIdx < 0 || fromIdx >= steps.length || toIdx < 0 || toIdx > steps.length) return;
  const [moved] = steps.splice(fromIdx, 1);
  const insertAt = fromIdx < toIdx ? toIdx - 1 : toIdx;
  steps.splice(insertAt, 0, moved);
  updateBatch(bId, { stepsOverride: steps });
  renderBatchDetail(bId);
}

function confirmDeleteSampleFromBatch(sId, bId, _confirmed) {
  const s = getSample(sId);
  if (!s) return;
  if (!_confirmed) {
    const imp = (typeof _sampleDeleteImpact === 'function') ? _sampleDeleteImpact([sId]) : { lines: [] };
    const tail = imp.lines.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.05244a47ce", { defaultValue: "This also affects: {{p0}}", p0: imp.lines.join('\n') }) : (`\n\nThis also affects:\n${imp.lines.join('\n')}`)) : '';
    confirmDataAction({ title: `Delete sample "${esc(s.uid||s.id)}"?`, message: `You can recover this in Trash.${tail}`, confirmLabel: 'Delete', danger: true, onConfirm: () => confirmDeleteSampleFromBatch(sId, bId, true) });
    return;
  }
  deleteSample(sId);
  renderBatchDetail(bId);
}

// What deleting these batches touches (build 35o). The detail page used to name
// only linked samples, and the bulk / row deletes nothing at all, though a
// delete also puts the batch's raw materials back into stock (as if it was
// never made), takes its finished goods and shipment records out of inventory,
// and leaves derived batches and blends without their parent. Lines are
// HTML-escaped; inUse drives Shift+click's no-confirm delete (js/modals.js).
function _batchDeleteImpact(ids) {
  const set = new Set(ids);
  const one = ids.length === 1;
  const plural = (n, w, pl) => `${n} ${n === 1 ? w : (pl || w + 's')}`;
  const samples = (db.samples || []).filter(s => s && set.has(s.batchId));
  const sids = new Set(samples.map(s => s.id));
  const tests = (db.testResults || []).filter(t => t && sids.has(t.sampleId));
  const derived = (db.batches || []).filter(b => b && set.has(b.parentBatchId) && !set.has(b.id));
  const blends = [
    ...(db.batches || []).filter(b => b && !set.has(b.id) && (b.sourceBlend || []).some(r => r && set.has(r.batchId))),
    ...(db.samples || []).filter(s => s && (s.sourceBlend || []).some(r => r && set.has(r.batchId))),
  ];
  const net = new Map();
  (db.stockMovements || []).forEach(m => { if (m && set.has(m.batchId)) net.set(m.ingredientId, (net.get(m.ingredientId) || 0) + (parseFloat(m.delta) || 0)); });
  const refunded = [...net.values()].filter(v => v < -1e-9).length;
  let shipments = 0; const fg = [];
  const inv = (typeof hasFeature !== 'function') || hasFeature('inventory');
  ids.forEach(id => {
    const b = (db.batches || []).find(x => x.id === id); if (!b) return;
    shipments += (b.stockLedger || []).filter(e => e && e.kind === 'shipment').length;
    if (inv && typeof _batchStockSummary === 'function') {
      try { const st = _batchStockSummary(b); if (st && st.remaining > 1e-9) fg.push(st); } catch (_) {}
    }
  });
  const uids = list => list.slice(0, 3).map(x => esc(x.uid || x.id)).join(', ') + (list.length > 3 ? `, +${list.length - 3} more` : '');
  const it = one ? 'it' : 'them';
  const lines = [];
  if (samples.length) lines.push(`• ${plural(samples.length, 'sample')}${tests.length ? ` and ${plural(tests.length, 'test report')}` : ''} keep the link and reconnect when you restore ${it}.`);
  if (derived.length) lines.push(`• ${plural(derived.length, 'derived batch', 'derived batches')} (${uids(derived)}) ${derived.length === 1 ? 'loses its' : 'lose their'} parent until you restore ${it}.`);
  if (blends.length) lines.push(`• Used in ${plural(blends.length, 'blend')} (${uids(blends)}), which lose${blends.length === 1 ? 's' : ''} that source until you restore ${it}.`);
  if (refunded) lines.push(`• The raw materials go back into stock (${plural(refunded, 'ingredient')}), as if ${one ? 'the batch was' : 'the batches were'} never made.`);
  if (fg.length || shipments) {
    const qty = (one && fg.length) ? `${(+fg[0].remaining.toFixed(3)).toLocaleString()} ${esc(fg[0].unit || '')}`.trim() + ' on hand' : (fg.length ? `${plural(fg.length, 'batch', 'batches')} with stock on hand` : '');
    lines.push(`• Finished goods leave inventory: ${[qty, shipments ? plural(shipments, 'shipment record') : ''].filter(Boolean).join(', ')}.`);
  }
  return { lines, inUse: lines.length > 0 };
}

// Detail-page Delete action — mirrors deleteFormulationAndBack / deleteIngredientAndBack.
// Soft trash (deleteBatch handles _trashPush internally), then navigates back to
// the batches list. The confirmation surfaces what stays behind: linked samples
// retain their batchId so the link auto-reconnects on restore, but they aren't
// trashed alongside; their test reports also stay. Stock movements logged
// against the batch are reversed automatically.
function deleteBatchAndBack(id, uid, _confirmed) {
  const b = getBatch(id);
  if (!b) return;
  if (!_confirmed) {
    const imp = _batchDeleteImpact([id]);
    const tail = imp.lines.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.05244a47ce", { defaultValue: "This also affects: {{p0}}", p0: imp.lines.join('\n') }) : (`\n\nThis also affects:\n${imp.lines.join('\n')}`)) : '';
    confirmDataAction({
      title: `Delete batch "${esc(uid || b.uid || id)}"?`,
      message: `You can recover this in Trash.${tail}`,
      confirmLabel: 'Delete',
      danger: true,
      onConfirm: () => deleteBatchAndBack(id, uid, true),
    });
    return;
  }
  deleteBatch(id);
  navigate('batches');
}

// Module-scope id of the batch being edited (null when creating new).
// Lets _batchBudgetUpdateOnInput() exclude the current batch from the
// sibling-sum without threading the id through DOM data attributes.
let _batchModalEditingId = null;

// openBatchModal(id, defaultFormulationId, defaultParentBatchId, draft)
//   • id              — existing batch id when editing, null when creating new
//   • defaultFormulationId — pre-select a formula on a new batch (formula
//                          detail "+ Make batch" passes this)
//   • defaultParentBatchId — pre-select a parent on a new batch (Derive
//                          flow passes this)
//   • draft           — { …form data } restored from a previous cancel.
//                       Used when the user clicked Cancel at the
//                       consumption confirm modal — we re-open the
//                       batch modal with their inputs intact instead
//                       of dumping them back to the batches list.
//                       The same shape as the form-data object built
//                       in the save callback.
//
// Field defaults follow a three-tier fallback: existing batch (edit) →
// draft (restored cancel) → default arg (caller hint) → blank. _formInit
// drives display population only; b stays the source of truth for
// "this is an edit of an existing record".
// Seed a batch Equipment-Used chip row from the new `equipmentUsedList` array,
// falling back to the legacy single `equipmentUsed`/`equipmentUsedId` so an
// existing batch still loads its one piece of equipment as a chip. Mirrors the
// step modal's initialEquip logic.
function _batchInitialEquipment(src) {
  if (!src) return [];
  if (Array.isArray(src.equipmentUsedList) && src.equipmentUsedList.length) {
    return src.equipmentUsedList.map(e => ({ name: e.name || '', equipmentId: e.equipmentId || '' })).filter(e => e.name);
  }
  return src.equipmentUsed ? [{ name: src.equipmentUsed, equipmentId: src.equipmentUsedId || '' }] : [];
}

// Smart default UNIT for a NEW batch of a formula, so the user isn't retyping
// g → kg every time. Prefer the most recent batch of THIS formula (their
// established scale); else the dominant stock unit among the formula's tracked
// ingredients (so the batch unit matches the inventory it will consume — and the
// lot auto-consume unit-matches without conversion); else 'g'.
function _smartBatchUnit(formulaId) {
  if (!formulaId) return 'g';
  const prior = (db.batches || []).filter(b => b.formulationId === formulaId && b.unit)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  if (prior.length && prior[0].unit) return prior[0].unit;
  const f = (db.formulations || []).find(x => x.id === formulaId);
  if (f) {
    const counts = {};
    (f.composition || []).forEach(c => {
      if (!c.ingredientId) return;
      const ing = (db.ingredients || []).find(i => i.id === c.ingredientId);
      if (ing && ing.stockUnit) counts[ing.stockUnit] = (counts[ing.stockUnit] || 0) + 1;
    });
    const best = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
    if (best) return best;
  }
  return 'g';
}

// Formula changed in the New Batch dropdown → re-derive the smart default unit,
// but ONLY for a new batch and ONLY if the user hasn't set the unit themselves
// (data-touched, set on any keystroke / unit pick). An existing batch keeps its
// saved unit. Also refresh the batch-budget hint, which is formula-dependent.
function _bmOnFormulaChange(formId) {
  if (typeof _bmScaleHint === 'function') setTimeout(_bmScaleHint, 0);   // the hint compares against this formula's batches
  const mr = document.getElementById('bm-missing-refs');   // rows pointing at deleted records (35m)
  if (mr && typeof flMissingRefsBannerHtml === 'function') mr.innerHTML = flMissingRefsBannerHtml(db.formulations.find(x => x.id === formId), 'batch');
  const an = document.getElementById('bm-approval-note');   // BW1: a quiet line when the formula isn't approved
  if (an && !_batchModalEditingId && typeof flBatchApprovalNoteHtml === 'function') an.innerHTML = flBatchApprovalNoteHtml(formId);
  if (!_batchModalEditingId && typeof flBatchPackageNoteFill === 'function') flBatchPackageNoteFill(formId);   // 3B: against its released package
  const u = document.getElementById('bm-unit');
  if (!_batchModalEditingId && u && u.dataset.touched !== '1') {
    u.value = _smartBatchUnit(formId);
    if (typeof _batchToggleUnitMass === 'function') _batchToggleUnitMass();
  }
  else if (typeof _batchToggleUnitMass === 'function') _batchToggleUnitMass();   // the new formula's piece mass (27e)
  if (typeof _batchBudgetUpdateOnInput === 'function') _batchBudgetUpdateOnInput();
}

// ---- Description suggestion (build 11o) -----------------------------------
// A batch description is a note on the run, and labs write them in series:
// "Pilot batch 2 — Premium Matte White", "Retail fill run 3". The suggestions,
// most specific first:
//   • parent batch set → "Derived from BATCH-0012";
//   • this formula's own description series, the run number advanced;
//   • "<formula> — batch N", N from this formula's batch count;
//   • a target bigger than any earlier batch of the formula → "Scale-up to 20 kg";
//   • the two newest descriptions with no run number, as-is (a repeat run).
// Only a number after batch / run / lot / trial / pilot / # counts as the run
// number, and the formula's own name is masked first, so "Electrolyte Drink #47
// — pilot run" is not read as run 47. Nothing here leaves the device.
const _BM_RUN_RX = /\b(batch|run|lot|trial|pilot|no\.?)(\s*#?\s*)(\d+)\b|(#\s*)(\d+)\b/i;
function _bmSuggestDescs(ctx) {
  const f = ctx.formId ? (db.formulations || []).find(x => x.id === ctx.formId) : null;
  if (!f) return [];
  const others = (db.batches || []).filter(b => b.formulationId === f.id && b.id !== ctx.editingId);
  // Editing a batch whose description is empty (Jun, 2026-10-17): its own place in the series, so
  // only the batches made before it count ("batch 4" for the fourth, not the next new one). Every
  // other batch still rules a text out.
  const self = ctx.editingId ? (db.batches || []).find(b => b.id === ctx.editingId) : null;
  const mine = self && self.createdAt ? others.filter(b => String(b.createdAt || '') < String(self.createdAt)) : others;
  const taken = new Set(others.map(b => String(b.description || '').trim().toLowerCase()).filter(Boolean));
  const out = [];
  const add = t => { t = String(t || '').trim(); if (t && !out.includes(t)) out.push(t); };
  const parent = ctx.parentId ? (db.batches || []).find(b => b.id === ctx.parentId) : null;
  if (parent) add(`Derived from ${parent.uid || 'parent batch'}`);
  // Series: newest first, one suggestion per series at its highest number + 1.
  const name = String(f.name || '').trim();
  const MASK = '\u0000';
  const series = new Map();
  mine.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).forEach(b => {
    const d = String(b.description || '').trim();
    if (!d) return;
    const masked = name ? d.split(name).join(MASK) : d;
    const m = _BM_RUN_RX.exec(masked);
    if (!m) { if (!series.has(d.toLowerCase())) series.set(d.toLowerCase(), { text: d, n: null }); return; }
    const num = parseInt(m[3] || m[5], 10), digits = (m[3] || m[5]).length;
    const at = m.index + m[0].length - digits;
    const tpl = masked.slice(0, at) + '{n}' + masked.slice(at + digits);
    const key = tpl.toLowerCase();
    const g = series.get(key) || { tpl, pad: digits, n: 0 };
    g.n = Math.max(g.n, num); g.pad = Math.max(g.pad, digits);
    series.set(key, g);
  });
  // "Pilot batch" followed by "Pilot batch 2" is one series: drop the bare one.
  const flat = t => t.replace(/\s*\{n\}/, '').split(MASK).join(name).replace(/\s+/g, ' ').trim().toLowerCase();
  const numbered = new Set([...series.values()].filter(g => g.n != null).map(g => flat(g.tpl)));
  const repeats = [];
  series.forEach(g => {
    if (g.n == null) { if (!numbered.has(g.text.replace(/\s+/g, ' ').toLowerCase())) repeats.push(g.text); return; }
    for (let k = g.n + 1; k < g.n + 1000; k++) {
      const t = g.tpl.replace('{n}', g.pad > 1 ? String(k).padStart(g.pad, '0') : String(k)).split(MASK).join(name);
      if (!taken.has(t.toLowerCase())) { add(t); break; }
    }
  });
  for (let k = mine.length + 1; k < mine.length + 1000; k++) {
    const t = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.ea03afb29e", { defaultValue: "{{p0}} — batch {{p1}}", p0: name || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.cd9b0911e5", { defaultValue: "Batch" }) : ('Batch')), p1: k }) : (`${name || 'Batch'} — batch ${k}`));
    if (!taken.has(t.toLowerCase())) { add(t); break; }
  }
  const qty = parseFloat(ctx.qty), unit = String(ctx.unit || '').trim();
  if (isFinite(qty) && qty > 0 && unit && typeof quantityToKg === 'function') {
    const kg = quantityToKg(qty, unit, f);
    const prior = mine.map(b => {
      const a = (typeof effectiveBatchAmount === 'function') ? effectiveBatchAmount(b) : { amount: parseFloat(b.targetQuantity) };
      return quantityToKg(a.amount, b.unit, f);
    }).filter(x => x != null && isFinite(x));
    if (kg != null && isFinite(kg) && prior.length && kg > Math.max(...prior)) add(`Scale-up to ${+qty.toFixed(3)} ${unit}`);
  }
  // Last: the two newest descriptions with no run number, repeated as-is.
  // They are often one-off notes ("500 h weathering of the panels"), so the
  // generic suggestions above come first.
  repeats.slice(0, 2).forEach(add);
  // Then more to cycle through (Jun, 21 Oct: Suggest "stopped advancing" when the list held one name): a repeat of
  // the formula's latest batch, a plain lab-batch number, the size, and today's date. None already used.
  const free = t => { if (!taken.has(String(t).trim().toLowerCase())) add(t); };
  if (!parent && mine.length) {
    const last = mine.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0];
    if (last && last.uid) free(`Repeat of ${last.uid}`);
  }
  free(`Lab batch ${mine.length + 1}`);
  if (isFinite(qty) && qty > 0 && unit) free(/^g$/i.test(unit) && qty >= 1000 ? `${+(qty / 1000).toFixed(3)} kg lab batch` : /^ml$/i.test(unit) && qty >= 1000 ? `${+(qty / 1000).toFixed(3)} L lab batch` : `${+qty.toFixed(3)} ${unit} lab batch`);   // 20000 g reads as 20 kg
  const d = new Date(), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  free(`${name || 'Batch'} — ${today}`);
  return out.slice(0, 8);
}
function _bmDescCtx() {
  const v = id => document.getElementById(id)?.value || '';
  return { formId: v('bm-form'), parentId: v('bm-parent'), qty: v('bm-qty'), unit: v('bm-unit'), editingId: _batchModalEditingId };
}
function bmSuggestDesc() {
  const inp = document.getElementById('bm-desc');
  if (!inp) return;
  const list = _bmSuggestDescs(_bmDescCtx());
  if (!list.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.186f918ca1", { defaultValue: "Pick a formula first." }) : ('Pick a formula first.'))); document.getElementById('bm-form')?.focus(); return; }
  // Clicked again on our own suggestion → the next one; otherwise the first.
  const cur = list.indexOf(inp.value.trim());
  inp.value = list[cur >= 0 ? (cur + 1) % list.length : 0];
  inp.focus();
  inp.select();
}
// Formula, parent or quantity changed: the placeholder follows (a typed
// description is never touched). Whichever form carries the button: a new batch, or an
// edit whose description was empty.
function _bmRefreshDescHint() {
  const inp = document.getElementById('bm-desc');
  if (!inp || !inp.parentElement || !inp.parentElement.querySelector('button[onclick="bmSuggestDesc()"]')) return;
  inp.placeholder = _bmDescPlaceholder(_bmSuggestDescs(_bmDescCtx())[0], !_batchModalEditingId);
}
// A new batch left without a description is saved with the first suggestion (Jun, 23 Oct: the grey text read as
// filled in, and the batch came out blank), so its placeholder IS that text, no "e.g.". An edit keeps "e.g.": saving
// an old batch whose description is empty doesn't write one into it.
function _bmDescPlaceholder(first, isNew) {
  if (first) return isNew ? first : 'e.g. ' + first;
  return 'e.g. Scale-up run for stability study';
}

// Edit / New Batch sections (build 32f): Lineage and Finished-product
// measurements fold away unless they already hold something, so the fields
// edited most (formula, status, quantities, yield) stay on screen.
function _bmLineageOpen(init, parentId) {
  return !!(parentId || (init?.process || '').trim()
    || (Array.isArray(init?.processFactors) && init.processFactors.some(x => x && x.name)));
}
function _bmMeasureOpen(init) {
  const has = x => x != null && String(x).trim() !== '';
  return has(init?.measuredDensity) || has(init?.densityTemp) || has(init?.measuredVolume);
}

function _bmDateInit(b, draft, init) {
  // A new batch that starts past Planned (a request's "Make the batch" opens it In Progress) is being made today, so
  // its Prepared date starts as today (8 Dec dogfood: Leo's batch from REQ-0006 had none). Planned stays blank; an
  // edit, or a draft the form saved (it carries preparedDate), keeps its own.
  if (b) return b.preparedDate || '';
  if (draft && 'preparedDate' in draft) return draft.preparedDate || '';
  return (init && init.status && init.status !== 'Planned' && typeof flTodayIso === 'function') ? flTodayIso() : '';
}
function openBatchModal(id, defaultFormulationId, defaultParentBatchId, draft) {
  const b = id ? getBatch(id) : null;
  const _formInit = b || draft || null;
  _batchModalEditingId = b?.id || null;
  _bmYieldOk = false;
  const _defaultFormId = _formInit?.formulationId || defaultFormulationId || '';
  // A new batch starts at the formula's Scale to batch, when set (dogfood 17 Dec, D1: 20 kg on the Composition tab,
  // and a blank Target Quantity in Make Batch). A seeded sub-formula scale counts too (11.6 kg of mill base).
  const _bmScale = (() => {
    if (_formInit || !_defaultFormId || typeof _compScale === 'undefined') return null;
    const st = _compScale[_defaultFormId];
    return st && st.amount > 0 && st.unit ? { amount: st.amount, unit: st.unit } : null;
  })();
  const _defaultParentId = _formInit?.parentBatchId ?? defaultParentBatchId ?? '';
  // Exclude self + every descendant from the parent picker — you can't
  // be your own ancestor. Empty for new batches.
  const _forbiddenParents = b ? new Set([b.id, ...getBatchDescendants(b.id).map(d => d.batch.id)]) : new Set();
  const _parentOptions = db.batches
    .filter(p => !_forbiddenParents.has(p.id))
    .slice()
    // String-minus-string is NaN. createdAt is ISO since the 2026
    // migration; localeCompare gives true newest-first ordering.
    .sort((x, y) => String(y.createdAt || '').localeCompare(String(x.createdAt || '')))
    .map(p => {
      const pf = db.formulations.find(f => f.id === p.formulationId);
      const label = `${p.uid} — ${pf ? pf.name : '(no formula)'}${p.description ? ' · ' + p.description.slice(0,40) : ''}`;
      return `<option value="${p.id}" ${_defaultParentId===p.id?'selected':''}>${esc(label)}</option>`;
    }).join('');
  // When creating a derived batch (new + parent set), suggest a UID
  // that extends the parent's, e.g. BTCH-004-A. Hyphen separator marks
  // "derived from" — distinct from the dot used for sample replicates.
  const _parentForUidSuggest = (!b && _defaultParentId) ? db.batches.find(p => p.id === _defaultParentId)?.uid : '';
  // Theoretical (sum-of-parts) density from the formula — only a placeholder /
  // hint for the measured-density field. It ignores mixing contraction, air and
  // temperature, so it's an estimate to type over, never the recorded value.
  const _batchFormForDens = db.formulations.find(x => x.id === _defaultFormId) || null;
  const _planDens = (typeof formulaPlanningDensity === 'function' && _batchFormForDens) ? formulaPlanningDensity(_batchFormForDens) : null;
  const _theoDens = _planDens ? _planDens.kgPerL : null;
  const _densPlaceholder = (_theoDens != null && isFinite(_theoDens)) ? (+_theoDens.toFixed(4)) + (_planDens.source === 'finished' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.703ff28f5f", { defaultValue: "(formula)" }) : (' (formula)')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.d9fb1417b1", { defaultValue: "est." }) : (' est.'))) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.2c5ad0c058", { defaultValue: "e.g. 1.02" }) : ('e.g. 1.02'));
  const _densHint = !(_theoDens != null && isFinite(_theoDens)) ? ''
    : _planDens.source === 'finished'
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.fe5d365362", { defaultValue: "Formula finished density: <strong>{{p0}} g/mL</strong> ({{p1}}{{p2}}) — volume targets scale by it.", p0: +_theoDens.toFixed(4), p1: _planDens.how === 'measured' ? 'measured' : 'entered', p2: _planDens.batchId ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.14cc0ab854", { defaultValue: "on {{p0}}", p0: esc(db.batches.find(x => x.id === _planDens.batchId)?.uid || 'a batch') }) : (' on ' + esc(db.batches.find(x => x.id === _planDens.batchId)?.uid || 'a batch'))) : '' }) : (` Formula finished density: <strong>${+_theoDens.toFixed(4)} g/mL</strong> (${_planDens.how === 'measured' ? 'measured' : 'entered'}${_planDens.batchId ? ' on ' + esc(db.batches.find(x => x.id === _planDens.batchId)?.uid || 'a batch') : ''}) — volume targets scale by it.`))
      : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.9b4bef7286", { defaultValue: "Formula estimate: <strong>{{p0}} g/mL</strong> (ideal mix — volume targets scale by it until a measured density is adopted on the formula).", p0: +_theoDens.toFixed(4) }) : (` Formula estimate: <strong>${+_theoDens.toFixed(4)} g/mL</strong> (ideal mix — volume targets scale by it until a measured density is adopted on the formula).`));
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.80a76a0e60", { defaultValue: "{{p0}} Batch", p0: b ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.a029c6f6bc", { defaultValue: "Edit" }) : ('Edit')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.c0de9c3def", { defaultValue: "New" }) : ('New')) }) : (`${b ? 'Edit' : 'New'} Batch`)), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.b18fcfbdd4", { defaultValue: "<div id=\"bm-missing-refs\">{{p0}}</div> <div class=\"form-grid\"> {{p1}} <div class=\"fl-grid-full fl-wide-status-row\"> <div class=\"form-group\"> <label>Formula *</label> <select id=\"bm-form\" onchange=\"_bmOnFormulaChange(this.value)\"> <option value=\"\">— Select formula —</option> {{p2}} {{p3}} </select> <div id=\"bm-approval-note\">{{p4}}</div> {{p5}} </div> <div class=\"form-group\"> <label>Status</label> {{p6}} </div> </div> <div class=\"form-group span-2\"> <label>Description</label> {{p7}} </div> <div class=\"form-group\"> <label>Prepared Date / Time{{p8}}</label> <div style=\"display:flex;gap:6px\"> <input id=\"bm-date\" type=\"date\" value=\"{{p9}}\" style=\"flex:1;min-width:0\" /> <input id=\"bm-time\" type=\"time\" value=\"{{p10}}\" style=\"width:9.5em;flex:0 0 auto\" title=\"Optional time of day (local). Stored with your current UTC offset.\" /> </div> </div> <div class=\"form-group\"> <label>Prepared By</label> <input id=\"bm-by\" value=\"{{p11}}\" placeholder=\"Name\" data-fl-person=\"batches.preparedBy samples.preparedBy testResults.performedBy\" /> </div> <div class=\"form-group\"> <label>Target Quantity</label> <div class=\"fl-qty-row\"> <input id=\"bm-qty\" type=\"number\" step=\"0.001\" min=\"0\" data-unit-from=\"#bm-unit\" value=\"{{p12}}\" placeholder=\"0\" oninput=\"_batchBudgetUpdateOnInput();_bmYieldCheck()\" /> <input id=\"bm-unit\" class=\"fl-unit-combo fl-qty-unit\" data-unit-list=\"fl-units-qty\" value=\"{{p13}}\" autocomplete=\"off\" spellcheck=\"false\" placeholder=\"unit\" aria-label=\"Unit\" oninput=\"this.dataset.touched='1';_batchToggleUnitMass();_bmYieldCheck()\" onchange=\"this.dataset.touched='1';_batchBudgetUpdateOnInput();_batchToggleUnitMass();_bmYieldCheck()\" /> </div> {{p14}} <div id=\"bm-budget-hint\" style=\"margin-top:4px;font-size:11.5px;line-height:1.4\"></div> <div id=\"bm-scale-hint\" data-self=\"{{p15}}\" style=\"display:none;margin-top:4px;font-size:11.5px;line-height:1.4;color:var(--dk-amber-fg, #92400e)\"></div> </div> <div class=\"form-group\"> <label data-tip=\"How much you made, in the target's unit\">Actual Yield</label> <input id=\"bm-actual-yield\" type=\"number\" step=\"0.001\" min=\"0\" value=\"{{p16}}\" placeholder=\"—\" oninput=\"_bmYieldCheck()\" /> <div style=\"margin-top:4px;font-size:11.5px;line-height:1.4\">{{p17}}</div> <div id=\"bm-yield-warn\" style=\"display:none;margin-top:6px;padding:7px 10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);border-radius:10px;font-size:12px;color:var(--dk-amber-fg, #92400e);line-height:1.45\"></div> </div> <div class=\"form-group span-2\" id=\"bm-unitmass-group\" style=\"display:none\"> <label data-tip=\"For count units like tablet or capsule: converts count to mass so cost, yield, and produced work\">Mass per unit</label> <div style=\"display:flex;gap:8px;align-items:center;flex-wrap:nowrap\"> <input id=\"bm-unitmass-val\" type=\"number\" step=\"any\" min=\"0\" value=\"{{p18}}\" placeholder=\"e.g. 250\" style=\"width:110px;flex:none\" oninput=\"this.dataset.auto='';_batchUnitMassAutoNote();_batchBudgetUpdateOnInput()\" /> <select id=\"bm-unitmass-unit\" style=\"width:auto;flex:none\" onchange=\"_batchBudgetUpdateOnInput()\"> {{p19}} </select> <span id=\"bm-unitmass-per\" style=\"color:var(--text-muted);font-size:12px;white-space:nowrap\">per {{p20}}</span> </div> </div> <div class=\"form-group span-2\"> <label>Storage location <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">(where the finished stock is kept)</span></label> <input id=\"bm-location\" list=\"bm-location-list\" value=\"{{p21}}\" placeholder=\"e.g. Warehouse A · Shelf 3\" />{{p22}} </div> </div> <hr class=\"section-divider\" /> {{p23}} <hr class=\"section-divider\" /> {{p24}} <hr class=\"section-divider\" /> <div class=\"form-grid\"> <div class=\"form-group span-2\" id=\"bm-eq-group\"> <label>Equipment Used <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">(add as many as the prep needs)</span></label> <button type=\"button\" class=\"eq-pick-trigger btn btn-secondary btn-sm\" style=\"margin-bottom:6px\" onclick=\"eqOpenPicker(this,'bm-eq-chips',_stepEquipmentChipHtml)\" title=\"Pick from your Equipment library (search, categories, recents) — links each record; a new name is added to the library\"><span class=\"fl-gear\" aria-hidden=\"true\"></span> Add equipment…</button> <div id=\"bm-eq-chips\" style=\"display:flex;flex-wrap:wrap;gap:6px\"> {{p25}} </div> </div> <div class=\"form-group span-2\"> <label>Notes</label> <textarea id=\"bm-notes\">{{p26}}</textarea> </div> </div>", p0: (!b && typeof flMissingRefsBannerHtml === 'function') ? flMissingRefsBannerHtml(_batchFormForDens, 'batch') : '', p1: uidFieldHtml('BATCH', db.batches, b?.uid, _parentForUidSuggest ? { parentUid: _parentForUidSuggest, childSep: '-', compact: true, suggest: draft?.uid } : { compact: true, suggest: draft?.uid }), p2: flTrashedOptionHtml('formulation', _defaultFormId, db.formulations), p3: (() => { const vn = new Map(); (db.formulaVersions || []).forEach(v => { if (v && v.formulationId && (v.versionNumber || 0) > (vn.get(v.formulationId) || 0)) vn.set(v.formulationId, v.versionNumber); });
            // A revised formula shows its tracked version, not a label left at 1.0 (dogfooding 28 Nov).
            return flSortByLabel(db.formulations, 'name').map(f => `<option value="${f.id}" ${_defaultFormId===f.id?'selected':''}>${esc(f.name)}${(vn.get(f.id) || 0) > 1 ? ' · version ' + vn.get(f.id) : (f.version ? ' v' + f.version : '')} (${f.uid||''})</option>`).join(''); })(), p4: !b && typeof flBatchApprovalNoteHtml === 'function' ? flBatchApprovalNoteHtml(_defaultFormId) : '', p5: !b && typeof flBatchPackageNoteHtml === 'function' ? flBatchPackageNoteHtml(_defaultFormId) : '<div id="bm-package-note"></div>', p6: otherSelectHtml('bm-status', ['Planned','In Progress','Completed','Failed','Cancelled'], _formInit?.status||'Planned'), p7: b && String(_formInit?.description || '').trim() ? `<input id="bm-desc" value="${esc(_formInit?.description||'')}" placeholder="e.g. Scale-up run for stability study" />`
          : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.68e9b719a7", { defaultValue: "<div style=\"display:flex;gap:6px;align-items:center\"> <input id=\"bm-desc\" value=\"{{p0}}\" placeholder=\"{{p1}}\"{{p2}} style=\"flex:1;min-width:0\" /> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"bmSuggestDesc()\" data-tip=\"From this formula's earlier batches, its batch count, the parent batch and the quantity. Click again for another\" style=\"white-space:nowrap;height:38px\"><span class=\"fl-ar fl-redo\"></span> Suggest</button> </div>", p0: esc(_formInit?.description||''), p1: esc(_bmDescPlaceholder(_bmSuggestDescs({ formId: _defaultFormId, parentId: _defaultParentId, editingId: b?.id })[0], !b)), p2: b ? '' : ' data-tip="Left empty, the new batch is saved with the grey text"' }) : (`<div style="display:flex;gap:6px;align-items:center">
          <input id="bm-desc" value="${esc(_formInit?.description||'')}" placeholder="${esc(_bmDescPlaceholder(_bmSuggestDescs({ formId: _defaultFormId, parentId: _defaultParentId, editingId: b?.id })[0], !b))}"${b ? '' : ' data-tip="Left empty, the new batch is saved with the grey text"'} style="flex:1;min-width:0" />
          <button type="button" class="btn btn-secondary btn-sm" onclick="bmSuggestDesc()" data-tip="From this formula's earlier batches, its batch count, the parent batch and the quantity. Click again for another" style="white-space:nowrap;height:38px"><span class="fl-ar fl-redo"></span> Suggest</button>
        </div>`)), p8: flDateQuickHtml('bm-date', { now: 'bm-time' }), p9: esc(_bmDateInit(b, draft, _formInit)), p10: _formInit?.preparedTime||'', p11: esc(b ? (b.preparedBy || '') : draft ? (draft.preparedBy || '') : flMyName()), p12: _formInit?.targetQuantity||_bmScale?.amount||'', p13: esc(_formInit?.unit || _bmScale?.unit || _smartBatchUnit(_defaultFormId)), p14: (() => { const h = _batchBasisHintHtml(_formInit?.unit || _bmScale?.unit || _smartBatchUnit(_defaultFormId), _defaultFormId); return `<div id="bm-basis-hint" style="${h ? '' : 'display:none;'}margin-top:4px;font-size:11.5px;line-height:1.4;color:var(--text-muted)">${h}</div>`; })(), p15: b ? esc(b.id) : '', p16: _formInit?.actualYield ?? '', p17: _batchActualYieldHintHtml(b), p18: _formInit?.unitMass?.value ?? '', p19: [...new Set(['mg','g','µg','kg','oz','lb','mL','L', _formInit?.unitMass?.unit || 'g'])].map(u => `<option value="${esc(u)}"${(_formInit?.unitMass?.unit || 'g') === u ? ' selected' : ''}>${esc(u)}</option>`).join(''), p20: esc(_batchUnitOne(_formInit?.unit && !isMassUnit(_formInit.unit) && !(typeof isVolUnit==='function'&&isVolUnit(_formInit.unit)) ? _formInit.unit : 'unit')), p21: esc(_formInit?.location||''), p22: typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('bm-location-list', 'batches.location lots.location samples.storageLocation') : '', p23: flFoldHtml('bm-lineage', 'Lineage', 'Derived from · Process', _bmLineageOpen(_formInit, _defaultParentId), `
      <div class="form-grid">
        <div class="form-group">
          <label>Derived from <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(optional parent batch)</span></label>
          <select id="bm-parent" onchange="_batchBudgetUpdateOnInput()">
            <option value="">— None (this is an origin batch) —</option>
            ${flTrashedOptionHtml('batch', _defaultParentId, db.batches)}
            ${_parentOptions}
          </select>
        </div>
        <div class="form-group">
          <label>Process <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(how it was derived)</span></label>
          <input id="bm-process" list="bm-process-list" value="${esc(_formInit?.process||'')}" placeholder="e.g. Fire @ 1400°C, 2h" />${typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('bm-process-list', 'batches.process') : ''}
        </div>
        ${(Array.isArray(_formInit?.processFactors) && _formInit.processFactors.filter(x => x && x.name).length) ? `
        <div class="form-group span-2">
          <label>Process factors <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(DOE inputs — add new columns in the DOE Matrix)</span></label>
          <div style="display:flex;flex-wrap:wrap;gap:8px">
            ${_formInit.processFactors.filter(x => x && x.name).map(x => `
              <div style="display:flex;align-items:center;gap:6px;border:1px solid var(--dk-indigo-line, #c7d2fe);border-radius:10px;padding:4px 8px;background:var(--dk-violet-bg, #f6f5ff)">
                <span style="font-size:12px;color:var(--dk-indigo-fg, #3730a3);font-weight:500">${esc(x.name)}</span>
                <input id="bm-pf-${esc(x.id)}" type="number" step="any" value="${esc(x.value != null ? String(x.value) : '')}" style="width:82px" />
                ${x.unit ? `<span translate="no" style="font-size:11px;color:var(--text-muted)">${esc(x.unit)}</span>` : ''}
              </div>`).join('')}
          </div>
        </div>` : ''}
      </div>`), p24: flFoldHtml('bm-measure', 'Finished-product measurements', 'Density · Measured volume · unlocks actual volume', _bmMeasureOpen(_formInit), `
      <div class="form-grid">
        <div class="form-group span-2">
          <div style="display:flex;gap:20px;align-items:flex-end;flex-wrap:wrap">
            <div>
              <div style="font-size:11px;color:var(--text-muted);margin-bottom:3px">Density</div>
              <div style="display:flex;gap:6px;align-items:center">
                <input id="bm-measured-density" type="number" step="any" min="0" value="${_formInit?.measuredDensity ?? ''}" placeholder="${esc(_densPlaceholder)}" style="width:100px" />
                <span style="color:var(--text-muted);font-size:12px">g/mL</span>
                <span style="color:var(--text-muted);font-size:12px">@</span>
                <input id="bm-density-temp" type="number" step="any" value="${_formInit?.densityTemp ?? ''}" placeholder="20" style="width:56px" />
                <span style="color:var(--text-muted);font-size:12px">°C</span>
              </div>
            </div>
            <div>
              <div style="font-size:11px;color:var(--text-muted);margin-bottom:3px">Measured volume</div>
              <div style="display:flex;gap:6px;align-items:center">
                <input id="bm-measured-volume" type="number" step="any" min="0" value="${_formInit?.measuredVolume ?? ''}" placeholder="—" style="width:100px" />
                <input id="bm-measured-volume-unit" class="fl-unit-combo" data-unit-list="fl-units-vol" value="${esc(_formInit?.measuredVolumeUnit || 'L')}" autocomplete="off" spellcheck="false" placeholder="L" style="width:84px" />
              </div>
            </div>
          </div>
          <div style="margin-top:6px;font-size:11px;line-height:1.4;color:var(--text-muted)">Actual volume = actual mass ÷ density (a direct volume reading overrides the estimate). Measure on a sample — the real blend density, not the sum of parts.${_densHint}</div>
        </div>
      </div>`), p25: _batchInitialEquipment(_formInit).map(e => (typeof _stepEquipmentChipHtml === 'function' ? _stepEquipmentChipHtml(e.name, e.equipmentId) : '')).join(''), p26: esc(_formInit?.notes||'') }) : (`
    <div id="bm-missing-refs">${(!b && typeof flMissingRefsBannerHtml === 'function') ? flMissingRefsBannerHtml(_batchFormForDens, 'batch') : ''}</div>
    <div class="form-grid">
      ${uidFieldHtml('BATCH', db.batches, b?.uid, _parentForUidSuggest ? { parentUid: _parentForUidSuggest, childSep: '-', compact: true, suggest: draft?.uid } : { compact: true, suggest: draft?.uid })}
      <div class="fl-grid-full fl-wide-status-row">
      <div class="form-group">
        <label>Formula *</label>
        <select id="bm-form" onchange="_bmOnFormulaChange(this.value)">
          <option value="">— Select formula —</option>
          ${flTrashedOptionHtml('formulation', _defaultFormId, db.formulations)}
          ${(() => { const vn = new Map(); (db.formulaVersions || []).forEach(v => { if (v && v.formulationId && (v.versionNumber || 0) > (vn.get(v.formulationId) || 0)) vn.set(v.formulationId, v.versionNumber); });
            // A revised formula shows its tracked version, not a label left at 1.0 (dogfooding 28 Nov).
            return flSortByLabel(db.formulations, 'name').map(f => `<option value="${f.id}" ${_defaultFormId===f.id?'selected':''}>${esc(f.name)}${(vn.get(f.id) || 0) > 1 ? ' · version ' + vn.get(f.id) : (f.version ? ' v' + f.version : '')} (${f.uid||''})</option>`).join(''); })()}
        </select>
        <div id="bm-approval-note">${!b && typeof flBatchApprovalNoteHtml === 'function' ? flBatchApprovalNoteHtml(_defaultFormId) : ''}</div>
        ${!b && typeof flBatchPackageNoteHtml === 'function' ? flBatchPackageNoteHtml(_defaultFormId) : '<div id="bm-package-note"></div>'}
      </div>
      <div class="form-group">
        <label>Status</label>
        ${otherSelectHtml('bm-status', ['Planned','In Progress','Completed','Failed','Cancelled'], _formInit?.status||'Planned')}
      </div>
      </div>
      <div class="form-group span-2">
        <label>Description</label>
        ${b && String(_formInit?.description || '').trim() ? `<input id="bm-desc" value="${esc(_formInit?.description||'')}" placeholder="e.g. Scale-up run for stability study" />`
          : `<div style="display:flex;gap:6px;align-items:center">
          <input id="bm-desc" value="${esc(_formInit?.description||'')}" placeholder="${esc(_bmDescPlaceholder(_bmSuggestDescs({ formId: _defaultFormId, parentId: _defaultParentId, editingId: b?.id })[0], !b))}"${b ? '' : ' data-tip="Left empty, the new batch is saved with the grey text"'} style="flex:1;min-width:0" />
          <button type="button" class="btn btn-secondary btn-sm" onclick="bmSuggestDesc()" data-tip="From this formula's earlier batches, its batch count, the parent batch and the quantity. Click again for another" style="white-space:nowrap;height:38px"><span class="fl-ar fl-redo"></span> Suggest</button>
        </div>`}
      </div>
      <div class="form-group">
        <label>Prepared Date / Time${flDateQuickHtml('bm-date', { now: 'bm-time' })}</label>
        <div style="display:flex;gap:6px">
          <input id="bm-date" type="date" value="${esc(_bmDateInit(b, draft, _formInit))}" style="flex:1;min-width:0" />
          <input id="bm-time" type="time" value="${_formInit?.preparedTime||''}" style="width:9.5em;flex:0 0 auto" title="Optional time of day (local). Stored with your current UTC offset." />
        </div>
      </div>
      <div class="form-group">
        <label>Prepared By</label>
        <input id="bm-by" value="${esc(b ? (b.preparedBy || '') : draft ? (draft.preparedBy || '') : flMyName())}" placeholder="Name" data-fl-person="batches.preparedBy samples.preparedBy testResults.performedBy" />
      </div>
      <div class="form-group">
        <label>Target Quantity</label>
        <div class="fl-qty-row">
          <input id="bm-qty" type="number" step="0.001" min="0" data-unit-from="#bm-unit" value="${_formInit?.targetQuantity||_bmScale?.amount||''}" placeholder="0" oninput="_batchBudgetUpdateOnInput();_bmYieldCheck()" />
          <input id="bm-unit" class="fl-unit-combo fl-qty-unit" data-unit-list="fl-units-qty" value="${esc(_formInit?.unit || _bmScale?.unit || _smartBatchUnit(_defaultFormId))}" autocomplete="off" spellcheck="false"
                 placeholder="unit" aria-label="Unit" oninput="this.dataset.touched='1';_batchToggleUnitMass();_bmYieldCheck()" onchange="this.dataset.touched='1';_batchBudgetUpdateOnInput();_batchToggleUnitMass();_bmYieldCheck()" />
        </div>
        ${(() => { const h = _batchBasisHintHtml(_formInit?.unit || _bmScale?.unit || _smartBatchUnit(_defaultFormId), _defaultFormId); return `<div id="bm-basis-hint" style="${h ? '' : 'display:none;'}margin-top:4px;font-size:11.5px;line-height:1.4;color:var(--text-muted)">${h}</div>`; })()}
        <div id="bm-budget-hint" style="margin-top:4px;font-size:11.5px;line-height:1.4"></div>
        <div id="bm-scale-hint" data-self="${b ? esc(b.id) : ''}" style="display:none;margin-top:4px;font-size:11.5px;line-height:1.4;color:var(--dk-amber-fg, #92400e)"></div>
      </div>
      <div class="form-group">
        <label data-tip="How much you made, in the target's unit">Actual Yield</label>
        <input id="bm-actual-yield" type="number" step="0.001" min="0" value="${_formInit?.actualYield ?? ''}" placeholder="—" oninput="_bmYieldCheck()" />
        <div style="margin-top:4px;font-size:11.5px;line-height:1.4">${_batchActualYieldHintHtml(b)}</div>
        <div id="bm-yield-warn" style="display:none;margin-top:6px;padding:7px 10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);border-radius:10px;font-size:12px;color:var(--dk-amber-fg, #92400e);line-height:1.45"></div>
      </div>
      <div class="form-group span-2" id="bm-unitmass-group" style="display:none">
        <label data-tip="For count units like tablet or capsule: converts count to mass so cost, yield, and produced work">Mass per unit</label>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:nowrap">
          <input id="bm-unitmass-val" type="number" step="any" min="0" value="${_formInit?.unitMass?.value ?? ''}" placeholder="e.g. 250" style="width:110px;flex:none" oninput="this.dataset.auto='';_batchUnitMassAutoNote();_batchBudgetUpdateOnInput()" />
          <select id="bm-unitmass-unit" style="width:auto;flex:none" onchange="_batchBudgetUpdateOnInput()">
            ${[...new Set(['mg','g','µg','kg','oz','lb','mL','L', _formInit?.unitMass?.unit || 'g'])].map(u => `<option value="${esc(u)}"${(_formInit?.unitMass?.unit || 'g') === u ? ' selected' : ''}>${esc(u)}</option>`).join('')}
          </select>
          <span id="bm-unitmass-per" style="color:var(--text-muted);font-size:12px;white-space:nowrap">per ${esc(_batchUnitOne(_formInit?.unit && !isMassUnit(_formInit.unit) && !(typeof isVolUnit==='function'&&isVolUnit(_formInit.unit)) ? _formInit.unit : 'unit'))}</span>
        </div>
      </div>
      <div class="form-group span-2">
        <label>Storage location <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(where the finished stock is kept)</span></label>
        <input id="bm-location" list="bm-location-list" value="${esc(_formInit?.location||'')}" placeholder="e.g. Warehouse A · Shelf 3" />${typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('bm-location-list', 'batches.location lots.location samples.storageLocation') : ''}
      </div>
    </div>

    <hr class="section-divider" />
    ${flFoldHtml('bm-lineage', 'Lineage', 'Derived from · Process', _bmLineageOpen(_formInit, _defaultParentId), `
      <div class="form-grid">
        <div class="form-group">
          <label>Derived from <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(optional parent batch)</span></label>
          <select id="bm-parent" onchange="_batchBudgetUpdateOnInput()">
            <option value="">— None (this is an origin batch) —</option>
            ${flTrashedOptionHtml('batch', _defaultParentId, db.batches)}
            ${_parentOptions}
          </select>
        </div>
        <div class="form-group">
          <label>Process <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(how it was derived)</span></label>
          <input id="bm-process" list="bm-process-list" value="${esc(_formInit?.process||'')}" placeholder="e.g. Fire @ 1400°C, 2h" />${typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('bm-process-list', 'batches.process') : ''}
        </div>
        ${(Array.isArray(_formInit?.processFactors) && _formInit.processFactors.filter(x => x && x.name).length) ? `
        <div class="form-group span-2">
          <label>Process factors <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(DOE inputs — add new columns in the DOE Matrix)</span></label>
          <div style="display:flex;flex-wrap:wrap;gap:8px">
            ${_formInit.processFactors.filter(x => x && x.name).map(x => `
              <div style="display:flex;align-items:center;gap:6px;border:1px solid var(--dk-indigo-line, #c7d2fe);border-radius:10px;padding:4px 8px;background:var(--dk-violet-bg, #f6f5ff)">
                <span style="font-size:12px;color:var(--dk-indigo-fg, #3730a3);font-weight:500">${esc(x.name)}</span>
                <input id="bm-pf-${esc(x.id)}" type="number" step="any" value="${esc(x.value != null ? String(x.value) : '')}" style="width:82px" />
                ${x.unit ? `<span translate="no" style="font-size:11px;color:var(--text-muted)">${esc(x.unit)}</span>` : ''}
              </div>`).join('')}
          </div>
        </div>` : ''}
      </div>`)}

    <hr class="section-divider" />
    ${flFoldHtml('bm-measure', 'Finished-product measurements', 'Density · Measured volume · unlocks actual volume', _bmMeasureOpen(_formInit), `
      <div class="form-grid">
        <div class="form-group span-2">
          <div style="display:flex;gap:20px;align-items:flex-end;flex-wrap:wrap">
            <div>
              <div style="font-size:11px;color:var(--text-muted);margin-bottom:3px">Density</div>
              <div style="display:flex;gap:6px;align-items:center">
                <input id="bm-measured-density" type="number" step="any" min="0" value="${_formInit?.measuredDensity ?? ''}" placeholder="${esc(_densPlaceholder)}" style="width:100px" />
                <span style="color:var(--text-muted);font-size:12px">g/mL</span>
                <span style="color:var(--text-muted);font-size:12px">@</span>
                <input id="bm-density-temp" type="number" step="any" value="${_formInit?.densityTemp ?? ''}" placeholder="20" style="width:56px" />
                <span style="color:var(--text-muted);font-size:12px">°C</span>
              </div>
            </div>
            <div>
              <div style="font-size:11px;color:var(--text-muted);margin-bottom:3px">Measured volume</div>
              <div style="display:flex;gap:6px;align-items:center">
                <input id="bm-measured-volume" type="number" step="any" min="0" value="${_formInit?.measuredVolume ?? ''}" placeholder="—" style="width:100px" />
                <input id="bm-measured-volume-unit" class="fl-unit-combo" data-unit-list="fl-units-vol" value="${esc(_formInit?.measuredVolumeUnit || 'L')}" autocomplete="off" spellcheck="false" placeholder="L" style="width:84px" />
              </div>
            </div>
          </div>
          <div style="margin-top:6px;font-size:11px;line-height:1.4;color:var(--text-muted)">Actual volume = actual mass ÷ density (a direct volume reading overrides the estimate). Measure on a sample — the real blend density, not the sum of parts.${_densHint}</div>
        </div>
      </div>`)}

    <hr class="section-divider" />
    <div class="form-grid">
      <div class="form-group span-2" id="bm-eq-group">
        <label>Equipment Used <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(add as many as the prep needs)</span></label>
        <button type="button" class="eq-pick-trigger btn btn-secondary btn-sm" style="margin-bottom:6px" onclick="eqOpenPicker(this,'bm-eq-chips',_stepEquipmentChipHtml)" title="Pick from your Equipment library (search, categories, recents) — links each record; a new name is added to the library"><span class="fl-gear" aria-hidden="true"></span> Add equipment…</button>
        <div id="bm-eq-chips" style="display:flex;flex-wrap:wrap;gap:6px">
          ${_batchInitialEquipment(_formInit).map(e => (typeof _stepEquipmentChipHtml === 'function' ? _stepEquipmentChipHtml(e.name, e.equipmentId) : '')).join('')}
        </div>

      </div>
      <div class="form-group span-2">
        <label>Notes</label>
        <textarea id="bm-notes">${esc(_formInit?.notes||'')}</textarea>
      </div>
    </div>
  `)), () => {
    const formId = v('bm-form');
    if (!formId) { flRefuse('A formula must be selected.', 'bm-form'); return false; }
    const uid = v('modal-uid').trim();
    const uidErr = validateUid(uid, b?.id);
    if (uidErr) { flRefuse(uidErr, 'modal-uid'); return false; }
    const parentBatchId = v('bm-parent') || null;
    const processLabel = (v('bm-process') || '').trim() || null;
    const targetVal = nv('bm-qty');
    const yieldVal  = nv('bm-actual-yield');
    // Block negative quantities. Target qty and actual yield are physical
    // amounts; a negative one is a typo (e.g., user meant to subtract from
    // an inventory transfer and put the sign in the wrong field) and should
    // be caught before it propagates to cost/inventory math. Zero is allowed
    // (placeholder for a planned batch not yet made).
    if (Number.isFinite(targetVal) && targetVal < 0) {
      flRefuse('Target quantity can’t be negative.', 'bm-qty');
      return false;
    }
    if (Number.isFinite(yieldVal) && yieldVal < 0) {
      flRefuse('Actual yield can’t be negative.', 'bm-actual-yield');
      return false;
    }
    // A quantity with no unit can't be costed or stocked (2 Dec: a 12-candle batch saved with its unit blank).
    if ((Number.isFinite(targetVal) && targetVal > 0 || Number.isFinite(yieldVal) && yieldVal > 0) && !v('bm-unit').trim()) {
      flRefuse('Pick a unit for the quantity (g, kg, candle…).', 'bm-unit');
      return false;
    }
    // Soft check (build 32x): a mass batch can't weigh more than went into it.
    const _over = _bmYieldOver();
    if (_over && !_bmYieldOk) {
      confirmDataAction({ title: 'Save anyway?', message: esc(_bmYieldOverText(_over)) + ' Save anyway?', confirmLabel: 'Save anyway', danger: true,
        onConfirm: () => { _bmYieldOk = true; submitModal(); } });
      return false;
    }
    const densVal = nv('bm-measured-density');
    const volVal  = nv('bm-measured-volume');
    if (Number.isFinite(densVal) && densVal < 0) { flRefuse('Density can’t be negative.', 'bm-measured-density'); return false; }
    if (Number.isFinite(volVal) && volVal < 0)  { flRefuse('Measured volume can’t be negative.', 'bm-measured-volume'); return false; }
    const data = {
      uid, description: v('bm-desc').trim() || (b ? '' : (_bmSuggestDescs(_bmDescCtx())[0] || '')), formulationId: formId,
      // A batch saved as Completed with no date gets today's (complaint sim: the recall report read "Prepared —").
      preparedDate: v('bm-date') || (/^Completed/i.test(v('bm-status')) && typeof flTodayIso === 'function' ? flTodayIso() : ''), preparedTime: v('bm-time'),
      tzOffset: v('bm-time') ? (b?.tzOffset || _eventTzOffset()) : '',
      preparedBy: v('bm-by'),
      targetQuantity: targetVal, unit: v('bm-unit'), actualYield: yieldVal,
      unitMass: _batchReadUnitMass(),
      measuredDensity: densVal, densityTemp: (v('bm-density-temp') || '').trim(),
      measuredVolume: volVal, measuredVolumeUnit: (v('bm-measured-volume-unit') || '').trim(),
      status: getSelectOrOther('bm-status'), notes: v('bm-notes'),
      location: (v('bm-location') || '').trim(),
      parentBatchId, process: processLabel,
    };
    // BW1: remember that the formula wasn't approved when the batch was made (a later approval doesn't change that).
    // Set only when true, or when an edit re-points a tagged batch, so Pro and approved batches carry no key.
    const _unappr = typeof flBatchFormulaUnapproved === 'function' && flBatchFormulaUnapproved(formId);
    if (!b) { if (_unappr) data.formulaUnapproved = true; }
    else if (formId !== b.formulationId && (b.formulaUnapproved || _unappr)) data.formulaUnapproved = _unappr;
    // Equipment is multi-select. The chip row is the source of truth →
    // equipmentUsedList [{name,equipmentId}]; keep the legacy single
    // equipmentUsed/equipmentUsedId synced to the FIRST entry so every existing
    // consumer (detail/print/MCP/AI/smart-search/equipment usage) keeps working.
    const _eqList = (typeof _readEquipmentChips === 'function') ? _readEquipmentChips('bm-eq-chips') : [];
    data.equipmentUsedList = _eqList;
    data.equipmentUsed = _eqList[0]?.name || '';
    data.equipmentUsedId = _eqList[0]?.equipmentId || '';
    // Bigger than the equipment holds (DF-1216 S5: 200 kg went into a 5 HP lab disperser, silently). Said, not refused.
    const _capOver = _batchOverCapacity(_eqList, targetVal, data.unit);
    if (_capOver) setTimeout(() => { if (typeof toast === 'function') toast(_capOver, 'warning', { duration: 9000 }); }, 300);
    // Process-factor values (DOE inputs) edited inline — rebuild from the batch's
    // existing factor columns with the form's values; a cleared value drops it.
    // New factor COLUMNS are still defined in the DOE Matrix (+ Factor).
    if (Array.isArray(_formInit?.processFactors) && _formInit.processFactors.filter(x => x && x.name).length) {
      data.processFactors = _formInit.processFactors.filter(x => x && x.name).map(x => {
        const raw = (v('bm-pf-' + x.id) || '').trim();
        const num = parseFloat(raw);
        return { id: x.id, name: x.name, unit: x.unit || '', value: raw === '' ? '' : (Number.isFinite(num) && /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(raw) ? num : raw) };
      }).filter(x => x.value !== '');
    }
    let savedBatch = b;  // capture the result so the post-save render
                          // can target either the edited batch or the
                          // newly-created one

    // Derived batches inherit the parent's actualComposition. Pulled into
    // a helper because the create-on-confirm path below also needs it.
    // Most derivations (split aliquot, fire, coat, press) preserve the
    // material's composition; the user only overrides on the rare case
    // where the derivation truly changes it (adding stabilizer post-mix,
    // etc.). Without this, every fired-disc batch would start blank.
    const inheritParentActuals = () => {
      if (parentBatchId) {
        const parent = getBatch(parentBatchId);
        if (parent && Array.isArray(parent.actualComposition) && parent.actualComposition.length) {
          data.actualComposition = JSON.parse(JSON.stringify(parent.actualComposition));
        }
      }
    };
    const renderAfter = () => {
      // A brand-new TOP-LEVEL batch lands on its own detail view. This does two
      // jobs: it drops you on the batch you just made (ready to record actuals /
      // yield), and — because navigate() re-points body.dataset.view + the
      // sidebar — it fixes the stale nav highlight you'd otherwise get when the
      // batch was created from another section (e.g. "Make Batch" on a formula
      // left "Formulas" active while showing the batch list). Edits (b set) and
      // derived batches (parentBatchId set) keep their in-context re-render.
      if (!b && !parentBatchId && savedBatch && savedBatch.id) { navigate('batch-detail', savedBatch.id); return; }
      if (currentView === 'batch-detail') {
        const renderId = b ? b.id : (parentBatchId || savedBatch?.id);
        if (renderId) renderBatchDetail(renderId);
        else renderBatches();
      } else {
        renderBatches();
      }
    };

    // Inventory bookkeeping splits into three flows depending on whether
    // we're creating new or editing existing, and whether the batch is
    // top-level or derived. Branches in source order below:
    //
    // ─── EDIT (Tier 3) ─────────────────────────────────────────────
    // Edit a saved batch and re-evaluate the inventory contract:
    //   • Status → Cancelled/Failed: auto-reverse all logged movements
    //     so a "this didn't happen" status doesn't leave stock
    //     deducted. Uses reverseBatchStockMovements which pairs each
    //     existing movement (both 'batch' and 'batch-adjust') with a
    //     'batch-reverse' entry — the audit trail stays linear and a
    //     future un-cancel can re-deduct cleanly.
    //   • targetQuantity / unit / formulationId changed: show the
    //     adjustment confirm modal with the net delta needed to bring
    //     stock in line with the new target. Cancel keeps the edit
    //     but skips the stock change (toast warns about possible
    //     drift).
    //   • Status leaving Cancelled/Failed back to live: treated like a
    //     quantity change — post-reverse net is zero, so the
    //     adjustment delta IS the full new target consumption.
    //   • Pure metadata edits (description, notes, equipment) — no
    //     modal, no movements, just save.
    //
    // ─── CREATE (Tier 2) ───────────────────────────────────────────
    // First creation of a top-level batch: confirmBatchConsumption
    // modal opens against an in-memory previewBatch. createBatch +
    // movements + audit only run on confirm. Cancel discards the
    // entire batch (no phantom row, no audit clutter).
    //
    // Skipped on derived batches (parentBatchId set): the parent
    // already withdrew the raw material; a split / fire / coat /
    // press is re-portioning or transforming already-mixed material.
    // If a derivation truly ADDS new ingredients post-mix, the user
    // logs that via Adjust Stock manually.
    const _CANCELLED_LIKE = new Set(['Cancelled', 'Failed']);
    const skipConsumption = !!parentBatchId || !!(b && Array.isArray(b.sourceBlend) && b.sourceBlend.length);   // a blend's too
    if (b) {
      const oldStatus = b.status || '';
      const newStatus = data.status || '';
      const wasCancelled = _CANCELLED_LIKE.has(oldStatus);
      const nowCancelled = _CANCELLED_LIKE.has(newStatus);
      const goingToCancelled  = nowCancelled && !wasCancelled;
      const leavingCancelled  = wasCancelled && !nowCancelled;
      const consumptionChanged = (
        parseFloat(b.targetQuantity) !== parseFloat(data.targetQuantity) ||
        (b.unit || '') !== (data.unit || '') ||
        (b.formulationId || '') !== (data.formulationId || '')
      );
      // Stock is taken when a batch starts (build 23h, inventory.js): leaving Planned
      // offers whatever it hasn't taken yet; while it stays Planned with nothing taken,
      // a quantity / formula edit moves no stock. A derived batch never draws.
      // QA, 20 Nov: Planned -> a custom status ("QC hold") -> Completed never asked for stock, since the last step did
      // not leave Planned. Any status that is not started and not cancelled counts, while the batch has taken nothing.
      const _fromUnstarted = typeof BATCH_STARTED_STATUSES !== 'undefined' && !BATCH_STARTED_STATUSES.includes(oldStatus || 'Planned') && !wasCancelled
        && BATCH_STARTED_STATUSES.includes(newStatus) && typeof _batchTookNothing === 'function' && _batchTookNothing(b);
      const leavingPlanned = !skipConsumption && typeof batchLeavesPlanned === 'function' && (batchLeavesPlanned(oldStatus, newStatus) || _fromUnstarted);
      const stillDeferred = !skipConsumption && typeof batchStockDeferred === 'function' && batchStockDeferred({ ...b, status: newStatus });

      // Commit the user's edits to the batch record first — they should
      // land regardless of what the user decides at the adjustment
      // modal. The modal is about INVENTORY, not the batch fields.
      updateBatch(b.id, data);
      savedBatch = getBatch(b.id);

      if (goingToCancelled) {
        // Auto-reverse: any 'batch' or 'batch-adjust' movements with
        // this batchId get paired with a 'batch-reverse' entry.
        if (typeof reverseBatchStockMovements === 'function') {
          const n = reverseBatchStockMovements(b.id, { note: `Status → ${newStatus}` });
          if (n > 0 && typeof _audit === 'function') {
            _audit('update', 'batch', b.id, `Stock reversed (status → ${newStatus}): ${n} entr${n === 1 ? 'y' : 'ies'}`);
          }
          if (n > 0 && typeof toast === 'function') {
            // B7: if the user ALSO changed quantity in this save, name
            // it explicitly so they understand the new target is
            // recorded but not deducted (will be on re-activation).
            const qtyAlsoChanged = parseFloat(b.targetQuantity) !== parseFloat(data.targetQuantity);
            const tail = qtyAlsoChanged ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.e685569f39", { defaultValue: "New target {{p0}} {{p1}} will deduct on re-activation.", p0: data.targetQuantity || '', p1: data.unit || '' }) : (` New target ${data.targetQuantity || ''} ${data.unit || ''} will deduct on re-activation.`)) : '';
            toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.1a913e2de5", { defaultValue: "Stock reversed — {{p0}} movement{{p1}} undone.{{p2}}", p0: n, p1: n === 1 ? '' : 's', p2: tail }) : (`Stock reversed — ${n} movement${n === 1 ? '' : 's'} undone.${tail}`)));
          }
        }
        renderAfter();
      } else if (leavingPlanned && typeof confirmBatchesStartStock === 'function') {
        requestAnimationFrame(() => confirmBatchesStartStock([savedBatch.id], { onDone: renderAfter }));
      } else if (stillDeferred) {
        renderAfter();   // Planned, nothing taken: the stock waits for the start
      } else if ((leavingCancelled || consumptionChanged) && typeof confirmBatchAdjustment === 'function') {
        // Delta confirm: bring inventory in line with the new target.
        requestAnimationFrame(() => confirmBatchAdjustment(savedBatch,
          (okRows) => {
            (okRows || []).forEach(r => {
              // Phase 3 Slice 2: route edit deltas through the lot engine too —
              // negative (consume more) draws from lots by strategy; positive
              // (scale-down refund) returns to this batch's lot draws newest-first,
              // so lot balances track stockOnHand across edits. No lots → single
              // movement, unchanged.
              const note = `Adjusted on batch ${savedBatch.uid || savedBatch.id} edit`;
              if (typeof _consumeWithLots === 'function') {
                _consumeWithLots(r, { reason: 'batch-adjust', batchId: savedBatch.id, note });
              } else if (typeof recordStockMovement === 'function') {
                recordStockMovement({
                  ingredientId: r.ing.id, delta: r.delta, unit: r.unit,
                  reason: 'batch-adjust', batchId: savedBatch.id, note,
                }, { silent: true });
              }
            });
            if (typeof _audit === 'function' && okRows && okRows.length) {
              _audit('update', 'batch', savedBatch.id, `Stock adjusted: ${okRows.length} movement${okRows.length === 1 ? '' : 's'}`);
            }
            renderAfter();
          },
          () => {
            // User declined the stock adjustment — edit is already
            // saved; warn so inventory drift isn't silent.
            if (typeof toast === 'function') {
              toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.719a82f742", { defaultValue: "Stock not adjusted — use Adjust Stock on ingredients if material reality changed." }) : ('Stock not adjusted — use Adjust Stock on ingredients if material reality changed.')));
            }
            renderAfter();
          }
        ));
      } else {
        // Pure metadata edit — no inventory change.
        renderAfter();
      }
    } else if (skipConsumption || typeof confirmBatchConsumption !== 'function') {
      // Derived batch (or inventory not loaded) — create immediately,
      // no consumption gate.
      inheritParentActuals();
      flCreatedToast(savedBatch = createBatch(data));
      renderAfter();
    } else if ((data.status || 'Planned') === 'Planned') {
      // Jun, 20 Nov: a new Planned batch takes nothing, like one from Make batches or a duplicate (it drew its
      // 80 kg at creation while its page said "Not stock: the batch is Planned"). Its stock is offered when it
      // leaves Planned (confirmBatchesStartStock, above).
      inheritParentActuals();
      flCreatedToast(savedBatch = createBatch(data));
      if (typeof toast === 'function' && typeof computeBatchConsumption === 'function') {
        let owes = false;
        try { const c = computeBatchConsumption(savedBatch); owes = !!(c && (Array.isArray(c) ? c.length : (c.rows || []).length)); } catch (_) {}
        if (owes) toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.75e4580a96", { defaultValue: "Planned: no stock taken yet. It is taken when the batch starts." }) : ('Planned: no stock taken yet. It is taken when the batch starts.')), 'info');
        const short = (typeof flBatchShortText === 'function') ? flBatchShortText(savedBatch) : '';
        if (short) toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.3e9c31f03e", { defaultValue: "Short for this batch today: {{p0}}.", p0: short }) : ('Short for this batch today: ' + short + '.')), 'info', { duration: 9000 });
      }
      renderAfter();
    } else {
      // Top-level batch with possible consumption. Build a preview batch
      // (in-memory only, never written to db.batches) and run
      // confirmBatchConsumption against it. If the user confirms, THEN
      // call createBatch and record the movements with the real id. If
      // they cancel, nothing was created — no rollback needed.
      const previewBatch = { id: 'batch-preview', ...data };
      requestAnimationFrame(() => confirmBatchConsumption(previewBatch,
        (okRows) => {
          // User confirmed — commit the batch + log the movements.
          inheritParentActuals();
          if (previewBatch.lotPins) data.lotPins = previewBatch.lotPins;   // LP1: the lots chosen in the dialog
          flCreatedToast(savedBatch = createBatch(data));
          (okRows || []).forEach(r => {
            // Phase 3: draw from specific lots (FIFO/FEFO) when the ingredient
            // has usable lots, else the single aggregate movement. Same net
            // stockOnHand decrement either way; lot balances + lot↔batch trace
            // light up when lots are present.
            const note = `Auto-deducted on batch ${savedBatch.uid || savedBatch.id}`;
            if (typeof _consumeWithLots === 'function') {
              _consumeWithLots(r, { reason: 'batch', batchId: savedBatch.id, note });
            } else if (typeof recordStockMovement === 'function') {
              recordStockMovement({
                ingredientId: r.ing.id, delta: r.delta, unit: r.unit,
                reason: 'batch', batchId: savedBatch.id, note,
              }, { silent: true });
            }
          });
          if (typeof _audit === 'function' && okRows && okRows.length) {
            _audit('update', 'batch', savedBatch.id, `Stock consumption logged: ${okRows.length} ingredient movement${okRows.length === 1 ? '' : 's'}`);
          }
          renderAfter();
        },
        () => {
          // User cancelled — no batch created, no movements, no audit
          // entries. Re-open the batch modal with the form data restored
          // as a draft so the user can adjust and try again (e.g.
          // change the quantity that triggered the negative-stock
          // warning) instead of being dumped back to the batches list
          // and losing all their inputs.
          requestAnimationFrame(() => openBatchModal(null, null, parentBatchId || null, data));
        }
      ));
    }
  }); // standard 640: a form, no table (Jun, 30 Nov: Add dialogs review)
  // Render the initial budget hint after the modal is in the DOM. The
  // hint is non-blocking guidance, not a validation gate — labs aren't
  // perfectly mass-conservative (drips, dead volume, evaporation),
  // and many derivations transform rather than split.
  requestAnimationFrame(() => { _batchBudgetUpdateOnInput(); _batchToggleUnitMass(); _bmYieldCheck(); });
}

// Compute how much of the parent batch's mass/volume is still
// available after subtracting siblings' target quantities. Returns
// null when the budget concept doesn't apply (no parent, no parent
// quantity, unit mismatch). Lab realism: this is an *estimate* for
// quick-fill, not an enforced ledger.
function _computeBatchBudget(parentId, currentUnit, currentEditingId, currentUnitMass) {
  if (!parentId) return null;
  const parent = (typeof getBatch === 'function') ? getBatch(parentId) : db.batches.find(b => b.id === parentId);
  if (!parent) return null;
  // Tier 3: a Completed parent's capacity is its actual yield (reconciled);
  // otherwise its target quantity (reserved).
  const pe = (typeof effectiveBatchAmount === 'function') ? effectiveBatchAmount(parent) : { amount: parseFloat(parent.targetQuantity), isActual: false };
  const parentQty = pe.amount;
  if (parentQty == null || !isFinite(parentQty) || parentQty <= 0) return null;
  const parentUsesActual = pe.isActual;
  const parentUnit = (parent.unit || '').trim();
  const formula = (typeof getFormulation === 'function') ? getFormulation(parent.formulationId) : (db.formulations || []).find(f => f.id === parent.formulationId);
  const conv = (val, from, um) => (typeof flQtyToBatchUnit === 'function')
    ? flQtyToBatchUnit(val, from, parent, formula, um)
    : (((from || '').trim() === parentUnit) ? parseFloat(val) : null);
  // Sum sibling sub-batches, converting each into the parent unit (g↔kg,
  // mL↔L directly; mass↔volume via formula density). Sub-batches in units
  // that can't be expressed in the parent unit are excluded + counted.
  // Each sibling consumes its actual yield once Completed (capped at its target: flSubBatchDraw), else its target.
  // The children come from an index during a draw (12a): a scan of every
  // batch per batch was quadratic in the Inventory roll-up.
  const kids = (typeof flInPass === 'function' && flInPass()) ? (flGroupBy('batches', 'parentBatchId').get(parentId) || []) : db.batches;
  const siblings = kids.filter(b =>
    b && b.parentBatchId === parentId && b.id !== currentEditingId &&
    b.targetQuantity != null && b.targetQuantity !== '');
  let consumed = 0, unconvertible = 0, reconciled = 0;
  siblings.forEach(b => {
    const se = (typeof flSubBatchDraw === 'function') ? flSubBatchDraw(b) : (typeof effectiveBatchAmount === 'function') ? effectiveBatchAmount(b) : { amount: parseFloat(b.targetQuantity), isActual: false };   // never more than its target (11 Dec)
    const c = conv(se.amount, b.unit, b.unitMass);
    if (c == null) unconvertible++; else { consumed += c; if (se.isActual) reconciled++; }
  });
  // What is left is what the Stock tab says: samples pulled, shipments and adjustments count too (OOS drill, 29 Nov: a
  // 20 kg batch with a 0.5 kg sample offered "20 kg remaining", and a 19.8 kg rework took it to −0.3 kg). `consumed`
  // stays the sub-batches' draw alone, which the Stock tab and Inventory add to the samples themselves.
  let sampled = 0, ledgerNet = 0;
  try { const sb = typeof _computeSampleBudget === 'function' ? _computeSampleBudget(parentId, null, null) : null; if (sb && isFinite(sb.consumed)) sampled = sb.consumed; } catch (_) {}
  try { const ln = typeof _batchLedgerNet === 'function' ? _batchLedgerNet(parent, parentUnit, formula) : 0; if (isFinite(ln)) ledgerNet = ln; } catch (_) {}
  let blended = 0;   // 35i: what blends took from it
  try { if (typeof flBlendDrawnFromBatch === 'function') blended = flBlendDrawnFromBatch(parent, formula).drawn || 0; } catch (_) {}
  try { if (typeof flHiddenDrawnFromBatch === 'function') blended += flHiddenDrawnFromBatch(parent, formula).drawn || 0; } catch (_) {}   // 0278: restricted work you can't see
  const remaining = parentQty - consumed - sampled - blended + ledgerNet;
  // A sub-batch counted in its own unit (pouch, piece) converts through the mass per unit typed on the form (2 Dec).
  const curConvertible = !currentUnit || currentUnit === parentUnit || conv(1, currentUnit, currentUnitMass) != null;
  // One current-unit unit in the parent unit, for the entry check and "Use remaining" (the conversion is linear).
  const perCur = (!currentUnit || currentUnit === parentUnit) ? 1 : conv(1, currentUnit, currentUnitMass);
  return { perCur, parent, parentQty, parentUnit, parentUsesActual, reconciled, siblings, consumed, sampled, blended, ledgerNet, remaining, unconvertible, formula, curConvertible, currentUnit };
}

// Re-render the budget hint under Target Quantity based on the
// current modal state. Wired to oninput on the qty field, onchange
// on the unit + parent pickers, and called once after open.
// Show the "Mass per unit" field only for COUNT units (not mass / volume), where
// count → mass needs a per-unit weight. Also refresh the trailing "per <unit>" label.
// One line under Target Quantity / Unit that says what the chosen basis
// commits you to. Mass = the recipe wt% exactly, volume follows. Volume = the
// mark is exact, the composition floats with the fill (the formula's finished
// density sets the plan; the balance row is filled to the mark). Jun's
// guidance 2026-09-13: target by mass unless the deliverable IS a volume.
function _batchBasisHintHtml(unit, formId) {
  const u = (unit || '').trim();
  const isMass = typeof isMassUnit === 'function' && isMassUnit(u);
  const isVol = typeof isVolUnit === 'function' && isVolUnit(u);
  if (isMass) return `<strong style="color:var(--dk-text, #0f172a)">Mass target</strong>: rows weigh out to the recipe wt%. Record density or volume after.`;
  if (isVol) {
    const f = formId ? db.formulations.find(x => x.id === formId) : null;
    const pd = (f && typeof formulaPlanningDensity === 'function') ? formulaPlanningDensity(f) : null;
    const rho = pd ? (pd.source === 'finished'
      ? `the formula's finished density <strong>${+pd.kgPerL.toFixed(4)} g/mL</strong>${pd.batchId ? ` (measured on ${esc(db.batches.find(x => x.id === pd.batchId)?.uid || 'a batch')})` : ''}`
      : `an <strong>ideal-mix estimate</strong> of ${+pd.kgPerL.toFixed(4)} g/mL (no measured finished density yet)`) : 'the formula density (not available — set ingredient densities)';
    return `<strong style="color:var(--dk-text, #0f172a)">Volume target</strong>: rows weigh out to wt% of <em>volume × ${rho}</em>, and the balance fills to the mark. Prefer mass unless volume is the requirement.`;
  }
  return '';
}
function _batchBasisHintRefresh() {
  const el = document.getElementById('bm-basis-hint');
  if (!el) return;
  const u = (document.getElementById('bm-unit')?.value || '').trim();
  const formId = document.getElementById('bm-form')?.value || null;
  const h = _batchBasisHintHtml(u, formId);
  el.innerHTML = h;
  // Empty, it still took a grid row and doubled the gap above Mass per unit (Jun, 7 Dec).
  el.style.display = h ? '' : 'none';
}
function _batchToggleUnitMass() {
  _batchBasisHintRefresh();
  const grp = document.getElementById('bm-unitmass-group');
  if (!grp) return;
  const u = (document.getElementById('bm-unit')?.value || '').trim();
  const isMass = typeof isMassUnit === 'function' && isMassUnit(u);
  const isVol = typeof isVolUnit === 'function' && isVolUnit(u);
  const isCount = !!u && !isMass && !isVol;
  grp.style.display = isCount ? '' : 'none';
  const per = document.getElementById('bm-unitmass-per') || grp.querySelector('span[style*="font-size:12px"]');
  if (per) per.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.text.assigned.adf772f030", { defaultValue: "per {{p0}}", p0: _batchUnitOne(isCount ? u : 'unit') }) : (`per ${_batchUnitOne(isCount ? u : 'unit')}`));
  // A new piece batch takes one piece's mass from the formula (fill, else a recipe by weight: 226.8 g per candle) until
  // someone types their own (27e). An edited batch keeps what it saved.
  const val = document.getElementById('bm-unitmass-val');
  if (isCount && val && !_batchModalEditingId && (val.value === '' || val.dataset.auto === '1')) {
    const f = db.formulations.find(x => x.id === (document.getElementById('bm-form')?.value || ''));
    const g = typeof flOnePieceGrams === 'function' ? flOnePieceGrams(f) : null;
    if (g > 0) {
      val.value = String(+g.toPrecision(6)); val.dataset.auto = '1';
      const uu = document.getElementById('bm-unitmass-unit'); if (uu) uu.value = 'g';
    } else if (val.dataset.auto === '1') { val.value = ''; val.dataset.auto = ''; }
  }
  _batchUnitMassAutoNote();
}
// One of a count unit: "per bottle", not "per bottles" (dogfood 25 Dec).
function _batchUnitOne(u) {
  const s = String(u || '').trim();
  if (!s || /[A-Z]/.test(s)) return s;                       // mL, L, IU and the like stay as typed
  if (/(ses|xes|zes|ches|shes)$/.test(s)) return s.slice(0, -2);
  if (/ies$/.test(s)) return s.slice(0, -3) + 'y';
  if (/ss$/.test(s)) return s;
  return /s$/.test(s) ? s.slice(0, -1) : s;
}
function _batchUnitMassAutoNote() {
  const grp = document.getElementById('bm-unitmass-group'), val = document.getElementById('bm-unitmass-val');
  if (!grp || !val) return;
  let n = document.getElementById('bm-unitmass-auto');
  if (!n) { n = document.createElement('div'); n.id = 'bm-unitmass-auto'; n.style.cssText = 'margin-top:4px;font-size:11px;color:var(--text-muted)'; grp.appendChild(n); }
  // What the prefill MEANS, in the batch's own terms: a kitchen recipe written in grams filled in as one piece,
  // so 200 bottles came to 202 kg with nothing on screen saying so (dogfood 25 Dec).
  let imply = '';
  try {
    const u = (document.getElementById('bm-unit')?.value || '').trim();
    const qty = parseFloat(document.getElementById('bm-qty')?.value);
    const kg = _batchUnitMassKg({ unitMass: _batchReadUnitMass() });
    if (kg > 0 && qty > 0 && u) {
      const tot = kg * qty, t = tot >= 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.ce0b9318d6", { defaultValue: "{{p0}} kg", p0: +tot.toPrecision(4) }) : (`${+tot.toPrecision(4)} kg`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.310ca68c83", { defaultValue: "{{p0}} g", p0: +(tot * 1000).toPrecision(4) }) : (`${+(tot * 1000).toPrecision(4)} g`));
      imply = ` ${qty} ${esc(u)} would weigh ${t}.`;
    }
  } catch (_) {}
  // A volume per piece is stored as the mass it comes to: say which, so the saved number is no surprise.
  let conv = '';
  try {
    const uu = document.getElementById('bm-unitmass-unit')?.value || 'g';
    if (typeof isVolUnit === 'function' && isVolUnit(uu) && parseFloat(val.value) > 0) {
      const um = _batchReadUnitMass();
      conv = um ? `${parseFloat(val.value)} ${uu} is ${+(+um.value).toPrecision(4)} g at the formula's density.`
                : `${uu} needs the formula's density: set Finished density, or enter the mass.`;
    }
  } catch (_) {}
  const auto = val.dataset.auto === '1' ? 'From the formula. Type your own to change it.' + imply : '';
  n.textContent = [auto, conv].filter(Boolean).join(' ');
}
// Read the unit-mass field into {value, unit} — only for count units with a
// positive value; null otherwise (so switching back to g/mL drops any stale value).
function _batchReadUnitMass() {
  const u = (document.getElementById('bm-unit')?.value || '').trim();
  const isMass = typeof isMassUnit === 'function' && isMassUnit(u);
  const isVol = typeof isVolUnit === 'function' && isVolUnit(u);
  if (!u || isMass || isVol) return null;
  const val = parseFloat(document.getElementById('bm-unitmass-val')?.value);
  if (!isFinite(val) || val <= 0) return null;
  const uu = document.getElementById('bm-unitmass-unit')?.value || 'g';
  // Typed as a volume (a 150 mL bottle): kept as mass, through the formula's density, since everything
  // downstream weighs a piece (dogfood 25 Dec).
  if (typeof isVolUnit === 'function' && isVolUnit(uu)) {
    const f = db.formulations.find(x => x.id === (document.getElementById('bm-form')?.value || ''));
    const d = (typeof _rolledUpDensity === 'function' && f) ? _rolledUpDensity(f) : null;   // kg/L
    const L = (typeof VOL_TO_L !== 'undefined' && uu in VOL_TO_L) ? val * VOL_TO_L[uu] : null;
    if (!(d > 0) || L == null) return null;
    return { value: +(L * d * 1000).toPrecision(6), unit: 'g' };
  }
  return { value: val, unit: uu };
}
function _batchBudgetUpdateOnInput() {
  _bmRefreshDescHint();
  const hintEl = document.getElementById('bm-budget-hint');
  if (!hintEl) return;
  const parentId = document.getElementById('bm-parent')?.value || '';
  const unit = document.getElementById('bm-unit')?.value || '';
  const enteredQty = parseFloat(document.getElementById('bm-qty')?.value);
  const info = _computeBatchBudget(parentId, unit, _batchModalEditingId, _batchReadUnitMass());
  if (!info) { hintEl.innerHTML = ''; return; }
  // Format with up to 3 decimals, dropping trailing zeros — labs
  // dealing in 0.001g precision and labs dealing in kg both look
  // sensible.
  const fmt = (n) => Number.isFinite(n) ? parseFloat(n.toFixed(3)).toString() : '—';
  const { parent, parentQty, parentUnit, parentUsesActual, reconciled, siblings, consumed, sampled, blended, ledgerNet, remaining, unconvertible, formula, curConvertible } = info;
  if (!curConvertible) {
    const needDens = (typeof _rolledUpDensity === 'function') && !_rolledUpDensity(formula);
    hintEl.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.fd5775d555", { defaultValue: "<span style=\"color:var(--text-muted)\">Parent batch ({{p0}}) is {{p1}} {{p2}}. Can't convert this batch's unit ({{p3}}) to {{p4}}{{p5}}.</span>", p0: esc(parent.uid), p1: parentQty, p2: esc(parentUnit), p3: esc(unit || '—'), p4: esc(parentUnit), p5: needDens ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.435095a9fb", { defaultValue: "; set the formula density to enable mass↔volume" }) : ('; set the formula density to enable mass↔volume')) : '' }) : (`<span style="color:var(--text-muted)">Parent batch (${esc(parent.uid)}) is ${parentQty} ${esc(parentUnit)}. Can't convert this batch's unit (${esc(unit || '—')}) to ${esc(parentUnit)}${needDens ? '; set the formula density to enable mass↔volume' : ''}.</span>`));
    return;
  }
  // Convert the entered quantity into the parent unit for the budget check.
  const enteredInParent = (Number.isFinite(enteredQty) && unit && unit !== parentUnit && info.perCur != null)
    ? enteredQty * info.perCur
    : enteredQty;
  const sibCount = siblings.length;
  // Color the remaining number based on whether the user's current
  // entry fits within budget. Three states:
  //  • blue: no entry yet (informational only)
  //  • green: entered qty ≤ remaining
  //  • amber: entered qty > remaining (warn but allow — physical reality
  //    sometimes diverges from the bookkeeping)
  let color = 'var(--dk-blue-fg, #1e40af)', bg = 'var(--dk-blue-bg, #eff6ff)', bd = 'var(--dk-blue-line, #bfdbfe)';
  let warn = '';
  if (Number.isFinite(enteredInParent) && enteredInParent > 0) {
    if (enteredInParent > remaining + 1e-9) {
      color = 'var(--dk-amber-fg, #b45309)'; bg = 'var(--dk-amber-bg, #fffbeb)'; bd = 'var(--dk-amber-line, #fde68a)';
      warn = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.4cb6505bd5", { defaultValue: "<strong>Over budget by {{p0}} {{p1}}.</strong>", p0: fmt(enteredInParent - remaining), p1: esc(parentUnit) }) : (` <strong>Over budget by ${fmt(enteredInParent - remaining)} ${esc(parentUnit)}.</strong>`));
    } else {
      color = 'var(--dk-green-fg, #15803d)'; bg = 'var(--dk-green-bg, #f0fdf4)'; bd = 'var(--dk-green-line, #bbf7d0)';
      warn = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.36f2ed5efb", { defaultValue: "· <strong>{{p0}} {{p1}}</strong> left after this sub-batch", p0: fmt(remaining - enteredInParent), p1: esc(parentUnit) }) : (` · <strong>${fmt(remaining - enteredInParent)} ${esc(parentUnit)}</strong> left after this sub-batch`));
    }
  }
  // "Use remaining" fills the qty field in the CURRENT unit, converting the
  // (parent-unit) remaining into it so the value + unit stay consistent.
  const remainingInCur = (unit && unit !== parentUnit) ? (info.perCur > 0 ? remaining / info.perCur : null) : remaining;
  const useRemainingBtn = (remaining > 0 && Number.isFinite(remainingInCur))
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.d302952dbb", { defaultValue: "<button type=\"button\" onclick=\"_batchUseRemaining()\" style=\"margin-left:6px;padding:2px 8px;background:var(--dk-surface, #fff);border:1px solid {{p0}};border-radius:4px;font-size:11px;color:{{p1}};cursor:pointer;font-weight:600\">Use {{p2}} {{p3}}</button>", p0: bd, p1: color, p2: fmt(remainingInCur), p3: esc(unit || parentUnit) }) : (` <button type="button" onclick="_batchUseRemaining()" style="margin-left:6px;padding:2px 8px;background:var(--dk-surface, #fff);border:1px solid ${bd};border-radius:4px;font-size:11px;color:${color};cursor:pointer;font-weight:600">Use ${fmt(remainingInCur)} ${esc(unit || parentUnit)}</button>`))
    : '';
  const convNote = (Number.isFinite(enteredQty) && unit && unit !== parentUnit && Number.isFinite(enteredInParent))
    ? ` <span style="color:var(--text-muted)">(${fmt(enteredQty)} ${esc(unit)} = ${fmt(enteredInParent)} ${esc(parentUnit)})</span>` : '';
  const uncNote = unconvertible > 0 ? ` · ${unconvertible} in other units excluded` : '';
  const basis = parentUsesActual ? 'actual yield' : 'target';
  const recNote = reconciled > 0 ? ` · ${reconciled} reconciled to actual` : '';
  const outNote = (sampled > 0 ? ` · ${fmt(sampled)} to samples` : '') + (blended > 0 ? ` · ${fmt(blended)} into blends` : '') + (ledgerNet < 0 ? ` · ${fmt(-ledgerNet)} shipped or adjusted out` : ledgerNet > 0 ? ` · ${fmt(ledgerNet)} adjusted in` : '');
  const breakdown = sibCount > 0
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.ed58f5348a", { defaultValue: "({{p0}} {{p1}} {{p2}} · {{p3}} already allocated to {{p4}} sibling{{p5}}{{p6}}{{p7}}{{p8}})", p0: parentQty, p1: esc(parentUnit), p2: basis, p3: fmt(consumed), p4: sibCount, p5: sibCount === 1 ? '' : 's', p6: recNote, p7: uncNote, p8: outNote }) : (`(${parentQty} ${esc(parentUnit)} ${basis} · ${fmt(consumed)} already allocated to ${sibCount} sibling${sibCount === 1 ? '' : 's'}${recNote}${uncNote}${outNote})`))
    : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.9aceca7459", { defaultValue: "({{p0}} {{p1}} {{p2}}{{p3}} · no siblings yet)", p0: parentQty, p1: esc(parentUnit), p2: basis, p3: outNote }) : (`(${parentQty} ${esc(parentUnit)} ${basis}${outNote} · no siblings yet)`));
  hintEl.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.0397fb56af", { defaultValue: "<div style=\"padding:5px 8px;background:{{p0}};border:1px solid {{p1}};border-radius:5px;color:{{p2}}\"> <strong>{{p3}} {{p4}}</strong> remaining from <a style=\"color:inherit;text-decoration:underline\" title=\"Parent: {{p5}}\">{{p6}}</a> <span style=\"color:var(--text-muted)\">{{p7}}</span>{{p8}}{{p9}}{{p10}} </div>{{p11}}", p0: bg, p1: bd, p2: color, p3: fmt(remaining), p4: esc(parentUnit), p5: esc(parent.description || ''), p6: esc(parent.uid), p7: breakdown, p8: convNote, p9: warn, p10: useRemainingBtn, p11: (() => { const h = typeof flBatchOnHoldNote === 'function' ? flBatchOnHoldNote(parent) : ''; return h ? `<div class="bm-parent-held" style="margin-top:4px;padding:5px 8px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:5px;color:var(--dk-amber-fg, #b45309)">${esc(h)}</div>` : ''; })() }) : (`<div style="padding:5px 8px;background:${bg};border:1px solid ${bd};border-radius:5px;color:${color}">
    <strong>${fmt(remaining)} ${esc(parentUnit)}</strong> remaining from <a style="color:inherit;text-decoration:underline" title="Parent: ${esc(parent.description || '')}">${esc(parent.uid)}</a> <span style="color:var(--text-muted)">${breakdown}</span>${convNote}${warn}${useRemainingBtn}
  </div>${(() => { const h = typeof flBatchOnHoldNote === 'function' ? flBatchOnHoldNote(parent) : ''; return h ? `<div class="bm-parent-held" style="margin-top:4px;padding:5px 8px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:5px;color:var(--dk-amber-fg, #b45309)">${esc(h)}</div>` : ''; })()}`));
}

// Quick-fill: copy remaining amount into the qty field. The "Use N
// remaining" button on the hint calls this. Updates the hint to
// re-color (entry should now hit budget exactly).
function _batchUseRemaining() {
  const parentId = document.getElementById('bm-parent')?.value || '';
  const unit = document.getElementById('bm-unit')?.value || '';
  const info = _computeBatchBudget(parentId, unit, _batchModalEditingId, _batchReadUnitMass());
  if (!info || !info.curConvertible || !(info.remaining > 0)) return;
  // Fill in the current unit: convert the parent-unit remaining into it.
  const remainingInCur = (unit && unit !== info.parentUnit) ? (info.perCur > 0 ? info.remaining / info.perCur : null) : info.remaining;
  if (!Number.isFinite(remainingInCur)) return;
  const qtyInput = document.getElementById('bm-qty');
  if (qtyInput) {
    qtyInput.value = parseFloat(remainingInCur.toFixed(3));
    _batchBudgetUpdateOnInput();
  }
}

function duplicateBatchUI(id, opts) {
  const newB = duplicateBatch(id);
  if (!newB) return;
  // From the batch page (dogfood 5 Dec: a repeat order had no Duplicate there): open the copy.
  if (opts && opts.open) {
    navigate('batch-detail', newB.id);
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.fd43c6ecc9", { defaultValue: "{{p0}} created, Planned: a new batch of the same recipe", p0: newB.uid || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.de31e66d69", { defaultValue: "Copy" }) : ('Copy')) }) : (`${newB.uid || 'Copy'} created, Planned: a new batch of the same recipe`)), 'success');
    return;
  }
  renderBatches();
  requestAnimationFrame(() => {
    // Pages with both a hidden table region and a visible cards/group
    // region keep the row in BOTH DOM trees. Pick the one that the
    // user actually sees (offsetParent !== null means it has a visible
    // ancestor chain).
    const matches = document.querySelectorAll(`[data-row-id="${newB.id}"]`);
    const row = [...matches].find(el => el.offsetParent !== null) || matches[0];
    if (!row) return;
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (typeof flPaintRowFlash === 'function') flPaintRowFlash(row, FL_RETURN_FLASH, 'background-color 0.6s', 2500);
    const nameCell = row.querySelector('td:nth-child(2)');
    if (nameCell) {
      nameCell.insertAdjacentHTML('beforeend',
        ` <span style="font-size:10px;background:#fbbf24;color:var(--dk-amber-fg, #78350f);padding:2px 7px;border-radius:10px;font-weight:600;vertical-align:middle;white-space:nowrap"><span class="fl-edit" aria-hidden="true"></span> Needs review</span>`
      );
    }
  });
}

// ============================================================
// BATCH TEST PERFORMANCE CARD
// ============================================================
// Third level of the performance card pattern (Formulation → Sample →
// Batch). Aggregates every test result across every sample in this
// batch — answers "did this batch pass?" at a glance. Reuses the
// shared helpers from formulations.js (sparkline, row, fmt) so this
// file only owns the batch-scoped aggregation + card layout.
// When `includeDescendants` is true, the summary widens to include
// every sample of every descendant batch (children, grandchildren, …).
// Answers the Morgan-style QC question: "did this powder blend
// ultimately pass after all the firing / pressing / coating steps?"
// Off by default — the card stays focused on the batch's own samples
// unless the user opts in via the header toggle.
function _batchTestSummary(batchId, includeDescendants) {
  const descendantIds = (includeDescendants && typeof getBatchDescendants === 'function')
    ? getBatchDescendants(batchId).map(d => d.batch.id)
    : [];
  const batchIdSet = new Set([batchId, ...descendantIds]);
  const samples = (db.samples || []).filter(s => batchIdSet.has(s.batchId));
  const sampleIds = new Set(samples.map(s => s.id));
  const tests = (db.testResults || []).filter(t => sampleIds.has(t.sampleId));

  const resolveSpec = (typeof _resolveSpec === 'function') ? _resolveSpec : null;
  const evalPF      = (typeof _evalPassFail === 'function') ? _evalPassFail : null;

  const byParam = new Map();
  tests.forEach(t => {
    (t.measurements || []).forEach(m => {
      const name = (m.parameter || '').trim();
      if (!name) return;
      if (!byParam.has(name)) byParam.set(name, []);
      const date = t.testDate ? new Date(t.testDate).getTime()
                              : (t.createdAt ? new Date(t.createdAt).getTime() : 0);
      // Same rule as the formula and sample cards (12v): this card alone read
      // parseFloat(m.value), so a curve was its point count.
      const spec = resolveSpec ? resolveSpec(m, t.templateId).spec : (m.acceptanceCriteria || null);
      const ts = _perfTrendScalar(m, spec);
      const v = ts.value;
      const pf   = spec && evalPF ? evalPF(m, t.templateId) : 'no-criteria';
      byParam.get(name).push({ test: t, m, date, value: v, reduced: ts.reduced, redLabel: ts.redLabel, pf, spec });
    });
  });
  byParam.forEach(arr => arr.sort((a, b) => a.date - b.date));
  // A reading taken before this batch's rework or adjustment stops counting once one after it reads the same
  // parameter (DF-1216 follow-up: Solids read 19.85, the mean of 19.8 before a rework and 19.9 after, same day).
  const _self = getBatch(batchId);
  if (_self && typeof flTestBeforeRework === 'function' && typeof flBatchReworkAt === 'function' && flBatchReworkAt(_self)) {
    const own = t => { const s = samples.find(x => x.id === t.sampleId); return s && s.batchId === batchId; };
    byParam.forEach((arr, name) => {
      if (!arr.some(e => own(e.test) && !flTestBeforeRework(e.test, _self))) return;
      byParam.set(name, arr.filter(e => !own(e.test) || !flTestBeforeRework(e.test, _self)));
    });
  }

  // Shared rollup (js/views/formulations.js): one point per DATE (readings that
  // day across the batch's samples are averaged) and one row per condition —
  // the batch card used to plot every raw reading, so same-day samples zigzagged.
  // Shared order + rows for ranked / text / no-D50 results too (13r).
  const _entries = [...byParam.values()].flat();
  const paramSummaries = (typeof _perfParamSummaries === 'function') ? _perfOrder(_perfParamSummaries(_entries)) : [];
  const gradedSummaries = (typeof _perfGradedSummaries === 'function') ? _perfGradedSummaries(_entries) : [];

  // How many samples in this batch actually got tested (vs. queued or
  // dropped). This is the answer to "did production pass QC?"
  const testedSampleIds = new Set(tests.map(t => t.sampleId));
  const testedSampleCount = testedSampleIds.size;

  // Highlights — same heuristic as the sample/formulation versions.
  const highlights = _perfHighlights(paramSummaries);

  return {
    sampleCount: samples.length,
    testedSampleCount,
    testCount: tests.length,
    paramCount: new Set(paramSummaries.concat(gradedSummaries).map(p => p.name)).size,
    gradedSummaries,
    rows: (typeof _perfOrder === 'function') ? _perfOrder(paramSummaries.concat(gradedSummaries)) : paramSummaries,
    paramSummaries,
    highlights: _perfTopHighlights(_perfTextFailHighlights(tests).concat(highlights)),   // text / ordinal failures too (12v)
    hasData: tests.length > 0,
    descendantBatchCount: descendantIds.length,
  };
}

// Per-batch toggle state for "Include descendants" in the perf card.
// Persisted in localStorage so the user's preference survives reloads
// (one global preference rather than per-batch — labs that work with
// lineage usually want the rollup everywhere, those that don't never
// touch it).
const _BATCH_PERF_INC_DESC_KEY = 'formlab_batch_perf_include_desc';
function _batchPerfIncludeDescendants() {
  try { return localStorage.getItem(_BATCH_PERF_INC_DESC_KEY) === '1'; } catch { return false; }
}
function toggleBatchPerfIncludeDescendants(bId) {
  const next = !_batchPerfIncludeDescendants();
  try { localStorage.setItem(_BATCH_PERF_INC_DESC_KEY, next ? '1' : '0'); } catch {}
  renderBatchDetail(bId);
}

function _batchPerformanceCardHtml(b) {
  const includeDesc = _batchPerfIncludeDescendants();
  // Decide whether the toggle should even render: only when this batch
  // has descendants AND either has its own tests OR the descendants do.
  // Otherwise the toggle is meaningless noise.
  const descendants = (typeof getBatchDescendants === 'function') ? getBatchDescendants(b.id) : [];
  const hasOwnTests = _batchTestSummary(b.id, false).hasData;
  const descSummary = descendants.length ? _batchTestSummary(b.id, true) : null;
  const toggleAvailable = descendants.length > 0 && (hasOwnTests || (descSummary && descSummary.hasData));

  const summary = (includeDesc && toggleAvailable) ? descSummary : _batchTestSummary(b.id, false);
  if (!summary.hasData) {
    // No card on batches with no test data — the Samples table below
    // already shows the situation ("0 tests" per row), so a placeholder
    // would just add noise. Exception: if descendants have tests and
    // the toggle's off, surface a one-line nudge so the user knows the
    // rollup exists.
    if (descSummary && descSummary.hasData) {
      return `<div class="card" style="margin-bottom:16px">
        <div class="card-body" style="display:flex;align-items:center;justify-content:space-between;gap:14px;font-size:13px;color:var(--dk-text-3, #475569)">
          <span>No tests on this batch's own samples, but <strong>${descSummary.testCount}</strong> test${descSummary.testCount===1?'':'s'} ran on ${descSummary.descendantBatchCount} downstream batch${descSummary.descendantBatchCount===1?'':'es'}.</span>
          <button class="btn btn-secondary btn-sm" onclick="toggleBatchPerfIncludeDescendants('${b.id}')">Show rollup <span class="fl-ar fl-ar-s"></span></button>
        </div>
      </div>`;
    }
    return '';
  }
  if (typeof _formulaPerfRowHtml !== 'function') return '';
  const coverage = summary.sampleCount > 0
    ? `<strong>${summary.testedSampleCount}</strong> of <strong>${summary.sampleCount}</strong> samples tested`
    : `<strong>${summary.testedSampleCount}</strong> samples tested`;
  const rollupChip = (includeDesc && toggleAvailable)
    ? `<span class="badge badge-blue" style="font-size:10.5px;margin-left:6px" title="Includes samples from this batch and ${summary.descendantBatchCount} downstream batch${summary.descendantBatchCount===1?'':'es'}">+ ${summary.descendantBatchCount} downstream</span>`
    : '';
  const headerMeta = [
    `<strong>${summary.testCount}</strong> test report${summary.testCount===1?'':'s'}`,
    coverage,
    `<strong>${summary.paramCount}</strong> param${summary.paramCount===1?'':'s'} tracked`,
  ].filter(Boolean).join(' · ') + rollupChip;
  const highlightsHtml = (typeof _driftHighlightsHtml === 'function') ? _driftHighlightsHtml(summary.highlights) : '';
  // Pivot links — up to formulation (broader view across all batches),
  // or stay-in-context jumping to the parent samples list (we're
  // already on the batch page so no need for a "more batches" link).
  const f = db.formulations.find(x => x.id === b.formulationId);
  const pivots = [];
  if (f) pivots.push(`<a onclick="navigate('formulation-detail','${f.id}')" data-formula-popover-id="${f.id}" style="color:var(--primary);cursor:pointer;text-decoration:underline"><img class="emoji-icon-sm" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt=""> Formula-level rollup</a>`);
  pivots.push(`<a onclick="navigate('samples')" style="color:var(--primary);cursor:pointer;text-decoration:underline"><img class="emoji-icon-sm" src="icns-svg/menu-bar/ingredients.svg?v=fd92e9fb15" alt="" style="opacity:.5"> All samples</a>`);
  // Drill DOWN into the raw reports feeding this card — honoring the descendants
  // toggle — scoped into the Test Reports list (uid in [...] search, Back returns
  // here). Mirrors the formula Test Performance card's pivot.
  const _perfBatchIds = (includeDesc && toggleAvailable) ? [b.id, ...descendants.map(d => d.id)] : [b.id];
  const _perfBatchSet = new Set(_perfBatchIds);
  const _perfSampleIds = new Set((db.samples || []).filter(s => _perfBatchSet.has(s.batchId)).map(s => s.id));
  const _perfUids = (db.testResults || []).filter(t => _perfSampleIds.has(t.sampleId)).map(t => t.uid).filter(Boolean);
  // Straight into Stability at the batch level (14g), as on the sample page.
  const _perfDates = new Set((db.testResults || []).filter(t => _perfSampleIds.has(t.sampleId)).map(t => t.testDate).filter(Boolean));
  if (_perfDates.size >= 2) pivots.push(`<a onclick="perfOpenTrend('batch','${b.id}')" style="color:var(--primary);cursor:pointer;text-decoration:underline" title="Open this batch in Stability &amp; Trends. Back returns here."><img class="emoji-icon-sm" src="icns-svg/menu-bar/sine-wave.svg?v=6b4bf12c00" alt=""> Stability view</a>`);
  if (_perfUids.length) {
    const _one = _perfUids.length === 1;
    pivots.push(`<a onclick="openRecordsInList('test','${escJsAttr(_perfUids.join(','))}')" style="color:var(--primary);cursor:pointer;text-decoration:underline" title="Open ${_one ? 'this report' : `these ${_perfUids.length} reports`} in the Test Reports list — sort, filter, bulk-set status, print labels, or open one. Back returns here."><img class="emoji-icon-sm" src="icns-svg/menu-bar/test-reports.svg?v=c10516d302" alt=""> Test Reports (${_perfUids.length})</a>`);
  }

  const descToggleBtn = toggleAvailable
    ? `<button class="btn btn-secondary btn-sm asm-toolbar-toggle${includeDesc?' on':''}" onclick="toggleBatchPerfIncludeDescendants('${b.id}')" title="On: also count samples from every descendant batch. Off: only samples of this batch.">${includeDesc?'✓':'⌥'} Include descendants</button>`
    : '';
  return `<div class="card" style="margin-bottom:16px">
    <div class="card-header">
      <h2><img class="emoji-icon" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt=""> Test Performance</h2>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:flex-end">
        <span style="font-size:11.5px;color:var(--dk-muted, #64748b)">${headerMeta}</span>
        ${descToggleBtn}
      </div>
    </div>
    <div class="card-body" style="padding:0">
      ${highlightsHtml}
      <div style="overflow-x:auto">
        <table class="perf-table" style="width:100%;border-collapse:collapse;font-size:12.5px">
          <thead>
            <tr style="background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border)">
              <th style="text-align:left;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em">Parameter</th>
              <th style="text-align:right;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em">Latest</th>
              <th style="text-align:left;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em">Spec</th>
              <th style="text-align:center;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em">Result</th>
              <th style="text-align:left;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em" title="Sparkline across all test runs for this batch's samples; dot color tracks pass/fail">Trend</th>
              <th style="text-align:right;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em" title="Number of numeric measurements across all test reports for this batch">n</th>
            </tr>
          </thead>
          <tbody>
            ${(summary.rows || summary.paramSummaries).map(p => _formulaPerfRowHtml(p, { level: 'batch', entityId: b.id })).join('')}
          </tbody>
        </table>
      </div>
      <div style="padding:10px 14px;border-top:1px solid var(--border);background:var(--dk-subtle, #fafbff);display:flex;gap:14px;align-items:center;font-size:12px;flex-wrap:wrap">
        <span style="color:var(--dk-muted, #64748b)">Pivot to broader / wider view:</span>
        ${pivots.join('<span style="color:var(--dk-dim, #cbd5e1)">·</span>')}
      </div>
    </div>
  </div>`;
}

// ============================================================
// BATCH ACTUAL COMPOSITION
// ============================================================
// A batch is one mixing event → one canonical actualComposition. Same
// row shape as Formulation.composition + per-row devReason/devNote
// (mirroring sample.actualVariants[].composition). Samples pulled from
// the batch inherit this composition by default; a sample's own
// actualVariant is treated as an override (rare — only when the aliquot
// was further modified post-batch).

// Editable composition table for a single batch. Mirrors the sample
// variant editor's column shape: Ingredient/Sub-formula · Amount ·
// Unit · Role · Deviation · ✕. Uses _VARIANT_DEVIATION_REASONS /
// _VARIANT_DEVIATION_LABELS from samples.js (loaded after this file
// in script-tag order — referenced at call-time, not module load).
function _batchActualCompositionCardHtml(b, f) {
  const hasActual = Array.isArray(b.actualComposition) && b.actualComposition.length > 0;
  const proposalEmpty = !f || !Array.isArray(f.composition) || !f.composition.length;
  // Merged "planned vs actual" surface: ONE table you flip between weigh-out
  // AMOUNTS (kg) and composition % via a toggle, instead of two stacked tables.
  // Both are rendered; the toggle shows one (each keeps its own mode-specific
  // controls — unit picker + yield banner in Amounts, Sync / Save-as-formula in
  // %). The toggle only appears once there are actuals AND a proposal to compare
  // against; otherwise the amounts weigh-out shows on its own.
  const diffAvailable = hasActual && !proposalEmpty;
  const basis = _batchCompBasis();
  const showPct = diffAvailable && basis === 'percent';
  const toggle = diffAvailable ? `
    <span class="asm-toggle-group" data-comp-basis-toggle="${b.id}" style="margin-left:auto">
      <button type="button" class="asm-toggle${showPct ? '' : ' on'}" data-basis="amounts" onclick="_batchSetCompBasis('${b.id}','amounts')" title="Show concrete weigh-out amounts + yield" style="white-space:nowrap">⚖ Amounts</button>
      <button type="button" class="asm-toggle${showPct ? ' on' : ''}" data-basis="percent" onclick="_batchSetCompBasis('${b.id}','percent')" title="Show each ingredient as a % of the batch, vs the recipe" style="white-space:nowrap">% Composition</button>
    </span>` : '';
  return `
    <div class="card" id="batch-composition-card-${b.id}" style="margin-bottom:16px">
      <div class="card-header">
        <h2>Composition</h2>
        <div style="display:flex;gap:8px;align-items:center;font-size:11px;color:var(--text-muted);flex:1;min-width:0;margin-left:14px">
          <span style="min-width:0">${hasActual
            ? 'Editing the as-prepared composition. Samples pulled from this batch inherit these values.'
            : (proposalEmpty ? 'Linked formula has no composition yet.' : 'Log what actually got mixed. Samples pulled from this batch will inherit your edits.')}</span>
          ${toggle}
        </div>
      </div>
      <div class="card-body">
        <div class="fl-rx-wrap" id="fl-rx-bwrap-${b.id}">${typeof flRxBatchStripHtml === 'function' ? flRxBatchStripHtml(b) : ''}</div>
        <div id="batch-comp-actions-${b.id}">${_batchCompActionsBarHtml(b.id)}</div>
        <div id="batch-comp-amounts-${b.id}" style="display:${showPct ? 'none' : 'block'}"><div id="batch-weighout-${b.id}">${_batchWeighoutPanelHtml(b)}</div></div>
        <div id="batch-comp-pct-${b.id}" style="display:${showPct ? 'block' : 'none'}"><div id="batch-actual-diff-${b.id}">${renderBatchActualDiff(b.id)}</div></div>
        <div id="batch-actual-editor-${b.id}">${renderBatchActualEditor(b.id)}</div>
      </div>
    </div>`;
}

// Per-device preference for the merged Composition view: 'amounts' (weigh-out)
// or 'percent' (composition %). Toggling flips the two panels' visibility in
// place — no full re-render, so scroll + focus stay put.
function _batchCompBasis() {
  try { return localStorage.getItem('formlab_batch_comp_basis') === 'percent' ? 'percent' : 'amounts'; } catch (_) { return 'amounts'; }
}

// Composition write-back actions — the deviation summary + "Sync proposal to
// actual" / "Save as new formula". Lives ABOVE the Amounts/% panels so it's
// always available, not trapped inside whichever view is toggled on.
function _batchCompActionsBarHtml(batchId) {
  const b = getBatch(batchId);
  if (!b || !Array.isArray(b.actualComposition) || !b.actualComposition.length) return '';
  const diff = _batchActualDiffRows(b);
  const changedCount = diff ? diff.changedCount : 0;
  const sampleCount = db.samples.filter(s => s.batchId === batchId).length;
  const summary = !diff ? ''
    : (changedCount === 0
        ? `<span style="font-size:11.5px;color:var(--dk-green-fg, #15803d)">✓ Matches the proposal exactly</span>`
        : `<span style="font-size:11.5px;color:var(--dk-amber-fg, #b45309)">${changedCount} ingredient${changedCount === 1 ? ' deviates' : 's deviate'} from the proposal${sampleCount ? ` · inherited by ${sampleCount} sample${sampleCount === 1 ? '' : 's'}` : ''}</span>`);
  const syncBtn = (diff && changedCount > 0)
    ? `<button type="button" class="btn btn-secondary btn-sm" onclick="syncProposalFromBatch('${batchId}')" title="Overwrite the linked formula with the as-prepared values of this batch.">⇒ Sync proposal to actual</button>`
    : '';
  const saveNewBtn = `<button type="button" class="btn btn-secondary btn-sm" onclick="saveBatchAsNewFormula('${batchId}')" title="Snapshot this batch's as-prepared composition into a NEW formula, leaving the linked one untouched. Use when the batch evolved into its own recipe.">⧉ Save as new formula</button>`;
  return `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:11px">
    ${summary}<span style="margin-left:auto"></span>${syncBtn}${saveNewBtn}
  </div>`;
}
function _refreshBatchCompActions(batchId) {
  const el = document.getElementById('batch-comp-actions-' + batchId);
  if (el) el.innerHTML = _batchCompActionsBarHtml(batchId);
}

// Highlight the weigh-out sheet's row for the ingredient being edited below —
// so you can see, as you adjust an as-prepared amount, which planned row it maps
// to. Keyed by 'i:<id>' / 'f:<id>' (same key both tables use). No-op (clears) on
// an empty key or when the weigh-out isn't the visible panel.
function _batchHighlightWeighoutRow(batchId, key) {
  const wo = document.getElementById('batch-weighout-' + batchId);
  if (!wo) return;
  wo.querySelectorAll('tr.wo-row-focus').forEach(tr => tr.classList.remove('wo-row-focus'));
  if (!key) return;
  const sel = (typeof CSS !== 'undefined' && CSS.escape) ? CSS.escape(key) : key.replace(/"/g, '\\"');
  const row = wo.querySelector('tr[data-wo-key="' + sel + '"]');
  if (row) row.classList.add('wo-row-focus');
}
// Clear the highlight once focus leaves the as-prepared editor entirely (a tick
// later, so tabbing between fields in the same/next row re-highlights first).
function _batchEditorRowBlur(batchId) {
  setTimeout(function () {
    const tb = document.getElementById('batch-actual-tbody-' + batchId);
    if (tb && (!document.activeElement || !tb.contains(document.activeElement))) {
      _batchHighlightWeighoutRow(batchId, null);
    }
  }, 0);
}
function _batchSetCompBasis(batchId, basis) {
  const pct = basis === 'percent';
  try { localStorage.setItem('formlab_batch_comp_basis', pct ? 'percent' : 'amounts'); } catch (_) {}
  const amtW = document.getElementById('batch-comp-amounts-' + batchId);
  const pctW = document.getElementById('batch-comp-pct-' + batchId);
  if (amtW) amtW.style.display = pct ? 'none' : 'block';
  if (pctW) pctW.style.display = pct ? 'block' : 'none';
  const grp = document.querySelector('[data-comp-basis-toggle="' + batchId + '"]');
  if (grp) grp.querySelectorAll('.asm-toggle').forEach(btn =>
    btn.classList.toggle('on', btn.getAttribute('data-basis') === (pct ? 'percent' : 'amounts')));
}

// ---- Planned weigh-out (Tier 1) ------------------------------------
// Turn the linked formula + batch size into concrete per-ingredient
// amounts a technician can weigh at the bench — the "more than
// percentages" guidance. Pure data; UI in _batchWeighoutPanelHtml.
function _batchPlannedWeighout(batch) {
  if (!batch) return { available: false, reason: 'no-batch' };
  const f = (typeof flBatchFormula === 'function' ? flBatchFormula(batch) : db.formulations.find(x => x.id === batch.formulationId));
  if (!f || !Array.isArray(f.composition) || !f.composition.length) return { available: false, reason: 'no-formula' };
  let qty = parseFloat(batch.targetQuantity);
  if (!isFinite(qty) || qty <= 0) return { available: false, reason: 'no-qty', formula: f };
  let unit = (batch.unit || '').trim();
  // A count batch (12 candles) weighs out through its mass per unit, as its cost does (2 Dec).
  let _count = null;
  const _um = batch.unitMass, _umv = _um ? parseFloat(_um.value) : NaN;
  if (unit && !(typeof isMassUnit === 'function' && isMassUnit(unit)) && !(typeof isVolUnit === 'function' && isVolUnit(unit))
      && isFinite(_umv) && _umv > 0 && typeof isMassUnit === 'function' && isMassUnit(_um.unit)) { _count = qty; qty = +(qty * _umv).toFixed(6); unit = _um.unit; }
  if (typeof scaleCompositionToBatch !== 'function') return { available: false, reason: 'no-fn' };
  const scaled = scaleCompositionToBatch(f, qty, unit, { count: _count });   // 12 candles: 12 wicks (3 Dec)
  if (!scaled) return { available: false, reason: 'bad-unit', unit, qty, formula: f };
  const rows = [];
  let total = 0, nominalTotal = 0, correctedAny = false;
  f.composition.forEach(c => {
    const rawAmt = scaled.byRow.get(c);
    const pc = (typeof correctAmountForPurity === 'function') ? correctAmountForPurity(c, rawAmt, batch.lotPins || null, { batchId: batch.id }) : { amount: rawAmt, purity: null, activeAmount: rawAmt };
    const amt = pc.amount;
    const key = c.formulationId ? ('f:' + c.formulationId) : (c.ingredientId ? ('i:' + c.ingredientId) : '');
    // Plain-text marker, NOT the fl-tri span: this name is rendered through
    // esc() in the weigh-out table, so markup here printed literally on the
    // sheet the operator weighs from.
    const name = c.formulationId
      ? '▸ ' + (db.formulations.find(g => g.id === c.formulationId)?.name || '(sub-formula)')
      : (db.ingredients.find(i => i.id === c.ingredientId)?.name || '(ingredient)');
    const _cntd = scaled.counted && scaled.counted.has(c);   // a wick: counted, not part of the batch mass (3 Dec)
    if (!_cntd && amt != null && isFinite(amt)) total += amt;
    if (!_cntd && pc.activeAmount != null && isFinite(pc.activeAmount)) nominalTotal += pc.activeAmount;
    if (pc.purity != null) correctedAny = true;
    const _ingRow = c.ingredientId ? (db.ingredients || []).find(i => i.id === c.ingredientId) : null;
    // A pinned lot's own assay is the basis (pc.lotBasis): nothing to warn about.
    const lotDev = (_ingRow && pc.purity != null && !pc.lotBasis && typeof lotPurityDeviation === 'function') ? lotPurityDeviation(_ingRow, { batchId: batch.id, amount: amt }) : null;
    rows.push({ key, name, amount: amt, comp: c, purity: pc.purity, activeAmount: pc.activeAmount, lotDev, lotBasis: pc.lotBasis || null,
      pieces: scaled.pieces && scaled.pieces.has(c) ? scaled.pieces.get(c) : null, pieceUnit: c.unit || '', counted: _cntd });
  });
  // q.s. balancing: if a row's role is the balance ingredient, hold the batch
  // at target by absorbing the purity gross-up into it. With a finished
  // density the per-row volumes are pure-ingredient volumes that don't sum to
  // the target (mixing isn't additive), so the balance holds the PARTS sum —
  // i.e. the total mass the finished density fixed — not the nominal volume.
  const qsTarget = (scaled.density && scaled.density.source === 'finished' && scaled.partsSum != null) ? scaled.partsSum : qty;
  const qs = (typeof applyQsBalance === 'function') ? applyQsBalance(rows, qsTarget) : { qsApplied: false, qsShort: false };
  if (qs.qsApplied) total = rows.reduce((s, r) => s + ((r.amount != null && isFinite(r.amount) && !(scaled.counted && scaled.counted.has(r.comp))) ? r.amount : 0), 0);
  return { available: true, unit: scaled.unit, qty, rows, total, nominalTotal, correctedAny, qsApplied: qs.qsApplied, qsShort: qs.qsShort, anyNull: scaled.anyNull, formula: f,
           density: scaled.density || null, totalMassKg: scaled.totalMassKg ?? null, partsSum: scaled.partsSum ?? null };
}

function _batchWeighoutPanelHtml(batch) {
  return renderWeighoutPanel(_batchPlannedWeighout(batch), batch.actualComposition, batch.formulationId ? (typeof flBatchFormula === 'function' ? flBatchFormula(batch) : db.formulations.find(x => x.id === batch.formulationId)) : null, `copyPlannedToBatchActual('${batch.id}')`, 'batch')
    + _batchYieldLineHtml(batch) + _batchWeighoutStockHtml(batch);
}

// ====== Weigh-out ↔ actual yield ↔ stock (25d) ======
// Jun, 2026-10-15: "if actual yield is put in, should the user be reminded to update it during
// weigh out? the actual yield and weigh out are connected right?" They are, as input and output:
// the weigh-out is what went in, the yield what came out, the difference the process loss.
//
// The line under the weigh-out puts the two side by side: "Weighed in 20,000 g → yield
// 19,500 g · 500 g lost (97.5%)", or a Record yield link when there is none. It turns amber when
// they can't both be right: more out than in, or a loss over 10% (a yield typed when the batch
// was made, before the real weigh-out). Mass batches only: volumes don't add.
function _batchYieldLineHtml(b) {
  const inp = _batchWeighedInTotal(b);
  if (!inp) return '';
  const n = (v) => (+(+v).toFixed(4)).toLocaleString();
  const y = parseFloat(b.actualYield);
  const box = (tone, html) => `<div class="batch-yield-line${tone ? ' is-' + tone : ''}">${html}</div>`;
  if (!isFinite(y)) {
    return box('', `Weighed in <strong>${n(inp.total)} ${esc(inp.unit)}</strong> · no actual yield yet <button type="button" class="btn btn-secondary btn-sm" onclick="_batchRecordYield('${escJsAttr(b.id)}')">Record yield</button>`);
  }
  const lost = inp.total - y, pct = y / inp.total * 100;
  const head = `Weighed in <strong>${n(inp.total)} ${esc(inp.unit)}</strong> → yield <strong>${n(y)} ${esc(inp.unit)}</strong>`;
  if (y > inp.total * (1 + 1e-9)) {
    return box('warn', `${head} · <strong>${n(-lost)} ${esc(inp.unit)} more out than went in.</strong> Check the yield (or log the extra material in the weigh-out). <button type="button" class="btn btn-secondary btn-sm" onclick="_batchRecordYield('${escJsAttr(b.id)}')">Edit yield</button>`);
  }
  if (lost / inp.total > 0.10) {
    return box('warn', `${head} · ${n(lost)} ${esc(inp.unit)} lost (${+pct.toFixed(1)}%). A loss that large often means the yield was entered before the weigh-out: check it. <button type="button" class="btn btn-secondary btn-sm" onclick="_batchRecordYield('${escJsAttr(b.id)}')">Edit yield</button>`);
  }
  return box('', `${head} · ${n(lost)} ${esc(inp.unit)} lost (${+pct.toFixed(1)}%)`);
}
function _batchRecordYield(batchId) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  openBatchModal(batchId);
  setTimeout(() => { const el = document.getElementById('bm-actual-yield'); if (el) { el.focus(); if (el.select) el.select(); } }, 60);
}

// Stock follows the weigh-out (25d). A started batch takes its RECIPE amounts (recipe × target,
// computeBatchConsumption); editing the weigh-out moved no stock, so a batch that used more or
// less of an ingredient left stock off by the difference. Each ingredient in the weigh-out is
// compared with what the batch has taken of it (its recipe draw plus any additions), and the
// difference is offered as one confirmation. The corrections ride the 'batch-add' family: the
// recipe reconciliation (computeBatchAdjustment) skips it, so a later edit of the target can't
// undo them, and cancelling, deleting or restoring the batch reverses and replays them like an
// added material. Ingredients missing from the weigh-out are left as taken (enter 0 to return
// one); an ingredient still owing its planned draw is left to "Take stock now".
function _batchWeighedPerIngredient(b) {
  const out = new Map();
  const parent = db.formulations.find(f => f.id === b.formulationId) || null;
  const add = (ing, v, why) => {
    const cur = out.get(ing.id) || { ing, amount: 0, ok: true, why: '' };
    if (v == null || !isFinite(v)) { cur.ok = false; cur.why = why; } else cur.amount += v;
    out.set(ing.id, cur);
  };
  // A weigh-out written as a composition (wt%) is that share of the batch's mass target.
  const tq = parseFloat(b.targetQuantity);
  const targetKg = (isFinite(tq) && tq > 0 && b.unit && typeof isMassUnit === 'function' && isMassUnit(b.unit) && typeof massToKg === 'function' && massToKg(b.unit) != null) ? tq * massToKg(b.unit) : null;
  const isPct = (u) => /^(wt\s*%|%|w\/w\s*%?)$/i.test(String(u || '').trim());
  (b.actualComposition || []).forEach(row => {
    if (!row) return;
    let amt = parseFloat(row.amount);
    if (!isFinite(amt)) return;
    let unit = row.unit;
    if (isPct(unit)) {
      if (targetKg == null) { const ing0 = row.ingredientId && db.ingredients.find(i => i.id === row.ingredientId); if (ing0) add(ing0, null, 'wt% needs a mass target'); return; }
      amt = targetKg * amt / 100; unit = 'kg';
    }
    if (row.ingredientId) {
      const ing = db.ingredients.find(i => i.id === row.ingredientId);
      if (ing) add(ing, _convertAmountToStockUnit(amt, unit, ing), `${unit || 'no unit'} → ${ing.stockUnit || 'no stock unit'}`);
    } else if (row.formulationId && typeof _flattenComposition === 'function' && typeof sumActualRowsMassKg === 'function') {
      const sub = db.formulations.find(f => f.id === row.formulationId);
      const kg = sub ? (unit === 'kg' && isPct(row.unit) ? amt : (sumActualRowsMassKg([row], parent) || {}).kg) : null;
      ((sub && _flattenComposition(sub).rows) || []).filter(r => r.ingredientId).forEach(r => {
        const ing = db.ingredients.find(i => i.id === r.ingredientId);
        if (ing) add(ing, (kg > 0 && isFinite(r._weight)) ? _convertAmountToStockUnit(kg * r._weight, 'kg', ing) : null, 'sub-formula amount');
      });
    }
  });
  return out;
}
function computeBatchWeighoutStock(b) {
  if (typeof _inventoryFeatureOn === 'function' && !_inventoryFeatureOn()) return null;
  if (!b || !Array.isArray(b.actualComposition) || !b.actualComposition.length) return null;
  if (!['In Progress', 'Completed'].includes(b.status)) return null;
  // An ingredient whose planned draw is still owed (declined, or short of stock) is left to
  // "Take stock now": adjusting it here too would draw it twice.
  const owed = new Set(((typeof computeBatchAdjustment === 'function') ? computeBatchAdjustment(b) : [])
    .filter(x => x && x.ok && x.ing && x.delta < -1e-9).map(x => x.ing.id));
  const logged = (typeof _sumBatchMovements === 'function') ? _sumBatchMovements(b.id) : new Map();
  if (![...logged.values()].some(r => Math.abs(r.totalDelta) > 1e-9)) return null;   // took nothing: made before tracking, or not started
  const added = new Map();
  (db.stockMovements || []).forEach(m => {
    if (!m || m.batchId !== b.id || !m.ingredientId) return;
    if (m.reason !== 'batch-add' && m.reason !== 'batch-add-reverse' && m.reason !== 'batch-add-restore') return;
    added.set(m.ingredientId, (added.get(m.ingredientId) || 0) + (parseFloat(m.delta) || 0));
  });
  const rows = [], bad = [];
  for (const [ingId, w] of _batchWeighedPerIngredient(b)) {
    const ing = w.ing;
    if (typeof _isInventoryTracked === 'function' && !_isInventoryTracked(ing)) continue;
    if (owed.has(ingId)) continue;
    if (!w.ok) { bad.push({ ing, why: w.why }); continue; }
    const lg = logged.get(ingId);
    if (lg && lg.unit && ing.stockUnit && lg.unit !== ing.stockUnit) { bad.push({ ing, why: `taken in ${lg.unit}, stock kept in ${ing.stockUnit}` }); continue; }
    const taken = -((lg && lg.totalDelta) || 0) - (added.get(ingId) || 0);
    const need = w.amount - taken;
    if (Math.abs(need) <= Math.max(1e-6, 1e-4 * Math.max(Math.abs(w.amount), Math.abs(taken)))) continue;
    rows.push({ ing, unit: ing.stockUnit, weighed: +w.amount.toFixed(6), taken: +taken.toFixed(6), delta: +(-need).toFixed(6), ok: true });
  }
  return (rows.length || bad.length) ? { rows, bad } : null;
}
function _batchWeighoutStockHtml(b) {
  const r = computeBatchWeighoutStock(b);
  if (!r || !r.rows.length) return '';
  const n = (v) => (+(+v).toFixed(3)).toLocaleString();
  const parts = r.rows.slice(0, 3).map(x => `${n(Math.abs(x.delta))} ${esc(x.unit)} ${x.delta < 0 ? 'more' : 'less'} ${esc(x.ing.name || x.ing.uid)}`);
  const more = r.rows.length > 3 ? ` and ${r.rows.length - 3} more` : '';
  return `<div class="batch-weighout-stock">Stock was taken for the planned amounts; the weigh-out used ${parts.join(', ')}${more}.
    <button type="button" class="btn btn-secondary btn-sm" onclick="confirmBatchWeighoutStock('${escJsAttr(b.id)}')">Adjust stock to the weigh-out</button></div>`;
}
function confirmBatchWeighoutStock(batchId) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  const b = getBatch(batchId);
  const r = b ? computeBatchWeighoutStock(b) : null;
  if (!r || !r.rows.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.15902ada4f", { defaultValue: "Stock already matches the weigh-out." }) : ('Stock already matches the weigh-out.'))); return; }
  const n = (v) => (+(+v).toFixed(3)).toLocaleString();
  const th = (t, right) => `<th style="text-align:${right ? 'right' : 'left'};padding:6px 10px;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em">${t}</th>`;
  const rowHtml = r.rows.map(x => {
    const cur = parseFloat(x.ing.stockOnHand);
    const after = isFinite(cur) ? cur + x.delta : null;
    return `<tr style="border-bottom:1px solid var(--dk-line-soft, #f1f5f9)">
      <td style="padding:6px 10px;font-size:12.5px">${esc(x.ing.name || x.ing.uid)}${typeof _lotDrawSubline === 'function' && x.delta < 0 ? _lotDrawSubline({ ing: x.ing, delta: x.delta, unit: x.unit }) : ''}</td>
      <td style="padding:6px 10px;font-size:12px;text-align:right;font-variant-numeric:tabular-nums;color:var(--text-muted)">${n(x.taken)} → ${n(x.weighed)} ${esc(x.unit)}</td>
      <td style="padding:6px 10px;font-size:12.5px;text-align:right;font-variant-numeric:tabular-nums;font-weight:600;color:${x.delta > 0 ? 'var(--dk-green-fg, #15803d)' : 'var(--dk-red-fg, #991b1b)'}">${x.delta > 0 ? '+' : '−'}${n(Math.abs(x.delta))} ${esc(x.unit)}</td>
      <td style="padding:6px 10px;font-size:12px;font-variant-numeric:tabular-nums;color:${after != null && after < 0 ? 'var(--dk-red-fg, #dc2626)' : 'var(--text-muted)'}">${after != null ? n(after) + ' ' + esc(x.unit) : '—'}</td>
    </tr>`;
  }).join('');
  const badHtml = r.bad.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.344e2716d4", { defaultValue: "<div style=\"margin-top:10px;font-size:12px;color:var(--dk-amber-fg, #b45309)\">Left as taken (can't convert): {{p0}}.</div>", p0: r.bad.map(x => esc(x.ing.name || x.ing.uid) + ' (' + esc(x.why) + ')').join(', ') }) : (`<div style="margin-top:10px;font-size:12px;color:var(--dk-amber-fg, #b45309)">Left as taken (can't convert): ${r.bad.map(x => esc(x.ing.name || x.ing.uid) + ' (' + esc(x.why) + ')').join(', ')}.</div>`)) : '';
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.b9bb42ec6f", { defaultValue: "Adjust stock to the weigh-out?" }) : ('Adjust stock to the weigh-out?')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.28797805d1", { defaultValue: "<div style=\"font-size:13px;margin-bottom:10px;line-height:1.5\">Batch <strong>{{p0}}</strong> took its planned amounts from stock. These ingredients were weighed out differently; stock moves by the difference. Ingredients missing from the weigh-out stay as taken.</div> <table style=\"width:100%;border-collapse:collapse\"> <thead><tr style=\"background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border)\">{{p1}}{{p2}}{{p3}}{{p4}}</tr></thead> <tbody>{{p5}}</tbody> </table>{{p6}}", p0: esc(b.uid || ''), p1: th('Ingredient'), p2: th('Taken → weighed', true), p3: th('Stock', true), p4: th('After'), p5: rowHtml, p6: badHtml }) : (`
    <div style="font-size:13px;margin-bottom:10px;line-height:1.5">Batch <strong>${esc(b.uid || '')}</strong> took its planned amounts from stock. These ingredients were weighed out differently; stock moves by the difference. Ingredients missing from the weigh-out stay as taken.</div>
    <table style="width:100%;border-collapse:collapse">
      <thead><tr style="background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border)">${th('Ingredient')}${th('Taken → weighed', true)}${th('Stock', true)}${th('After')}</tr></thead>
      <tbody>${rowHtml}</tbody>
    </table>${badHtml}`)), () => {
    const note = `Weigh-out of batch ${b.uid || b.id}`;
    r.rows.forEach(x => {
      if (typeof _consumeWithLots === 'function') _consumeWithLots(x, { reason: 'batch-add', batchId: b.id, note });
      else recordStockMovement({ ingredientId: x.ing.id, delta: x.delta, unit: x.unit, reason: 'batch-add', batchId: b.id, note }, { silent: true });
    });
    if (typeof _audit === 'function') _audit('update', 'batch', b.id, `Stock adjusted to the weigh-out: ${r.rows.length} ingredient${r.rows.length === 1 ? '' : 's'}`);
    const left = computeBatchWeighoutStock(getBatch(b.id));
    toast(left && left.rows.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.09af2a9920", { defaultValue: "Stock adjusted, but {{p0}} ingredient{{p1}} short: the batch offers the rest once stock arrives.", p0: left.rows.length, p1: left.rows.length === 1 ? ' is' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.6cc7c15195", { defaultValue: "s are" }) : ('s are')) }) : (`Stock adjusted, but ${left.rows.length} ingredient${left.rows.length === 1 ? ' is' : 's are'} short: the batch offers the rest once stock arrives.`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.eb77165b05", { defaultValue: "Stock now matches the weigh-out." }) : ('Stock now matches the weigh-out.')));
    _refreshBatchWeighout(b.id);
  }, false, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.771410ddcd", { defaultValue: "Adjust stock" }) : ('Adjust stock')));
  if (typeof _heldGateMount === 'function') _heldGateMount(r.rows, 'batch', '<strong>Cancel</strong> leaves stock as taken.');   // HL1
}

// Seed the As-prepared table from the planned weigh-out so the technician
// starts from concrete amounts and edits each to what was actually weighed.
function copyPlannedToBatchActual(batchId) {
  const b = getBatch(batchId);
  const w = _batchPlannedWeighout(b);
  if (!w.available) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.9b20e42707", { defaultValue: "Planned weigh-out needs a batch quantity in a mass/volume unit and a formula composition." }) : ('Planned weigh-out needs a batch quantity in a mass/volume unit and a formula composition.'))); return; }
  const doCopy = () => {
    b.actualComposition = w.rows.map(r => {
      const c = r.comp;
      const row = { unit: w.unit, role: c.role || '', devReason: '', devNote: '' };
      if (c.formulationId) row.formulationId = c.formulationId;
      else if (c.ingredientId) row.ingredientId = c.ingredientId;
      row.amount = (r.amount != null && isFinite(r.amount)) ? _weighRound(r.amount) : '';
      if (r.counted && r.pieces != null) { row.amount = r.pieces; row.unit = c.unit || 'piece'; }   // 10 wicks, logged as pieces, not 5 g (27e)
      return row;
    });
    _batchSyncSave(b);
    _rerenderBatchActualCard(batchId);
  };
  // If actuals already exist, confirm the overwrite (modal — webview-safe).
  if (Array.isArray(b.actualComposition) && b.actualComposition.length) {
    confirmDataAction({ title: 'Replace as-prepared?', message: 'This batch already has an as-prepared composition. Replace it with the planned weigh-out amounts?', confirmLabel: 'Replace', danger: true, onConfirm: doCopy });
  } else {
    doCopy();
  }
}

// A planned weigh-out as a composition, when a purity makes it differ from the recipe; null when it doesn't.
function _weighedPlan(w) {
  if (!w || !w.available || !w.correctedAny || w.anyNull) return null;
  return { id: 'weigh-out', total: w.total, unit: w.unit,
    composition: w.rows.map(r => r.counted ? r.comp : { ...r.comp, amount: r.amount, unit: w.unit }) };
}
// As-prepared rows as a recipe: a row the weigh-out grossed up for purity goes back to its pure amount, or the next
// batch would gross it up twice. dev* are the batch's own.
function _asPreparedRecipe(rows, w) {
  const at = new Map(w && w.available ? w.rows.filter(r => r.purity != null).map(r => [r.key, r.purity]) : []);
  return (rows || []).map(c => {
    const { devReason, devNote, ...keep } = c;
    const p = c.ingredientId ? at.get('i:' + c.ingredientId) : null, a = parseFloat(c.amount);
    if (p != null && isFinite(a)) keep.amount = +(a * p / 100).toPrecision(8);
    return JSON.parse(JSON.stringify(keep));
  });
}
// Enough decimals to weigh by: 0.0021 kg stays 2.1 g, 102.1821 kg keeps 4.
const _weighRound = a => +a.toFixed(Math.abs(a) < 0.1 ? 7 : 4);

// Build the diff: flatten proposal + actual into Map<ingredientId, pct>,
// emit one row per leaf across the union. Mirrors _variantDiffRows in
// samples.js — kept separate for now since the entity shape differs
// (batch has no quantity/unit in the same fields).
function _batchActualDiffRows(batch) {
  if (!batch || !Array.isArray(batch.actualComposition) || !batch.actualComposition.length) return null;
  const formulation = (typeof flBatchFormula === 'function' ? flBatchFormula(batch) : db.formulations.find(x => x.id === batch.formulationId));
  if (!formulation) return null;

  const flat = (f) => {
    const out = new Map();
    if (typeof _flattenComposition === 'function') {
      const r = _flattenComposition(f);
      for (const row of r.rows) {
        if (!row.ingredientId) continue;
        const pct = (row._weight || 0) * 100;
        out.set(row.ingredientId, (out.get(row.ingredientId) || 0) + pct);
      }
    }
    for (const [k, v] of out) out.set(k, parseFloat(v.toFixed(4)));
    return out;
  };

  const _mix = f => typeof flMixRows === 'function' ? Object.assign({}, f, { composition: flMixRows(f.composition) }) : f;   // a wick in any unit: not in the mix (27f)
  // As-prepared rows are weighed amounts, so they compare with the weigh-out, not the recipe, when a purity makes the
  // two differ (24 Dec: a batch copied straight from its weigh-out read "2 ingredients deviate").
  const _plan = _weighedPlan(_batchPlannedWeighout(batch));
  const proposed = flat(_mix(_plan || formulation));
  const actual = flat(_mix({ id: 'batch-actual:' + batch.id, composition: batch.actualComposition }));
  const allIds = new Set([...proposed.keys(), ...actual.keys()]);
  // A mass target weighed in mass units: an ingredient deviates when its weighed amount differs from its planned
  // amount, not when its share of a new total moves (dogfood 17 Dec, round 9: 0.1 kg more additive in a 200 kg
  // batch said "3 ingredients deviate", the two base oils too, at Δ 0).
  const _M = typeof MASS_TO_KG !== 'undefined' ? MASS_TO_KG : { g: 0.001, kg: 1, mg: 1e-6 };
  const _tKg = _M[batch.unit || 'kg'] != null && parseFloat(batch.targetQuantity) > 0 ? parseFloat(batch.targetQuantity) * _M[batch.unit || 'kg'] : null;
  const _aRows = (batch.actualComposition || []).filter(c => c && parseFloat(c.amount) > 0);
  const _aKg = _tKg != null && _aRows.length && _aRows.every(c => _M[c.unit] != null)
    ? _aRows.reduce((n, c) => n + parseFloat(c.amount) * _M[c.unit], 0) : null;
  const rows = [];
  for (const ingId of allIds) {
    const p = proposed.get(ingId) || 0;
    const a = actual.get(ingId) || 0;
    const delta = parseFloat((a - p).toFixed(4));
    const _pKg = _aKg != null ? p / 100 * (_plan ? _plan.total * _M[_plan.unit] : _tKg) : null, _wKg = _aKg != null ? a / 100 * _aKg : null;
    const relDelta = p > 0 ? Math.abs(delta) / p : (a > 0 ? 1 : 0);
    const ing = db.ingredients.find(i => i.id === ingId);
    const batchRow = (batch.actualComposition || []).find(c => c.ingredientId === ingId);
    rows.push({
      ingredientId: ingId,
      name: ing?.name || ingId,
      proposedPct: p,
      actualPct: a,
      delta,
      relDelta,
      hasChange: _pKg != null ? Math.abs(_wKg - _pKg) > Math.max(1e-9, 5e-4 * _pKg, 1.01e-6 * _aKg)   /* the shares' own rounding, 4 decimals of a percent */ : Math.abs(delta) > 0.001,
      devReason: batchRow?.devReason || '',
      devNote: batchRow?.devNote || '',
      deltaG: _batchDeltaGrams(batch, delta),
    });
  }
  // Biggest deviations first, ties in recipe order (2 Dec, as on samples).
  const _ord = new Map([...allIds].map((id, i) => [id, i]));
  const _dev = r => Math.abs(r.delta) > 0.001 ? Math.abs(r.delta) : 0;
  rows.sort((x, y) => _dev(y) - _dev(x) || _ord.get(x.ingredientId) - _ord.get(y.ingredientId));
  return { rows, changedCount: rows.filter(r => r.hasChange).length, formulation };
}

// Convert a Δ% into grams using the batch's targetQuantity (the closest
// thing a batch has to "size"). Same caveat as the sample version —
// mass units only; volume needs density rollup.
function _batchDeltaGrams(batch, deltaPct) {
  if (!batch || batch.targetQuantity == null) return null;
  const qty = parseFloat(batch.targetQuantity);
  if (!isFinite(qty)) return null;
  const u = String(batch.unit || '').toLowerCase();
  let qtyG = null;
  if (u === 'g')  qtyG = qty;
  else if (u === 'kg') qtyG = qty * 1000;
  else if (u === 'mg') qtyG = qty / 1000;
  if (qtyG == null) return null;
  return parseFloat((deltaPct / 100 * qtyG).toFixed(4));
}

function renderBatchActualDiff(batchId) {
  const batch = getBatch(batchId);
  const diff = _batchActualDiffRows(batch);
  if (!diff) return '';
  const { rows, changedCount } = diff;
  // Δ absolute column follows the weigh-out sheet's display unit (same per-device
  // preference), so both cards read in one consistent unit. Δ is computed in
  // grams; convert it to the chosen unit. Default = the batch's own unit.
  let _dgUnit = (typeof isMassUnit === 'function' && isMassUnit(batch && batch.unit)) ? batch.unit : 'g';
  try { const pref = localStorage.getItem('formlab_weighout_unit_mass'); if (pref && typeof convertQuantity === 'function' && convertQuantity(1, 'g', pref) != null) _dgUnit = pref; } catch (_) {}
  const _dg = g => { if (g == null) return null; if (_dgUnit === 'g') return g; const v = (typeof convertQuantity === 'function') ? convertQuantity(g, 'g', _dgUnit) : null; return (v == null || !isFinite(v)) ? null : v; };
  const dColor = (r) => {
    if (!r.hasChange) return 'var(--dk-faint, #94a3b8)';
    if (r.relDelta < 0.05) return 'var(--dk-green-fg, #15803d)';
    if (r.relDelta < 0.20) return 'var(--dk-amber-fg, #b45309)';
    return 'var(--dk-red-fg, #b91c1c)';
  };
  const dBg = (r) => {
    if (!r.hasChange) return 'transparent';
    if (r.relDelta < 0.05) return 'var(--dk-green-bg, #f0fdf4)';
    if (r.relDelta < 0.20) return 'var(--dk-amber-bg, #fffbeb)';
    return 'var(--dk-red-bg, #fef2f2)';
  };
  const fmt = (n, signed) => n == null ? '' : (signed && n > 0 ? '+' : '') + n.toFixed(2);
  // Write-back actions (Sync / Save as new formula) + the deviation summary live
  // in the always-visible actions bar above the panels (_batchCompActionsBarHtml),
  // so they work in both Amounts and % views — not just here.
  const labels = (typeof _VARIANT_DEVIATION_LABELS !== 'undefined') ? _VARIANT_DEVIATION_LABELS : {};
  return `
  <div style="border:1px solid var(--dk-line-soft, #e2e8f0);border-radius:8px;padding:12px 14px;margin-bottom:12px;background:var(--dk-subtle, #fafbff)">
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:2px">
      <span style="font-size:13px;font-weight:600;color:var(--dk-text, #0f172a)">⇄ Composition check — proposed vs as-prepared (%)</span>
    </div>
    <div style="font-size:11px;color:var(--dk-muted, #64748b);line-height:1.5;margin:0 0 9px">
      Each ingredient as a <strong>% of the batch</strong> — this compares recipe <em>ratios</em>, not amounts. It can read “matches” even when the ⚖ weigh-out amounts differ, if you kept the same proportions but a bigger or smaller total. Use the weigh-out above for absolute amounts; the <strong>Δ ${esc(_dgUnit)}</strong> column here converts each % gap back to weight.
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:12px">
      <thead><tr style="background:var(--dk-subtle, #f8fafc)">
        <th style="padding:5px 8px;text-align:left;color:var(--dk-text-3, #475569);font-weight:400;width:28px" title="Row number — this table is ordered by deviation (biggest changes first)">#</th>
        <th style="padding:5px 8px;text-align:left;color:var(--dk-text-3, #475569);font-weight:400">Ingredient</th>
        <th style="padding:5px 8px;text-align:right;color:var(--dk-text-3, #475569);font-weight:400" title="From the linked formula's composition, flattened over any sub-formulas">Proposed %</th>
        <th style="padding:5px 8px;text-align:right;color:var(--dk-text-3, #475569);font-weight:400" title="From this batch's as-prepared composition, flattened over any sub-formulas">Actual %</th>
        <th style="padding:5px 8px;text-align:right;color:var(--dk-text-3, #475569);font-weight:400">Δ %</th>
        ${rows.some(r => r.deltaG != null) ? `<th style="padding:5px 8px;text-align:right;color:var(--dk-text-3, #475569);font-weight:400" title="Δ converted to an absolute amount using this batch's target quantity, shown in the weigh-out's display unit. Mass-unit batches only.">Δ ${esc(_dgUnit)}</th>` : ''}
        <th style="padding:5px 8px;text-align:left;color:var(--dk-text-3, #475569);font-weight:400">Flag</th>
      </tr></thead>
      <tbody>
        ${rows.map((r, i) => `<tr style="background:${dBg(r)}">
          <td style="padding:4px 8px;color:var(--dk-faint, #94a3b8)">${i + 1}</td>
          <td style="padding:4px 8px">${esc(r.name)}</td>
          <td style="padding:4px 8px;text-align:right;font-variant-numeric:tabular-nums;color:var(--dk-muted, #64748b)">${fmt(r.proposedPct)}</td>
          <td style="padding:4px 8px;text-align:right;font-variant-numeric:tabular-nums;color:var(--dk-text, #0f172a);font-weight:${r.hasChange ? 600 : 400}">${fmt(r.actualPct)}</td>
          <td style="padding:4px 8px;text-align:right;font-variant-numeric:tabular-nums;color:${dColor(r)};font-weight:${r.hasChange ? 600 : 400}">${r.hasChange ? fmt(r.delta, true) : '—'}</td>
          ${rows.some(rr => rr.deltaG != null) ? `<td style="padding:4px 8px;text-align:right;font-variant-numeric:tabular-nums;color:${dColor(r)}">${r.deltaG != null && r.hasChange ? fmt(_dg(r.deltaG), true) : ''}</td>` : ''}
          <td style="padding:4px 8px;color:var(--dk-muted, #64748b);font-size:11px">${r.devReason ? `<span title="${esc(r.devNote || '')}" style="background:var(--dk-amber-bg2, #fef3c7);color:var(--dk-amber-fg, #78350f);padding:1px 6px;border-radius:3px">${esc(labels[r.devReason] || r.devReason)}</span>` : ''}</td>
        </tr>`).join('')}
      </tbody>
    </table>
  </div>`;
}

// Editable composition table for the batch's as-prepared values.
// Row shape matches sample variants (with deviation column). Empty
// state offers "Copy proposal to start" so the user doesn't have to
// retype 12 ingredients from scratch.
function renderBatchActualEditor(batchId) {
  const batch = getBatch(batchId);
  if (!batch) return '';
  const comp = batch.actualComposition || [];
  const f = (typeof flBatchFormula === 'function' ? flBatchFormula(batch) : db.formulations.find(x => x.id === batch.formulationId));
  const proposalAvailable = f && Array.isArray(f.composition) && f.composition.length > 0;
  if (!comp.length) {
    return `
    <div style="padding:18px;text-align:center;background:var(--dk-subtle, #f8fafc);border:1px dashed var(--dk-line, #cbd5e1);border-radius:8px">
      <div style="color:var(--dk-muted, #64748b);font-size:13px;margin-bottom:10px">No as-prepared composition logged yet${proposalAvailable ? '' : ' (and the linked formula has no composition to copy from)'}.</div>
      <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
        ${_batchPlannedWeighout(batch).available ? `<button class="btn btn-primary btn-sm" onclick="copyPlannedToBatchActual('${batchId}')" title="The recipe scaled to this batch, in ${esc(batch.unit || 'the batch unit')}. Then edit each row to what you weighed.">⚖ Start from weigh-out — scaled ${esc(batch.unit || '')} amounts</button>` : ''}
        ${proposalAvailable ? `<button class="btn btn-secondary btn-sm" onclick="copyProposalToBatchActual('${batchId}')" title="The formula as written, in its own units, not scaled to the batch size."><span class="fl-import" aria-hidden="true"></span> Copy proposal — recipe as written</button>` : ''}
        <button class="btn btn-secondary btn-sm" onclick="addBatchActualIng('${batchId}')" title="Add a row to the as-prepared record. Logging only — does NOT deduct inventory.">+ Add ingredient from scratch</button>
        <button class="btn btn-secondary btn-sm" onclick="openBatchAddMaterialModal('${batchId}')" title="Add real material not in the recipe and deduct it from inventory. Refunded if you remove the row or cancel the batch.">＋ Add material (deducts stock)</button>
      </div>
    </div>`;
  }
  return `
  ${_composRoleDatalistHtml()}
  <div style="overflow-x:auto;border-radius:6px;border:1px solid var(--dk-line-soft, #e2e8f0)">
    <table style="width:100%;border-collapse:collapse;font-size:12px">
      <thead><tr style="background:var(--dk-raised, #f1f5f9)">
        <th style="padding:5px 8px;text-align:left;color:var(--dk-text-3, #475569);font-weight:400">Ingredient</th>
        <th style="padding:5px 8px;text-align:left;color:var(--dk-text-3, #475569);font-weight:400">Amount</th>
        <th style="padding:5px 8px;text-align:left;color:var(--dk-text-3, #475569);font-weight:400">Unit</th>
        <th style="padding:5px 8px;text-align:left;color:var(--dk-text-3, #475569);font-weight:400">Role</th>
        <th style="padding:5px 8px;text-align:left;color:var(--dk-text-3, #475569);font-weight:400" title="Why this row's amount differs from the proposal. Useful for QA audit trails.">Deviation</th>
        <th style="padding:5px 8px;width:28px"></th>
      </tr></thead>
      <tbody id="batch-actual-tbody-${batchId}">
        ${comp.map((c, i) => _renderBatchActualIngRow(batchId, c, i)).join('')}
      </tbody>
    </table>
  </div>
  <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">
    <button class="btn btn-secondary btn-sm" onclick="addBatchActualIng('${batchId}')" title="Add a row to the as-prepared record. Logging only — does NOT deduct inventory.">+ Add Ingredient</button>
    <button class="btn btn-secondary btn-sm" onclick="openBatchAddMaterialModal('${batchId}')" title="Add material not in the recipe and deduct it from inventory. Refunded if the row is removed or the batch canceled.">＋ Add material (deducts stock)</button>
    ${batch && batch.status && batch.status !== 'Planned' && batch.status !== 'Cancelled' ? `<button class="btn btn-secondary btn-sm" onclick="openBatchAddMaterialModal('${batchId}',{rework:true})"><img class="print-icon" src="icns-svg/menu-bar/batches.svg?v=75566534c3" alt=""> Adjust batch</button>` : ''}
    <button class="btn btn-secondary btn-sm" onclick="clearBatchActual('${batchId}')" title="Remove all rows and start over. The proposal is unaffected.">✕ Clear actual</button>
    <button class="btn btn-primary btn-sm" onclick="saveBatchActual('${batchId}')" title="Commit the current edit and save. (Edits also save automatically as you move between fields.)">✓ Save</button>
    <span id="batch-actual-total-${batchId}" style="font-size:12px;margin-left:4px">${_batchActualTotalHtml(batchId)}</span>
    <span id="batch-actual-saved-${batchId}" style="margin-left:auto;font-size:11px;color:var(--text-muted)">Changes save automatically as you edit.</span>
  </div>`;
}

// The role vocabulary already in this workspace — distinct roles across formula
// + batch compositions, plus ingredient functions (a closely related vocab).
// Powers the as-prepared role field's datalist: a tech picks an existing role
// (so "pH adjuster" doesn't drift into "pH adjust") but can still type a new one.
// One role pool for every role box (as-prepared rows, Add material, sample variants):
// formula and batch rows, sample-variant rows and ingredient functions, once each
// (case and spacing ignored), natural A–Z.
function _composRoleSuggestions() {
  const variantRoles = (db.samples || []).flatMap(s => (s && !s._trashed && !s.deletedAt ? s.actualVariants || [] : [])
    .flatMap(v => (v && v.composition || []).map(c => c && c.role)));
  // An ingredient's functions are stored "Pigment|Opacifier": each is a role of its own
  // (the list used to offer "Pigment|Opacifier" as one).
  const fnRoles = (db.ingredients || []).flatMap(i => (i && typeof i.function === 'string') ? i.function.split('|') : []);
  if (typeof flUsedValues === 'function') {
    return flUsedValues('formulations.composition[].role batches.actualComposition[].role', variantRoles.concat(fnRoles));
  }
  const set = new Set();
  (db.formulations || []).forEach(f => (f.composition || []).forEach(c => { if (c && c.role) set.add(String(c.role).trim()); }));
  (db.batches || []).forEach(b => (b.actualComposition || []).forEach(c => { if (c && c.role) set.add(String(c.role).trim()); }));
  fnRoles.forEach(r => { if (r) set.add(String(r).trim()); });
  variantRoles.forEach(r => { if (r) set.add(String(r).trim()); });
  set.delete('');
  return [...set].sort((a, b) => a.localeCompare(b));
}
function _composRoleDatalistHtml(id) {
  return `<datalist id="${esc(id || 'fl-role-suggestions')}">${_composRoleSuggestions().map(r => `<option value="${esc(r)}"></option>`).join('')}</datalist>`;
}

function _renderBatchActualIngRow(batchId, c, idx) {
  const b = getBatch(batchId);
  // Sub-formula options exclude the parent formula's id to prevent
  // self-reference; hasCycle gate filters anything that would loop.
  const parentFormId = b?.formulationId || null;
  const subFormulas = (db.formulations || []).filter(f => {
    if (parentFormId && f.id === parentFormId) return false;
    if (parentFormId && typeof hasCycle === 'function' && hasCycle(parentFormId, f.id)) return false;
    return true;
  });
  const selectedKey = c.formulationId ? ('f:' + c.formulationId) : (c.ingredientId ? ('i:' + c.ingredientId) : '');
  const ingOpts = flSortByLabel(db.ingredients, 'name').map(i => `<option value="i:${i.id}" ${selectedKey===('i:'+i.id)?'selected':''}>${esc(i.name)}</option>`).join('');
  const formOpts = flSortByLabel(subFormulas, 'name').map(f => `<option value="f:${f.id}" ${selectedKey===('f:'+f.id)?'selected':''}>↳ ${esc(f.name)}</option>`).join('');
  // Inline cell editor for actualComposition — the unit is a type-to-filter
  // input against the shared #fl-units-all datalist (same picker as the formula
  // edit row) so lb / oz / gal / length / "each" / customs are all available.
  const devReason = c.devReason || '';
  const reasons = (typeof _VARIANT_DEVIATION_REASONS !== 'undefined') ? _VARIANT_DEVIATION_REASONS : [''];
  const labels   = (typeof _VARIANT_DEVIATION_LABELS   !== 'undefined') ? _VARIANT_DEVIATION_LABELS   : {};
  const devOpts = reasons.map(r => `<option value="${r}" ${devReason===r?'selected':''}>${esc(labels[r] || r || 'No deviation')}</option>`).join('');
  const devNoteCell = devReason
    ? `<input type="text" value="${esc(c.devNote||'')}" onchange="saveBatchActualIng('${batchId}',${idx},'devNote',this.value,this)" placeholder="${devReason === 'other' ? 'specify…' : 'note (optional)'}" style="width:100%;margin-top:3px;font-size:11.5px;padding:2px 5px;border:1px solid var(--border);border-radius:4px" />`
    : '';
  const fromBatchSel = c.formulationId ? _batchFromBatchSelectHtml(batchId, c, idx) : '';
  const spikeBadge = c._stockMovementId
    ? `<span title="Added via “Add material” — this amount was deducted from inventory. Removing the row returns it to stock." style="display:inline-block;margin-top:3px;padding:1px 6px;background:var(--dk-green-bg, #ecfdf5);border:1px solid var(--dk-green-line, #a7f3d0);border-radius:999px;font-size:10.5px;color:var(--dk-green-fg, #047857);white-space:nowrap">▼ stock deducted</span>`
    : '';
  // Cells are top-aligned so a row that grows (a spike badge under the
  // ingredient, or a deviation note under the select) keeps every control
  // lined up along the top instead of the inputs drifting to the middle.
  return `<tr data-wo-key="${esc(selectedKey)}" data-row-tag="${esc(flRowTag((b && b.actualComposition) || [], idx))}" onfocusin="_batchHighlightWeighoutRow('${batchId}', this.getAttribute('data-wo-key')||'')" onfocusout="_batchEditorRowBlur('${batchId}')">
    <td style="padding:4px 6px;vertical-align:top"><select onchange="setBatchActualIngRef('${batchId}',${idx},this.value,this)" style="width:100%;font-size:12px;padding:3px 4px;border:1px solid var(--border);border-radius:4px"><option value="">— Select —</option>${ingOpts ? `<optgroup label="Ingredients">${ingOpts}</optgroup>` : ''}${formOpts ? `<optgroup label="Sub-formulas">${formOpts}</optgroup>` : ''}</select>${spikeBadge}${fromBatchSel}</td>
    <td style="padding:4px 6px;vertical-align:top;white-space:nowrap">
      <input type="number" step="0.001" min="0" value="${esc(c.amount ||'')}" oninput="_batchActualLiveUpdate('${batchId}')" onchange="saveBatchActualIng('${batchId}',${idx},'amount',this.value,this); _refreshBatchActualDiff('${batchId}')" style="width:72px;font-size:12px;padding:3px 5px;border:1px solid var(--border);border-radius:4px" />
      <span class="batch-actual-pct" style="font-size:10px;color:var(--dk-faint, #94a3b8);margin-left:6px;font-variant-numeric:tabular-nums" title="Share of the logged total MASS (each row converted through its own density) — the recipe's wt% basis, so it compares directly with the formula.">${(function(){ const comp=(b.actualComposition||[]); const pop=comp.filter(x=>isFinite(parseFloat(x.amount))); const allPct=pop.length>0 && pop.every(x=>(x.unit||'wt%')==='wt%'||x.unit==='vol%'); const sumRaw=pop.reduce((s,x)=>s+parseFloat(x.amount),0); const m=_batchActualMassRows(comp.map(x=>({ key: x.formulationId ? 'f:'+x.formulationId : (x.ingredientId ? 'i:'+x.ingredientId : ''), amount: x.amount, unit: x.unit }))); const a=parseFloat(c.amount); return isFinite(a) ? (m.aside[idx] ? 'counted' : _batchActualPctText(m.grams[idx], m.totalG, m.complete && !allPct, allPct, sumRaw, a)) : ''; })()}</span>
    </td>
    <td style="padding:4px 6px;vertical-align:top;width:1%;white-space:nowrap"><input class="fl-unit-combo" data-unit-list="fl-units-all" value="${esc(c.unit || 'wt%')}" onchange="saveBatchActualIng('${batchId}',${idx},'unit',this.value,this); _batchActualLiveUpdate('${batchId}')" autocomplete="off" spellcheck="false" placeholder="unit" style="width:76px;font-size:12px;padding:3px 6px;border:1px solid var(--border);border-radius:4px" /><span class="batch-actual-eq" style="font-size:10px;color:var(--dk-faint, #94a3b8);margin-left:6px;font-variant-numeric:tabular-nums" title="The same amount in the other dimension, at this ingredient's own density">${_batchActualEqHtml(selectedKey, c.amount, c.unit)}</span></td>
    <td style="padding:4px 6px;vertical-align:top"><input type="text" list="fl-role-suggestions" value="${esc(c.role||'')}" onchange="saveBatchActualIng('${batchId}',${idx},'role',this.value,this)" placeholder="pick or type…" title="Choose a role you've used before, or type a new one" autocomplete="off" style="width:100%;min-width:130px;font-size:12px;padding:3px 5px;border:1px solid var(--border);border-radius:4px" /></td>
    <td style="padding:4px 6px;min-width:130px;vertical-align:top">
      <select onchange="setBatchActualDeviation('${batchId}',${idx},this.value,this)" style="width:100%;font-size:12px;padding:3px 4px;border:1px solid var(--border);border-radius:4px;background:${devReason ? 'var(--dk-amber-bg2, #fef3c7)' : 'var(--dk-surface, #fff)'}">${devOpts}</select>
      ${devNoteCell}
    </td>
    <td style="padding:4px 6px;text-align:center;vertical-align:top"><button onclick="removeBatchActualIng('${batchId}',${idx},false,this)" style="background:none;border:none;cursor:pointer;color:var(--dk-red-fg, #ef4444);font-size:15px;line-height:1;padding:2px"><span class="fl-cross" aria-hidden="true"></span></button></td>
  </tr>`;
}

// Live-refresh just the diff panel when an amount changes — keeps the
// editor inputs from re-rendering (focus stays put).
function _refreshBatchActualDiff(batchId) {
  const wrap = document.getElementById('batch-actual-diff-' + batchId);
  if (wrap) wrap.innerHTML = renderBatchActualDiff(batchId);
  _refreshBatchCompActions(batchId);   // deviation summary + Sync availability may change
  if (typeof flRxRefreshBatchStrip === 'function') flRxRefreshBatchStrip(batchId);   // the as-weighed index moves with the amounts
}

// Running total of the as-prepared composition, with a soft 100% check.
// The 100% expectation only applies when every populated row is in wt% or
// vol%; absolute amounts (g, mL, …) just show the summed total with no
// warning, and mixed units show a neutral count.
// ---- As-prepared rows on mixed units (g here, mL there) ----
// Every absolute row resolves to grams through its OWN density (ingredient /
// sub-formula planning density), so a % is mass-% of the logged total — the
// recipe's basis — and works across mixed units. Rows: [{ key, amount, unit }],
// key = 'i:<id>' | 'f:<id>'. Returns { grams: [g|null…], totalG, complete,
// nAbs, byUnit: {g: n, mL: m…} }. `complete` = every absolute row resolved.
function _batchActualMassRows(rows) {
  const isM = u => typeof isMassUnit === 'function' && isMassUnit(u);
  const isV = u => typeof isVolUnit === 'function' && isVolUnit(u);
  let totalG = 0, nAbs = 0, complete = true; const byUnit = {};
  // A Not mixed in part (a wick) is counted, not weighed into the mix, in any unit; other piece rows weigh through
  // their weight per piece (27e: "10 piece" read blank, "5 g" of wick read 0.2%).
  const ingOf = r => (typeof r.key === 'string' && r.key.slice(0, 2) === 'i:') ? (db.ingredients || []).find(i => i.id === r.key.slice(2)) : null;
  const marked = rows.map(r => { const ing = ingOf(r); return !!(ing && ing.notMixedIn); });
  const has = r => isFinite(parseFloat(r.amount));
  const aside = rows.map((r, i) => marked[i] && has(r) && rows.some((x, j) => !marked[j] && has(x)));   // all marked = a kit: weigh them
  const grams = rows.map((r, i) => {
    const a = parseFloat(r.amount); const u = (r.unit || '').trim();
    if (aside[i]) return null;
    if (isFinite(a) && typeof flIsPieceUnit === 'function' && flIsPieceUnit(u) && ingOf(r)) {
      const kg = typeof flPieceRowKg === 'function' ? flPieceRowKg({ ingredientId: r.key.slice(2), amount: a, unit: u }) : null;
      nAbs++; byUnit[u] = (byUnit[u] || 0) + 1;
      if (kg == null) { complete = false; return null; }
      totalG += kg * 1000; return kg * 1000;
    }
    if (!isFinite(a) || !(isM(u) || isV(u))) return null;
    nAbs++; byUnit[u] = (byUnit[u] || 0) + 1;
    let g = null;
    if (isM(u)) { const f = massToKg(u); g = (f != null) ? a * f * 1000 : null; }
    else { const L = volToL(u), d = (typeof rowDensityKgPerL === 'function') ? rowDensityKgPerL(r.key) : null; g = (L != null && d) ? a * L * d * 1000 : null; }
    if (g == null) complete = false; else totalG += g;
    return g;
  });
  return { grams, totalG, complete, nAbs, byUnit, aside };
}
// "≈ 26.3 mL" beside a row logged in g, "≈ 41.9 g" beside one logged in mL —
// the same amount in the other dimension at the ROW's density. '' when the
// row is a %, or has no density to convert with.
function _batchActualEqHtml(key, amount, unit) {
  const a = parseFloat(amount); const u = (unit || '').trim();
  if (!isFinite(a) || typeof convertQuantityAtDensity !== 'function') return '';
  const isM = typeof isMassUnit === 'function' && isMassUnit(u);
  const isV = typeof isVolUnit === 'function' && isVolUnit(u);
  if (!isM && !isV) return '';
  const d = (typeof rowDensityKgPerL === 'function') ? rowDensityKgPerL(key) : null;
  if (!d) return '';
  // Beside kilograms, liters (24 Dec: 102 kg of water read "≈ 102386.9 mL").
  let to = isM ? 'mL' : 'g', v = convertQuantityAtDensity(a, u, to, d);
  if (v == null || !isFinite(v)) return '';
  if (Math.abs(v) >= 1000) { v /= 1000; to = isM ? 'L' : 'kg'; }
  const shown = v >= 100 ? v.toFixed(1) : v >= 10 ? v.toFixed(2) : v.toFixed(3);
  return `≈ ${parseFloat(shown)} ${to}`;
}
function _batchActualPctText(grams, totalG, complete, unitsAllPercent, sumRaw, a) {
  if (unitsAllPercent) return (sumRaw > 0 && a != null) ? (a / sumRaw * 100).toFixed(1) + '%' : '';
  return (complete && totalG > 0 && grams != null) ? (grams / totalG * 100).toFixed(1) + '%' : '';
}
function _batchActualMassTotalHtml(m) {
  const g = m.totalG;
  const mass = g >= 1000 ? `${+(g / 1000).toFixed(4)} kg` : `${+g.toFixed(2)} g`;
  const mix = Object.entries(m.byUnit).map(([u, n]) => `${n} in ${u}`).join(', ');
  const multi = Object.keys(m.byUnit).length > 1;
  return `<span style="color:var(--text-muted)" title="Every row converted to mass through its own density, then summed — mass is the additive quantity; the % beside each row is its share of this total.">Σ <strong>${mass}</strong>${multi ? ` · ${esc(mix)}` : ''}</span>`;
}

function _batchActualTotalHtml(batchId) {
  const b = getBatch(batchId);
  const comp = (b && Array.isArray(b.actualComposition)) ? b.actualComposition : [];
  const populated = comp.filter(c => {
    const a = parseFloat(c.amount);
    return c.amount !== '' && c.amount != null && isFinite(a);
  });
  if (!populated.length) return '';
  let sum = 0;
  populated.forEach(c => { sum += parseFloat(c.amount) || 0; });
  const units = new Set(populated.map(c => c.unit || 'wt%'));
  const allPercent = [...units].every(u => u === 'wt%' || u === 'vol%');
  // Absolute rows: one mass total through row densities (works on mixed g/mL).
  if (!allPercent) {
    const m = _batchActualMassRows(populated.map(c => ({ key: c.formulationId ? 'f:' + c.formulationId : (c.ingredientId ? 'i:' + c.ingredientId : ''), amount: c.amount, unit: c.unit })));
    if (m.nAbs && m.complete) return _batchActualMassTotalHtml(m);
  }
  if (allPercent) {
    const within = Math.abs(sum - 100) < 0.1;
    return within
      ? `<span style="color:var(--success);font-weight:500">✓ Total ${sum.toFixed(2)}%</span>`
      : `<span style="color:var(--dk-amber-fg, #b45309);font-weight:600" title="As-prepared percentages don't add up to 100% — check for a missing row or a typo. (An intentional concentration change can be left as-is.)"><span class="fl-warn" aria-hidden="true"></span> Total ${sum.toFixed(2)}% — not 100%</span>`;
  }
  if (units.size === 1) {
    return `<span style="color:var(--text-muted)">Total ${+sum.toFixed(4)} ${esc([...units][0])}</span>`;
  }
  return `<span style="color:var(--text-muted)">${populated.length} ingredients · mixed units</span>`;
}

function _refreshBatchActualTotal(batchId) {
  const el = document.getElementById('batch-actual-total-' + batchId);
  if (el) el.innerHTML = _batchActualTotalHtml(batchId);
}

// Live (as-you-type) running total + per-row "% of total", read from the CURRENT
// input values before they're committed on blur — so the total and each row's
// share update on every keystroke. % is shown only when the populated rows share
// one unit (a % across mixed kg/L would be meaningless). Mirrors the shape of
// _batchActualTotalHtml so the on-blur render and the live path agree.
function _batchActualLiveUpdate(batchId) {
  const tbody = document.getElementById('batch-actual-tbody-' + batchId);
  if (!tbody) return;
  const rows = [...tbody.querySelectorAll('tr')].map(tr => {
    const amt = tr.querySelector('input[type="number"]');
    const unit = tr.querySelector('.fl-unit-combo');
    const a = amt ? parseFloat(amt.value) : NaN;
    return { tr, a: isFinite(a) ? a : null, u: unit ? (unit.value || '') : '' };
  });
  const populated = rows.filter(r => r.a != null);
  const sum = populated.reduce((s, r) => s + r.a, 0);
  const units = new Set(populated.map(r => r.u || 'wt%'));
  const allPercent = populated.length > 0 && [...units].every(u => u === 'wt%' || u === 'vol%');
  // Mass-% through row densities (mixed g/mL fine); % rows keep the plain share.
  const m = _batchActualMassRows(rows.map(r => ({ key: r.tr.getAttribute('data-wo-key') || '', amount: r.a, unit: r.u })));
  rows.forEach((r, i) => {
    const pctEl = r.tr.querySelector('.batch-actual-pct');
    if (pctEl) pctEl.textContent = (r.a == null) ? '' : (m.aside[i] ? 'counted' : _batchActualPctText(m.grams[i], m.totalG, m.complete && !allPercent, allPercent, sum, r.a));
    const eqEl = r.tr.querySelector('.batch-actual-eq');
    if (eqEl) eqEl.textContent = _batchActualEqHtml(r.tr.getAttribute('data-wo-key') || '', r.a, r.u);
  });
  const totalEl = document.getElementById('batch-actual-total-' + batchId);
  if (!totalEl) return;
  if (!populated.length) { totalEl.innerHTML = ''; return; }
  if (!allPercent && m.nAbs && m.complete) { totalEl.innerHTML = _batchActualMassTotalHtml(m); return; }
  const u = [...units][0];
  if (u === 'wt%' || u === 'vol%') {
    const within = Math.abs(sum - 100) < 0.1;
    totalEl.innerHTML = within
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.35bbd7f20d", { defaultValue: "<span style=\"color:var(--success);font-weight:500\">✓ Total {{p0}}%</span>", p0: sum.toFixed(2) }) : (`<span style="color:var(--success);font-weight:500">✓ Total ${sum.toFixed(2)}%</span>`))
      : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.9befead93f", { defaultValue: "<span style=\"color:var(--dk-amber-fg, #b45309);font-weight:600\">Total {{p0}}% — not 100%</span>", p0: sum.toFixed(2) }) : (`<span style="color:var(--dk-amber-fg, #b45309);font-weight:600">Total ${sum.toFixed(2)}% — not 100%</span>`));
  } else if (units.size === 1) {
    totalEl.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.a1f1d6992e", { defaultValue: "<span style=\"color:var(--text-muted)\">Total {{p0}} {{p1}}</span>", p0: +sum.toFixed(4), p1: esc(u) }) : (`<span style="color:var(--text-muted)">Total ${+sum.toFixed(4)} ${esc(u)}</span>`));
  } else {
    totalEl.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.dc1bdd3c09", { defaultValue: "<span style=\"color:var(--text-muted)\">{{p0}} ingredients · mixed units</span>", p0: populated.length }) : (`<span style="color:var(--text-muted)">${populated.length} ingredients · mixed units</span>`));
  }
}

// Sum the as-prepared composition (mass/vol rows only) into the batch's
// unit — the auto-suggest basis for Actual Yield. Returns null when nothing
// comparable is logged.
function _batchSummedActuals(b) {
  if (!b || !Array.isArray(b.actualComposition) || !b.unit) return null;
  const formula = db.formulations.find(f => f.id === b.formulationId);
  // Mass first, through each ROW's density (g rows direct, mL rows × that
  // ingredient's density). A mass-unit batch reports that mass; a volume-unit
  // batch reports mass ÷ the formula's planning density — the best estimate of
  // the finished volume (parts don't add). Never the formula density per row.
  const rs = (typeof sumActualRowsMassKg === 'function') ? sumActualRowsMassKg(b.actualComposition, formula) : null;
  if (!rs) return null;
  let total = null;
  if (typeof isMassUnit === 'function' && isMassUnit(b.unit)) { const f = massToKg(b.unit); total = (f != null) ? rs.kg / f : null; }
  else if (typeof isVolUnit === 'function' && isVolUnit(b.unit)) {
    const pd = (typeof formulaPlanningDensity === 'function') ? formulaPlanningDensity(formula) : null;
    const L = volToL(b.unit);
    total = (pd && L != null) ? (rs.kg / pd.kgPerL) / L : null;
  }
  return (total != null && isFinite(total)) ? { total: parseFloat(total.toFixed(4)), unit: b.unit } : null;
}

// Actual MASS of the batch in kg — the conserved, additive quantity. Prefers the
// recorded Actual Yield when the batch is weighed (mass unit), else the summed
// as-prepared inputs (when those are a mass). Returns { kg, amount, unit, source }
// or null (e.g. a volume-based batch, where volume is the yield already).
// Mass (kg) of ONE count-unit for a dose-form batch (tablet / capsule / unit …),
// from batch.unitMass {value, unit}. null when unset / invalid / non-mass unit.
// Lets count-unit batches derive a total mass (count × unit mass) so cost, yield,
// and produced-mass work the same as for a weighed batch.
// A count batch (pen, tablet, capsule) prices by mass through its mass per unit (1 Dec: a 10,000-pen batch with 3.03 g
// per pen read "can't convert pen to mass" on its detail page, while the batch list already costed it). {} otherwise.
function _batchCostQty(b) {
  const q = parseFloat(b && b.targetQuantity);
  if (!b || !b.unit || !isFinite(q) || (typeof isMassUnit === 'function' && isMassUnit(b.unit)) || (typeof isVolUnit === 'function' && isVolUnit(b.unit))) return {};
  const per = _batchUnitMassKg(b);
  return per != null ? { qty: +(q * per).toFixed(6), unit: 'kg' } : {};
}
function _batchUnitMassKg(b) {
  if (!b || !b.unitMass || typeof massToKg !== 'function') return null;
  const v = parseFloat(b.unitMass.value);
  if (!isFinite(v) || v <= 0) return null;
  const f = massToKg(b.unitMass.unit);
  return (f != null) ? v * f : null;
}
// Target quantity as a MASS in kg, for unit-aware sorting of the Target Qty
// column (10 kg must rank above 20 g; 100,000 tablets × 500 mg = 50 kg). Mass
// units convert directly; count units go through the per-unit mass; volume
// units through the batch's ground-truth density (measured, else the formula
// estimate). null when it can't be resolved.
function _batchTargetMassKg(b) {
  if (!b || typeof massToKg !== 'function' || typeof isMassUnit !== 'function') return null;
  const q = parseFloat(b.targetQuantity);
  if (!isFinite(q)) return null;
  const u = b.unit;
  if (u && isMassUnit(u)) { const f = massToKg(u); return f != null ? q * f : null; }
  if (u && typeof isVolUnit === 'function' && isVolUnit(u) && typeof volToL === 'function') {
    const L = volToL(u), dens = _batchGroundTruthDensity(b);
    return (L != null && dens) ? q * L * dens.value : null;
  }
  const umk = _batchUnitMassKg(b);
  return umk != null ? q * umk : null;
}
function _batchActualMassKg(b) {
  if (!b || typeof massToKg !== 'function' || typeof isMassUnit !== 'function') return null;
  const y = parseFloat(b.actualYield);
  if (isFinite(y) && b.unit && isMassUnit(b.unit)) {
    const f = massToKg(b.unit);
    if (f != null) return { kg: y * f, amount: y, unit: b.unit, source: 'yield' };
  }
  // Count-unit batch (tablet/capsule/…): actual yield is a COUNT — convert to mass
  // via the per-unit mass. (Guarded to non-mass, non-volume units so it never
  // shadows the weighed / volume paths.)
  if (isFinite(y) && b.unit && !isMassUnit(b.unit) && !(typeof isVolUnit === 'function' && isVolUnit(b.unit))) {
    const umk = _batchUnitMassKg(b);
    if (umk != null) return { kg: y * umk, amount: y, unit: b.unit, source: 'unit-mass' };
  }
  const s = _batchSummedActuals(b);
  if (s && isMassUnit(s.unit)) {
    const f = massToKg(s.unit);
    if (f != null) return { kg: s.total * f, amount: s.total, unit: s.unit, source: 'summed' };
  }
  // Volume-target batch with as-prepared rows: Σ each row's mass from its OWN
  // unit (g directly; mL × that ingredient's density). This is the real weighed
  // mass — the make-up-to-volume case — and it is what makes mass ÷ measured
  // volume a genuine finished density (see sumActualRowsMassKg).
  if (b.unit && typeof isVolUnit === 'function' && isVolUnit(b.unit) && typeof sumActualRowsMassKg === 'function') {
    const rs = sumActualRowsMassKg(b.actualComposition, db.formulations.find(f => f.id === b.formulationId));
    if (rs && rs.kg > 0) return { kg: rs.kg, amount: rs.kg, unit: 'kg', source: 'rows' };
  }
  // Volume-anchored batch (no weighed mass above): mass = measured volume ×
  // density. mass = V·ρ is always valid (it's SUMMING per-ingredient volumes
  // that isn't — those aren't additive). Requires a real measuredVolume (an
  // actual reading — we don't fabricate an actual mass from the nominal target)
  // and a NON-derived density (measured, else the formula's rolled-up estimate;
  // never _batchActualDensity, which is itself derived from mass → circular).
  // Safe from recursion: _batchActualVolume only calls back into mass when
  // measuredVolume is ABSENT, and this path fires only when it's PRESENT.
  const mv = parseFloat(b.measuredVolume);
  if (isFinite(mv) && mv > 0 && typeof volToL === 'function') {
    const L = volToL(b.measuredVolumeUnit || 'L');
    const dens = _batchGroundTruthDensity(b);   // g/mL === kg/L
    if (L != null && dens) {
      const kg = mv * L * dens.value;
      return { kg, amount: kg, unit: 'kg', source: 'vol-density', densitySource: dens.source };
    }
  }
  return null;
}

// Ground-truth finished-product density (g/mL === kg/L) for mass↔volume
// conversion: the entered measured density, else the formula's rolled-up
// theoretical density. NEVER _batchActualDensity — that's derived FROM mass, so
// using it here would be circular. Returns { value, source: 'measured'|'estimate' } or null.
function _batchGroundTruthDensity(b) {
  if (!b) return null;
  const d = parseFloat(b.measuredDensity);
  if (isFinite(d) && d > 0) return { value: d, source: 'measured' };
  const f = db.formulations.find(x => x.id === b.formulationId);
  // The formula's declared finished density (measured on an earlier batch /
  // spec) is real data → 'formula'; the ideal-mix fallback stays 'estimate'.
  const pd = (f && typeof formulaPlanningDensity === 'function') ? formulaPlanningDensity(f) : null;
  if (pd && isFinite(pd.kgPerL) && pd.kgPerL > 0) return { value: pd.kgPerL, source: pd.source === 'finished' ? 'formula' : 'estimate' };
  return null;
}

// Make-up-to-volume: the batch was filled to its target mark → that IS the
// measured volume. Records it (hooked update → syncs) so density = Σ logged
// masses ÷ mark, and the Density field offers to adopt it on the formula.
function _batchRecordMadeUpToVolume(batchId) {
  const b = db.batches.find(x => x.id === batchId);
  if (!b) return;
  const q = parseFloat(b.targetQuantity);
  if (!isFinite(q) || q <= 0 || !b.unit) return;
  updateBatch(b.id, { measuredVolume: q, measuredVolumeUnit: b.unit });
  const ad = _batchActualDensity(db.batches.find(x => x.id === batchId));
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.ec2e620796", { defaultValue: "{{p0}}: measured volume {{p1}} {{p2}} recorded{{p3}}.", p0: b.uid, p1: q, p2: b.unit, p3: ad ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.1b04021589", { defaultValue: "→ finished density {{p0}} g/mL", p0: +ad.value.toFixed(4) }) : (` → finished density ${+ad.value.toFixed(4)} g/mL`)) : '' }) : (`${b.uid}: measured volume ${q} ${b.unit} recorded${ad ? ` → finished density ${+ad.value.toFixed(4)} g/mL` : ''}.`)));
  renderBatchDetail(b.id);
}

// "Use as formula finished density" — adopt this batch's measured density as
// the formula's planning density, so the NEXT volume-targeted batch is exact.
// Goes through updateFormulation (→ _proHook → cloud), so the whole workspace
// sees it. Confirms when it would replace a value from a different batch.
function _batchAdoptDensityToFormula(batchId) {
  const b = db.batches.find(x => x.id === batchId);
  const f = b && db.formulations.find(x => x.id === b.formulationId);
  const ad = b && _batchActualDensity(b);
  if (!f || !ad) return;
  const value = +ad.value.toFixed(4);
  const apply = () => {
    // 3C-6: on approved work this save needs a reason; the measurement is it (no question on the batch page).
    if (window.__pro && window.__pro.setReason) window.__pro.setReason('formulation', f.id, 'Finished density measured on ' + (b.uid || 'a batch'));
    updateFormulation(f.id, { finishedDensity: { value, temp: (b.densityTemp != null && String(b.densityTemp).trim() !== '') ? String(b.densityTemp).trim() : null,
                                                 source: 'measured', batchId: b.id, date: flTodayIso() } });
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.962f05b2c4", { defaultValue: "{{p0}}: finished density set to {{p1}} g/mL (from {{p2}}). Volume-targeted batches now scale by it.", p0: f.name, p1: value, p2: b.uid }) : (`${f.name}: finished density set to ${value} g/mL (from ${b.uid}). Volume-targeted batches now scale by it.`)));
    renderBatchDetail(b.id);
  };
  const cur = f.finishedDensity && parseFloat(f.finishedDensity.value);
  if (isFinite(cur) && cur > 0 && f.finishedDensity.batchId !== b.id && typeof confirmDataAction === 'function') {
    const from = f.finishedDensity.batchId ? (db.batches.find(x => x.id === f.finishedDensity.batchId)?.uid || 'another batch') : 'a manual entry';
    confirmDataAction({
      title: 'Replace finished density?',
      message: `<strong>${esc(f.name)}</strong> already has a finished density of <strong>${cur} g/mL</strong> (${esc(from)}). Replace it with <strong>${value} g/mL</strong> from ${esc(b.uid)}? Volume-targeted batches will scale by the new value.`,
      confirmLabel: 'Replace',
      onConfirm: apply,
    });
    return;
  }
  apply();
}

// Best-estimate ACTUAL VOLUME of a weight-made batch — never a sum of per-row
// volumes (those aren't additive). Priority: (1) a directly measured volume
// (ground truth), else (2) actual mass ÷ measured finished-product density.
// Returns { liters, source, density?, mass?, unit?, amount? } or null.
function _batchActualVolume(b) {
  if (!b) return null;
  const mv = parseFloat(b.measuredVolume);
  if (isFinite(mv) && mv > 0 && typeof volToL === 'function') {
    const u = b.measuredVolumeUnit || 'L';
    const L = volToL(u);
    if (L != null) return { liters: mv * L, source: 'measured', unit: u, amount: mv };
  }
  const d = parseFloat(b.measuredDensity);   // g/mL === kg/L
  const m = _batchActualMassKg(b);
  if (isFinite(d) && d > 0 && m) return { liters: m.kg / d, source: 'derived', density: d, mass: m };
  return null;
}

// ESTIMATED volume of a mass-made batch that has no measurement of its own:
// mass ÷ the formula's declared finished density (adopted from a measured
// batch, or entered from a spec). Never from the ideal-mix estimate (that
// would be an estimate on an estimate), never when an actual volume exists,
// and never counted as an actual — the list sorts on actuals only. The mass
// is the batch's actual mass when it has one, else its target mass, and the
// result says which. Returns { liters, mass: 'actual'|'target', kgPerL,
// batchUid|null, how } or null.
function _batchEstimatedVolume(b) {
  if (!b || _batchActualVolume(b)) return null;
  const f = db.formulations.find(x => x.id === b.formulationId);
  const pd = (f && typeof formulaPlanningDensity === 'function') ? formulaPlanningDensity(f) : null;
  if (!pd || pd.source !== 'finished' || !(pd.kgPerL > 0)) return null;
  const am = _batchActualMassKg(b);
  let kg = (am && am.source !== 'vol-density') ? am.kg : null, basis = 'actual';
  if (kg == null) { const t = (typeof _batchTargetMassKg === 'function') ? _batchTargetMassKg(b) : null; if (t != null && b.unit && typeof isMassUnit === 'function' && isMassUnit(b.unit)) { kg = t; basis = 'target'; } }
  if (kg == null || !(kg > 0)) return null;
  const src = pd.batchId ? db.batches.find(x => x.id === pd.batchId) : null;
  return { liters: kg / pd.kgPerL, mass: basis, kgPerL: pd.kgPerL, batchUid: src ? src.uid : null, how: pd.how };
}
function _batchEstimatedVolumeTitle(ev) {
  return `Estimated, not measured: ${ev.mass === 'actual' ? 'actual mass' : 'target mass (no actual logged yet)'} ÷ the formula's finished density ${+ev.kgPerL.toFixed(4)} g/mL${ev.batchUid ? ` (measured on ${ev.batchUid})` : ev.how === 'measured' ? ' (measured)' : ' (entered)'}. Record a density or a volume on this batch to replace it with an actual.`;
}

// Format a volume in litres for the record — L at batch scale, mL below 1 L.
function _fmtBatchVol(L) {
  if (L == null || !isFinite(L)) return '—';
  return L >= 1 ? `${+L.toFixed(3)} L` : `${+(L * 1000).toFixed(1)} mL`;
}

// The finished product's density (g/mL === kg/L) — the dual of _batchActualVolume.
// Prefers the entered measured density; otherwise implies it from a measured
// volume and the exact actual mass. Returns { value, source } or null.
function _batchActualDensity(b) {
  if (!b) return null;
  const d = parseFloat(b.measuredDensity);
  if (isFinite(d) && d > 0) return { value: d, source: 'measured' };
  const mv = parseFloat(b.measuredVolume), m = _batchActualMassKg(b);
  if (isFinite(mv) && mv > 0 && m && typeof volToL === 'function') {
    const L = volToL(b.measuredVolumeUnit || 'L');
    const liters = (L != null) ? mv * L : null;
    if (liters && liters > 0) return { value: m.kg / liters, source: 'derived' };
  }
  return null;
}

// Hint under the Actual Yield field: offer the summed as-prepared total as a
// one-click fill (yield often ≈ Σ inputs, minus losses the user can tweak).
function _batchActualYieldHintHtml(b) {
  const s = _batchSummedActuals(b);
  if (!s) return `<span style="color:var(--text-muted)">Log the as-prepared composition to auto-suggest a yield from the summed inputs.</span>`;
  return `<span style="color:var(--text-muted)">Σ as-prepared inputs = <strong>${s.total} ${esc(s.unit)}</strong></span>
    <button type="button" onclick="document.getElementById('bm-actual-yield').value='${s.total}';_bmYieldCheck()" style="margin-left:6px;padding:1px 7px;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:4px;font-size:11px;color:var(--primary);cursor:pointer">Use ${s.total} ${esc(s.unit)}</button>`;
}

// Actual yield above what went in (build 32x). Mass targets only: every row
// weighs out to the target, so the finished mass can't exceed it — unless extra
// material was added, which the as-prepared composition records, so the
// ceiling is the larger of the target and the summed as-prepared inputs.
// Volume targets are left alone (mixing contraction / fill-to-mark move the
// finished volume legitimately); count units have no mass to compare.
let _bmYieldOk = false;   // "Save anyway" already confirmed for this form
// Record-level check shared by the form (below) and the batch page / list
// (build 32y). `inputs` = summed as-prepared inputs in the batch unit, if any.
function _batchYieldOverRec(rec, inputs) {
  const y = parseFloat(rec && rec.actualYield);
  const unit = String((rec && rec.unit) || '').trim();
  if (!isFinite(y) || y <= 0 || !unit || typeof isMassUnit !== 'function' || !isMassUnit(unit)) return null;
  const target = parseFloat(rec.targetQuantity);
  const inp = (inputs != null && isFinite(inputs) && inputs > 0) ? inputs : null;
  const ceiling = Math.max(isFinite(target) && target > 0 ? target : 0, inp || 0);
  if (!(ceiling > 0) || y <= ceiling * (1 + 1e-9)) return null;
  return { y, unit, ceiling, basis: inp && inp >= (isFinite(target) ? target : 0) ? 'inputs' : 'target' };
}
// Saved batch: its own as-prepared sum.
function _batchYieldOver(b) {
  if (!b) return null;
  const s = (typeof _batchSummedActuals === 'function') ? _batchSummedActuals(b) : null;
  return _batchYieldOverRec(b, s ? s.total : null);
}
function _bmYieldOver() {
  const unit = ((document.getElementById('bm-unit') || {}).value || '').trim();
  const b = _batchModalEditingId ? getBatch(_batchModalEditingId) : null;
  const s = (b && unit) ? _batchSummedActuals({ ...b, unit }) : null;
  return _batchYieldOverRec({
    actualYield: (document.getElementById('bm-actual-yield') || {}).value,
    targetQuantity: (document.getElementById('bm-qty') || {}).value,
    unit,
  }, s ? s.total : null);
}
// "(1900% of target)" — amber with the explanation as a tip when the yield is
// more than went in; the usual muted text otherwise.
// `withBasis`: spell out what the percent is of. It was hardcoded "of target", so a 2,060 kg weigh-out yielding
// 2,060 kg read "100% of target" against a 2,000 kg target (dogfood 25 Dec). The basis is the weigh-out when
// there is one.
function _batchYieldPctHtml(b, withBasis) {
  const t = parseFloat(b.targetQuantity), y = parseFloat(b.actualYield);
  // Against what was weighed in when there is a weigh-out (25d, Jun 2026-10-15): 20,400 g in
  // and 20,000 g out read "100%" against a 20,000 g target, hiding a 400 g loss. Mass units
  // only (volumes don't add); otherwise the target, as before.
  const inp = _batchWeighedInTotal(b);
  const base = inp ? inp.total : t;
  if (!(isFinite(base) && base > 0 && isFinite(y))) return '';
  // One decimal so a sub-1% loss shows (99.6%, not a rounded-up 100%); the
  // unary + drops a trailing .0 so an exact batch still reads "100%".
  const o = _batchYieldOver(b);
  const of = inp ? `of the ${+(+inp.total).toFixed(4)} ${inp.unit} weighed in` : 'of the target';
  const pct = `${+(y / base * 100).toFixed(1)}%${withBasis ? (inp ? ' of what was weighed in' : ' of target') : ''}`;
  return o
    ? ` <span class="fl-yield-over" data-tip="${esc(_bmYieldOverText(o))}"><span class="fl-warn" aria-hidden="true"></span> ${pct}</span>`
    : ` <span style="font-size:11px;color:var(--text-muted)" data-tip="${esc('Yield ' + of)}">(${pct})</span>`;
}
// The weigh-out's total in the batch's own MASS unit, or null (no weigh-out, a volume or count
// batch). The base for yield % and the yield line under the weigh-out.
function _batchWeighedInTotal(b) {
  if (!b || !b.unit || typeof isMassUnit !== 'function' || !isMassUnit(b.unit)) return null;
  const s = (typeof _batchSummedActuals === 'function') ? _batchSummedActuals(b) : null;
  return (s && s.total > 0) ? s : null;
}
function _bmYieldOverText(o) {
  const n = v => String(+(+v).toFixed(4));
  return `Actual yield (${n(o.y)} ${o.unit}) is more than the ${n(o.ceiling)} ${o.unit} ${o.basis === 'inputs' ? 'of logged as-prepared inputs' : 'mass target'}. A batch can’t weigh more than went into it: check the number and unit, or log any extra material in the as-prepared composition.`;
}
// A target far off this formula's usual size (DF-1215b L11: the unit stayed "g" and Leo nearly made 20 g of a 20 kg
// polish). Past batches by mass; a hint, never a block. → text or ''.
function _bmScaleHintText(formId, qty, unit, selfId) {
  const kgOf = (q, u) => { const k = typeof MASS_TO_KG !== 'undefined' ? MASS_TO_KG[String(u || '').trim()] : null; const n = parseFloat(q); return k && n > 0 ? n * k : null; };
  const now = kgOf(qty, unit);
  if (!formId || now == null) return '';
  const past = (db.batches || []).filter(b => b && !b._trashed && b.id !== selfId && b.formulationId === formId)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).slice(0, 5)
    .map(b => ({ b, kg: kgOf(b.targetQuantity, b.unit) })).filter(x => x.kg != null);
  if (past.length < 2) return '';
  const kgs = past.map(x => x.kg).sort((a, b) => a - b), mid = kgs[Math.floor(kgs.length / 2)];
  if (now > mid / 20 && now < mid * 20) return '';
  const fmt = kg => kg >= 1 ? `${+kg.toPrecision(3)} kg` : `${+(kg * 1000).toPrecision(3)} g`;
  const lo = fmt(kgs[0]), hi = fmt(kgs[kgs.length - 1]);
  const same = lo.split(' ')[1] === hi.split(' ')[1];
  return `Your last ${past.length} batches of this formula were ${lo === hi ? lo : same ? lo.split(' ')[0] + '–' + hi : lo + '–' + hi}. Check the unit.`;
}
function _bmScaleHint() {
  const el = document.getElementById('bm-scale-hint');
  if (!el) return;
  const t = _bmScaleHintText(document.getElementById('bm-form')?.value, document.getElementById('bm-qty')?.value, document.getElementById('bm-unit')?.value, el.dataset.self || '');
  el.style.display = t ? '' : 'none';
  el.textContent = t;
}
function _bmYieldCheck() {
  _bmScaleHint();
  const el = document.getElementById('bm-yield-warn');
  if (!el) return;
  const o = _bmYieldOver();
  el.style.display = o ? '' : 'none';
  el.innerHTML = o ? `<span class="fl-warn" aria-hidden="true"></span> ${esc(_bmYieldOverText(o))}` : '';
  _bmYieldOk = false;   // a changed value needs a fresh confirm
}

// Refresh just the weigh-out panel (Planned/Actual/Δ) without touching the
// editor inputs below — keeps focus while the technician types actuals.
function _refreshBatchWeighout(batchId) {
  const el = document.getElementById('batch-weighout-' + batchId);
  const b = getBatch(batchId);
  if (el && b) el.innerHTML = _batchWeighoutPanelHtml(b);
}

// --- Save handlers --------------------------------------------------
// The actual-composition table saves automatically on every field change
// (onchange → saveDB). The explicit "✓ Save" button is reassurance + a way
// to commit a value that's still focused; both routes flash a "Saved"
// confirmation in the editor footer.
// Persist a batch as-prepared (actual composition) edit AND enqueue a cloud
// sync. The as-prepared record is authoritative shared lab data (samples
// inherit from it). These inline editors already stamp updatedAt but only
// saveDB()'d locally, so changes never reached other workspace members.
function _batchSyncSave(b) { _persistAndSync('batch', b); }   // see _persistAndSync (db.js)

function saveBatchActual(batchId) {
  // Commit any in-progress (focused) input so its onchange fires first.
  const ae = document.activeElement;
  if (ae && typeof ae.blur === 'function') ae.blur();
  const b = getBatch(batchId);
  if (b) { _batchSyncSave(b); }
  _flashBatchActualSaved(batchId, true);
}

function _flashBatchActualSaved(batchId, explicit) {
  const el = document.getElementById('batch-actual-saved-' + batchId);
  if (!el) return;
  el.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.text.assigned.c22b6dcf39", { defaultValue: "✓ Saved · {{p0}}", p0: new Date().toLocaleTimeString() }) : (`✓ Saved · ${new Date().toLocaleTimeString()}`));
  el.style.color = 'var(--success)';
  clearTimeout(el._savedTimer);
  el._savedTimer = setTimeout(() => {
    el.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.text.assigned.ed9d5e8eb2", { defaultValue: "Changes save automatically as you edit." }) : ('Changes save automatically as you edit.'));
    el.style.color = 'var(--text-muted)';
  }, explicit ? 4000 : 2500);
}

function saveBatchActualIng(batchId, idx, field, value, el) {
  const b = getBatch(batchId);
  idx = flRowAt(b?.actualComposition, idx, el, () => renderBatchDetail(batchId));   // the row by its tag (11v)
  if (!b?.actualComposition?.[idx]) return;
  // Inline cell edits persist immediately, so we guard here rather than at
  // a non-existent submit gate. A negative actual weight would corrupt the
  // batch's mass-balance check and the weigh-out total downstream.
  if (field === 'amount') {
    const parsed = parseFloat(value);
    if (Number.isFinite(parsed) && parsed < 0) {
      toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.ff13bfcc28", { defaultValue: "Amount can’t be negative." }) : ('Amount can’t be negative.')));
      renderBatchDetail(batchId);
      return;
    }
  }
  b.actualComposition[idx][field] = value;
  _batchSyncSave(b);
  _flashBatchActualSaved(batchId);
  if (field === 'amount' || field === 'unit') { _refreshBatchActualTotal(batchId); _refreshBatchWeighout(batchId); }
}

// Which batch of a sub-formula went in (dogfood 17 Dec: the paint's mill base row named no batch, so a recall stopped
// at the paint). The batches of that formula, newest first, with what each has left; the pick draws the row's amount
// from it (flBlendDrawsOf) and puts its lots in the paint's trace.
function _batchFromBatchSelectHtml(batchId, c, idx) {
  const cands = (db.batches || []).filter(x => x && x.formulationId === c.formulationId && x.id !== batchId && !x._trashed && !x.deletedAt)
    .sort((x, y) => String(y.createdAt || '').localeCompare(String(x.createdAt || '')));
  if (!cands.length && !c.fromBatchId) return '';
  const left = x => {
    if (typeof flBatchHoldsStock === 'function' && !flBatchHoldsStock(x)) return `${x.status || 'Planned'}, no stock yet`;
    const sm = typeof _batchStockSummary === 'function' ? _batchStockSummary(x) : null;
    return sm && sm.remaining != null && isFinite(sm.remaining) ? `${+(+sm.remaining).toFixed(3)} ${x.unit || ''} left` : (x.status || '');
  };
  const opts = cands.map(x => `<option value="${esc(x.id)}"${c.fromBatchId === x.id ? ' selected' : ''}>${esc(x.uid || x.id)} · ${esc(left(x))}</option>`).join('');
  const gone = c.fromBatchId && !cands.some(x => x.id === c.fromBatchId) ? `<option value="${esc(c.fromBatchId)}" selected>A batch no longer here</option>` : '';
  return `<select data-fl-form-dd="asis" class="ba-from-batch" aria-label="From batch" onchange="setBatchActualFromBatch('${escJsAttr(batchId)}',${idx},this.value,this)">`
    + `<option value="">From batch: not recorded</option>${opts}${gone}</select>`;
}
function setBatchActualFromBatch(batchId, idx, value, el) {
  const b = getBatch(batchId);
  idx = flRowAt(b?.actualComposition, idx, el, () => renderBatchDetail(batchId));
  const row = b?.actualComposition?.[idx];
  if (!row || !row.formulationId) return;
  const src = value ? (db.batches || []).find(x => x && x.id === value) : null;
  if (value && (!src || src.formulationId !== row.formulationId)) return;
  if (src) row.fromBatchId = src.id; else delete row.fromBatchId;
  _batchSyncSave(b);
  _flashBatchActualSaved(batchId);
  // Taking more than the batch has left, or from one on hold, warns; it never blocks (as blends do, 35i).
  if (src) {
    const q = typeof flIntermediateQty === 'function' ? flIntermediateQty(b, row) : null;
    const sm = typeof _batchStockSummary === 'function' ? _batchStockSummary(src) : null;
    const hold = typeof flBatchOnHoldNote === 'function' ? flBatchOnHoldNote(src) : '';
    if (hold) toast(hold);
    else if (typeof flBatchHoldsStock === 'function' && !flBatchHoldsStock(src)) toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.ebce05bb74", { defaultValue: "{{p0}} is {{p1}}: its stock counts once it is made.", p0: esc(src.uid || ''), p1: esc(src.status || 'Planned') }) : (`${esc(src.uid || '')} is ${esc(src.status || 'Planned')}: its stock counts once it is made.`)));
    else if (sm && sm.remaining != null && sm.remaining < -1e-6) toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.74b36c99b9", { defaultValue: "{{p0}} now reads {{p1}} {{p2}}, more than it made.", p0: esc(src.uid || ''), p1: +(+sm.remaining).toFixed(3), p2: esc(src.unit || '') }) : (`${esc(src.uid || '')} now reads ${+(+sm.remaining).toFixed(3)} ${esc(src.unit || '')}, more than it made.`)));
    else if (q) toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.64633dd8f9", { defaultValue: "{{p0}} {{p1}} taken from {{p2}}.", p0: q.amount, p1: esc(q.unit || ''), p2: esc(src.uid || '') }) : (`${q.amount} ${esc(q.unit || '')} taken from ${esc(src.uid || '')}.`)));
  }
}

function setBatchActualIngRef(batchId, idx, value, el) {
  const b = getBatch(batchId);
  idx = flRowAt(b?.actualComposition, idx, el, () => renderBatchDetail(batchId));   // (11v)
  if (!b?.actualComposition?.[idx]) return;
  const row = b.actualComposition[idx];
  // The row's identity changes: the tags on screen follow it.
  flRowRetag(document.getElementById('batch-actual-tbody-' + batchId), b.actualComposition, () => {
    if (value.startsWith('f:')) { if (row.formulationId !== value.slice(2)) delete row.fromBatchId; row.formulationId = value.slice(2); delete row.ingredientId; }
    else if (value.startsWith('i:')) { row.ingredientId = value.slice(2); delete row.formulationId; }
    else { delete row.ingredientId; delete row.formulationId; }
  });
  _batchSyncSave(b);
  _flashBatchActualSaved(batchId);
  _refreshBatchActualDiff(batchId);
  _refreshBatchWeighout(batchId);
}

function setBatchActualDeviation(batchId, idx, reason, el) {
  const b = getBatch(batchId);
  idx = flRowAt(b?.actualComposition, idx, el, () => renderBatchDetail(batchId));   // (11v)
  if (!b?.actualComposition?.[idx]) return;
  b.actualComposition[idx].devReason = reason;
  if (!reason) b.actualComposition[idx].devNote = '';
  _batchSyncSave(b);
  // Re-render the editor tbody so the note input appears/disappears.
  const tbody = document.getElementById('batch-actual-tbody-' + batchId);
  if (tbody) tbody.innerHTML = b.actualComposition.map((c, i) => _renderBatchActualIngRow(batchId, c, i)).join('');
  _flashBatchActualSaved(batchId);
  _refreshBatchActualDiff(batchId);
}

// Default unit for a NEW as-prepared / added-material row: the unit the tech is
// already logging in (the last row), else the batch's own quantity unit (e.g.
// kg) — NOT a blanket wt%, so a mass batch stays in mass without retyping.
function _batchDefaultIngUnit(b) {
  if (!b) return 'wt%';
  const rows = Array.isArray(b.actualComposition) ? b.actualComposition : [];
  const last = rows.length ? rows[rows.length - 1] : null;
  if (last && last.unit) return last.unit;
  return b.unit || 'wt%';
}

function addBatchActualIng(batchId) {
  const b = getBatch(batchId);
  if (!b) return;
  if (!Array.isArray(b.actualComposition)) b.actualComposition = [];
  b.actualComposition.push({ ingredientId: '', amount: '', unit: _batchDefaultIngUnit(b), role: '', devReason: '', devNote: '' });
  _batchSyncSave(b);
  _rerenderBatchActualCard(batchId);
}

function removeBatchActualIng(batchId, idx, _confirmed, ref) {
  const b = getBatch(batchId);
  idx = flRowAt(b?.actualComposition, idx, ref, () => renderBatchDetail(batchId));   // (11v)
  const row = b?.actualComposition?.[idx];
  if (!row) return;
  const tag = flRowTag(b.actualComposition, idx);
  let label = 'this row';
  if (row.formulationId) {
    const f = db.formulations.find(x => x.id === row.formulationId);
    label = f ? `sub-formula "${esc(f.name)}"` : 'this sub-formula';
  } else if (row.ingredientId) {
    const ing = db.ingredients.find(i => i.id === row.ingredientId);
    label = ing ? `"${esc(ing.name)}"` : 'this ingredient';
  }
  const spikeNote = row._stockMovementId ? ' This also returns the deducted material to stock.' : '';
  if (!_confirmed) { confirmDataAction({ title: `Remove ${label} from the as-prepared composition?`, message: spikeNote ? spikeNote.replace(/^\s+/, '') : '', confirmLabel: 'Remove', danger: true, onConfirm: () => removeBatchActualIng(batchId, idx, true, tag) }); return; }
  // Refund the stock draw for a material added via "Add & consume".
  if (row._stockMovementId && typeof _reverseBatchSpikeMovement === 'function') {
    _batchSpikeMovementIds(row).forEach(id => _reverseBatchSpikeMovement(id, batchId));
  }
  if (row._reworkLedgerId && Array.isArray(b.stockLedger)) b.stockLedger = b.stockLedger.filter(e => e && e.id !== row._reworkLedgerId);   // L4
  b.actualComposition.splice(idx, 1);
  _batchSyncSave(b);
  _rerenderBatchActualCard(batchId);
}

function copyProposalToBatchActual(batchId) {
  const b = getBatch(batchId);
  const f = b ? db.formulations.find(x => x.id === b.formulationId) : null;
  if (!b || !f) return;
  if (!Array.isArray(f.composition) || !f.composition.length) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.bcba582044", { defaultValue: "The linked formula has no composition to copy from." }) : ('The linked formula has no composition to copy from.')));
    return;
  }
  // Deep-clone proposal rows so editing the batch doesn't mutate the
  // formula. devReason/devNote start blank since the proposal is the
  // baseline by definition.
  b.actualComposition = f.composition.map(c => ({
    ...JSON.parse(JSON.stringify(c)),
    devReason: '',
    devNote: '',
  }));
  _batchSyncSave(b);
  _rerenderBatchActualCard(batchId);
}

function clearBatchActual(batchId, _confirmed) {
  const b = getBatch(batchId);
  if (!b || !b.actualComposition?.length) return;
  const spikeCount = b.actualComposition.filter(c => c && c._stockMovementId).length;
  const spikeNote = spikeCount ? `\n\n${spikeCount} added material${spikeCount === 1 ? '' : 's'} will be returned to stock.` : '';
  if (!_confirmed) { confirmDataAction({ title: 'Clear as-prepared composition', message: `Remove every row from the as-prepared composition?\n\nThe proposal recipe is unaffected. Samples that inherited from this batch will fall back to the proposal until you re-log actuals.${spikeNote}`, confirmLabel: 'Clear all', danger: true, onConfirm: () => clearBatchActual(batchId, true) }); return; }
  // Refund every "Add & consume" material draw before dropping the rows.
  if (typeof _reverseBatchSpikeMovement === 'function') {
    b.actualComposition.forEach(c => { if (c && c._stockMovementId) _batchSpikeMovementIds(c).forEach(id => _reverseBatchSpikeMovement(id, batchId)); });
  }
  b.actualComposition = [];
  _batchSyncSave(b);
  _rerenderBatchActualCard(batchId);
  // Clearing collapses the editor to its empty state (the page gets shorter),
  // which otherwise leaves the viewport stranded at the bottom. Bring the
  // Composition card back into view so focus returns to where you were working.
  const card = document.getElementById('batch-composition-card-' + batchId);
  if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function syncProposalFromBatch(batchId, _confirmed) {
  const b = getBatch(batchId);
  const diff = _batchActualDiffRows(b);
  if (!diff || !diff.changedCount) return;
  const { rows, changedCount, formulation } = diff;
  const changes = rows.filter(r => r.hasChange).slice(0, 8)
    .map(r => `  • ${esc(r.name)}: ${r.proposedPct.toFixed(2)}% <span class="fl-ar fl-ar-e"></span> ${r.actualPct.toFixed(2)}% (${(r.delta > 0 ? '+' : '') + r.delta.toFixed(2)})`)
    .join('\n');
  const more = changedCount > 8 ? `\n  …and ${changedCount - 8} more` : '';
  if (!_confirmed) { confirmDataAction({ title: 'Sync formula to batch', message: `Sync "${esc(formulation.name)}" to match this batch's as-prepared composition?\n\n${changes}${more}\n\nThe formula's composition will be overwritten. Other batches / samples using this formula will continue to reference the same recipe (which now matches the actual).`, confirmLabel: 'Sync', onConfirm: () => syncProposalFromBatch(batchId, true) }); return; }
  // Strip batch-only fields when writing back to the formula.
  formulation.composition = _asPreparedRecipe(b.actualComposition, _batchPlannedWeighout(b));
  formulation.updatedAt = now();
  if (typeof _audit === 'function') {
    _audit('update', 'formulation', formulation.id,
      `Synced composition from batch "${b.uid}" actual (${changedCount} ingredient${changedCount === 1 ? '' : 's'} changed)`);
  }
  saveDB();
  if (typeof _proHook === 'function') _proHook('formulation', 'update', formulation);   // sync overwritten recipe
  _rerenderBatchActualCard(batchId);
}

// Snapshot a batch's as-prepared composition into a NEW formula, leaving the
// linked formula untouched. Sibling to syncProposalFromBatch (which OVERWRITES
// the linked recipe) — this is the "the batch evolved into its own recipe" path
// (e.g. seeded from the weigh-out, spiked with water, now promoted to its own
// formula). createFormulation handles id/uid/snapshot/audit/save/_proHook.
function saveBatchAsNewFormula(batchId, opts) {
  const b = getBatch(batchId);
  if (!b || !Array.isArray(b.actualComposition) || !b.actualComposition.length) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.8ab4fd33bf", { defaultValue: "Log an as-prepared composition first." }) : ('Log an as-prepared composition first.')));
    return;
  }
  const src = db.formulations.find(f => f.id === b.formulationId);
  const defName = src ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.1851e6f17f", { defaultValue: "{{p0}} — from {{p1}}", p0: src.name, p1: b.uid || 'batch' }) : (`${src.name} — from ${b.uid || 'batch'}`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.0256bca1dc", { defaultValue: "{{p0}} formula", p0: b.uid || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.c0de9c3def", { defaultValue: "New" }) : ('New')) }) : (`${b.uid || 'New'} formula`));
  // First call (no opts): collect the name + the "move this batch" choice.
  if (!opts && typeof showModal === 'function') {
    showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.9475ae5598", { defaultValue: "Save batch as new formula" }) : ('Save batch as new formula')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.3ea574c930", { defaultValue: "<div class=\"form-grid\"> <div class=\"form-group span-2\"> <label>New formula name</label> <input id=\"sbnf-name\" value=\"{{p0}}\" placeholder=\"{{p1}}\" /> <div style=\"font-size:11.5px;color:var(--text-muted);margin-top:5px;line-height:1.5\">Creates a new formula from {{p2}}’s as-prepared composition.</div> </div> <div class=\"form-group span-2\"> <label style=\"display:flex;align-items:flex-start;gap:9px;cursor:pointer;text-transform:none;letter-spacing:0;font-weight:500;color:var(--text)\"> <input id=\"sbnf-move\" type=\"checkbox\" style=\"width:auto;margin:0;margin-top:2px;flex-shrink:0\" /> <span>Move this batch onto the new formula <span style=\"display:block;font-weight:400;color:var(--text-muted);font-size:12px;margin-top:3px;line-height:1.5\">Re-links {{p3}} to the new formula (it becomes its first batch, and its composition check reads “matches”). Leave off to keep it on <strong>{{p4}}</strong> as a recorded deviation.</span> </span> </label> </div> </div>", p0: esc(defName), p1: esc(defName), p2: esc(b.uid || 'this batch'), p3: esc(b.uid || 'this batch'), p4: esc(src ? src.name : 'its current formula') }) : (`
      <div class="form-grid">
        <div class="form-group span-2">
          <label>New formula name</label>
          <input id="sbnf-name" value="${esc(defName)}" placeholder="${esc(defName)}" />
          <div style="font-size:11.5px;color:var(--text-muted);margin-top:5px;line-height:1.5">Creates a new formula from ${esc(b.uid || 'this batch')}’s as-prepared composition.</div>
        </div>
        <div class="form-group span-2">
          <label style="display:flex;align-items:flex-start;gap:9px;cursor:pointer;text-transform:none;letter-spacing:0;font-weight:500;color:var(--text)">
            <input id="sbnf-move" type="checkbox" style="width:auto;margin:0;margin-top:2px;flex-shrink:0" />
            <span>Move this batch onto the new formula
              <span style="display:block;font-weight:400;color:var(--text-muted);font-size:12px;margin-top:3px;line-height:1.5">Re-links ${esc(b.uid || 'this batch')} to the new formula (it becomes its first batch, and its composition check reads “matches”). Leave off to keep it on <strong>${esc(src ? src.name : 'its current formula')}</strong> as a recorded deviation.</span>
            </span>
          </label>
        </div>
      </div>`)), () => {
      const name = (document.getElementById('sbnf-name')?.value || '').trim() || defName;
      const move = !!document.getElementById('sbnf-move')?.checked;
      saveBatchAsNewFormula(batchId, { name, move });
    }, false, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.4bcdf4a12e", { defaultValue: "Create formula" }) : ('Create formula')));
    return;
  }
  opts = opts || {};
  const name = (opts.name || '').trim() || defName;
  // Strip batch-only deviation fields, same as syncProposalFromBatch.
  const composition = _asPreparedRecipe(b.actualComposition, _batchPlannedWeighout(b));
  const created = createFormulation({
    name,
    status: 'Draft',
    composition,
    projectId: src ? src.projectId : undefined,
    application: src ? src.application : undefined,
    family: src ? src.family : undefined,
    type: src ? src.type : undefined,
    description: `Created from batch ${b.uid || batchId}’s as-prepared composition.`,
    versionNote: `Created from batch ${b.uid || batchId}`,
  });
  if (!created) return;
  // Optional: re-link the batch to the new formula (it becomes its first batch).
  if (opts.move && typeof updateBatch === 'function') {
    updateBatch(batchId, { formulationId: created.id });
  }
  if (typeof toast === 'function') {
    toast(opts.move
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.d15efa3077", { defaultValue: "Created “{{p0}}” and moved {{p1}} onto it.", p0: created.name, p1: b.uid || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.e9e27ca71f", { defaultValue: "the batch" }) : ('the batch')) }) : (`Created “${created.name}” and moved ${b.uid || 'the batch'} onto it.`))
      : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.b59c1e6a5b", { defaultValue: "Created “{{p0}}”.", p0: created.name }) : (`Created “${created.name}”.`)));
  }
  if (typeof navigate === 'function') navigate('formulation-detail', created.id);
}

// Re-render the entire Composition card after a structural change
// (add/remove row, copy proposal, clear). For just-amount changes,
// _refreshBatchActualDiff is cheaper and preserves input focus.
function _rerenderBatchActualCard(batchId) {
  const woEl   = document.getElementById('batch-weighout-' + batchId);
  const diffEl = document.getElementById('batch-actual-diff-' + batchId);
  const edEl   = document.getElementById('batch-actual-editor-' + batchId);
  const b = getBatch(batchId);
  if (woEl && b) woEl.innerHTML = _batchWeighoutPanelHtml(b);
  if (diffEl) diffEl.innerHTML = renderBatchActualDiff(batchId);
  if (edEl)   edEl.innerHTML   = renderBatchActualEditor(batchId);
  _refreshBatchCompActions(batchId);
  if (typeof flRxRefreshBatchStrip === 'function') flRxRefreshBatchStrip(batchId);
}

// ============================================================
// ADD MATERIAL (consumes stock) — the "spike" flow
// ============================================================
// A dedicated, explicit action for adding real material to a batch that
// isn't in the linked formula — a catalyst, colorant, pH adjuster, or a
// q.s. carrier. Distinct from the "+ Add Ingredient" button (which only
// logs a row): this one records a reversible stock draw in the
// 'batch-add' reason family so it:
//   • deducts inventory now (blocked if there isn't enough),
//   • is refunded automatically if the batch is cancelled/deleted (and
//     re-applied on restore),
//   • is refunded if the user removes the row,
//   • is IGNORED by the formula-vs-logged reconciliation (so editing the
//     batch's target quantity never silently reverses a spike).
// See _sumBatchMovements (inventory.js) and reverseBatchStockMovements /
// restoreFromTrash (db.js) for the three engine touchpoints.

// Convert `amount` given in `fromUnit` into the ingredient's stock unit,
// using the ingredient's own density for any mass↔volume crossover.
// recordStockMovement subtracts the delta directly from stockOnHand (no
// internal conversion), so the delta MUST already be in the stock unit.
// Returns a positive number, or null when the units aren't compatible
// (count/"each", or a mass↔volume conversion with no density set).
function _convertAmountToStockUnit(amount, fromUnit, ing) {
  const q = parseFloat(amount);
  if (!isFinite(q) || q < 0) return null;
  const to = String((ing && ing.stockUnit) || '').trim();
  const from = String(fromUnit || '').trim();
  if (!to || !from) return null;
  if (from === to) return q;
  const mFrom = typeof isMassUnit === 'function' && isMassUnit(from);
  const mTo   = typeof isMassUnit === 'function' && isMassUnit(to);
  const vFrom = typeof isVolUnit  === 'function' && isVolUnit(from);
  const vTo   = typeof isVolUnit  === 'function' && isVolUnit(to);
  const mk = (u) => (typeof massToKg === 'function' ? massToKg(u) : null);
  const vl = (u) => (typeof volToL  === 'function' ? volToL(u)  : null);
  if (mFrom && mTo) { const a = mk(from), b = mk(to); return (a != null && b) ? (q * a) / b : null; }
  if (vFrom && vTo) { const a = vl(from), b = vl(to); return (a != null && b) ? (q * a) / b : null; }
  // Cross-dimension needs density (kg per L).
  const d = (typeof _densityToKgPerL === 'function') ? _densityToKgPerL(ing.density, ing.densityUnit) : null;
  if (d == null || !isFinite(d) || d <= 0) return null;
  if (mFrom && vTo) { const kg = q * mk(from); const L = kg / d; const b = vl(to); return b ? L / b : null; }
  if (vFrom && mTo) { const L = q * vl(from); const kg = L * d; const b = mk(to); return b ? kg / b : null; }
  return null;   // count / each / unknown dimension
}

function _batchAddMaterialStockLine(ing) {
  if (!ing) return '';
  const stk = parseFloat(ing.stockOnHand);
  if (!isFinite(stk) || !ing.stockUnit) {
    return `<span style="color:var(--dk-amber-fg, #b45309)"><span class="fl-warn" aria-hidden="true"></span> “${esc(ing.name)}” isn’t stock-tracked yet. Set a stock level in Inventory to consume from it.</span>`;
  }
  const low = stk <= 0;
  return `In stock: <strong style="color:${low ? 'var(--dk-red-fg, #b91c1c)' : 'var(--text)'}">${+stk.toFixed(4)} ${esc(ing.stockUnit)}</strong>`;
}

// Live preview under the modal fields: resolves the entered amount into the
// ingredient's stock unit and shows the resulting balance (or why it can't).
function _refreshBatchAddMaterialPreview() {
  const el = document.getElementById('bam-preview');
  if (!el) return;
  const ingId = document.getElementById('bam-ing')?.value || '';
  const ing = db.ingredients.find(i => i.id === ingId);
  if (!ing) { el.innerHTML = '<span style="color:var(--text-muted)">' + (_bamOpts ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.8c34b677f1", { defaultValue: "Pick an ingredient, or add steps only." }) : ('Pick an ingredient, or add steps only.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.074e8cedeb", { defaultValue: "Pick an ingredient to consume." }) : ('Pick an ingredient to consume.'))) + '</span>'; return; }
  _bamPreviewInto(el, ing, document.getElementById('bam-amt')?.value || '', document.getElementById('bam-unit')?.value || '');
}
// The stock line under an ingredient row: in stock, what it deducts, what's left. Every row of a rework says it the
// same way (DF-1216 T5: the second row read "In stock: 8.8541 kg" with no Deduct / After).
function _bamPreviewInto(el, ing, amt, unit) {
  const stockLine = _batchAddMaterialStockLine(ing);
  const stk = parseFloat(ing.stockOnHand);
  const tracked = isFinite(stk) && ing.stockUnit;
  // Untracked ingredient: the stock line already explains it — don't pile on
  // a "can't convert to the stock unit ?" message (there's no unit to hit).
  if (!tracked) { el.innerHTML = _bamOpts ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.47c24f691f", { defaultValue: "<span style=\"color:var(--text-muted)\">Not stock-tracked: nothing is drawn from stock.</span>" }) : ('<span style="color:var(--text-muted)">Not stock-tracked: nothing is drawn from stock.</span>')) : stockLine; return; }
  const q = parseFloat(amt);
  if (!isFinite(q) || q <= 0) { el.innerHTML = stockLine; return; }
  const inStock = _convertAmountToStockUnit(amt, unit, ing);
  if (inStock == null) {
    el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.d4a0a5e2a3", { defaultValue: "{{p0}}<br><span style=\"color:var(--dk-amber-fg, #b45309)\"><span class=\"fl-warn\" aria-hidden=\"true\"></span> Can’t convert <strong>{{p1}}</strong> to the stock unit <strong>{{p2}}</strong>. Enter the amount in {{p3}}{{p4}}.</span>", p0: stockLine, p1: esc(unit || '?'), p2: esc(ing.stockUnit || '?'), p3: esc(ing.stockUnit || 'the stock unit'), p4: (isVolUnit(unit) !== isVolUnit(ing.stockUnit)) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.ef76bf782f", { defaultValue: ", or set a density on the ingredient" }) : (', or set a density on the ingredient')) : '' }) : (`${stockLine}<br><span style="color:var(--dk-amber-fg, #b45309)"><span class="fl-warn" aria-hidden="true"></span> Can’t convert <strong>${esc(unit || '?')}</strong> to the stock unit <strong>${esc(ing.stockUnit || '?')}</strong>. Enter the amount in ${esc(ing.stockUnit || 'the stock unit')}${(isVolUnit(unit) !== isVolUnit(ing.stockUnit)) ? ', or set a density on the ingredient' : ''}.</span>`));
    return;
  }
  const after = +(stk - inStock).toFixed(4);
  const draw = +inStock.toFixed(4);
  const neg = after < 0;
  el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.30ccbe2d28", { defaultValue: "{{p0}}<br>Deduct <strong>{{p1}} {{p2}}</strong>", p0: stockLine, p1: draw, p2: esc(ing.stockUnit) }) : (`${stockLine}<br>Deduct <strong>${draw} ${esc(ing.stockUnit)}</strong> `)) +
    (unit && unit !== ing.stockUnit ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.dd450bb78f", { defaultValue: "<span style=\"color:var(--text-muted)\">(from {{p0}} {{p1}})</span>", p0: +q, p1: esc(unit) }) : (`<span style="color:var(--text-muted)">(from ${+q} ${esc(unit)})</span> `)) : '') +
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.f1895aa00e", { defaultValue: "<span class=\"fl-ar fl-ar-e\"></span> After: <strong style=\"color:{{p0}}\">{{p1}} {{p2}}</strong>", p0: neg ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.2e2a41dddd", { defaultValue: "var(--dk-red-fg, #b91c1c)" }) : ('var(--dk-red-fg, #b91c1c)')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.00593321ba", { defaultValue: "var(--success)" }) : ('var(--success)')), p1: after, p2: esc(ing.stockUnit) }) : (`<span class="fl-ar fl-ar-e"></span> After: <strong style="color:${neg ? 'var(--dk-red-fg, #b91c1c)' : 'var(--success)'}">${after} ${esc(ing.stockUnit)}</strong>`)) +
    (neg ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.d9ae0bb804", { defaultValue: "<span style=\"color:var(--dk-red-fg, #b91c1c)\">— not enough in stock</span>" }) : (` <span style="color:var(--dk-red-fg, #b91c1c)">— not enough in stock</span>`)) : '');
}

function _onBatchAddMaterialIngChange() {
  const ingId = document.getElementById('bam-ing')?.value || '';
  const ing = db.ingredients.find(i => i.id === ingId);
  const unitEl = document.getElementById('bam-unit');
  // Default the amount unit to the ingredient's own stock unit so the
  // common case needs no conversion at all.
  if (unitEl && ing && ing.stockUnit) unitEl.value = ing.stockUnit;
  _refreshBatchAddMaterialPreview();
}

// opts.rework (DF-1215b L4): an addition made after a test to bring the batch back in spec (Leo's 40 g of ammonia for
// pH). Same stock draw and composition row, plus when and why, a "Rework addition" line raising what the batch holds,
// and readings before it marked. opts.afterTestId: the report it answers.
let _bamOpts = null;
function openBatchAddMaterialModal(batchId, how) {
  const b = getBatch(batchId);
  if (!b) return;
  // The map's gate checks inventory.move (the stock draw); the row is a batch write too (L4, Jun: "make sure RBAC is
  // considered"), so a role without batch.record hears why here instead of from the server.
  const _caps = Array.isArray(window.flMyCaps) ? window.flMyCaps : null;
  if (_caps && !_caps.includes('batch.record')) {
    const g = window.FL_ROLE_GATE;
    flRefuse(g && typeof g.message === 'function' ? g.message(_caps, 'batch.record') : 'Your role can\u2019t record batches.');
    return;
  }
  _bamOpts = how && how.rework ? { rework: true, afterTestId: how.afterTestId || '' } : null;
  const _afterT = _bamOpts && _bamOpts.afterTestId ? (db.testResults || []).find(t => t && t.id === _bamOpts.afterTestId) : null;
  // Rework / adjust mode: process steps from Step Presets or typed (Jun 15 Dec "Library + custom"), and a note when
  // some of the batch already left (that part never got the change).
  const _presets = _bamOpts ? (db.procedureTemplates || []).filter(t => t && !t.deletedAt).slice().sort((x, y) => (x.name || '').localeCompare(y.name || '')) : [];
  const _shipped = _bamOpts && Array.isArray(b.stockLedger) ? b.stockLedger.reduce((t, e) => e && e.kind === 'shipment' ? t + Math.abs(parseFloat(e.delta) || 0) : t, 0) : 0;
  const _stepsHtml = _bamOpts ? `<div>
          <div style="font-weight:500;font-size:12px;color:var(--text);margin-bottom:4px">Process steps <span style="color:var(--text-muted);font-weight:400">(optional; added to this batch's procedure)</span></div>
          <div id="bam-steps" style="display:flex;flex-direction:column;gap:6px;margin-bottom:6px"></div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${_presets.length ? `<select id="bam-step-preset" onchange="if(this.value){_bamAddStep(this.value);this.value='';}" style="flex:1;min-width:180px;padding:6px 8px;border:1px solid var(--border);border-radius:10px;font-size:13px">
              <option value="">Add from Step Presets…</option>${_presets.map(t => `<option value="${esc(t.id)}">${esc(t.name || t.description || 'Step')}</option>`).join('')}
            </select>` : ''}
            <button type="button" class="btn btn-secondary btn-sm" onclick="_bamAddStep('')">+ Custom step</button>
          </div>
        </div>` : '';
  const ings = (db.ingredients || []).slice().sort((x, y) => (x.name || '').localeCompare(y.name || ''));
  if (!ings.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.506f31e7f3", { defaultValue: "Add an ingredient first." }) : ('Add an ingredient first.'))); return; }
  // Rework / adjust: this batch's own ingredients come first, and two with one name show their IDs (DF-1216 T5: two
  // "Ammonia Solution (25%)" in a 170-item list).
  const _nameN = {}; ings.forEach(i => { const n = (i.name || '').trim().toLowerCase(); _nameN[n] = (_nameN[n] || 0) + 1; });
  const _opt = i => `<option value="${i.id}">${esc(i.name)}${_nameN[(i.name || '').trim().toLowerCase()] > 1 && i.uid ? ` (${esc(i.uid)})` : ''}${i.stockUnit ? ` — ${+parseFloat(i.stockOnHand || 0).toFixed(2)} ${esc(i.stockUnit)} in stock` : ' — not stock-tracked'}</option>`;
  const _mine = new Set(_bamOpts ? [...((getFormulation && getFormulation(b.formulationId)) || {}).composition || [], ...(b.actualComposition || [])].map(c => c && c.ingredientId).filter(Boolean) : []);
  const opts = _mine.size
    ? `<optgroup label="In this batch">${ings.filter(i => _mine.has(i.id)).map(_opt).join('')}</optgroup><optgroup label="All ingredients">${ings.filter(i => !_mine.has(i.id)).map(_opt).join('')}</optgroup>`
    : ings.map(_opt).join('');
  const body = `
    <div style="font-size:13px;color:var(--dk-text-2, #334155);line-height:1.5;max-width:560px">
      <p style="margin:0 0 12px;color:var(--text-muted)">Add real material to this batch that isn’t in the recipe — a catalyst, colorant, pH adjuster, or a q.s. carrier. This <strong>deducts the amount from inventory</strong> and is refunded if you remove the row or cancel the batch.</p>
      <div style="display:grid;grid-template-columns:1fr;gap:10px">
        <label style="text-transform:none;letter-spacing:normal;font-weight:500;font-size:12px;color:var(--text)">Ingredient
          <select id="bam-ing" onchange="_onBatchAddMaterialIngChange()" style="display:block;width:100%;margin-top:4px;padding:7px 8px;border:1px solid var(--border);border-radius:10px;font-size:13px">
            <option value="">— Select —</option>${opts}
          </select>
        </label>
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <label style="text-transform:none;letter-spacing:normal;font-weight:500;font-size:12px;color:var(--text);flex:1;min-width:110px">Amount
            <input id="bam-amt" type="number" step="0.001" min="0" data-unit-from="#bam-unit" oninput="_refreshBatchAddMaterialPreview()" placeholder="0" style="display:block;width:100%;margin-top:4px;padding:7px 8px;border:1px solid var(--border);border-radius:10px;font-size:13px" />
          </label>
          <label style="text-transform:none;letter-spacing:normal;font-weight:500;font-size:12px;color:var(--text);flex:1;min-width:110px">Unit
            <input id="bam-unit" class="fl-unit-combo" data-unit-list="fl-units-all" oninput="_refreshBatchAddMaterialPreview()" autocomplete="off" spellcheck="false" placeholder="unit" style="display:block;width:100%;margin-top:4px;padding:7px 8px;border:1px solid var(--border);border-radius:10px;font-size:13px" />
          </label>
        </div>
        ${_bamOpts ? `<div id="bam-more" style="display:flex;flex-direction:column;gap:8px"></div>
        <div><button type="button" class="btn btn-secondary btn-sm" onclick="_bamAddMat()">+ Add another ingredient</button></div>` : ''}
        ${_bamOpts ? `<label style="text-transform:none;letter-spacing:normal;font-weight:500;font-size:12px;color:var(--text)">Why
          <input id="bam-why" type="text" value="${esc(_afterT ? 'Out of spec on ' + (_afterT.uid || 'the last report') : '')}" placeholder="e.g. pH 7.1, below spec" style="display:block;width:100%;margin-top:4px;padding:7px 8px;border:1px solid var(--border);border-radius:10px;font-size:13px" />
        </label>` : ''}
        <label style="text-transform:none;letter-spacing:normal;font-weight:500;font-size:12px;color:var(--text)">Role / note <span style="color:var(--text-muted);font-weight:400">(optional)</span>
          <input id="bam-role" list="bam-role-list" type="text" placeholder="e.g. catalyst, colorant, pH adjust" style="display:block;width:100%;margin-top:4px;padding:7px 8px;border:1px solid var(--border);border-radius:10px;font-size:13px" />${_composRoleDatalistHtml('bam-role-list')}
        </label>
        ${_stepsHtml}
      </div>
      <div id="bam-preview" style="margin-top:12px;padding:9px 11px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--dk-line-soft, #e2e8f0);border-radius:6px;font-size:12.5px;color:var(--text)"><span style="color:var(--text-muted)">Pick an ingredient to consume.</span></div>
    </div>`;
  const _intro = !_bamOpts ? null : (_bamOpts.afterTestId ? 'What you did to bring this batch back in spec.' : 'A change to a batch already made.')
    + ' Readings before it are marked; retest after.'
    + (_shipped > 0 ? ` <strong>${+_shipped.toFixed(4)} ${esc(b.unit || '')} already shipped</strong> without it.` : '');
  const _body = _bamOpts ? body.replace(/<p style="margin:0 0 12px;color:var\(--text-muted\)">[\s\S]*?<\/p>/, `<p style="margin:0 0 12px;color:var(--text-muted)">${_intro}</p>`) : body;
  showModal(_bamOpts ? (_bamOpts.afterTestId ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.4603e5232e", { defaultValue: "Add a rework addition" }) : ('Add a rework addition')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.04934f4ecd", { defaultValue: "Adjust batch" }) : ('Adjust batch'))) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.e5d2b6fde4", { defaultValue: "Add material (deducts stock)" }) : ('Add material (deducts stock)')), _body, () => _confirmBatchAddMaterial(batchId), false, null, _bamOpts ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.4f17aad3d6", { defaultValue: "Save" }) : ('Save')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.bf4b8e009b", { defaultValue: "Add & consume" }) : ('Add & consume')));
  // With room for more ingredients, the first one's stock line sits under it, not below the steps.
  if (_bamOpts) { const pv = document.getElementById('bam-preview'), more = document.getElementById('bam-more'); if (pv && more) { more.before(pv); pv.style.marginTop = '0'; } _refreshBatchAddMaterialPreview(); }
}

// Another ingredient in a rework or adjustment: its own amount and unit, saved with the first as one change.
let _bamMatN = 0;
function _bamAddMat() {
  const box = document.getElementById('bam-more');
  const first = document.getElementById('bam-ing');
  if (!box || !first) return;
  const k = ++_bamMatN;
  const row = document.createElement('div');
  row.className = 'bam-mat';
  row.dataset.k = String(k);
  row.style.cssText = 'display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;padding-top:8px;border-top:1px dashed var(--dk-line-soft, #e2e8f0)';
  const fld = 'display:block;width:100%;margin-top:4px;padding:7px 8px;border:1px solid var(--border);border-radius:10px;font-size:13px';
  const lab = 'text-transform:none;letter-spacing:normal;font-weight:500;font-size:12px;color:var(--text)';
  row.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.d24b0c615b", { defaultValue: "<label style=\"{{p0}};flex:2;min-width:180px\">Ingredient<select id=\"bam-ing-{{p1}}\" onchange=\"_bamMatIngChange({{p2}})\" style=\"{{p3}}\">{{p4}}</select></label> <label style=\"{{p5}};flex:1;min-width:80px\">Amount<input id=\"bam-amt-{{p6}}\" type=\"number\" step=\"0.001\" min=\"0\" placeholder=\"0\" oninput=\"_bamMatPreview({{p7}})\" style=\"{{p8}}\" /></label> <label style=\"{{p9}};flex:1;min-width:80px\">Unit<input id=\"bam-unit-{{p10}}\" class=\"fl-unit-combo\" data-unit-list=\"fl-units-all\" autocomplete=\"off\" spellcheck=\"false\" placeholder=\"unit\" oninput=\"_bamMatPreview({{p11}})\" style=\"{{p12}}\" /></label> <button type=\"button\" class=\"btn btn-secondary btn-sm btn-icon\" onclick=\"this.parentNode.remove()\" aria-label=\"Remove ingredient\" style=\"margin-bottom:3px\"><span class=\"fl-cross\" aria-hidden=\"true\"></span></button> <div id=\"bam-note-{{p13}}\" style=\"flex-basis:100%;font-size:12.5px;color:var(--text)\"></div>", p0: lab, p1: k, p2: k, p3: fld, p4: first.innerHTML, p5: lab, p6: k, p7: k, p8: fld, p9: lab, p10: k, p11: k, p12: fld, p13: k }) : (`<label style="${lab};flex:2;min-width:180px">Ingredient<select id="bam-ing-${k}" onchange="_bamMatIngChange(${k})" style="${fld}">${first.innerHTML}</select></label>
    <label style="${lab};flex:1;min-width:80px">Amount<input id="bam-amt-${k}" type="number" step="0.001" min="0" placeholder="0" oninput="_bamMatPreview(${k})" style="${fld}" /></label>
    <label style="${lab};flex:1;min-width:80px">Unit<input id="bam-unit-${k}" class="fl-unit-combo" data-unit-list="fl-units-all" autocomplete="off" spellcheck="false" placeholder="unit" oninput="_bamMatPreview(${k})" style="${fld}" /></label>
    <button type="button" class="btn btn-secondary btn-sm btn-icon" onclick="this.parentNode.remove()" aria-label="Remove ingredient" style="margin-bottom:3px"><span class="fl-cross" aria-hidden="true"></span></button>
    <div id="bam-note-${k}" style="flex-basis:100%;font-size:12.5px;color:var(--text)"></div>`));
  row.querySelector('select').value = '';
  box.appendChild(row);
  row.querySelector('select').focus();
}
function _bamMatIngChange(k) {
  const ing = db.ingredients.find(i => i.id === (document.getElementById('bam-ing-' + k)?.value || ''));
  const u = document.getElementById('bam-unit-' + k);
  if (u && ing && ing.stockUnit && !u.value) u.value = ing.stockUnit;
  const note = document.getElementById('bam-note-' + k);
  _bamMatPreview(k);
}
function _bamMatPreview(k) {
  const ing = db.ingredients.find(i => i.id === (document.getElementById('bam-ing-' + k)?.value || ''));
  const note = document.getElementById('bam-note-' + k);
  if (!note) return;
  if (!ing) { note.innerHTML = ''; return; }
  _bamPreviewInto(note, ing, document.getElementById('bam-amt-' + k)?.value || '', document.getElementById('bam-unit-' + k)?.value || '');
}

// A step row in the rework dialog: from a Step Preset (its conditions and equipment come along) or typed.
function _bamAddStep(presetId) {
  const box = document.getElementById('bam-steps');
  if (!box) return;
  const t = presetId ? (db.procedureTemplates || []).find(x => x && x.id === presetId) : null;
  const row = document.createElement('div');
  row.className = 'bam-step';
  row.style.cssText = 'display:flex;gap:6px;align-items:center';
  if (t) row.dataset.preset = t.id;
  row.innerHTML = `<input class="bam-step-desc" type="text" value="${esc(t ? (t.description || t.name || '') : '')}" placeholder="e.g. Mix 15 min at 400 rpm" aria-label="Step" style="flex:1;padding:6px 8px;border:1px solid var(--border);border-radius:10px;font-size:13px" />${t ? `<span style="font-size:11px;color:var(--text-muted);white-space:nowrap">${esc(t.name || 'Preset')}</span>` : ''}<button type="button" class="btn btn-secondary btn-sm btn-icon" onclick="this.parentNode.remove()" aria-label="Remove step"><span class="fl-cross" aria-hidden="true"></span></button>`;
  box.appendChild(row);
  if (!t) row.querySelector('input').focus();
}

// The dialog's steps, as batch procedure steps carrying the rework record.
function _bamReadSteps(rw) {
  return [...document.querySelectorAll('#bam-steps .bam-step')].map(r => {
    const desc = (r.querySelector('.bam-step-desc')?.value || '').trim();
    if (!desc) return null;
    const t = r.dataset.preset ? (db.procedureTemplates || []).find(x => x && x.id === r.dataset.preset) : null;
    const eq = t ? ((Array.isArray(t.equipmentList) && t.equipmentList.find(e => e && e.name)) || (t.equipment ? { name: t.equipment, equipmentId: t.equipmentId || '' } : null)) : null;
    return {
      description: desc,
      ...(t && t.duration != null && t.duration !== '' ? { duration: t.duration } : {}),
      ...(t && t.temperature != null && t.temperature !== '' ? { temperature: t.temperature } : {}),
      ...(t && t.rpm != null && t.rpm !== '' ? { rpm: t.rpm } : {}),
      ...(eq ? { equipment: eq.name, equipmentId: eq.equipmentId || '' } : {}),
      ...(t ? { presetId: t.id } : {}),
      notes: rw.why || '',
      rework: rw,
    };
  }).filter(Boolean);
}
// Append them to the batch's own procedure (copied from the formula first, as Customize does).
function _bamAppendSteps(b, steps) {
  if (!steps.length) return;
  if (!Array.isArray(b.stepsOverride)) {
    const f = db.formulations.find(x => x.id === b.formulationId);
    b.stepsOverride = f && Array.isArray(f.steps) ? JSON.parse(JSON.stringify(f.steps)) : [];
  }
  b.stepsOverride.push(...steps);
}

function _confirmBatchAddMaterial(batchId) {
  const b = getBatch(batchId);
  if (!b) return;
  const _rw = _bamOpts && _bamOpts.rework ? { id: 'rw-' + uid(), at: new Date().toISOString(), why: (document.getElementById('bam-why')?.value || '').trim(), ...(_bamOpts.afterTestId ? { afterTestId: _bamOpts.afterTestId } : {}) } : null;
  const _steps = _rw ? _bamReadSteps(_rw) : [];
  const role = (document.getElementById('bam-role')?.value || '').trim();
  // Material lines: the first row, plus (rework / adjust, Jun 15 Dec) any added with "+ Add another ingredient".
  const val = id => (document.getElementById(id)?.value || '').trim();
  const all = [{ k: '' }].concat(_rw ? [...document.querySelectorAll('#bam-more .bam-mat')].map(r => ({ k: '-' + r.dataset.k })) : [])
    .map(l => ({ ...l, ingId: val('bam-ing' + l.k), amtRaw: val('bam-amt' + l.k), unit: val('bam-unit' + l.k) }));
  const lines = _rw ? all.filter(l => l.ingId || l.amtRaw) : all;
  if (_rw && !lines.length) {
    // Steps only (reheat and remix): nothing drawn from stock.
    if (!_steps.length) { flRefuse('Pick an ingredient or add a process step.', 'bam-ing'); return false; }
    _bamAppendSteps(b, _steps);
    _bamOpts = null;
    _batchSyncSave(b);
    const word = _rw.afterTestId ? 'Rework' : 'Batch adjustment';
    if (typeof _audit === 'function') _audit('update', 'batch', b.id, `${word}: ${_steps.length} process step${_steps.length > 1 ? 's' : ''} (${_steps.map(x => x.description).join('; ')})${_rw.why ? ' · ' + _rw.why : ''}`);
    if (typeof renderBatchDetail === 'function') renderBatchDetail(batchId);
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.3de7aeabe1", { defaultValue: "Added {{p0}} step{{p1}} to this batch's procedure.", p0: _steps.length, p1: _steps.length > 1 ? 's' : '' }) : (`Added ${_steps.length} step${_steps.length > 1 ? 's' : ''} to this batch's procedure.`)));
    return;
  }
  // Check every line before anything moves, so a refusal leaves nothing half-drawn.
  const want = new Map();   // ingredient id → stock-unit total across lines
  for (const l of lines) {
    l.ing = db.ingredients.find(i => i.id === l.ingId);
    if (!l.ing) { flRefuse('Pick an ingredient.', 'bam-ing' + l.k); return false; }
    l.amt = parseFloat(l.amtRaw);
    if (!isFinite(l.amt) || l.amt <= 0) { flRefuse('Enter an amount greater than zero.', 'bam-amt' + l.k); return false; }
    if (!l.unit) { flRefuse('Enter a unit.', 'bam-unit' + l.k); return false; }
    const ing = l.ing;
    // A rework or adjustment may use an ingredient that isn't stock-tracked (Jun 15 Dec: water to let a batch down is
    // often untracked): the row and the ledger line are recorded, nothing is drawn and no lot is named.
    const _trackedStock = parseFloat(ing.stockOnHand);
    const _untracked = !ing.stockUnit || !isFinite(_trackedStock);
    l.untracked = _untracked;
    if (_untracked && !_rw) {
      flRefuse(`“${ing.name}” isn’t stock-tracked. Set a stock level in Inventory first, or use “+ Add Ingredient” to just log it without deducting.`, 'bam-ing' + l.k);
      return false;
    }
    if (_untracked) continue;
    l.inStock = _convertAmountToStockUnit(l.amt, l.unit, ing);
    if (l.inStock == null) {
      flRefuse(`Can’t convert ${l.unit} to the stock unit ${ing.stockUnit || '(none set)'}. Enter the amount in the stock unit, or set a density on the ingredient.`, 'bam-unit' + l.k);
      return false;
    }
    const tot = (want.get(ing.id) || 0) + l.inStock;
    want.set(ing.id, tot);
    const onHand = parseFloat(ing.stockOnHand) || 0;
    if (+tot.toFixed(6) > onHand + 1e-9) {
      flRefuse(`Not enough “${ing.name}” in stock: ${+onHand.toFixed(4)} ${ing.stockUnit} on hand.`, 'bam-amt' + l.k);
      return false;
    }
  }
  // One basis for the as-prepared composition (QA 15 Dec: 40 g of ammonia appended to rows in wt% read as 40 parts in
  // 100, and cost/kg nearly doubled). No rows yet → start from the planned recipe; rows in % → restate them in the
  // first addition's unit from what the batch holds. Worked out here, before any stock moves.
  const unit = lines[0].unit;
  const _f = typeof flBatchFormula === 'function' ? flBatchFormula(b) : db.formulations.find(x => x.id === b.formulationId);
  const _isPct = u => { const x = String(u == null ? '%' : u).trim().toLowerCase(); return x === '' || x === '%' || x.startsWith('wt') || x === 'w/w' || x === '% w/w'; };
  const _base = (Array.isArray(b.actualComposition) && b.actualComposition.length) ? b.actualComposition
    : ((_f && Array.isArray(_f.composition)) ? JSON.parse(JSON.stringify(_f.composition)).map(c => { delete c.id; return c; }) : []);
  let _restate = null;
  if (_base.length && _base.every(c => c && _isPct(c.unit)) && !_isPct(unit)) {
    const be = typeof effectiveBatchAmount === 'function' ? effectiveBatchAmount(b) : { amount: parseFloat(b.targetQuantity) };
    const mass = be && be.amount > 0 && typeof convertQuantity === 'function' ? convertQuantity(be.amount, b.unit, unit, _f) : null;
    const sum = _base.reduce((t, c) => t + (parseFloat(c.amount) || 0), 0);
    if (!(mass > 0) || !(sum > 0)) {
      flRefuse(`This batch's composition is in %, and its quantity (${b.targetQuantity || '?'} ${b.unit || ''}) can't be put in ${unit}. Enter the amount in ${b.unit || 'the batch unit'}.`, 'bam-unit');
      return false;
    }
    _restate = { mass, sum, unit };
  }
  if (!Array.isArray(b.actualComposition) || !b.actualComposition.length) b.actualComposition = _base;
  if (_restate) b.actualComposition.forEach(c => { c.amount = +((parseFloat(c.amount) || 0) / _restate.sum * _restate.mass).toFixed(6); c.unit = _restate.unit; });
  const done = [];
  for (const l of lines) {
    const { ing, amt, unit } = l;
    let mvIds = [], mv = null;
    if (!l.untracked) {
      // The reversible stock draw. It draws from lots the way a batch start does (lab order FEFO / FIFO, pins and
      // held-lot rules included), so the batch's Lots used and the lot's Used in show it (Jun, 22 Nov).
      const draw = +l.inStock.toFixed(6);
      const idBase = 'bam-' + uid();
      const note = `Added to batch ${b.uid || b.id}${role ? ' · ' + role : ''}`;
      if (typeof _consumeWithLots === 'function') {
        _consumeWithLots({ ing, delta: -draw, unit: ing.stockUnit }, { reason: 'batch-add', batchId: b.id, note, idBase });
      } else {
        recordStockMovement({ id: idBase + ':all', ingredientId: ing.id, delta: -draw, unit: ing.stockUnit, reason: 'batch-add', batchId: b.id, note });
      }
      mvIds = (db.stockMovements || []).filter(m => m && typeof m.id === 'string' && m.id.indexOf(idBase + ':') === 0).map(m => m.id);
      if (!mvIds.length) break;   // recordStockMovement already surfaced the reason; keep what was done
      mv = { id: mvIds[0] };
    }
    // The as-prepared row in the user's own unit, linked to its movements so removal can refund it.
    const row = {
      ingredientId: ing.id, amount: amt, unit, role: role || (_rw ? (_rw.afterTestId ? 'Rework addition' : 'Batch adjustment') : ''),
      devReason: '', devNote: '',
      ...(mv ? { _stockMovementId: mv.id, _stockMovementIds: mvIds, _consumedStock: true } : {}),
      ...(_rw ? { rework: _rw } : {}),
    };
    b.actualComposition.push(row);
    // L4: what the batch holds grows by the addition, as a ledger line (the measured yield stays as measured).
    if (_rw && typeof _batchRecordMovement === 'function') {
      const add = typeof flQtyToBatchUnit === 'function' ? flQtyToBatchUnit(amt, unit, b, _f) : (unit === b.unit ? amt : null);
      if (add != null && isFinite(add) && add > 0) {
        _batchRecordMovement(b.id, { kind: 'rework', ...(_rw.afterTestId ? { afterTestId: _rw.afterTestId } : {}), delta: +add.toFixed(6), unit: b.unit || unit, note: `${+amt} ${unit} ${ing.name}${_rw.why ? ' · ' + _rw.why : ''}` });
        const led = Array.isArray(b.stockLedger) ? b.stockLedger[b.stockLedger.length - 1] : null;
        if (led && led.kind === 'rework') row._reworkLedgerId = led.id;
      }
    }
    done.push(`${l.inStock != null ? +l.inStock.toFixed(4) + ' ' + (ing.stockUnit || unit) : +amt + ' ' + unit} of "${ing.name}" (${mv ? 'stock deducted' : 'not stock-tracked, nothing drawn'})`);
  }
  if (_rw) _bamAppendSteps(b, _steps);
  _bamOpts = null;
  _batchSyncSave(b);
  if (typeof _audit === 'function' && done.length) _audit('update', 'batch', b.id, `${_rw ? (_rw.afterTestId ? 'Rework addition' : 'Batch adjustment') : 'Added material to batch'}: ${done.join('; ')}${_rw && _rw.why ? ' · ' + _rw.why : ''}`);
  if (_steps.length && typeof renderBatchDetail === 'function') renderBatchDetail(batchId); else _rerenderBatchActualCard(batchId);
  const names = lines.slice(0, done.length).map(l => `${+l.amt} ${l.unit} of ${l.ing.name}${l.untracked && lines.length > 1 ? ' (not stock-tracked)' : ''}`).join(', ');
  const anyDrawn = lines.slice(0, done.length).some(l => !l.untracked);
  toast(done.length < lines.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.1127f175ea", { defaultValue: "Added {{p0}}; the rest wasn't drawn. Check stock and add it again.", p0: names }) : (`Added ${names}; the rest wasn't drawn. Check stock and add it again.`))
    : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.83d3953c58", { defaultValue: "Added {{p0}}{{p1}}{{p2}}.", p0: names, p1: anyDrawn ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.8c2d8bd20f", { defaultValue: "— deducted from stock" }) : (' — deducted from stock')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.beb427d909", { defaultValue: "(not stock-tracked, nothing drawn)" }) : (' (not stock-tracked, nothing drawn)')), p2: _steps.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.7f40e0907c", { defaultValue: ", and {{p0}} step{{p1}} to the procedure", p0: _steps.length, p1: _steps.length > 1 ? 's' : '' }) : (`, and ${_steps.length} step${_steps.length > 1 ? 's' : ''} to the procedure`)) : '' }) : (`Added ${names}${anyDrawn ? ' — deducted from stock' : ' (not stock-tracked, nothing drawn)'}${_steps.length ? `, and ${_steps.length} step${_steps.length > 1 ? 's' : ''} to the procedure` : ''}.`)));
}

// An added row's movements: one per lot it drew from (22 Nov), or the single one older rows carry.
function _batchSpikeMovementIds(row) {
  if (!row) return [];
  if (Array.isArray(row._stockMovementIds) && row._stockMovementIds.length) return row._stockMovementIds.slice();
  return row._stockMovementId ? [row._stockMovementId] : [];
}

// Refund a single spike's stock draw (row removed). Guards against
// double-reversal if the batch was already cancelled/deleted (which pairs
// the same movement via reverseBatchStockMovements).
function _reverseBatchSpikeMovement(movementId, batchId) {
  if (!movementId || !Array.isArray(db.stockMovements)) return;
  const mv = db.stockMovements.find(m => m.id === movementId);
  if (!mv) return;
  const already = db.stockMovements.some(m => m.reason === 'batch-add-reverse'
    && typeof m.note === 'string' && m.note.includes('movement-id:' + movementId));
  if (already) return;
  recordStockMovement({
    ingredientId: mv.ingredientId, delta: -mv.delta, unit: mv.unit,
    reason: 'batch-add-reverse', batchId: batchId || mv.batchId, lotId: mv.lotId || null,
    note: `Reversed batch addition (row removed) · movement-id:${mv.id}`,
  }, { silent: true });
}

// ============================================================
// BLEND BATCHES — Tier 1.5
// ============================================================
// Production-scale counterpart to sample blend. Mirrors the sample
// flow's UX (parent picker + amounts + live composition preview) with
// two material differences:
//
//   1. Effective composition lookup: batches use
//      actualComposition > linked formula.composition (no canonical
//      variant chain — that's a sample concept).
//
//   2. Stock consumption is SKIPPED — the parent batches already
//      withdrew their raw materials when they were created. A blend
//      batch is a re-portioning + transformation event over already-
//      mixed material, the same shape as derived batches
//      (parentBatchId-set). We bypass the consumption modal by going
//      straight to createBatch from the blend save callback (the
//      modal-driven consumption flow only fires from openBatchModal).
//
// Lineage card on batch detail mirrors the sample-side card.
// formulationId is the parents' when they share one; otherwise null, and the card offers "Register as Formula"
// follow-up that builds a new formula entity from the blend's
// composition.

let _batchBlendDraftRows = [];

// offId: a batch to blend off (its out-of-spec banner), filled in as the second parent.
function openBlendBatchesModal(offId) {
  const off = offId ? (db.batches || []).find(b => b && b.id === offId) : null;
  const unit = off && typeof isMassUnit === 'function' && isMassUnit(off.unit) ? off.unit : 'kg';
  _batchBlendDraftRows = [
    { batchId: '', sampleId: '', amount: '', unit },
    { batchId: off ? off.id : '', sampleId: '', amount: '', unit },
  ];
  _renderBatchBlendModal();
}

// Shared option enrichment for the blend parent pickers (used by BOTH the
// batch-blend and sample-blend modals, for batch and sample parents alike).
// Returns { meta, search }: meta is a muted secondary line shown in the
// searchable picker (status · date · project); search folds those same
// tokens (+ uid) into the picker's hidden filter haystack so typing a
// status, project, or date narrows the list without cluttering the label.
// Default order for the blend parent pickers: newest first (you usually
// blend recent production, and each row now shows its date so the
// descending order reads naturally), with a UID-numeric tiebreak so the
// order is stable — never arbitrary when createdAt is missing or equal.
// Shared across both blend modals and their Batches/Samples groups.
function _blendParentSort(a, b) {
  const da = String(a.createdAt || ''), dbb = String(b.createdAt || '');
  if (da !== dbb) return dbb.localeCompare(da);  // newest createdAt first
  return String(b.uid || '').localeCompare(String(a.uid || ''), undefined, { numeric: true });
}

function _blendOptEnrich(e) {
  if (!e) return { meta: '', search: '' };
  const status = e.status || '';
  const date = e.preparedDate || (e.createdAt ? flLocalDay(e.createdAt) : '');
  // Project resolves through the linked formula; batch-derived samples
  // (no formulationId, just a batchId) fall back to the source batch's formula.
  let fid = e.formulationId;
  if (!fid && e.batchId) { const b = (db.batches || []).find(x => x.id === e.batchId); if (b) fid = b.formulationId; }
  let projName = '';
  if (fid) {
    const f = (db.formulations || []).find(x => x.id === fid);
    if (f && f.projectId) { const p = (db.projects || []).find(x => x.id === f.projectId); if (p) projName = p.name || ''; }
  }
  const meta = [status, date, projName].filter(Boolean).join(' · ');
  const search = [status, projName, e.uid].filter(Boolean).join(' ');
  return { meta, search };
}

function _renderBatchBlendModal() {
  // Eligible parents: any batch with computable composition
  // (actualComposition OR linked formula). Sort newest first so recent
  // production batches surface at the top of the picker.
  const eligibleBatches = (db.batches || []).filter(b => {
    if (Array.isArray(b.actualComposition) && b.actualComposition.length) return true;
    if (b.formulationId) {
      const f = db.formulations.find(x => x.id === b.formulationId);
      if (f && Array.isArray(f.composition) && f.composition.length) return true;
    }
    return false;
  }).slice().sort(_blendParentSort);

  // Mixed-entity blends (Tier 1.75): also allow sample parents in
  // batch blends. The picker shows both as separate optgroups; values
  // carry a "batch:UUID" / "sample:UUID" prefix that the row-change
  // handler parses to set the right id field.
  const eligibleSamples = (db.samples || []).filter(s => {
    if ((s.actualVariants || []).some(v => Array.isArray(v.composition) && v.composition.length)) return true;
    if (s.batchId) {
      const b = db.batches.find(x => x.id === s.batchId);
      if (b && Array.isArray(b.actualComposition) && b.actualComposition.length) return true;
    }
    if (s.formulationId) {
      const f = db.formulations.find(x => x.id === s.formulationId);
      if (f && Array.isArray(f.composition) && f.composition.length) return true;
    }
    return false;
  }).slice().sort(_blendParentSort);

  const parentOptions = (row) => {
    const currentVal = row.batchId ? `batch:${row.batchId}` : (row.sampleId ? `sample:${row.sampleId}` : '');
    const batchGrp = eligibleBatches.length
      ? `<optgroup label="Batches">${eligibleBatches.map(b => {
          const f = b.formulationId ? db.formulations.find(x => x.id === b.formulationId) : null;
          const label = `${b.uid || b.id}${f ? ' — ' + (f.name || f.uid) : b.description ? ' — ' + b.description.slice(0, 40) : ''}`;   // description: second line (Jun, 10 Dec: names were cut off); a blend has no formula, so its description names it
          const val = `batch:${b.id}`;
          const en = _blendOptEnrich(b);
          if (b.description) { en.meta = [b.description.slice(0, 60), en.meta].filter(Boolean).join(' · '); en.search = [en.search, b.description].join(' '); }
          return `<option value="${esc(val)}"${val === currentVal ? ' selected' : ''}${en.meta ? ` data-meta="${esc(en.meta)}"` : ''}${en.search ? ` data-search="${esc(en.search)}"` : ''}>${esc(label)}</option>`;
        }).join('')}</optgroup>`
      : '';
    const sampleGrp = eligibleSamples.length
      ? `<optgroup label="Samples">${eligibleSamples.map(s => {
          const label = `${s.uid || s.id}${s.name ? ' — ' + s.name : ''}`;
          const val = `sample:${s.id}`;
          const en = _blendOptEnrich(s);
          return `<option value="${esc(val)}"${val === currentVal ? ' selected' : ''}${en.meta ? ` data-meta="${esc(en.meta)}"` : ''}${en.search ? ` data-search="${esc(en.search)}"` : ''}>${esc(label)}</option>`;
        }).join('')}</optgroup>`
      : '';
    return `<option value="">— Select parent —</option>` + batchGrp + sampleGrp;
  };

  // Batches default to kg (production scale) but accept the full mass
  // unit set in case someone wants a small bench batch in g or a
  // bulk-density-aware ton-scale blend.
  // Mass + volume units. Volume units require the parent batch's
  // rolled-up density (derived from its effective composition) to
  // convert into grams for the blend math; if a parent has no
  // resolvable density, that row surfaces as unresolved.
  const MASS_UNITS = ['mg', 'g', 'kg', 'lb', 'oz', 'ton'];
  const VOL_UNITS  = ['mL', 'L', 'gal', 'pt', 'qt', 'fl_oz', 'cup', 'tbsp', 'tsp'];
  const unitOpts = (selected) =>
    `<optgroup label="Mass">${MASS_UNITS.map(u => `<option value="${u}"${u === selected ? ' selected' : ''}>${u}</option>`).join('')}</optgroup>` +
    `<optgroup label="Volume">${VOL_UNITS.map(u => `<option value="${u}"${u === selected ? ' selected' : ''}>${u}</option>`).join('')}</optgroup>`;

  const rowsHtml = _batchBlendDraftRows.map((row, idx) => `
    <tr data-blend-row="${idx}">
      <td style="padding:6px 8px">
        <select class="fl-search-select" data-search-title="Search batches & samples" onchange="_batchBlendOnRowChange(${idx},'_parent',this.value)" style="width:100%;padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:13px">
          ${parentOptions(row)}
        </select>
      </td>
      <td style="padding:6px 8px">
        <input type="number" step="0.001" min="0" value="${esc(row.amount || '')}" oninput="_batchBlendOnRowChange(${idx},'amount',this.value)" placeholder="0" style="width:100%;padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:13px;text-align:right" />
      </td>
      <td style="padding:6px 8px">
        <select class="fl-unit-select" onchange="_batchBlendOnRowChange(${idx},'unit',this.value)" style="padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:13px">
          ${unitOpts(row.unit)}
        </select>
      </td>
      <td class="fl-blend-rowshare" data-share-row="${idx}">—</td>
      <td style="padding:6px 4px;text-align:center">
        <button type="button" onclick="_batchBlendRemoveRow(${idx})" ${_batchBlendDraftRows.length <= 2 ? 'disabled' : ''} style="background:none;border:none;color:var(--danger);font-size:15px;padding:2px 6px;${_batchBlendDraftRows.length <= 2 ? 'opacity:0.4;cursor:not-allowed' : 'cursor:pointer'}" title="${_batchBlendDraftRows.length <= 2 ? 'A blend needs at least 2 parents' : 'Remove row'}"><span class="fl-cross" aria-hidden="true"></span></button>
      </td>
    </tr>
  `).join('');

  // Adding or removing a parent redraws only the rows (Jun, 10 Dec: "add another parent reloads the view from bottom":
  // the whole dialog was drawn again, back at the top, and the description, notes and equipment typed so far were lost).
  const _rowsBody = document.getElementById('batch-blend-rows-body');
  if (_rowsBody) { _rowsBody.innerHTML = rowsHtml; _batchBlendUpdatePreview(); return; }
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.2f32acc991", { defaultValue: "Blend Batches" }) : ('Blend Batches')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.363a6142df", { defaultValue: "<div style=\"font-size:13px;color:var(--text-muted);margin-bottom:10px\">Mix two or more batches or samples into a new batch. Stock was already drawn at the parents, so it isn't drawn again.</div> <div style=\"overflow:auto;border:1px solid var(--border);border-radius:6px;margin-bottom:8px\"> <table style=\"width:100%;border-collapse:collapse;font-size:13px;table-layout:fixed\"> <thead><tr style=\"background:var(--dk-subtle, #f8fafc);border-bottom:1px solid var(--border)\"> <th style=\"text-align:left;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted)\">Parent batch</th> <th style=\"text-align:right;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted);width:96px\">Amount</th> <th style=\"text-align:left;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted);width:76px\">Unit</th> <th style=\"text-align:right;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted);width:64px\">Share</th> <th style=\"width:36px\"></th> </tr></thead> <tbody id=\"batch-blend-rows-body\">{{p0}}</tbody> </table> </div> <div style=\"display:flex;justify-content:space-between;align-items:center;margin-bottom:14px\"> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"_batchBlendAddRow()\">+ Add another parent</button> <span id=\"batch-blend-total-readout\" style=\"font-size:12px;color:var(--text-muted);font-variant-numeric:tabular-nums\"></span> </div> <div id=\"batch-blend-stock-warn\" class=\"fl-blend-warn\" hidden></div> <hr class=\"section-divider\" /> <div style=\"font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);font-weight:600;margin-bottom:8px\">Derived composition preview</div> <div id=\"batch-blend-preview\" class=\"fl-blend-prevbox\">Pick batches and enter amounts to preview the blend.</div> <hr class=\"section-divider\" /> <div class=\"form-grid\"> <div class=\"form-group span-2\"> <label>Result batch description <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">(optional)</span></label> <input id=\"batch-blend-desc\" placeholder=\"e.g. Two-phase emulsion combine, Run 2026-05-29\" maxlength=\"240\" /> </div> <div class=\"form-group\"> <label>Prepared date / time{{p1}}</label> <div style=\"display:flex;gap:6px\"> <input id=\"batch-blend-date\" type=\"date\" value=\"{{p2}}\" style=\"flex:1;min-width:0\" /> <input id=\"batch-blend-time\" type=\"time\" style=\"width:9.5em;flex:0 0 auto\" title=\"Optional time of day (local). Stored with your current UTC offset.\" /> </div> </div> <div class=\"form-group\"> <label>Prepared by</label> <input id=\"batch-blend-by\" value=\"{{p3}}\" placeholder=\"Name\" data-fl-person=\"batches.preparedBy samples.preparedBy testResults.performedBy\" /> </div> <div class=\"form-group\"> <label>Process</label> <input id=\"batch-blend-process\" list=\"batch-blend-process-list\" placeholder=\"e.g. Blended @ 60 rpm, 10 min\" maxlength=\"120\" />{{p4}} </div> <div class=\"form-group\"> <label>Status</label> {{p5}} </div> <div class=\"form-group span-2\"> <label>Equipment Used <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">(add as many as needed)</span></label> <button type=\"button\" class=\"eq-pick-trigger btn btn-secondary btn-sm\" style=\"margin-bottom:6px\" onclick=\"eqOpenPicker(this,'batch-blend-eq-chips',_stepEquipmentChipHtml)\" title=\"Pick from your Equipment library — links each record\"><span class=\"fl-gear\" aria-hidden=\"true\"></span> Add equipment…</button> <div id=\"batch-blend-eq-chips\" style=\"display:flex;flex-wrap:wrap;gap:6px;min-height:24px\"></div> </div> <div class=\"form-group span-2\"> <label>Notes</label> <textarea id=\"batch-blend-notes\" placeholder=\"e.g. Combined 5 kg of oil phase batch + 5 kg of water phase batch during emulsification step.\"></textarea> </div> </div>", p0: rowsHtml, p1: flDateQuickHtml('batch-blend-date', { now: 'batch-blend-time' }), p2: flTodayIso(), p3: esc(flMyName()), p4: typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('batch-blend-process-list', 'batches.process') : '', p5: otherSelectHtml('batch-blend-status', ['Planned','In Progress','Completed','Failed','Cancelled'], 'Completed') }) : (`
    <div style="font-size:13px;color:var(--text-muted);margin-bottom:10px">Mix two or more batches or samples into a new batch. Stock was already drawn at the parents, so it isn't drawn again.</div>

    <div style="overflow:auto;border:1px solid var(--border);border-radius:6px;margin-bottom:8px">
      <table style="width:100%;border-collapse:collapse;font-size:13px;table-layout:fixed">
        <thead><tr style="background:var(--dk-subtle, #f8fafc);border-bottom:1px solid var(--border)">
          <th style="text-align:left;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted)">Parent batch</th>
          <th style="text-align:right;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted);width:96px">Amount</th>
          <th style="text-align:left;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted);width:76px">Unit</th>
          <th style="text-align:right;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted);width:64px">Share</th>
          <th style="width:36px"></th>
        </tr></thead>
        <tbody id="batch-blend-rows-body">${rowsHtml}</tbody>
      </table>
    </div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
      <button type="button" class="btn btn-secondary btn-sm" onclick="_batchBlendAddRow()">+ Add another parent</button>
      <span id="batch-blend-total-readout" style="font-size:12px;color:var(--text-muted);font-variant-numeric:tabular-nums"></span>
    </div>
    <div id="batch-blend-stock-warn" class="fl-blend-warn" hidden></div>

    <hr class="section-divider" />
    <div style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);font-weight:600;margin-bottom:8px">Derived composition preview</div>
    <div id="batch-blend-preview" class="fl-blend-prevbox">Pick batches and enter amounts to preview the blend.</div>

    <hr class="section-divider" />
    <div class="form-grid">
      <div class="form-group span-2">
        <label>Result batch description <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(optional)</span></label>
        <input id="batch-blend-desc" placeholder="e.g. Two-phase emulsion combine, Run 2026-05-29" maxlength="240" />
      </div>
      <div class="form-group">
        <label>Prepared date / time${flDateQuickHtml('batch-blend-date', { now: 'batch-blend-time' })}</label>
        <div style="display:flex;gap:6px">
          <input id="batch-blend-date" type="date" value="${flTodayIso()}" style="flex:1;min-width:0" />
          <input id="batch-blend-time" type="time" style="width:9.5em;flex:0 0 auto" title="Optional time of day (local). Stored with your current UTC offset." />
        </div>
      </div>
      <div class="form-group">
        <label>Prepared by</label>
        <input id="batch-blend-by" value="${esc(flMyName())}" placeholder="Name" data-fl-person="batches.preparedBy samples.preparedBy testResults.performedBy" />
      </div>
      <div class="form-group">
        <label>Process</label>
        <input id="batch-blend-process" list="batch-blend-process-list" placeholder="e.g. Blended @ 60 rpm, 10 min" maxlength="120" />${typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('batch-blend-process-list', 'batches.process') : ''}
      </div>
      <div class="form-group">
        <label>Status</label>
        ${otherSelectHtml('batch-blend-status', ['Planned','In Progress','Completed','Failed','Cancelled'], 'Completed')}
      </div>
      <div class="form-group span-2">
        <label>Equipment Used <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(add as many as needed)</span></label>
        <button type="button" class="eq-pick-trigger btn btn-secondary btn-sm" style="margin-bottom:6px" onclick="eqOpenPicker(this,'batch-blend-eq-chips',_stepEquipmentChipHtml)" title="Pick from your Equipment library — links each record"><span class="fl-gear" aria-hidden="true"></span> Add equipment…</button>
        <div id="batch-blend-eq-chips" style="display:flex;flex-wrap:wrap;gap:6px;min-height:24px"></div>
      </div>
      <div class="form-group span-2">
        <label>Notes</label>
        <textarea id="batch-blend-notes" placeholder="e.g. Combined 5 kg of oil phase batch + 5 kg of water phase batch during emulsification step."></textarea>
      </div>
    </div>
  `)), () => {
    const blendResult = _computeBatchBlendComposition(_batchBlendDraftRows);
    if (!blendResult.ok) { flRefuse(blendResult.reason); return false; }

    const _time = document.getElementById('batch-blend-time')?.value || '';
    // Multi-select equipment: the chip row is the source of truth; keep the
    // legacy single fields synced to the first entry for back-compat.
    const _eqList = (typeof _readEquipmentChips === 'function') ? _readEquipmentChips('batch-blend-eq-chips') : [];
    const data = {
      description: (document.getElementById('batch-blend-desc')?.value || '').trim(),
      formulationId: '',  // parents of different formulas: "Register as Formula" on the card
      ...(typeof flBlendFormulaOf === 'function' ? flBlendFormulaOf(_batchBlendDraftRows.filter(r => parseFloat(r.amount) > 0)) : null),   // all one formula: still that product
      preparedDate: document.getElementById('batch-blend-date')?.value || '',
      preparedTime: _time,
      tzOffset: _time && typeof _eventTzOffset === 'function' ? _eventTzOffset() : '',
      preparedBy: document.getElementById('batch-blend-by')?.value || '',
      process: (document.getElementById('batch-blend-process')?.value || '').trim() || null,
      status: getSelectOrOther('batch-blend-status'),
      equipmentUsedList: _eqList,
      equipmentUsed: _eqList[0]?.name || '',
      equipmentUsedId: _eqList[0]?.equipmentId || '',
      notes: document.getElementById('batch-blend-notes')?.value || '',
      targetQuantity: blendResult.totalAmt,
      unit: blendResult.totalUnit,
      // sourceBlend lineage — additive field, safely ignored by readers
      // that don't look for it. Same shape as sample.sourceBlend.
      sourceBlend: _batchBlendDraftRows
        .filter(r => (r.batchId || r.sampleId) && Number.isFinite(parseFloat(r.amount)) && parseFloat(r.amount) > 0)
        .map(r => r.batchId
          ? { batchId: r.batchId, amount: parseFloat(r.amount), unit: r.unit }
          : { sampleId: r.sampleId, amount: parseFloat(r.amount), unit: r.unit }),
      // Pre-populate the as-prepared composition with the derived blend
      // leaves. Downstream cost / properties / consumption rollups work
      // on this without needing a registered formula.
      actualComposition: blendResult.composition,
    };
    // CRITICAL: bypass the standard batch consumption flow. createBatch
    // direct doesn't open the confirm modal (that flow only fires from
    // openBatchModal's save callback), so the parent batches' already-
    // deducted raw materials aren't double-counted.
    const created = createBatch(data);
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.34cc202ff3", { defaultValue: "Blend batch created: {{p0}}", p0: created.uid }) : (`Blend batch created: ${created.uid}`)));
    _batchBlendDraftRows = [];
    navigate('batch-detail', created.id);   // open the new blend batch, not the overview list
  });
  requestAnimationFrame(() => _batchBlendUpdatePreview());
}

function _batchBlendOnRowChange(idx, field, value) {
  if (!_batchBlendDraftRows[idx]) return;
  // _parent is the meta-field for the unified picker; parse the prefix
  // and write to batchId or sampleId.
  if (field === '_parent') {
    if (value && value.startsWith('batch:')) {
      _batchBlendDraftRows[idx].batchId = value.slice(6);
      _batchBlendDraftRows[idx].sampleId = '';
    } else if (value && value.startsWith('sample:')) {
      _batchBlendDraftRows[idx].sampleId = value.slice(7);
      _batchBlendDraftRows[idx].batchId = '';
    } else {
      _batchBlendDraftRows[idx].batchId = '';
      _batchBlendDraftRows[idx].sampleId = '';
    }
  } else {
    _batchBlendDraftRows[idx][field] = value;
  }
  _batchBlendUpdatePreview();
}

function _batchBlendAddRow() {
  _batchBlendDraftRows.push({ batchId: '', sampleId: '', amount: '', unit: _batchBlendDraftRows[0]?.unit || 'kg' });
  // _batchBlendDraftRows[0] already has both id fields from the
  // openBlendBatchesModal initializer; this push mirrors that schema.
  _renderBatchBlendModal();
}

function _batchBlendRemoveRow(idx) {
  if (_batchBlendDraftRows.length <= 2) return;
  _batchBlendDraftRows.splice(idx, 1);
  _renderBatchBlendModal();
}

// Composition derivation for a batch blend. Same math as the sample
// version (weighted by parent mass / total mass, then flattened via
// _flattenComposition), with a batch-specific effective-composition
// lookup: actualComposition first, fall back to linked formula.
// Returns { ok, composition, totalAmt, totalUnit, parentCount,
// unresolvedParents } for the preview; the save path uses ok + the
// computed composition.
function _computeBatchBlendComposition(rows) {
  // Same validation shape as _computeBlendComposition in samples.js —
  // distinguish "row has a parent picked but an invalid amount typed"
  // from "row is empty / hasn't been filled in yet". Silent filter
  // would let a typo (negative, NaN, blank-text) corrupt the blend
  // count; explicit per-row error tells the user what to fix.
  const withParent = (rows || []).map((r, idx) => ({ r, idx })).filter(({ r }) => r.batchId || r.sampleId);
  for (const { r, idx } of withParent) {
    const raw = (r.amount === undefined || r.amount === null) ? '' : String(r.amount).trim();
    if (!raw) continue;
    const v = parseFloat(raw);
    if (!Number.isFinite(v) || v <= 0) {
      return { ok: false, reason: `Row ${idx + 1}: amount "${raw}" isn't a positive number. Fix the amount or remove the row before blending.` };
    }
  }
  const validRows = withParent.map(({ r }) => r).filter(r => Number.isFinite(parseFloat(r.amount)) && parseFloat(r.amount) > 0);
  if (validRows.length < 2) return { ok: false, reason: 'Pick at least 2 parents and enter amounts.' };

  const MASS_TO_G = { mg: 0.001, g: 1, kg: 1000, lb: 453.59237, oz: 28.3495, ton: 1e6 };
  const _VOL_TO_L = (typeof VOL_TO_L !== 'undefined') ? VOL_TO_L : {
    mL: 0.001, L: 1, gal: 3.78541, pt: 0.473176, qt: 0.946353,
    fl_oz: 0.0295735, cup: 0.24, tbsp: 0.0147868, tsp: 0.00492892,
  };

  // First pass: resolve each parent's effective composition. Branches
  // on row.batchId vs row.sampleId so a single blend can mix both
  // entity types. Batch lookup: actualComposition > linked formula.
  // Sample lookup: canonical variant > batch.actualComposition >
  // linked formula.
  const parentInfo = validRows.map(row => {
    if (row.batchId) {
      const batch = db.batches.find(b => b.id === row.batchId);
      if (!batch) return { row, error: 'batch missing', uid: row.batchId, kind: 'batch' };
      let effComposition = null;
      if (Array.isArray(batch.actualComposition) && batch.actualComposition.length) {
        effComposition = batch.actualComposition;
      } else if (batch.formulationId) {
        const f = db.formulations.find(g => g.id === batch.formulationId);
        if (f && Array.isArray(f.composition) && f.composition.length) effComposition = f.composition;
      }
      if (!effComposition) return { row, error: 'no composition data', uid: batch.uid || batch.id, kind: 'batch' };
      return { row, entity: batch, effComposition, uid: batch.uid || batch.id, kind: 'batch' };
    }
    // Sample parent
    const sample = db.samples.find(s => s.id === row.sampleId);
    if (!sample) return { row, error: 'sample missing', uid: row.sampleId, kind: 'sample' };
    let effComposition = null;
    const canonicalVar = (sample.actualVariants || []).find(v => v.isCanonical && Array.isArray(v.composition) && v.composition.length);
    if (canonicalVar) effComposition = canonicalVar.composition;
    if (!effComposition && sample.batchId) {
      const batch = db.batches.find(b => b.id === sample.batchId);
      if (batch && Array.isArray(batch.actualComposition) && batch.actualComposition.length) {
        effComposition = batch.actualComposition;
      }
    }
    if (!effComposition && sample.formulationId) {
      const f = db.formulations.find(g => g.id === sample.formulationId);
      if (f && Array.isArray(f.composition) && f.composition.length) effComposition = f.composition;
    }
    if (!effComposition) return { row, error: 'no composition data', uid: sample.uid || sample.id, kind: 'sample' };
    return { row, entity: sample, effComposition, uid: sample.uid || sample.id, kind: 'sample' };
  });

  // Second pass: amount → grams. Mass units convert directly; volume
  // units use the parent's rolled-up density.
  const totalsGrams = parentInfo.map(p => {
    if (p.error) return null;
    const massFactor = MASS_TO_G[p.row.unit];
    if (massFactor != null) return parseFloat(p.row.amount) * massFactor;
    const volFactor = _VOL_TO_L[p.row.unit];
    if (volFactor != null) {
      const synth = { id: p.entity.id, composition: p.effComposition };
      const density = (typeof _rolledUpDensity === 'function') ? _rolledUpDensity(synth) : null;
      if (!density) {
        p.error = `volume unit ${p.row.unit} needs density — one or more leaves missing density`;
        return null;
      }
      return parseFloat(p.row.amount) * volFactor * density * 1000;
    }
    p.error = `unsupported unit ${p.row.unit}`;
    return null;
  });

  const unresolvedParents = parentInfo.filter(p => p.error).map(p => ({
    batchUid: p.kind === 'sample' ? `(sample) ${p.uid}` : p.uid,
    reason: p.error
  }));
  const totalGrams = totalsGrams.reduce((a, b) => a + (b || 0), 0);
  if (totalGrams <= 0) return { ok: false, reason: 'Could not compute total blend mass — every parent has an error.' };

  // Third pass: flatten each contributing parent's composition and
  // accumulate leaf weights weighted by parent_mass / total_mass.
  const leafMap = new Map();
  parentInfo.forEach((p, i) => {
    if (p.error) return;
    const synth = { id: p.entity.id, composition: p.effComposition };
    const flat = (typeof _flattenComposition === 'function') ? _flattenComposition(synth) : { rows: [] };
    const parentFraction = totalsGrams[i] / totalGrams;
    flat.rows.forEach(leaf => {
      if (!leaf.ingredientId) return;
      const w = (typeof leaf._weight === 'number' && isFinite(leaf._weight)) ? leaf._weight : 0;
      const contrib = w * parentFraction;
      if (contrib <= 0) return;
      const cur = leafMap.get(leaf.ingredientId) || { weight: 0, sources: [] };
      cur.weight += contrib;
      cur.sources.push({ batchUid: p.uid, contrib });
      leafMap.set(leaf.ingredientId, cur);
    });
  });

  const composition = [];
  for (const [ingId, info] of leafMap) {
    composition.push({ ingredientId: ingId, amount: +(info.weight * 100).toFixed(4), unit: 'wt%' });
  }
  composition.sort((a, b) => b.amount - a.amount);

  const sameUnit = validRows.every(r => r.unit === validRows[0].unit);
  let totalAmt, totalUnit;
  if (sameUnit) {
    totalAmt = +validRows.reduce((s, r) => s + parseFloat(r.amount), 0).toFixed(4);
    totalUnit = validRows[0].unit;
  } else {
    totalAmt = +(totalGrams / 1000).toFixed(4);
    totalUnit = 'kg';
  }

  return { ok: true, composition, totalAmt, totalUnit, parentCount: validRows.length, unresolvedParents };
}

function _batchBlendUpdatePreview() {
  const previewEl = document.getElementById('batch-blend-preview');
  const totalReadoutEl = document.getElementById('batch-blend-total-readout');
  if (!previewEl) return;
  _flBlendStockWarn(_batchBlendDraftRows, 'batch-blend-stock-warn');
  _flBlendRowShares(_batchBlendDraftRows, 'batch-blend-rows-body');
  const result = _computeBatchBlendComposition(_batchBlendDraftRows);
  if (totalReadoutEl) {
    if (result.ok) {
      totalReadoutEl.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.52ba8771a1", { defaultValue: "Total: <strong>{{p0}} {{p1}}</strong> · {{p2}} parent{{p3}}", p0: result.totalAmt, p1: esc(result.totalUnit), p2: result.parentCount, p3: result.parentCount === 1 ? '' : 's' }) : (`Total: <strong>${result.totalAmt} ${esc(result.totalUnit)}</strong> · ${result.parentCount} parent${result.parentCount === 1 ? '' : 's'}`));
    } else {
      totalReadoutEl.innerHTML = '';
    }
  }
  if (!result.ok) {
    previewEl.innerHTML = `<span style="color:var(--text-muted)">${esc(result.reason)}</span>`;
    return;
  }
  const warning = result.unresolvedParents.length
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.e330d54d5b", { defaultValue: "<div style=\"margin-bottom:8px;padding:6px 10px;background:var(--dk-yellow-bg2, #fef9c3);border:1px solid var(--dk-amber-line, #fde68a);border-radius:5px;font-size:12px;color:var(--dk-amber-fg, #78350f)\"> {{p0}} parent{{p1}} contributed nothing to the blend: {{p2}} </div>", p0: result.unresolvedParents.length, p1: result.unresolvedParents.length === 1 ? '' : 's', p2: result.unresolvedParents.map(p => `<strong>${esc(p.batchUid)}</strong> (${p.reason})`).join(', ') }) : (`<div style="margin-bottom:8px;padding:6px 10px;background:var(--dk-yellow-bg2, #fef9c3);border:1px solid var(--dk-amber-line, #fde68a);border-radius:5px;font-size:12px;color:var(--dk-amber-fg, #78350f)">
        ${result.unresolvedParents.length} parent${result.unresolvedParents.length === 1 ? '' : 's'} contributed nothing to the blend: ${result.unresolvedParents.map(p => `<strong>${esc(p.batchUid)}</strong> (${p.reason})`).join(', ')}
      </div>`))
    : '';
  if (!result.composition.length) {
    previewEl.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.html.template.77959238c7", { defaultValue: "{{p0}}<span style=\"color:var(--text-muted)\">No ingredient leaves resolved across the selected parents.</span>", p0: warning }) : (warning + `<span style="color:var(--text-muted)">No ingredient leaves resolved across the selected parents.</span>`));
    return;
  }
  previewEl.innerHTML = warning + flBlendPreviewHtml(result.composition);
}

// Lineage card for the result of a blend — listed below the existing
// _batchLineageCardHtml (parent/derived chain) so the user sees both
// types of relationship: the linear parent → derived chain on top,
// the multi-parent blend lineage below. Either or both may be empty.
function batchBlendLineageCardHtml(batch) {
  if (!batch || !Array.isArray(batch.sourceBlend) || !batch.sourceBlend.length) return '';
  // Tier 2 button: "Register as Formula" — mirrors the sample variant.
  let regBtn = '';
  if (batch.formulationId) {
    const f = db.formulations.find(g => g.id === batch.formulationId);
    if (f) {
      regBtn = `<button class="btn btn-secondary btn-sm" onclick="navigate('formulation-detail','${f.id}')">→ View formula (${esc(f.uid || f.name)})</button>`;
    }
  } else {
    // Saved before a blend of one formula kept it (round 14): one click gives it back.
    const same = typeof flBlendFormulaOf === 'function' ? flBlendFormulaOf(batch.sourceBlend) : null;
    const sf = same && db.formulations.find(g => g.id === same.formulationId);
    regBtn = sf
      ? `<button class="btn btn-primary btn-sm" onclick="flBlendUseParentFormula('${escJsAttr(batch.id)}')">Use the parents’ formula</button>`
      : `<button class="btn btn-primary btn-sm" onclick="openRegisterBlendBatchAsFormulaModal('${batch.id}')">+ Register as Formula</button>`;
  }
  return `<div class="card" style="margin-bottom:16px">
    <div class="card-header">
      <h2 style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap">
        <span>Source blend</span>
        <span class="fl-blend-sum">${batch.sourceBlend.length} parent${batch.sourceBlend.length === 1 ? '' : 's'} mixed into this batch · raw materials were drawn at the parents</span>
      </h2>
      ${regBtn}
    </div>
    ${flBlendTableHtml(_flBlendSourceRows(batch.sourceBlend), { total: true })}
  </div>`;
}

function flBlendUseParentFormula(batchId) {
  const b = db.batches.find(x => x.id === batchId);
  const same = b && typeof flBlendFormulaOf === 'function' ? flBlendFormulaOf(b.sourceBlend) : null;
  if (!same || !updateBatch(batchId, same)) return;
  if (typeof flLinkBlendToFormula === 'function') flLinkBlendToFormula('batch', batchId, same.formulationId);
  renderBatchDetail(batchId);
}
// ============================================================
// BLEND TIER 2 — Register batch blend as Formula
// ============================================================
// Shared composition builder for "register blend as formula" — called
// by both the manual modal and the AI register_blend_as_formula action
// so the math stays identical across both paths. mode:
//   'snapshot' — flatten the batch's actualComposition leaves; the new
//                 formula stands alone (later parent edits don't propagate).
//   'preserve' — reference each parent as a sub-formula at the computed
//                 blend ratio; requires EVERY parent (batch or sample) to
//                 have a linked formula, else returns ok:false.
// Returns { ok, composition, reason }.
// When snapshotting a blend batch to a formula, the derived blend rows are
// wt% but a hand-added "spike" (via Add material) is usually an absolute
// amount (e.g. 10 g). Mixing the two bases makes the % total meaningless
// and blocks clean scaling to new batches. Convert every row to a single
// wt% basis using the batch's total mass as the reference:
//   • wt% rows        → grams = (pct/100) × blend reference mass
//   • absolute mass   → grams directly
//   • absolute volume → grams via the ingredient's / sub-formula's density
// then renormalize all rows to wt%. Returns null (caller keeps the raw
// snapshot) when the basis is already uniform, or when the reference mass
// or a density can't be resolved — the formula card's mixed-basis banner
// then guides the user to fix it by hand. Only meaningful for a blend
// batch, where the % rows are fractions of targetQuantity (the blend total
// at creation) and absolute rows sit additively on top.
function _normalizeBlendSnapshotToWtPct(batch, leaves) {
  const MASS_TO_G = { mg: 0.001, g: 1, kg: 1000, lb: 453.59237, oz: 28.3495, ton: 1e6 };
  const _VOL = (typeof VOL_TO_L !== 'undefined') ? VOL_TO_L : null;
  const _canon = (map, u) => {
    if (!map) return null;
    const raw = String(u || '').trim();
    if (map[raw] != null) return raw;
    const l = raw.toLowerCase();
    for (const k of Object.keys(map)) if (k.toLowerCase() === l) return k;
    return null;
  };
  const kindOf = (u) => {
    const l = String(u || 'wt%').trim().toLowerCase();
    if (l.startsWith('wt') || l === '%') return 'pct';
    if (_canon(MASS_TO_G, u)) return 'mass';
    if (_canon(_VOL, u)) return 'vol';
    return 'other';   // vol% / count / length / unknown → can't safely normalize
  };
  const kinds = leaves.map(c => kindOf(c.unit));
  const hasPct = kinds.includes('pct');
  const hasAbs = kinds.some(k => k === 'mass' || k === 'vol');
  if (!(hasPct && hasAbs)) return null;          // already single-basis
  if (kinds.includes('other')) return null;      // a row we can't convert

  // Reference mass the wt% rows are fractions of = the blend total at
  // creation (targetQuantity), converted to grams.
  const tq = parseFloat(batch.targetQuantity);
  let blendRefG = null;
  if (isFinite(tq) && tq > 0) {
    const cm = _canon(MASS_TO_G, batch.unit);
    if (cm) blendRefG = tq * MASS_TO_G[cm];
    else {
      const cv = _canon(_VOL, batch.unit);
      if (cv) {
        const d = (typeof _rolledUpDensity === 'function') ? _rolledUpDensity({ id: batch.id, composition: leaves }) : null;
        if (d) blendRefG = tq * _VOL[cv] * d * 1000;
      }
    }
  }
  if (!blendRefG) return null;

  const grams = leaves.map((c, i) => {
    const amt = parseFloat(c.amount);
    if (!isFinite(amt) || amt < 0) return null;
    if (kinds[i] === 'pct')  return (amt / 100) * blendRefG;
    if (kinds[i] === 'mass') return amt * MASS_TO_G[_canon(MASS_TO_G, c.unit)];
    if (kinds[i] === 'vol') {
      const ing = c.ingredientId ? db.ingredients.find(x => x.id === c.ingredientId) : null;
      const sf  = c.formulationId ? db.formulations.find(x => x.id === c.formulationId) : null;
      const d = ing ? _densityToKgPerL(ing.density, ing.densityUnit)
              : (sf && typeof _rolledUpDensity === 'function' ? _rolledUpDensity(sf) : null);
      if (!d) return null;
      return amt * _VOL[_canon(_VOL, c.unit)] * d * 1000;
    }
    return null;
  });
  if (grams.some(g => g == null)) return null;   // a row couldn't resolve — keep raw
  const total = grams.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return null;

  return leaves.map((c, i) => {
    const keep = JSON.parse(JSON.stringify(c));
    // Strip batch-only bookkeeping — this is a formula recipe now.
    delete keep._stockMovementId; delete keep._stockMovementIds; delete keep._consumedStock;
    delete keep.rework; delete keep._reworkLedgerId;   // L4: a batch's rework record, not part of a recipe
    delete keep.devReason; delete keep.devNote;
    keep.amount = +(((grams[i] / total) * 100).toFixed(4));
    keep.unit = 'wt%';
    return keep;
  });
}

function _buildBlendFormulaComposition(batch, mode) {
  if (!batch || !Array.isArray(batch.sourceBlend) || !batch.sourceBlend.length) {
    return { ok: false, reason: 'This batch has no blend lineage.' };
  }
  const _lookupParent = (r) => r.sampleId
    ? db.samples.find(s => s.id === r.sampleId)
    : db.batches.find(b => b.id === r.batchId);

  if (mode === 'preserve') {
    const parentsWithoutFormula = batch.sourceBlend.filter(r => {
      const p = _lookupParent(r);
      return !p || !p.formulationId;
    });
    if (parentsWithoutFormula.length) {
      return { ok: false, reason: `Preserve-structure needs every parent to have a linked formula — ${parentsWithoutFormula.length} do not. Use snapshot mode instead.` };
    }
    // Handles mass + volume units and mixed-entity parents (batch +
    // sample). Volume unit conversion uses each parent's rolled-up
    // density on its effective composition.
    const MASS_TO_G = { mg: 0.001, g: 1, kg: 1000, lb: 453.59237, oz: 28.3495, ton: 1e6 };
    const _VOL_TO_L = (typeof VOL_TO_L !== 'undefined') ? VOL_TO_L : {
      mL: 0.001, L: 1, gal: 3.78541, pt: 0.473176, qt: 0.946353,
      fl_oz: 0.0295735, cup: 0.24, tbsp: 0.0147868, tsp: 0.00492892,
    };
    const _effComp = (parent) => {
      if (parent.actualComposition && parent.actualComposition.length) return parent.actualComposition;
      if (parent.actualVariants) {
        const v = parent.actualVariants.find(v => v.isCanonical && Array.isArray(v.composition) && v.composition.length);
        if (v) return v.composition;
      }
      if (parent.formulationId) {
        const f = db.formulations.find(g => g.id === parent.formulationId);
        if (f && Array.isArray(f.composition) && f.composition.length) return f.composition;
      }
      return null;
    };
    const _rowGrams = (r, parent) => {
      if (MASS_TO_G[r.unit] != null) return (parseFloat(r.amount) || 0) * MASS_TO_G[r.unit];
      if (_VOL_TO_L[r.unit] != null) {
        const ec = _effComp(parent);
        if (!ec) return null;
        const d = (typeof _rolledUpDensity === 'function') ? _rolledUpDensity({ id: parent.id, composition: ec }) : null;
        if (!d) return null;
        return (parseFloat(r.amount) || 0) * _VOL_TO_L[r.unit] * d * 1000;
      }
      return null;
    };
    const perRow = batch.sourceBlend.map(r => {
      const parent = _lookupParent(r);
      const grams = parent ? _rowGrams(r, parent) : null;
      return { r, parent, grams };
    });
    const totalGrams = perRow.reduce((acc, x) => acc + (x.grams || 0), 0);
    if (totalGrams <= 0) return { ok: false, reason: 'Could not compute blend ratios — check parent units / densities.' };
    const composition = perRow.map(x => ({
      formulationId: x.parent ? x.parent.formulationId : '',
      amount: +(((x.grams || 0) / totalGrams) * 100).toFixed(4),
      unit: 'wt%',
      role: '',
    }));
    return { ok: true, composition };
  }

  // snapshot (default)
  const leaves = batch.actualComposition || [];
  if (!leaves.length) return { ok: false, reason: 'No actualComposition to snapshot.' };
  // If the batch mixes wt% blend rows with an absolute-unit spike, put the
  // whole recipe on one wt% basis so the registered formula is closed and
  // scalable. Falls back to a raw copy when already single-basis or the
  // total mass can't be resolved.
  const normalized = _normalizeBlendSnapshotToWtPct(batch, leaves);
  return { ok: true, composition: normalized || JSON.parse(JSON.stringify(leaves)) };
}

// Mirror of the sample-side openRegisterBlendAsFormulaModal. Same two
// modes (preserve structure / snapshot to leaves), same auto-link of
// the new formula's id back to the source batch's formulationId field.
function openRegisterBlendBatchAsFormulaModal(batchId) {
  const batch = getBatch(batchId);
  if (!batch) return;
  if (!Array.isArray(batch.sourceBlend) || !batch.sourceBlend.length) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.d57ca44c5b", { defaultValue: "This batch has no blend lineage." }) : ('This batch has no blend lineage.')));
    return;
  }
  // Eligibility check for "Preserve structure" — branch per row kind
  // so mixed-entity blends (batch + sample parents) check the right
  // collection.
  const _lookupParent = (r) => r.sampleId
    ? db.samples.find(s => s.id === r.sampleId)
    : db.batches.find(b => b.id === r.batchId);
  const parentsWithoutFormula = batch.sourceBlend.filter(r => {
    const p = _lookupParent(r);
    return !p || !p.formulationId;
  });
  const canPreserveStructure = parentsWithoutFormula.length === 0;
  const defaultName = batch.description
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.23345e1810", { defaultValue: "Blend formula — {{p0}}", p0: batch.description.slice(0, 60) }) : (`Blend formula — ${batch.description.slice(0, 60)}`))
    : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.ui.var.d6eee3d657", { defaultValue: "Blend formula from {{p0}}", p0: batch.uid || batch.id }) : (`Blend formula from ${batch.uid || batch.id}`));
  const projectOptions = flSortByLabel(db.projects || [], 'name').map(p =>
    `<option value="${p.id}">${esc(flProjOptionLabel(p))}</option>`).join('');

  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.1019327920", { defaultValue: "Register Blend as Formula" }) : ('Register Blend as Formula')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.b82a96e926", { defaultValue: "<div style=\"font-size:13px;color:var(--text);margin-bottom:12px;line-height:1.5\"> Save this blend's recipe as a new formula, so later batches can be made from it. The batch and its samples link to it. </div> <div style=\"margin-bottom:14px;padding:9px 12px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:6px;font-size:12px;color:var(--dk-blue-fg, #1e40af);line-height:1.5\"> The new formula opens next: add a catalyst, colorant or carrier with <strong>+ Add Row</strong> in <strong>Composition</strong>. </div> <div class=\"form-grid\"> <div class=\"form-group span-2\"> <label>Formula name *</label> <input id=\"reg-bbl-name\" value=\"{{p0}}\" maxlength=\"200\" /> </div> <div class=\"form-group span-2\"> <label>Project <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">(optional)</span></label> <select id=\"reg-bbl-project\"> <option value=\"\">— No Project —</option> {{p1}} </select> </div> </div> <hr class=\"section-divider\" /> <div style=\"font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);font-weight:600;margin-bottom:8px\">Registration mode</div> <div style=\"display:flex;flex-direction:column;gap:8px;margin-bottom:8px\"> <label class=\"fl-opt-card\" style=\"display:flex;gap:10px;cursor:{{p2}};padding:10px 14px;border:1.5px solid var(--border);border-radius:8px;opacity:{{p3}}\"> <input type=\"radio\" name=\"reg-bbl-mode\" value=\"preserve\" {{p4}} style=\"width:14px;height:14px;padding:0;margin-top:3px;flex:0 0 auto\" /> <div style=\"flex:1\"> <div style=\"font-weight:600;font-size:13px\">Preserve structure</div> <div style=\"font-size:12px;color:var(--text-muted);line-height:1.5;margin-top:3px\">The parents' formulas become sub-formulas at the blend ratio. Later edits to them carry through to cost and properties.</div> {{p5}} </div> </label> <label class=\"fl-opt-card\" style=\"display:flex;gap:10px;cursor:pointer;padding:10px 14px;border:1.5px solid var(--primary);border-radius:8px;background:var(--dk-blue-bg, #eff6ff)\"> <input type=\"radio\" name=\"reg-bbl-mode\" value=\"snapshot\" checked style=\"width:14px;height:14px;padding:0;margin-top:3px;flex:0 0 auto\" /> <div style=\"flex:1\"> <div style=\"font-weight:600;font-size:13px\">Snapshot to leaves <span style=\"font-weight:400;color:var(--text-muted);font-size:11px\">(recommended)</span></div> <div style=\"font-size:12px;color:var(--text-muted);line-height:1.5;margin-top:3px\">One ingredient list, as this batch was made. It stands alone: later edits to the parents don't change it.</div> </div> </label> </div>", p0: esc(defaultName), p1: projectOptions, p2: canPreserveStructure ? 'pointer' : 'not-allowed', p3: canPreserveStructure ? '1' : '0.5', p4: canPreserveStructure ? '' : 'disabled', p5: canPreserveStructure ? '' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.b2e5eb1ff8", { defaultValue: "<div style=\"font-size:11px;color:var(--dk-amber-fg, #b45309);margin-top:5px\">Unavailable — {{p0}} parent{{p1}} ha{{p2}} no linked formula.</div>", p0: parentsWithoutFormula.length, p1: parentsWithoutFormula.length === 1 ? '' : 's', p2: parentsWithoutFormula.length === 1 ? 's' : 've' }) : (`<div style="font-size:11px;color:var(--dk-amber-fg, #b45309);margin-top:5px">Unavailable — ${parentsWithoutFormula.length} parent${parentsWithoutFormula.length === 1 ? '' : 's'} ha${parentsWithoutFormula.length === 1 ? 's' : 've'} no linked formula.</div>`)) }) : (`
    <div style="font-size:13px;color:var(--text);margin-bottom:12px;line-height:1.5">
      Save this blend's recipe as a new formula, so later batches can be made from it. The batch and its samples link to it.
    </div>
    <div style="margin-bottom:14px;padding:9px 12px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:6px;font-size:12px;color:var(--dk-blue-fg, #1e40af);line-height:1.5">
      The new formula opens next: add a catalyst, colorant or carrier with <strong>+ Add Row</strong> in <strong>Composition</strong>.
    </div>
    <div class="form-grid">
      <div class="form-group span-2">
        <label>Formula name *</label>
        <input id="reg-bbl-name" value="${esc(defaultName)}" maxlength="200" />
      </div>
      <div class="form-group span-2">
        <label>Project <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(optional)</span></label>
        <select id="reg-bbl-project">
          <option value="">— No Project —</option>
          ${projectOptions}
        </select>
      </div>
    </div>
    <hr class="section-divider" />
    <div style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);font-weight:600;margin-bottom:8px">Registration mode</div>
    <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:8px">
      <label class="fl-opt-card" style="display:flex;gap:10px;cursor:${canPreserveStructure ? 'pointer' : 'not-allowed'};padding:10px 14px;border:1.5px solid var(--border);border-radius:8px;opacity:${canPreserveStructure ? '1' : '0.5'}">
        <input type="radio" name="reg-bbl-mode" value="preserve" ${canPreserveStructure ? '' : 'disabled'} style="width:14px;height:14px;padding:0;margin-top:3px;flex:0 0 auto" />
        <div style="flex:1">
          <div style="font-weight:600;font-size:13px">Preserve structure</div>
          <div style="font-size:12px;color:var(--text-muted);line-height:1.5;margin-top:3px">The parents' formulas become sub-formulas at the blend ratio. Later edits to them carry through to cost and properties.</div>
          ${canPreserveStructure ? '' : `<div style="font-size:11px;color:var(--dk-amber-fg, #b45309);margin-top:5px">Unavailable — ${parentsWithoutFormula.length} parent${parentsWithoutFormula.length === 1 ? '' : 's'} ha${parentsWithoutFormula.length === 1 ? 's' : 've'} no linked formula.</div>`}
        </div>
      </label>
      <label class="fl-opt-card" style="display:flex;gap:10px;cursor:pointer;padding:10px 14px;border:1.5px solid var(--primary);border-radius:8px;background:var(--dk-blue-bg, #eff6ff)">
        <input type="radio" name="reg-bbl-mode" value="snapshot" checked style="width:14px;height:14px;padding:0;margin-top:3px;flex:0 0 auto" />
        <div style="flex:1">
          <div style="font-weight:600;font-size:13px">Snapshot to leaves <span style="font-weight:400;color:var(--text-muted);font-size:11px">(recommended)</span></div>
          <div style="font-size:12px;color:var(--text-muted);line-height:1.5;margin-top:3px">One ingredient list, as this batch was made. It stands alone: later edits to the parents don't change it.</div>
        </div>
      </label>
    </div>
  `)), () => {
    const name = (document.getElementById('reg-bbl-name')?.value || '').trim();
    if (!name) { flRefuse('Formula name is required.', 'reg-bbl-name'); return false; }
    const mode = document.querySelector('input[name="reg-bbl-mode"]:checked')?.value || 'snapshot';
    const projectId = document.getElementById('reg-bbl-project')?.value || '';

    const built = _buildBlendFormulaComposition(batch, mode);
    if (!built.ok) { flRefuse(built.reason); return false; }
    const composition = built.composition;

    const newFormula = createFormulation({
      name,
      projectId: projectId || '',
      status: 'Draft',
      composition,
      description: `Registered from blend batch ${batch.uid || batch.id}${mode === 'preserve' ? ' (sub-formula structure preserved)' : ' (composition snapshot)'}.`,
    });
    updateBatch(batch.id, { formulationId: newFormula.id });
    // Dogfooding 10 Dec: the formula page showed no samples or tests while the batch row said 1 and 1.
    if (typeof flLinkBlendToFormula === 'function') flLinkBlendToFormula('batch', batch.id, newFormula.id);
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.message.toast.49904fa7d4", { defaultValue: "Formula registered: {{p0}}", p0: newFormula.uid }) : (`Formula registered: ${newFormula.uid}`)));
    navigate('formulation-detail', newFormula.id);
  }, false, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batches.dialog.modal.3dc6775101", { defaultValue: "↓ Register formula" }) : ('↓ Register formula')));
}

// Tier 3 — reverse blend lineage on the batch detail page. Shows
// batches that reference THIS batch as a blend parent.
function batchBlendChildrenCardHtml(batch) {
  if (!batch) return '';
  // Mixed-entity blends: this batch can be referenced from another
  // batch's sourceBlend OR a sample's sourceBlend (via batchId).
  const batchChildren = (db.batches || []).filter(b =>
    Array.isArray(b.sourceBlend) && b.sourceBlend.some(r => r.batchId === batch.id))
    .map(c => ({ entity: c, kind: 'batch', row: c.sourceBlend.find(r => r.batchId === batch.id), total: c.sourceBlend.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0) }));
  const sampleChildren = (db.samples || []).filter(s =>
    Array.isArray(s.sourceBlend) && s.sourceBlend.some(r => r.batchId === batch.id))
    .map(c => ({ entity: c, kind: 'sample', row: c.sourceBlend.find(r => r.batchId === batch.id), total: c.sourceBlend.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0) }));
  const children = [...batchChildren, ...sampleChildren];
  if (!children.length) return '';
  return _flBlendChildrenCard(children, 'batch');   // js/views/samples.js: one table for every blend card (10 Dec)
}
