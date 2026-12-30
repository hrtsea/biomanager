var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// A count unit with its number: 3 candles (dogfood 6 Dec); flUnitN in js/cost.js.
// "Quantity taken" for a sample drawn from a lot or a batch, "Quantity Made" for one made on its own (dogfood 6 Dec:
// three candles pulled from BATCH-0217 read "Quantity Made").
function _smQtyLabel() {
  const l = document.getElementById('sm-qty-label'), b = document.getElementById('sm-batch-link');
  if (!l) return;
  l.textContent = (b && b.value) || document.getElementById('sm-lot-deduct') ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.samples.text.assigned.8a3868ae7b", { defaultValue: "Quantity taken" }) : ('Quantity taken')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.samples.text.assigned.83aea60e46", { defaultValue: "Quantity Made" }) : ('Quantity Made'));
}
const _uN = (n, u) => typeof flUnitN === 'function' ? flUnitN(n, u) : u;
// ============================================================
// SAMPLES
// ============================================================
// Default to Group view (by status / formulation) — directly answers
// "what's where in the lab right now" (In Testing / Completed /
// Failed / Discarded). Existing users keep their saved choice.
let _sampleViewMode = lsNormalizeViewMode(localStorage.getItem('formlab_sample_view_mode'), 'group');
let _sampleGroupField = localStorage.getItem('formlab_sample_group_field') || 'status';
let _sampleGroupColumnSort = localStorage.getItem('formlab_sample_group_col_sort') || 'auto';
registerViewPrefRehydrator(function () {   // Pro cross-device view-pref sync
  _sampleViewMode = lsNormalizeViewMode(localStorage.getItem('formlab_sample_view_mode'), 'group');
  _sampleGroupField = localStorage.getItem('formlab_sample_group_field') || 'status';
  _sampleGroupColumnSort = localStorage.getItem('formlab_sample_group_col_sort') || 'auto';
});
let _sampleSearchQuery = '';
let _sampleFilterRowVisible = false;
const _sampleFilters = { status: new Set(), formulationId: new Set(), preparedBy: new Set(), source: new Set() };
// Where a sample came from (20 Nov): a batch, a raw-material lot (incoming QC), a formula with no batch, or nothing.
const _SAMPLE_SOURCES = { batch: flMsg('ui.col.batch', null, "Batch"), lot: flMsg('ui.smp.src_material_lot', null, "Material lot"), formula: flMsg('ui.smp.src_formula_only', null, "Formula only"), none: flMsg('ui.smp.src_standalone', null, "Standalone") };
function flSampleSource(s) { return !s ? 'none' : s.batchId ? 'batch' : s.lotId ? 'lot' : s.formulationId ? 'formula' : 'none'; }
// Multi-select selection shared across Table / Cards / Group (mirrors Formulas'
// _fCompareIds). Hooks keep it in sync with whichever region changed, so a
// selection survives the view-mode toggle and filtering; each row/card checkbox
// reflects it via `checked`.
let _sampleSelectedIds = [];
function _sampleBulkRegion() { return _sampleViewMode === 'table' ? 'sample-tbody' : 'sample-visual-region'; }
registerBulkSelHook('sample-tbody',          ids => { _sampleSelectedIds = ids.slice(); });
registerBulkSelHook('sample-visual-region',  ids => { _sampleSelectedIds = ids.slice(); });
// One bulk bar per region (table vs cards/group); actions resolve the active
// region so the same buttons work in every view.
function _sampleBulkBarHtml(regionId) {
  return _bulkBarHtml(regionId, null,
    `<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="sampleBulkCompare('${regionId}')" title="${flMsg('ui.smp.compare_tip', null, "Compare the selected samples side-by-side in the Compare workspace (test reports across runs, with pass/fail + planned-vs-actual chips).")}"><span class="fl-compare" aria-hidden="true"></span> ${flMsg('ui.tpl.compare_btn', null, "Compare")}</button>`
    + bulkMoreMenuHtml([
      { icon: '<span class="fl-ar fl-ar-ne" aria-hidden="true"></span>', label: flMsg('ui.test.send_to_doe', null, "Send to DOE"), onclick: `asmSendSelectionToDoe('sample', getBulkSelected('${regionId}'))` },
      { icon: '⇲', label: flMsg('ui.fm.set_status', null, "Set status"), onclick: `bulkSetSamplesStatus('${regionId}')` },
      { icon: (typeof ICON !== 'undefined' ? ICON.barcode : ''), label: flMsg('ui.tc.print_labels', null, "Print labels"), onclick: `openLabelPrintModal('sample', getBulkSelected('${regionId}'))` },
    ]));
}
const _SAMPLE_GROUP_OPTIONS = [
  { value: 'status',          label: flMsg('ui.col.status', null, "Status") },
  { value: 'formulationName', label: flMsg('ui.col.formula', null, "Formula") },
  { value: 'batchUid',        label: flMsg('ui.col.batch', null, "Batch") },
  { value: 'preparedBy',      label: flMsg('ui.col.prepared_by', null, "Prepared By") },
  { value: 'projectName',     label: flMsg('ui.col.project', null, "Project") },
];

function setSampleViewMode(mode) {
  const next = (mode === 'cards' || mode === 'group') ? mode : 'table';
  if (next === _sampleViewMode) return;
  // In place, like Test Reports and Projects (Jun, 30 Oct): a view change is a preference, not a page, so it adds
  // no history entry and Back can't replay an old one.
  _sampleViewMode = next;
  saveViewPref('formlab_sample_view_mode', next);
  renderSamples();
}
function setSampleGroupField(field) {
  _sampleGroupField = field;
  saveViewPref('formlab_sample_group_field', field);
  filterSamples();
}
function setSampleGroupColumnSort(mode) {
  _sampleGroupColumnSort = mode;
  saveViewPref('formlab_sample_group_col_sort', mode);
  filterSamples();
}

function renderSamples() {
  _clearSampleCostMemo();
  if (_currentParams?.viewMode) {
    _sampleViewMode = _currentParams.viewMode;
    saveViewPref('formlab_sample_view_mode', _sampleViewMode);
    // Applied once (an asked-for view: the AI's open_list, a hand-off), then dropped from the page's params, so its
    // history entry never carries a view to replay on Back (Jun, 30 Oct).
    const { viewMode: _vmDone, ...rest } = _currentParams; _currentParams = rest;
  }
  _updateSampleHeaderCount(db.samples.length);   // count now lives in the page title
  document.getElementById('topbar-actions').innerHTML = `<button class="btn btn-secondary" onclick="openBlendSamplesModal()" title="${flMsg('ui.smp.blend_tip', null, "Mix two or more existing samples to create a new sample with derived composition. Useful for reverse-design / hybrid development flows.")}">${flMsg('ui.sample.blend', null, "⊞ Blend Samples")}</button>${typeof lsExportMenuHtml === 'function' ? lsExportMenuHtml({ tableId: 'samp-table', csvFilename: 'samples', pdfOnclick: 'printSamplesView()', btnClass: 'btn btn-secondary' }) : ''}<button class="btn btn-primary" onclick="openSampleModal()" title="${flMsg('ui.bat.add_sample_title', null, "Add Sample")}" aria-label="${flMsg('ui.bat.add_sample_title', null, "Add Sample")}">+<span class="tb-cta-label">&nbsp;${flMsg('ui.smp.tb_add_sample', null, "Sample")}</span></button>`;
  const viewToggle = lsViewToggleHtml(_sampleViewMode, 'setSampleViewMode');
  const groupSelector = _sampleViewMode === 'group'
    ? `<span class="ing-group-ctl">${lsGroupFieldHtml(_SAMPLE_GROUP_OPTIONS, _sampleGroupField, 'setSampleGroupField')
      + lsGroupColSortHtml(_sampleGroupColumnSort, 'setSampleGroupColumnSort')}</span>`
    : '';
  const _initialSorted = _sortSamples(db.samples);
  document.getElementById('content').innerHTML = `
    <div class="card list-card">
      <div class="card-header">
        <div class="ing-toolbar" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;flex:1">
          <span class="ing-search-wrap"><input id="sample-search" type="text" placeholder="${flMsg('ui.ing.search_placeholder', null, "Search & filter")}" oninput="flFilterDebounced('sample', filterSamples)" title="${flMsg('ui.smp.search_tip', null, "Search, or a query: status == Completed AND Viscosity > 100. Test results are fields, plus _mean / _min / _max / _n.")}" /><button type="button" class="ing-search-clear" onclick="_sfClear('sample-search')" title="${flMsg('ui.ing.clear_search', null, "Clear search")}" aria-label="${flMsg('ui.ing.clear_search', null, "Clear search")}">✕</button><button type="button" class="ing-search-info" aria-label="${flMsg('ui.ing.search_help', null, "Search and filter help")}" data-help="${flMsg('ui.smp.search_help_html', null, "<strong>Search &amp; filter</strong><div style='margin-top:4px'>Filter by uid / batch / formula / status, or write a query.</div><div style='margin-top:8px'><b>Try:</b></div><div>• status == 'Prepared' AND tests == 0</div><div>• pH &gt;= 3.0 AND pH &lt;= 4.0</div><div style='margin-top:8px;opacity:.8'>Per-test fields: each parameter (latest) + _mean / _min / _max / _n. Other: uid, status, preparedBy, quantity, storageLocation, batch, formula, project, tests.</div>")}" onmouseenter="_ingSearchInfoEnter(this)" onmouseleave="_ingSearchInfoHide()" onclick="_ingSearchInfoToggle(this)"><span class="fl-info" aria-hidden="true" style="width:15px;height:15px"></span></button></span>
          ${groupSelector}
          <button id="sample-filter-toggle" class="btn btn-secondary btn-sm ing-filter-btn" onclick="toggleSampleFilterRow()" title="${flMsg('ui.smp.show_filters', null, "Show filters")}" aria-label="${flMsg('ui.common.filter', null, "Filter")}">${ICON.funnel}${_sampleActiveFilterCount() ? ` <span class="ing-filter-badge">${_sampleActiveFilterCount()}</span>` : ''}</button>
          ${viewToggle}
          ${_samplesToolbarHtml()}
        </div>
      </div>
      ${_sampleFilterRowHtml()}
      <div id="sample-search-status" style="display:none"></div>
      <div id="bulk-bar-sample-tbody-wrap" style="display:${_sampleViewMode==='table'?'':'none'}">${_sampleBulkBarHtml('sample-tbody')}</div>
      <div id="bulk-bar-sample-visual-wrap" style="display:${_sampleViewMode!=='table'?'':'none'}">${_sampleBulkBarHtml('sample-visual-region')}</div>
      <div id="sample-table-region" style="display:${_sampleViewMode==='table'?'':'none'}">${_renderSampleTableHtml(_initialSorted)}</div>
      <div id="sample-visual-region" style="display:${_sampleViewMode==='table'?'none':''}">${_sampleViewMode==='table'?'':_renderSampleVisualContent(_initialSorted)}</div>
    </div>
  `;
  const _searchInput = document.getElementById('sample-search');
  if (_searchInput && _sampleSearchQuery) _searchInput.value = _sampleSearchQuery;
  if (_sampleSearchQuery || _sampleActiveFilterCount()) filterSamples();
  requestAnimationFrame(() => {
    applyColConfig('samp-table','samples');
    _stripeSampleRows();
    if (typeof _bulkSyncRowSel === 'function') _bulkSyncRowSel(document.getElementById('sample-tbody'));
    if (typeof _bulkUpdateBar === 'function') _bulkUpdateBar(_sampleBulkRegion());   // paint bar + group-head tri-state from restored selection
  });
}

// ---- Inline filter (Status / Formula / Prepared By) — mirrors Batches. ----
function _sampleActiveFilterCount() {
  return _sampleFilters.status.size + _sampleFilters.formulationId.size + _sampleFilters.preparedBy.size + _sampleFilters.source.size;
}
function _sampleChipsHtml(field, values, labelFn) {
  if (!values.length) return `<span style="color:var(--dk-faint, #94a3b8);font-size:12px;font-style:italic">${flMsg('ui.list.none', null, "none")}</span>`;
  return values.map(v => {
    const on = _sampleFilters[field].has(v);
    const safe = escJsAttr(v);
    return `<button class="ing-filter-chip${on ? ' on' : ''}" onclick="toggleSampleFilter('${field}','${safe}')">${esc(labelFn ? labelFn(v) : String(v))}</button>`;
  }).join('');
}
function _smBatchPickOrder() {
  return (db.batches || []).slice().sort((x, y) =>
    String(y.preparedDate || y.createdAt || '').localeCompare(String(x.preparedDate || x.createdAt || '')));
}

function _sampleFilterRowHtml() {
  const formulationLabel = id => db.formulations.find(f => f.id === id)?.name || id;
  const usedFormulationIds = flSortByLabel([...new Set(db.samples.map(s => s.formulationId).filter(Boolean))], formulationLabel);
  const preparedByVals = [...new Set(db.samples.map(s => s.preparedBy).filter(Boolean))].sort();
  // Statuses present in the data, canonical order first then any extras — so the
  // chips always match what's actually there (data may carry legacy/custom
  // statuses like "Tested" that aren't in _SAMPLE_STATUSES).
  const present = [...new Set(db.samples.map(s => s.status).filter(Boolean))];
  const statusVals = [..._SAMPLE_STATUSES.filter(s => present.includes(s)), ...present.filter(s => !_SAMPLE_STATUSES.includes(s)).sort()];
  const sourceVals = Object.keys(_SAMPLE_SOURCES).filter(k => db.samples.some(s => flSampleSource(s) === k));
  return `<div class="ing-filter-row" id="sample-filter-row" style="${_sampleFilterRowVisible ? '' : 'display:none'}">${flFilterRowCloseHtml('toggleSampleFilterRow()')}
    <div class="ing-filter-group"><span class="ing-filter-label">${flMsg('ui.col.source', null, "Source")}</span><div class="ing-filter-chips">${_sampleChipsHtml('source', sourceVals, k => _SAMPLE_SOURCES[k])}</div></div>
    <div class="ing-filter-group"><span class="ing-filter-label">${flMsg('ui.col.status', null, "Status")}</span><div class="ing-filter-chips">${_sampleChipsHtml('status', statusVals)}</div></div>
    <div class="ing-filter-group"><span class="ing-filter-label">${flMsg('ui.col.formula', null, "Formula")}</span><div class="ing-filter-chips">${_sampleChipsHtml('formulationId', usedFormulationIds, formulationLabel)}</div></div>
    <div class="ing-filter-group"><span class="ing-filter-label">${flMsg('ui.col.prepared_by', null, "Prepared By")}</span><div class="ing-filter-chips">${_sampleChipsHtml('preparedBy', preparedByVals)}</div></div>
    <div class="ing-filter-group" style="margin-left:auto"><button class="btn btn-secondary btn-sm" onclick="clearSampleFilters()">${flMsg('ui.proj.clear_all', null, "× Clear all")}</button></div>
  </div>`;
}
function toggleSampleFilterRow() {
  _sampleFilterRowVisible = !_sampleFilterRowVisible;
  const row = document.getElementById('sample-filter-row');
  if (row) { if (typeof flFilterRowShow === 'function') flFilterRowShow(row, _sampleFilterRowVisible); else row.style.display = _sampleFilterRowVisible ? '' : 'none'; }
  _updateSampleFilterBadge();
}
function toggleSampleFilter(field, value) {
  const set = _sampleFilters[field];
  if (!set) return;
  if (set.has(value)) set.delete(value);
  else set.add(value);
  const wrap = document.getElementById('sample-filter-row');
  if (wrap) wrap.outerHTML = _sampleFilterRowHtml();
  filterSamples();
}
function clearSampleFilters() {
  _sampleFilters.status.clear();
  _sampleFilters.formulationId.clear();
  _sampleFilters.preparedBy.clear();
  _sampleFilters.source.clear();
  const wrap = document.getElementById('sample-filter-row');
  if (wrap) wrap.outerHTML = _sampleFilterRowHtml();
  filterSamples();
}
function _updateSampleFilterBadge() {
  const btn = document.getElementById('sample-filter-toggle');
  if (!btn) return;
  _applyFilterToggleVisualState(btn, _sampleFilterRowVisible, _sampleActiveFilterCount(), true);
}

// Page title carries the count: "Samples (N)" / "(X of Y)" when filtered.
function _updateSampleHeaderCount(total, shown) {
  const el = document.getElementById('page-title');
  if (!el) return;
  el.textContent = (shown != null && shown !== total) ? flMsg('ui.count.samples_filtered', { shown, total }, `Samples (${shown} of ${total})`) : flMsg('ui.count.samples', { total }, `Samples (${total})`);
}

// Zebra-band the visible table rows (table mode; skips group-header/empty rows).
function _stripeSampleRows() { flStripeRows('#samp-table tbody'); }

function _samplesToolbarHtml() {
  const fieldsBtn = `<span class="ing-cols-btn">${(_sampleViewMode === 'cards' || _sampleViewMode === 'group')
    ? colsBtn('samples-cards', flMsg('ui.common.card_fields', null, "Card fields"), true)
    : colsBtn('samples', flMsg('ui.common.columns', null, "Columns"), true)}</span>`;
  return lsListToolbarHtml({
    view: 'samples',
    tableId: 'samp-table',
    csvFilename: 'samples',
    pdfOnclick: 'printSamplesView()',
    fieldsBtn,
    exportMenu: false,   // CSV/PDF live in the top action bar's Export ▾
    compact: true,
  });
}

function _renderSampleTableHtml(list) {
  return `<div class="table-wrap">
    <table id="samp-table">
      <thead><tr>
        ${bulkCheckboxTh('sample-tbody')}
        ${thSort('samples','uid',flMsg('ui.col.id', null, "ID"))}
        ${thSort('samples','name',flMsg('ui.col.name', null, "Name"))}
        ${thSort('samples','projectName',flMsg('ui.col.project', null, "Project"))}
        ${thSort('samples','formulationName',flMsg('ui.col.formula', null, "Formula"))}
        ${thSort('samples','batchUid',flMsg('ui.col.batch', null, "Batch"))}
        ${thSort('samples','preparedDate',flMsg('ui.col.prepared_date', null, "Prepared Date"))}
        ${thSort('samples','preparedBy',flMsg('ui.col.prepared_by', null, "Prepared By"))}
        ${thSort('samples','quantity',flMsg('ui.col.quantity', null, "Quantity"))}
        ${thSort('samples','expiry',flMsg('ui.col.best_by', null, "Best by"))}
        ${thSort('samples','cost',flMsg('ui.col.cost', null, "Cost"))}
        ${thSort('samples','status',flMsg('ui.col.status', null, "Status"))}
        ${thSort('samples','testsCount',flMsg('ui.col.tests', null, "Tests"))}
        ${thSort('samples','lastTested',flMsg('ui.col.last_tested', null, "Last tested"))}
        <th data-col="actions" style="text-align:right">${flMsg('ui.col.actions', null, "Actions")}</th>
      </tr></thead>
      <tbody id="sample-tbody">${renderSampleRows(list)}</tbody>
    </table>
  </div>`;
}

function _renderSampleVisualContent(list) {
  if (_sampleViewMode === 'cards') return _renderSampleCardsHtml(list);
  if (_sampleViewMode === 'group') return _renderSampleGroupsHtml(list, _sampleGroupField);
  return '';
}

function _renderSampleCardsHtml(list) {
  if (!list.length) return `<div style="text-align:center;padding:32px;color:var(--text-muted);font-size:13px">${flNoMatchMsg('samples', 'samples')}</div>`;
  const hidden = flColHidden('samples-cards');
  return `<div class="ing-card-grid">${list.map(s => _renderSampleCardHtml(s, hidden)).join('')}</div>`;
}

function _renderSampleCardHtml(s, hidden) {
  hidden = hidden || flColHidden('samples-cards');
  const show = k => !hidden.has(k);
  const f = db.formulations.find(x => x.id === s.formulationId);
  const batch = db.batches.find(x => x.id === s.batchId);
  const tests = db.testResults.filter(t => t.sampleId === s.id);
  const safeLabel = escJsAttr(s.uid || s.id);
  return `<div class="ing-card" data-row-id="${s.id}" onclick="navigate('sample-detail','${s.id}')">
      <label class="card-select" onclick="event.stopPropagation()" title="${flMsg('ui.fm.select_bulk', null, "Select for bulk actions")}"><input type="checkbox" class="bulk-row-cb" value="${s.id}"${_sampleSelectedIds.includes(s.id)?' checked':''} onclick="event.stopPropagation()" onchange="bulkCbChange('sample-visual-region')"></label>
    <div class="card-kebab-wrap" onclick="event.stopPropagation()">
      <button class="card-kebab" onclick="event.stopPropagation();_toggleCardKebab(this)" title="${flMsg('ui.topovf.more_actions', null, "More actions")}" aria-label="${flMsg('ui.topovf.more_actions', null, "More actions")}">⋮</button>
      <div class="card-kebab-menu">
        <button onclick="event.stopPropagation();_closeCardKebab(this);openSampleModal('${s.id}')">${ICON.edit} ${flMsg('ui.tpl.edit', null, "Edit")}</button>
        <button onclick="event.stopPropagation();_closeCardKebab(this);duplicateSampleUI('${s.id}')">${ICON.dup} ${flMsg('ui.tpl.duplicate', null, "Duplicate")}</button>
        <button class="danger" onclick="event.stopPropagation();_closeCardKebab(this);confirmDelete('sample','${s.id}','${safeLabel}',event)">${flMsg('ui.test.delete_x', null, "✕ Delete")}</button>
      </div>
    </div>
    <div class="ing-card-body" style="padding:12px">
      ${coverThumbMini(s)}
      <div style="padding-right:22px;line-height:1.3">
        <span style="font-weight:600;font-size:14px;color:var(--text);word-break:break-word"><span onclick="event.stopPropagation()" style="margin-right:4px">${favStarHtml('sample', s.id)}</span>${esc(s.uid || flMsg('ui.smp.no_uid', null, "(no UID)"))}${flNameLockHtml(_projectOfRecord(s), show('projectName'))}</span>${show('status') ? ` <span style="white-space:nowrap;vertical-align:middle">${sampleStatusBadge(s.status)}</span>` : ''}
      </div>
      ${s.name ? `<div style="font-size:12.5px;font-weight:600;color:var(--text);margin-top:2px;word-break:break-word">${esc(s.name)}</div>` : ''}
      ${show('projectName') && _projectOfRecord(s) ? `<div style="font-size:11.5px;color:var(--dk-violet-fg, #7e22ce);margin-top:2px">▣ ${esc(_projectOfRecord(s).name)}${flProjLockHtml(_projectOfRecord(s))}</div>` : ''}
      ${show('formulationName') && f ? `<div style="font-size:11.5px;color:var(--primary);margin-top:2px">${esc(f.name)}</div>` : ''}
      ${show('batchUid') && batch ? `<div style="font-size:11px;color:var(--text-muted);margin-top:1px">${flMsg('ui.smp.batch_val', { uid: esc(batch.uid) }, "Batch: {{uid}}")}${typeof flBatchHoldTagHtml === 'function' ? flBatchHoldTagHtml(batch) : ''}</div>` : ''}
      <div style="margin-top:8px;font-size:11.5px;color:var(--text-muted)">
        ${show('quantity') && s.quantity != null ? `<span title="${flMsg('ui.col.quantity', null, "Quantity")}" style="margin-right:10px;white-space:nowrap">⚖ ${esc(s.quantity)} ${esc(s.unit || '')}</span>` : ''}
        ${show('cost') ? `<span style="margin-right:10px;white-space:nowrap">${_sampleCostCell(s)}</span>` : ''}
        ${show('testsCount') ? `<span title="${flMsg('ui.sprint.sec_test_results', null, "Test results")}" style="margin-right:10px;white-space:nowrap"><img class="emoji-icon-sm" src="icns-svg/menu-bar/ingredients.svg?v=fd92e9fb15" alt="" style="opacity:.5"> ${tests.length}</span>` : ''}
        ${show('preparedDate') && s.preparedDate ? `<span title="${flMsg('ui.rpt.col_prepared', null, "Prepared")}" style="white-space:nowrap">${esc(s.preparedDate)}</span>` : ''}
      </div>
      ${show('preparedBy') && s.preparedBy ? `<div style="margin-top:6px;font-size:11.5px;color:var(--text-muted)">${flMsg('ui.smp.by_val', { name: esc(s.preparedBy) }, "By {{name}}")}</div>` : ''}
      <div style="clear:both"></div>
      <div class="card-select-gutter" aria-hidden="true"></div>
    </div>
  </div>`;
}

function _renderSampleGroupsHtml(list, field) {
  if (!list.length) return `<div style="text-align:center;padding:32px;color:var(--text-muted);font-size:13px">${flNoMatchMsg('samples', 'samples')}</div>`;
  const keyFor = s => {
    if (field === 'projectName') { const _p = _projectOfRecord(s); return _p ? _p.name : ''; }
    if (field === 'formulationName') return flFormulaNameAny(s.formulationId) || (flSampleLot(s) || {}).label || '';
    if (field === 'batchUid')        return db.batches.find(x => x.id === s.batchId)?.uid || '';
    return (s[field] || '').toString().trim();
  };
  const groups = new Map();
  for (const s of list) {
    const key = keyFor(s).trim() || 'Unspecified';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  let sortedKeys = [...groups.keys()];
  const mode = _sampleGroupColumnSort || 'auto';
  if (mode === 'az') sortedKeys.sort((a, b) => a.localeCompare(b));
  else if (mode === 'za') sortedKeys.sort((a, b) => b.localeCompare(a));
  else if (mode === 'count-desc') sortedKeys.sort((a, b) => groups.get(b).length - groups.get(a).length || a.localeCompare(b));
  else if (mode === 'count-asc')  sortedKeys.sort((a, b) => groups.get(a).length - groups.get(b).length || a.localeCompare(b));
  const unspecIdx = sortedKeys.indexOf('Unspecified');
  if (unspecIdx >= 0) { sortedKeys.splice(unspecIdx, 1); sortedKeys.push('Unspecified'); }
  const fieldLabel = _SAMPLE_GROUP_OPTIONS.find(o => o.value === field)?.label || field;
  const hidden = flColHidden('samples-cards');
  return `<div class="ing-group-board">
    ${sortedKeys.map(key => `
      <div class="ing-group-col" data-fl-group>
        <div class="ing-group-head" style="display:flex;align-items:flex-end;gap:8px">
          <div style="flex:1;min-width:0">
            <div style="font-size:11px;letter-spacing:normal;color:rgba(255,255,255,0.7);font-weight:600">${esc(fieldLabel)}</div>
            <div style="font-weight:600;font-size:13.5px;margin-top:2px;color:#fff">${esc(key)}</div>
            <div style="font-size:11px;color:rgba(255,255,255,0.7);margin-top:2px">${flMsg('ui.smp.group_count', { n: groups.get(key).length }, "{{n}} samples")}</div>
          </div>
          <label class="fl-group-all" title="${flMsg('ui.fm.select_group_bulk', null, "Select all in this group for bulk actions")}" onclick="event.stopPropagation()"><input type="checkbox" class="fl-group-all-cb" onclick="event.stopPropagation();flGroupSelectToggle(this,'sample-visual-region')"></label>
        </div>
        <div class="ing-group-list">
          ${groups.get(key).map(s => _renderSampleGroupCardHtml(s, hidden)).join('')}
        </div>
      </div>
    `).join('')}
  </div>`;
}

function _renderSampleGroupCardHtml(s, hidden) {
  hidden = hidden || flColHidden('samples-cards');
  const show = k => !hidden.has(k);
  const f = db.formulations.find(x => x.id === s.formulationId);
  const batch = db.batches.find(x => x.id === s.batchId);
  const tests = db.testResults.filter(t => t.sampleId === s.id);
  const safeLabel = escJsAttr(s.uid || s.id);
  return `<div class="ing-group-card" data-row-id="${s.id}" onclick="navigate('sample-detail','${s.id}')">
      <label class="card-select" onclick="event.stopPropagation()" title="${flMsg('ui.fm.select_bulk', null, "Select for bulk actions")}"><input type="checkbox" class="bulk-row-cb" value="${s.id}"${_sampleSelectedIds.includes(s.id)?' checked':''} onclick="event.stopPropagation()" onchange="bulkCbChange('sample-visual-region')"></label>
    <div class="card-kebab-wrap" onclick="event.stopPropagation()">
      <button class="card-kebab" onclick="event.stopPropagation();_toggleCardKebab(this)" title="${flMsg('ui.tpl.more_actions', null, "More actions")}" aria-label="${flMsg('ui.tpl.more_actions', null, "More actions")}">⋮</button>
      <div class="card-kebab-menu">
        <button onclick="event.stopPropagation();_closeCardKebab(this);openSampleModal('${s.id}')">${ICON.edit} ${flMsg('ui.proj.edit', null, "Edit")}</button>
        <button onclick="event.stopPropagation();_closeCardKebab(this);duplicateSampleUI('${s.id}')">${ICON.dup} ${flMsg('ui.proj.duplicate', null, "Duplicate")}</button>
        <button class="danger" onclick="event.stopPropagation();_closeCardKebab(this);confirmDelete('sample','${s.id}','${safeLabel}',event)">${flMsg('ui.test.delete_x', null, "✕ Delete")}</button>
      </div>
    </div>
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px">
      <div style="min-width:0;flex:1">
        <div style="font-weight:500;font-size:13px;color:var(--text);word-break:break-word">${esc(s.uid || flMsg('ui.smp.no_uid', null, "(no UID)"))}${flNameLockHtml(_projectOfRecord(s), show('projectName'))}</div>
        ${show('projectName') && _projectOfRecord(s) ? `<div style="font-size:11px;color:var(--dk-violet-fg, #7e22ce);margin-top:1px">▣ ${esc(_projectOfRecord(s).name)}${flProjLockHtml(_projectOfRecord(s))}</div>` : ''}
        ${show('formulationName') && f ? `<div style="font-size:11px;color:var(--primary);margin-top:1px">${esc(f.name)}</div>` : ''}
        ${show('batchUid') && batch ? `<div style="font-size:10.5px;color:var(--text-muted);margin-top:1px">${flMsg('ui.smp.batch_val', { uid: esc(batch.uid) }, "Batch: {{uid}}")}${typeof flBatchHoldTagHtml === 'function' ? flBatchHoldTagHtml(batch) : ''}</div>` : ''}
      </div>
      ${show('status') ? `<span style="white-space:nowrap">${sampleStatusBadge(s.status)}</span>` : ''}
    </div>
    ${((show('quantity') && s.quantity != null) || show('cost') || show('testsCount') || (show('preparedDate') && s.preparedDate)) ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px;font-size:11px;color:var(--text-muted)">
      ${show('quantity') && s.quantity != null ? `<span>⚖ ${esc(s.quantity)} ${esc(s.unit || '')}</span>` : ''}
      ${show('cost') ? `<span>${_sampleCostCell(s)}</span>` : ''}
      ${show('testsCount') ? `<span><img class="emoji-icon-sm" src="icns-svg/menu-bar/ingredients.svg?v=fd92e9fb15" alt="" style="opacity:.5"> ${tests.length}</span>` : ''}
      ${show('preparedDate') && s.preparedDate ? `<span>${esc(s.preparedDate)}</span>` : ''}
    </div>` : ''}
    ${show('lastTested') ? `<div style="margin-top:3px;font-size:11px;color:var(--text-muted)">${flMsg('ui.col.last_tested', null, "Last tested")} ${flLastTestedHtml(flLastTestedIndex().sample.get(s.id))}</div>` : ''}
    ${show('preparedBy') && s.preparedBy ? `<div style="margin-top:3px;font-size:11px;color:var(--text-muted)">${flMsg('ui.smp.by_val', { name: esc(s.preparedBy) }, "By {{name}}")}</div>` : ''}
      <div class="card-select-gutter" aria-hidden="true"></div>
  </div>`;
}

function printSamplesView() {
  if (_sampleViewMode === 'table') return printTable('samp-table', flMsg('ui.col.samples', null, "Samples"));
  const region = document.getElementById('sample-visual-region');
  if (!region || !region.children.length) return printTable('samp-table', flMsg('ui.col.samples', null, "Samples"));
  const count = _sampleViewMode === 'cards'
    ? region.querySelectorAll('.ing-card').length
    : region.querySelectorAll('.ing-group-card').length;
  const extraMeta = _sampleViewMode === 'group'
    ? flMsg('ui.smp.grouped_by', { field: _SAMPLE_GROUP_OPTIONS.find(o => o.value === _sampleGroupField)?.label || _sampleGroupField }, "grouped by {{field}}")
    : '';
  lsPrintViewWindow({ title: flMsg('ui.col.samples', null, "Samples"), regionHtml: region.innerHTML, mode: _sampleViewMode, count, extraMeta });
}

// Centralised sort so table, cards, and group renderers see the same row order.
// Sample total-cost, memoized per render (read by the sort accessor, the table
// cell, and the card atom). Cleared at the top of every render/filter so it
// never serves a stale price. Uses the shared quantityCost — the same path the
// detail "Cost" field uses (formula $/kg × quantity-in-kg, needs a density for
// volume samples). Reflects live ingredient prices, not a manual cost override.
let _sampleCostMemo = new Map();
function _clearSampleCostMemo() { _sampleCostMemo = new Map(); }
// A count sample (1 candle, 3 pens) prices by mass through its batch's mass per unit, when the batch counts in the
// same unit (1 Dec, film 12: "1 candle" read "can't convert candle to mass"). {qty, unit} in kg, or the sample's own.
function _smIsCountUnit(u) {
  u = String(u || '').trim();
  return !!u && !(typeof isMassUnit === 'function' && isMassUnit(u)) && !(typeof isVolUnit === 'function' && isVolUnit(u));
}
// The form's starting mass per unit: the sample's own, else its batch's (2 Dec: formula-made "1 candle" samples had none).
function _smUnitMassInit(s, batchId) {
  if (s && s.unitMass && +s.unitMass.value > 0) return s.unitMass;
  const b = (s && s.batchId) || batchId ? (db.batches || []).find(x => x && x.id === ((s && s.batchId) || batchId)) : null;
  if (b && b.unitMass && +b.unitMass.value > 0) return b.unitMass;
  return _smLotPieceMass(s, s && s.unit);
}
// A lot sample of a counted ingredient (1 bottle) takes the ingredient's weight per piece when it is counted in the
// ingredient's own stock unit (6 Dec, Jun: "should lot sample inherit sample mass from lot if it is a discrete item?").
function _smLotPieceMass(s, unit) {
  const lot = s && s.lotId ? (db.lots || []).find(l => l && l.id === s.lotId) : null;
  const ing = lot ? (db.ingredients || []).find(i => i && i.id === lot.ingredientId) : null;
  const m = ing && ing.unitMass;
  if (!m || !(+m.value > 0)) return null;
  const u = String(unit || lot.unit || '').trim().toLowerCase();
  const own = String(ing.stockUnit || lot.unit || '').trim().toLowerCase();
  return u && u === own && _smIsCountUnit(u) ? { value: +m.value, unit: m.unit || 'g' } : null;
}
// A batch counted in a count unit (candle, tablet) gives that unit; '' for g / mL batches or none (2 Dec: a sample
// from a 12-candle batch opened in g).
function _smBatchCountUnit(batchId) {
  const b = batchId ? (db.batches || []).find(x => x && x.id === batchId) : null;
  return b && _smIsCountUnit(b.unit) ? String(b.unit).trim() : '';
}
function _sampleToggleUnitMass() {
  const grp = document.getElementById('sm-unitmass-group'); if (!grp) return;
  const u = (document.getElementById('sm-unit')?.value || '').trim(), count = _smIsCountUnit(u);
  grp.style.display = count ? '' : 'none';
  const per = document.getElementById('sm-unitmass-per'); if (per) per.textContent = flMsg('ui.smp.per_unit_value', { unit: count ? u : flMsg('ui.tpl.unit_placeholder', null, "unit") }, "per {{unit}}");
}
// {value, unit} only for a count unit with a positive value; null otherwise (switching back to g drops it).
function _sampleReadUnitMass() {
  if (!_smIsCountUnit(document.getElementById('sm-unit')?.value)) return null;
  const val = parseFloat(document.getElementById('sm-unitmass-val')?.value);
  if (!isFinite(val) || val <= 0) return null;
  return { value: val, unit: document.getElementById('sm-unitmass-unit')?.value || 'g' };
}
// A count sample's mass per unit as {value, unit} in a mass unit: its own, else its batch's when the batch counts in the
// same unit (the rule _sampleCostQty uses). Null for mass / volume samples or none set.
function _sampleUnitMass(s) {
  const u = String((s && s.unit) || '').trim();
  if (!s || !_smIsCountUnit(u)) return null;
  const ok = m => m && +m.value > 0 && typeof isMassUnit === 'function' && isMassUnit(m.unit) ? { value: +m.value, unit: m.unit } : null;
  const own = ok(s.unitMass); if (own) return own;
  const b = s.batchId ? (db.batches || []).find(x => x && x.id === s.batchId) : null;
  return (b && String(b.unit || '').trim().toLowerCase() === u.toLowerCase() ? ok(b.unitMass) : null) || ok(_smLotPieceMass(s, u));
}
function _sampleCostQty(s) {
  const own = { qty: s && s.quantity, unit: s && s.unit };
  const q = parseFloat(s && s.quantity), u = String((s && s.unit) || '').trim();
  if (!s || !u || !isFinite(q) || (typeof isMassUnit === 'function' && isMassUnit(u)) || (typeof isVolUnit === 'function' && isVolUnit(u))) return own;
  // Its own mass per unit first (2 Dec), then its batch's.
  const mine = typeof _batchUnitMassKg === 'function' ? _batchUnitMassKg(s) : null;
  if (mine != null) return { qty: +(q * mine).toFixed(6), unit: 'kg' };
  const b = s.batchId ? (db.batches || []).find(x => x && x.id === s.batchId) : null;
  if (!b || String(b.unit || '').trim().toLowerCase() !== u.toLowerCase() || typeof _batchUnitMassKg !== 'function') return own;
  const per = _batchUnitMassKg(b);
  return per != null ? { qty: +(q * per).toFixed(6), unit: 'kg' } : own;
}
function _sampleCostSummary(s) {
  if (!s) return null;
  if (_sampleCostMemo.has(s.id)) return _sampleCostMemo.get(s.id);
  let out = null;
  if (s.quantity != null && typeof entityEffectiveCost === 'function') {
    const f = db.formulations.find(x => x.id === s.formulationId);
    // entityEffectiveCost = manual override when set, else live computed —
    // shared with the detail Cost field so list and detail agree.
    const cq = _sampleCostQty(s);
    out = entityEffectiveCost(cq.qty, cq.unit, f, s.costOverride, s.costOverrideCcy, s.costOverrideNote);
  }
  _sampleCostMemo.set(s.id, out);
  return out;
}
// Compact cost cell/atom HTML: total + a "manual" marker when overridden
// (amber when drifted from computed), or "—" when unpriceable.
function _sampleCostCell(s) {
  return (typeof entityCostCellHtml === 'function')
    ? entityCostCellHtml(_sampleCostSummary(s), flMsg('ui.smp.sample_cost', null, "Sample cost")) : '—';
}

function _sortSamples(list) {
  return sortData(list, 'samples', (s, col) => {
    if (col === 'projectName') return _projectOfRecord(s)?.name || '';
    if (col === 'formulationName') return flFormulaNameAny(s.formulationId) || (flSampleLot(s) || {}).label || '';
    if (col === 'batchUid') return db.batches.find(x => x.id === s.batchId)?.uid || '';
    if (col === 'testsCount') return db.testResults.filter(t => t.sampleId === s.id).length;
    if (col === 'lastTested') return flLastTestedIndex().sample.get(s.id) || '';
    if (col === 'cost') { const c = _sampleCostSummary(s); return (c && c.total != null) ? c.total : -1; }
    if (col === 'expiry') { const b = db.batches.find(x => x.id === s.batchId); const f = db.formulations.find(x => x.id === s.formulationId); const iso = _sampleBestBy(s, b, f); return iso ? Date.parse(iso) : Infinity; }
    return s[col] ?? '';
  });
}

function renderSampleRows(list) {
  if (!list.length) return '<tr class="empty-row"><td colspan="15">' + flMsg('ui.sample.empty_click', null, "No samples yet. Click \"+ Add Sample\" to start.") + '</td></tr>';
  return list.map(s => {
    const f = db.formulations.find(x => x.id === s.formulationId);
    const batch = db.batches.find(x => x.id === s.batchId);
    const tests = db.testResults.filter(t => t.sampleId === s.id);
    return `<tr id="sample-row-${s.id}" data-row-id="${s.id}">
      ${bulkCheckboxTd(s.id, 'sample-tbody', _sampleSelectedIds.includes(s.id))}
      <td data-export-value="${esc(s.uid || '')}"><span onclick="event.stopPropagation()" style="margin-right:5px">${favStarHtml('sample', s.id)}</span><a style="cursor:pointer;font-family:monospace;font-size:12px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:2px 7px;color:var(--primary);text-decoration:none" onclick="navigate('sample-detail','${s.id}')" data-sample-popover-id="${s.id}">${esc(s.uid||'—')}</a>${flNameLockHtml(_projectOfRecord(s), flRowLockSpot('samples') !== 'id')}</td>
      <td>${flNameLockHtml(_projectOfRecord(s), flRowLockSpot('samples') !== 'name', true)}${s.name ? esc(s.name) : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'}</td>
      <td>${(function(){ const _pr = _projectOfRecord(s); return _pr ? `<a class="proj-chip" onclick="event.stopPropagation();navigate('project-detail','${_pr.id}')"><span data-export-skip aria-hidden="true">▣</span> ${esc(_pr.name)}${flProjLockHtml(_pr)}</a>` : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'; })()}</td>
      <td>${!s.formulationId && s.lotId ? `<span style="color:var(--text-muted)" title="${flMsg('ui.smp.lot_sample_tip', null, "A sample of a raw-material lot")}">${esc(flSampleLot(s).label)}</span>` : formulaCellHtml(s.formulationId, f?.name, 'navigateFormFromSamples')}</td>
      <td>${batchCellHtml(s.batchId, batch?.uid)}${typeof flBatchHoldTagHtml === 'function' ? flBatchHoldTagHtml(batch) : ''}</td>
      <td>${esc(s.preparedDate ||'—')}</td>
      <td>${esc(s.preparedBy||'—')}</td>
      <td style="font-variant-numeric:tabular-nums;white-space:nowrap">${s.quantity != null ? esc(String(s.quantity)) + ' <span style="font-size:11px;color:var(--dk-faint, #94a3b8)">' + esc(s.unit||'') + '</span>' : '—'}</td>
      <td>${(function(){ const iso = _sampleBestBy(s, batch, f); return iso ? (typeof shelfLifeBadgeHtml === 'function' ? shelfLifeBadgeHtml(iso) : iso) : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'; })()}</td>
      <td style="font-variant-numeric:tabular-nums;white-space:nowrap">${_sampleCostCell(s)}</td>
      <td>${sampleStatusBadge(s.status)}</td>
      <td style="font-variant-numeric:tabular-nums">${tests.length}</td>
      <td data-col="lastTested">${flLastTestedHtml(flLastTestedIndex().sample.get(s.id))}</td>
      <td data-col="actions" style="white-space:nowrap;text-align:right">${rowActionKebabHtml([
        { label: flMsg('ui.cost.edit', null, "Edit"), icon: ICON.edit, onclick: `openSampleModal('${s.id}')` },
        { label: flMsg('ui.proj.duplicate', null, "Duplicate"), icon: ICON.dup, onclick: `duplicateSampleUI('${s.id}')` },
        { label: flMsg('ui.docs.confirm_delete', null, "Delete"), icon: '<span class="fl-cross" aria-hidden="true"></span>', danger: true, onclick: `confirmDelete('sample','${s.id}','${escJsAttr(s.uid||s.id)}',event)` },
      ])}</td>
    </tr>`;
  }).join('');
}

function filterSamples() {
  _clearSampleCostMemo();
  _sampleSearchQuery = (document.getElementById('sample-search')?.value || '');
  const rawQ = _sampleSearchQuery.trim();
  let filtered = db.samples;
  const smart = (typeof runSmartFilter === 'function')
    ? runSmartFilter(rawQ, db.samples, _smartSampleView, _smartSampleVocab)
    : { filtered: db.samples, isSmart: false, error: '', analysis: null };
  if (smart.isSmart) {
    filtered = smart.filtered;
  } else if (rawQ) {
    const q = rawQ.toLowerCase();
    filtered = filtered.filter(s => {
      const f = db.formulations.find(x => x.id === s.formulationId);
      const b = db.batches.find(x => x.id === s.batchId);
      return (s.uid||'').toLowerCase().includes(q) ||
        (s.name||'').toLowerCase().includes(q) ||
        (s.preparedBy||'').toLowerCase().includes(q) ||
        (f?.name||'').toLowerCase().includes(q) ||
        (b?.uid||'').toLowerCase().includes(q) ||
        (s.lotId ? flSampleLot(s).label.toLowerCase().includes(q) : false);   // a lot sample: its material and lot number
    });
  }
  _renderSmartStatusInto('sample-search-status', smart);
  if (_sampleFilters.status.size)        filtered = filtered.filter(s => _sampleFilters.status.has(s.status));
  if (_sampleFilters.formulationId.size) filtered = filtered.filter(s => _sampleFilters.formulationId.has(s.formulationId));
  if (_sampleFilters.preparedBy.size)    filtered = filtered.filter(s => _sampleFilters.preparedBy.has(s.preparedBy));
  if (_sampleFilters.source.size)        filtered = filtered.filter(s => _sampleFilters.source.has(flSampleSource(s)));
  const sorted = _sortSamples(filtered);
  const tableRegion = document.getElementById('sample-table-region');
  if (tableRegion) tableRegion.innerHTML = _renderSampleTableHtml(sorted);
  const visualRegion = document.getElementById('sample-visual-region');
  if (visualRegion) visualRegion.innerHTML = _renderSampleVisualContent(sorted);
  applyColConfig('samp-table','samples');
  _stripeSampleRows();   // after applyColConfig — it rewrites rows and would drop the band classes
  _bulkUpdateBar(_sampleBulkRegion());   // active region (table vs cards/group)
  _updateSampleFilterBadge();
  _updateSampleHeaderCount(db.samples.length, filtered.length);
}

// Compare the selected samples — opens the Compare workspace (samples mode)
// preselected. Reuses the existing comparator (test reports across runs) so
// there's no duplicate sample-analysis surface. Samples with no test reports
// drop out (Compare is results-based); needs ≥2 with data to be useful.
function sampleBulkCompare(regionId) {
  const ids = getBulkSelected(regionId || _sampleBulkRegion());
  if (ids.length < 2) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.samples.message.toast.e07136840b", { defaultValue: "Pick at least 2 samples to compare." }) : ('Pick at least 2 samples to compare.'))); return; }
  _testCompareMode = 'samples';
  _testCompareIds = ids;
  if (typeof openTestCompare === 'function') openTestCompare();
  else navigate('test-compare');
}

function bulkDeleteSamples(_confirmed) {
  const ids = getBulkSelected('sample-tbody');
  if (!ids.length) return;
  if (!_confirmed) {
    const imp = _sampleDeleteImpact(ids);
    const tail = imp.lines.length ? `\n\n${flMsg('ui.proj.delete_also_affects', null, "This also affects:")}\n${imp.lines.join('\n')}` : '';
    confirmDataAction({ title: flMsg('ui.smp.delete_samples_q', { n: ids.length }, "Delete {{n}} sample(s)?"), message: `${flMsg('ui.docs.recover_in_trash', null, "You can recover this in Trash.")}${tail}`, confirmLabel: ids.length > 1 ? flMsg('ui.smp.delete_n', { n: ids.length }, "Delete {{n}}") : flMsg('ui.docs.confirm_delete', null, "Delete"), danger: true, onConfirm: () => bulkDeleteSamples(true) });
    return;
  }
  ids.forEach(id => deleteSample(id));
  flKeepScroll(renderSamples);
}

// Sample status enum is duplicated in two spots (the Sample modal +
// the Blend Result modal) — both use this same list. Sourcing them
// from here would be a small refactor for another pass.
const _SAMPLE_STATUSES = ['Prepared', 'In Testing', 'Completed', 'Failed', 'Discarded'];

function bulkSetSamplesStatus(regionId) {
  bulkSetStatusPicker(
    regionId || _sampleBulkRegion(),
    'sample',
    _SAMPLE_STATUSES,
    (id, patch) => updateSample(id, patch),
    renderSamples
  );
}

// ============================================================
// ACTUAL FORMULA VARIANTS — PROPOSAL vs ACTUAL DIFF
// ============================================================
// Flatten both the proposal and the canonical actual variant into
// Map<ingredientId, pct> using _flattenComposition (handles sub-formulas),
// then produce one row per leaf ingredient across the union. Each row
// carries proposed, actual, delta (% points), and a relative delta
// useful for color-coding.
// The weigh-out this composition was made from: the sample's own, or its batch's when it is inherited.
function _variantPlan(sample, batch) {
  return batch ? _batchPlannedWeighout(batch) : _samplePlannedWeighout(sample);
}
function _variantDiffRows(sample) {
  if (!sample) return null;
  const formulation = db.formulations.find(f => f.id === sample.formulationId);
  if (!formulation) return null;
  // Source priority: sample's own EXPLICIT variant → batch's actualComposition.
  // A still-pristine _autoSeeded variant doesn't qualify as explicit — it's
  // just an unmodified Pass-2 copy of the proposal that the user has never
  // touched. Treating it as an override would shadow the batch's real
  // actuals invisibly. Once the user edits any row, _autoSeeded clears and
  // the variant becomes a genuine override.
  let variant = _asmCanonicalVariant ? _asmCanonicalVariant(sample) : (sample.actualVariants || []).find(v => v.isCanonical) || (sample.actualVariants || [])[0];
  const isExplicit = variant && !variant._autoSeeded && Array.isArray(variant.composition) && variant.composition.length;
  let source = isExplicit ? 'sample' : null;
  let inheritedBatch = null;
  if (!isExplicit) {
    const batch = sample.batchId ? db.batches.find(b => b.id === sample.batchId) : null;
    if (batch && Array.isArray(batch.actualComposition) && batch.actualComposition.length) {
      variant = { id: 'batch-inherit:' + batch.id, composition: batch.actualComposition };
      source = 'batch';
      inheritedBatch = batch;
    } else if (variant && Array.isArray(variant.composition) && variant.composition.length) {
      // Pristine _autoSeeded variant with no batch override available —
      // fall back to showing it anyway so the user has something to edit.
      source = 'sample';
    } else {
      return null;
    }
  }

  const flat = (f) => {
    const out = new Map();
    if (typeof _flattenComposition === 'function') {
      const r = _flattenComposition(f);
      for (const row of r.rows) {
        if (!row.ingredientId) continue;
        const pct = (row._weight || 0) * 100;
        out.set(row.ingredientId, (out.get(row.ingredientId) || 0) + pct);
      }
    } else {
      (f.composition || []).forEach(c => {
        if (!c.ingredientId) return;
        const amt = parseFloat(c.amount);
        if (!isNaN(amt)) out.set(c.ingredientId, (out.get(c.ingredientId) || 0) + amt);
      });
    }
    // Strip fp noise so 28.5 + 0.0000003 doesn't look like a deviation
    for (const [k, v] of out) out.set(k, parseFloat(v.toFixed(4)));
    return out;
  };

  const _mix = f => typeof flMixRows === 'function' ? Object.assign({}, f, { composition: flMixRows(f.composition) }) : f;   // a wick in any unit: not in the mix (27f)
  const proposed = flat(_mix(_weighedPlan(_variantPlan(sample, inheritedBatch)) || formulation));   // weighed against weighed, as on a batch (24 Dec)
  const actual = flat(_mix({ id: 'variant:' + variant.id, composition: variant.composition }));

  const allIds = new Set([...proposed.keys(), ...actual.keys()]);
  const rows = [];
  for (const ingId of allIds) {
    const p = proposed.get(ingId) || 0;
    const a = actual.get(ingId) || 0;
    const delta = parseFloat((a - p).toFixed(4));
    const relDelta = p > 0 ? Math.abs(delta) / p : (a > 0 ? 1 : 0);
    const ing = db.ingredients.find(i => i.id === ingId);
    // Look up deviation flag from the variant's row (top-level only,
    // not via flatten — sub-formula rows in a variant carry their
    // own annotations at the sub-formula level, not per leaf).
    const variantRow = (variant.composition || []).find(c => c.ingredientId === ingId);
    rows.push({
      ingredientId: ingId,
      name: ing?.name || ingId,
      proposedPct: p,
      actualPct: a,
      delta,
      relDelta,
      hasChange: Math.abs(delta) > 0.001,
      devReason: variantRow?.devReason || '',
      devNote: variantRow?.devNote || '',
      // Δ in grams using sample.quantity when unit is mass
      deltaG: _variantDeltaGrams(sample, delta),
    });
  }
  // Biggest deviations first; ties (all of them when it matches) in recipe order, as the weigh-out and as-prepared
  // tables list them (Jun, 2 Dec: oil above wax here, wax above oil there). allIds is the recipe's order, extras last.
  const _ord = new Map([...allIds].map((id, i) => [id, i]));
  const _dev = r => r.hasChange ? Math.abs(r.delta) : 0;
  rows.sort((x, y) => _dev(y) - _dev(x) || _ord.get(x.ingredientId) - _ord.get(y.ingredientId));
  const changedCount = rows.filter(r => r.hasChange).length;
  return { rows, changedCount, variant, formulation, source, inheritedBatch };
}

// Convert a Δ% into grams using the sample's quantity. Returns null
// when the sample has no quantity or uses a volume unit (would need
// rolled-up density to be accurate — we'd rather show nothing than
// fake a number).
function _variantDeltaGrams(sample, deltaPct) {
  if (!sample || sample.quantity == null) return null;
  const qty = parseFloat(sample.quantity);
  if (!isFinite(qty)) return null;
  const u = String(sample.unit || '').toLowerCase();
  let qtyG = null;
  if (u === 'g')  qtyG = qty;
  else if (u === 'kg') qtyG = qty * 1000;
  else if (u === 'mg') qtyG = qty / 1000;
  // volume units → skip; density rollup would be more honest
  if (qtyG == null) return null;
  return parseFloat((deltaPct / 100 * qtyG).toFixed(4));
}

// ---- Planned weigh-out (Tier 1, sample mirror of the batch panel) ----
// Scales the sample's linked formula to its quantity so a technician
// preparing the sample directly from the recipe gets concrete amounts.
function _samplePlannedWeighout(sample) {
  if (!sample) return { available: false, reason: 'no-sample' };
  const f = db.formulations.find(x => x.id === sample.formulationId);
  if (!f || !Array.isArray(f.composition) || !f.composition.length) return { available: false, reason: 'no-formula' };
  let qty = parseFloat(sample.quantity);
  if (!isFinite(qty) || qty <= 0) return { available: false, reason: 'no-qty', formula: f };
  let unit = (sample.unit || '').trim();
  // A count sample (1 candle) weighs out through its mass per unit, as its cost does (2 Dec: the sheet asked for g).
  const um = _sampleUnitMass(sample);
  const _count = um ? qty : null;
  if (um) { qty = +(qty * um.value).toFixed(6); unit = um.unit; }
  if (typeof scaleCompositionToBatch !== 'function') return { available: false, reason: 'no-fn' };
  const scaled = scaleCompositionToBatch(f, qty, unit, { count: _count });   // 2 candles: 2 wicks (3 Dec)
  if (!scaled) return { available: false, reason: 'bad-unit', unit, qty, formula: f };
  const rows = [];
  let total = 0, nominalTotal = 0, correctedAny = false;
  f.composition.forEach(c => {
    const rawAmt = scaled.byRow.get(c);
    const pc = (typeof correctAmountForPurity === 'function') ? correctAmountForPurity(c, rawAmt, sample.lotPins || null) : { amount: rawAmt, purity: null, activeAmount: rawAmt };
    const amt = pc.amount;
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
    const lotDev = (_ingRow && pc.purity != null && !pc.lotBasis && typeof lotPurityDeviation === 'function') ? lotPurityDeviation(_ingRow, { amount: amt }) : null;
    // The key matches each as-prepared row to its planned one (2 Dec: without it every actual read "+ not in recipe").
    const key = c.formulationId ? ('f:' + c.formulationId) : (c.ingredientId ? ('i:' + c.ingredientId) : '');
    rows.push({ key, name, amount: amt, comp: c, purity: pc.purity, activeAmount: pc.activeAmount, lotDev, lotBasis: pc.lotBasis || null,
      pieces: scaled.pieces && scaled.pieces.has(c) ? scaled.pieces.get(c) : null, pieceUnit: c.unit || '', counted: _cntd });
  });
  const qs = (typeof applyQsBalance === 'function') ? applyQsBalance(rows, qty) : { qsApplied: false, qsShort: false };
  if (qs.qsApplied) total = rows.reduce((s, r) => s + ((r.amount != null && isFinite(r.amount) && !(scaled.counted && scaled.counted.has(r.comp))) ? r.amount : 0), 0);
  return { available: true, unit: scaled.unit, qty, rows, total, nominalTotal, correctedAny, qsApplied: qs.qsApplied, qsShort: qs.qsShort, anyNull: scaled.anyNull, formula: f };
}

function _sampleWeighoutPanelHtml(sample) {
  const w = _samplePlannedWeighout(sample);
  const v = (sample.actualVariants || []).find(x => x.isCanonical) || (sample.actualVariants || [])[0];
  const actuals = (v && Array.isArray(v.composition)) ? v.composition : [];
  const formula = (w && w.formula) || (sample.formulationId ? db.formulations.find(f => f.id === sample.formulationId) : null);
  return renderWeighoutPanel(w, actuals, formula, `copyPlannedToSampleVariant('${sample.id}')`, 'sample');
}

// Refresh just the sample weigh-out panel (Planned/Actual/Δ) without touching
// the variant editor inputs — keeps focus while the user types actuals.
function _refreshSampleWeighout(sampleId) {
  const el = document.getElementById('sm-weighout-' + sampleId);
  const s = getSample(sampleId);
  if (el && s) el.innerHTML = _sampleWeighoutPanelHtml(s);
}

// Seed the canonical as-prepared variant from the planned weigh-out.
// Persist a sample variant/composition edit AND enqueue a cloud sync — the
// as-prepared variants are shared lab data. These inline editors mutate the
// sample in place and previously only saveDB()'d locally, so edits never
// reached other workspace members.
function _smpSyncSave(s) { _persistAndSync('sample', s); }   // see _persistAndSync (db.js)

function copyPlannedToSampleVariant(sampleId) {
  const s = getSample(sampleId);
  const w = _samplePlannedWeighout(s);
  if (!w.available) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.samples.message.toast.13cc814f61", { defaultValue: "Planned weigh-out needs a sample quantity in a mass/volume unit and a linked formula." }) : ('Planned weigh-out needs a sample quantity in a mass/volume unit and a linked formula.'))); return; }
  const doCopy = () => {
    if (!s.actualVariants) s.actualVariants = [];
    const comp = w.rows.map(r => {
      const c = r.comp;
      const row = { unit: w.unit, role: c.role || '', devReason: '', devNote: '' };
      if (c.formulationId) row.formulationId = c.formulationId;
      else if (c.ingredientId) row.ingredientId = c.ingredientId;
      row.amount = (r.amount != null && isFinite(r.amount)) ? _weighRound(r.amount) : '';
      if (r.counted && r.pieces != null) { row.amount = r.pieces; row.unit = c.unit || 'piece'; }   // 10 wicks, logged as pieces, not 5 g (27e)
      return row;
    });
    let v = s.actualVariants.find(x => x.isCanonical) || s.actualVariants[0];
    if (v) { v.composition = comp; v._autoSeeded = false; }
    else {
      s.actualVariants.push({ id: uid(), createdAt: now(), notes: '', name: w.formula ? `${flMsg('ui.smp.variant_named', {name: w.formula.name}, "Variant — {{name}}")}` : flMsg('ui.smp.formula_variant', null, "Formula Variant"), composition: comp, isCanonical: true, _autoSeeded: false });
    }
    _smpSyncSave(s);
    const wrap = document.getElementById('sm-variants');
    if (wrap) wrap.innerHTML = _smVariantsInnerHtml(sampleId);
    _refreshSampleWeighout(sampleId);
  };
  const hasExplicit = (s.actualVariants || []).some(v => Array.isArray(v.composition) && v.composition.length && !v._autoSeeded);
  if (hasExplicit) {
    confirmDataAction({ title: flMsg('ui.bat.replace_actual_q', null, "Replace as-prepared?"), message: flMsg('ui.smp.replace_msg', null, "This sample already has an as-prepared variant. Replace its composition with the planned weigh-out amounts?"), confirmLabel: flMsg('ui.sv.replace', null, "Replace"), danger: true, onConfirm: doCopy });
  } else {
    doCopy();
  }
}

// The sample's own as-prepared composition (35t). Its actual-formula variants
// (how this sample deviated from its formula) were visible only inside Edit
// Sample; a batch's counterpart already has a card on its page. Shown only when
// a variant was entered by hand: most samples carry an auto-seeded copy of the
// formula, which says nothing new.
function _sampleAsPreparedCardHtml(s) {
  const explicit = (s && s.actualVariants || []).some(v => v && !v._autoSeeded && Array.isArray(v.composition) && v.composition.length);
  if (!explicit) return '';
  const body = renderVariantDiff(s.id, { readOnly: true });
  if (!body) return '';
  return `<div class="card" style="margin-bottom:16px">
    <div class="card-header"><h2>${flMsg('ui.smp.as_prepared_comp', null, "As-prepared composition")}</h2><button class="btn btn-secondary btn-sm" onclick="openSampleModal('${escJsAttr(s.id)}')" title="${flMsg('ui.smp.edit_as_prepared', null, "Edit the as-prepared variants in Edit Sample")}">${ICON.edit} ${flMsg('ui.sup.action_edit', null, "Edit")}</button></div>
    <div class="card-body">${body}</div>
  </div>`;
}

// The as-prepared editor right under the weigh-out (both in grams, same order), the % check after it (Jun, 2 Dec: "Yes,
// move it"; the check had sat between them).
function _smVariantsInnerHtml(sampleId) {
  return renderVariantCards(sampleId) + `<div id="sm-variant-diff">${renderVariantDiff(sampleId)}</div>`;
}
function renderVariantDiff(sampleId, opts) {
  const readOnly = !!(opts && opts.readOnly);   // the sample page's card (35t): no Sync button there
  const sample = getSample(sampleId);
  const diff = _variantDiffRows(sample);
  if (!diff) return '';
  const { rows, changedCount, variant, source, inheritedBatch } = diff;
  const dColor = (r) => {
    if (!r.hasChange) return 'var(--dk-faint, #94a3b8)';
    if (r.relDelta < 0.05) return 'var(--dk-green-fg, #15803d)';   // <5% relative — within tolerance
    if (r.relDelta < 0.20) return 'var(--dk-amber-fg, #b45309)';   // 5–20% — notable
    return 'var(--dk-red-fg, #b91c1c)';                           // ≥20% — large
  };
  const dBg = (r) => {
    if (!r.hasChange) return 'transparent';
    if (r.relDelta < 0.05) return 'var(--dk-green-bg, #f0fdf4)';
    if (r.relDelta < 0.20) return 'var(--dk-amber-bg, #fffbeb)';
    return 'var(--dk-red-bg, #fef2f2)';
  };
  const fmt = (n, signed) => {
    if (n == null) return '';
    const s = (signed && n > 0 ? '+' : '') + n.toFixed(2);
    return s;
  };
  // Only sample-level overrides have a Sync button here; for inherited
  // batch values, the Sync button lives on the batch detail page where
  // the actual is actually authored.
  const headerRight = !readOnly && changedCount > 0 && source === 'sample'
    ? `<button type="button" class="btn btn-secondary btn-sm" onclick="syncProposalFromVariant('${sampleId}')" title="${flMsg('ui.smp.sync_tip', null, "Overwrite the linked formula with this as-prepared variant.")}">${flMsg('ui.smp.sync_proposal', null, "⇒ Sync proposal to actual")}</button>`
    : '';
  const headerCenter = changedCount === 0
    ? `<span style="font-size:11px;color:var(--dk-green-fg, #15803d)">${flMsg('ui.smp.matches_proposal', null, "✓ Matches the proposal exactly")}</span>`
    : `<span style="font-size:11px;color:var(--dk-amber-fg, #b45309)">${flMsg('ui.smp.deviates', { n: changedCount }, "{{n}} ingredient(s) deviate(s) from the proposal")}</span>`;
  const sourceBadge = source === 'batch' && inheritedBatch
    ? `<span style="font-size:10.5px;background:var(--dk-blue-bg, #eff6ff);color:var(--dk-blue-fg, #1e40af);border:1px solid var(--dk-blue-line, #bfdbfe);padding:1px 6px;border-radius:3px;cursor:pointer" onclick="navigate('batch-detail','${inheritedBatch.id}')" title="${flMsg('ui.smp.inherited_tip', null, "Inherited from this batch's as-prepared composition. To edit, open the batch and change its Composition card.")}"><span class="fl-ar fl-undo" aria-hidden="true"></span> ${flMsg('ui.smp.inherited_batch', { uid: esc(inheritedBatch.uid || inheritedBatch.id) }, "Inherited from batch {{uid}}")}</span>`
    : '';
  return `
  <div style="border:1px solid var(--dk-line-soft, #e2e8f0);border-radius:8px;padding:12px 14px;margin-bottom:10px;background:var(--dk-surface, #fff)">
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap">
      <span style="font-size:13px;font-weight:600;color:var(--dk-text, #0f172a)">${flMsg('ui.smp.vs_title', null, "⇄ Proposal vs As-prepared")}</span>
      ${sourceBadge}
      <span style="margin-left:auto">${headerCenter}</span>
      ${headerRight}
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:12px">
      <thead><tr style="background:var(--dk-subtle, #f8fafc)">
        <th style="padding:5px 8px;text-align:left;color:var(--dk-text-3, #475569);font-weight:400">${flMsg('ui.col.ingredient', null, "Ingredient")}</th>
        <th style="padding:5px 8px;text-align:right;color:var(--dk-text-3, #475569);font-weight:400" title="${flMsg('ui.smp.proposed_tip', null, "From the linked formula's composition, flattened over any sub-formulas")}">${flMsg('ui.smp.col_proposed', null, "Proposed %")}</th>
        <th style="padding:5px 8px;text-align:right;color:var(--dk-text-3, #475569);font-weight:400" title="${flMsg('ui.smp.actual_tip', null, "From this sample's canonical actualVariant, flattened over any sub-formulas")}">${flMsg('ui.smp.col_actual', null, "Actual %")}</th>
        <th style="padding:5px 8px;text-align:right;color:var(--dk-text-3, #475569);font-weight:400">Δ %</th>
        ${rows.some(r => r.deltaG != null) ? `<th style="padding:5px 8px;text-align:right;color:var(--dk-text-3, #475569);font-weight:400" title="${flMsg('ui.smp.delta_g_tip', null, "Δ converted to grams using the sample's quantity. Only shown for mass-unit samples.")}">Δ g</th>` : ''}
        <th style="padding:5px 8px;text-align:left;color:var(--dk-text-3, #475569);font-weight:400">${flMsg('ui.smp.col_flag', null, "Flag")}</th>
      </tr></thead>
      <tbody>
        ${rows.map(r => `<tr style="background:${dBg(r)}">
          <td style="padding:4px 8px">${esc(r.name)}</td>
          <td style="padding:4px 8px;text-align:right;font-variant-numeric:tabular-nums;color:var(--dk-muted, #64748b)">${fmt(r.proposedPct)}</td>
          <td style="padding:4px 8px;text-align:right;font-variant-numeric:tabular-nums;color:var(--dk-text, #0f172a);font-weight:${r.hasChange ? 600 : 400}">${fmt(r.actualPct)}</td>
          <td style="padding:4px 8px;text-align:right;font-variant-numeric:tabular-nums;color:${dColor(r)};font-weight:${r.hasChange ? 600 : 400}">${r.hasChange ? fmt(r.delta, true) : '—'}</td>
          ${rows.some(rr => rr.deltaG != null) ? `<td style="padding:4px 8px;text-align:right;font-variant-numeric:tabular-nums;color:${dColor(r)}">${r.deltaG != null && r.hasChange ? fmt(r.deltaG, true) : ''}</td>` : ''}
          <td style="padding:4px 8px;color:var(--dk-muted, #64748b);font-size:11px">${r.devReason ? `<span title="${esc(r.devNote || '')}" style="background:var(--dk-amber-bg2, #fef3c7);color:var(--dk-amber-fg, #78350f);padding:1px 6px;border-radius:3px">${esc(_VARIANT_DEVIATION_LABELS[r.devReason] || r.devReason)}</span>` : ''}</td>
        </tr>`).join('')}
      </tbody>
    </table>
  </div>`;
}

// Overwrite the linked formula's composition with the canonical
// actualVariant's. Confirms with a summary of which ingredients
// change and by how much. Audit log captures the action.
function syncProposalFromVariant(sampleId, _confirmed) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  const sample = getSample(sampleId);
  const diff = _variantDiffRows(sample);
  if (!diff || !diff.changedCount) return;
  const { rows, changedCount, variant, formulation } = diff;
  const changes = rows.filter(r => r.hasChange).slice(0, 8)
    .map(r => `  • ${esc(r.name)}: ${r.proposedPct.toFixed(2)}% <span class="fl-ar fl-ar-e"></span> ${r.actualPct.toFixed(2)}% (${(r.delta > 0 ? '+' : '') + r.delta.toFixed(2)})`)
    .join('\n');
  const more = changedCount > 8 ? `\n  ${flMsg('ui.sup.and_more', {n: changedCount - 8}, "…and {{n}} more")}` : '';
  if (!_confirmed) { confirmDataAction({ title: flMsg('ui.smp.sync_title', null, "Sync formula to variant"), message: `${flMsg('ui.smp.sync_msg_pre', { name: esc(formulation.name) }, 'Sync "{{name}}" to match this as-prepared variant?')}\n\n${changes}${more}\n\n${flMsg('ui.smp.sync_msg_post', null, "The formula's composition will be overwritten. Other samples using this formula will continue to reference the same recipe (which now matches the actual).")}`, confirmLabel: flMsg('ui.smp.sync_btn', null, "Sync"), onConfirm: () => syncProposalFromVariant(sampleId, true) }); return; }
  // Clone the variant's composition (strip variant-only fields like
  // devReason/devNote so the proposal stays a clean recipe — the
  // deviation log lives on the sample, not the recipe).
  formulation.composition = _asPreparedRecipe(variant.composition, _variantPlan(sample, diff.inheritedBatch));
  if (typeof _audit === 'function') {
    _audit('update', 'formulation', formulation.id,
      `Synced composition from sample "${sample.uid}" canonical variant (${changedCount} ingredient${changedCount === 1 ? '' : 's'} changed)`);
  }
  if (typeof now === 'function') formulation.updatedAt = now();
  saveDB();
  if (typeof _proHook === 'function') _proHook('formulation', 'update', formulation);   // sync overwritten recipe
  // Re-render the variant section so the diff panel updates (now should
  // show "Matches the proposal exactly")
  const wrap = document.getElementById('sm-variants');
  if (wrap) wrap.innerHTML = renderVariantDiff(sampleId) + renderVariantCards(sampleId);
}

// ============================================================
// ACTUAL FORMULA VARIANTS
// ============================================================
function renderVariantCards(sampleId) {
  const s = getSample(sampleId);
  if (!s) return '';
  const variants = s.actualVariants || [];
  if (!variants.length) return `<p style="color:var(--dk-faint, #94a3b8);font-size:13px;margin:4px 0 0">${flMsg('ui.smp.no_variants', null, 'No variants yet. Click "+ Add Variant" to create one based on the linked formula.')}</p>`;
  return variants.map(v => renderVariantCard(sampleId, v)).join('');
}

function renderVariantCard(sampleId, variant) {
  const comp = variant.composition || [];
  // "Canonical" = the as-prepared truth for this sample. Downstream tools
  // (DOE Matrix "Use measured composition") read from this one when several
  // variants exist on the same sample.
  const isCanon = !!variant.isCanonical;
  return `
  <div id="vc-${variant.id}" style="border:1px solid ${isCanon ? '#fbbf24' : '#e2e8f0'};border-radius:8px;padding:12px 14px;margin-bottom:10px;background:${isCanon ? 'var(--dk-amber-bg, #fffbeb)' : 'var(--dk-subtle, #f8fafc)'}">
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap">
      <button class="btn btn-secondary btn-sm" onclick="setVariantCanonical('${sampleId}','${variant.id}')" title="${isCanon ? flMsg('ui.smp.canon_tip', null, "This is the as-prepared (canonical) composition for this sample. Downstream tools (DOE Matrix, etc.) read from this variant.") : flMsg('ui.smp.mark_canon_tip', null, "Mark this variant as the as-prepared composition for this sample. Other variants on this sample will be unmarked.")}" style="${isCanon ? 'background:#fbbf24;border-color:#f59e0b;color:#7c2d12' : ''}">${isCanon ? '★' : '☆'} ${isCanon ? flMsg('ui.smp.as_prepared_btn', null, "As-prepared") : flMsg('ui.smp.mark_as_prepared', null, "Mark as as-prepared")}</button>
      <input type="text" value="${esc(variant.name)}" onchange="saveVariantField('${sampleId}','${variant.id}','name',this.value)"
        style="flex:1;min-width:160px;padding:5px 9px;border:1px solid var(--border);border-radius:5px;font-size:13px;font-weight:600;background:var(--dk-surface, #fff)" placeholder="${flMsg('ui.smp.variant_name', null, "Variant name…")}" />
      <button class="btn btn-secondary btn-sm" onclick="promoteVariantToLibrary('${sampleId}','${variant.id}')" title="${flMsg('ui.smp.register_tip', null, "Register as new formula in Formula Library")}">${flMsg('ui.smp.register_library', null, "≡ Register to Library")}</button>
      <button class="btn btn-danger btn-sm" onclick="deleteSampleVariant('${sampleId}','${variant.id}')">${flMsg('ui.test.delete_x', null, "✕ Delete")}</button>
    </div>
    <div style="overflow-x:auto;border-radius:6px;border:1px solid var(--dk-line-soft, #e2e8f0)">
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        <thead><tr style="background:var(--dk-raised, #f1f5f9)">
          <th style="padding:5px 8px;text-align:left;color:var(--dk-text-3, #475569);font-weight:400">${flMsg('ui.col.ingredient', null, "Ingredient")}</th>
          <th style="padding:5px 8px;text-align:left;color:var(--dk-text-3, #475569);font-weight:400">${flMsg('ui.col.amount', null, "Amount")}</th>
          <th style="padding:5px 8px;text-align:left;color:var(--dk-text-3, #475569);font-weight:400">${flMsg('ui.col.unit', null, "Unit")}</th>
          <th style="padding:5px 8px;text-align:left;color:var(--dk-text-3, #475569);font-weight:400">${flMsg('ui.col.role', null, "Role")}</th>
          <th style="padding:5px 8px;text-align:left;color:var(--dk-text-3, #475569);font-weight:400" title="${flMsg('ui.smp.deviation_tip', null, "Why this row's amount differs from the proposal. Useful for QA audit trails — picking a reason flags the row as an intentional deviation.")}">${flMsg('ui.smp.deviation', null, "Deviation")}</th>
          <th style="padding:5px 8px;width:28px"></th>
        </tr></thead>
        ${typeof _composRoleDatalistHtml === 'function' ? _composRoleDatalistHtml('vc-role-list-' + variant.id) : ''}
        <tbody id="vc-tbody-${variant.id}">
          ${comp.map((c, i) => renderVariantIngRow(sampleId, variant.id, c, i)).join('')}
          ${!comp.length ? `<tr><td colspan="6" style="padding:10px;text-align:center;color:var(--dk-faint, #94a3b8);font-size:12px">${flMsg('ui.smp.no_ingredients', null, 'No ingredients — click "+ Add Ingredient" below.')}</td></tr>` : ''}
        </tbody>
      </table>
    </div>
    <div style="margin-top:8px;display:flex;gap:8px;align-items:flex-start">
      <button class="btn btn-secondary btn-sm" onclick="addVariantIngredient('${sampleId}','${variant.id}')">${flMsg('ui.smp.add_ingredient', null, "+ Add Ingredient")}</button>
      <textarea onchange="saveVariantField('${sampleId}','${variant.id}','notes',this.value)"
        placeholder="${flMsg('ui.smp.variant_notes', null, "Notes on this variant…")}"
        style="flex:1;padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:12px;resize:vertical;min-height:30px">${esc(variant.notes||'')}</textarea>
    </div>
  </div>`;
}

// Deviation reasons — kept short + canonical so analytics on QA log
// can roll them up later. "" = no flag (the default; row is presumed
// to match the proposal exactly). "other" pairs with the free-text
// note field to keep the long tail capturable without polluting the
// dropdown.
const _VARIANT_DEVIATION_REASONS = [
  '',
  'scale-precision',
  'substitution',
  'lot-variation',
  'spillage',
  'evaporation',
  'rounding',
  'other',
];
const _VARIANT_DEVIATION_LABELS = {
  '':                flMsg('ui.smp.dev_none', null, "No deviation"),
  'scale-precision': flMsg('ui.smp.dev_scale', null, "Scale precision"),
  'substitution':    flMsg('ui.smp.dev_substitution', null, "Substitution"),
  'lot-variation':   flMsg('ui.smp.dev_lot', null, "Lot variation"),
  'spillage':        flMsg('ui.smp.dev_spillage', null, "Spillage"),
  'evaporation':     flMsg('ui.smp.dev_evaporation', null, "Evaporation"),
  'rounding':        flMsg('ui.smp.dev_rounding', null, "Rounding"),
  'other':           flMsg('ui.dash.addmenu.other', null, "Other"),
};

function renderVariantIngRow(sampleId, variantId, c, idx) {
  // Combined dropdown: Ingredients OR Sub-formulas. Mirrors the proposal's
  // composition model so a variant can faithfully record "we substituted
  // the Base Premix for Premix-B" instead of having to flatten it. The
  // currently-edited sample's own formulation is excluded from the
  // sub-formula list to prevent self-reference (and the modal's open
  // sample's id isn't known here, so we filter by "anything that would
  // be a cycle from the sample's formulation"; falls back to the
  // app-wide MAX_NESTING_DEPTH guard inside _flattenComposition).
  const sample = getSample(sampleId);
  const parentFormId = sample?.formulationId || null;
  const subFormulas = (db.formulations || []).filter(f => {
    if (parentFormId && f.id === parentFormId) return false;
    // Best-effort cycle/depth gate — hasCycle handles direct + indirect
    if (parentFormId && typeof hasCycle === 'function' && hasCycle(parentFormId, f.id)) return false;
    return true;
  });
  const selectedKey = c.formulationId ? ('f:' + c.formulationId) : (c.ingredientId ? ('i:' + c.ingredientId) : '');
  const ingOpts = flSortByLabel(db.ingredients, 'name').map(i => `<option value="i:${i.id}" ${selectedKey===('i:'+i.id)?'selected':''}>${esc(i.name)}</option>`).join('');
  const formOpts = flSortByLabel(subFormulas, 'name').map(f => `<option value="f:${f.id}" ${selectedKey===('f:'+f.id)?'selected':''}>↳ ${esc(f.name)}</option>`).join('');
  // Inline cell editor — use the canonical composition unit picker so
  // lb / oz / tsp / gal / length units / "each" / user-defined customs
  // are all available, not just the legacy 11-item hardcoded list. Drop
  // the "+ Define new unit…" option (inline onchange has no modal
  // handler; users add custom units from the formula edit instead).
  const unitOpts = (typeof _compositionUnitOptions === 'function')
    ? _compositionUnitOptions(c.unit || 'wt%', { allowDefine: false })
    : ['wt%','vol%','g','kg','mg','lb','oz','mL','L','mmol','mol','ppm','ppb'].map(u => `<option value="${u}" ${(c.unit||'wt%')===u?'selected':''}>${u}</option>`).join('');
  const devReason = c.devReason || '';
  const devOpts = _VARIANT_DEVIATION_REASONS.map(r => `<option value="${r}" ${devReason===r?'selected':''}>${esc(_VARIANT_DEVIATION_LABELS[r])}</option>`).join('');
  // Show the free-text note only when a reason is picked — keeps the
  // row compact for the common case (no deviation flagged).
  const devNoteCell = devReason
    ? `<input type="text" value="${esc(c.devNote||'')}" onchange="saveVariantIng('${sampleId}','${variantId}',${idx},'devNote',this.value,this)" placeholder="${devReason === 'other' ? flMsg('ui.smp.specify_ellipsis', null, "specify…") : flMsg('ui.smp.note_optional', null, "note (optional)")}" style="width:100%;margin-top:3px;font-size:11.5px;padding:2px 5px;border:1px solid var(--border);border-radius:4px" />`
    : '';
  const _vList = (((getSample(sampleId) || {}).actualVariants || []).find(x => x.id === variantId) || {}).composition || [];
  return `<tr data-row-tag="${esc(flRowTag(_vList, idx))}">
    <td style="padding:4px 6px"><select onchange="setVariantIngRef('${sampleId}','${variantId}',${idx},this.value,this)" style="width:100%;font-size:12px;padding:3px 4px;border:1px solid var(--border);border-radius:4px" title="${flMsg('ui.smp.pick_ref_tip', null, "Pick an ingredient or a sub-formula. A sub-formula row (↳) carries its own composition.")}"><option value="">${flMsg('ui.ingf.select', null, "— Select —")}</option>${ingOpts ? `<optgroup label="${flMsg('ui.col.ingredients', null, "Ingredients")}">${ingOpts}</optgroup>` : ''}${formOpts ? `<optgroup label="${flMsg('ui.smp.sub_formulas', null, "Sub-formulas")}">${formOpts}</optgroup>` : ''}</select></td>
    <td style="padding:4px 6px"><input type="number" step="0.001" min="0" value="${esc(c.amount ||'')}" onchange="saveVariantIng('${sampleId}','${variantId}',${idx},'amount',this.value,this)" style="width:72px;font-size:12px;padding:3px 5px;border:1px solid var(--border);border-radius:4px" /></td>
    <td style="padding:4px 6px"><select class="fl-unit-select" onchange="saveVariantIng('${sampleId}','${variantId}',${idx},'unit',this.value,this)" style="font-size:12px;padding:3px 4px;border:1px solid var(--border);border-radius:4px">${unitOpts}</select></td>
    <td style="padding:4px 6px"><input type="text" list="vc-role-list-${esc(variantId)}" value="${esc(c.role||'')}" onchange="saveVariantIng('${sampleId}','${variantId}',${idx},'role',this.value,this)" placeholder="${flMsg('ui.smp.role_placeholder', null, "role…")}" style="width:80px;font-size:12px;padding:3px 5px;border:1px solid var(--border);border-radius:4px" /></td>
    <td style="padding:4px 6px;min-width:130px">
      <select onchange="setVariantDeviation('${sampleId}','${variantId}',${idx},this.value,this)" style="width:100%;font-size:12px;padding:3px 4px;border:1px solid var(--border);border-radius:4px;background:${devReason ? 'var(--dk-amber-bg2, #fef3c7)' : 'var(--dk-surface, #fff)'}">${devOpts}</select>
      ${devNoteCell}
    </td>
    <td style="padding:4px 6px;text-align:center;vertical-align:top"><button onclick="removeVariantIng('${sampleId}','${variantId}',${idx},false,this)" style="background:none;border:none;cursor:pointer;color:var(--dk-red-fg, #ef4444);font-size:15px;line-height:1;padding:2px"><span class="fl-cross" aria-hidden="true"></span></button></td>
  </tr>`;
}

function addSampleVariant(sampleId) {
  const s = getSample(sampleId);
  if (!s) return;
  const baseForm = db.formulations.find(x => x.id === document.getElementById('sm-form')?.value || s.formulationId);
  if (!s.actualVariants) s.actualVariants = [];
  // First variant on a sample auto-claims "canonical" so downstream tools
  // (DOE Matrix Use measured) have something to read without forcing the
  // user to click anything extra.
  const isFirst = s.actualVariants.length === 0;
  s.actualVariants.push({
    id: uid(), createdAt: now(), notes: '',
    name: baseForm ? `Variant — ${baseForm.name}` : flMsg('ui.smp.formula_variant', null, "Formula Variant"),
    composition: baseForm ? JSON.parse(JSON.stringify(baseForm.composition || [])) : [],
    isCanonical: isFirst,
  });
  _smpSyncSave(s);
  document.getElementById('sm-variants').innerHTML = _smVariantsInnerHtml(sampleId);
}

function deleteSampleVariant(sampleId, variantId, _confirmed) {
  if (!_confirmed) { confirmDataAction({ title: flMsg('ui.smp.delete_variant_q', null, "Delete this formula variant?"), message: flMsg('ui.bak.delete_msg', null, "This can't be undone."), confirmLabel: flMsg('ui.bak.delete_permanently', null, "Delete permanently"), danger: true, onConfirm: () => deleteSampleVariant(sampleId, variantId, true) }); return; }
  const s = getSample(sampleId);
  if (!s) return;
  const wasCanon = (s.actualVariants || []).find(v => v.id === variantId)?.isCanonical;
  s.actualVariants = (s.actualVariants || []).filter(v => v.id !== variantId);
  // If we deleted the canonical variant, promote the first remaining one
  // so downstream tools always have something to point at.
  if (wasCanon && s.actualVariants[0]) s.actualVariants[0].isCanonical = true;
  _smpSyncSave(s);
  document.getElementById('sm-variants').innerHTML = _smVariantsInnerHtml(sampleId);
}

// Mark one variant as canonical (the as-prepared truth). Unmarks any other
// variants on the same sample so there's exactly one canonical at a time.
function setVariantCanonical(sampleId, variantId) {
  const s = getSample(sampleId);
  if (!s) return;
  (s.actualVariants || []).forEach(v => { v.isCanonical = (v.id === variantId); });
  _smpSyncSave(s);
  document.getElementById('sm-variants').innerHTML = _smVariantsInnerHtml(sampleId);
}

function saveVariantField(sampleId, variantId, field, value) {
  const s = getSample(sampleId);
  const v = (s?.actualVariants || []).find(x => x.id === variantId);
  if (v) { v[field] = value; _smpSyncSave(s); }
}

// Redraw one variant's rows (a row changed elsewhere, 11v).
function _variantRowsRedraw(sampleId, variantId) {
  const s = getSample(sampleId);
  const v = (s?.actualVariants || []).find(x => x.id === variantId);
  const tbody = document.getElementById('vc-tbody-' + variantId);
  if (v && tbody) tbody.innerHTML = (v.composition || []).map((c, i) => renderVariantIngRow(sampleId, variantId, c, i)).join('');
}
function saveVariantIng(sampleId, variantId, idx, field, value, el) {
  const s = getSample(sampleId);
  const v = (s?.actualVariants || []).find(x => x.id === variantId);
  idx = flRowAt(v?.composition, idx, el, () => _variantRowsRedraw(sampleId, variantId));   // the row by its tag (11v)
  if (v?.composition?.[idx] != null) {
    // Inline-cell variant amounts persist on each change — there's no
    // submit gate to validate at, so we guard here. A negative weight in
    // an as-prepared variant would corrupt diff panels and weigh-out
    // calculations downstream.
    if (field === 'amount') {
      const parsed = parseFloat(value);
      if (Number.isFinite(parsed) && parsed < 0) {
        toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.samples.message.toast.c5f306d102", { defaultValue: "Amount can’t be negative." }) : ('Amount can’t be negative.')));
        if (typeof renderVariantCards === 'function') {
          const host = document.getElementById('sm-variants');
          if (host) host.innerHTML = _smVariantsInnerHtml(sampleId);
        }
        return;
      }
    }
    v.composition[idx][field] = value;
    // First user edit "promotes" the variant from pristine auto-seed
    // to a real override — _autoSeeded clears so the lookup chain
    // starts respecting it over any batch-level actual.
    v._autoSeeded = false;
    _smpSyncSave(s);
    // Live-refresh just the diff panel so deltas update as the user
    // types amounts without re-rendering the editor (focus stays put).
    if (v.isCanonical) {
      const diffEl = document.getElementById('sm-variant-diff');
      if (diffEl) diffEl.innerHTML = renderVariantDiff(sampleId);
      if (field === 'amount' || field === 'unit') _refreshSampleWeighout(sampleId);
    }
  }
}

// Set a variant row's reference — either an ingredient (i:<id>) or a
// sub-formula (f:<id>). Writes the appropriate key and clears the
// other so the row always has exactly one of {ingredientId, formulationId}
// set (matching the proposal-side composition shape).
function setVariantIngRef(sampleId, variantId, idx, value, el) {
  const s = getSample(sampleId);
  const v = (s?.actualVariants || []).find(x => x.id === variantId);
  idx = flRowAt(v?.composition, idx, el, () => _variantRowsRedraw(sampleId, variantId));   // (11v)
  if (!v?.composition?.[idx]) return;
  const row = v.composition[idx];
  const _tags = (v.composition || []).map((_, j) => flRowTag(v.composition, j));   // retagged below
  if (value.startsWith('f:')) {
    row.formulationId = value.slice(2);
    delete row.ingredientId;
  } else if (value.startsWith('i:')) {
    row.ingredientId = value.slice(2);
    delete row.formulationId;
  } else {
    delete row.ingredientId;
    delete row.formulationId;
  }
  v._autoSeeded = false;
  // The row's identity changed: the tags on screen follow it (11v).
  {
    const tb = document.getElementById('vc-tbody-' + variantId), map = {};
    _tags.forEach((t, j) => { map[t] = flRowTag(v.composition, j); });
    if (tb) tb.querySelectorAll('[data-row-tag]').forEach(e => { const t = e.getAttribute('data-row-tag'); if (map[t] != null) e.setAttribute('data-row-tag', map[t]); });
  }
  _smpSyncSave(s);
  if (v.isCanonical) _refreshSampleWeighout(sampleId);
}

// Change a row's deviation reason. Re-renders just the affected row
// so the note field appears/disappears alongside the dropdown — picking
// "No deviation" hides the note input; picking anything else shows it.
function setVariantDeviation(sampleId, variantId, idx, reason, el) {
  const s = getSample(sampleId);
  const v = (s?.actualVariants || []).find(x => x.id === variantId);
  idx = flRowAt(v?.composition, idx, el, () => _variantRowsRedraw(sampleId, variantId));   // (11v)
  if (!v?.composition?.[idx]) return;
  v.composition[idx].devReason = reason;
  // Clear the note when reverting to "no deviation" so a stale note
  // doesn't linger invisibly in the data.
  if (!reason) v.composition[idx].devNote = '';
  v._autoSeeded = false;
  _smpSyncSave(s);
  const tbody = document.getElementById('vc-tbody-' + variantId);
  if (tbody) tbody.innerHTML = v.composition.map((c, i) => renderVariantIngRow(sampleId, variantId, c, i)).join('');
}

function addVariantIngredient(sampleId, variantId) {
  const s = getSample(sampleId);
  const v = (s?.actualVariants || []).find(x => x.id === variantId);
  if (!v) return;
  const idx = v.composition.length;
  v.composition.push({ ingredientId: '', amount: '', unit: 'wt%', role: '', devReason: '', devNote: '' });
  v._autoSeeded = false;
  _smpSyncSave(s);
  const tbody = document.getElementById('vc-tbody-' + variantId);
  if (tbody) {
    // Remove empty-state row if present
    const empty = tbody.querySelector('td[colspan]');
    if (empty) empty.closest('tr').remove();
    tbody.insertAdjacentHTML('beforeend', renderVariantIngRow(sampleId, variantId, v.composition[idx], idx));
  }
}

function removeVariantIng(sampleId, variantId, idx, _confirmed, ref) {
  const s = getSample(sampleId);
  const v = (s?.actualVariants || []).find(x => x.id === variantId);
  if (!v) return;
  idx = flRowAt(v.composition, idx, ref, () => _variantRowsRedraw(sampleId, variantId));   // (11v)
  const row = v.composition[idx];
  if (!row) return;
  const tag = flRowTag(v.composition, idx);
  // Resolve the row's display name from whichever side it points at
  // (ingredient vs sub-formula). Falls back to a generic phrase if the
  // row is incomplete.
  let label = flMsg('ui.bat.this_row', null, "this row");
  if (row.formulationId) {
    const f = db.formulations.find(x => x.id === row.formulationId);
    label = f ? `sub-formula "${esc(f.name)}"` : flMsg('ui.bat.this_sub_formula', null, "this sub-formula");
  } else if (row.ingredientId) {
    const ing = db.ingredients.find(i => i.id === row.ingredientId);
    label = ing ? `"${esc(ing.name)}"` : flMsg('ui.stk.this_ingredient', null, "this ingredient");
  }
  if (!_confirmed) { confirmDataAction({ title: flMsg('ui.smp.remove_from_variant_q', { label }, "Remove {{label}} from this variant?"), message: '', confirmLabel: flMsg('ui.inst.remove', null, "Remove"), danger: true, onConfirm: () => removeVariantIng(sampleId, variantId, idx, true, tag) }); return; }
  v.composition.splice(idx, 1);
  v._autoSeeded = false;
  _smpSyncSave(s);
  const tbody = document.getElementById('vc-tbody-' + variantId);
  if (tbody) tbody.innerHTML = v.composition.length
    ? v.composition.map((c, i) => renderVariantIngRow(sampleId, variantId, c, i)).join('')
    : `<tr><td colspan="6" style="padding:10px;text-align:center;color:var(--dk-faint, #94a3b8);font-size:12px">${flMsg('ui.smp.no_ingredients', null, 'No ingredients — click "+ Add Ingredient" below.')}</td></tr>`;
}

function promoteVariantToLibrary(sampleId, variantId) {
  const s = getSample(sampleId);
  const v = (s?.actualVariants || []).find(x => x.id === variantId);
  if (!v) return;
  const baseForm = db.formulations.find(x => x.id === s.formulationId);
  const defaultName = v.name.startsWith('Variant —') ? v.name.replace('Variant —', 'Actual —').trim() : v.name;
  promptModal({
    title: flMsg('ui.smp.promote_title', null, "Promote variant to library"),
    message: flMsg('ui.smp.promote_msg', null, "Name for the new formula in the library:"),
    defaultValue: defaultName,
    confirmLabel: flMsg('ui.smp.create_formula', null, "Create formula"),
    onSubmit: (newName) => {
      if (!newName) return;
      const newForm = createFormulation({
        name: newName,
        status: 'Draft',
        type: baseForm?.type || '',
        version: baseForm?.version || '',
        description: `Promoted from sample ${s.uid}${baseForm ? ', based on "' + baseForm.name + '"' : ''}. ${v.notes || ''}`.trim().replace(/\.$/, '') + '.',
        composition: JSON.parse(JSON.stringify(v.composition || [])),
        steps: baseForm ? JSON.parse(JSON.stringify(baseForm.steps || [])) : [],
      });
      confirmDataAction({
        title: flMsg('ui.smp.formula_created', null, "Formula created"),
        message: flMsg('ui.smp.formula_created_msg', { name: esc(newForm.name), uid: esc(newForm.uid) }, '"{{name}}" ({{uid}}) has been added to the Formula Library.\n\nNavigate to it now?'),
        confirmLabel: flMsg('ui.fg.open_formula', null, "Open formula"),
        onConfirm: () => { closeModal(); navigate('formulation-detail', newForm.id); }
      });
    }
  });
}

// Module-scope id of the sample being edited (null when creating new).
// Lets _sampleBudgetUpdateOnInput exclude the current sample from the
// sibling-sum when totaling other samples drawn from the same batch.
let _sampleModalEditingId = null;

// openSampleModal(id, prefillFormId, prefillBatchId, draft)
//   • id              — existing sample id when editing, null when creating new
//   • prefillFormId   — pre-select a formula on a new sample
//   • prefillBatchId  — pre-select a batch on a new sample
//   • draft           — { …form data } restored from a previous cancel
//                       (Option C mini-prep flow: user opted to deduct
//                       stock, hit Cancel at the consumption confirm,
//                       and we want to re-open with their inputs
//                       intact instead of dumping them. Same shape as
//                       the openBatchModal draft param.)
// What a lot sample takes out of its lot (Jun, 20 Nov: "build it"): the sample's quantity in the lot's own unit.
// { delta, unit } to record, or { skip } saying why not: no quantity, units that need a density the ingredient
// doesn't have (a sample in mL from a lot in kg), or more than the lot holds. Never a guess.
function flLotSampleDraw(lot, ing, qty, unit) {
  const q = parseFloat(qty);
  if (!lot) return { skip: flMsg('ui.smp.lot_gone', null, "the lot is gone") };
  if (!isFinite(q) || q <= 0) return { skip: 'no quantity' };
  const lu = lot.unit || (ing && ing.stockUnit) || '';
  const du = ing && ing.densityUnit, dens = ing && (!du || /^(g\/m[lL]|kg\/L|g\/cm.?3?)$/.test(String(du).replace('³', '3'))) ? parseFloat(ing.density) : NaN;
  const conv = (typeof convertQuantityAtDensity === 'function') ? convertQuantityAtDensity(q, unit || lu, lu, isFinite(dens) ? dens : null) : ((unit || lu) === lu ? q : null);
  if (conv == null || !isFinite(conv)) return { skip: `${flMsg('ui.smp.conv_fail', {unit: unit || flMsg('ui.smp.this_unit', null, "this unit"), lu: lu || flMsg('ui.tpl.unit_placeholder', null, "unit")}, "{{unit}} can’t be converted to the lot’s {{lu}}")}` };
  const rem = parseFloat(lot.qtyRemaining);
  if (isFinite(rem) && conv > rem + 1e-9) return { skip: `${flMsg('ui.smp.lot_holds_only', {rem: +rem.toFixed(4), lu: lu}, "the lot holds only {{rem}} {{lu}}")}` };
  return { delta: +conv.toFixed(6), unit: lu, after: isFinite(rem) ? +(rem - conv).toFixed(6) : null };
}
function _sampleLotDeductHint() {
  const hint = document.getElementById('sm-lot-deduct-hint'), cb = document.getElementById('sm-lot-deduct');
  if (!hint || !cb) return;
  const lot = (db.lots || []).find(l => l.id === (document.getElementById('sm-lot') || {}).value);
  const ing = lot && (db.ingredients || []).find(i => i.id === lot.ingredientId);
  if (!cb.checked) { hint.textContent = flMsg('ui.smp.lot_unchanged', null, "The lot’s balance stays as it is."); return; }
  const d = flLotSampleDraw(lot, ing, document.getElementById('sm-qty')?.value, document.getElementById('sm-unit')?.value);
  hint.textContent = d.skip ? (d.skip === 'no quantity' ? flMsg('ui.smp.add_qty_deduct', null, "Add a quantity to deduct it.") : flMsg('ui.smp.nothing_deducted', { reason: d.skip }, "Nothing will be deducted: {{reason}}."))
    : d.after == null ? flMsg('ui.smp.deduct_from_lot', { delta: d.delta, unit: d.unit, lot: lot.lotNumber || lot.uid || '' }, "{{delta}} {{unit}} will be deducted from lot {{lot}}.")
    : flMsg('ui.smp.lot_after', { lot: lot.lotNumber || lot.uid || '', before: +parseFloat(lot.qtyRemaining).toFixed(4), unit: d.unit, after: +d.after.toFixed(4) }, "Lot {{lot}}: {{before}} {{unit}} now, {{after}} {{unit}} after.") + (lot.status === 'hold' ? flMsg('ui.smp.hold_sample_ok', null, " Sampling a lot on hold is allowed.") : '');
}
// One movement against the lot, reason "sample" with the sample's id, so deleting the sample puts it back
// (reverseSampleStockMovements) and the lot's Stock movements name the sample.
function _sampleLotDeduct(sm) {
  const lot = (db.lots || []).find(l => l.id === sm.lotId), ing = lot && (db.ingredients || []).find(i => i.id === lot.ingredientId);
  const d = flLotSampleDraw(lot, ing, sm.quantity, sm.unit);
  if (d.skip) { if (d.skip !== 'no quantity' && typeof toast === 'function') toast(flMsg('ui.smp.nothing_deducted_toast', {reason: d.skip}, "Nothing was deducted from the lot: {{reason}}."), 'info'); return null; }
  const mv = (typeof recordStockMovement === 'function') ? recordStockMovement({ ingredientId: ing.id, lotId: lot.id, delta: -d.delta, unit: d.unit,
    reason: 'sample', sampleId: sm.id, note: `Sampled for ${sm.uid || 'a sample'}` }, { silent: true }) : null;
  if (mv && typeof _audit === 'function') _audit('update', 'sample', sm.id, `Deducted ${d.delta} ${d.unit} from lot "${lot.lotNumber || lot.uid}"`);
  return mv;
}
// A lot sample's source: the ingredient and the lot, each a link (the lot opens the ingredient's Inventory tab).
function flSampleLot(s) {
  if (!s || !s.lotId) return null;
  const lot = (db.lots || []).find(l => l.id === s.lotId) || null;
  const ing = (db.ingredients || []).find(i => i.id === ((lot && lot.ingredientId) || s.ingredientId)) || null;
  return { lot, ing, label: `${ing ? ing.name : flMsg('ui.col.ingredient', null, "Ingredient")} · ${flMsg('ui.cost.lot_prefix', null, "lot")} ${lot ? (lot.lotNumber || lot.uid || '') : flMsg('ui.test.deleted', null, "(deleted)")}` };
}
function flSampleLotFieldsHtml(s) {
  const x = flSampleLot(s); if (!x) return '';
  const go = x.ing ? `navigate('ingredient-detail','${x.ing.id}')` : '';
  return `<div class="detail-field"><div class="label">${flMsg('ui.dash.col.material', null, "Material")}</div><div class="value">${x.ing ? `<a style="color:var(--primary);cursor:pointer" onclick="${go}">${esc(x.ing.name)}</a>` : '—'}</div></div>
          <div class="detail-field"><div class="label">${flMsg('ui.col.lot', null, "Lot")}</div><div class="value" translate="no">${x.lot ? `<a style="color:var(--primary);cursor:pointer" onclick="${go};setTimeout(() => { try { ingTabClick('inventory'); } catch (_) {} }, 150)">${esc(x.lot.lotNumber || x.lot.uid || '')}</a>${typeof _lotBadgeHtml === 'function' ? ' ' + _lotBadgeHtml(x.lot) : ''}` : flMsg('ui.smp.deleted_lot', null, "(deleted lot)")}</div></div>`;
}
function openSampleModal(id, prefillFormId, prefillBatchId, draft) {
  const s = id ? db.samples.find(x => x.id === id) : null;
  // _smInit drives field defaults — existing sample (edit) → draft
  // (restored cancel) → blank. s stays the source of truth for "is
  // this an edit of an existing record".
  const _smInit = s || draft || null;
  // A new sample starts as Prepared, so its Prepared date starts as today (dogfooding 8 Dec: Leo's QC sample of a lot
  // had none until he clicked Now). An edit or a restored draft keeps what it had. Batches start Planned: no date.
  // A lot's "+ Sample" passes a seed ({lotId, ingredientId}), not a draft: it starts with today too (same day, Ana's
  // retest sample of an expired lot had none). Only a draft the form saved carries preparedDate.
  _sampleModalEditingId = s?.id || null;
  const defaultBatchId = _smInit?.batchId || prefillBatchId || '';
  // Opened with a batch but no formula → take the batch's formula, same as
  // picking that batch in the dropdown does (onSampleBatchChange).
  const defaultFormId = _smInit?.formulationId || prefillFormId
    || (defaultBatchId ? (db.batches.find(b => b.id === defaultBatchId)?.formulationId || '') : '');
  const isEdit = !!s;
  // A sample of a raw-material lot (incoming QC, 20 Nov): opened from the lot's row, it carries the lot and its
  // ingredient in place of a batch or formula.
  const _smLot = _smInit?.lotId ? (db.lots || []).find(l => l.id === _smInit.lotId) : null;
  const _smLotIng = _smLot ? (db.ingredients || []).find(i => i.id === _smLot.ingredientId) : null;

  // Samples always get a uniform SAMP-#### id (no parent-derived "."
  // suffix) — the dot scheme produced ids like BATCH-0001.1 that neither
  // started with SAMP nor passed UID validation (which forbids "."). The
  // link to the source batch is preserved via the Batch field below.
  const formFields = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.samples.ui.var.fa160a8db6", { defaultValue: "<div class=\"form-grid\"> {{p0}} <div class=\"fl-grid-full fl-wide-status-row\"> <div class=\"form-group\"> <label>{{p1}} <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">{{p2}}</span></label> {{p3}} </div> <div class=\"form-group\"> <label>{{p4}}</label> {{p5}} </div> </div> {{p6}} <div class=\"form-group\"> <label>{{p7}}</label> <select id=\"sm-batch-link\" onchange=\"onSampleBatchChange();_smStorageSuggest();_sampleBudgetUpdateOnInput();_sampleDeductRowUpdate();_smQtyLabel()\"> <option value=\"\">{{p8}}</option> {{p9}} {{p10}} </select> </div> <div class=\"form-group\"> <label>{{p11}}</label> <select id=\"sm-form\" onchange=\"updateSampleFormInfo();_sampleDeductRowUpdate()\"> <option value=\"\">— None —</option> {{p12}} {{p13}} </select> </div> <div id=\"sm-form-info\" class=\"fl-grid-full\" style=\"display:none;margin-top:-4px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:10px;padding:10px 14px;font-size:13px\"></div> <div class=\"form-group\"> <label>{{p14}}{{p15}}</label> <div style=\"display:flex;gap:6px\"> <input id=\"sm-date\" type=\"date\" value=\"{{p16}}\" style=\"flex:1;min-width:0\" /> <input id=\"sm-time\" type=\"time\" value=\"{{p17}}\" style=\"width:9.5em;flex:0 0 auto\" title=\"{{p18}}\" /> </div> </div> <div class=\"form-group\"> <label>{{p19}}</label> <input id=\"sm-by\" value=\"{{p20}}\" placeholder=\"Name\" data-fl-person=\"samples.preparedBy batches.preparedBy testResults.performedBy\" /> </div> <div class=\"form-group\"> <label id=\"sm-qty-label\">{{p21}}</label> <div class=\"fl-qty-row\"> <input id=\"sm-qty\" type=\"number\" step=\"0.001\" min=\"0\" data-unit-from=\"#sm-unit\" value=\"{{p22}}\" placeholder=\"0\" oninput=\"_sampleBudgetUpdateOnInput();_sampleDeductRowUpdate()\" /> <input id=\"sm-unit\" class=\"fl-unit-combo fl-qty-unit\" data-unit-list=\"fl-units-qty\" value=\"{{p23}}\"{{p24}} autocomplete=\"off\" spellcheck=\"false\" placeholder=\"{{p25}}\" aria-label=\"{{p26}}\" onchange=\"_sampleBudgetUpdateOnInput();_sampleDeductRowUpdate();_sampleToggleUnitMass()\" oninput=\"this.dataset.touched='1';_sampleToggleUnitMass()\" /> </div> <div id=\"sm-budget-hint\" style=\"margin-top:4px;font-size:11.5px;line-height:1.4\"></div> </div> <div class=\"form-group\" id=\"sm-unitmass-group\" style=\"display:none\"> <label data-tip=\"{{p27}}\">{{p28}}</label> <div style=\"display:flex;gap:8px;align-items:center;flex-wrap:nowrap\"> <input id=\"sm-unitmass-val\" type=\"number\" step=\"any\" min=\"0\" oninput=\"_sampleBudgetUpdateOnInput()\" value=\"{{p29}}\" placeholder=\"{{p30}} 220\" style=\"width:100px;flex:none\" /> <select id=\"sm-unitmass-unit\" style=\"width:auto;flex:none\" onchange=\"_sampleBudgetUpdateOnInput()\"> {{p31}} </select> <span id=\"sm-unitmass-per\" style=\"color:var(--text-muted);font-size:12px;white-space:nowrap\">{{p32}}</span> </div> </div> <div class=\"form-group\"> <label>{{p33}}</label> <input id=\"sm-storage\" list=\"sm-storage-list\" value=\"{{p34}}\" placeholder=\"{{p35}}\" oninput=\"_smStorageSuggest()\" />{{p36}} <div id=\"sm-storage-same\">{{p37}}</div> </div> <div class=\"form-group\"{{p38}}> <label for=\"sm-storage-cond\">{{p39}}</label> <input id=\"sm-storage-cond\" list=\"sm-storage-cond-list\" value=\"{{p40}}\" placeholder=\"40 °C / 75% RH\" />{{p41}} <div style=\"margin-top:4px;font-size:11.5px;color:var(--text-muted);line-height:1.4\">{{p42}}</div> </div> <div class=\"form-group\"{{p43}}> <label for=\"sm-study-start\">Study day 0</label> <input type=\"date\" id=\"sm-study-start\" value=\"{{p44}}\" /> <div style=\"margin-top:4px;font-size:11.5px;color:var(--text-muted);line-height:1.4\">Stability counts from here. Blank: the first test.</div> </div> {{p45}} <div class=\"form-group span-2\"> <label>{{p46}}</label> <textarea id=\"sm-notes\">{{p47}}</textarea> </div> </div>", p0: uidFieldHtml('SAMP', db.samples, s?.uid, { compact: true, suggest: draft?.uid }), p1: flMsg('ui.smp.sample_name', null, "Sample name"), p2: flMsg('ui.cost.modal_optional', null, "(optional)"), p3: s && String(_smInit?.name || '').trim() ? `<input id="sm-name" value="${esc(_smInit?.name||'')}" placeholder="${flMsg('ui.smp.name_tip', null, "Optional label to tell similar samples apart")}" maxlength="120" />`
          : `<div style="display:flex;gap:6px;align-items:center">
          <input id="sm-name" value="${esc(_smInit?.name||'')}" placeholder="${flMsg('ui.sv.name_placeholder', {name: esc(_smSuggestNames({ batchId: defaultBatchId, formId: defaultFormId, lotId: _smLot ? _smLot.id : '', editingId: s?.id })[0] || 'Retain 1')}, "e.g. {{name}}")}" maxlength="120" style="flex:1;min-width:0" />
          <button type="button" class="btn btn-secondary btn-sm" onclick="smSuggestName()" data-tip="${flMsg('ui.smp.suggest_tip', null, "From this batch's other samples, the formula and the sample count. Click again for another")}" style="white-space:nowrap;height:38px"><span class="fl-ar fl-redo"></span> ${flMsg('ui.sv.suggest', null, "Suggest")}</button>
        </div>`, p4: flMsg('ui.col.status', null, "Status"), p5: otherSelectHtml('sm-status', ['Prepared','In Testing','Completed','Failed','Discarded'], _smInit?.status||'Prepared'), p6: _smLot ? `<div class="form-group fl-grid-full fl-lot-ctx-group">
        <div class="fl-lot-ctx" style="display:flex;align-items:baseline;gap:6px;font-size:13.5px"><span style="color:var(--text-muted)">${flMsg('ui.smp.sample_of', null, "Sample of")}</span><strong>${esc(_smLotIng ? _smLotIng.name : flMsg('ui.col.ingredient', null, "Ingredient"))}</strong><span style="color:var(--text-muted)">· ${flMsg('ui.cost.lot_prefix', null, "lot")}</span><span translate="no">${esc(_smLot.lotNumber || _smLot.uid || '')}</span></div>
        <input type="hidden" id="sm-lot" value="${esc(_smLot.id)}" /><input type="hidden" id="sm-ing" value="${esc(_smLot.ingredientId || '')}" />
        ${isEdit ? `<div style="font-size:11.5px;color:var(--text-muted)">${flMsg('ui.smp.lot_edit_note', null, "Changing the quantity here does not change the lot's balance. Use Adjust on the lot.")}</div>` : `<label style="display:flex;align-items:center;gap:8px;text-transform:none;letter-spacing:0;font-weight:500;cursor:pointer;margin-top:2px">
          <input type="checkbox" id="sm-lot-deduct" checked style="width:14px;height:14px;accent-color:var(--primary)" onchange="_sampleLotDeductHint()" /> ${flMsg('ui.smp.deduct_lot', null, "Deduct this quantity from the lot")}</label>
        <div id="sm-lot-deduct-hint" style="font-size:11.5px;color:var(--text-muted);line-height:1.4;padding-left:22px"></div>`}</div>` : '', p7: flMsg('ui.smp.batch_optional', null, "Batch (optional)"), p8: flMsg('ui.ingf.seq_none', null, "— None —"), p9: (() => { const te = defaultBatchId && flTrashEntryFor('batch', defaultBatchId); return flTrashedOptionHtml('batch', defaultBatchId, db.batches, te ? `data-formid="${esc(te.item.formulationId || '')}"` : ''); })(), p10: _smBatchPickOrder().map(b => { const f = db.formulations.find(x=>x.id===b.formulationId); return `<option value="${b.id}" data-formid="${b.formulationId}" ${defaultBatchId===b.id?'selected':''}>${esc(b.uid)}${b.description?' – '+esc(b.description):''}${f?' ('+esc(f.name)+')':''}</option>`; }).join(''), p11: flMsg('ui.col.formula', null, "Formula"), p12: flTrashedOptionHtml('formulation', defaultFormId, db.formulations), p13: flSortByLabel(db.formulations, 'name').map(f => `<option value="${f.id}" ${(defaultFormId)===f.id?'selected':''}>${esc(f.name)} ${f.version?'v'+f.version:''}</option>`).join(''), p14: flMsg('ui.smp.prepared_datetime', null, "Prepared Date / Time"), p15: flDateQuickHtml('sm-date', { now: 'sm-time' }), p16: esc(s ? (s.preparedDate || '') : draft && 'preparedDate' in draft ? (draft.preparedDate || '') : (typeof flTodayIso === 'function' ? flTodayIso() : '')), p17: _smInit?.preparedTime||'', p18: flMsg('ui.smp.time_optional_tip', null, "Optional time of day (local). Stored with your current UTC offset."), p19: flMsg('ui.col.prepared_by', null, "Prepared By"), p20: esc(s ? (s.preparedBy || '') : draft && draft.preparedBy != null ? draft.preparedBy : flMyName()), p21: _smLot || defaultBatchId ? flMsg('ui.smp.qty_taken', null, "Quantity taken") : flMsg('ui.smp.qty_made', null, "Quantity Made"), p22: esc(_smInit?.quantity ||''), p23: esc(_smInit?.unit || (_smLot && _smLot.unit) || _smBatchCountUnit(defaultBatchId) || 'g'), p24: !_smInit?.unit && !_smLot && _smBatchCountUnit(defaultBatchId) ? ' data-auto="1"' : '', p25: flMsg('ui.doegen.unit_ph', null, "unit"), p26: flMsg('ui.col.unit', null, "Unit"), p27: flMsg('ui.smp.mass_tip', null, "For count units like candle or tablet: converts count to mass so the sample's cost works"), p28: flMsg('ui.audit.field.mass_per_unit', null, "Mass per unit"), p29: esc(String(_smUnitMassInit(_smInit, prefillBatchId)?.value ?? '')), p30: flMsg('ui.pt.palette_eg', null, "e.g."), p31: (() => { const cur = _smUnitMassInit(_smInit, prefillBatchId)?.unit || 'g'; const us = ['mg', 'g', 'µg', 'kg', 'oz', 'lb']; if (!us.includes(cur)) us.push(cur); return us.map(u => `<option value="${esc(u)}"${cur === u ? ' selected' : ''}>${esc(u)}</option>`).join(''); })(), p32: flMsg('ui.smp.per_unit_plain', null, "per unit"), p33: flMsg('ui.smp.storage_location', null, "Storage Location"), p34: esc(_smInit?.storageLocation||''), p35: flMsg('ui.smp.storage_ph', null, "Fridge #2, Shelf A…"), p36: typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('sm-storage-list', 'batches.location lots.location samples.storageLocation') : '', p37: _smStorageSameHtml(_smLot ? _smLot.location : (db.batches || []).find(b => b && b.id === (prefillBatchId || _smInit?.batchId))?.location, _smLot ? 'lot' : 'batch', _smInit?.storageLocation), p38: _smLot && !_smInit?.storageCondition ? ' style="display:none"' : '', p39: flMsg('ui.smp.storage_condition', null, "Storage condition"), p40: esc(_smInit?.storageCondition||''), p41: typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('sm-storage-cond-list', 'samples.storageCondition', typeof FL_STORAGE_COND_SUGGESTIONS !== 'undefined' ? FL_STORAGE_COND_SUGGESTIONS : []) : '', p42: flMsg('ui.smp.stability_tip', null, "Stability plots one line per condition."), p43: _smLot && !_smInit?.studyStart ? ' style="display:none"' : '', p44: esc(_smInit?.studyStart||''), p45: isEdit ? '' : `
      <div class="form-group span-2" id="sm-deduct-row" style="margin-top:-6px">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-weight:500;color:var(--text);text-transform:none;letter-spacing:0;font-size:13px">
          <input type="checkbox" id="sm-deduct-stock" style="width:14px;height:14px;flex:0 0 auto" />
          <span>${flMsg('ui.smp.deduct_stock_cb', null, "Deduct ingredients from stock when saved")}</span>
        </label>
        <div id="sm-deduct-hint" style="margin-top:6px;font-size:11.5px;color:var(--text-muted);line-height:1.4"></div>
      </div>`, p46: flMsg('ui.col.notes', null, "Notes"), p47: esc(_smInit?.notes||'') }) : (`
    <div class="form-grid">
      ${uidFieldHtml('SAMP', db.samples, s?.uid, { compact: true, suggest: draft?.uid })}
      <div class="fl-grid-full fl-wide-status-row">
      <div class="form-group">
        <label>${flMsg('ui.smp.sample_name', null, "Sample name")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">${flMsg('ui.cost.modal_optional', null, "(optional)")}</span></label>
        ${s && String(_smInit?.name || '').trim() ? `<input id="sm-name" value="${esc(_smInit?.name||'')}" placeholder="${flMsg('ui.smp.name_tip', null, "Optional label to tell similar samples apart")}" maxlength="120" />`
          : `<div style="display:flex;gap:6px;align-items:center">
          <input id="sm-name" value="${esc(_smInit?.name||'')}" placeholder="${flMsg('ui.sv.name_placeholder', {name: esc(_smSuggestNames({ batchId: defaultBatchId, formId: defaultFormId, lotId: _smLot ? _smLot.id : '', editingId: s?.id })[0] || 'Retain 1')}, "e.g. {{name}}")}" maxlength="120" style="flex:1;min-width:0" />
          <button type="button" class="btn btn-secondary btn-sm" onclick="smSuggestName()" data-tip="${flMsg('ui.smp.suggest_tip', null, "From this batch's other samples, the formula and the sample count. Click again for another")}" style="white-space:nowrap;height:38px"><span class="fl-ar fl-redo"></span> ${flMsg('ui.sv.suggest', null, "Suggest")}</button>
        </div>`}
      </div>
      <div class="form-group">
        <label>${flMsg('ui.col.status', null, "Status")}</label>
        ${otherSelectHtml('sm-status', ['Prepared','In Testing','Completed','Failed','Discarded'], _smInit?.status||'Prepared')}
      </div>
      </div>
      ${_smLot ? `<div class="form-group fl-grid-full fl-lot-ctx-group">
        <div class="fl-lot-ctx" style="display:flex;align-items:baseline;gap:6px;font-size:13.5px"><span style="color:var(--text-muted)">${flMsg('ui.smp.sample_of', null, "Sample of")}</span><strong>${esc(_smLotIng ? _smLotIng.name : flMsg('ui.col.ingredient', null, "Ingredient"))}</strong><span style="color:var(--text-muted)">· ${flMsg('ui.cost.lot_prefix', null, "lot")}</span><span translate="no">${esc(_smLot.lotNumber || _smLot.uid || '')}</span></div>
        <input type="hidden" id="sm-lot" value="${esc(_smLot.id)}" /><input type="hidden" id="sm-ing" value="${esc(_smLot.ingredientId || '')}" />
        ${isEdit ? `<div style="font-size:11.5px;color:var(--text-muted)">${flMsg('ui.smp.lot_edit_note', null, "Changing the quantity here does not change the lot's balance. Use Adjust on the lot.")}</div>` : `<label style="display:flex;align-items:center;gap:8px;text-transform:none;letter-spacing:0;font-weight:500;cursor:pointer;margin-top:2px">
          <input type="checkbox" id="sm-lot-deduct" checked style="width:14px;height:14px;accent-color:var(--primary)" onchange="_sampleLotDeductHint()" /> ${flMsg('ui.smp.deduct_lot', null, "Deduct this quantity from the lot")}</label>
        <div id="sm-lot-deduct-hint" style="font-size:11.5px;color:var(--text-muted);line-height:1.4;padding-left:22px"></div>`}</div>` : ''}
      <div class="form-group">
        <label>${flMsg('ui.smp.batch_optional', null, "Batch (optional)")}</label>
        <select id="sm-batch-link" onchange="onSampleBatchChange();_smStorageSuggest();_sampleBudgetUpdateOnInput();_sampleDeductRowUpdate();_smQtyLabel()">
          <option value="">${flMsg('ui.ingf.seq_none', null, "— None —")}</option>
          ${(() => { const te = defaultBatchId && flTrashEntryFor('batch', defaultBatchId); return flTrashedOptionHtml('batch', defaultBatchId, db.batches, te ? `data-formid="${esc(te.item.formulationId || '')}"` : ''); })()}
          ${_smBatchPickOrder().map(b => { const f = db.formulations.find(x=>x.id===b.formulationId); return `<option value="${b.id}" data-formid="${b.formulationId}" ${defaultBatchId===b.id?'selected':''}>${esc(b.uid)}${b.description?' – '+esc(b.description):''}${f?' ('+esc(f.name)+')':''}</option>`; }).join('')}
        </select>
      </div>
      <div class="form-group">
        <label>${flMsg('ui.col.formula', null, "Formula")}</label>
        <select id="sm-form" onchange="updateSampleFormInfo();_sampleDeductRowUpdate()">
          <option value="">— None —</option>
          ${flTrashedOptionHtml('formulation', defaultFormId, db.formulations)}
          ${flSortByLabel(db.formulations, 'name').map(f => `<option value="${f.id}" ${(defaultFormId)===f.id?'selected':''}>${esc(f.name)} ${f.version?'v'+f.version:''}</option>`).join('')}
        </select>
      </div>
      <div id="sm-form-info" class="fl-grid-full" style="display:none;margin-top:-4px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:10px;padding:10px 14px;font-size:13px"></div>
      <div class="form-group">
        <label>${flMsg('ui.smp.prepared_datetime', null, "Prepared Date / Time")}${flDateQuickHtml('sm-date', { now: 'sm-time' })}</label>
        <div style="display:flex;gap:6px">
          <input id="sm-date" type="date" value="${esc(s ? (s.preparedDate || '') : draft && 'preparedDate' in draft ? (draft.preparedDate || '') : (typeof flTodayIso === 'function' ? flTodayIso() : ''))}" style="flex:1;min-width:0" />
          <input id="sm-time" type="time" value="${_smInit?.preparedTime||''}" style="width:9.5em;flex:0 0 auto" title="${flMsg('ui.smp.time_optional_tip', null, "Optional time of day (local). Stored with your current UTC offset.")}" />
        </div>
      </div>
      <div class="form-group">
        <label>${flMsg('ui.col.prepared_by', null, "Prepared By")}</label>
        <input id="sm-by" value="${esc(s ? (s.preparedBy || '') : draft && draft.preparedBy != null ? draft.preparedBy : flMyName())}" placeholder="Name" data-fl-person="samples.preparedBy batches.preparedBy testResults.performedBy" />
      </div>
      <div class="form-group">
        <label id="sm-qty-label">${_smLot || defaultBatchId ? flMsg('ui.smp.qty_taken', null, "Quantity taken") : flMsg('ui.smp.qty_made', null, "Quantity Made")}</label>
        <div class="fl-qty-row">
          <input id="sm-qty" type="number" step="0.001" min="0" data-unit-from="#sm-unit" value="${esc(_smInit?.quantity ||'')}" placeholder="0" oninput="_sampleBudgetUpdateOnInput();_sampleDeductRowUpdate()" />
          <input id="sm-unit" class="fl-unit-combo fl-qty-unit" data-unit-list="fl-units-qty" value="${esc(_smInit?.unit || (_smLot && _smLot.unit) || _smBatchCountUnit(defaultBatchId) || 'g')}"${!_smInit?.unit && !_smLot && _smBatchCountUnit(defaultBatchId) ? ' data-auto="1"' : ''} autocomplete="off" spellcheck="false"
               placeholder="${flMsg('ui.doegen.unit_ph', null, "unit")}" aria-label="${flMsg('ui.col.unit', null, "Unit")}" onchange="_sampleBudgetUpdateOnInput();_sampleDeductRowUpdate();_sampleToggleUnitMass()" oninput="this.dataset.touched='1';_sampleToggleUnitMass()" />
        </div>
        <div id="sm-budget-hint" style="margin-top:4px;font-size:11.5px;line-height:1.4"></div>
      </div>
      <div class="form-group" id="sm-unitmass-group" style="display:none">
        <label data-tip="${flMsg('ui.smp.mass_tip', null, "For count units like candle or tablet: converts count to mass so the sample's cost works")}">${flMsg('ui.audit.field.mass_per_unit', null, "Mass per unit")}</label>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:nowrap">
          <input id="sm-unitmass-val" type="number" step="any" min="0" oninput="_sampleBudgetUpdateOnInput()" value="${esc(String(_smUnitMassInit(_smInit, prefillBatchId)?.value ?? ''))}" placeholder="${flMsg('ui.pt.palette_eg', null, "e.g.")} 220" style="width:100px;flex:none" />
          <select id="sm-unitmass-unit" style="width:auto;flex:none" onchange="_sampleBudgetUpdateOnInput()">
            ${(() => { const cur = _smUnitMassInit(_smInit, prefillBatchId)?.unit || 'g'; const us = ['mg', 'g', 'µg', 'kg', 'oz', 'lb']; if (!us.includes(cur)) us.push(cur); return us.map(u => `<option value="${esc(u)}"${cur === u ? ' selected' : ''}>${esc(u)}</option>`).join(''); })()}
          </select>
          <span id="sm-unitmass-per" style="color:var(--text-muted);font-size:12px;white-space:nowrap">${flMsg('ui.smp.per_unit_plain', null, "per unit")}</span>
        </div>
      </div>
      <div class="form-group">
        <label>${flMsg('ui.smp.storage_location', null, "Storage Location")}</label>
        <input id="sm-storage" list="sm-storage-list" value="${esc(_smInit?.storageLocation||'')}" placeholder="${flMsg('ui.smp.storage_ph', null, "Fridge #2, Shelf A…")}" oninput="_smStorageSuggest()" />${typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('sm-storage-list', 'batches.location lots.location samples.storageLocation') : ''}
        <div id="sm-storage-same">${_smStorageSameHtml(_smLot ? _smLot.location : (db.batches || []).find(b => b && b.id === (prefillBatchId || _smInit?.batchId))?.location, _smLot ? 'lot' : 'batch', _smInit?.storageLocation)}</div>
      </div>
      <div class="form-group"${_smLot && !_smInit?.storageCondition ? ' style="display:none"' : ''}>
        <label for="sm-storage-cond">${flMsg('ui.smp.storage_condition', null, "Storage condition")}</label>
        <input id="sm-storage-cond" list="sm-storage-cond-list" value="${esc(_smInit?.storageCondition||'')}" placeholder="40 °C / 75% RH" />${typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('sm-storage-cond-list', 'samples.storageCondition', typeof FL_STORAGE_COND_SUGGESTIONS !== 'undefined' ? FL_STORAGE_COND_SUGGESTIONS : []) : ''}
        <div style="margin-top:4px;font-size:11.5px;color:var(--text-muted);line-height:1.4">${flMsg('ui.smp.stability_tip', null, "Stability plots one line per condition.")}</div>
      </div>
      <div class="form-group"${_smLot && !_smInit?.studyStart ? ' style="display:none"' : ''}>
        <label for="sm-study-start">Study day 0</label>
        <input type="date" id="sm-study-start" value="${esc(_smInit?.studyStart||'')}" />
        <div style="margin-top:4px;font-size:11.5px;color:var(--text-muted);line-height:1.4">Stability counts from here. Blank: the first test.</div>
      </div>
      ${isEdit ? '' : `
      <div class="form-group span-2" id="sm-deduct-row" style="margin-top:-6px">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-weight:500;color:var(--text);text-transform:none;letter-spacing:0;font-size:13px">
          <input type="checkbox" id="sm-deduct-stock" style="width:14px;height:14px;flex:0 0 auto" />
          <span>${flMsg('ui.smp.deduct_stock_cb', null, "Deduct ingredients from stock when saved")}</span>
        </label>
        <div id="sm-deduct-hint" style="margin-top:6px;font-size:11.5px;color:var(--text-muted);line-height:1.4"></div>
      </div>`}
      <div class="form-group span-2">
        <label>${flMsg('ui.col.notes', null, "Notes")}</label>
        <textarea id="sm-notes">${esc(_smInit?.notes||'')}</textarea>
      </div>
    </div>`));

  // Variant section heading tweaks based on whether this sample inherits
  // its actuals from a batch or has its own override. Inherited samples
  // get a softer "override only if this aliquot was further modified"
  // framing on the Add button so users don't accidentally double-log
  // the same recipe at sample + batch level.
  const inheritedBatchForUI = (s?.batchId) ? db.batches.find(b => b.id === s.batchId) : null;
  const inheritsFromBatch = isEdit && inheritedBatchForUI && Array.isArray(inheritedBatchForUI.actualComposition) && inheritedBatchForUI.actualComposition.length > 0 && !(s.actualVariants || []).some(v => v.isCanonical);
  // Actual Formula Variants fold (build 32h): open only when this sample
  // carries its own variants; a plain aliquot that inherits the batch's
  // actuals starts collapsed. Test Reports are no longer repeated here: the
  // sample's page lists them with its own + Add.
  const _smOwnVariants = isEdit && (s.actualVariants || []).length > 0;
  const variantSection = isEdit && !(_smLot && !s.formulationId) ? `
    <hr class="section-divider" />
    ${flFoldHtml('sm-variants-fold', flMsg('ui.smp.actual_variants', null, "Actual Formula Variants"),
      inheritsFromBatch ? flMsg('ui.smp.inherits_weighout', {uid: esc(inheritedBatchForUI.uid)}, "Inherits from batch {{uid}} · weigh-out") : (_smOwnVariants ? (s.actualVariants.length === 1 ? flMsg('ui.smp.variant_weighout_one', {n: s.actualVariants.length}, "{{n}} variant · weigh-out") : flMsg('ui.smp.variant_weighout_many', {n: s.actualVariants.length}, "{{n}} variants · weigh-out")) : flMsg('ui.smp.no_variants_weighout', null, "Weigh-out · no variants logged")),
      _smOwnVariants, `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px">
      <span style="font-size:12px;color:var(--text-muted)">${inheritsFromBatch ? flMsg('ui.smp.inherits_hint', {uid: esc(inheritedBatchForUI.uid)}, "Inherits from batch {{uid}}. Add a variant only if this aliquot was further modified.") : flMsg('ui.smp.deviations_hint', null, "Deviations from the planned formula made for this sample.")}</span>
      <button type="button" class="btn btn-secondary btn-sm" style="flex:none" onclick="addSampleVariant('${s.id}')">+ Add ${inheritsFromBatch ? flMsg('ui.cost.override', null, "Override") : flMsg('ui.smp.variant_label', null, "Variant")}</button>
    </div>
    <div id="sm-weighout-${s.id}">${_sampleWeighoutPanelHtml(s)}</div>
    <div id="sm-variants">${_smVariantsInnerHtml(s.id)}</div>`)}` : '';

  // A lot sample has no batch or formula to pick: those two fields step aside.
  if (_smLot) setTimeout(() => {
    ['sm-batch-link', 'sm-form', 'sm-deduct-stock'].forEach(k => { const g = document.getElementById(k)?.closest('.form-group'); if (g) g.style.display = 'none'; });
    // The lot's fields together (30 Nov, Jun: "new lot sample view looks too wide? maybe better layout too?"): the
    // lot, then Quantity taken and Storage, then "Deduct this quantity" with its line, then who and when. The deduct
    // box said "Add a quantity to deduct it" three rows above the quantity.
    const grp = id => document.getElementById(id)?.closest('.form-group');
    const lotG = document.getElementById('sm-lot')?.closest('.form-group'), qty = grp('sm-qty'), store = grp('sm-storage'), date = grp('sm-date');
    const cb = document.getElementById('sm-lot-deduct'), hint = document.getElementById('sm-lot-deduct-hint');
    if (lotG && qty && store) { lotG.after(qty); qty.after(store); }
    // The lot first, as one line, and the rows closer (10 px, not 14): a short form with nothing to scan between.
    if (lotG) { const grid = lotG.closest('.form-grid'); if (grid) { grid.prepend(lotG); grid.style.rowGap = '10px'; } }
    if (cb && hint && store) {
      // The box and its line on one row (Jun, 5 Dec: "too much space between rows and some can be folded into one line").
      const row = document.createElement('div'); row.className = 'form-group fl-grid-full fl-lot-deduct-row';
      row.style.cssText = 'display:flex;flex-direction:column;row-gap:2px;margin-top:-12px';
      cb.closest('label').style.marginTop = '0';
      row.appendChild(cb.closest('label')); row.appendChild(hint); store.after(row);
      // The "Same as lot" chip beside it, under Storage (Jun, 14 Dec: "deduct and storage hint should be on the same
      // row"): the box takes the left half, the chip the right, so neither leaves a blank half-row.
      const same = document.getElementById('sm-storage-same');
      if (same) {
        row.classList.remove('fl-grid-full');
        const cell = document.createElement('div'); cell.className = 'form-group fl-lot-same-cell';
        cell.style.cssText = 'margin-top:-18px;min-width:0';
        cell.appendChild(same); row.after(cell);
      }
    }
    if (date && store) { let after = store.nextElementSibling && store.nextElementSibling.contains(cb) ? store.nextElementSibling : store; if (after.nextElementSibling && after.nextElementSibling.classList.contains('fl-lot-same-cell')) after = after.nextElementSibling; after.after(date); date.after(grp('sm-by')); }
    document.getElementById('sm-qty')?.addEventListener('input', _sampleLotDeductHint);
    document.getElementById('sm-unit')?.addEventListener('change', _sampleLotDeductHint);
  }, 0);
  showModal(`${isEdit ? flMsg('ui.cost.edit', null, "Edit") : flMsg('ui.tpl.new', null, "New")} ${flMsg('ui.smp.tb_add_sample', null, "Sample")}`, formFields + variantSection, () => {
    const uid = v('modal-uid').trim();
    const uidErr = validateUid(uid, s?.id);
    if (uidErr) { flRefuse(uidErr, 'modal-uid'); return false; }
    const qtyVal = nv('sm-qty');
    // Block negative quantities — there's no physical interpretation of a
    // sample "made" with -50 g. Allow null (left blank) and zero (rare
    // placeholder for a sample being prepped). HTML5 `min="0"` is a hint;
    // browsers don't enforce it on submit, so we double-check here.
    if (Number.isFinite(qtyVal) && qtyVal < 0) {
      flRefuse(flMsg('ui.smp.qty_negative', null, "Sample quantity can’t be negative."), 'sm-qty');
      return false;
    }
    if (Number.isFinite(qtyVal) && qtyVal > 0 && !v('sm-unit').trim()) { flRefuse(flMsg('ui.smp.pick_unit_qty', null, "Pick a unit for the quantity (g, mL, candle…)."), 'sm-unit'); return false; }
    const data = {
      uid, name: v('sm-name'), formulationId: v('sm-form'),
      batchId: v('sm-batch-link'),
      preparedDate: v('sm-date'), preparedTime: v('sm-time'),
      tzOffset: v('sm-time') ? (s?.tzOffset || _eventTzOffset()) : '',
      preparedBy: v('sm-by'),
      quantity: qtyVal, unit: v('sm-unit'), status: getSelectOrOther('sm-status'),
      storageLocation: v('sm-storage'), notes: v('sm-notes'),
      storageCondition: String(v('sm-storage-cond') || '').trim().replace(/\s+/g, ' '),
      ...(v('sm-study-start') || s?.studyStart ? { studyStart: v('sm-study-start') || '' } : {}),
      unitMass: _sampleReadUnitMass(),
    };
    const _lotEl = document.getElementById('sm-lot');
    if (_lotEl && _lotEl.value) { data.lotId = _lotEl.value; data.ingredientId = (document.getElementById('sm-ing') || {}).value || ''; }
    // A brand-new STANDALONE sample lands on its own detail view — fixes the
    // sidebar highlight when it was created from another section, and drops you
    // on what you just made. Samples created in a parent context (a batch, a
    // formula, or while on a sample detail) keep their in-context render below,
    // and edits (s set) stay put.
    let savedSample = s;
    const renderAfter = () => {
      // Asked for by a new test report: on to that report (openNewTestReportPicker).
      if (!s && savedSample && typeof _trReportAfterSample !== 'undefined' && _trReportAfterSample) { _trReportAfterSample = false; const sid = savedSample.id; if (currentView === 'samples') renderSamples(); setTimeout(() => openTestModal(null, sid), 0); return; }
      if (currentView === 'batch-detail') renderBatchDetail(v('sm-batch-link') || (s ? db.samples.find(x=>x.id===s.id)?.batchId : '') || prefillBatchId);
      else if (prefillFormId && currentView === 'formulation-detail') renderFormulationDetail(prefillFormId);   // only when on it (dogfood 11 Dec: the guide's Pull sample, from Samples, landed on the formula)
      else if (currentView === 'sample-detail') renderSampleDetail(s?.id || db.samples[db.samples.length-1]?.id);
      else if (!s && savedSample && savedSample.id) navigate('sample-detail', savedSample.id);
      else renderSamples();
    };

    // Opt-in mini-prep consumption. Eligibility: NEW sample (not edit),
    // no batch link (batches handle their own consumption), formula set,
    // quantity > 0, AND the user explicitly checked the deduct box.
    // When eligible we run the same confirmBatchConsumption flow batches
    // use, with kind='sample' so the modal copy + audit label match.
    // On confirm: createSample + record movements with sampleId. On
    // cancel: re-open the sample modal with the form data as a draft so
    // the user can adjust and try again (mirror of the batch flow).
    const deductChecked = !isEdit && document.getElementById('sm-deduct-stock')?.checked === true;
    const deductEligible = deductChecked
      && !data.batchId
      && data.formulationId
      && Number.isFinite(qtyVal) && qtyVal > 0
      && typeof confirmBatchConsumption === 'function';

    if (isEdit) {
      updateSample(s.id, data);
      renderAfter();
    } else if (!deductEligible) {
      // Standard sample creation — no inventory touch (the historical
      // default; covers aliquots from a batch and any case where the
      // user didn't opt in).
      flCreatedToast(savedSample = createSample(data));
      if (savedSample && savedSample.lotId && document.getElementById('sm-lot-deduct')?.checked) _sampleLotDeduct(savedSample);
      renderAfter();
    } else {
      // Confirm-then-create with inventory deduction. Same shape as
      // the batch preview flow.
      const previewSample = {
        id: 'sample-preview',
        formulationId: data.formulationId,
        targetQuantity: qtyVal,
        unit: data.unit,
        unitMass: data.unitMass || null,   // 1 candle deducts its 226.8 g (2 Dec)
      };
      requestAnimationFrame(() => confirmBatchConsumption(previewSample,
        (okRows) => {
          if (previewSample.lotPins) data.lotPins = previewSample.lotPins;   // LP1: the lots chosen in the dialog
          const created = savedSample = createSample(data); flCreatedToast(created);
          (okRows || []).forEach(r => {
            // Phase 3 Slice 2: draw from specific lots (FIFO/FEFO) when the
            // ingredient has usable lots, else the single aggregate movement —
            // same net stockOnHand decrement, lot↔sample trace lights up.
            const note = `Auto-deducted on sample ${created.uid || created.id}`;
            if (typeof _consumeWithLots === 'function') {
              _consumeWithLots(r, { reason: 'sample', sampleId: created.id, note });
            } else if (typeof recordStockMovement === 'function') {
              recordStockMovement({
                ingredientId: r.ing.id, delta: r.delta, unit: r.unit,
                reason: 'sample', sampleId: created.id, note,
              }, { silent: true });
            }
          });
          if (typeof _audit === 'function' && okRows && okRows.length) {
            _audit('update', 'sample', created.id, `Stock consumption logged: ${okRows.length} ingredient movement${okRows.length === 1 ? '' : 's'}`);
          }
          renderAfter();
        },
        () => {
          // User cancelled the consumption confirm. No sample was
          // created — restore the form data so the user can adjust
          // and try again instead of being dumped back to the list.
          requestAnimationFrame(() => openSampleModal(null, prefillFormId, prefillBatchId, data));
        },
        'sample'
      ));
    }
  }, !!(isEdit && s && s.formulationId && !_smLot)); // wide only for Edit, where the weigh-out table lives; New is a plain form at 640 (Jun, 30 Nov: Add dialogs review)
  if (defaultFormId || defaultBatchId) requestAnimationFrame(() => updateSampleFormInfo());
  // Initial budget hint render after the modal is in the DOM. Like
  // the batch budget hint, this is informational guidance — labs
  // don't track aliquot mass perfectly and a sample exceeding the
  // batch's "remaining" balance is a soft warning, not an error.
  requestAnimationFrame(() => { _sampleBudgetUpdateOnInput(); _sampleDeductRowUpdate(); _sampleToggleUnitMass(); });
}

// Live-update the Deduct Stock checkbox row. Enables the checkbox + sets
// a green hint when eligible (no batch + formula + qty > 0). Disables and
// explains the blocker otherwise. Fired from onchange on batch/formula
// and oninput on quantity/unit. Skipped silently when the row isn't in
// the DOM (edit mode, where the row isn't rendered).
function _sampleDeductRowUpdate() {
  _sampleLotDeductHint();
  const row = document.getElementById('sm-deduct-row');
  if (!row) return;
  const cb = document.getElementById('sm-deduct-stock');
  const hint = document.getElementById('sm-deduct-hint');
  if (!cb || !hint) return;
  const batchId = document.getElementById('sm-batch-link')?.value || '';
  const formId  = document.getElementById('sm-form')?.value || '';
  const qty     = parseFloat(document.getElementById('sm-qty')?.value);
  // An aliquot from a batch can never deduct (the batch already did), so the
  // row is hidden rather than shown as a dead control (build 32g).
  // A lot sample has no formula to deduct either (20 Nov): the row stays hidden.
  row.style.display = (batchId || document.getElementById('sm-lot')) ? 'none' : '';
  let reason = '';
  if (batchId) reason = flMsg('ui.smp.aliquot_deduct_note', null, "Aliquot from a batch — stock was already deducted at the batch level.");
  else if (!formId) reason = flMsg('ui.smp.select_formula_enable', null, "Select a formula to enable.");
  else if (!Number.isFinite(qty) || qty <= 0) reason = flMsg('ui.smp.add_qty_enable', null, "Add a quantity to enable.");
  if (reason) {
    cb.disabled = true;
    cb.checked = false;
    row.style.opacity = '0.6';
    hint.innerHTML = `<span>${esc(reason)}</span>`;
  } else {
    cb.disabled = false;
    row.style.opacity = '';
    hint.innerHTML = `<span style="color:var(--dk-green-fg, #15803d)">${flMsg('ui.smp.eligible_hint', null, "✓ Eligible. On save, the consumption confirm modal will list the deductions.")}</span>`;
  }
}

// Estimate how much of the parent batch is still available after
// subtracting other samples drawn from it. Returns null when the
// concept doesn't apply (no batch, no batch quantity, unit mismatch).
// Lab realism: this is a bookkeeping hint, not a strict ledger.
function _computeSampleBudget(batchId, currentUnit, currentEditingId, currentUnitMass) {
  if (!batchId) return null;
  const batch = (typeof getBatch === 'function') ? getBatch(batchId) : db.batches.find(b => b.id === batchId);
  if (!batch) return null;
  // Tier 3: draw against the batch's actual yield once it's Completed,
  // otherwise its target quantity.
  const be = (typeof effectiveBatchAmount === 'function') ? effectiveBatchAmount(batch) : { amount: parseFloat(batch.targetQuantity), isActual: false };
  const batchQty = be.amount;
  if (batchQty == null || !isFinite(batchQty) || batchQty <= 0) return null;
  const batchUsesActual = be.isActual;
  const batchUnit = (batch.unit || '').trim();
  const formula = (typeof flById === 'function') ? flById('formulations').get(batch.formulationId)
    : (db.formulations || []).find(f => f.id === batch.formulationId);
  const conv = (val, from, um) => (typeof flQtyToBatchUnit === 'function')
    ? flQtyToBatchUnit(val, from, batch, formula, um)
    : (((from || '').trim() === batchUnit) ? parseFloat(val) : null);
  // Sum sibling consumption, converting each sample's quantity into the
  // batch unit (g↔kg, mL↔L directly; mass↔volume via formula density).
  // Samples in units that can't be expressed in the batch unit (e.g.
  // "each") are excluded and counted separately.
  const siblings = ((typeof flGroupBy === 'function') ? (flGroupBy('samples', 'batchId').get(batchId) || []) : (db.samples || [])).filter(s =>
    s.batchId === batchId && s.id !== currentEditingId &&
    s.quantity != null && s.quantity !== '');
  let consumed = 0, unconvertible = 0;
  siblings.forEach(s => { const c = conv(s.quantity, s.unit, s.unitMass); if (c == null) unconvertible++; else consumed += c; });
  const remaining = batchQty - consumed;
  const curConvertible = !currentUnit || currentUnit === batchUnit || conv(1, currentUnit, currentUnitMass) != null;
  return { conv, currentUnitMass, batch, batchQty, batchUnit, batchUsesActual, siblings, consumed, remaining, unconvertible, formula, curConvertible, currentUnit };
}

// Everything but samples that took stock from the batch, in its unit: {out, parts}. Shipped, into sub-batches and
// blends, net adjustments (a returned piece adds back). 0 when the Stock summary isn't loaded or the units differ.
function _sampleBudgetOtherOut(batch, batchUnit) {
  const st = (typeof _batchStockSummary === 'function' && batch) ? _batchStockSummary(batch) : null;
  if (!st || (st.unit || '') !== (batchUnit || '')) return { out: 0, parts: [] };
  const n = v => (isFinite(v) ? +v : 0);
  const fmt = v => parseFloat(v.toFixed(3)).toString();
  const u = esc(batchUnit || '');
  const drawn = n(st.childDrawn) + n(st.blendDrawn) + n(st.hiddenDrawn), shipped = n(st.shipped), net = n(st.adjusted) + n(st.returned);
  const parts = [];
  if (shipped > 1e-9) parts.push(`${flMsg('ui.smp.budget_shipped', {n: fmt(shipped), u: u}, "{{n}} {{u}} shipped")}`);
  if (drawn > 1e-9) parts.push(`${flMsg('ui.smp.budget_other_batches', {n: fmt(drawn), u: u}, "{{n}} {{u}} used in other batches")}`);
  if (Math.abs(net) > 1e-9) parts.push(`${flMsg('ui.smp.budget_adjusted', {sign: net > 0 ? '+' : '', n: fmt(net), u: u}, "{{sign}}{{n}} {{u}} adjusted")}`);
  return { out: +(shipped + drawn - net).toFixed(6), parts };
}

// Re-render the budget hint under Quantity. Wired to oninput on qty,
// onchange on unit + batch selectors, and called once after open.
// Sample variant of the batch-modal helper, with three policy
// differences: (1) no "Use remaining" button — samples are aliquots,
// not the whole rest; (2) only the over-budget state warns; (3) shows
// sibling-count prominently because "5 already pulled, 200g left"
// is the lab-relevant question.
function _sampleBudgetUpdateOnInput() {
  const hintEl = document.getElementById('sm-budget-hint');
  if (!hintEl) return;
  const batchId = document.getElementById('sm-batch-link')?.value || '';
  const unit = document.getElementById('sm-unit')?.value || '';
  const enteredQty = parseFloat(document.getElementById('sm-qty')?.value);
  const info = _computeSampleBudget(batchId, unit, _sampleModalEditingId, _sampleReadUnitMass());
  if (!info) { hintEl.innerHTML = ''; return; }
  const fmt = (n) => Number.isFinite(n) ? parseFloat(n.toFixed(3)).toString() : '—';
  const { batch, batchQty, batchUnit, batchUsesActual, siblings, consumed, unconvertible, formula, curConvertible } = info;
  // What else left the batch (Jun, 11 Dec, stability pull: a fully shipped batch read "19.6 kg remaining"): shipments,
  // sub-batches, blends and adjustments, from the Stock tab's own summary, so the two agree.
  const _out = _sampleBudgetOtherOut(batch, batchUnit);
  const remaining = info.remaining - _out.out;
  if (!curConvertible) {
    const needDens = (typeof _rolledUpDensity === 'function') && !_rolledUpDensity(formula);
    hintEl.innerHTML = `<span style="color:var(--text-muted)">${flMsg('ui.smp.budget_conv_fail', {uid: esc(batch.uid), qty: batchQty, unit: esc(batchUnit), cur: esc(unit || '—'), dens: needDens ? flMsg('ui.smp.need_density', null, "; set the formula density to enable mass↔volume") : ''}, "Batch {{uid}} target is {{qty}} {{unit}}. Can't convert this sample's unit ({{cur}}) to {{unit}}{{dens}}.")}</span>`;
    return;
  }
  // Convert the entered quantity into the batch unit for the budget check.
  const enteredInBatch = (Number.isFinite(enteredQty) && unit && unit !== batchUnit)
    ? info.conv(enteredQty, unit, info.currentUnitMass)
    : enteredQty;
  const sibCount = siblings.length;
  // Three states: blue (no entry), green (within budget), amber (over)
  let color = 'var(--dk-blue-fg, #1e40af)', bg = 'var(--dk-blue-bg, #eff6ff)', bd = 'var(--dk-blue-line, #bfdbfe)';
  let warn = '';
  if (Number.isFinite(enteredInBatch) && enteredInBatch > 0) {
    if (enteredInBatch > remaining + 1e-9) {
      color = 'var(--dk-amber-fg, #b45309)'; bg = 'var(--dk-amber-bg, #fffbeb)'; bd = 'var(--dk-amber-line, #fde68a)';
      warn = ' <strong>' + flMsg('ui.smp.over_budget', {n: fmt(enteredInBatch - remaining), unit: esc(batchUnit)}, "Over budget by {{n}} {{unit}}.") + '</strong>';
    } else {
      color = 'var(--dk-green-fg, #15803d)'; bg = 'var(--dk-green-bg, #f0fdf4)'; bd = 'var(--dk-green-line, #bbf7d0)';
      // Jun, 2 Dec: "100 pouches remaining" with 5 typed read as not deducted. Say what this sample leaves.
      warn = ' · <strong>' + flMsg('ui.smp.left_after', {n: fmt(remaining - enteredInBatch), unit: esc(_uN(remaining - enteredInBatch, batchUnit))}, "{{n}} {{unit}} left after this sample") + '</strong>';
    }
  }
  const convNote = (Number.isFinite(enteredQty) && unit && unit !== batchUnit && Number.isFinite(enteredInBatch))
    ? ' <span style="color:var(--text-muted)">(' + flMsg('ui.smp.budget_conv_eq', {a: fmt(enteredQty), ua: esc(unit), b: fmt(enteredInBatch), ub: esc(batchUnit)}, "{{a}} {{ua}} = {{b}} {{ub}}") + ')</span>' : '';
  const outText = _out.parts.length ? ' · ' + _out.parts.join(' · ') : '';
  const sibText = sibCount > 0
    ? (sibCount === 1 ? flMsg('ui.smp.sib_one', {n: sibCount, qty: fmt(consumed), unit: esc(batchUnit)}, "{{n}} sample already pulled ({{qty}} {{unit}})") : flMsg('ui.smp.sib_many', {n: sibCount, qty: fmt(consumed), unit: esc(batchUnit)}, "{{n}} samples already pulled ({{qty}} {{unit}})"))
    : flMsg('ui.smp.sib_none', null, "no samples pulled yet");
  const uncNote = unconvertible > 0 ? ' · <span style="color:var(--dk-amber-fg, #b45309)">' + flMsg('ui.bat.other_units_excluded', {n: unconvertible}, "{{n}} in other units excluded") + '</span>' : '';
  hintEl.innerHTML = `<div style="padding:5px 8px;background:${bg};border:1px solid ${bd};border-radius:5px;color:${color}">
    ${remaining > 1e-9 ? `<strong>${flMsg('ui.smp.remaining_val', {n: fmt(remaining), unit: esc(_uN(remaining, batchUnit))}, "{{n}} {{unit}}")}</strong> ${flMsg('ui.smp.remaining_from', null, "remaining from")}` : `<strong>${flMsg('ui.smp.nothing_left', null, "Nothing left")}</strong>${remaining < -1e-9 ? ` (${flMsg('ui.smp.over_drawn', {n: fmt(-remaining), unit: esc(batchUnit)}, "over-drawn by {{n}} {{unit}}")}` : ''} ${flMsg('ui.pt.calc_in', null, "in")}`} <span style="font-family:ui-monospace,monospace;font-size:11px">${esc(batch.uid)}</span> <span style="color:var(--text-muted)">(${batchQty} ${esc(_uN(batchQty, batchUnit))} ${batchUsesActual ? flMsg('ui.bat.actual_yield_word', null, "actual yield") : flMsg('ui.stk.batch_word', null, "batch")} · ${sibText}${outText}${uncNote})</span>${convNote}${warn}
  </div>`;
}

// ---- Sample name suggestions (Jun, 18 Oct) ----
// A "Suggest" button on a new sample, or an unnamed one being edited, like a batch's Description. Most
// specific first: this batch's own series advanced ("Atlas BC-1 S1" → "S2", "Retain 1" → "Retain 2",
// "T0" → "T1"); then "<formula> S<n>" from the count; then names without a number used on this formula's
// samples, as they are. The formula's own name is masked first, so its digits are not read as the number.
// Editing an unnamed sample counts only the samples made before it. Nothing here leaves the device.
const _SM_NUM_RX = /(\d+)(?!.*\d)/;
function _smSuggestNames(ctx) {
  const f = ctx.formId ? (db.formulations || []).find(x => x.id === ctx.formId) : null;
  const batch = ctx.batchId ? (db.batches || []).find(x => x.id === ctx.batchId) : null;
  // A sample of a raw-material lot (incoming QC) has neither: its names run within the lot's own samples.
  const lot = !f && !batch && ctx.lotId ? (db.lots || []).find(x => x.id === ctx.lotId) : null;
  if (!f && !batch && !lot) return [];
  const all = (db.samples || []).filter(s => s && s.id !== ctx.editingId);
  const pool = batch ? all.filter(s => s.batchId === batch.id) : lot ? all.filter(s => s.lotId === lot.id) : all.filter(s => s.formulationId === f.id);
  const self = ctx.editingId ? (db.samples || []).find(s => s && s.id === ctx.editingId) : null;
  const mine = self && self.createdAt ? pool.filter(s => String(s.createdAt || '') < String(self.createdAt)) : pool;
  const taken = new Set(pool.map(s => String(s.name || '').trim().toLowerCase()).filter(Boolean));
  const out = [];
  const add = t => { t = String(t || '').trim(); if (t && !out.includes(t) && !taken.has(t.toLowerCase())) out.push(t); };
  const label = String((f && f.name) || (batch && batch.uid) || (lot && (lot.lotNumber || lot.uid)) || 'Sample').trim();
  const MASK = '\u0000';
  const series = new Map();
  mine.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).forEach(s => {
    const name = String(s.name || '').trim();
    if (!name) return;
    const masked = label ? name.split(label).join(MASK) : name;
    const m = _SM_NUM_RX.exec(masked);
    if (!m) return;
    // A number that is a condition, not a count ("Stability jar 40C", "25 °C / 60% RH"): no series (dogfood 17 Dec,
    // round 10 suggested "Stability jar 41C").
    if (/^\s*(°|º|[CFK]\b|%|rh\b|mg\b|g\b|kg\b|ml\b|l\b|h\b|hr|min\b|mo\b|month|week|wk|day|d\b|ppm|cp\b|ku\b)/i.test(masked.slice(m.index + m[1].length))) return;
    const tpl = masked.slice(0, m.index) + '{n}' + masked.slice(m.index + m[1].length);
    const g = series.get(tpl.toLowerCase()) || { tpl, pad: m[1].length, n: -1 };
    g.n = Math.max(g.n, parseInt(m[1], 10)); g.pad = Math.max(g.pad, m[1].length);
    series.set(tpl.toLowerCase(), g);
  });
  series.forEach(g => {
    for (let k = g.n + 1; k < g.n + 1000; k++) {
      const t = g.tpl.replace('{n}', g.pad > 1 ? String(k).padStart(g.pad, '0') : String(k)).split(MASK).join(label);
      if (!taken.has(t.toLowerCase())) { add(t); break; }
    }
  });
  for (let k = mine.length + 1; k < mine.length + 1000; k++) {
    const t = lot ? `${label} QC ${k}` : `${label} S${k}`;
    if (!taken.has(t.toLowerCase())) { add(t); break; }
  }
  // More to cycle through (Jun, 21 Oct: Suggest "stopped advancing" with one name): the batch's ID with the
  // sample number, a retain, a stability start (T0) when no T series exists yet, and today's date.
  const k = mine.length + 1, has = rx => [...series.values()].some(g => rx.test(g.tpl));
  if (batch && batch.uid) add(`${batch.uid}-S${k}`);
  if (!has(/^retain\b/i)) add('Retain 1');   // no retain series yet: this starts one
  if (lot) {
    add('Incoming QC');
    const ing = (db.ingredients || []).find(i => i.id === lot.ingredientId);
    if (ing && ing.name) add(`${ing.name} — ${label}`);
  } else if (!has(/^t\{n\}$/i)) add('T0');
  const d = new Date();
  add(`${label} — ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  if (f) all.filter(s => s.formulationId === f.id).forEach(s => {
    const name = String(s.name || '').trim();
    if (name && !/\d/.test(name.split(label).join(''))) add(name);
  });
  return out.slice(0, 8);
}
function _smNameCtx() {
  return { batchId: document.getElementById('sm-batch-link')?.value || '', formId: document.getElementById('sm-form')?.value || '',
           lotId: document.getElementById('sm-lot')?.value || '', editingId: _sampleModalEditingId };
}
function smSuggestName() {
  const inp = document.getElementById('sm-name');
  if (!inp) return;
  const list = _smSuggestNames(_smNameCtx());
  if (!list.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.samples.message.toast.4eba6293dc", { defaultValue: "Pick a batch or a formula first." }) : ('Pick a batch or a formula first.'))); document.getElementById('sm-batch-link')?.focus(); return; }
  // Clicked again on our own suggestion → the next one; otherwise the first.
  const cur = list.indexOf(inp.value.trim());
  inp.value = list[cur >= 0 ? (cur + 1) % list.length : 0];
  inp.focus();
  inp.select();
}
function _smRefreshNameHint() {
  const inp = document.getElementById('sm-name');
  if (!inp || !inp.parentElement || !inp.parentElement.querySelector('button[onclick="smSuggestName()"]')) return;
  inp.placeholder = flMsg('ui.sv.name_placeholder', {name: _smSuggestNames(_smNameCtx())[0] || 'Retain 1'}, "e.g. {{name}}");
}

// "Same as batch" chip under Storage (Jun, 7 Dec): a sample usually goes somewhere else (retain fridge, QC bench,
// stability chamber), so the location is never copied silently. One tap fills it when it is the same place.
function _smStorageSameHtml(loc, what, cur) {
  loc = String(loc || '').trim();
  if (!loc || String(cur || '').trim() === loc) return '';
  return `<button type="button" class="btn btn-secondary btn-sm" style="margin-top:6px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" data-loc="${esc(loc)}" onclick="_smStorageUseSame(this)" title="${flMsg('ui.smp.same_storage_tip', {what: what}, "Fill Storage Location with the {{what}}'s location")}">${flMsg('ui.smp.same_storage', {what: what}, "Same as {{what}}:")} <span translate="no">${esc(loc)}</span></button>`;
}
function _smStorageSuggest() {
  const box = document.getElementById('sm-storage-same');
  if (!box) return;
  const lotId = (document.getElementById('sm-lot') || {}).value;
  const lot = lotId ? (db.lots || []).find(l => l && l.id === lotId) : null;
  const bId = (document.getElementById('sm-batch-link') || {}).value;
  const b = !lot && bId ? (db.batches || []).find(x => x && x.id === bId) : null;
  box.innerHTML = _smStorageSameHtml(lot ? lot.location : b && b.location, lot ? flMsg('ui.cost.lot_prefix', null, "lot") : flMsg('ui.stk.batch_word', null, "batch"), (document.getElementById('sm-storage') || {}).value);
}
function _smStorageUseSame(btn) {
  const inp = document.getElementById('sm-storage');
  if (inp && btn) inp.value = btn.dataset.loc || '';
  _smStorageSuggest();
}
function onSampleBatchChange() {
  const sel = document.getElementById('sm-batch-link');
  const opt = sel.options[sel.selectedIndex];
  const formId = opt?.dataset?.formid;
  if (formId) {
    const formSel = document.getElementById('sm-form');
    if (formSel) formSel.value = formId;
  }
  // A new sample follows a count batch's unit and mass per unit (2 Dec); a unit you typed stays.
  const uEl = document.getElementById('sm-unit'), cu = _smBatchCountUnit(sel.value);
  if (!_sampleModalEditingId && uEl && !uEl.dataset.touched && (cu || uEl.dataset.auto)) {
    uEl.value = cu || 'g';
    if (cu) uEl.dataset.auto = '1'; else delete uEl.dataset.auto;
    const um = cu ? _smUnitMassInit(null, sel.value) : null, mv = document.getElementById('sm-unitmass-val'), mu = document.getElementById('sm-unitmass-unit');
    if (um && mv) { mv.value = um.value; if (mu) mu.value = um.unit || 'g'; }
    _sampleToggleUnitMass();
  }
  updateSampleFormInfo();
}

function updateSampleFormInfo() {
  _smRefreshNameHint();   // the name's hint follows the batch / formula (a typed name is never touched)
  const formId = document.getElementById('sm-form')?.value;
  const panel = document.getElementById('sm-form-info');
  if (!panel) return;
  if (!formId) { panel.style.display = 'none'; return; }
  const f = db.formulations.find(x => x.id === formId);
  if (!f) { panel.style.display = 'none'; return; }
  const proj = db.projects.find(p => p.id === f.projectId);
  // A picked batch's own as-prepared amounts, the ones the sample inherits, ahead of the recipe's (dogfood 20 Dec, round 13).
  const _b = (db.batches || []).find(x => x.id === document.getElementById('sm-batch-link')?.value);
  const asMade = !!(_b && _b.formulationId === f.id && Array.isArray(_b.actualComposition) && _b.actualComposition.length);
  const comp = asMade ? _b.actualComposition : (f.composition || []);
  const topIngs = comp.slice(0, 5).map(c => {
    const ing = db.ingredients.find(i => i.id === c.ingredientId);
    return ing ? `<span style="background:var(--dk-violet-bg2, #ede9fe);color:var(--dk-violet-fg, #6d28d9);border-radius:4px;padding:1px 7px;font-size:11px;margin-right:4px">${esc(ing.name)} ${esc(c.amount)} ${esc(c.unit ||'wt%')}</span>` : '';
  }).join('');
  panel.style.display = '';
  panel.innerHTML = `
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:${comp.length?(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.samples.html.template.e7079f3f2f", { defaultValue: "8px" }) : ('8px')):'0'}">
      <span style="font-weight:600;color:var(--primary)">${esc(f.name)}${f.version?' <span style="color:var(--text-muted);font-weight:400">v'+esc(f.version)+'</span>':''}</span>
      ${statusBadge(f.status)}
      ${proj ? `<span style="font-size:11px;color:var(--dk-violet-fg, #7e22ce)">▣ ${esc(proj.name)}</span>` : ''}
    </div>
    ${comp.length ? `<div style="margin-top:4px"><span style="font-size:11px;color:var(--text-muted);margin-right:6px">${asMade ? flMsg('ui.smp.as_prepared_in', {uid: esc(_b.uid || flMsg('ui.stk.the_batch', null, "the batch"))}, "As prepared in <span translate=\"no\">{{uid}}</span>") : flMsg('ui.rpt.sec_composition', null, "Composition")}:</span>${topIngs}${comp.length>5?`<span style="font-size:11px;color:var(--text-muted)" title="${esc(comp.slice(5).map(c => { const i = db.ingredients.find(x => x.id === c.ingredientId); return i ? `${i.name} ${esc(c.amount)} ${esc(c.unit || 'wt%')}` : ''; }).filter(Boolean).join(', '))}">${flMsg('ui.audit.more_count', {n: comp.length - 5}, "+{{n}} more")}</span>`:''}</div>` : ''}
  `;
}

// ============================================================
// SAMPLE DETAIL
// ============================================================
// Inline lineage trail rendered into the Batch field of the sample meta
// card. Shows the immediate batch as a link; if the batch has ancestors,
// adds a second line tracing back to the origin batch so a Morgan user
// looking at a fired-disc sample can see "from Discs from Blend A, from
// Powder Blend A" without opening the batch page.
function _sampleBatchLineageHtml(batch) {
  const link = `<a style="color:var(--primary);cursor:pointer" onclick="navigate('batch-detail','${batch.id}')">${esc(batch.uid)}</a>`;
  const ancestors = (typeof getBatchAncestors === 'function') ? getBatchAncestors(batch.id) : [];
  if (!ancestors.length) return link;
  // Oldest first → flow rightward into current batch. Truncate to 4
  // ancestors so the cell doesn't bloat; deeper chains show the batch's
  // own Lineage card instead.
  const shown = ancestors.slice(-4);
  const overflow = ancestors.length - shown.length;
  const trail = shown.map(a =>
    `<a style="color:var(--text-muted);cursor:pointer;font-size:11.5px" onclick="navigate('batch-detail','${a.id}')">${esc(a.uid)}</a>`
  ).join(' <span style="color:var(--dk-dim, #cbd5e1)">›</span> ');
  const overflowChip = overflow > 0
    ? `<span style="color:var(--text-muted);font-size:11.5px">… +${overflow}</span> <span style="color:var(--dk-dim, #cbd5e1)">›</span> `
    : '';
  return `${link}
    <div style="margin-top:2px;display:flex;align-items:center;gap:4px;flex-wrap:wrap">
      ${overflowChip}${trail} <span style="color:var(--dk-dim, #cbd5e1)">›</span>
      <span style="font-size:11.5px;color:var(--text-muted);font-weight:500">${esc(batch.uid)}</span>
    </div>`;
}

// A sample's best-by = the batch's expiry (batch date + the batch formula's shelf
// life) when it came from a batch; else the sample's own date + its formula's shelf
// life. Null when no shelf life applies. Shared by the detail + list.
function _sampleBestBy(s, batch, f) {
  if (typeof shelfLifeExpiryISO !== 'function') return null;
  if (batch) { const bf = (db.formulations || []).find(x => x.id === batch.formulationId) || f; return (typeof batchBestByISO === 'function') ? batchBestByISO(batch, bf) : shelfLifeExpiryISO(bf, batch.preparedDate); }
  return shelfLifeExpiryISO(f, s.preparedDate);
}

// The page's tabs (Jun, 24 Dec): Overview keeps the notebook, as on a batch; files and history have their own. A redraw of
// the page keeps the tab; leaving it doesn't, so a link always opens Overview and Back opens the tab you left.
const SAMPLE_DETAIL_TABS = ['overview', 'documents', 'history'];
let _activeSampleTab = 'overview', _lastSampleDetailId = null, _sampleTabFresh = false;
window._viewReturnCapturers = window._viewReturnCapturers || {};
window._viewReturnCapturers['sample-detail'] = () => (_lastSampleDetailId ? { id: _lastSampleDetailId, tab: _activeSampleTab } : null);
window._viewLeaveHooks = window._viewLeaveHooks || {};
window._viewLeaveHooks['sample-detail'] = () => { _sampleTabFresh = true; };
function sampleTabClick(tab) {
  _activeSampleTab = SAMPLE_DETAIL_TABS.includes(tab) ? tab : 'overview';
  document.querySelectorAll('#sample-tabs .tab').forEach(el => el.classList.toggle('active', el.dataset.tab === _activeSampleTab));
  SAMPLE_DETAIL_TABS.forEach(t => {
    const el = document.getElementById('tab-sample-' + t);
    if (el) el.style.display = t === _activeSampleTab ? '' : 'none';
  });
  if (typeof flRecordTabOpened === 'function') flRecordTabOpened('tab-sample-' + _activeSampleTab);
  if (typeof flRecordPageRedrawn === 'function') setTimeout(flRecordPageRedrawn, 0);
}
// A bare id, or {id, tab} to land on a tab: then the plain id is kept, so a later redraw keeps the tab picked since.
function _sampleTabFor(params) {
  const obj = params && typeof params === 'object', id = obj ? params.id : params, want = obj ? params.tab : null;
  if (_lastSampleDetailId !== id || _sampleTabFresh) _activeSampleTab = 'overview';
  _lastSampleDetailId = id; _sampleTabFresh = false;
  if (want && SAMPLE_DETAIL_TABS.includes(want)) _activeSampleTab = want;
  if (obj && typeof _currentParams !== 'undefined' && _currentParams === params) _currentParams = id;
  return id;
}
function renderSampleDetail(id) {
  id = _sampleTabFor(id);
  const s = getSample(id);
  if (!s) { navigate('samples'); return; }
  const f = db.formulations.find(x => x.id === s.formulationId);
  const batch = db.batches.find(x => x.id === s.batchId);
  const tests = db.testResults.filter(t => t.sampleId === s.id);
  const totalMeasurements = tests.reduce((sum, t) => sum + (t.measurements||[]).filter(m => typeof _taBlankReading !== 'function' || !_taBlankReading(m)).length, 0);
  // Test Performance card data — populated lazily via the helper so
  // samples with no tests don't pay any work.
  const perfCardHtml = (typeof _samplePerformanceCardHtml === 'function')
    ? _samplePerformanceCardHtml(s)
    : '';

  {
    const _star = (typeof favStarHtml === 'function') ? favStarHtml('sample', s.id) + ' ' : '';
    document.getElementById('page-title').innerHTML = _star + esc(s.name || s.uid || s.id) + flRecordLockHtml(_projectOfRecord(s));
  }
  // Topbar convention (see js/topbar-overflow.js): Edit + the primary stay at the
  // top level and everything occasional goes behind ⋯ via data-of="always", with
  // .btn-danger sorted to the bottom of that menu. This view was the one detail
  // page that never got the hints, so it showed six top-level buttons where batch
  // — the same kind of object: a physical thing you label, print and delete —
  // shows three. Matched to batch exactly.
  document.getElementById('topbar-actions').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.samples.html.template.9d29e69947", { defaultValue: "<button class=\"btn btn-secondary\" onclick=\"openSampleModal('{{p0}}')\">{{p1}} {{p2}}</button> <button class=\"btn btn-secondary\" data-of=\"always\" onclick=\"duplicateSample('{{p3}}')\">{{p4}} Duplicate</button> {{p5}} <button class=\"btn btn-secondary\" data-of=\"always\" onclick=\"openSamplePrintConfig('{{p6}}')\" title=\"{{p7}}\"><img class=\"print-icon\" src=\"icns-svg/actions/printer.svg?v=c22bc95dcb\" alt=\"\"> {{p8}}</button> {{p9}} <button class=\"btn btn-secondary\" data-of=\"always\" onclick=\"openLabelPrintModal('sample',['{{p10}}'])\" title=\"{{p11}}\">{{p12}} {{p13}}</button> <button class=\"btn btn-primary\" data-tour=\"sample.add-test\" onclick=\"openTestModal(null,'{{p14}}')\" title=\"{{p15}}\" aria-label=\"{{p16}}\">+<span class=\"tb-cta-label\">&nbsp;{{p17}}</span></button> <button class=\"btn btn-danger\" data-of=\"always\" onclick=\"deleteSampleAndBack('{{p18}}','{{p19}}')\">✕ Delete</button>", p0: s.id, p1: ICON.edit, p2: flMsg('ui.cost.edit', null, "Edit"), p3: s.id, p4: ICON.dup, p5: typeof flSampleReturnable === 'function' && flSampleReturnable(s) ? `<button class="btn btn-secondary" data-of="always" onclick="openSampleReturnModal('${s.id}')">↩ ${flMsg('ui.bstk.return_to_stock', null, "Return to batch stock")}</button>` : '', p6: s.id, p7: flMsg('ui.smp.print_coa_tip', null, "Print / Save as PDF. A Certificate of Analysis: test reports vs spec with pass/fail and release sign-off"), p8: flMsg('ui.ing.print_btn', null, "Print"), p9: typeof flShareBtnHtml === 'function' ? flShareBtnHtml('sample', s.id) : '', p10: s.id, p11: flMsg('ui.smp.print_label_tip', null, "Print a barcode / QR label for this sample"), p12: ICON.barcode, p13: flMsg('ui.frg.word_label', null, "Label"), p14: s.id, p15: flMsg('ui.smp.add_test_report', null, "Add Test Report"), p16: flMsg('ui.smp.add_test_report', null, "Add Test Report"), p17: flMsg('ui.audit.type.test_result', null, "Test Report"), p18: s.id, p19: escJsAttr(s.uid||s.name||'') }) : (`
    <button class="btn btn-secondary" onclick="openSampleModal('${s.id}')">${ICON.edit} ${flMsg('ui.cost.edit', null, "Edit")}</button>
    <button class="btn btn-secondary" data-of="always" onclick="duplicateSample('${s.id}')">${ICON.dup} Duplicate</button>
    ${typeof flSampleReturnable === 'function' && flSampleReturnable(s) ? `<button class="btn btn-secondary" data-of="always" onclick="openSampleReturnModal('${s.id}')">↩ ${flMsg('ui.bstk.return_to_stock', null, "Return to batch stock")}</button>` : ''}
    <button class="btn btn-secondary" data-of="always" onclick="openSamplePrintConfig('${s.id}')" title="${flMsg('ui.smp.print_coa_tip', null, "Print / Save as PDF. A Certificate of Analysis: test reports vs spec with pass/fail and release sign-off")}"><img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> ${flMsg('ui.ing.print_btn', null, "Print")}</button>
    ${typeof flShareBtnHtml === 'function' ? flShareBtnHtml('sample', s.id) : ''}
    <button class="btn btn-secondary" data-of="always" onclick="openLabelPrintModal('sample',['${s.id}'])" title="${flMsg('ui.smp.print_label_tip', null, "Print a barcode / QR label for this sample")}">${ICON.barcode} ${flMsg('ui.frg.word_label', null, "Label")}</button>
    <button class="btn btn-primary" data-tour="sample.add-test" onclick="openTestModal(null,'${s.id}')" title="${flMsg('ui.smp.add_test_report', null, "Add Test Report")}" aria-label="${flMsg('ui.smp.add_test_report', null, "Add Test Report")}">+<span class="tb-cta-label">&nbsp;${flMsg('ui.audit.type.test_result', null, "Test Report")}</span></button>
    <button class="btn btn-danger" data-of="always" onclick="deleteSampleAndBack('${s.id}','${escJsAttr(s.uid||s.name||'')}')">✕ Delete</button>
  `));

  document.getElementById('content').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.samples.html.template.3e1562b5a8", { defaultValue: "<div class=\"breadcrumb\"> <a onclick=\"navigate('samples')\">{{p0}}</a> <span class=\"sep\">›</span> <span>{{p1}}</span> </div> {{p2}} <div class=\"tabs\" id=\"sample-tabs\"> <div class=\"tab active\" data-tab=\"overview\" onclick=\"sampleTabClick('overview')\">{{p3}}</div> <div class=\"tab\" data-tab=\"documents\" onclick=\"sampleTabClick('documents')\">{{p4}}<span id=\"attach-tab-n-{{p5}}\">{{p6}}</span></div> <div class=\"tab\" data-tab=\"history\" onclick=\"sampleTabClick('history')\">{{p7}}</div> </div> <div id=\"tab-sample-overview\"> <!-- Meta --> <div class=\"card\" style=\"margin-bottom:16px\"> <div class=\"card-body\"> <div style=\"display:flex;gap:14px;align-items:flex-start\"> {{p8}} <div style=\"flex:1;min-width:0\"> <div class=\"detail-grid\" style=\"grid-template-columns:repeat(4,1fr)\"> <div class=\"detail-field\"><div class=\"label\">ID</div><div class=\"value\">{{p9}}</div></div> {{p10}} {{p11}} <div class=\"detail-field\"{{p12}}><div class=\"label\">{{p13}}</div><div class=\"value\">{{p14}}</div></div> <div class=\"detail-field\"{{p15}}><div class=\"label\">{{p16}}</div><div class=\"value\">{{p17}}{{p18}}{{p19}}</div></div> <div class=\"detail-field\"><div class=\"label\">{{p20}}</div><div class=\"value\">{{p21}}</div></div> <div class=\"detail-field\"><div class=\"label\">{{p22}}</div><div class=\"value\"{{p23}}>{{p24}}</div></div> <div class=\"detail-field\"><div class=\"label\">{{p25}}</div><div class=\"value\">{{p26}}</div></div> <div class=\"detail-field\"><div class=\"label\">Quantity</div><div class=\"value\">{{p27}}{{p28}}</div></div> {{p29}} {{p30}} {{p31}} <div class=\"detail-field\"><div class=\"label\">{{p32}}</div><div class=\"value\">{{p33}}</div></div> {{p34}} {{p35}} <div class=\"detail-field\" style=\"grid-column:span 2\"><div class=\"label\">{{p36}}</div><div class=\"value\">{{p37}}</div></div> </div> {{p38}} </div> </div> </div> </div> {{p39}} {{p40}} {{p41}} <!-- Test summary --> <div class=\"stat-grid\" style=\"margin-bottom:16px\"> <div class=\"stat-card\"><div class=\"label\">{{p42}}</div><div class=\"value\">{{p43}}</div></div> <div class=\"stat-card blue\"><div class=\"label\">{{p44}}</div><div class=\"value\">{{p45}}</div></div> </div> {{p46}} <!-- Test results --> <div class=\"card\"> <div class=\"card-header\"><h2>{{p47}}</h2> <div style=\"display:flex;gap:8px;align-items:center\"> {{p48}} {{p49}} <button class=\"btn btn-primary btn-sm\" onclick=\"openTestModal(null,'{{p50}}')\">+ {{p51}}</button> </div> </div> <div class=\"table-wrap\"> <table id=\"sample-tests-table\" data-no-freeze> <thead> <tr> {{p52}} {{p53}} {{p54}} {{p55}} {{p56}} {{p57}} <th data-col=\"actions\">{{p58}}</th> </tr> </thead> <tbody id=\"test-tbody-{{p59}}\"> {{p60}} </tbody> </table> </div> </div> {{p61}} </div><!-- /#tab-sample-overview --> <div id=\"tab-sample-documents\" style=\"display:none\">{{p62}}</div> <div id=\"tab-sample-history\" style=\"display:none\">{{p63}}</div>", p0: flMsg('ui.col.samples', null, "Samples"), p1: esc(s.uid||s.id), p2: typeof flTalkBarHtml === 'function' ? flTalkBarHtml('sample', s) : '', p3: flMsg('ui.rpt.sec_overview', null, "Overview"), p4: flMsg('ui.dash.link.documents', null, "Documents"), p5: esc(s.id), p6: flTabCount((s.fileAttachments || []).length || null), p7: typeof flHistoryTabLabel === 'function' ? flHistoryTabLabel('sample', s.id) : flMsg('ui.audit.history', null, "History"), p8: coverThumbDetail(s), p9: uidBadge(s.uid), p10: s.name ? `<div class="detail-field"><div class="label">${flMsg('ui.col.name', null, "Name")}</div><div class="value">${esc(s.name)}</div></div>` : '', p11: flSampleLotFieldsHtml(s), p12: s.lotId && !s.formulationId ? ' style="display:none"' : '', p13: flMsg('ui.col.formula', null, "Formula"), p14: f ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('formulation-detail','${f.id}')" data-formula-popover-id="${f.id}">${esc(f.name)}</a>` : flMissingRefHtml('formulation', s.formulationId), p15: s.lotId && !s.batchId ? ' style="display:none"' : '', p16: flMsg('ui.col.batch', null, "Batch"), p17: batch ? _sampleBatchLineageHtml(batch) : flMissingRefHtml('batch', s.batchId), p18: typeof flBatchHoldTagHtml === 'function' ? flBatchHoldTagHtml(batch) : '', p19: typeof flSampleRetainNoteHtml === 'function' ? flSampleRetainNoteHtml(s, batch) : '', p20: flMsg('ui.col.status', null, "Status"), p21: sampleStatusBadge(s.status), p22: flMsg('ui.rpt.col_prepared', null, "Prepared"), p23: s.tzOffset?` title="${esc(s.tzOffset)}"`:'', p24: esc(_fmtDateTime(s.preparedDate, s.preparedTime)), p25: flMsg('ui.col.prepared_by', null, "Prepared By"), p26: esc(s.preparedBy||'—'), p27: s.quantity != null ? esc(String(s.quantity)) + ' ' + esc(_uN(s.quantity, s.unit||'')) : '—', p28: (() => { const r = typeof flSampleReturned === 'function' ? flSampleReturned(s) : 0; return r > 0 ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:2px">${+r.toFixed(4)} ${esc(_uN(r, s.unit || ''))} ${flMsg('ui.smp.returned_to_batch', null, "returned to batch stock")}</div>` : ''; })(), p29: s.unitMass && +s.unitMass.value > 0 && _smIsCountUnit(s.unit) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.samples.html.template.dd3368c952", { defaultValue: "<div class=\"detail-field\"><div class=\"label\">Mass per unit</div><div class=\"value\">{{p0}} {{p1}} {{p2}}</div></div>", p0: esc(String(s.unitMass.value)), p1: esc(s.unitMass.unit || ''), p2: flMsg('ui.smp.per_unit_value', {unit: esc(s.unit || flMsg('ui.doegen.unit_ph', null, "unit"))}, "per {{unit}}") }) : (`<div class="detail-field"><div class="label">Mass per unit</div><div class="value">${esc(String(s.unitMass.value))} ${esc(s.unitMass.unit || '')} ${flMsg('ui.smp.per_unit_value', {unit: esc(s.unit || flMsg('ui.doegen.unit_ph', null, "unit"))}, "per {{unit}}")}</div></div>`)) : '', p30: (function(){ const iso = _sampleBestBy(s, batch, f); return iso ? `<div class="detail-field"><div class="label">Best by</div><div class="value" title="${flMsg('ui.smp.best_by_tip', {src: batch ? flMsg('ui.stk.batch_word', null, "batch") : flMsg('ui.ob.recent.sample', null, "sample")}, "From the {{src}} date + the formula's shelf life")}">${typeof shelfLifeBadgeHtml === 'function' ? shelfLifeBadgeHtml(iso) : iso}</div></div>` : ''; })(), p31: s.quantity != null && typeof entityCostValueHtml === 'function' && !(typeof flCostHidden === 'function' && flCostHidden()) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.samples.html.template.bfb29f6ac8", { defaultValue: "<div class=\"detail-field\"><div class=\"label\">Cost</div><div class=\"value\">{{p0}}</div></div>", p0: entityCostValueHtml(Object.assign({ kind: 'sample', id: s.id }, _sampleCostQty(s), { formula: f, override: s.costOverride, overrideCcy: s.costOverrideCcy, note: s.costOverrideNote })) }) : (`<div class="detail-field"><div class="label">Cost</div><div class="value">${entityCostValueHtml(Object.assign({ kind: 'sample', id: s.id }, _sampleCostQty(s), { formula: f, override: s.costOverride, overrideCcy: s.costOverrideCcy, note: s.costOverrideNote }))}</div></div>`)) : '', p32: flMsg('ui.col.storage', null, "Storage"), p33: s.storageLocation && typeof flLocLinkHtml === 'function' ? flLocLinkHtml(s.storageLocation) : esc(s.storageLocation||'—'), p34: s.storageCondition ? `<div class="detail-field"><div class="label">${flMsg('ui.smp.storage_condition', null, "Storage condition")}</div><div class="value">${esc(s.storageCondition)}</div></div>` : '', p35: s.studyStart ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.samples.html.template.7b20fb315d", { defaultValue: "<div class=\"detail-field\"><div class=\"label\">Study day 0</div><div class=\"value\">{{p0}}</div></div>", p0: esc(s.studyStart) }) : (`<div class="detail-field"><div class="label">Study day 0</div><div class="value">${esc(s.studyStart)}</div></div>`)) : '', p36: flMsg('ui.col.notes', null, "Notes"), p37: esc(s.notes||'—'), p38: typeof renderEntityAuditFooterHtml === 'function' ? renderEntityAuditFooterHtml('sample', s.id, { historyJs: "sampleTabClick('history')" }) : '', p39: typeof blendLineageCardHtml === 'function' ? blendLineageCardHtml(s) : '', p40: typeof sampleBlendChildrenCardHtml === 'function' ? sampleBlendChildrenCardHtml(s) : '', p41: _sampleAsPreparedCardHtml(s), p42: flMsg('ui.dash.map.testing.name', null, "Test Reports"), p43: tests.length, p44: flMsg('ui.smp.total_measurements', null, "Total Measurements"), p45: totalMeasurements, p46: perfCardHtml, p47: flMsg('ui.dash.map.testing.name', null, "Test Reports"), p48: tests.length >= 2 ? `<button class="btn btn-secondary btn-sm" onclick="openTestCompareWith('tests',[${tests.map(t => `'${t.id}'`).join(',')}])" title="${flMsg('ui.smp.compare_tests_tip', {n: tests.length}, "Compare the {{n}} test reports of this sample side by side. Back returns here.")}"><span class="fl-compare" aria-hidden="true"></span> ${flMsg('ui.tpl.compare_btn', null, "Compare")}</button>` : '', p49: typeof openInListBtnHtml === 'function' ? openInListBtnHtml('test', tests) : '', p50: s.id, p51: flMsg('ui.smp.add_test_report', null, "Add Test Report"), p52: thSort('sampleTests','uid',flMsg('ui.col.id', null, "ID")), p53: thSort('sampleTests','reportName',flMsg('ui.col.report_name', null, "Report Name")), p54: thSort('sampleTests','testDate',flMsg('ui.col.date', null, "Date")), p55: thSort('sampleTests','performedBy',flMsg('ui.col.performed_by', null, "Performed By")), p56: thSort('sampleTests','lab',flMsg('ui.col.lab', null, "Lab")), p57: thSort('sampleTests','measurements',flMsg('ui.col.measurements', null, "Measurements")), p58: flMsg('ui.col.actions', null, "Actions"), p59: s.id, p60: renderTestRows(tests, s.id), p61: typeof renderNotebookHtml === 'function' ? renderNotebookHtml('sample', s.id) : '', p62: typeof attachSectionHtml === 'function' ? attachSectionHtml('sample', s.id) : '', p63: typeof flHistoryPanelHtml === 'function' ? flHistoryPanelHtml('sample', s.id, { hostId: 'sample-history' }) : '' }) : (`
    <div class="breadcrumb">
      <a onclick="navigate('samples')">${flMsg('ui.col.samples', null, "Samples")}</a>
      <span class="sep">›</span>
      <span>${esc(s.uid||s.id)}</span>
    </div>
    ${typeof flTalkBarHtml === 'function' ? flTalkBarHtml('sample', s) : ''}
    <div class="tabs" id="sample-tabs">
      <div class="tab active" data-tab="overview" onclick="sampleTabClick('overview')">${flMsg('ui.rpt.sec_overview', null, "Overview")}</div>
      <div class="tab" data-tab="documents" onclick="sampleTabClick('documents')">${flMsg('ui.dash.link.documents', null, "Documents")}<span id="attach-tab-n-${esc(s.id)}">${flTabCount((s.fileAttachments || []).length || null)}</span></div>
      <div class="tab" data-tab="history" onclick="sampleTabClick('history')">${typeof flHistoryTabLabel === 'function' ? flHistoryTabLabel('sample', s.id) : flMsg('ui.audit.history', null, "History")}</div>
    </div>

    <div id="tab-sample-overview">
    <!-- Meta -->
    <div class="card" style="margin-bottom:16px">
      <div class="card-body">
       <div style="display:flex;gap:14px;align-items:flex-start">
        ${coverThumbDetail(s)}
        <div style="flex:1;min-width:0">
        <div class="detail-grid" style="grid-template-columns:repeat(4,1fr)">
          <div class="detail-field"><div class="label">ID</div><div class="value">${uidBadge(s.uid)}</div></div>
          ${s.name ? `<div class="detail-field"><div class="label">${flMsg('ui.col.name', null, "Name")}</div><div class="value">${esc(s.name)}</div></div>` : ''}
          ${flSampleLotFieldsHtml(s)}
          <div class="detail-field"${s.lotId && !s.formulationId ? ' style="display:none"' : ''}><div class="label">${flMsg('ui.col.formula', null, "Formula")}</div><div class="value">${f ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('formulation-detail','${f.id}')" data-formula-popover-id="${f.id}">${esc(f.name)}</a>` : flMissingRefHtml('formulation', s.formulationId)}</div></div>
          <div class="detail-field"${s.lotId && !s.batchId ? ' style="display:none"' : ''}><div class="label">${flMsg('ui.col.batch', null, "Batch")}</div><div class="value">${batch ? _sampleBatchLineageHtml(batch) : flMissingRefHtml('batch', s.batchId)}${typeof flBatchHoldTagHtml === 'function' ? flBatchHoldTagHtml(batch) : ''}${typeof flSampleRetainNoteHtml === 'function' ? flSampleRetainNoteHtml(s, batch) : ''}</div></div>
          <div class="detail-field"><div class="label">${flMsg('ui.col.status', null, "Status")}</div><div class="value">${sampleStatusBadge(s.status)}</div></div>
          <div class="detail-field"><div class="label">${flMsg('ui.rpt.col_prepared', null, "Prepared")}</div><div class="value"${s.tzOffset?` title="${esc(s.tzOffset)}"`:''}>${esc(_fmtDateTime(s.preparedDate, s.preparedTime))}</div></div>
          <div class="detail-field"><div class="label">${flMsg('ui.col.prepared_by', null, "Prepared By")}</div><div class="value">${esc(s.preparedBy||'—')}</div></div>
          <div class="detail-field"><div class="label">Quantity</div><div class="value">${s.quantity != null ? esc(String(s.quantity)) + ' ' + esc(_uN(s.quantity, s.unit||'')) : '—'}${(() => { const r = typeof flSampleReturned === 'function' ? flSampleReturned(s) : 0; return r > 0 ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:2px">${+r.toFixed(4)} ${esc(_uN(r, s.unit || ''))} ${flMsg('ui.smp.returned_to_batch', null, "returned to batch stock")}</div>` : ''; })()}</div></div>
          ${s.unitMass && +s.unitMass.value > 0 && _smIsCountUnit(s.unit) ? `<div class="detail-field"><div class="label">Mass per unit</div><div class="value">${esc(String(s.unitMass.value))} ${esc(s.unitMass.unit || '')} ${flMsg('ui.smp.per_unit_value', {unit: esc(s.unit || flMsg('ui.doegen.unit_ph', null, "unit"))}, "per {{unit}}")}</div></div>` : ''}
          ${(function(){ const iso = _sampleBestBy(s, batch, f); return iso ? `<div class="detail-field"><div class="label">Best by</div><div class="value" title="${flMsg('ui.smp.best_by_tip', {src: batch ? flMsg('ui.stk.batch_word', null, "batch") : flMsg('ui.ob.recent.sample', null, "sample")}, "From the {{src}} date + the formula's shelf life")}">${typeof shelfLifeBadgeHtml === 'function' ? shelfLifeBadgeHtml(iso) : iso}</div></div>` : ''; })()}
          ${s.quantity != null && typeof entityCostValueHtml === 'function' && !(typeof flCostHidden === 'function' && flCostHidden()) ? `<div class="detail-field"><div class="label">Cost</div><div class="value">${entityCostValueHtml(Object.assign({ kind: 'sample', id: s.id }, _sampleCostQty(s), { formula: f, override: s.costOverride, overrideCcy: s.costOverrideCcy, note: s.costOverrideNote }))}</div></div>` : ''}
          <div class="detail-field"><div class="label">${flMsg('ui.col.storage', null, "Storage")}</div><div class="value">${s.storageLocation && typeof flLocLinkHtml === 'function' ? flLocLinkHtml(s.storageLocation) : esc(s.storageLocation||'—')}</div></div>
          ${s.storageCondition ? `<div class="detail-field"><div class="label">${flMsg('ui.smp.storage_condition', null, "Storage condition")}</div><div class="value">${esc(s.storageCondition)}</div></div>` : ''}
          ${s.studyStart ? `<div class="detail-field"><div class="label">Study day 0</div><div class="value">${esc(s.studyStart)}</div></div>` : ''}
          <div class="detail-field" style="grid-column:span 2"><div class="label">${flMsg('ui.col.notes', null, "Notes")}</div><div class="value">${esc(s.notes||'—')}</div></div>
        </div>
        ${typeof renderEntityAuditFooterHtml === 'function' ? renderEntityAuditFooterHtml('sample', s.id, { historyJs: "sampleTabClick('history')" }) : ''}
        </div>
       </div>
      </div>
    </div>

    ${typeof blendLineageCardHtml === 'function' ? blendLineageCardHtml(s) : ''}
    ${typeof sampleBlendChildrenCardHtml === 'function' ? sampleBlendChildrenCardHtml(s) : ''}
    ${_sampleAsPreparedCardHtml(s)}

    <!-- Test summary -->
    <div class="stat-grid" style="margin-bottom:16px">
      <div class="stat-card"><div class="label">${flMsg('ui.dash.map.testing.name', null, "Test Reports")}</div><div class="value">${tests.length}</div></div>
      <div class="stat-card blue"><div class="label">${flMsg('ui.smp.total_measurements', null, "Total Measurements")}</div><div class="value">${totalMeasurements}</div></div>
    </div>

    ${perfCardHtml}

    <!-- Test results -->
    <div class="card">
      <div class="card-header"><h2>${flMsg('ui.dash.map.testing.name', null, "Test Reports")}</h2>
        <div style="display:flex;gap:8px;align-items:center">
          ${tests.length >= 2 ? `<button class="btn btn-secondary btn-sm" onclick="openTestCompareWith('tests',[${tests.map(t => `'${t.id}'`).join(',')}])" title="${flMsg('ui.smp.compare_tests_tip', {n: tests.length}, "Compare the {{n}} test reports of this sample side by side. Back returns here.")}"><span class="fl-compare" aria-hidden="true"></span> ${flMsg('ui.tpl.compare_btn', null, "Compare")}</button>` : ''}
          ${typeof openInListBtnHtml === 'function' ? openInListBtnHtml('test', tests) : ''}
          <button class="btn btn-primary btn-sm" onclick="openTestModal(null,'${s.id}')">+ ${flMsg('ui.smp.add_test_report', null, "Add Test Report")}</button>
        </div>
      </div>
      <div class="table-wrap">
        <table id="sample-tests-table" data-no-freeze>
          <thead>
            <tr>
              ${thSort('sampleTests','uid',flMsg('ui.col.id', null, "ID"))}
              ${thSort('sampleTests','reportName',flMsg('ui.col.report_name', null, "Report Name"))}
              ${thSort('sampleTests','testDate',flMsg('ui.col.date', null, "Date"))}
              ${thSort('sampleTests','performedBy',flMsg('ui.col.performed_by', null, "Performed By"))}
              ${thSort('sampleTests','lab',flMsg('ui.col.lab', null, "Lab"))}
              ${thSort('sampleTests','measurements',flMsg('ui.col.measurements', null, "Measurements"))}
              <th data-col="actions">${flMsg('ui.col.actions', null, "Actions")}</th>
            </tr>
          </thead>
          <tbody id="test-tbody-${s.id}">
            ${renderTestRows(tests, s.id)}
          </tbody>
        </table>
      </div>
    </div>

    ${typeof renderNotebookHtml === 'function' ? renderNotebookHtml('sample', s.id) : ''}
    </div><!-- /#tab-sample-overview -->

    <div id="tab-sample-documents" style="display:none">${typeof attachSectionHtml === 'function' ? attachSectionHtml('sample', s.id) : ''}</div>
    <div id="tab-sample-history" style="display:none">${typeof flHistoryPanelHtml === 'function' ? flHistoryPanelHtml('sample', s.id, { hostId: 'sample-history' }) : ''}</div>
  `));
  sampleTabClick(_activeSampleTab);

  if (typeof attachRenderInto === 'function') {
    requestAnimationFrame(() => {
      attachRenderInto(`attach-list-${s.id}`, 'sample', s.id);
    });
  }
  // Wire resizable/persistent columns on the Test Reports table, and the
  // drill-out / come-back flash on the Test Performance table (shared helper).
  requestAnimationFrame(() => {
    if (typeof applyColConfig === 'function') applyColConfig('sample-tests-table', 'sampleTests');
    if (typeof _perfWireReturnFlash === 'function') _perfWireReturnFlash(document.querySelector('#content table.perf-table'), { level: 'sample', entityId: s.id });
  });
}

function deleteTestAndRefresh(tId, sId, _confirmed) {
  if (!_confirmed) {
    const files = (typeof _testDeleteFilesLine === 'function') ? _testDeleteFilesLine([tId]) : '';
    // Names the report, in the app's own word for it (35q): it said "Delete this test result?".
    const t = (db.testResults || []).find(x => x.id === tId);
    const name = t ? (t.reportName || t.uid || '') : '';
    confirmDataAction({ title: flMsg('ui.smp.delete_test_report_q', {name: name ? ` "${esc(name)}"` : ''}, "Delete test report{{name}}?"), message: flMsg('ui.docs.recover_in_trash', null, "You can recover this in Trash.") + (files ? '\n\n' + flMsg('ui.proj.delete_also_affects', null, "This also affects:") + '\n' + files : ''), confirmLabel: flMsg('ui.docs.confirm_delete', null, "Delete"), danger: true, onConfirm: () => deleteTestAndRefresh(tId, sId, true) });
    return;
  }
  deleteTestResult(tId);
  if (sId) renderSampleDetail(sId);
  else navigate('testing');
}

// Detail-page Delete action — mirrors deleteFormulationAndBack /
// deleteIngredientAndBack / deleteBatchAndBack. Soft trash (deleteSample
// cascades the sample's test reports into the trash bundle so they restore
// together), then navigates back to the samples list. The confirmation
// surfaces the test-result cascade so deleting a sample with N tests
// doesn't silently take them with it.
// What deleting these samples touches (build 35p): test reports and their
// files (all restore together), stock a mini-prep sample drew straight from
// inventory (goes back), blends made from them (lose that source), and the
// quantity each drew from its batch (back into the batch's stock on hand).
// The detail page named only the reports, the bulk delete a line about them,
// the row / card delete nothing. Lines are HTML-escaped; inUse drives Shift's
// no-confirm delete (js/modals.js).
function _sampleDeleteImpact(ids) {
  const set = new Set(ids);
  const one = ids.length === 1;
  const it = one ? flMsg('ui.dash.sig.jump_it', null, "it") : flMsg('ui.spc.them', null, "them");
  const samples = ids.map(id => (db.samples || []).find(s => s.id === id)).filter(Boolean);
  const tests = (db.testResults || []).filter(t => t && set.has(t.sampleId));
  const tids = new Set(tests.map(t => t.id));
  const files = (db.attachments || []).filter(a => a && tids.has(a.testResultId));
  const net = new Map();
  (db.stockMovements || []).forEach(m => { if (m && set.has(m.sampleId)) net.set(m.ingredientId, (net.get(m.ingredientId) || 0) + (parseFloat(m.delta) || 0)); });
  const refunded = [...net.values()].filter(v => v < -1e-9).length;
  const blends = [
    ...(db.batches || []).filter(b => b && (b.sourceBlend || []).some(r => r && set.has(r.sampleId))),
    ...(db.samples || []).filter(s => s && !set.has(s.id) && (s.sourceBlend || []).some(r => r && set.has(r.sampleId))),
  ];
  const inv = (typeof hasFeature !== 'function') || hasFeature('inventory');
  const drawn = inv ? samples.filter(s => s.batchId && (db.batches || []).some(b => b.id === s.batchId) && s.quantity != null && s.quantity !== '' && isFinite(parseFloat(s.quantity)) && parseFloat(s.quantity) > 0) : [];
  const uids = list => list.slice(0, 3).map(x => esc(x.uid || x.id)).join(', ') + (list.length > 3 ? ', ' + flMsg('ui.audit.more_count', {n: list.length - 3}, "+{{n}} more") : '');
  const lines = [];
  if (tests.length) {
    const f = files.length ? (files.length === 1 ? flMsg('ui.smp.del_files_one', {n: files.length}, " with {{n}} attached file") : flMsg('ui.smp.del_files_many', {n: files.length}, " with {{n}} attached files")) : '';
    lines.push(tests.length === 1 ? flMsg('ui.smp.del_impact_test_one', {f: f, it: it}, "• 1 test report{{f}} goes to Trash with {{it}} and comes back when you restore {{it}}.") : flMsg('ui.smp.del_impact_test_many', {n: tests.length, f: f, it: it}, "• {{n}} test reports{{f}} go to Trash with {{it}} and come back when you restore {{it}}."));
  }
  if (refunded) lines.push(refunded === 1 ? flMsg('ui.smp.del_impact_stock_one', {who: one ? flMsg('ui.dash.sig.jump_it', null, "it") : flMsg('ui.spc.them', null, "them"), n: refunded}, "• The stock {{who}} drew goes back into inventory ({{n}} ingredient).") : flMsg('ui.smp.del_impact_stock_many', {who: one ? flMsg('ui.dash.sig.jump_it', null, "it") : flMsg('ui.spc.them', null, "them"), n: refunded}, "• The stock {{who}} drew goes back into inventory ({{n}} ingredients)."));
  if (blends.length) lines.push(blends.length === 1 ? flMsg('ui.smp.del_impact_blend_one', {n: blends.length, list: uids(blends), it: it}, "• Used in {{n}} blend ({{list}}), which loses that source until you restore {{it}}.") : flMsg('ui.smp.del_impact_blend_many', {n: blends.length, list: uids(blends), it: it}, "• Used in {{n}} blends ({{list}}), which lose that source until you restore {{it}}."));
  if (drawn.length) {
    const b = one ? (db.batches || []).find(x => x.id === drawn[0].batchId) : null;
    lines.push(one
      ? flMsg('ui.smp.del_impact_drawn_one', {qty: esc(String(drawn[0].quantity)), unit: esc(drawn[0].unit || ''), batch: esc(b.uid || flMsg('ui.test.its_batch', null, "its batch"))}, "• Its {{qty}} {{unit}} goes back to {{batch}}’s stock on hand.")
      : flMsg('ui.smp.del_impact_drawn_many', {n: drawn.length}, "• The quantities of {{n}} samples go back to their batches’ stock on hand."));
  }
  return { lines, inUse: lines.length > 0 };
}

function deleteSampleAndBack(id, label, _confirmed) {
  const s = getSample(id);
  if (!s) return;
  if (!_confirmed) {
    const imp = _sampleDeleteImpact([id]);
    const tail = imp.lines.length ? '\n\n' + flMsg('ui.proj.delete_also_affects', null, "This also affects:") + '\n' + imp.lines.join('\n') : '';
    confirmDataAction({
      title: flMsg('ui.smp.delete_sample_q', {name: esc(label || s.uid || s.id)}, "Delete sample \"{{name}}\"?"),
      message: flMsg('ui.docs.recover_in_trash', null, "You can recover this in Trash.") + tail,
      confirmLabel: flMsg('ui.docs.confirm_delete', null, "Delete"),
      danger: true,
      onConfirm: () => deleteSampleAndBack(id, label, true),
    });
    return;
  }
  deleteSample(id);
  navigate('samples');
}

function duplicateSampleUI(id) {
  const newS = duplicateSample(id);
  if (!newS) return;
  renderSamples();
  requestAnimationFrame(() => {
    // Pages with both a hidden table region and a visible cards/group
    // region keep the row in BOTH DOM trees. Pick the one that the
    // user actually sees (offsetParent !== null means it has a visible
    // ancestor chain).
    const matches = document.querySelectorAll(`[data-row-id="${newS.id}"]`);
    const row = [...matches].find(el => el.offsetParent !== null) || matches[0];
    if (!row) return;
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (typeof flPaintRowFlash === 'function') flPaintRowFlash(row, FL_RETURN_FLASH, 'background-color 0.6s', 2500);
    const nameCell = row.querySelector('td:nth-child(2)');
    if (nameCell) {
      nameCell.insertAdjacentHTML('beforeend',
        ` <span style="font-size:10px;background:#fbbf24;color:var(--dk-amber-fg, #78350f);padding:2px 7px;border-radius:10px;font-weight:600;vertical-align:middle;white-space:nowrap"><span class="fl-edit" aria-hidden="true"></span> ${flMsg('ui.proj.needs_review', null, "Needs review")}</span>`
      );
    }
  });
}

// ============================================================
// SAMPLE TEST PERFORMANCE CARD
// ============================================================
// Sample-scoped twin of the formulation-detail Test Performance card.
// Same shape, same helpers (sparkline, row, fmt) — just filters tests
// by sampleId instead of formulationId, so the user can see how this
// specific sample is performing across all its test runs (useful for
// stability time points and repeat measurements).
function _sampleTestSummary(sampleId, condFilter) {
  const tests = (db.testResults || []).filter(t => t.sampleId === sampleId);

  // Cross-file globals from testing.js — guard in case load order changes.
  const resolveSpec = (typeof _resolveSpec === 'function') ? _resolveSpec : null;
  const evalPF      = (typeof _evalPassFail === 'function') ? _evalPassFail : null;

  // Stable signature of a measurement's DECLARED run conditions (e.g.
  // Storage=25 °C / 60% RH). '' = no declared condition.
  const condSig = (m) => { const c = (m && m.conditions) || {}; const ks = Object.keys(c).sort(); return ks.length ? ks.map(k => k + '=' + c[k]).join('|') : ''; };

  // Distinct declared conditions on this sample — the by-condition selector's
  // options. Only surfaces (in the card) when a sample was tested under >1
  // condition (the "conditions mixed" confound); otherwise the card stays a
  // plain pooled view. Labelled via _condSummary for a readable option.
  const condMap = new Map();
  tests.forEach(t => (t.measurements || []).forEach(m => {
    const sig = condSig(m);
    if (!sig) return;
    if (!condMap.has(sig)) condMap.set(sig, { sig, count: 0,
      label: (typeof _condSummary === 'function' && _condSummary(m)) || sig });
    condMap.get(sig).count++;
  }));
  const conditions = [...condMap.values()].sort((a, b) => a.label.localeCompare(b.label));
  // Apply the filter only when it names a condition this sample actually has, so
  // a stale scope carried over from a different sample falls back to pooled.
  const scopedCond = (condFilter && condMap.has(condFilter)) ? condFilter : '';

  const byParam = new Map();
  const matchedTestIds = new Set();
  tests.forEach(t => {
    (t.measurements || []).forEach(m => {
      if (scopedCond && condSig(m) !== scopedCond) return;
      const name = (m.parameter || '').trim();
      if (!name) return;
      if (!byParam.has(name)) byParam.set(name, []);
      const date = t.testDate ? new Date(t.testDate).getTime()
                              : (t.createdAt ? new Date(t.createdAt).getTime() : 0);
      const spec = resolveSpec ? resolveSpec(m, t.templateId).spec : (m.acceptanceCriteria || null);
      const ts = (typeof _perfTrendScalar === 'function') ? _perfTrendScalar(m, spec) : { value: parseFloat(m.value), reduced: false, redLabel: '' };
      const pf   = spec && evalPF ? evalPF(m, t.templateId) : 'no-criteria';
      byParam.get(name).push({ test: t, m, date, value: ts.value, reduced: ts.reduced, redLabel: ts.redLabel, pf, spec });
      matchedTestIds.add(t.id);
    });
  });
  byParam.forEach(arr => arr.sort((a, b) => a.date - b.date));

  // Shared rollup (js/views/formulations.js): one row per parameter × condition,
  // one point per date. The card renders rows with _formulaPerfRowHtml.
  // Shared order + rows for ranked / text / no-D50 results too (13r).
  const _entries = [...byParam.values()].flat();
  const paramSummaries = (typeof _perfParamSummaries === 'function') ? _perfOrder(_perfParamSummaries(_entries)) : [];
  const gradedSummaries = (typeof _perfGradedSummaries === 'function') ? _perfGradedSummaries(_entries) : [];

  const scopedTests = scopedCond ? tests.filter(t => matchedTestIds.has(t.id)) : tests;
  const allDates = scopedTests.map(t => t.testDate ? new Date(t.testDate).getTime() : 0).filter(Boolean);
  const daysSpan = allDates.length >= 2
    ? Math.max(1, Math.round((Math.max(...allDates) - Math.min(...allDates)) / (1000 * 60 * 60 * 24)))
    : 0;

  // Drift highlights: the formula card's own rule and wording (24 Dec: a copy here said "upper edge" of a pH at its
  // lower limit, and the top 3 could leave out a failure).
  const highlights = _perfHighlights(paramSummaries);

  return {
    testCount:  scopedCond ? matchedTestIds.size : tests.length,
    paramCount: new Set(paramSummaries.concat(gradedSummaries).map(p => p.name)).size,
    gradedSummaries,
    rows: (typeof _perfOrder === 'function') ? _perfOrder(paramSummaries.concat(gradedSummaries)) : paramSummaries,
    daysSpan,
    paramSummaries,
    highlights: _perfTopHighlights(_perfTextFailHighlights(tests).concat(highlights)),   // text / ordinal failures too (12v)
    hasData:    tests.length > 0,
    conditions,
    scopedCond,
  };
}

// By-condition scope for the sample Test Performance card. '' = All conditions
// (pooled, default). One sample detail is open at a time, so a single module var
// suffices; _sampleTestSummary self-validates the id against THIS sample's
// declared conditions (a stale scope from another sample falls back to pooled).
let _samplePerfCondScope = '';
function _samplePerfSetCond(sig) {
  _samplePerfCondScope = sig || '';
  if (typeof currentView !== 'undefined' && currentView === 'sample-detail'
      && typeof _currentParams !== 'undefined' && typeof renderSampleDetail === 'function') {
    renderSampleDetail(_currentParams);
  }
}

// ── Parameter drill-down (Sample / Formula detail) ──────────────────────────
// Every reading of ONE parameter across a set of samples, so clicking a trend
// opens the actual data points — date, value, pass/fail, run condition, source
// report — rather than always jumping to the cross-report Stability trend
// (which needs 2+ dated points and is the wrong surface for a single reading).
function _paramReadingsForSamples(sampleIds, parameter) {
  const ids = (sampleIds instanceof Set) ? sampleIds : new Set(sampleIds || []);
  const tests = (db.testResults || []).filter(t => ids.has(t.sampleId));
  const out = [];
  tests.forEach(t => {
    (t.measurements || []).forEach(m => {
      if ((m.parameter || '').trim() !== parameter) return;
      const type = (typeof _measType === 'function') ? _measType(m) : (m.type || 'scalar');
      const spec = (typeof _resolveSpec === 'function') ? _resolveSpec(m, t.templateId).spec : (m.acceptanceCriteria || null);
      const ts   = (typeof _perfTrendScalar === 'function') ? _perfTrendScalar(m, spec) : { value: parseFloat(m.value), reduced: false, redLabel: '' };
      const rk   = type === 'ordinal' && typeof flMeasNum === 'function' ? flMeasNum(m, { ordinal: 'rank' }).value : NaN;
      // A distribution with no D50 bin shows its bins, not "8 bins" (13r).
      const bins = (type === 'distribution' && !Number.isFinite(ts.value) && Array.isArray(m.bins) && m.bins.length) ? m.bins.map(b => `${b.label} ${b.value}`).join(' · ') : '';
      const pf   = spec && typeof _evalPassFail === 'function' ? _evalPassFail(m, t.templateId) : 'no-criteria';
      out.push({
        testId: t.id, report: t.uid || t.reportName || t.id || '—',
        date: (t.testDate || '').trim(), type, unit: m.unit || '',
        value: ts.value, reduced: ts.reduced, redLabel: ts.redLabel,
        rawValue: bins || (m.value != null ? String(m.value) : ''),
        rank: Number.isFinite(rk) ? rk : null,
        pf, cond: (typeof _condSummary === 'function' ? _condSummary(m) : '') || '',
      });
    });
  });
  // dated first (by date), undated last (stable by report)
  out.sort((a, b) => (a.date && b.date) ? a.date.localeCompare(b.date) : (a.date ? -1 : (b.date ? 1 : 0)));
  return out;
}

// Aggregate readings by (date × condition) → mean ± SD per timepoint. Only
// numeric readings count; result is 'fail' if any reading at the timepoint fails.
// A ranked scale or text result (13r): the timepoint's value is its lower-
// median grade / most frequent text (a tie to a failing one), n its readings.
// The result is a pass only when something was judged and nothing failed.
function _paramReadingsByTimepoint(readings) {
  const groups = new Map();
  const order = [];
  readings.forEach(r => {
    if (!r.date) return;                 // undated → not a timepoint
    const key = r.date + '|' + (r.cond || '');
    if (!groups.has(key)) { groups.set(key, { date: r.date, cond: r.cond || '', vals: [], rs: [], anyFail: false, anyPass: false, unit: r.unit }); order.push(key); }
    const g = groups.get(key);
    if (Number.isFinite(r.value)) g.vals.push(r.value);
    g.rs.push(r);
    if (r.pf === 'fail') g.anyFail = true;
    if (r.pf === 'pass') g.anyPass = true;
    if (!g.unit && r.unit) g.unit = r.unit;
  });
  return order.map(k => {
    const g = groups.get(k);
    const n = g.vals.length;
    const mean = n ? g.vals.reduce((a, b) => a + b, 0) / n : null;
    const sd = n >= 2 ? Math.sqrt(g.vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
    let label = null;
    if (!n && g.rs.length) {
      const ranked = g.rs.filter(r => r.rank != null).sort((a, b) => a.rank - b.rank);
      if (ranked.length) label = ranked[Math.floor((ranked.length - 1) / 2)].rawValue;
      else {
        const kf = r => String(r.rawValue).toLowerCase(); const cnt = new Map(); g.rs.forEach(r => cnt.set(kf(r), (cnt.get(kf(r)) || 0) + 1));
        const top = Math.max(...cnt.values()); const tied = g.rs.filter(r => cnt.get(kf(r)) === top);
        label = (tied.find(r => r.pf === 'fail') || tied[0]).rawValue;
      }
    }
    return { date: g.date, cond: g.cond, n: n || g.rs.length, mean, sd, label, anyFail: g.anyFail, anyPass: g.anyPass, unit: g.unit };
  });
}

// Readings order in the drill-down (22l): newest first by default — what it reads now, and
// when it went out of spec, is what the dialog is opened for, and the latest reading was
// below the All-readings table's scroll. The Date header flips both tables; per viewer,
// synced on Pro (VIEW_PREF_KEYS). Undated readings stay last either way.
const PARAM_DETAIL_ORDER_KEY = 'formlab_readings_order';
function _paramDetailOrder() {
  try { return localStorage.getItem(PARAM_DETAIL_ORDER_KEY) === 'oldest' ? 'oldest' : 'newest'; } catch (_) { return 'newest'; }
}
function _paramDetailOrdered(rows, order) {
  if (order !== 'newest') return rows;
  const dated = rows.filter(r => r.date), undated = rows.filter(r => !r.date);
  return dated.slice().reverse().concat(undated);
}
let _paramDetailRender = null;
function paramDetailFlipOrder() {
  const next = _paramDetailOrder() === 'newest' ? 'oldest' : 'newest';
  if (typeof saveViewPref === 'function') saveViewPref(PARAM_DETAIL_ORDER_KEY, next);
  else { try { localStorage.setItem(PARAM_DETAIL_ORDER_KEY, next); } catch (_) {} }
  const host = document.getElementById('pd-tables');
  if (host && _paramDetailRender) host.innerHTML = _paramDetailRender();
}

// Open the drill-down modal for one parameter at sample/formulation level.
function openParamDetail(level, entityId, parameter, cond) {
  if (!entityId || !parameter) return;
  const lvl = (level === 'sample' || level === 'batch') ? level : 'formulation';
  let sampleIds;
  if (lvl === 'sample')      sampleIds = new Set([entityId]);
  else if (lvl === 'batch')  sampleIds = new Set((db.samples || []).filter(s => s.batchId === entityId).map(s => s.id));
  else                       sampleIds = new Set((db.samples || []).filter(s => s.formulationId === entityId).map(s => s.id));

  // Scoped to ONE condition when opened from a per-condition Test Performance
  // row (its own sparkline, or the N badge's "See full history") — otherwise
  // this pooled every condition into one chronological list (25 °C and 40 °C
  // interleaved), which disagreed with the row's own sparkline right next to
  // it, itself correctly single-condition (Jun, 2026-09-22). Unscoped callers
  // (no cond passed) keep the old pooled-everything behavior on purpose —
  // e.g. a future "see this parameter across all conditions" entry point.
  let readings = _paramReadingsForSamples(sampleIds, parameter);
  if (cond) readings = readings.filter(r => r.cond === cond);
  if (!readings.length) { if (typeof toast === 'function') toast(cond ? flMsg('ui.smp.no_readings_cond', {cond: cond}, "No readings for this parameter under {{cond}}.") : flMsg('ui.smp.no_readings', null, "No readings for this parameter.")); return; }
  const unit = (readings.find(r => r.unit) || {}).unit || '';
  const tps  = _paramReadingsByTimepoint(readings);
  const datedTimepoints = tps.length;
  const undated = readings.filter(r => !r.date);
  const numeric = readings.filter(r => Number.isFinite(r.value));
  const passN = readings.filter(r => r.pf === 'pass').length;
  const failN = readings.filter(r => r.pf === 'fail').length;
  const fmt = (v) => (typeof _fmtPerfValue === 'function') ? _fmtPerfValue(v) : (Number.isFinite(v) ? String(Math.round(v * 1000) / 1000) : '—');
  const pfPill = (pf) => pf === 'pass' ? '<span style="color:var(--dk-green-fg, #15803d)">✓</span>' : pf === 'fail' ? '<span style="color:var(--dk-red-fg, #b91c1c)">✕</span>' : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';

  const summary = `<div style="font-size:12.5px;color:var(--dk-text-3, #475569);margin-bottom:12px;line-height:1.6">
    ${readings.length === 1 ? flMsg('ui.smp.reading_one', {n: readings.length}, "<strong>{{n}}</strong> reading") : flMsg('ui.smp.reading_many', {n: readings.length}, "<strong>{{n}}</strong> readings")}${unit ? flMsg('ui.smp.unit_bold', {unit: esc(unit)}, " · unit <strong>{{unit}}</strong>") : ''}
    · ${datedTimepoints === 1 ? flMsg('ui.smp.tp_one', {n: datedTimepoints}, "<strong>{{n}}</strong> dated timepoint") : flMsg('ui.smp.tp_many', {n: datedTimepoints}, "<strong>{{n}}</strong> dated timepoints")}${undated.length ? ' · <span style="color:var(--dk-amber-fg, #b45309)">' + flMsg('ui.smp.undated_count', {n: undated.length}, "{{n}} undated") + '</span>' : ''}
    ${(passN || failN) ? ' · <span style="color:var(--dk-green-fg, #15803d)">' + flMsg('ui.smp.pass_count', {n: passN}, "{{n}} pass") + '</span> / <span style="color:var(--dk-red-fg, #b91c1c)">' + flMsg('ui.rpt.badge_fail_n', {n: failN}, "{{n}} fail") + '</span>' : ''}
  </div>`;

  const dateTh = (order) => `<th style="text-align:left;padding:6px 10px"><button type="button" class="pd-order-btn" onclick="paramDetailFlipOrder()" data-tip="${order === 'newest' ? flMsg('ui.smp.order_newest_tip', null, "Newest first. Click for oldest first") : flMsg('ui.smp.order_oldest_tip', null, "Oldest first. Click for newest first")}" aria-label="${flMsg('ui.smp.date_order_aria', {order: order === 'newest' ? flMsg('ui.smp.newest_first', null, "newest first") : flMsg('ui.smp.oldest_first', null, "oldest first")}, "Date, {{order}}: click to reverse")}">${flMsg('ui.col.date', null, "Date")} <span aria-hidden="true">${order === 'newest' ? '↓' : '↑'}</span></button></th>`;
  const tablesHtml = () => {
  const order = _paramDetailOrder();
  const tpRows = _paramDetailOrdered(tps, order), rdRows = _paramDetailOrdered(readings, order);
  const tpTable = tps.length ? `
    <div style="font-size:11px;font-weight:700;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.04em;margin:4px 0 5px">${flMsg('ui.smp.by_timepoint', null, "By timepoint")} ${tps.some(t => t.label != null) ? flMsg('ui.smp.tp_mixed_note', null, "(several readings: the middle grade / the most frequent)") : flMsg('ui.smp.tp_mean_note', null, "(mean ± SD)")}</div>
    <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:12.5px;margin-bottom:16px">
      <thead><tr style="background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border)">
        ${dateTh(order)}${(!cond && tps.some(t => t.cond)) ? '<th style="text-align:left;padding:6px 10px">Condition</th>' : ''}
        <th style="text-align:right;padding:6px 10px">${flMsg('ui.col.n', null, "n")}</th><th style="text-align:right;padding:6px 10px">${tps.some(t => t.label != null) ? flMsg('ui.col.value', null, "Value") : flMsg('ui.smp.mean_sd', null, "Mean ± SD")}</th><th style="text-align:center;padding:6px 10px">${flMsg('ui.rpt.col_result', null, "Result")}</th>
      </tr></thead>
      <tbody>${tpRows.map(t => `<tr style="border-bottom:1px solid var(--dk-line-soft, #f1f5f9)${t.anyFail ? ';background:var(--dk-red-bg, #fef2f2)' : ''}">
        <td style="padding:6px 10px;font-variant-numeric:tabular-nums">${esc(t.date)}</td>${(!cond && tps.some(x => x.cond)) ? `<td style="padding:6px 10px;color:var(--dk-text-3, #475569)">${esc(t.cond || '—')}</td>` : ''}
        <td style="padding:6px 10px;text-align:right;font-variant-numeric:tabular-nums">${t.n}</td>
        <td style="padding:6px 10px;text-align:right;font-variant-numeric:tabular-nums">${t.mean != null ? `<strong>${esc(fmt(t.mean))}</strong>${t.n >= 2 ? ` <span style="color:var(--dk-faint, #94a3b8)">± ${esc(fmt(t.sd))}</span>` : ''}` : t.label != null ? `<strong>${esc(t.label)}</strong>` : '—'}</td>
        <td style="padding:6px 10px;text-align:center">${t.anyFail ? pfPill('fail') : t.anyPass ? pfPill('pass') : pfPill('')}</td>
      </tr>`).join('')}</tbody>
    </table></div>` : '';

  const rawTable = `
    <div style="font-size:11px;font-weight:700;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.04em;margin:4px 0 5px">${flMsg('ui.smp.all_readings', null, "All readings")}</div>
    <div style="overflow-x:auto;max-height:260px;overflow-y:auto"><table style="width:100%;border-collapse:collapse;font-size:12.5px">
      <thead><tr style="background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border)">
        <th style="text-align:left;padding:6px 10px">${flMsg('ui.proj.report_label', null, "Report")}</th>${dateTh(order)}
        <th style="text-align:right;padding:6px 10px">${flMsg('ui.col.value', null, "Value")}</th>${(!cond && readings.some(r => r.cond)) ? `<th style="text-align:left;padding:6px 10px">${flMsg('ui.test.col_condition', null, "Condition")}</th>` : ''}<th style="text-align:center;padding:6px 10px">${flMsg('ui.col.result', null, "Result")}</th>
      </tr></thead>
      <tbody>${rdRows.map(r => `<tr style="border-bottom:1px solid var(--dk-line-soft, #f1f5f9)${r.pf === 'fail' ? ';background:var(--dk-red-bg, #fef2f2)' : ''}">
        <td style="padding:6px 10px"><a style="color:var(--primary);cursor:pointer" onclick="closeModal();navigate('test-detail','${escJsAttr(r.testId)}')">${esc(r.report)}</a></td>
        <td style="padding:6px 10px;font-variant-numeric:tabular-nums">${r.date ? esc(r.date) : '<span style="color:var(--dk-amber-fg, #b45309)">' + flMsg('ui.smp.undated', null, "undated") + '</span>'}</td>
        <td style="padding:6px 10px;text-align:right;font-variant-numeric:tabular-nums">${Number.isFinite(r.value) ? esc(fmt(r.value)) : esc(r.rawValue || '—')}${r.reduced ? ` <span style="font-size:9.5px;color:var(--dk-sky-fg, #0e7490)">${esc(r.redLabel)}</span>` : ''}</td>
        ${(!cond && readings.some(x => x.cond)) ? `<td style="padding:6px 10px;color:var(--dk-text-3, #475569)">${esc(r.cond || '—')}</td>` : ''}
        <td style="padding:6px 10px;text-align:center">${pfPill(r.pf)}</td>
      </tr>`).join('')}</tbody>
    </table></div>`;
  return tpTable + rawTable;
  };
  _paramDetailRender = tablesHtml;

  const canTrend = datedTimepoints >= 2;
  const trendBtn = `<div style="margin-top:16px;display:flex;align-items:center;gap:10px;flex-wrap:wrap">
    <button class="btn btn-primary btn-sm" ${canTrend ? '' : 'disabled'}
      onclick="closeModal();perfOpenTrend('${escJsAttr(lvl)}','${escJsAttr(entityId)}',${JSON.stringify(parameter).replace(/"/g, '&quot;')})"
      title="${canTrend ? flMsg('ui.smp.trend_open_tip', null, "Open the interactive trend (spec band, control limits, elapsed / log axes, by-condition)") : flMsg('ui.smp.trend_need_tip', null, "Needs 2+ dated timepoints to plot a trend")}"
      style="${canTrend ? '' : 'opacity:.5;cursor:not-allowed'}"><span class="fl-ar fl-ar-ne" aria-hidden="true"></span> ${flMsg('ui.smp.open_stability_trends', null, "Open in Stability &amp; Trends")}</button>
    ${canTrend ? '' : '<span style="font-size:11.5px;color:var(--dk-faint, #94a3b8)">' + flMsg('ui.smp.trend_need_note', null, "A trend needs 2+ dated timepoints.") + '</span>'}</div>`;

  const body = `${summary}<div id="pd-tables">${tablesHtml()}</div>${trendBtn}`;
  const title = `${esc(parameter)}${cond ? ` <span style="font-weight:400;color:var(--dk-faint, #94a3b8)">· ${esc(cond)}</span>` : ''}${unit ? ` <span style="font-weight:400;color:var(--dk-faint, #94a3b8)">(${esc(unit)})</span>` : ''}`;
  // Nothing here is edited, so no onSave: Done is the only button (no Cancel beside it), and
  // it closes in a read-only tab too.
  showModal(title, body, null, true, null, flMsg('ui.common.done', null, "Done"));
}

// Click/keyboard handler on the trend cell — reads entity + parameter from the
// element's data-* attributes and opens the drill-down.
function openParamDetailFromEl(el) {
  if (!el) return;
  openParamDetail(el.getAttribute('data-tl-level'), el.getAttribute('data-tl-id'), el.getAttribute('data-tl-param'), el.getAttribute('data-tl-cond') || '');
}

function _samplePerformanceCardHtml(s) {
  const summary = _sampleTestSummary(s.id, _samplePerfCondScope);
  if (!summary.hasData) {
    // No card at all — the empty stat-grid above already reads "0 tests";
    // a redundant placeholder card would just add visual noise on samples
    // that haven't been tested yet.
    return '';
  }
  // Need the shared helpers from formulations.js. Guard in case of
  // load-order changes.
  if (typeof _formulaPerfRowHtml !== 'function') return '';
  const headerMeta = [
    summary.testCount === 1 ? flMsg('ui.smp.meta_report_one', {n: summary.testCount}, "<strong>{{n}}</strong> test report") : flMsg('ui.smp.meta_report_many', {n: summary.testCount}, "<strong>{{n}}</strong> test reports"),
    flMsg('ui.smp.meta_params', {n: summary.paramCount}, "<strong>{{n}}</strong> params tracked"),
    summary.daysSpan > 0 ? flMsg('ui.smp.meta_days', {n: summary.daysSpan}, "<strong>{{n}}</strong>-day span") : '',
  ].filter(Boolean).join(' · ');
  const highlightsHtml = (typeof _driftHighlightsHtml === 'function') ? _driftHighlightsHtml(summary.highlights) : '';
  // Pivot links — open the parent formulation's perf card (broader view),
  // or jump straight into the latest test (deep view). Samples don't have
  // their own Stability page so the formulation level is the natural up.
  const f = db.formulations.find(x => x.id === s.formulationId);
  const tests = (db.testResults || []).filter(t => t.sampleId === s.id);
  const latestTest = tests.filter(t => !t._trashed).sort(flNewestTest)[0];
  const pivots = [];
  if (f) pivots.push(`<a onclick="navigate('formulation-detail','${f.id}')" data-formula-popover-id="${f.id}" style="color:var(--primary);cursor:pointer;text-decoration:underline"><img class="emoji-icon-sm" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt=""> ${flMsg('ui.smp.formula_rollup', null, "Formula-level rollup")}</a>`);
  // Straight into Stability at the sample level (14g) — it was reachable only
  // through a row's sparkline → readings popup → "Open in Stability".
  // perfOpenTrend keeps the current parameter when this sample has it, else
  // picks one it does. Offered once there are two test dates to trend.
  if (new Set(tests.map(t => t.testDate).filter(Boolean)).size >= 2) pivots.push(`<a onclick="perfOpenTrend('sample','${s.id}')" style="color:var(--primary);cursor:pointer;text-decoration:underline" title="${flMsg('ui.smp.stability_pivot_tip', null, "Open this sample in Stability &amp; Trends. Back returns here.")}"><img class="emoji-icon-sm" src="icns-svg/menu-bar/sine-wave.svg?v=6b4bf12c00" alt=""> ${flMsg('ui.audit.type.view_stability', null, "Stability view")}</a>`);
  if (latestTest) pivots.push(`<a onclick="navigate('test-detail','${latestTest.id}')" style="color:var(--primary);cursor:pointer;text-decoration:underline"><img class="svg-icon" src="icns-svg/menu-bar/test-reports.svg?v=c10516d302" alt=""> ${flMsg('ui.smp.latest_test_report', null, "Latest test report")}</a>`);

  // By-condition selector — appears ONLY when this sample was tested under more
  // than one declared run condition (e.g. 25 °C vs 40 °C storage). Picking one
  // scopes Latest / Spec / Result / Trend / n to readings taken under that
  // condition, so accelerated-vs-ambient drift isn't pooled into one line.
  const condSelector = (summary.conditions && summary.conditions.length >= 2)
    ? `<label style="display:inline-flex;align-items:center;gap:5px;font-size:11.5px;color:var(--dk-muted, #64748b)">
         <span>${flMsg('ui.smp.condition_label', null, "Condition:")}</span>
         <select onchange="_samplePerfSetCond(this.value)" data-tip="${flMsg('ui.smp.cond_picker_tip', null, "Each condition keeps its own rows; never averaged together.\\nPick one to show only that condition.")}" style="padding:2px 6px;border:1px solid var(--border);border-radius:5px;font-size:11.5px;background:var(--dk-surface, #fff);color:var(--text)">
           <option value="" ${!summary.scopedCond ? 'selected' : ''}>${flMsg('ui.smp.all_conditions', null, "All conditions")}</option>
           ${summary.conditions.map(c => `<option value="${esc(c.sig)}" ${summary.scopedCond === c.sig ? 'selected' : ''}>${esc(c.label)} (${c.count})</option>`).join('')}
         </select>
       </label>`
    : '';
  return `<div class="card" style="margin-bottom:16px">
    <div class="card-header" style="flex-wrap:wrap;gap:8px">
      <h2><img class="emoji-icon" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt=""> ${flMsg('ui.bat.test_performance', null, "Test Performance")}</h2>
      <span style="flex:1"></span>
      ${condSelector}
      <span style="font-size:11.5px;color:var(--dk-muted, #64748b)">${headerMeta}</span>
    </div>
    <div class="card-body" style="padding:0">
      ${highlightsHtml}
      <div style="overflow-x:auto">
        <table class="perf-table" style="width:100%;border-collapse:collapse;font-size:12.5px">
          <thead>
            <tr style="background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border)">
              <th style="text-align:left;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em">${flMsg('ui.col.parameter', null, "Parameter")}</th>
              <th style="text-align:right;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em">${flMsg('ui.col.latest', null, "Latest")}</th>
              <th style="text-align:left;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em">${flMsg('ui.col.spec', null, "Spec")}</th>
              <th style="text-align:center;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em">${flMsg('ui.col.result', null, "Result")}</th>
              <th style="text-align:left;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em" title="${flMsg('ui.smp.sparkline_tip', null, "Sparkline across test runs for this sample; dot color tracks pass/fail")}">${flMsg('ui.col.trend', null, "Trend")}</th>
              <th style="text-align:right;padding:8px 12px;font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.05em" title="${flMsg('ui.smp.n_col_tip', null, "Distinct timepoints (date × condition) — same-date replicates count once; the sparkline plots one point per timepoint (mean)")}">n</th>
            </tr>
          </thead>
          <tbody>
            ${(summary.rows || summary.paramSummaries).map(p => _formulaPerfRowHtml(p, { level: 'sample', entityId: s.id })).join('')}
          </tbody>
        </table>
      </div>
      ${pivots.length ? `<div data-noprint style="padding:10px 14px;border-top:1px solid var(--border);background:var(--dk-subtle, #fafbff);display:flex;gap:14px;align-items:center;font-size:12px;flex-wrap:wrap">
        <span style="color:var(--dk-muted, #64748b)">${flMsg('ui.smp.pivot_label', null, "Pivot to broader / deeper view:")}</span>
        ${pivots.join('<span style="color:var(--dk-dim, #cbd5e1)">·</span>')}
      </div>` : ''}
    </div>
  </div>`;
}

// ============================================================
// BLEND SAMPLES — Tier 1
// ============================================================
// Reverse-design / hybrid development flow: when a chemist mixes two or
// more existing samples at the bench and the result is interesting
// enough to register. The new sample carries:
//   • sourceBlend[] — [{ sampleId, amount, unit }] lineage
//   • actualVariants[0] — the weighted blend's leaf composition,
//     marked isCanonical, so downstream cost / properties / consumption
//     rollups work without changes
//   • formulationId left null — Tier 2 will add "Register as Formula"
//     follow-up that promotes the canonical variant to a new formula
//     entity (with sub-formula or flattened-leaf composition, user
//     picks).
//
// Tier 1 constraints (intentional, to keep this shippable):
//   • Mass units only on blend amounts (g, kg, mg, lb, oz, ton).
//     Volume blending needs ingredient densities to convert to mass
//     and is deferred — Tier 2 will surface a mass↔volume conversion
//     using the parents' rolled-up densities.
//   • Parent must have computable composition: canonical variant >
//     batch.actualComposition > linked formula. Otherwise the row is
//     surfaced as "no composition data" and the user adjusts.
//   • Result quantity defaults to the sum of parent amounts in their
//     original unit; user can override on the New Sample modal that
//     opens to confirm.

// Module-level draft state — wiped on modal open / close. Each row is
// { sampleId, amount, unit } for a parent sample being mixed.
let _blendDraftRows = [];

function openBlendSamplesModal() {
  // Two empty rows by default — most blends are binary mixes. Each row
  // can hold either a sampleId OR a batchId (mixed-entity blends ship
  // in Tier 1.75); the picker writes the right field based on the
  // optgroup prefix. The other id stays empty.
  _blendDraftRows = [
    { sampleId: '', batchId: '', amount: '', unit: 'g' },
    { sampleId: '', batchId: '', amount: '', unit: 'g' },
  ];
  _renderBlendModal();
}

function _renderBlendModal() {
  // Mixed-entity blends (Tier 1.75): the parent picker accepts both
  // samples and batches via grouped optgroups. Select values carry a
  // type prefix ("sample:UUID" / "batch:UUID") that _blendOnRowChange
  // parses to set the right id field on the row. Each entity-type
  // section is independently eligibility-filtered; combined into one
  // dropdown so the user picks freely without first deciding "is it a
  // sample or batch."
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

  const eligibleBatches = (db.batches || []).filter(b => {
    if (Array.isArray(b.actualComposition) && b.actualComposition.length) return true;
    if (b.formulationId) {
      const f = db.formulations.find(x => x.id === b.formulationId);
      if (f && Array.isArray(f.composition) && f.composition.length) return true;
    }
    return false;
  }).slice().sort(_blendParentSort);

  const parentOptions = (row) => {
    const currentVal = row.batchId ? `batch:${row.batchId}` : (row.sampleId ? `sample:${row.sampleId}` : '');
    const batchGrp = eligibleBatches.length
      ? `<optgroup label="${flMsg('ui.col.batches', null, "Batches")}">${eligibleBatches.map(b => {
          const f = b.formulationId ? db.formulations.find(x => x.id === b.formulationId) : null;
          const label = `${b.uid || b.id}${f ? ' — ' + (f.name || f.uid) : ''}${b.description ? ' · ' + b.description.slice(0, 30) : ''}`;
          const val = `batch:${b.id}`;
          const en = _blendOptEnrich(b);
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
    return `<option value="">${flMsg('ui.smp.select_parent', null, "— Select parent —")}</option>` + batchGrp + sampleGrp;
  };

  // Mass + volume units. Volume units require the parent sample's
  // rolled-up density to convert into grams for the blend math; if a
  // parent has no resolvable density (some leaf is missing density),
  // that row surfaces as unresolved in the preview.
  const MASS_UNITS = ['mg', 'g', 'kg', 'lb', 'oz', 'ton'];
  const VOL_UNITS  = ['mL', 'L', 'gal', 'pt', 'qt', 'fl_oz', 'cup', 'tbsp', 'tsp'];
  const unitOpts = (selected) =>
    `<optgroup label="${flMsg('ui.cost.ug_mass', null, "Mass")}">${MASS_UNITS.map(u => `<option value="${u}"${u === selected ? ' selected' : ''}>${u}</option>`).join('')}</optgroup>` +
    `<optgroup label="${flMsg('ui.cost.ug_vol', null, "Volume")}">${VOL_UNITS.map(u => `<option value="${u}"${u === selected ? ' selected' : ''}>${u}</option>`).join('')}</optgroup>`;

  const rowsHtml = _blendDraftRows.map((row, idx) => `
    <tr data-blend-row="${idx}">
      <td style="padding:6px 8px">
        <select class="blend-row-parent fl-search-select" data-search-title="${flMsg('ui.smp.search_samples_batches', null, "Search samples & batches")}" onchange="_blendOnRowChange(${idx},'_parent',this.value)" style="width:100%;padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:13px">
          ${parentOptions(row)}
        </select>
      </td>
      <td style="padding:6px 8px">
        <input type="number" step="0.001" min="0" value="${esc(row.amount || '')}" oninput="_blendOnRowChange(${idx},'amount',this.value)" placeholder="0" style="width:100%;padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:13px;text-align:right" />
      </td>
      <td style="padding:6px 8px">
        <select class="fl-unit-select" onchange="_blendOnRowChange(${idx},'unit',this.value)" style="padding:5px 8px;border:1px solid var(--border);border-radius:5px;font-size:13px">
          ${unitOpts(row.unit)}
        </select>
      </td>
      <td class="fl-blend-rowshare" data-share-row="${idx}">—</td>
      <td style="padding:6px 4px;text-align:center">
        <button type="button" onclick="_blendRemoveRow(${idx})" ${_blendDraftRows.length <= 2 ? 'disabled' : ''} style="background:none;border:none;color:var(--danger);font-size:15px;padding:2px 6px;${_blendDraftRows.length <= 2 ? 'opacity:0.4;cursor:not-allowed' : 'cursor:pointer'}" title="${_blendDraftRows.length <= 2 ? flMsg('ui.bat.blend_two_parents', null, "A blend needs at least 2 parents") : flMsg('ui.bat.remove_row', null, "Remove row")}"><span class="fl-cross" aria-hidden="true"></span></button>
      </td>
    </tr>
  `).join('');

  // Adding or removing a parent redraws only the rows (Jun, 10 Dec: "add another parent reloads the view from bottom":
  // the whole dialog was drawn again, back at the top, and the description, notes and equipment typed so far were lost).
  const _rowsBody = document.getElementById('blend-rows-body');
  if (_rowsBody) { _rowsBody.innerHTML = rowsHtml; _blendUpdatePreview(); return; }
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.samples.dialog.modal.05c34a279f", { defaultValue: "Blend Samples" }) : ('Blend Samples')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.samples.dialog.modal.7d03151b16", { defaultValue: "<div style=\"font-size:13px;color:var(--text-muted);margin-bottom:10px\">{{p0}}</div> <div style=\"overflow:auto;border:1px solid var(--border);border-radius:6px;margin-bottom:8px\"> <table style=\"width:100%;border-collapse:collapse;font-size:13px;table-layout:fixed\"> <thead><tr style=\"background:var(--dk-subtle, #f8fafc);border-bottom:1px solid var(--border)\"> <th style=\"text-align:left;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted)\">{{p1}}</th> <th style=\"text-align:right;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted);width:96px\">Amount</th> <th style=\"text-align:left;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted);width:76px\">Unit</th> <th style=\"text-align:right;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted);width:64px\">{{p2}}</th> <th style=\"width:36px\"></th> </tr></thead> <tbody id=\"blend-rows-body\">{{p3}}</tbody> </table> </div> <div style=\"display:flex;justify-content:space-between;align-items:center;margin-bottom:14px\"> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"_blendAddRow()\">+ {{p4}}</button> <span id=\"blend-total-readout\" style=\"font-size:12px;color:var(--text-muted);font-variant-numeric:tabular-nums\"></span> </div> <div id=\"blend-stock-warn\" class=\"fl-blend-warn\" hidden></div> <hr class=\"section-divider\" /> <div style=\"font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);font-weight:600;margin-bottom:8px\">{{p5}}</div> <div id=\"blend-preview\" class=\"fl-blend-prevbox\">{{p6}}</div> <hr class=\"section-divider\" /> <div class=\"form-grid\"> <div class=\"form-group span-2\"> <label>{{p7}} <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">{{p8}}</span></label> <input id=\"blend-result-name\" placeholder=\"e.g. Blend prototype #3\" maxlength=\"120\" /> </div> <div class=\"form-group\"> <label>Prepared date / time{{p9}}</label> <div style=\"display:flex;gap:6px\"> <input id=\"blend-result-date\" type=\"date\" value=\"{{p10}}\" style=\"flex:1;min-width:0\" /> <input id=\"blend-result-time\" type=\"time\" style=\"width:9.5em;flex:0 0 auto\" title=\"{{p11}}\" /> </div> </div> <div class=\"form-group\"> <label>{{p12}}</label> <input id=\"blend-result-by\" placeholder=\"Name\" data-fl-person=\"samples.preparedBy batches.preparedBy testResults.performedBy\" /> </div> <div class=\"form-group span-2\"> <label>{{p13}}</label> {{p14}} </div> <div class=\"form-group span-2\"> <label>{{p15}}</label> <input id=\"blend-result-storage\" list=\"blend-result-storage-list\" placeholder=\"Fridge #2, Shelf A…\" />{{p16}} </div> <div class=\"form-group span-2\"> <label>Notes</label> <textarea id=\"blend-result-notes\" placeholder=\"e.g. Combined 60g of moisturizer prototype + 40g of serum prototype to test stability of the blend.\"></textarea> </div> </div>", p0: flMsg('ui.smp.blend_intro', null, "Mix two or more samples or batches into a new sample. Volume rows need the parent's density."), p1: flMsg('ui.smp.parent_sample', null, "Parent sample"), p2: flMsg('ui.sv.share', null, "Share"), p3: rowsHtml, p4: flMsg('ui.smp.add_parent', null, "Add another parent"), p5: flMsg('ui.smp.derived_preview', null, "Derived composition preview"), p6: flMsg('ui.smp.blend_pick_hint', null, "Pick samples and enter amounts to preview the blend."), p7: flMsg('ui.smp.result_sample_name', null, "Result sample name"), p8: flMsg('ui.cost.modal_optional', null, "(optional)"), p9: flDateQuickHtml('blend-result-date', { now: 'blend-result-time' }), p10: flTodayIso(), p11: flMsg('ui.smp.time_optional_tip', null, "Optional time of day (local). Stored with your current UTC offset."), p12: flMsg('ui.bprint.prepared_by', null, "Prepared by"), p13: flMsg('ui.col.status', null, "Status"), p14: otherSelectHtml('blend-result-status', ['Prepared','In Testing','Completed','Failed','Discarded'], 'Prepared'), p15: flMsg('ui.gem.storage_location', null, "Storage location"), p16: typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('blend-result-storage-list', 'batches.location lots.location samples.storageLocation') : '' }) : (`
    <div style="font-size:13px;color:var(--text-muted);margin-bottom:10px">${flMsg('ui.smp.blend_intro', null, "Mix two or more samples or batches into a new sample. Volume rows need the parent's density.")}</div>

    <div style="overflow:auto;border:1px solid var(--border);border-radius:6px;margin-bottom:8px">
      <table style="width:100%;border-collapse:collapse;font-size:13px;table-layout:fixed">
        <thead><tr style="background:var(--dk-subtle, #f8fafc);border-bottom:1px solid var(--border)">
          <th style="text-align:left;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted)">${flMsg('ui.smp.parent_sample', null, "Parent sample")}</th>
          <th style="text-align:right;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted);width:96px">Amount</th>
          <th style="text-align:left;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted);width:76px">Unit</th>
          <th style="text-align:right;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted);width:64px">${flMsg('ui.sv.share', null, "Share")}</th>
          <th style="width:36px"></th>
        </tr></thead>
        <tbody id="blend-rows-body">${rowsHtml}</tbody>
      </table>
    </div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
      <button type="button" class="btn btn-secondary btn-sm" onclick="_blendAddRow()">+ ${flMsg('ui.smp.add_parent', null, "Add another parent")}</button>
      <span id="blend-total-readout" style="font-size:12px;color:var(--text-muted);font-variant-numeric:tabular-nums"></span>
    </div>
    <div id="blend-stock-warn" class="fl-blend-warn" hidden></div>

    <hr class="section-divider" />
    <div style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);font-weight:600;margin-bottom:8px">${flMsg('ui.smp.derived_preview', null, "Derived composition preview")}</div>
    <div id="blend-preview" class="fl-blend-prevbox">${flMsg('ui.smp.blend_pick_hint', null, "Pick samples and enter amounts to preview the blend.")}</div>

    <hr class="section-divider" />
    <div class="form-grid">
      <div class="form-group span-2">
        <label>${flMsg('ui.smp.result_sample_name', null, "Result sample name")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">${flMsg('ui.cost.modal_optional', null, "(optional)")}</span></label>
        <input id="blend-result-name" placeholder="e.g. Blend prototype #3" maxlength="120" />
      </div>
      <div class="form-group">
        <label>Prepared date / time${flDateQuickHtml('blend-result-date', { now: 'blend-result-time' })}</label>
        <div style="display:flex;gap:6px">
          <input id="blend-result-date" type="date" value="${flTodayIso()}" style="flex:1;min-width:0" />
          <input id="blend-result-time" type="time" style="width:9.5em;flex:0 0 auto" title="${flMsg('ui.smp.time_optional_tip', null, "Optional time of day (local). Stored with your current UTC offset.")}" />
        </div>
      </div>
      <div class="form-group">
        <label>${flMsg('ui.bprint.prepared_by', null, "Prepared by")}</label>
        <input id="blend-result-by" placeholder="Name" data-fl-person="samples.preparedBy batches.preparedBy testResults.performedBy" />
      </div>
      <div class="form-group span-2">
        <label>${flMsg('ui.col.status', null, "Status")}</label>
        ${otherSelectHtml('blend-result-status', ['Prepared','In Testing','Completed','Failed','Discarded'], 'Prepared')}
      </div>
      <div class="form-group span-2">
        <label>${flMsg('ui.gem.storage_location', null, "Storage location")}</label>
        <input id="blend-result-storage" list="blend-result-storage-list" placeholder="Fridge #2, Shelf A…" />${typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('blend-result-storage-list', 'batches.location lots.location samples.storageLocation') : ''}
      </div>
      <div class="form-group span-2">
        <label>Notes</label>
        <textarea id="blend-result-notes" placeholder="e.g. Combined 60g of moisturizer prototype + 40g of serum prototype to test stability of the blend."></textarea>
      </div>
    </div>
  `)), () => {
    // Save callback — validate, compute, create.
    const blendResult = _computeBlendComposition(_blendDraftRows);
    if (!blendResult.ok) { flRefuse(blendResult.reason); return false; }

    const _time = document.getElementById('blend-result-time')?.value || '';
    const data = {
      name: (document.getElementById('blend-result-name')?.value || '').trim(),
      preparedDate: document.getElementById('blend-result-date')?.value || '',
      preparedTime: _time,
      tzOffset: _time && typeof _eventTzOffset === 'function' ? _eventTzOffset() : '',
      preparedBy: document.getElementById('blend-result-by')?.value || '',
      storageLocation: document.getElementById('blend-result-storage')?.value || '',
      notes: document.getElementById('blend-result-notes')?.value || '',
      quantity: blendResult.totalAmt,
      unit: blendResult.totalUnit,
      status: typeof getSelectOrOther === 'function' ? getSelectOrOther('blend-result-status') : 'Prepared',
      // sourceBlend lineage — additive schema field; each row carries
      // either sampleId OR batchId (mixed-entity blends supported).
      // Survives delete/restore via the existing sample trash flow.
      sourceBlend: _blendDraftRows
        .filter(r => (r.sampleId || r.batchId) && Number.isFinite(parseFloat(r.amount)) && parseFloat(r.amount) > 0)
        .map(r => r.batchId
          ? { batchId: r.batchId, amount: parseFloat(r.amount), unit: r.unit }
          : { sampleId: r.sampleId, amount: parseFloat(r.amount), unit: r.unit }),
      // Pre-populate the canonical variant with the derived composition
      // so cost / properties / consumption rollups work immediately.
      // Auto-seed in createSample is skipped because actualVariants is
      // already non-empty.
      actualVariants: [{
        id: uid(),
        createdAt: now(),
        name: flMsg('ui.smp.derived_blend_name', null, "Derived blend composition"),
        notes: blendResult.parentCount === 1 ? flMsg('ui.smp.blend_variant_note_one', {n: blendResult.parentCount}, "Computed as weighted average of {{n}} parent (mixed sample / batch supported).") : flMsg('ui.smp.blend_variant_note_many', {n: blendResult.parentCount}, "Computed as weighted average of {{n}} parents (mixed sample / batch supported)."),
        composition: blendResult.composition,
        isCanonical: true,
        _autoSeeded: false,
      }],
    };
    const created = createSample(data);
    toast(flMsg('ui.smp.blend_created_toast', {uid: created.uid}, "Blend sample created: {{uid}}"));
    _blendDraftRows = [];
    navigate('sample-detail', created.id);   // open the new blend sample, not the overview list
  });
  // Initial preview render once the modal is in the DOM.
  requestAnimationFrame(() => _blendUpdatePreview());
}

function _blendOnRowChange(idx, field, value) {
  if (!_blendDraftRows[idx]) return;
  // _parent is the meta-field for the unified picker; parse the prefix
  // and write to sampleId or batchId. Selecting an empty value clears
  // both id fields.
  if (field === '_parent') {
    if (value && value.startsWith('batch:')) {
      _blendDraftRows[idx].batchId = value.slice(6);
      _blendDraftRows[idx].sampleId = '';
    } else if (value && value.startsWith('sample:')) {
      _blendDraftRows[idx].sampleId = value.slice(7);
      _blendDraftRows[idx].batchId = '';
    } else {
      _blendDraftRows[idx].sampleId = '';
      _blendDraftRows[idx].batchId = '';
    }
  } else {
    _blendDraftRows[idx][field] = value;
  }
  _blendUpdatePreview();
}

function _blendAddRow() {
  _blendDraftRows.push({ sampleId: '', batchId: '', amount: '', unit: _blendDraftRows[0]?.unit || 'g' });
  _renderBlendModal();
}

function _blendRemoveRow(idx) {
  if (_blendDraftRows.length <= 2) return;
  _blendDraftRows.splice(idx, 1);
  _renderBlendModal();
}

// Compute the weighted blend composition. Returns
//   { ok: true, composition: [{ ingredientId, amount, unit }], totalAmt,
//     totalUnit, parentCount, unresolvedParents: [{ sampleUid, reason }] }
// or { ok: false, reason: string } for early-exit validation failures.
//
// Each parent's amount is normalized to grams: mass units via MASS_TO_G,
// volume units via parent.density × VOL_TO_L[unit]. Density is the
// parent's rolled-up value computed from its effective composition's
// leaves (_rolledUpDensity). If a parent has a volume amount but no
// resolvable density (one or more leaves missing density), that row
// surfaces as unresolved with the right reason — the rest of the blend
// still computes from the other parents.
function _computeBlendComposition(rows) {
  // Validation in two phases so we can give users a precise error
  // instead of silently dropping rows. A row "with parent but invalid
  // amount" is most likely a typo (negative number, non-numeric, blank);
  // surface it loudly with the row index so the user can fix the
  // offending field. The bare 'pick at least 2 parents' fallback fires
  // only when there genuinely aren't 2 well-formed rows.
  const withParent = (rows || []).map((r, idx) => ({ r, idx })).filter(({ r }) => r.sampleId || r.batchId);
  for (const { r, idx } of withParent) {
    const raw = (r.amount === undefined || r.amount === null) ? '' : String(r.amount).trim();
    if (!raw) continue; // empty amount + selected parent = "row not yet filled in" — not an error
    const v = parseFloat(raw);
    if (!Number.isFinite(v) || v <= 0) {
      return { ok: false, reason: flMsg('ui.bat.blend_bad_amount', {row: idx + 1, raw: raw}, "Row {{row}}: amount \"{{raw}}\" isn't a positive number. Fix the amount or remove the row before blending.") };
    }
  }
  const validRows = withParent.map(({ r }) => r).filter(r => Number.isFinite(parseFloat(r.amount)) && parseFloat(r.amount) > 0);
  if (validRows.length < 2) return { ok: false, reason: flMsg('ui.bat.blend_pick_two', null, "Pick at least 2 parents and enter amounts.") };

  const MASS_TO_G = { mg: 0.001, g: 1, kg: 1000, lb: 453.59237, oz: 28.3495, ton: 1e6 };
  // VOL_TO_L is defined globally in cost.js. Local copy fallback covers
  // the rare load-order edge case where this runs before cost.js.
  const _VOL_TO_L = (typeof VOL_TO_L !== 'undefined') ? VOL_TO_L : {
    mL: 0.001, L: 1, gal: 3.78541, pt: 0.473176, qt: 0.946353,
    fl_oz: 0.0295735, cup: 0.24, tbsp: 0.0147868, tsp: 0.00492892,
  };

  // First pass: resolve each parent's effective composition. Branches
  // on row.sampleId vs row.batchId so a single blend can mix both
  // entity types. Sample lookup chain: canonical variant >
  // batch.actualComposition > linked formula. Batch lookup chain:
  // actualComposition > linked formula.
  const parentInfo = validRows.map(row => {
    if (row.sampleId) {
      const sample = db.samples.find(s => s.id === row.sampleId);
      if (!sample) return { row, error: flMsg('ui.smp.blend_sample_missing', null, "sample missing"), uid: row.sampleId, kind: 'sample' };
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
      if (!effComposition) return { row, error: flMsg('ui.smp.blend_no_comp', null, "no composition data"), uid: sample.uid || sample.id, kind: 'sample' };
      return { row, entity: sample, effComposition, uid: sample.uid || sample.id, kind: 'sample' };
    }
    // Batch parent
    const batch = db.batches.find(b => b.id === row.batchId);
    if (!batch) return { row, error: flMsg('ui.smp.blend_batch_missing', null, "batch missing"), uid: row.batchId, kind: 'batch' };
    let effComposition = null;
    if (Array.isArray(batch.actualComposition) && batch.actualComposition.length) {
      effComposition = batch.actualComposition;
    } else if (batch.formulationId) {
      const f = db.formulations.find(g => g.id === batch.formulationId);
      if (f && Array.isArray(f.composition) && f.composition.length) effComposition = f.composition;
    }
    if (!effComposition) return { row, error: flMsg('ui.smp.blend_no_comp', null, "no composition data"), uid: batch.uid || batch.id, kind: 'batch' };
    return { row, entity: batch, effComposition, uid: batch.uid || batch.id, kind: 'batch' };
  });

  // Second pass: convert each row's amount to grams. Mass units convert
  // directly; volume units need the parent's rolled-up density.
  const totalsGrams = parentInfo.map(p => {
    if (p.error) return null;
    const massFactor = MASS_TO_G[p.row.unit];
    if (massFactor != null) return parseFloat(p.row.amount) * massFactor;
    const volFactor = _VOL_TO_L[p.row.unit];
    if (volFactor != null) {
      const synth = { id: p.entity.id, composition: p.effComposition };
      const density = (typeof _rolledUpDensity === 'function') ? _rolledUpDensity(synth) : null;
      if (!density) {
        p.error = flMsg('ui.bat.blend_vol_needs_density', {unit: p.row.unit}, "volume unit {{unit}} needs density — one or more leaves missing density");
        return null;
      }
      return parseFloat(p.row.amount) * volFactor * density * 1000; // L × kg/L × 1000 g/kg
    }
    p.error = flMsg('ui.bat.blend_unsupported_unit', {unit: p.row.unit}, "unsupported unit {{unit}}");
    return null;
  });

  // Unresolved parents — surface the kind in the uid string so the
  // warning banner reads "(sample) SAMP-007" vs "(batch) BATCH-002".
  const unresolvedParents = parentInfo.filter(p => p.error).map(p => ({
    sampleUid: p.kind === 'batch' ? flMsg('ui.smp.blend_batch_tag', {uid: p.uid}, "(batch) {{uid}}") : p.uid,
    reason: p.error
  }));
  const totalGrams = totalsGrams.reduce((a, b) => a + (b || 0), 0);
  if (totalGrams <= 0) return { ok: false, reason: flMsg('ui.bat.blend_no_mass', null, "Could not compute total blend mass — every parent has an error.") };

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
      cur.sources.push({ uid: p.uid, kind: p.kind, contrib });
      leafMap.set(leaf.ingredientId, cur);
    });
  });

  // Build composition rows as wt%; round to 4 decimals (consistent
  // with the inventory boundary precision).
  const composition = [];
  for (const [ingId, info] of leafMap) {
    composition.push({ ingredientId: ingId, amount: +(info.weight * 100).toFixed(4), unit: 'wt%' });
  }
  composition.sort((a, b) => b.amount - a.amount);

  // Prefer the original unit when all parents used the same one — keeps
  // the result sample's "Quantity Made" reading natural (60 g + 40 g →
  // 100 g, not 0.1 kg).
  const sameUnit = validRows.every(r => r.unit === validRows[0].unit);
  let totalAmt, totalUnit;
  if (sameUnit) {
    totalAmt = +validRows.reduce((s, r) => s + parseFloat(r.amount), 0).toFixed(4);
    totalUnit = validRows[0].unit;
  } else {
    totalAmt = +totalGrams.toFixed(4);
    totalUnit = 'g';
  }

  return { ok: true, composition, totalAmt, totalUnit, parentCount: validRows.length, unresolvedParents };
}

function _blendUpdatePreview() {
  const previewEl = document.getElementById('blend-preview');
  const totalReadoutEl = document.getElementById('blend-total-readout');
  if (!previewEl) return;
  _flBlendStockWarn(_blendDraftRows, 'blend-stock-warn');
  _flBlendRowShares(_blendDraftRows, 'blend-rows-body');
  const result = _computeBlendComposition(_blendDraftRows);
  if (totalReadoutEl) {
    if (result.ok) {
      totalReadoutEl.innerHTML = flMsg('ui.smp.total_colon', null, "Total:") + ' <strong>' + result.totalAmt + ' ' + esc(result.totalUnit) + '</strong> · ' + (result.parentCount === 1 ? flMsg('ui.smp.parent_one', {n: result.parentCount}, "{{n}} parent") : flMsg('ui.smp.parent_many', {n: result.parentCount}, "{{n}} parents"));
    } else {
      totalReadoutEl.innerHTML = '';
    }
  }
  if (!result.ok) {
    previewEl.innerHTML = `<span style="color:var(--text-muted)">${esc(result.reason)}</span>`;
    return;
  }
  // Surface unresolved parents (composition missing) as a warning banner.
  const warning = result.unresolvedParents.length
    ? `<div style="margin-bottom:8px;padding:6px 10px;background:var(--dk-yellow-bg2, #fef9c3);border:1px solid var(--dk-amber-line, #fde68a);border-radius:5px;font-size:12px;color:var(--dk-amber-fg, #78350f)">
        ${result.unresolvedParents.length === 1 ? flMsg('ui.smp.blend_unresolved_one', {n: result.unresolvedParents.length}, "{{n}} parent contributed nothing to the blend:") : flMsg('ui.bat.blend_unresolved', {n: result.unresolvedParents.length}, "{{n}} parents contributed nothing to the blend:")} ${result.unresolvedParents.map(p => `<strong>${esc(p.sampleUid)}</strong> (${p.reason})`).join(', ')}
      </div>`
    : '';
  // Render the derived rows.
  if (!result.composition.length) {
    previewEl.innerHTML = warning + `<span style="color:var(--text-muted)">${flMsg('ui.smp.blend_no_leaves', null, "No ingredient leaves resolved across the selected parents.")}</span>`;
    return;
  }
  previewEl.innerHTML = warning + flBlendPreviewHtml(result.composition);
}

// ============================================================
// BLEND TIER 2 — Register as Formula
// ============================================================
// Promotes a blend sample's derived composition into a new formula
// entry in the library. Two modes the user picks at registration:
//
//   (a) Preserve structure — new formula's composition is sub-formula
//       rows pointing at the parents' formulas at the computed blend
//       ratio. Edits to the parent formulas propagate forward through
//       the rollup math. Requires every parent sample to have a
//       formulationId; disabled with explanation otherwise.
//
//   (b) Snapshot to leaves — new formula's composition is the sample's
//       canonical variant composition (the flat ingredient list we
//       computed when the blend was created). Cuts the cord — later
//       parent edits don't propagate, but the formula stands alone
//       and is fully editable.
//
// On confirmation: createFormulation with the chosen shape, link back
// via sample.formulationId = newFormula.id, navigate to the new
// formula's detail page so the user can review and edit.

function openRegisterBlendAsFormulaModal(sampleId) {
  const sample = getSample(sampleId);
  if (!sample) return;
  if (!Array.isArray(sample.sourceBlend) || !sample.sourceBlend.length) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.samples.message.toast.b7e03d2351", { defaultValue: "This sample has no blend lineage." }) : ('This sample has no blend lineage.')));
    return;
  }
  // Eligibility check for "Preserve structure" — every parent must
  // have a formulationId we can reference as a sub-formula row. Branch
  // per row kind (mixed-entity blends mix batches + samples).
  const _lookupParent = (r) => r.batchId
    ? db.batches.find(b => b.id === r.batchId)
    : db.samples.find(s => s.id === r.sampleId);
  const parentsWithoutFormula = sample.sourceBlend.filter(r => {
    const p = _lookupParent(r);
    return !p || !p.formulationId;
  });
  const canPreserveStructure = parentsWithoutFormula.length === 0;
  const defaultName = sample.name
    ? flMsg('ui.smp.blend_formula_named', {name: sample.name}, "Blend formula — {{name}}")
    : flMsg('ui.bat.blend_formula_from', {uid: sample.uid || sample.id}, "Blend formula from {{uid}}");
  const projectOptions = flSortByLabel(db.projects || [], 'name').map(p =>
    `<option value="${p.id}">${esc(flProjOptionLabel(p))}</option>`).join('');

  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.samples.dialog.modal.5a1b70e1a5", { defaultValue: "Register Blend as Formula" }) : ('Register Blend as Formula')), `
    <div style="font-size:13px;color:var(--text);margin-bottom:12px;line-height:1.5">
      ${flMsg('ui.smp.register_blend_intro', null, "Save this blend's recipe as a new formula, so later batches can be made from it. The sample links to it.")}
    </div>
    <div style="margin-bottom:14px;padding:9px 12px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:6px;font-size:12px;color:var(--dk-blue-fg, #1e40af);line-height:1.5">
      ${flMsg('ui.smp.register_blend_hint', {add: flMsg('ui.test.add_row', null, "+ Add Row"), comp: flMsg('ui.rpt.sec_composition', null, "Composition")}, "The new formula opens next: add a catalyst, colorant or carrier with <strong>{{add}}</strong> in <strong>{{comp}}</strong>.")}
    </div>
    <div class="form-grid">
      <div class="form-group span-2">
        <label>${flMsg('ui.smp.formula_name_req', null, "Formula name *")}</label>
        <input id="reg-blend-name" value="${esc(defaultName)}" maxlength="200" />
      </div>
      <div class="form-group span-2">
        <label>${flMsg('ui.col.project', null, "Project")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">${flMsg('ui.cost.modal_optional', null, "(optional)")}</span></label>
        <select id="reg-blend-project">
          <option value="">${flMsg('ui.fm.no_project_option', null, "— No Project —")}</option>
          ${projectOptions}
        </select>
      </div>
    </div>
    <hr class="section-divider" />
    <div style="font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);font-weight:600;margin-bottom:8px">${flMsg('ui.smp.registration_mode', null, "Registration mode")}</div>
    <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:8px">
      <label class="fl-opt-card" style="display:flex;gap:10px;cursor:${canPreserveStructure ? 'pointer' : 'not-allowed'};padding:10px 14px;border:1.5px solid var(--border);border-radius:8px;opacity:${canPreserveStructure ? '1' : '0.5'}">
        <input type="radio" name="reg-blend-mode" value="preserve" ${canPreserveStructure ? '' : 'disabled'} style="width:14px;height:14px;padding:0;margin-top:3px;flex:0 0 auto" />
        <div style="flex:1">
          <div style="font-weight:600;font-size:13px">${flMsg('ui.smp.preserve_structure', null, "Preserve structure")}</div>
          <div style="font-size:12px;color:var(--text-muted);line-height:1.5;margin-top:3px">${flMsg('ui.smp.preserve_desc', null, "The parents' formulas become sub-formulas at the blend ratio. Later edits to them carry through to cost and properties.")}</div>
          ${canPreserveStructure ? '' : `<div style="font-size:11px;color:var(--dk-amber-fg, #b45309);margin-top:5px">${parentsWithoutFormula.length === 1 ? flMsg('ui.smp.reg_unavail_one', {n: parentsWithoutFormula.length}, "Unavailable — {{n}} parent has no linked formula.") : flMsg('ui.smp.reg_unavail_many', {n: parentsWithoutFormula.length}, "Unavailable — {{n}} parents have no linked formula.")}</div>`}
        </div>
      </label>
      <label class="fl-opt-card" style="display:flex;gap:10px;cursor:pointer;padding:10px 14px;border:1.5px solid var(--primary);border-radius:8px;background:var(--dk-blue-bg, #eff6ff)">
        <input type="radio" name="reg-blend-mode" value="snapshot" checked style="width:14px;height:14px;padding:0;margin-top:3px;flex:0 0 auto" />
        <div style="flex:1">
          <div style="font-weight:600;font-size:13px">${flMsg('ui.smp.snapshot_leaves', null, "Snapshot to leaves")} <span style="font-weight:400;color:var(--text-muted);font-size:11px">${flMsg('ui.smp.recommended', null, "(recommended)")}</span></div>
          <div style="font-size:12px;color:var(--text-muted);line-height:1.5;margin-top:3px">${flMsg('ui.smp.snapshot_desc', null, "One ingredient list, as this sample was made. It stands alone: later edits to the parents don't change it.")}</div>
        </div>
      </label>
    </div>
  `, () => {
    const name = (document.getElementById('reg-blend-name')?.value || '').trim();
    if (!name) { flRefuse(flMsg('ui.bat.formula_name_req', null, "Formula name is required."), 'reg-blend-name'); return false; }
    const mode = document.querySelector('input[name="reg-blend-mode"]:checked')?.value || 'snapshot';
    const projectId = document.getElementById('reg-blend-project')?.value || '';

    let composition;
    if (mode === 'preserve') {
      // Convert blend amounts to wt% via total mass (in grams). Handles
      // BOTH mass units (direct conversion) and volume units (need each
      // parent's rolled-up density), AND BOTH entity types per row
      // (sample parent via canonical variant > linked formula; batch
      // parent via actualComposition > linked formula).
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
      const perRow = sample.sourceBlend.map(r => {
        const parent = _lookupParent(r);
        const grams = parent ? _rowGrams(r, parent) : null;
        return { r, parent, grams };
      });
      const totalGrams = perRow.reduce((acc, x) => acc + (x.grams || 0), 0);
      if (totalGrams <= 0) { flRefuse(flMsg('ui.bat.blend_no_ratios', null, "Could not compute blend ratios — check parent units / densities.")); return false; }
      composition = perRow.map(x => ({
        formulationId: x.parent ? x.parent.formulationId : '',
        amount: +(((x.grams || 0) / totalGrams) * 100).toFixed(4),
        unit: 'wt%',
        role: '',
      }));
    } else {
      // Snapshot to leaves — pull the canonical variant's composition.
      const canonicalVar = (sample.actualVariants || []).find(v => v.isCanonical);
      const leaves = canonicalVar?.composition || [];
      if (!leaves.length) { flRefuse(flMsg('ui.smp.no_canonical_snapshot', null, "No canonical variant composition to snapshot.")); return false; }
      composition = JSON.parse(JSON.stringify(leaves));
    }

    const newFormula = createFormulation({
      name,
      projectId: projectId || '',
      status: 'Draft',
      composition,
      description: flMsg('ui.smp.registered_from_blend', {uid: sample.uid || sample.id, mode: mode === 'preserve' ? flMsg('ui.gem.sub_formula_structure_preserved', null, " (sub-formula structure preserved)") : flMsg('ui.gem.composition_snapshot', null, " (composition snapshot)")}, "Registered from blend sample {{uid}}{{mode}}."),
    });
    // Link the new formula back to the source sample so the sample's
    // detail page shows it and future batches of this formula are
    // naturally traceable.
    updateSample(sample.id, { formulationId: newFormula.id });
    toast(flMsg('ui.bat.formula_registered', {uid: newFormula.uid}, "Formula registered: {{uid}}"));
    navigate('formulation-detail', newFormula.id);
  }, false, null, flMsg('ui.bat.register_formula_btn', null, "↓ Register formula"));
}

// A blend batch registered as a formula (dogfooding 10 Dec): its samples that have no formula yet link to the new one,
// so the formula page lists them and their tests (it finds tests through samples). Test reports are left alone: an
// edit after approval drops the approval (TEST-0293 lost Olu's when an earlier cut linked it too). A sample already on
// a formula keeps it.
function flLinkBlendToFormula(kind, id, formulaId) {
  if (kind !== 'batch' || !id || !formulaId) return 0;
  let n = 0;
  (db.samples || []).filter(s => s && s.batchId === id && !s.formulationId).forEach(s => { updateSample(s.id, { formulationId: formulaId }); n++; });
  return n;
}

// Blend dialogs (Jun, 10 Dec: "add the dialog improvements too"): each parent row shows its share as you type (when the
// rows share a unit), and the composition preview is a banded table with two decimals.
function _flBlendRowShares(rows, bodyId) {
  const body = document.getElementById(bodyId); if (!body) return;
  const live = (rows || []).map(r => ((r.batchId || r.sampleId) && parseFloat(r.amount) > 0) ? parseFloat(r.amount) : 0);
  const units = new Set((rows || []).filter((r, i) => live[i] > 0).map(r => r.unit || ''));
  const sum = live.reduce((a, v) => a + v, 0);
  body.querySelectorAll('[data-share-row]').forEach(td => {
    const v = live[+td.getAttribute('data-share-row')] || 0;
    td.textContent = v > 0 && sum > 0 && units.size === 1 ? (Math.round(v / sum * 1000) / 10).toFixed(1) + '%' : '—';
  });
}
// Taking more than a parent has, or from a batch not made yet, is said beside the rows before saving; saving is still
// allowed, as a sample over-draw is (35i, Jun 10 Dec: "count and warn"). One parent in two rows counts once, summed.
function _flBlendStockWarn(rows, elId) {
  const el = document.getElementById(elId); if (!el) return;
  const fmt = v => String(Math.round(v * 1000) / 1000);
  const want = new Map();
  (rows || []).forEach(r => {
    const a = parseFloat(r.amount); if (!(a > 0)) return;
    const k = r.batchId ? 'batch:' + r.batchId : r.sampleId ? 'sample:' + r.sampleId : null; if (!k) return;
    const w = want.get(k) || []; w.push({ a, unit: (r.unit || '').trim() }); want.set(k, w);
  });
  const msgs = [];
  want.forEach((list, k) => {
    const [kind, id] = k.split(':');
    if (kind === 'batch') {
      const b = (db.batches || []).find(x => x.id === id); if (!b) return;
      const held = typeof flBatchOnHoldNote === 'function' ? flBatchOnHoldNote(b) : '';
      if (held) msgs.push(esc(held).replace(esc(b.uid || ''), `<strong>${esc(b.uid || '')}</strong>`));
      if (typeof flBatchHoldsStock === 'function' && !flBatchHoldsStock(b)) { msgs.push(`<strong>${esc(b.uid || '')}</strong> ${flMsg('ui.smp.blend_batch_not_made', {status: esc(b.status || flMsg('ui.cost.col_planned', null, "Planned"))}, "is {{status}}: nothing made yet to take from.")}`); return; }
      const sum = typeof _batchStockSummary === 'function' ? _batchStockSummary(b) : null;
      if (!sum || sum.remaining == null || !isFinite(sum.remaining)) return;
      let take = 0;
      for (const x of list) { const c = typeof flQtyToBatchUnit === 'function' ? flQtyToBatchUnit(x.a, x.unit, b, sum.f) : (x.unit === sum.unit ? x.a : null); if (c == null || !isFinite(c)) return; take += c; }
      if (take > sum.remaining + 1e-9) msgs.push(`<strong>${esc(b.uid || '')}</strong> ${flMsg('ui.smp.blend_batch_short', {left: fmt(sum.remaining), unit: esc(sum.unit), take: fmt(take)}, "has {{left}} {{unit}} left; this takes {{take}} {{unit}}.")}`);
    } else {
      const sm = (db.samples || []).find(x => x.id === id); if (!sm) return;
      const q = parseFloat(sm.quantity), su = (sm.unit || '').trim(); if (!(q > 0) || !su) return;
      const toSu = (v, u) => u === su ? v : (typeof convertQuantity === 'function' ? convertQuantity(v, u, su, null) : null);
      let used = 0;
      for (const d of (typeof flBlendDrawsOf === 'function' ? flBlendDrawsOf('sample', id) : [])) { const c = toSu(d.amount, d.unit); if (c != null && isFinite(c)) used += c; }
      for (const d of (typeof flHiddenDrawsOf === 'function' ? flHiddenDrawsOf('sample', id) : [])) { const c = toSu(d.amount, d.unit); if (c != null && isFinite(c)) used += c; }   // 0278
      let take = 0;
      for (const x of list) { const c = toSu(x.a, x.unit); if (c == null || !isFinite(c)) return; take += c; }
      const left = Math.max(0, q - used);
      if (take > left + 1e-9) msgs.push(`<strong>${esc(sm.uid || '')}</strong> ${flMsg('ui.smp.blend_sample_short', {left: fmt(left), unit: esc(su), after: used > 0 ? flMsg('ui.smp.blend_after_earlier', null, " after earlier blends") : '', take: fmt(take)}, "has {{left}} {{unit}} left{{after}}; this takes {{take}} {{unit}}.")}`);
    }
  });
  el.hidden = !msgs.length;
  el.innerHTML = msgs.length ? msgs.map(m => `<div>${m}</div>`).join('') + '<div class="fl-blend-warn-sub">' + flMsg('ui.smp.blend_still_save', null, "You can still save.") + '</div>' : '';
}
function flBlendPreviewHtml(composition) {
  const fmt = v => { const n = parseFloat(v); return isFinite(n) ? (Math.round(n * 100) / 100).toFixed(2) : String(v ?? ''); };
  const rows = composition.map(c => {
    const ing = (db.ingredients || []).find(i => i.id === c.ingredientId);
    return `<tr><td>${ing ? esc(ing.name) : esc(c.ingredientId) + ' <span class="fl-blend-none">' + flMsg('ui.smp.blend_missing_ing', null, "(missing)") + '</span>'}</td><td class="fl-blend-num fl-blend-r">${esc(fmt(c.amount))} ${esc(c.unit || '')}</td></tr>`;
  }).join('');
  return `<table class="fl-blend-table fl-blend-preview"><thead><tr><th>${flMsg('ui.col.ingredient', null, "Ingredient")}</th><th class="fl-blend-r">${flMsg('ui.smp.in_the_blend', null, "In the blend")}</th></tr></thead><tbody>${rows}</tbody></table>`;
}

// One table for every blend card (dogfooding 10 Dec, Jun: "blend batch view UI needs some improvements: banded rows
// etc"): Source blend and Used in blends, on batch and sample pages. Banded rows with no rules, column headers, each
// record's formula and project (a blend usually crosses them), the amount and its share with a small bar, and a total
// when the units agree. A record the viewer can't see or that was deleted keeps flMissingRefHtml's wording.
// rows: [{ kind: 'batch'|'sample', id, amount, unit, pct, missing }]
function flBlendTableHtml(rows, opts) {
  opts = opts || {};
  const fmtPct = p => (p == null || !isFinite(p)) ? '—' : (Math.round(p * 10) / 10).toFixed(1) + '%';
  const cells = rows.map(r => {
    const coll = r.kind === 'sample' ? db.samples : db.batches;
    const e = (coll || []).find(x => x.id === r.id);
    let rec, desc = '', formula = '', project = '';
    if (e) {
      rec = `<a class="fl-blend-rec" onclick="navigate('${r.kind === 'sample' ? 'sample-detail' : 'batch-detail'}','${escJsAttr(e.id)}')">${esc(e.uid || e.id)}</a> <span class="fl-blend-kind">${r.kind}</span>`;
      desc = esc((r.kind === 'sample' ? e.name : e.description) || '');
      const f = e.formulationId ? (db.formulations || []).find(g => g.id === e.formulationId) : null;
      if (f) formula = `<a class="fl-blend-sub" onclick="navigate('formulation-detail','${escJsAttr(f.id)}')">${esc(f.name || f.uid || '')}</a>`;
      const pid = (f && f.projectId) || e.projectId;
      const pr = pid ? (db.projects || []).find(x => x.id === pid) : null;
      if (pr) project = esc(pr.name || '');
    } else {
      rec = flMissingRefHtml(r.kind, r.id, `<em style="color:var(--text-muted)">${flMsg('ui.smp.blend_kind_deleted', {kind: r.kind}, "{{kind}} deleted")}</em>`);
    }
    return { r, rec, desc, formula, project };
  });
  // A column empty in every row (blends have no formula or project of their own) is left out.
  const showF = cells.some(c => c.formula), showP = cells.some(c => c.project);
  const body = cells.map(({ r, rec, desc, formula, project }) => {
    const w = (r.pct != null && isFinite(r.pct)) ? Math.max(0, Math.min(100, r.pct)) : 0;
    return `<tr>
      <td class="fl-blend-recc">${rec}${desc ? `<div class="fl-blend-desc">${desc}</div>` : ''}</td>
      ${showF ? `<td>${formula || '<span class="fl-blend-none">—</span>'}</td>` : ''}
      ${showP ? `<td>${project || '<span class="fl-blend-none">—</span>'}</td>` : ''}
      <td class="fl-blend-num fl-blend-r">${esc(String(r.amount ?? ''))} ${esc(r.unit || '')}${opts.amountSuffix ? ` <span class="fl-blend-none">${opts.amountSuffix}</span>` : ''}</td>
      <td class="fl-blend-share fl-blend-r"><span class="fl-blend-bar"><span style="width:${w}%"></span></span><span class="fl-blend-num" style="display:inline-block;min-width:44px">${fmtPct(r.pct)}</span></td>
    </tr>`;
  }).join('');
  const units = [...new Set(rows.map(r => r.unit || ''))];
  const sum = rows.reduce((a, r) => a + (parseFloat(r.amount) || 0), 0);
  const foot = opts.total && rows.length > 1 && units.length === 1
    ? `<tfoot><tr><td colspan="${1 + showF + showP}">${flMsg('ui.cost.col_total', null, "Total")}</td><td class="fl-blend-num fl-blend-r">${esc(String(Math.round(sum * 1e6) / 1e6))} ${esc(units[0])}</td><td class="fl-blend-num fl-blend-r">100%</td></tr></tfoot>` : '';
  return `<div class="table-wrap"><table class="fl-blend-table">
    <thead><tr><th>${opts.recHead || flMsg('ui.smp.blend_parent_head', null, "Parent")}</th>${showF ? '<th>' + flMsg('ui.col.formula', null, "Formula") + '</th>' : ''}${showP ? '<th>' + flMsg('ui.col.project', null, "Project") + '</th>' : ''}<th class="fl-blend-r">Amount</th><th class="fl-blend-r">${opts.shareHead || 'Share'}</th></tr></thead>
    <tbody>${body}</tbody>${foot}</table></div>`;
}
function _flBlendSourceRows(src) {
  const total = src.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0);
  return src.map(r => ({ kind: r.sampleId ? 'sample' : 'batch', id: r.sampleId || r.batchId, amount: r.amount, unit: r.unit,
    pct: total > 0 ? (parseFloat(r.amount) || 0) / total * 100 : null }));
}

// Render a "Source blend" card on the sample detail page when the
// sample has a sourceBlend field. Click-through to each parent.
function blendLineageCardHtml(sample) {
  if (!sample || !Array.isArray(sample.sourceBlend) || !sample.sourceBlend.length) return '';
  // Tier 2 button: "Register as Formula" — only when the blend hasn't
  // already been registered (formulationId would be set). Once
  // registered, show "View formula" instead so the user can navigate
  // to the linked entry.
  let regBtn = '';
  if (sample.formulationId) {
    const f = db.formulations.find(g => g.id === sample.formulationId);
    if (f) {
      regBtn = `<button class="btn btn-secondary btn-sm" onclick="navigate('formulation-detail','${f.id}')">${flMsg('ui.smp.view_formula_btn', {uid: esc(f.uid || f.name)}, "→ View formula ({{uid}})")}</button>`;
    }
  } else {
    regBtn = `<button class="btn btn-primary btn-sm" onclick="openRegisterBlendAsFormulaModal('${sample.id}')">+ ${flMsg('ui.smp.register_as_formula', null, "Register as Formula")}</button>`;
  }
  const n = sample.sourceBlend.length;
  return `<div class="card" style="margin-bottom:16px">
    <div class="card-header">
      <h2 style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap">
        <span>${flMsg('ui.smp.source_blend', null, "Source blend")}</span>
        <span class="fl-blend-sum">${n === 1 ? flMsg('ui.smp.mixed_one', {n: n}, "{{n}} parent mixed into this sample") : flMsg('ui.smp.mixed_many', {n: n}, "{{n}} parents mixed into this sample")}</span>
      </h2>
      ${regBtn}
    </div>
    ${flBlendTableHtml(_flBlendSourceRows(sample.sourceBlend), { total: true })}
  </div>`;
}

// Tier 3 — reverse blend lineage. Show samples that reference THIS
// sample as a blend parent. Renders nothing when no children exist.
// Gives bidirectional navigation through the blend graph without a
// dedicated viz page.
function sampleBlendChildrenCardHtml(sample) {
  if (!sample) return '';
  // Mixed-entity blends mean this sample can be referenced as a parent
  // from EITHER another sample's sourceBlend OR a batch's sourceBlend.
  // Collect both, mark each with its kind for display.
  const sampleChildren = (db.samples || []).filter(s =>
    Array.isArray(s.sourceBlend) && s.sourceBlend.some(r => r.sampleId === sample.id))
    .map(c => ({ entity: c, kind: 'sample', row: c.sourceBlend.find(r => r.sampleId === sample.id), total: c.sourceBlend.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0) }));
  const batchChildren = (db.batches || []).filter(b =>
    Array.isArray(b.sourceBlend) && b.sourceBlend.some(r => r.sampleId === sample.id))
    .map(c => ({ entity: c, kind: 'batch', row: c.sourceBlend.find(r => r.sampleId === sample.id), total: c.sourceBlend.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0) }));
  const children = [...sampleChildren, ...batchChildren];
  if (!children.length) return '';
  return _flBlendChildrenCard(children, 'sample');
}
// "Used in blends": the blends this record went into, how much of it each took and its share of that blend.
function _flBlendChildrenCard(children, here) {
  const rows = children.map(c => ({ kind: c.kind, id: c.entity.id, amount: c.row.amount, unit: c.row.unit,
    pct: c.total > 0 ? (parseFloat(c.row.amount) || 0) / c.total * 100 : null }));
  return `<div class="card" style="margin-bottom:16px">
    <div class="card-header">
      <h2 style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap">
        <span>${flMsg('ui.smp.used_in_blends', null, "Used in blends")}</span>
        <span class="fl-blend-sum">${children.length === 1 ? flMsg('ui.smp.used_in_one', {here: here === 'sample' ? flMsg('ui.ob.recent.sample', null, "sample") : flMsg('ui.stk.batch_word', null, "batch"), n: children.length}, "this {{here}} went into {{n}} blend") : flMsg('ui.smp.used_in_many', {here: here === 'sample' ? flMsg('ui.ob.recent.sample', null, "sample") : flMsg('ui.stk.batch_word', null, "batch"), n: children.length}, "this {{here}} went into {{n}} blends")}</span>
      </h2>
    </div>
    ${flBlendTableHtml(rows, { recHead: flMsg('ui.rpt.col_blend', null, "Blend"), shareHead: flMsg('ui.smp.share_of_blend', null, "Share of blend"), amountSuffix: flMsg('ui.smp.from_here', null, "from here") })}
  </div>`;
}
