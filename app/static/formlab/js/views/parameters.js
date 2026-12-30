// ============================================================
// TEST METHODS — the Parameter Library. A Parameter is the
// canonical, shared definition of a single test reading: name,
// measurement type, default unit/method, acceptance spec, and a
// Tier-2 SOP / training payload (method text, sample prep,
// equipment, calculation, version, approver). Test Panels and
// individual measurements reference a Parameter by stable
// `parameterId`; the inline objects keep a snapshot so historical
// results stay reproducible even after the method is revised.
//
// Why this exists: before the library, every panel re-typed "pH"
// from scratch — no single source of truth for unit/method/spec,
// no place for the SOP detail a new technician needs, and renames
// silently detached history (analysis keyed by name string). The
// library fixes all three: standardization, transparency (stable
// id + snapshot), and training (the detail page reads like an SOP).
//
// CRUD lives in db.js (createParameter / updateParameter /
// deleteParameter / getParameter / duplicateParameter).
// ============================================================

// Human labels for the measurement-type discriminator. Mirrors the
// type <select> options in templates.js / testing.js.
// Named as every analysis view names them (13v): Number / Curve / Distribution
// / Ranked scale / Text. The plain-text search also accepts the old words.
const _PARAM_TYPE_LABELS = {
  scalar: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.ui.object.0508cd44ed", { defaultValue: "Number" }) : ('Number')), time_series: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.ui.object.571e937a61", { defaultValue: "Curve" }) : ('Curve')), distribution: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.ui.object.1c51d8ce6f", { defaultValue: "Distribution" }) : ('Distribution')),
  ordinal: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.ui.object.116d316730", { defaultValue: "Ranked scale" }) : ('Ranked scale')), categorical: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.ui.object.15c25d5332", { defaultValue: "Text" }) : ('Text')),
};
const _PARAM_TYPE_OLD_WORDS = { scalar: 'scalar', ordinal: 'ordinal', categorical: 'categorical', time_series: 'time series', distribution: '' };

// Broad measurement-type buckets — drives the list filter chips, the
// examples-importer grouping, and the Category picker in the edit modal.
// Free-text overrides supported via otherSelectHtml.
const _PARAM_CATEGORIES = [
  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.ui.var.6bc38dd1cb", { defaultValue: "Physical & composition" }) : ('Physical & composition')),
  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.ui.var.7824980ab5", { defaultValue: "Rheology & flow" }) : ('Rheology & flow')),
  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.ui.var.9ec3b77b28", { defaultValue: "Optical & color" }) : ('Optical & color')),
  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.ui.var.8867226697", { defaultValue: "Mechanical" }) : ('Mechanical')),
  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.ui.var.375365b64b", { defaultValue: "Chemical" }) : ('Chemical')),
  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.ui.var.a8a74f53b8", { defaultValue: "Thermal" }) : ('Thermal')),
  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.ui.var.c253db4545", { defaultValue: "Performance & aging" }) : ('Performance & aging')),
  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.ui.var.a6b1ddb4b7", { defaultValue: "Analytical & identification" }) : ('Analytical & identification')),
];

let _paramSearchQuery = '';
let _paramShowRetired = false;
let _paramFavOnly = false;
let _paramCategoryFilter = new Set();  // empty = all (multi-select)
let _paramViewMode = lsNormalizeViewMode(localStorage.getItem('formlab_param_view_mode'), 'table');
// Pro cross-device view-pref sync: re-read after a cloud pull mirrors the value in.
try { if (typeof registerViewPrefRehydrator === 'function') registerViewPrefRehydrator(function () { _paramViewMode = lsNormalizeViewMode(localStorage.getItem('formlab_param_view_mode'), 'table'); }); } catch (_) {}

function toggleParamFavOnly() {
  _paramFavOnly = !_paramFavOnly;
  renderParameters();
}

function setParamViewMode(mode) {
  const next = (mode === 'cards' || mode === 'table') ? mode : 'table';
  if (next === _paramViewMode) return;
  _paramViewMode = next;
  if (typeof saveViewPref === 'function') saveViewPref('formlab_param_view_mode', next);
  else { try { localStorage.setItem('formlab_param_view_mode', next); } catch (_) {} }
  renderParameters();
}

function _paramViewToggleHtml() {
  return `<div class="view-toggle" role="group" aria-label="View mode">
    ${[['table', 'Table'], ['cards', 'Cards']].map(([m, lbl]) =>
      `<button class="view-toggle-btn${_paramViewMode === m ? ' on' : ''}" onclick="setParamViewMode('${m}')">${lbl}</button>`
    ).join('')}
  </div>`;
}

// How many panels + measurements currently reference this method.
// Prefers the stable parameterId; falls back to name match so legacy
// rows (and any free-text entry) still count toward usage.
function _paramUsage(p) {
  if (!p) return { panels: 0, measurements: 0 };
  const id = p.id;
  const name = (p.name || '').trim().toLowerCase();
  const match = (o, key) => (o.parameterId && o.parameterId === id)
    || (!o.parameterId && (((o[key] || o.name) || '').trim().toLowerCase() === name));
  let panels = 0, measurements = 0, reports = 0;
  (db.templates || []).forEach(t => (t.parameters || []).forEach(row => { if (match(row, 'parameter')) panels++; }));
  (db.testResults || []).forEach(t => { let hit = false; (t.measurements || []).forEach(m => { if (match(m, 'parameter')) { measurements++; hit = true; } }); if (hit) reports++; });
  return { panels, measurements, reports };
}
// List "Usage" = REAL use: reports that measured the method (the same count as
// the detail Usage badge). Panels that include it are shown after it and only
// break ties, so a method named in 2 panels but never run no longer outranks
// one with a report, and readings (replicates) don't inflate the rank.
function _paramUsageSummary(u) {
  const bits = [];
  if (u.reports) bits.push(`${u.reports} report${u.reports === 1 ? '' : 's'}`);
  else bits.push('unused');
  if (u.panels) bits.push(`in ${u.panels} panel${u.panels === 1 ? '' : 's'}`);
  return { total: u.reports, sortKey: u.reports + u.panels / 1000, bits };
}

// Spec → short human string for the table. Uses the stored raw text
// when present (round-trips exactly what the author typed), else
// reconstructs from acceptanceCriteria via testing.js's _formatSpec.
function _paramSpecText(p) {
  if (!p) return '';
  if (p.specRaw) return p.specRaw;
  if (p.acceptanceCriteria && typeof _formatSpec === 'function') return _formatSpec(p.acceptanceCriteria, p.type || 'scalar');
  return '';
}

// Render a Test Method (parameter) reference: a link to its detail page when the
// parameterId resolves to a live Test Method, else plain text. Mirrors
// equipmentRefHtml — lets a Test Panel / Test Report jump to the method's SOP +
// spec, while a deleted or free-text parameter degrades gracefully (no dead link).
function paramRefHtml(name, parameterId) {
  const n = (name || '').trim();
  if (!n) return '';
  // The stored id wins; when it dangles (the method was deleted, or re-created
  // under a new id after a demo reload) fall back to the library entry with the
  // same name — the delete dialog promises "still resolves by name".
  let live = parameterId && typeof getParameter === 'function' && getParameter(parameterId);
  // In Trash (35x): say so and offer the way back, like every other reference
  // to a deleted record. Readings still use it (spec, instrument) meanwhile.
  if (!live && parameterId && typeof flTrashEntryFor === 'function') {
    const t = flTrashEntryFor('parameter', parameterId);
    if (t) return `<span translate="no" style="color:var(--text-muted)" title="This Test Method is in Trash; its readings still use its spec and instrument until it is deleted for good">${esc(n)}</span> <span style="color:var(--text-muted)">(in Trash)</span>` +
      ((typeof _flCanRestore !== 'function' || _flCanRestore()) ? ` · <a style="color:var(--primary);cursor:pointer" onclick="event.stopPropagation();flRestoreRef('${escJsAttr(t.trashId)}')">Restore</a>` : '');
  }
  if (!live) {
    const key = n.toLowerCase();
    live = (db.parameters || []).find(p => p && !p.retired && (p.name || '').trim().toLowerCase() === key) || null;
    if (live) parameterId = live.id;
  }
  if (live) {
    // translate="no": a Test Method name is a user identifier, not prose.
    return `<a translate="no" style="color:var(--primary);cursor:pointer;text-decoration:none" onclick="event.stopPropagation();navigate('parameter-detail','${parameterId}')" title="Open Test Method “${esc(n)}”${live.uid ? ' (' + esc(live.uid) + ')' : ''}">${esc(n)}</a>`;
  }
  // No library entry by id OR name: plain text, with the reason on hover so a
  // missing link doesn't read as a rendering bug.
  const why = parameterId
    ? 'This measurement\'s Test Method was deleted permanently. Create a Test Method named exactly this and the link comes back.'
    : 'Not linked to a Test Method yet — create one with this exact name to link it.';
  return `<span translate="no" title="${esc(why)}" style="cursor:help">${esc(n)}</span>`;
}

function renderParameters() {
  _updateParamHeaderCount((db.parameters || []).length);   // count now lives in the page title
  _viewInfoHtml = `<strong>Test Methods</strong> are the canonical, shared definitions of each measured parameter — name, measurement type, default unit &amp; method, acceptance spec, plus the SOP / training detail (procedure, sample prep, equipment, calculation, version, approver). Test Panels and measurements point at a method by ID, so renaming one never breaks historical results, and editing the spec propagates everywhere that hasn't overridden it. Free-text on a panel still works — promote it here when you want it standardized.<br><br><a onclick="flShowMeasTypeGuide()" style="color:var(--primary);cursor:pointer;font-weight:600">Which measurement type? Number, Curve, Distribution, Ranked scale or Text →</a>`;
  document.getElementById('topbar-actions').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.html.template.3cff91d5b2", { defaultValue: "<button class=\"btn btn-info-subtle\" onclick=\"showInfoPopover(this)\" title=\"About Test Methods\" aria-label=\"About Test Methods\"><span class=\"fl-info\" aria-hidden=\"true\"></span><span class=\"topbar-of-label\">&nbsp;About Test Methods</span></button> <button class=\"btn btn-secondary\" onclick=\"openParameterExamplesPicker()\" title=\"Example test methods (viscosity, gloss, pH, hardness, DSC Tg and more) by category. Edit after import.\"><span class=\"fl-panels\" aria-hidden=\"true\"></span> Examples</button> {{p0}} {{p1}} <button class=\"btn btn-primary\" onclick=\"openParameterModal()\" title=\"New Method\" aria-label=\"New Method\">+<span class=\"tb-cta-label\">&nbsp;Method</span></button>", p0: typeof lsExportMenuHtml === 'function' ? lsExportMenuHtml({ tableId: 'param-table', csvFilename: 'test-methods', pdfOnclick: "printTable('param-table','Test Methods')", btnClass: 'btn btn-secondary' }) : '', p1: typeof flPasteBtnHtml === 'function' ? flPasteBtnHtml('parameter', 'test method') : '' }) : (`
    <button class="btn btn-info-subtle" onclick="showInfoPopover(this)" title="About Test Methods" aria-label="About Test Methods"><span class="fl-info" aria-hidden="true"></span><span class="topbar-of-label">&nbsp;About Test Methods</span></button>
    <button class="btn btn-secondary" onclick="openParameterExamplesPicker()" title="Example test methods (viscosity, gloss, pH, hardness, DSC Tg and more) by category. Edit after import."><span class="fl-panels" aria-hidden="true"></span> Examples</button>
    ${typeof lsExportMenuHtml === 'function' ? lsExportMenuHtml({ tableId: 'param-table', csvFilename: 'test-methods', pdfOnclick: "printTable('param-table','Test Methods')", btnClass: 'btn btn-secondary' }) : ''}
    ${typeof flPasteBtnHtml === 'function' ? flPasteBtnHtml('parameter', 'test method') : ''}
    <button class="btn btn-primary" onclick="openParameterModal()" title="New Method" aria-label="New Method">+<span class="tb-cta-label">&nbsp;Method</span></button>`));
  const all = db.parameters || [];
  const _list = _filterParamList(all);
  // Icon-only cogwheel (right of Sort) — mirrors Test Panels / Ingredients.
  const fieldsBtn = `<span class="ing-cols-btn">${_paramViewMode === 'cards'
    ? colsBtn('parameters-cards', 'Card fields', true)
    : colsBtn('parameters', 'Columns', true)}</span>`;
  const _paramToolbar = lsListToolbarHtml({ view: 'parameters', tableId: 'param-table', csvFilename: 'test-methods', pdfOnclick: "printTable('param-table','Test Methods')", fieldsBtn, exportMenu: false, compact: true });
  document.getElementById('content').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.html.template.1fa5236c13", { defaultValue: "<div class=\"card list-card\"> <div class=\"card-header\"> <div class=\"ing-toolbar\" style=\"display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;flex:1\"> <span class=\"ing-search-wrap\"><input id=\"param-search\" type=\"text\" placeholder=\"Search & filter\" oninput=\"filterParameters()\" title=\"Free-text or smart query over name / category / unit / method / spec.\" /><button type=\"button\" class=\"ing-search-clear\" onclick=\"_sfClear('param-search')\" title=\"Clear search\" aria-label=\"Clear search\">✕</button><button type=\"button\" class=\"ing-search-info\" aria-label=\"Search and filter help\" data-help=\"<strong>Search &amp; filter</strong><div style='margin-top:4px'>Filter by name / category / unit / method / spec, or write a query.</div><div style='margin-top:8px'><b>Try:</b></div><div>• category == 'Optical &amp; color'</div><div>• pH OR Viscosity</div><div>• type == 'scalar' AND usage &gt; 0</div><div style='margin-top:8px;opacity:.8'>Fields: name, category, type, unit, method, spec, usage, version. Operators: &gt; &lt; &gt;= &lt;= == != AND OR NOT contains</div>\" onmouseenter=\"_ingSearchInfoEnter(this)\" onmouseleave=\"_ingSearchInfoHide()\" onclick=\"_ingSearchInfoToggle(this)\"><span class=\"fl-info\" aria-hidden=\"true\" style=\"width:15px;height:15px\"></span></button></span> <button class=\"btn btn-secondary btn-sm{{p0}}\" onclick=\"toggleParamFavOnly()\" title=\"Show only favorited methods\">{{p1}} Favorites</button> {{p2}} <button id=\"param-filter-toggle\" class=\"btn btn-secondary btn-sm ing-filter-btn\" onclick=\"toggleParamFilterRow()\" title=\"Filter by category / status\" aria-label=\"Filter\">{{p3}}{{p4}}</button> {{p5}} </div> </div> <div id=\"param-search-status\" style=\"display:none\"></div> <div id=\"param-bulk-bar-wrap\" style=\"display:{{p6}}\">{{p7}}</div> <div id=\"param-cards-bulk-bar-wrap\" style=\"display:{{p8}}\">{{p9}}</div> <div id=\"param-table-region\" style=\"display:{{p10}}\"> <div class=\"table-wrap\"> <table id=\"param-table\"> <thead><tr> {{p11}} {{p12}} {{p13}} {{p14}} {{p15}} {{p16}} {{p17}} {{p18}} {{p19}} {{p20}} <th data-col=\"actions\" style=\"text-align:right\">Actions</th> </tr></thead> <tbody id=\"param-tbody\"> {{p21}} </tbody> </table> </div> </div> <div id=\"param-cards-region\" style=\"display:{{p22}};padding:14px calc(var(--fl-pad, 24px) - 6px)\"> {{p23}} </div> </div>", p0: _paramFavOnly ? ' btn-active' : '', p1: _paramFavOnly ? '★' : '☆', p2: _paramViewToggleHtml(), p3: ICON.funnel, p4: _paramActiveFilterCount() ? ` <span class="ing-filter-badge">${_paramActiveFilterCount()}</span>` : '', p5: _paramToolbar, p6: _paramViewMode === 'table' ? '' : 'none', p7: _bulkBarHtml('param-tbody','bulkDeleteParameters()', '<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="paramBulkCompare()" title="Compare the selected test methods side by side (definition + SOP, differences highlighted)">⊞ Compare</button>'), p8: _paramViewMode === 'cards' ? '' : 'none', p9: _bulkBarHtml('param-cards-region','bulkDeleteParameters()', '<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="paramBulkCompare()" title="Compare the selected test methods side by side (definition + SOP, differences highlighted)">⊞ Compare</button>'), p10: _paramViewMode === 'table' ? '' : 'none', p11: bulkCheckboxTh('param-tbody'), p12: thSort('parameters','uid','ID'), p13: thSort('parameters','name','Name'), p14: thSort('parameters','category','Category'), p15: thSort('parameters','type','Type'), p16: thSort('parameters','defaultUnit','Default Unit'), p17: thSort('parameters','defaultMethod','Default Method'), p18: thSort('parameters','spec','Spec'), p19: thSort('parameters','version','Version'), p20: thSort('parameters','usage','Usage'), p21: renderParameterRows(_list), p22: _paramViewMode === 'cards' ? '' : 'none', p23: _paramViewMode === 'cards' ? _renderParamCardsHtml(_list) : '' }) : (`
    <div class="card list-card">
      <div class="card-header">
        <div class="ing-toolbar" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;flex:1">
          <span class="ing-search-wrap"><input id="param-search" type="text" placeholder="Search & filter" oninput="filterParameters()" title="Free-text or smart query over name / category / unit / method / spec." /><button type="button" class="ing-search-clear" onclick="_sfClear('param-search')" title="Clear search" aria-label="Clear search">✕</button><button type="button" class="ing-search-info" aria-label="Search and filter help" data-help="<strong>Search &amp; filter</strong><div style='margin-top:4px'>Filter by name / category / unit / method / spec, or write a query.</div><div style='margin-top:8px'><b>Try:</b></div><div>• category == 'Optical &amp; color'</div><div>• pH OR Viscosity</div><div>• type == 'scalar' AND usage &gt; 0</div><div style='margin-top:8px;opacity:.8'>Fields: name, category, type, unit, method, spec, usage, version. Operators: &gt; &lt; &gt;= &lt;= == != AND OR NOT contains</div>" onmouseenter="_ingSearchInfoEnter(this)" onmouseleave="_ingSearchInfoHide()" onclick="_ingSearchInfoToggle(this)"><span class="fl-info" aria-hidden="true" style="width:15px;height:15px"></span></button></span>
          <button class="btn btn-secondary btn-sm${_paramFavOnly ? ' btn-active' : ''}" onclick="toggleParamFavOnly()" title="Show only favorited methods">${_paramFavOnly ? '★' : '☆'} Favorites</button>
          ${_paramViewToggleHtml()}
          <button id="param-filter-toggle" class="btn btn-secondary btn-sm ing-filter-btn" onclick="toggleParamFilterRow()" title="Filter by category / status" aria-label="Filter">${ICON.funnel}${_paramActiveFilterCount() ? ` <span class="ing-filter-badge">${_paramActiveFilterCount()}</span>` : ''}</button>
          ${_paramToolbar}
        </div>
      </div>
      <div id="param-search-status" style="display:none"></div>
      <div id="param-bulk-bar-wrap" style="display:${_paramViewMode === 'table' ? '' : 'none'}">${_bulkBarHtml('param-tbody','bulkDeleteParameters()', '<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="paramBulkCompare()" title="Compare the selected test methods side by side (definition + SOP, differences highlighted)">⊞ Compare</button>')}</div>
      <div id="param-cards-bulk-bar-wrap" style="display:${_paramViewMode === 'cards' ? '' : 'none'}">${_bulkBarHtml('param-cards-region','bulkDeleteParameters()', '<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="paramBulkCompare()" title="Compare the selected test methods side by side (definition + SOP, differences highlighted)">⊞ Compare</button>')}</div>
      <div id="param-table-region" style="display:${_paramViewMode === 'table' ? '' : 'none'}">
        <div class="table-wrap">
          <table id="param-table">
            <thead><tr>
              ${bulkCheckboxTh('param-tbody')}
              ${thSort('parameters','uid','ID')}
              ${thSort('parameters','name','Name')}
              ${thSort('parameters','category','Category')}
              ${thSort('parameters','type','Type')}
              ${thSort('parameters','defaultUnit','Default Unit')}
              ${thSort('parameters','defaultMethod','Default Method')}
              ${thSort('parameters','spec','Spec')}
              ${thSort('parameters','version','Version')}
              ${thSort('parameters','usage','Usage')}
              <th data-col="actions" style="text-align:right">Actions</th>
            </tr></thead>
            <tbody id="param-tbody">
              ${renderParameterRows(_list)}
            </tbody>
          </table>
        </div>
      </div>
      <div id="param-cards-region" style="display:${_paramViewMode === 'cards' ? '' : 'none'};padding:14px calc(var(--fl-pad, 24px) - 6px)">
        ${_paramViewMode === 'cards' ? _renderParamCardsHtml(_list) : ''}
      </div>
    </div>
  `));
  const searchInput = document.getElementById('param-search');
  if (searchInput && _paramSearchQuery) searchInput.value = _paramSearchQuery;
  if (_paramViewMode === 'table') requestAnimationFrame(() => { applyColConfig('param-table', 'parameters'); _stripeParamRows(); });
}

// Page title carries the count: "Test Methods (N)" / "(X of Y)" when filtered.
function _updateParamHeaderCount(total) {
  const el = document.getElementById('page-title');
  if (!el) return;
  const filtering = _paramSearchQuery || _paramShowRetired || _paramFavOnly || _paramCategoryFilter.size;
  const shown = filtering ? _filterParamList(db.parameters || []).length : total;
  el.textContent = filtering ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.text.assigned.cdc535aa75", { defaultValue: "Test Methods ({{p0}} of {{p1}})", p0: shown, p1: total }) : (`Test Methods (${shown} of ${total})`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.text.assigned.5925212441", { defaultValue: "Test Methods ({{p0}})", p0: total }) : (`Test Methods (${total})`));
}

// Zebra-band the visible data rows (skips the empty-state row). Re-run after
// every render / filter since which rows are visible changes. Mirrors
// _stripeTmplRows — the .row-band background comes from the shared list CSS.
function _stripeParamRows() { flStripeRows('#param-table tbody'); }

// Cards-view renderer — one card per Test Method. Name + fav star always
// shown; the rest gate on the 'parameters-cards' field picker. Click opens
// the detail page; kebab offers Edit / Duplicate / Delete.
function _renderParamCardsHtml(list) {
  const sorted = sortData(list, 'parameters', (p, col) => {
    if (col === 'type')    return _PARAM_TYPE_LABELS[p.type] || p.type || '';
    if (col === 'spec')    return _paramSpecText(p);
    if (col === 'version') return p.version || 0;
    if (col === 'usage')   { return _paramUsageSummary(_paramUsage(p)).sortKey; }
    return p[col] ?? '';
  });
  if (!sorted.length) {
    return `<div style="text-align:center;padding:32px;color:var(--text-muted);font-size:13px">No test methods ${_paramSearchQuery ? 'match the current search' : 'yet. Click "+ Method" to create one'}.</div>`;
  }
  const hidden = flColHidden('parameters-cards');
  const show = k => !hidden.has(k);
  return `<div class="ing-card-grid">${sorted.map(p => {
    const u = _paramUsage(p);
    const { total: usageN, bits: usageBits } = _paramUsageSummary(u);
    const spec = _paramSpecText(p);
    const safeName = escJsAttr(p.name || '');
    const chips = [];
    // The type leads in its colour (14b); unit and spec follow as plain chips.
    const typePill = show('type') ? flMeasTypePill(p.type) : '';
    if (show('defaultUnit') && p.defaultUnit) chips.push(esc(p.defaultUnit));
    if (show('spec') && spec) chips.push(`<span style="font-family:ui-monospace,Menlo,monospace">${esc(spec)}</span>`);
    return `<div class="ing-card" data-row-id="${p.id}" onclick="navigate('parameter-detail','${p.id}')">
      <label class="card-select" onclick="event.stopPropagation()" title="Select for compare or delete">
        <input type="checkbox" class="bulk-row-cb" value="${p.id}" onclick="event.stopPropagation()" onchange="bulkCbChange('param-cards-region')">
      </label>
      <div class="card-kebab-wrap" onclick="event.stopPropagation()">
        <button class="card-kebab" onclick="event.stopPropagation();_toggleCardKebab(this)" title="More actions" aria-label="More actions">⋮</button>
        <div class="card-kebab-menu">
          <button onclick="event.stopPropagation();_closeCardKebab(this);navigate('parameter-detail','${p.id}')">${ICON.open} Open</button>
          <button onclick="event.stopPropagation();_closeCardKebab(this);openParameterModal('${p.id}')">${ICON.edit} Edit</button>
          <button onclick="event.stopPropagation();_closeCardKebab(this);duplicateParameterUI('${p.id}')">${ICON.dup || '⎘'} Duplicate</button>
          ${typeof flCopyMenuItemHtml === 'function' ? flCopyMenuItemHtml('parameter', p.id) : ''}
          <button class="danger" onclick="event.stopPropagation();_closeCardKebab(this);confirmDeleteParameter('${p.id}','${safeName}',event)">✕ Delete</button>
        </div>
      </div>
      <div class="ing-card-body" style="padding:12px">
        ${coverThumbMini(p)}
        <div class="fl-card-name" style="font-weight:600;font-size:14px;line-height:1.25;color:var(--text);word-break:break-word;padding-right:22px" data-tip-cropped data-tip="${esc(p.name || '')}"><span onclick="event.stopPropagation()" style="margin-right:4px">${favStarHtml('parameter', p.id)}</span>${esc(p.name || '—')}${p.retired ? ` <span class="badge" style="background:var(--dk-raised, #f1f5f9);color:var(--dk-faint, #94a3b8);font-size:10px">retired</span>` : ''}</div>
        ${show('uid') && p.uid ? `<div style="font-family:monospace;font-size:11px;color:var(--text-muted);margin-top:4px">${esc(p.uid)}${show('version') ? ' · v' + esc(String(p.version || 1)) : ''}</div>` : ''}
        ${(typePill || chips.length) ? `<div style="margin-top:8px;font-size:11.5px;color:var(--dk-text-3, #475569)">${typePill ? `<span style="display:inline-block;margin:0 6px 4px 0">${typePill}</span>` : ''}${chips.map(c => `<span style="display:inline-block;background:var(--dk-raised, #f1f5f9);border-radius:9999px;padding:2px 8px;white-space:nowrap;margin:0 6px 4px 0">${c}</span>`).join('')}</div>` : ''}
        ${show('defaultMethod') && p.defaultMethod ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:6px">${esc(p.defaultMethod)}</div>` : ''}
        ${show('usage') ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:6px">${esc(usageBits.join(' · '))}</div>` : ''}
        <div style="clear:both"></div>
        <div class="card-select-gutter" aria-hidden="true"></div>
      </div>
    </div>`;
  }).join('')}</div>`;
}

function _filterParamList(list) {
  if (!_paramShowRetired) list = list.filter(p => !p.retired);
  if (_paramFavOnly && typeof isFavorite === 'function') list = list.filter(p => isFavorite('parameter', p.id));
  if (_paramCategoryFilter.size) list = list.filter(p => _paramCategoryFilter.has((p.category || '').trim()));
  const rawQ = (_paramSearchQuery || '').trim();
  if (!rawQ) { if (typeof _renderSmartStatusInto === 'function') _renderSmartStatusInto('param-search-status', { isSmart: false }); return list; }
  // Smart-query path via the shared engine — makes the query support the
  // search box already advertises (type == 'scalar', usage > 0, uid in [...]).
  // Falls back to plain substring when the input isn't a structured expression.
  const smart = (typeof runSmartFilter === 'function')
    ? runSmartFilter(rawQ, list, _smartParameterView, _smartParameterVocab)
    : { filtered: list, isSmart: false };
  if (typeof _renderSmartStatusInto === 'function') _renderSmartStatusInto('param-search-status', smart);
  if (smart.isSmart) return smart.filtered;
  const q = rawQ.toLowerCase();
  return list.filter(p => {
    const fields = [p.name, p.analyte, p.category, _PARAM_TYPE_LABELS[p.type] || p.type, _PARAM_TYPE_OLD_WORDS[p.type || 'scalar'] || '', p.defaultUnit, p.defaultMethod, _paramSpecText(p), p.equipment, p.notes, p.uid]
      .filter(Boolean).join(' ').toLowerCase();
    return fields.includes(q);
  });
}

// Category filter chips — now rendered inside the Filter modal (not a
// standalone row). Returns just the chip buttons; the modal's .ing-filter-chips
// wrapper handles layout. Hides categories with zero records.
function _paramCategoryChipsHtml(allParams) {
  const counts = new Map();
  (allParams || []).forEach(p => {
    if (!_paramShowRetired && p.retired) return; // mirror list visibility
    const c = (p.category || '').trim();
    if (!c) return;
    counts.set(c, (counts.get(c) || 0) + 1);
  });
  const canonical = _PARAM_CATEGORIES.filter(c => counts.has(c));
  const customs = [...counts.keys()].filter(c => !_PARAM_CATEGORIES.includes(c)).sort();
  const ordered = [...canonical, ...customs];
  if (!ordered.length) return `<span style="color:var(--dk-faint, #94a3b8);font-size:12px;font-style:italic">none</span>`;
  // Multi-select: empty set = all, so no "All" pill — chips toggle, Clear all resets.
  return ordered.map(c => {
    const on = _paramCategoryFilter.has(c);
    const safe = escJsAttr(c);
    return `<button class="ing-filter-chip${on ? ' on' : ''}" onclick="_paramSetCategoryFilter('${safe}')">${esc(`${c} (${counts.get(c)})`)}</button>`;
  }).join('');
}

// ---- Filter modal (Category + Status) — mirrors the Test Panels filter. ----
function _paramActiveFilterCount() {
  return _paramCategoryFilter.size + (_paramShowRetired ? 1 : 0);
}
function _paramFilterBodyHtml() {
  const all = db.parameters || [];
  return `<div class="ing-filter-row">
    <div class="ing-filter-group"><span class="ing-filter-label">Category</span><div class="ing-filter-chips">${_paramCategoryChipsHtml(all)}</div></div>
    <div class="ing-filter-group"><span class="ing-filter-label" title="Methods marked retired are hidden by default">Status</span><div class="ing-filter-chips"><button class="ing-filter-chip${_paramShowRetired ? ' on' : ''}" onclick="toggleParamShowRetired(${!_paramShowRetired})">Include retired</button></div></div>
    <div class="ing-filter-group" style="margin-left:auto"><button class="btn btn-secondary btn-sm" onclick="clearParamFilters()">× Clear all</button></div>
  </div>`;
}
function toggleParamFilterRow() {
  if (document.getElementById('param-filter-overlay')) { closeParamFilterOverlay(); return; }
  flOpenFilterModal('param-filter-overlay', 'param-filter-body', 'Filter test methods', _paramFilterBodyHtml(), () => _updateParamFilterBadge(false));
  _updateParamFilterBadge(true);
}
function closeParamFilterOverlay() { flCloseFilterModal('param-filter-overlay', () => _updateParamFilterBadge(false)); }
// Re-render the modal body (chip on-states + counts) and refresh the toolbar badge.
function _refreshParamFilterUI() {
  const body = document.getElementById('param-filter-body');
  if (body) body.innerHTML = _paramFilterBodyHtml();
  _updateParamFilterBadge(!!document.getElementById('param-filter-overlay'));
}
function _updateParamFilterBadge(open) {
  const btn = document.getElementById('param-filter-toggle');
  if (btn) _applyFilterToggleVisualState(btn, open, _paramActiveFilterCount(), true);
}
function clearParamFilters() {
  _paramCategoryFilter.clear();
  _paramShowRetired = false;
  const search = document.getElementById('param-search');
  if (search) search.value = '';
  _paramSearchQuery = '';
  filterParameters();
  _refreshParamFilterUI();
}

function _paramSetCategoryFilter(cat) {
  if (!cat) return;
  if (_paramCategoryFilter.has(cat)) _paramCategoryFilter.delete(cat);
  else _paramCategoryFilter.add(cat);
  filterParameters();
  _refreshParamFilterUI();
}

function renderParameterRows(list) {
  const sorted = sortData(list, 'parameters', (p, col) => {
    if (col === 'type')    return _PARAM_TYPE_LABELS[p.type] || p.type || '';
    if (col === 'spec')    return _paramSpecText(p);
    if (col === 'version') return p.version || 0;
    if (col === 'usage')   { return _paramUsageSummary(_paramUsage(p)).sortKey; }
    return p[col] ?? '';
  });
  if (!sorted.length) {
    return `<tr class="empty-row"><td colspan="11">No test methods ${(_paramSearchQuery || _paramCategoryFilter.size) ? 'match the current filter' : 'yet. Click "+ Method" — or "Examples" to import curated starters — or just save a parameter on a Test Panel and it lands here automatically'}.</td></tr>`;
  }
  return sorted.map(p => {
    const u = _paramUsage(p);
    const { total: usageN, bits: usageBits } = _paramUsageSummary(u);
    const spec = _paramSpecText(p);
    const safeName = escJsAttr(p.name || '');
    return `<tr data-row-id="${p.id}">
      ${bulkCheckboxTd(p.id, 'param-tbody')}
      <td data-col="uid">${typeof uidNavBadge === 'function' ? uidNavBadge(p.uid, 'parameter-detail', p.id) : esc(p.uid || '')}</td>
      <td data-col="name"><span onclick="event.stopPropagation()" style="margin-right:5px">${favStarHtml('parameter', p.id)}</span><a style="color:var(--primary);cursor:pointer;font-weight:600" onclick="navigate('parameter-detail','${p.id}')">${esc(p.name || '—')}</a>${p.retired ? ` <span class="badge" data-export-skip style="background:var(--dk-raised, #f1f5f9);color:var(--dk-faint, #94a3b8);font-size:10px">retired</span>` : ''}</td>
      <td data-col="category" style="font-size:12.5px">${p.category ? `<span class="badge badge-blue fl-val" style="font-size:10.5px">${esc(p.category)}</span>` : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'}</td>
      <td data-col="type">${flMeasTypePill(p.type)}</td>
      <td data-col="defaultUnit" style="font-size:12.5px">${esc(p.defaultUnit || '') || '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'}</td>
      <td data-col="defaultMethod" style="font-size:12.5px">${esc(p.defaultMethod || '') || '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'}</td>
      <td data-col="spec" style="font-size:12px;font-family:ui-monospace,Menlo,monospace;color:${spec ? 'var(--text)' : 'var(--dk-faint, #cbd5e1)'}">${spec ? esc(spec) : '—'}</td>
      <td data-col="version" style="font-size:12.5px;color:var(--text-muted)">v${esc(String(p.version || 1))}</td>
      <td data-col="usage" style="font-size:12px;color:var(--text-muted)">${usageN ? esc(usageBits.join(' · ')) : `<span style="color:var(--dk-faint, #cbd5e1)">${esc(usageBits.join(' · '))}</span>`}</td>
      <td data-col="actions" style="white-space:nowrap;text-align:right">${rowActionKebabHtml([
        { label: 'Edit', icon: ICON.edit, onclick: `openParameterModal('${p.id}')` },
        { label: 'Duplicate', icon: (ICON.dup || '⎘'), onclick: `duplicateParameterUI('${p.id}')` },
        { label: 'Delete', icon: '<span class="fl-cross" aria-hidden="true"></span>', danger: true, onclick: `confirmDeleteParameter('${p.id}','${safeName}',event)` },
      ])}</td>
    </tr>`;
  }).join('');
}

function filterParameters() {
  _paramSearchQuery = (document.getElementById('param-search')?.value || '');
  const list = _filterParamList(db.parameters || []);
  if (_paramViewMode === 'cards') {
    const region = document.getElementById('param-cards-region');
    if (region) region.innerHTML = _renderParamCardsHtml(list);
  } else {
    const tbody = document.getElementById('param-tbody');
    if (tbody) { tbody.innerHTML = renderParameterRows(list); _stripeParamRows(); }
  }
  _updateParamHeaderCount((db.parameters || []).length);
  if (typeof _bulkUpdateBar === 'function') _bulkUpdateBar(_paramBulkRegion());
}

// The bulk-select container currently in view. Both the table (#param-tbody)
// and the card grid (#param-cards-region) hold .bulk-row-cb checkboxes; the
// bulk machinery is container-agnostic, so we just read whichever is showing.
function _paramBulkRegion() { return _paramViewMode === 'cards' ? 'param-cards-region' : 'param-tbody'; }

function bulkDeleteParameters(_confirmed) {
  const region = _paramBulkRegion();
  const ids = getBulkSelected(region);
  if (!ids.length) return;
  if (!_confirmed) {
    confirmDataAction({
      title: `Delete ${ids.length} test method${ids.length !== 1 ? 's' : ''}?`,
      message: `${(ids.length === 1 ? 'You can recover this in Trash.' : 'You can recover these in Trash.')}${(() => {
        const inUse = ids.filter(id => _paramDeleteImpact([id]).inUse).length;
        return _paramDeleteImpactTail(_paramDeleteImpact(ids), ids.length === 1,
          ids.length === 1 ? 'In use:' : `${inUse} of the ${ids.length} are in use:`);
      })()}`,
      confirmLabel: ids.length > 1 ? `Delete ${ids.length}` : 'Delete', danger: true,
      onConfirm: () => bulkDeleteParameters(true),
    });
    return;
  }
  ids.forEach(id => deleteParameter(id));
  flKeepScroll(renderParameters);
}

// ---- Compare selected Test Methods (multi-select → field matrix) -------------
// A simple side-by-side: rows = definition + SOP fields, columns = the selected
// methods, cells that differ from the first column highlighted. The point is
// curation — putting two near-duplicate methods next to each other to see they
// disagree on spec, unit, or equipment, then harmonizing.
const _PM_COMPARE_MAX = 8;   // beyond this the matrix stops being legible
let _pmCompareDiffOnly = false;
let _pmCompareMethods = [];
let _pmCompareNote = '';

function paramBulkCompare(idsArg) {
  // idsArg lets a caller (e.g. the AI assistant) seed the comparison directly;
  // otherwise read the current multi-select.
  const ids = (Array.isArray(idsArg) && idsArg.length) ? idsArg
    : ((typeof getBulkSelected === 'function') ? getBulkSelected(_paramBulkRegion()) : []);
  let methods = ids.map(id => getParameter(id)).filter(Boolean);
  if (methods.length < 2) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.message.toast.c7409fc578", { defaultValue: "Select at least 2 test methods to compare." }) : ('Select at least 2 test methods to compare.'))); return; }
  _pmCompareNote = '';
  if (methods.length > _PM_COMPARE_MAX) { _pmCompareNote = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.ui.var.9a995df378", { defaultValue: "Showing the first {{p0}} of {{p1}} selected.", p0: _PM_COMPARE_MAX, p1: methods.length }) : (`Showing the first ${_PM_COMPARE_MAX} of ${methods.length} selected.`)); methods = methods.slice(0, _PM_COMPARE_MAX); }
  _pmCompareMethods = methods;
  _pmCompareDiffOnly = false;
  _pmRenderCompareOverlay();
}

// Field matrix as sections of { label, vals[], raw[] }. `raw` (trimmed) drives
// diff detection; `vals` is what's shown (— for empty).
function _pmCompareSections(methods) {
  const specOf = p => (typeof _paramSpecText === 'function') ? (_paramSpecText(p) || '') : (p.specRaw || '');
  const typeOf = p => (typeof _PARAM_TYPE_LABELS !== 'undefined' && _PARAM_TYPE_LABELS[p.type]) || p.type || 'scalar';
  const row = (label, fn) => {
    const raw = methods.map(p => { const v = fn(p); return String(v == null ? '' : v).trim(); });
    return { label, raw, vals: raw.map(v => v === '' ? '—' : v) };
  };
  return [
    { title: 'Definition', rows: [
      row('Analyte', p => p.analyte),
      row('Category', p => p.category),
      row('Measurement type', typeOf),
      row('Default unit', p => p.defaultUnit),
      row('Default method', p => p.defaultMethod),
      row('Acceptance spec', specOf),
      row('Decimals', p => p.decimals != null ? String(p.decimals) : 'auto'),
      row('Version', p => 'v' + (p.version || 1)),
      row('Approved by', p => p.approvedBy),
      row('Status', p => p.retired ? 'Retired' : 'Active'),
    ] },
    { title: 'Method & training', rows: [
      row('Procedure / SOP', p => p.sopText),
      row('Sample preparation', p => p.samplePrep),
      row('Equipment / instruments', p => p.equipment),
      row('Calculation / formula', p => p.calcFormula),
      row('Notes', p => p.notes),
    ] },
  ];
}

function _pmRenderCompareOverlay() {
  const methods = _pmCompareMethods;
  if (!methods || methods.length < 2) return;
  const sections = _pmCompareSections(methods);
  const isDiff = r => r.raw.some(v => v !== r.raw[0]);
  const nDiff = sections.reduce((a, s) => a + s.rows.filter(isDiff).length, 0);

  if (typeof flCompareSetSpec === 'function') {
    flCompareSetSpec({
      kind: 'methods', title: 'Compare Test Methods', filename: 'test-method-comparison',
      diffOnly: _pmCompareDiffOnly,
      columns: methods.map(p => ({ name: p.name || '', uid: p.uid || '' })),
      sections: sections.map(sec => ({ title: sec.title,
        rows: sec.rows.filter(r => !_pmCompareDiffOnly || isDiff(r)).map(r => ({ label: r.label, vals: r.vals })) }))
        .filter(sec => sec.rows.length),
    });
  }

  const prev = document.getElementById('pm-compare-overlay');
  if (prev) prev.remove();
  const ov = document.createElement('div');
  ov.id = 'pm-compare-overlay';
  ov.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(15,23,42,0.55);display:flex;flex-direction:column';
  ov.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.html.template.670368e401", { defaultValue: "<div style=\"display:flex;align-items:center;gap:12px;padding:11px 16px;background:#0f172a;color:#fff;flex-shrink:0\"> <span style=\"font-weight:600;font-size:13.5px\">Compare Test Methods ({{p0}})</span> <label style=\"display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--dk-dim, #cbd5e1);cursor:pointer;user-select:none\"> <input type=\"checkbox\" id=\"pm-compare-diffonly\" {{p1}} onchange=\"_pmCompareDiffOnly=this.checked;_pmRenderCompareOverlay()\" style=\"width:14px;height:14px\"> Differences only{{p2}} </label> {{p3}} <span style=\"flex:1\"></span> {{p4}} <button class=\"btn btn-secondary btn-sm\" id=\"pm-compare-close\">✕ Close</button> </div> <div style=\"flex:1;min-height:0;padding:16px;overflow:hidden;display:flex;justify-content:center\"> <div style=\"background:var(--dk-surface, #fff);border-radius:8px;box-shadow:0 6px 30px rgba(0,0,0,0.3);max-width:100%;max-height:100%;align-self:flex-start;overflow:auto\"> {{p5}} </div> </div>", p0: methods.length, p1: _pmCompareDiffOnly ? 'checked' : '', p2: nDiff ? ` <span style="color:#93c5fd">(${nDiff})</span>` : '', p3: _pmCompareNote ? `<span style="font-size:11.5px;color:#93c5fd">${esc(_pmCompareNote)}</span>` : '', p4: typeof flCompareExportMenuHtml === 'function' ? flCompareExportMenuHtml() : '', p5: flCompareMatrixHtml({ cols: methods.map(p => ({ name: p.name, uid: p.uid })), sections, diffOnly: _pmCompareDiffOnly, emptyText: 'No differences — every field matches across the selected methods.' }) }) : (`
    <div style="display:flex;align-items:center;gap:12px;padding:11px 16px;background:#0f172a;color:#fff;flex-shrink:0">
      <span style="font-weight:600;font-size:13.5px">Compare Test Methods (${methods.length})</span>
      <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--dk-dim, #cbd5e1);cursor:pointer;user-select:none">
        <input type="checkbox" id="pm-compare-diffonly" ${_pmCompareDiffOnly ? 'checked' : ''} onchange="_pmCompareDiffOnly=this.checked;_pmRenderCompareOverlay()" style="width:14px;height:14px">
        Differences only${nDiff ? ` <span style="color:#93c5fd">(${nDiff})</span>` : ''}
      </label>
      ${_pmCompareNote ? `<span style="font-size:11.5px;color:#93c5fd">${esc(_pmCompareNote)}</span>` : ''}
      <span style="flex:1"></span>
      ${typeof flCompareExportMenuHtml === 'function' ? flCompareExportMenuHtml() : ''}
      <button class="btn btn-secondary btn-sm" id="pm-compare-close">✕ Close</button>
    </div>
    <div style="flex:1;min-height:0;padding:16px;overflow:hidden;display:flex;justify-content:center">
      <div style="background:var(--dk-surface, #fff);border-radius:8px;box-shadow:0 6px 30px rgba(0,0,0,0.3);max-width:100%;max-height:100%;align-self:flex-start;overflow:auto">
        ${flCompareMatrixHtml({ cols: methods.map(p => ({ name: p.name, uid: p.uid })), sections, diffOnly: _pmCompareDiffOnly, emptyText: 'No differences — every field matches across the selected methods.' })}
      </div>
    </div>`));
  document.body.appendChild(ov);
  const close = () => { if (typeof flCompareCloseMenus === 'function') flCompareCloseMenus(); ov.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  ov.querySelector('#pm-compare-close').onclick = close;
  ov.addEventListener('click', e => { if (e.target === ov) close(); });
}

function toggleParamShowRetired(on) {
  _paramShowRetired = !!on;
  filterParameters();
  _refreshParamFilterUI();
}

function duplicateParameterUI(id) {
  const copy = duplicateParameter(id);
  if (!copy) return;
  renderParameters();
  requestAnimationFrame(() => {
    const row = document.querySelector(`#param-tbody [data-row-id="${copy.id}"]`);
    if (!row) return;
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (typeof flPaintRowFlash === 'function') flPaintRowFlash(row, FL_RETURN_FLASH, 'background-color 0.6s', 2500);
  });
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.message.toast.1aff254f89", { defaultValue: "Duplicated → \"{{p0}}\".", p0: copy.name }) : (`Duplicated → "${copy.name}".`)));
}

// Derive the property/analyte from a method name: the text before the first
// condition delimiter — "(", "[", or ",". Conservative on purpose: it nails the
// dominant "Property (conditions)" style ("Viscosity (Brookfield 20rpm)" →
// "Viscosity") and leaves delimiter-less names ("Gloss 60°", "pH") intact for
// the user to trim. Never tries to be clever with dashes/units.
function _pmDeriveAnalyte(name) {
  const s = String(name || '').trim();
  const m = s.match(/^[^,(\[]+/);
  return (m ? m[0] : s).trim();
}
// Name changed: keep the analyte in sync ONLY while it's still auto (untouched).
function _pmSyncAnalyte() {
  const nameEl = document.getElementById('pm-name');
  const anaEl = document.getElementById('pm-analyte');
  if (!nameEl || !anaEl || anaEl.dataset.auto !== '1') return;   // user took over → leave it
  anaEl.value = _pmDeriveAnalyte(nameEl.value);
}
// User edited the analyte: stop auto-deriving — unless they cleared it, in which
// case resume tracking the name.
function _pmAnalyteTouched(inp) {
  inp.dataset.auto = inp.value.trim() ? '' : '1';
}

// Test Method modal (build 32n): the SOP section folds away unless one of its
// fields already holds text (Equipment moved up to the main section: test
// reports inherit their instrument from it).
function _pmSopOpen(p) {
  return !!(p && [p.sopText, p.samplePrep, p.calcFormula, p.notes].some(x => (x || '').trim()));
}

function openParameterModal(id, prefill) {
  // prefill (dogfooding 26 Nov: a parameter typed on a report stayed black text): a NEW method starts with the report
  // row's name, unit and spec ({ name, unit, spec }), and after() redraws the page that asked instead of opening the list.
  const p = id ? getParameter(id) : null;
  const pre = !p && prefill && typeof prefill === 'object' ? prefill : null;
  const type = p?.type || 'scalar';
  const specStr = _paramSpecText(p) || (pre && pre.spec) || '';
  const typeOpts = Object.entries(_PARAM_TYPE_LABELS)
    .map(([k, lbl]) => `<option value="${k}" ${type === k ? 'selected' : ''}>${lbl}</option>`).join('');
  // Analyte suggestions — distinct existing analyte values, so methods of the
  // same property converge on one spelling (Viscosity, not Viscocity).
  const analyteOpts = [...new Set((db.parameters || []).map(x => (x.analyte || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b)).map(a => `<option value="${esc(a)}"></option>`).join('');
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.dialog.modal.7b5857ec05", { defaultValue: "{{p0}} Test Method", p0: p ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.dialog.modal.14b2372211", { defaultValue: "Edit" }) : ('Edit')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.dialog.modal.9c850f3171", { defaultValue: "New" }) : ('New')) }) : (`${p ? 'Edit' : 'New'} Test Method`)), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.dialog.modal.7642441e0c", { defaultValue: "{{p0}} <div class=\"form-grid\"> {{p1}} <div class=\"form-group span-2\"> <label>Method / Parameter Name *</label> <input id=\"pm-name\" list=\"tmpl-param-suggestions\" value=\"{{p2}}\" placeholder=\"e.g. Viscosity (Brookfield, 20 RPM)\" oninput=\"_pmSyncAnalyte()\" required /> </div> <div class=\"form-group span-2 pm-sec\">Result</div> <div class=\"form-group\"> <label>Measurement Type <span style=\"color:var(--text-muted);font-weight:400;text-transform:none;letter-spacing:0\">(decides the fields below)</span></label> <select id=\"pm-type\" onchange=\"_pmUpdateSpecPlaceholder(this)\">{{p3}}</select> <div id=\"pm-type-hint\" style=\"font-size:11px;color:var(--text-muted);margin-top:3px;line-height:1.4\"><span>{{p4}}</span> <a onclick=\"_pmToggleTypeGuide()\" style=\"color:var(--primary);cursor:pointer;white-space:nowrap\">Which type?</a></div> </div> <div class=\"form-group span-2\" id=\"pm-type-guide\" style=\"display:none;background:var(--surface-subtle);border:1px solid var(--border);border-radius:8px;padding:10px 12px\">{{p5}}</div> <div class=\"form-group\" id=\"pm-unit-wrap\" style=\"{{p6}}\"> <label>Default Unit</label> <input id=\"pm-unit\" list=\"tmpl-unit-suggestions\" value=\"{{p7}}\" placeholder=\"cP\" /> </div> <div class=\"form-group\" id=\"pm-scale-wrap\" style=\"{{p8}}\"> <label>Grading scale</label> <select id=\"pm-scale\" onchange=\"_pmScaleChanged()\">{{p9}}</select> <div style=\"font-size:11px;color:var(--text-muted);margin-top:3px\">Pick one to see its grades, worst → best, or <strong>Custom scale…</strong> to type your own. A spec like <code>&gt;=4B</code> passes that grade or better.</div> </div> <div class=\"form-group span-2\" id=\"pm-scale-detail\" style=\"{{p10}}\">{{p11}}</div> <div class=\"form-group\"> <label>Spec <span style=\"color:var(--text-muted);font-weight:400\">(acceptance)</span></label> <input id=\"pm-spec\" value=\"{{p12}}\" oninput=\"_pmSpecInput()\" placeholder=\"90..110 · >=8 · =pass\" data-tip=\"Inherited by every panel and measurement that doesn't set its own. Blank = no spec.\" style=\"font-family:ui-monospace,Menlo,monospace\" /> <div id=\"pm-spec-read\" style=\"font-size:11.5px;margin-top:3px;min-height:15px\">{{p13}}</div> {{p14}} </div> <div class=\"form-group\" id=\"pm-dec-wrap\" style=\"{{p15}}\"> <label>Decimals <span style=\"color:var(--text-muted);font-weight:400\">(display)</span></label> <input id=\"pm-decimals\" type=\"number\" min=\"0\" max=\"6\" step=\"1\" value=\"{{p16}}\" placeholder=\"auto\" /> </div> <div class=\"form-group span-2 pm-sec\">How it’s run</div> <div class=\"form-group\"> <label>Default Method / Standard</label> <input id=\"pm-method\" list=\"pm-method-list\" value=\"{{p17}}\" placeholder=\"ASTM D2196\" autocomplete=\"off\" />{{p18}} </div> <div class=\"form-group\"> <label>Equipment / Instruments</label> <div style=\"display:flex;gap:6px;align-items:stretch\"> <div style=\"flex:1;min-width:0\"> {{p19}} </div> <button type=\"button\" class=\"eq-pick-trigger btn btn-secondary\" style=\"white-space:nowrap;flex-shrink:0\" onclick=\"eqOpenSingleEquipmentPicker(this,'pm-equipment')\" title=\"Pick from your Equipment library (search, categories, recents), fills + links the record; add settings after (spindle, RPM…)\"><span class=\"fl-gear\" aria-hidden=\"true\"></span> Library</button> </div> <div style=\"font-size:11px;color:var(--text-muted);margin-top:4px\"><strong>Library</strong> links a record; a new name joins Equipment on save.</div> </div> <div class=\"form-group span-2 pm-sec\">Grouping &amp; approval</div> <div class=\"form-group\"> <label>Analyte / Property <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">(optional)</span></label> <input id=\"pm-analyte\" list=\"pm-analyte-suggestions\" value=\"{{p20}}\" placeholder=\"e.g. Viscosity\" {{p21}} oninput=\"_pmAnalyteTouched(this)\" /> <datalist id=\"pm-analyte-suggestions\">{{p22}}</datalist> <div style=\"font-size:11px;color:var(--text-muted);margin-top:3px\">Methods sharing it group and trend together (Viscosity at 20 and 50 RPM).</div> </div> <div class=\"form-group\"> <label>Category</label> {{p23}} </div> <div class=\"form-group\"> <label>Version</label> <input id=\"pm-version\" type=\"number\" min=\"1\" step=\"1\" value=\"{{p24}}\" /> </div> <div class=\"form-group\"> <label>Approved By</label> <input id=\"pm-approvedby\" value=\"{{p25}}\" placeholder=\"QA lead / reviewer\" data-fl-person=\"parameters.approvedBy\" /> </div> {{p26}} </div> <hr class=\"section-divider\" /> {{p27}} <hr class=\"section-divider\" /> {{p28}}", p0: typeof _tmplDatalistsHtml === 'function' ? _tmplDatalistsHtml() : '', p1: uidFieldHtml('PARAM', db.parameters, p?.uid, { compact: true }), p2: esc(p?.name || pre?.name || ''), p3: typeOpts, p4: esc(flMeasTypeHint(type)), p5: flMeasTypeGuideHtml(), p6: ['ordinal', 'categorical'].includes(type) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.dialog.modal.c93924f76b", { defaultValue: "display:none" }) : ('display:none')) : '', p7: esc(p?.defaultUnit || pre?.unit || ''), p8: (p?.type || 'scalar') === 'ordinal' ? '' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.dialog.modal.c93924f76b", { defaultValue: "display:none" }) : ('display:none')), p9: typeof TEST_ORDINAL_SCALES !== 'undefined'
          ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.dialog.modal.0aed4f46f4", { defaultValue: "<option value=\"\">— none —</option>{{p0}}{{p1}}", p0: Object.entries(TEST_ORDINAL_SCALES).filter(([k]) => !k.startsWith('custom:')).map(([k, s]) => `<option value="${esc(k)}"${k === (p?.scaleKey || '') ? ' selected' : ''}>${esc(s.label)}</option>`).join(''), p1: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.dialog.modal.4a61319ac2", { defaultValue: "<option value=\"__custom\"{{p0}}>Custom scale…</option>", p0: (p && Array.isArray(p.customScale) && p.customScale.length) ? ' selected' : '' }) : (`<option value="__custom"${(p && Array.isArray(p.customScale) && p.customScale.length) ? ' selected' : ''}>Custom scale…</option>`)) }) : ('<option value="">— none —</option>'
            + Object.entries(TEST_ORDINAL_SCALES).filter(([k]) => !k.startsWith('custom:')).map(([k, s]) => `<option value="${esc(k)}"${k === (p?.scaleKey || '') ? ' selected' : ''}>${esc(s.label)}</option>`).join('')
            + `<option value="__custom"${(p && Array.isArray(p.customScale) && p.customScale.length) ? ' selected' : ''}>Custom scale…</option>`))
          : '', p10: (p?.type || 'scalar') === 'ordinal' ? '' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.dialog.modal.c93924f76b", { defaultValue: "display:none" }) : ('display:none')), p11: _pmScaleDetailHtml(p), p12: esc(specStr), p13: _pmSpecReadHtml(type, specStr, _pmScaleValuesFor(p)), p14: p && p.id && typeof scBorrowerNoteHtml === 'function' ? scBorrowerNoteHtml('method', p.id) : '', p15: ['ordinal', 'categorical'].includes(type) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.dialog.modal.c93924f76b", { defaultValue: "display:none" }) : ('display:none')) : '', p16: p && p.decimals != null ? Number(p.decimals) : '', p17: esc(p?.defaultMethod || ''), p18: methodDatalistHtml('pm-method-list'), p19: typeof equipmentPickerInputHtml === 'function'
              ? equipmentPickerInputHtml('pm-equipment', p?.equipment, p?.equipmentId, 'Brookfield DV2T, spindle S62, 20 RPM…', { noDatalist: true })
              : `<input id="pm-equipment" value="${esc(p?.equipment || '')}" placeholder="Brookfield DV2T, spindle S62, 20 RPM…" />`, p20: esc(p?.analyte || ''), p21: (p && p.analyte) ? '' : 'data-auto="1"', p22: analyteOpts, p23: otherSelectHtml('pm-category', _PARAM_CATEGORIES, p?.category || ''), p24: p?.version || 1, p25: esc(p?.approvedBy || ''), p26: p ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.dialog.modal.20758be4af", { defaultValue: "<div class=\"form-group span-2\"> <label style=\"display:flex;align-items:center;gap:6px;cursor:pointer\"><input id=\"pm-retired\" type=\"checkbox\" {{p0}} style=\"cursor:pointer;width:16px;height:16px;flex:0 0 auto;margin:0\" /> Retired <span style=\"color:var(--text-muted);font-weight:400\">(hidden from pickers)</span></label> </div>", p0: p.retired ? 'checked' : '' }) : (`<div class="form-group span-2">
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer"><input id="pm-retired" type="checkbox" ${p.retired ? 'checked' : ''} style="cursor:pointer;width:16px;height:16px;flex:0 0 auto;margin:0" /> Retired <span style="color:var(--text-muted);font-weight:400">(hidden from pickers)</span></label>
      </div>`)) : '', p27: flFoldHtml('pm-sop-fold', 'Method detail &amp; training (SOP)', 'Procedure · Sample prep · Calculation · Notes', _pmSopOpen(p), `
      <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:10px;line-height:1.5">These fields make the method trainable and auditable — they show on the method's detail page so a new technician can run the test the same way every time.</div>
      <div class="form-grid">
        <div class="form-group span-2">
          <label>Procedure / SOP</label>
          <textarea id="pm-sop" style="min-height:90px" placeholder="Step-by-step procedure: setup, conditioning, measurement, reading…">${esc(p?.sopText || '')}</textarea>
        </div>
        <div class="form-group span-2">
          <label>Sample Preparation</label>
          <textarea id="pm-prep" style="min-height:60px" placeholder="How to prepare / condition the specimen before measuring">${esc(p?.samplePrep || '')}</textarea>
        </div>
        <div class="form-group span-2">
          <label>Calculation / Formula</label>
          <textarea id="pm-calc" style="min-height:48px" placeholder="How the reported value is computed (if derived)">${esc(p?.calcFormula || '')}</textarea>
        </div>
        <div class="form-group span-2">
          <label>Notes</label>
          <textarea id="pm-notes" style="min-height:48px">${esc(p?.notes || '')}</textarea>
        </div>
      </div>`), p28: flFoldHtml('pm-cond-fold', 'Run conditions', 'Settings each run is measured under: heating rate, crosshead speed…', !!(p?.conditions || []).length,
      flCondEditorHtml('pm-cond-body', p?.conditions, 'The settings a valid run with this method is measured under (heating rate, which heat, crosshead speed); every measurement captures them. <span style="cursor:help;border-bottom:1px dotted currentColor" data-tip="A condition of the whole run (a storage arm) goes on the Test Panel. Leave empty if none.">Method or panel?</span>')) }) : (`
    ${typeof _tmplDatalistsHtml === 'function' ? _tmplDatalistsHtml() : ''}
    <div class="form-grid">
      ${uidFieldHtml('PARAM', db.parameters, p?.uid, { compact: true })}
      <div class="form-group span-2">
        <label>Method / Parameter Name *</label>
        <input id="pm-name" list="tmpl-param-suggestions" value="${esc(p?.name || pre?.name || '')}" placeholder="e.g. Viscosity (Brookfield, 20 RPM)" oninput="_pmSyncAnalyte()" required />
      </div>
      <div class="form-group span-2 pm-sec">Result</div>
      <div class="form-group">
        <label>Measurement Type <span style="color:var(--text-muted);font-weight:400;text-transform:none;letter-spacing:0">(decides the fields below)</span></label>
        <select id="pm-type" onchange="_pmUpdateSpecPlaceholder(this)">${typeOpts}</select>
        <div id="pm-type-hint" style="font-size:11px;color:var(--text-muted);margin-top:3px;line-height:1.4"><span>${esc(flMeasTypeHint(type))}</span> <a onclick="_pmToggleTypeGuide()" style="color:var(--primary);cursor:pointer;white-space:nowrap">Which type?</a></div>
      </div>
      <div class="form-group span-2" id="pm-type-guide" style="display:none;background:var(--surface-subtle);border:1px solid var(--border);border-radius:8px;padding:10px 12px">${flMeasTypeGuideHtml()}</div>
      <div class="form-group" id="pm-unit-wrap" style="${['ordinal', 'categorical'].includes(type) ? 'display:none' : ''}">
        <label>Default Unit</label>
        <input id="pm-unit" list="tmpl-unit-suggestions" value="${esc(p?.defaultUnit || pre?.unit || '')}" placeholder="cP" />
      </div>
      <div class="form-group" id="pm-scale-wrap" style="${(p?.type || 'scalar') === 'ordinal' ? '' : 'display:none'}">
        <label>Grading scale</label>
        <select id="pm-scale" onchange="_pmScaleChanged()">${typeof TEST_ORDINAL_SCALES !== 'undefined'
          ? '<option value="">— none —</option>'
            + Object.entries(TEST_ORDINAL_SCALES).filter(([k]) => !k.startsWith('custom:')).map(([k, s]) => `<option value="${esc(k)}"${k === (p?.scaleKey || '') ? ' selected' : ''}>${esc(s.label)}</option>`).join('')
            + `<option value="__custom"${(p && Array.isArray(p.customScale) && p.customScale.length) ? ' selected' : ''}>Custom scale…</option>`
          : ''}</select>
        <div style="font-size:11px;color:var(--text-muted);margin-top:3px">Pick one to see its grades, worst → best, or <strong>Custom scale…</strong> to type your own. A spec like <code>&gt;=4B</code> passes that grade or better.</div>
      </div>
      <div class="form-group span-2" id="pm-scale-detail" style="${(p?.type || 'scalar') === 'ordinal' ? '' : 'display:none'}">${_pmScaleDetailHtml(p)}</div>
      <div class="form-group">
        <label>Spec <span style="color:var(--text-muted);font-weight:400">(acceptance)</span></label>
        <input id="pm-spec" value="${esc(specStr)}" oninput="_pmSpecInput()" placeholder="90..110 · >=8 · =pass" data-tip="Inherited by every panel and measurement that doesn't set its own. Blank = no spec." style="font-family:ui-monospace,Menlo,monospace" />
        <div id="pm-spec-read" style="font-size:11.5px;margin-top:3px;min-height:15px">${_pmSpecReadHtml(type, specStr, _pmScaleValuesFor(p))}</div>
        ${p && p.id && typeof scBorrowerNoteHtml === 'function' ? scBorrowerNoteHtml('method', p.id) : ''}
      </div>
      <div class="form-group" id="pm-dec-wrap" style="${['ordinal', 'categorical'].includes(type) ? 'display:none' : ''}">
        <label>Decimals <span style="color:var(--text-muted);font-weight:400">(display)</span></label>
        <input id="pm-decimals" type="number" min="0" max="6" step="1" value="${p && p.decimals != null ? Number(p.decimals) : ''}" placeholder="auto" />
      </div>
      <div class="form-group span-2 pm-sec">How it’s run</div>
      <div class="form-group">
        <label>Default Method / Standard</label>
        <input id="pm-method" list="pm-method-list" value="${esc(p?.defaultMethod || '')}" placeholder="ASTM D2196" autocomplete="off" />${methodDatalistHtml('pm-method-list')}
      </div>
      <div class="form-group">
        <label>Equipment / Instruments</label>
        <div style="display:flex;gap:6px;align-items:stretch">
          <div style="flex:1;min-width:0">
            ${typeof equipmentPickerInputHtml === 'function'
              ? equipmentPickerInputHtml('pm-equipment', p?.equipment, p?.equipmentId, 'Brookfield DV2T, spindle S62, 20 RPM…', { noDatalist: true })
              : `<input id="pm-equipment" value="${esc(p?.equipment || '')}" placeholder="Brookfield DV2T, spindle S62, 20 RPM…" />`}
          </div>
          <button type="button" class="eq-pick-trigger btn btn-secondary" style="white-space:nowrap;flex-shrink:0" onclick="eqOpenSingleEquipmentPicker(this,'pm-equipment')" title="Pick from your Equipment library (search, categories, recents), fills + links the record; add settings after (spindle, RPM…)"><span class="fl-gear" aria-hidden="true"></span> Library</button>
        </div>
        <div style="font-size:11px;color:var(--text-muted);margin-top:4px"><strong>Library</strong> links a record; a new name joins Equipment on save.</div>
      </div>
      <div class="form-group span-2 pm-sec">Grouping &amp; approval</div>
      <div class="form-group">
        <label>Analyte / Property <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(optional)</span></label>
        <input id="pm-analyte" list="pm-analyte-suggestions" value="${esc(p?.analyte || '')}" placeholder="e.g. Viscosity" ${(p && p.analyte) ? '' : 'data-auto="1"'} oninput="_pmAnalyteTouched(this)" />
        <datalist id="pm-analyte-suggestions">${analyteOpts}</datalist>
        <div style="font-size:11px;color:var(--text-muted);margin-top:3px">Methods sharing it group and trend together (Viscosity at 20 and 50 RPM).</div>
      </div>
      <div class="form-group">
        <label>Category</label>
        ${otherSelectHtml('pm-category', _PARAM_CATEGORIES, p?.category || '')}
      </div>
      <div class="form-group">
        <label>Version</label>
        <input id="pm-version" type="number" min="1" step="1" value="${p?.version || 1}" />
      </div>
      <div class="form-group">
        <label>Approved By</label>
        <input id="pm-approvedby" value="${esc(p?.approvedBy || '')}" placeholder="QA lead / reviewer" data-fl-person="parameters.approvedBy" />
      </div>
      ${p ? `<div class="form-group span-2">
        <label style="display:flex;align-items:center;gap:6px;cursor:pointer"><input id="pm-retired" type="checkbox" ${p.retired ? 'checked' : ''} style="cursor:pointer;width:16px;height:16px;flex:0 0 auto;margin:0" /> Retired <span style="color:var(--text-muted);font-weight:400">(hidden from pickers)</span></label>
      </div>` : ''}
    </div>

    <hr class="section-divider" />
    ${flFoldHtml('pm-sop-fold', 'Method detail &amp; training (SOP)', 'Procedure · Sample prep · Calculation · Notes', _pmSopOpen(p), `
      <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:10px;line-height:1.5">These fields make the method trainable and auditable — they show on the method's detail page so a new technician can run the test the same way every time.</div>
      <div class="form-grid">
        <div class="form-group span-2">
          <label>Procedure / SOP</label>
          <textarea id="pm-sop" style="min-height:90px" placeholder="Step-by-step procedure: setup, conditioning, measurement, reading…">${esc(p?.sopText || '')}</textarea>
        </div>
        <div class="form-group span-2">
          <label>Sample Preparation</label>
          <textarea id="pm-prep" style="min-height:60px" placeholder="How to prepare / condition the specimen before measuring">${esc(p?.samplePrep || '')}</textarea>
        </div>
        <div class="form-group span-2">
          <label>Calculation / Formula</label>
          <textarea id="pm-calc" style="min-height:48px" placeholder="How the reported value is computed (if derived)">${esc(p?.calcFormula || '')}</textarea>
        </div>
        <div class="form-group span-2">
          <label>Notes</label>
          <textarea id="pm-notes" style="min-height:48px">${esc(p?.notes || '')}</textarea>
        </div>
      </div>`)}

    <hr class="section-divider" />
    ${flFoldHtml('pm-cond-fold', 'Run conditions', 'Settings each run is measured under: heating rate, crosshead speed…', !!(p?.conditions || []).length,
      flCondEditorHtml('pm-cond-body', p?.conditions, 'The settings a valid run with this method is measured under (heating rate, which heat, crosshead speed); every measurement captures them. <span style="cursor:help;border-bottom:1px dotted currentColor" data-tip="A condition of the whole run (a storage arm) goes on the Test Panel. Leave empty if none.">Method or panel?</span>'))}
  `)), () => {
    const name = v('pm-name')?.trim();
    if (!name) { flRefuse('Method name is required.', 'pm-name'); return false; }
    const uidVal = v('modal-uid')?.trim();
    const uidErr = validateUid(uidVal, p?.id);
    if (uidErr) { flRefuse(uidErr, 'modal-uid'); return false; }
    const type = v('pm-type') || 'scalar';
    const specRaw = v('pm-spec')?.trim() || '';
    // A custom scale (13u): the grades typed one per line, worst first. Kept on
    // the method as customScale under the key 'custom:<id>'.
    const isCustom = type === 'ordinal' && v('pm-scale') === '__custom';
    const customScale = isCustom ? _pmReadCustomScale() : null;
    if (isCustom) {
      const err = _pmCustomScaleError(customScale);
      if (err) { flRefuse(err); return false; }
    }
    const newId = p ? p.id : uid();
    const scaleKey = type !== 'ordinal' ? '' : isCustom ? 'custom:' + newId : (v('pm-scale') || '');
    const scaleVals = isCustom ? customScale
      : (scaleKey && typeof TEST_ORDINAL_SCALES !== 'undefined' && TEST_ORDINAL_SCALES[scaleKey]) ? TEST_ORDINAL_SCALES[scaleKey].values : null;
    if (type === 'ordinal' && specRaw && scaleVals && typeof _parseSpec === 'function' && !_parseSpec(specRaw, type, scaleVals)) {
      flRefuse(`The spec "${specRaw}" names a grade that is not on this scale. Write it as >= one of: ${scaleVals.join(', ')}.`, 'pm-spec'); return false;
    }
    const acceptanceCriteria = specRaw
      ? (typeof _parseSpec === 'function' ? _parseSpec(specRaw, type, scaleVals) : null)
      : null;
    const decRaw = v('pm-decimals');
    const decimals = (decRaw !== '' && decRaw != null && Number.isFinite(+decRaw)) ? Math.max(0, Math.floor(+decRaw)) : null;
    const data = {
      uid: uidVal || undefined,
      name, type,
      analyte: v('pm-analyte')?.trim() || '',
      category:     getSelectOrOther('pm-category') || '',
      defaultUnit:   v('pm-unit')?.trim()   || '',
      defaultMethod: v('pm-method')?.trim() || '',
      specRaw, acceptanceCriteria, decimals, scaleKey,
      customScale: isCustom ? customScale : null,
      version: Math.max(1, Math.floor(+(v('pm-version') || 1)) || 1),
      approvedBy: v('pm-approvedby')?.trim() || '',
      retired: !!document.getElementById('pm-retired')?.checked,
      sopText:     v('pm-sop')       || '',
      samplePrep:  v('pm-prep')      || '',
      equipment:   (typeof equipmentPickerRead === 'function' ? equipmentPickerRead('pm-equipment', { noCreate: true }).name : (v('pm-equipment')?.trim() || '')),
      equipmentId: (typeof equipmentPickerRead === 'function' ? equipmentPickerRead('pm-equipment', { noCreate: true }).equipmentId : ''),
      calcFormula: v('pm-calc')      || '',
      notes:       v('pm-notes')     || '',
      conditions:  _pmReadConditions(),
    };
    if (p) {
      const prevUnit = String(p.defaultUnit || '').trim();
      updateParameter(p.id, data);
      if (prevUnit !== data.defaultUnit) _pmPanelRowsFollowUnit(p, prevUnit, data.defaultUnit);
    } else flCreatedToast(createParameter({ ...data, id: newId }));
    if (typeof _trSyncCustomScales === 'function') _trSyncCustomScales();
    if (currentView === 'parameter-detail' && p) renderParameterDetail(p.id);
    else if (pre && typeof pre.after === 'function') pre.after();
    else renderParameters();
  }, true); // wide modal
  // New method: start in Name (the ID is already suggested).
  if (!p) document.getElementById('pm-name')?.focus();
  if (pre) _pmSyncAnalyte();   // a prefilled name derives its analyte, as typing it would
}

// A method's default unit changed: panel rows that held the OLD default were following it, so they
// take the new one (Jun, 2026-10-18: pH's "g" removed, but the panel row still put "g" into every new
// test). A row set to a different unit is that panel's choice and stays; recorded tests never change.
function _pmPanelRowsFollowUnit(method, from, to) {
  if (typeof updateTemplate !== 'function') return 0;
  const name = String(method.name || '').trim().toLowerCase();
  let rows = 0;
  (db.templates || []).forEach(t => {
    let hit = false;
    const params = (t.parameters || []).map(r => {
      const mine = r.parameterId ? r.parameterId === method.id : String(r.parameter || r.name || '').trim().toLowerCase() === name;
      if (!mine || String(r.unit || '').trim() !== from) return r;
      hit = true; rows++;
      return { ...r, unit: to };
    });
    if (hit) updateTemplate(t.id, { parameters: params });
  });
  if (rows && typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.message.toast.7f157ddc74", { defaultValue: "{{p0}} panel row{{p1}} that used {{p2}} now use{{p3}} {{p4}} too.", p0: rows, p1: rows === 1 ? '' : 's', p2: from ? '“' + from + '”' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.message.toast.6a9d7a1f97", { defaultValue: "no unit" }) : ('no unit')), p3: rows === 1 ? 's' : '', p4: to ? '“' + to + '”' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.message.toast.6a9d7a1f97", { defaultValue: "no unit" }) : ('no unit')) }) : (`${rows} panel row${rows === 1 ? '' : 's'} that used ${from ? '“' + from + '”' : 'no unit'} now use${rows === 1 ? 's' : ''} ${to ? '“' + to + '”' : 'no unit'} too.`)));
  return rows;
}

// ── Run-conditions editor (repeatable rows on the Test Method modal) ─────────
// A condition is a declared input a measurement using this method captures:
//   { key, label, type: 'number'|'text'|'choice', unit?, options?, default? }
// `key` is stable (slug of the label at creation, preserved across label edits)
// so captured values on measurements never orphan when a label is reworded.
function _pmCondRowHtml(cond) {
  cond = cond || {};
  const type = cond.type || 'number';
  const base = 'width:100%;box-sizing:border-box;padding:6px 9px;border:1px solid var(--border);border-radius:5px;font-size:13px;height:32px';
  const optHide = type === 'choice' ? '' : ';display:none';
  return `<tr data-cond-row data-cond-key="${esc(cond.key || '')}" style="border-bottom:1px solid var(--border);vertical-align:top">
    <td style="padding:5px"><input class="pm-cond-label" list="pm-cond-label-list" value="${esc(cond.label || '')}" placeholder="Heating rate" style="${base}" /></td>
    <td style="padding:5px">
      <select class="pm-cond-type" onchange="_pmCondTypeChanged(this)" style="${base}">
        <option value="number" ${type === 'number' ? 'selected' : ''}>Number</option>
        <option value="text"   ${type === 'text'   ? 'selected' : ''}>Text</option>
        <option value="choice" ${type === 'choice' ? 'selected' : ''}>Choice</option>
      </select>
    </td>
    <td style="padding:5px"><input class="pm-cond-unit" list="pm-cond-unit-list" value="${esc(cond.unit || '')}" placeholder="K/min" style="${base}" /></td>
    <td style="padding:5px"><input class="pm-cond-options" value="${esc((cond.options || []).join(', '))}" placeholder="first, second, subsequent" title="Comma-separated choices (only used for the Choice type)" style="${base}${optHide}" /></td>
    <td style="padding:5px"><input class="pm-cond-default" value="${esc(cond.default || '')}" placeholder="optional" title="Optional value pre-filled on each new measurement" style="${base}" /></td>
    <td style="padding:5px 3px;text-align:center;vertical-align:top"><button type="button" onclick="_pmCondRemoveRow(this)" title="Remove this condition" style="background:none;border:none;cursor:pointer;color:var(--danger);font-size:16px;padding:6px 3px"><span class="fl-cross" aria-hidden="true"></span></button></td>
  </tr>`;
}

function _pmCondTypeChanged(sel) {
  const opts = sel.closest('tr')?.querySelector('.pm-cond-options');
  if (opts) opts.style.display = sel.value === 'choice' ? '' : 'none';
}

function _pmCondAddRow(bodyId) {
  const body = document.getElementById(bodyId || 'pm-cond-body');
  if (body) body.insertAdjacentHTML('beforeend', _pmCondRowHtml({ type: 'number' }));
}

// The declaration table itself, so the Test PANEL editor can mount the same one
// the Test METHOD editor uses. Two declaration levels, one row shape: a
// condition that belongs to the RUN (storage arm, ambient conditions on the day)
// is declared once on the panel instead of copy-pasted onto every method in it —
// which is what the QC shampoo panel had to do, five times, and which then
// offered a Storage field on every unrelated report that happened to measure pH.
// Units a run condition usually carries, offered with the ones already used.
const _PM_COND_UNITS = ['°C', 'K', '°C/min', 'K/min', 'min', 'h', 's', 'rpm', '%RH', 'bar', 'kPa', 'mm/min', 'N', 'Hz', 'mL/min'];
function flCondEditorHtml(bodyId, conds, intro) {
  return `
    <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:10px;line-height:1.5">${intro}</div>
    <div style="overflow-x:auto">
      <table class="fl-cond-table" style="width:100%;border-collapse:collapse;font-size:12px">
        <thead><tr style="text-align:left;color:var(--text-muted)">
          <th style="padding:4px 5px;font-weight:600">Condition</th>
          <th style="padding:4px 5px;font-weight:600;width:104px">Type</th>
          <th style="padding:4px 5px;font-weight:600;width:84px">Unit</th>
          <th style="padding:4px 5px;font-weight:600">Choices <span style="font-weight:400">(choice type)</span></th>
          <th style="padding:4px 5px;font-weight:600;width:104px">Default</th>
          <th style="width:28px"></th>
        </tr></thead>
        <tbody id="${bodyId}">${(conds || []).map(c => _pmCondRowHtml(c)).join('')}</tbody>
      </table>
      ${typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('pm-cond-label-list', 'parameters.conditions[].label templates.conditions[].label') : ''}
      ${typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('pm-cond-unit-list', 'parameters.conditions[].unit templates.conditions[].unit', _PM_COND_UNITS) : ''}
    </div>
    <button type="button" class="btn btn-secondary btn-sm" onclick="_pmCondAddRow('${bodyId}')" style="margin-top:8px">+ Add condition</button>`;
}

function _pmCondRemoveRow(btn) {
  btn.closest('tr')?.remove();
}

// Serialize the condition rows into the stored array, skipping blank rows and
// keeping keys stable + unique.
function _pmReadConditions(bodyId) {
  const body = document.getElementById(bodyId || 'pm-cond-body');
  if (!body) return [];
  const out = [], used = new Set();
  [...body.querySelectorAll('tr[data-cond-row]')].forEach(tr => {
    const label = (tr.querySelector('.pm-cond-label')?.value || '').trim();
    if (!label) return;   // a row with no name isn't a condition
    const type = tr.querySelector('.pm-cond-type')?.value || 'number';
    const unit = (tr.querySelector('.pm-cond-unit')?.value || '').trim();
    const def  = (tr.querySelector('.pm-cond-default')?.value || '').trim();
    const options = type === 'choice'
      ? (tr.querySelector('.pm-cond-options')?.value || '').split(/[,\n]/).map(s => s.trim()).filter(Boolean)
      : null;
    // Preserve an existing key; else slug the label so captured values survive a
    // later relabel. Guarantee uniqueness within the method.
    let key = (tr.dataset.condKey || '').trim()
      || (label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'cond');
    let k = key, n = 2; while (used.has(k)) k = key + '_' + (n++);
    key = k; used.add(key);
    const cond = { key, label, type };
    if (unit) cond.unit = unit;
    if (options && options.length) cond.options = options;
    if (def) cond.default = def;
    out.push(cond);
  });
  return out;
}

// Keep the spec input's title hint accurate when the type changes.
// The type guide in the method form (14r): expands in place, since the form
// is already a modal.
function _pmToggleTypeGuide() {
  const g = document.getElementById('pm-type-guide');
  if (g) g.style.display = g.style.display === 'none' ? '' : 'none';
}
// Name, method and equipment examples per measurement type, so the hints match the type picked.
const _PM_TYPE_EXAMPLES = {
  scalar: ['e.g. Viscosity (Brookfield, 20 RPM)', 'ASTM D2196', 'Brookfield DV2T, spindle S62, 20 RPM…'],
  time_series: ['e.g. Cure profile (rheometer)', 'ASTM D5289', 'Moving-die rheometer…'],
  distribution: ['e.g. Particle size (laser diffraction)', 'ISO 13320', 'Malvern Mastersizer 3000…'],
  ordinal: ['e.g. Cross-cut adhesion', 'ASTM D3359', 'Cross-hatch cutter, 1 mm…'],
  categorical: ['e.g. Appearance', 'Visual inspection', 'Light booth…'],
};
function _pmUpdateSpecPlaceholder(sel) {
  const hint = document.querySelector('#pm-type-hint > span');
  if (hint) hint.textContent = flMeasTypeHint(sel.value);
  const input = document.getElementById('pm-spec');
  if (!input) return;
  const ph = { scalar: '90..110 · >=8 · <=9.5 · =7', categorical: '=pass', ordinal: '>=HB', time_series: 'final value: >=4 · 85..105', distribution: 'D50 10..20 · D90 <=30' };
  input.placeholder = ph[sel.value] || '90..110';
  // Examples follow the type (2 Dec: a ranked scale still suggested "Viscosity, ASTM D2196, Brookfield").
  const ex = _PM_TYPE_EXAMPLES[sel.value] || _PM_TYPE_EXAMPLES.scalar;
  [['pm-name', 0], ['pm-method', 1], ['pm-equipment', 2]].forEach(([id, i]) => { const el = document.getElementById(id); if (el) el.placeholder = ex[i]; });
  const sw = document.getElementById('pm-scale-wrap');   // the grading scale only applies to ordinal
  if (sw) sw.style.display = sel.value === 'ordinal' ? '' : 'none';
  const sd = document.getElementById('pm-scale-detail');
  if (sd) sd.style.display = sel.value === 'ordinal' ? '' : 'none';
  // A grade or a text result has no unit and no decimals (13v).
  const graded = sel.value === 'ordinal' || sel.value === 'categorical';
  ['pm-unit-wrap', 'pm-dec-wrap'].forEach(id => { const el = document.getElementById(id); if (el) el.style.display = graded ? 'none' : ''; });
  if (sel.value === 'ordinal') _pmScaleChanged();
  _pmSpecReadRefresh();
}

// ---- The spec, read back in words (13v) -----------------------------------
// Under the Spec field: what the spec means for this type, as you type it —
// "Passes when 4.5 ≤ value ≤ 5.5", "Judged at D90: passes when D90 ≤ 30",
// "Passes at HB or better" — or, in red, how to write it when it can't be read.
// The same parser the save and every verdict use (_parseSpec).
function _pmScaleValuesFor(p) {
  if (!p || p.type !== 'ordinal') return null;
  if (Array.isArray(p.customScale) && p.customScale.length) return p.customScale;
  if (typeof _trSyncCustomScales === 'function') _trSyncCustomScales();
  return (p.scaleKey && typeof TEST_ORDINAL_SCALES !== 'undefined' && TEST_ORDINAL_SCALES[p.scaleKey]) ? TEST_ORDINAL_SCALES[p.scaleKey].values : null;
}
function _pmSpecReadHtml(type, specRaw, scaleVals) {
  const raw = String(specRaw || '').trim();
  const muted = (t) => `<span style="color:var(--text-muted)">${t}</span>`;
  const ok = (t) => `<span style="color:var(--dk-green-fg, #15803d)">✓ ${t}</span>`;
  const bad = (t) => `<span style="color:var(--dk-red-fg, #b91c1c)">${t}</span>`;
  if (!raw) return muted('No spec: readings are recorded but not judged pass / fail.');
  const how = { scalar: 'For a number write 4.5..5.5, >=8, <=9.5 or =7.', time_series: 'Judged at the curve\'s final point: write >=4, 85..105 or <=9.5.',
    distribution: 'Name the statistic, then a range: D90 <=30, D50 10..20 (no name = D50).', ordinal: 'Write >= a grade on the scale, e.g. >=HB.', categorical: 'Write = the required result, e.g. =pass, or several with |, e.g. =Clear | Slightly hazy.' }[type] || '';
  if (type === 'ordinal' && !scaleVals) return bad('Pick a grading scale first — the spec names a grade on it.');
  const c = (typeof _parseSpec === 'function') ? _parseSpec(raw, type, scaleVals) : null;
  if (!c) return bad('Can\'t read this spec. ' + esc(how));
  const f = (v) => esc(String(v));
  const range = (who) => c.target != null ? `${who} = ${f(c.target)}`
    : c.min != null && c.max != null ? `${f(c.min)} ≤ ${who} ≤ ${f(c.max)}`
    : c.min != null ? `${who} ≥ ${f(c.min)}` : c.max != null ? `${who} ≤ ${f(c.max)}` : '';
  if (type === 'scalar') return ok(`Passes when ${range('value')}`);
  if (type === 'time_series') return ok(`Judged at the curve's final point: passes when ${range('final')}`);
  if (type === 'distribution') { const st = f(c.stat || 'D50'); return ok(`Judged at ${st}: passes when ${range(st)}`); }
  if (type === 'ordinal') {
    const i = scaleVals.indexOf(c.minValue);
    const pass = i >= 0 ? scaleVals.slice(i) : [];
    return ok(`Passes at ${f(c.minValue)} or better${pass.length > 1 ? ` (${pass.slice(0, 4).map(f).join(', ')}${pass.length > 4 ? ', …' : ''})` : ''}`);
  }
  if (type === 'categorical') {
    const vals = String(c.requiredValue).split('|').map(x => x.trim()).filter(Boolean);
    return ok(`Passes when the result is ${vals.map(v => `"${f(v)}"`).join(' or ')} (any case)`);
  }
  return '';
}
function _pmSpecReadRefresh() {
  const host = document.getElementById('pm-spec-read');
  if (!host) return;
  const type = (document.getElementById('pm-type') || {}).value || 'scalar';
  const sel = (document.getElementById('pm-scale') || {}).value || '';
  const vals = type !== 'ordinal' ? null : sel === '__custom' ? _pmReadCustomScale() : ((typeof TEST_ORDINAL_SCALES !== 'undefined' && TEST_ORDINAL_SCALES[sel]) ? TEST_ORDINAL_SCALES[sel].values : null);
  host.innerHTML = _pmSpecReadHtml(type, (document.getElementById('pm-spec') || {}).value || '', vals && vals.length ? vals : null);
}

// ---- Grading scale details + custom scales (13u) -------------------------
// Under the Grading scale picker: a built-in scale's grades in order (worst →
// best), so you can see what you picked — the picker only showed its name; or,
// for "Custom scale…", an editor: one grade per line, worst first, with the
// same in-order preview as you type.
function _pmScaleDetailHtml(p) {
  const custom = p && Array.isArray(p.customScale) && p.customScale.length ? p.customScale : null;
  const key = custom ? '__custom' : (p && p.scaleKey) || '';
  const m = String((p && p.specRaw) || '').match(/^>=\s*(.+)$/);
  return _pmScaleDetailFor(key, custom, m ? m[1].trim() : null);
}
function _pmScaleChipsHtml(grades, floor) {
  if (!grades || !grades.length) return '';
  const fi = floor != null ? grades.map(g => String(g).toUpperCase()).indexOf(String(floor).toUpperCase()) : -1;
  return `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin-top:4px">
    <span style="font-size:10.5px;color:var(--text-muted);margin-right:2px">worst</span>
    ${grades.map((g, i) => `<span style="font-size:11.5px;font-weight:600;padding:1px 7px;border-radius:9999px;border:1px solid ${fi >= 0 && i >= fi ? '#86efac' : 'var(--border)'};background:${fi >= 0 && i >= fi ? 'var(--dk-green-bg, #f0fdf4)' : 'var(--bg)'};color:var(--dk-text, #0f172a)" title="Place ${i + 1} of ${grades.length}${fi >= 0 ? (i >= fi ? ' · passes the spec' : ' · below the spec') : ''}">${esc(String(g))}</span>${i < grades.length - 1 ? '<span style="color:var(--dk-dim, #cbd5e1);font-size:10px">›</span>' : ''}`).join('')}
    <span style="font-size:10.5px;color:var(--text-muted);margin-left:2px">best</span>
  </div>`;
}
function _pmScaleDetailFor(key, customGrades, floorGiven) {
  const floor = floorGiven !== undefined ? floorGiven : (() => { const m = String((document.getElementById('pm-spec') || {}).value || '').match(/^>=\s*(.+)$/); return m ? m[1].trim() : null; })();
  if (key === '__custom') {
    const grades = customGrades || [];
    return `<label style="margin-bottom:2px">Custom scale <span style="color:var(--text-muted);font-weight:400;text-transform:none;letter-spacing:0">— one grade per line, worst first</span></label>
      <textarea id="pm-custom-scale" rows="${Math.min(10, Math.max(4, grades.length + 1))}" oninput="_pmCustomScalePreview()" placeholder="none&#10;slight&#10;moderate&#10;severe" style="font-family:inherit">${esc(grades.join('\n'))}</textarea>
      <div id="pm-custom-scale-preview">${_pmScaleChipsHtml(grades, floor)}${grades.length && _pmCustomScaleError(grades) ? `<div style="font-size:11px;color:var(--dk-red-fg, #b91c1c);margin-top:3px">${esc(_pmCustomScaleError(grades))}</div>` : ''}</div>
      <div style="font-size:11px;color:var(--text-muted);margin-top:3px">Order matters: a reading ranks by its line, and a spec like <code>&gt;=moderate</code> passes that grade and every grade below it in the list. Readings already recorded keep the scale they were recorded with.</div>`;
  }
  const sc = key && typeof TEST_ORDINAL_SCALES !== 'undefined' ? TEST_ORDINAL_SCALES[key] : null;
  if (!sc) return '';   // the picker's own hint says what to do; an empty row hides (#pm-scale-detail:empty)
  return `<label style="margin-bottom:0">${esc(sc.label)} <span style="color:var(--text-muted);font-weight:400;text-transform:none;letter-spacing:0">— ${sc.values.length} grades, in order</span></label>${_pmScaleChipsHtml(sc.values, floor)}`;
}
function _pmScaleChanged() {
  const sel = document.getElementById('pm-scale'), host = document.getElementById('pm-scale-detail');
  if (!sel || !host) return;
  const prev = document.getElementById('pm-custom-scale');
  host.innerHTML = _pmScaleDetailFor(sel.value, sel.value === '__custom' ? (prev ? _pmReadCustomScale() : []) : null);
  const ph = document.getElementById('pm-spec');
  const vals = sel.value === '__custom' ? _pmReadCustomScale() : ((TEST_ORDINAL_SCALES[sel.value] || {}).values || []);
  if (ph && vals.length) ph.placeholder = '>=' + vals[Math.floor(vals.length / 2)];
  _pmSpecReadRefresh();
}
// The spec floor shades the passing grades in the preview as you type it.
function _pmSpecInput() {
  _pmSpecReadRefresh();
  if ((document.getElementById('pm-type') || {}).value !== 'ordinal') return;
  if (document.getElementById('pm-custom-scale')) _pmCustomScalePreview(); else _pmScaleChanged();
}
function _pmReadCustomScale() {
  const ta = document.getElementById('pm-custom-scale');
  return ta ? ta.value.split('\n').map(x => x.trim()).filter(Boolean) : [];
}
function _pmCustomScaleError(grades) {
  if (!grades || grades.length < 2) return 'A custom scale needs at least two grades, one per line, worst first.';
  const seen = new Set();
  for (const g of grades) { const k = g.toUpperCase(); if (seen.has(k)) return `"${g}" is on the scale twice — each grade must be different.`; seen.add(k); }
  return '';
}
function _pmCustomScalePreview() {
  const box = document.getElementById('pm-custom-scale-preview');
  if (!box) return;
  const grades = _pmReadCustomScale();
  const m = String((document.getElementById('pm-spec') || {}).value || '').match(/^>=\s*(.+)$/);
  const err = grades.length ? _pmCustomScaleError(grades) : '';
  box.innerHTML = _pmScaleChipsHtml(grades, m ? m[1].trim() : null) + (err ? `<div style="font-size:11px;color:var(--dk-red-fg, #b91c1c);margin-top:3px">${esc(err)}</div>` : '');
  _pmSpecReadRefresh();
}

// What deleting these Test Methods touches (build 35x). The dialog used to say
// references "keep their own snapshot", but readings take their spec,
// instrument and condition labels from the method at read time. Those now keep
// working while it's in Trash and are copied onto the readings before a
// permanent delete; the dialog says how many depend on it. Lines are
// HTML-escaped; inUse gates Shift+click's no-confirm delete.
function _paramDeleteImpact(ids) {
  const set = new Set(ids);
  const plural = (n, w, pl) => `${n} ${n === 1 ? w : (pl || w + 's')}`;
  const names = new Map();
  ids.forEach(id => { const p = getParameter(id); if (p) names.set((p.name || '').trim().toLowerCase(), id); });
  const pidOf = o => (o.parameterId && set.has(o.parameterId)) ? o.parameterId
    : (!o.parameterId ? names.get(((o.parameter || o.name) || '').trim().toLowerCase()) : undefined);
  let panels = 0, readings = 0, spec = 0, inst = 0, conds = 0;
  const reports = new Set();
  (db.templates || []).forEach(t => { if ((t.parameters || []).some(r => r && pidOf(r))) panels++; });
  (db.testResults || []).forEach(t => (t.measurements || []).forEach(m => {
    if (!m || !pidOf(m)) return;
    readings++; reports.add(t.id);
    if (!m.parameterId) return;   // name-only rows don't inherit through the id
    try { if (typeof _resolveSpec === 'function' && _resolveSpec(m, t.templateId).source === 'parameter') spec++; } catch (_) {}
    try { if (typeof _trMeasInstrument === 'function' && _trMeasInstrument(m, t).source === 'method') inst++; } catch (_) {}
    const p = getParameter(m.parameterId);
    if (m.conditions && Object.keys(m.conditions).length && p && Array.isArray(p.conditions) && p.conditions.length) conds++;
  }));
  const lines = [];
  if (reports.size) lines.push(`• ${plural(reports.size, 'test report')} (${plural(readings, 'reading')}) measured ${ids.length === 1 ? 'it' : 'them'}.`);
  if (panels) lines.push(`• In ${plural(panels, 'test panel')}.`);
  const its = ids.length === 1 ? 'its' : 'their';
  const dep = [[spec, 'spec'], [inst, 'instrument'], [conds, 'condition labels']].filter(([n]) => n)
    .map(([n, what], i) => i === 0 ? `${plural(n, 'reading')} use${n === 1 ? 's' : ''} ${its} ${what}` : `${n} ${its} ${what}`);
  if (dep.length) lines.push(`• ${dep.join(', ')}.`);
  return { lines, inUse: lines.length > 0, inherits: dep.length > 0 };
}
function _paramDeleteImpactTail(imp, one, head) {
  if (!imp.lines.length) return '';
  return `\n\n${head || 'In use:'}\n${imp.lines.join('\n')}\n\nNothing changes: while ${one ? 'it is' : 'they are'} in Trash, reports keep the name${imp.inherits ? ` and still use ${one ? 'its' : 'their'} spec, instrument and conditions` : ''}, shown as "(in Trash)" with a Restore link.${imp.inherits ? ` If you delete ${one ? 'it' : 'them'} permanently, those readings keep a copy first, so no result changes.` : ''}`;
}

function confirmDeleteParameter(id, name, ev, _confirmed) {
  const doDelete = () => {
    deleteParameter(id);
    if (currentView === 'parameter-detail') navigate('parameters');
    else flKeepScroll(renderParameters);
  };
  const imp = _paramDeleteImpact([id]);
  // Shift+click the row ⋮ Delete skips the confirmation (reversible → Trash),
  // but only when nothing uses it: an in-use delete always says what it touches.
  if (ev && ev.shiftKey && !imp.inUse) { doDelete(); if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.message.toast.98f70d0da4", { defaultValue: "Deleted \"{{p0}}\" → Trash", p0: name }) : (`Deleted "${name}" → Trash`))); return; }
  if (!_confirmed) {
    confirmDataAction({
      title: `Delete "${esc(name)}"?`,
      message: `You can recover this in Trash.${_paramDeleteImpactTail(imp, true)}`,
      confirmLabel: 'Delete', danger: true,
      onConfirm: () => confirmDeleteParameter(id, name, null, true),
    });
    return;
  }
  doDelete();
}

// ---- Detail page — reads like a method SOP -------------------
// ---- Usage tab (shared builder in templates.js: _usageTabHtml) ----------------
// Usage for a METHOD = every measurement that references it: by parameterId, or
// by exact name for rows that pre-date the library link.
let _pmLastTab = 'definition';
function _pmTab(name) {
  _pmLastTab = ['usage', 'history'].includes(name) ? name : 'definition';   // History: Jun, 22 Oct
  document.querySelectorAll('#pm-tabs .tab').forEach(el => el.classList.toggle('active', el.textContent.trim().toLowerCase().startsWith(_pmLastTab)));
  ['definition', 'usage', 'history'].forEach(t => {
    const el = document.getElementById('pm-pane-' + t);
    if (el) el.style.display = t === _pmLastTab ? '' : 'none';
  });
}
let _pmUsage = (function () {
  const d = { section: 'breakdown', grain: 'Formula' };
  try { return Object.assign(d, JSON.parse(localStorage.getItem('formlab_pm_usage_v1') || '{}')); } catch (_) { return d; }
})();
let _pmUsageRegistered = false;
function _pmUsageRegister() {
  if (_pmUsageRegistered || typeof _usageRegisterViews !== 'function') return;
  _pmUsageRegistered = true;
  _usageRegisterViews('pm', () => typeof currentView !== 'undefined' && currentView === 'parameter-detail' && typeof _currentParams !== 'undefined' && !!_currentParams, () => renderParameterDetail(_currentParams));
}
function _pmMeasMatch(p) {
  const id = p.id, name = (p.name || '').trim().toLowerCase();
  return (m) => !!m && ((m.parameterId && m.parameterId === id) || (!m.parameterId && ((m.parameter || '').trim().toLowerCase() === name)));
}
function _pmUsageTests(p) {
  const match = _pmMeasMatch(p);
  return (db.testResults || []).filter(tr => (tr.measurements || []).some(match));
}
function _pmUsageSet(key, val) {
  _pmUsage[key] = val;
  try { localStorage.setItem('formlab_pm_usage_v1', JSON.stringify(_pmUsage)); } catch (_) {}
  const pane = document.getElementById('pm-pane-usage');
  const p = (typeof _currentParams !== 'undefined' && _currentParams) ? getParameter(_currentParams) : null;
  if (!pane || !p) return;
  pane.innerHTML = _pmUsageHtml(p);
  requestAnimationFrame(() => { if (typeof _usageWireTables === 'function' && typeof _usageTables === 'function') _usageWireTables(_usageTables('pm', 'pm')); });
}
function _pmOpenAnalytics(id) {
  const p = getParameter(id); if (!p) return;
  if (typeof _taState !== 'undefined') {
    _taState.mode = 'rankings'; _taState.rankingsParam = p.name || ''; _taState.instrumentsParam = p.name || '';
    if (typeof _taPersist === 'function') _taPersist();
  }
  navigate('test-analytics');
}
function _pmCompareReports(id) {
  const p = getParameter(id); if (!p) return;
  const ids = _pmUsageTests(p).map(tr => tr.id);
  if (!ids.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.message.toast.44afbb877e", { defaultValue: "No test reports measure this method yet." }) : ('No test reports measure this method yet.'))); return; }
  if (typeof openTestCompareWith === 'function') openTestCompareWith('tests', ids);
}
// Performance section for a method: one parameter → a value summary and the
// per-instrument split (the seed of the Instrument Drift question). Which
// panels include the method is definition, not performance: see
// _pmPanelsCardHtml on the Definition tab.
function _pmPerformanceHtml(p) {
  return (h) => {
    const match = _pmMeasMatch(p);
    const evalPF = (typeof _evalPassFail === 'function') ? _evalPassFail : null;
    // Values by RUN CONDITION (13q): a 25 °C and a 40 °C reading are different
    // series, so the summary is the plain-name condition (no condition when
    // there is any, else the one with the most readings) and, with two or more,
    // a row per condition; By instrument compares units within one condition.
    const valsByCond = new Map(), byInst = new Map(), offenders = new Map();
    let n = 0, fails = 0, withSpec = 0;
    h.rows.forEach(r => (r.tr.measurements || []).filter(match).forEach(m => {
      n++;
      const cond = typeof flReadingCondKey === 'function' ? flReadingCondKey(m, r.tr) : '';
      let v = NaN;
      try { const sp = (typeof _resolveSpec === 'function') ? _resolveSpec(m, r.tr.templateId).spec : null; const ts = (typeof _perfTrendScalar === 'function') ? _perfTrendScalar(m, sp) : { value: parseFloat(m.value) }; v = Number(ts.value); } catch (_) { v = parseFloat(m.value); }
      if (!valsByCond.has(cond)) valsByCond.set(cond, []);
      if (Number.isFinite(v)) valsByCond.get(cond).push(v);
      const pf = evalPF ? evalPF(m, r.tr.templateId) : 'no-criteria';
      if (pf !== 'no-criteria') withSpec++;
      if (pf === 'fail') { fails++; const k = r.s ? (r.s.uid || r.s.id) : (r.tr.uid || ''); offenders.set(k, (offenders.get(k) || 0) + 1); }
      let inst = ''; try { inst = (typeof _trMeasInstrument === 'function' ? (_trMeasInstrument(m, r.tr) || {}).name : '') || ''; } catch (_) {}
      const key = (inst || '(unresolved)') + '\u0000' + cond;
      if (!byInst.has(key)) byInst.set(key, { inst: inst || '(unresolved)', cond, n: 0, vals: [], fails: 0 });
      const g = byInst.get(key); g.n++; if (Number.isFinite(v)) g.vals.push(v); if (pf === 'fail') g.fails++;
    }));
    const conds = [...valsByCond.keys()].sort((x, y) => ((x ? 1 : 0) - (y ? 1 : 0)) || (valsByCond.get(y).length - valsByCond.get(x).length) || x.localeCompare(y));
    const primary = conds[0] != null ? conds[0] : '';
    const vals = valsByCond.get(primary) || [];
    const allVals = [...valsByCond.values()].flat();
    const ctags = conds.length > 1 ? ((typeof flCondTags === 'function') ? flCondTags(conds.map(c => c ? flCondKeyLabel(c) : '')) : conds) : [];
    const tagOf = (c) => conds.length > 1 ? ctags[conds.indexOf(c)] : '';
    const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
    const sd = a => a.length >= 2 ? Math.sqrt(a.reduce((acc, x) => acc + (x - mean(a)) ** 2, 0) / (a.length - 1)) : null;
    const fmt = v => v == null ? '—' : (typeof _fmtPerfValue === 'function' ? _fmtPerfValue(v) : (+v.toPrecision(4)).toString());
    const rate = withSpec ? Math.round(100 * fails / withSpec) : null;
    const worst = [...offenders.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, c]) => `${k}${c > 1 ? ` ×${c}` : ''}`).join(', ');
    const kpi = (label, value, title) => `<div class="detail-field" title="${esc(title || '')}"><div class="label">${label}</div><div class="value">${value}</div></div>`;
    const summary = `<div class="card" style="margin-bottom:16px"><div class="card-header"><h2>Value summary</h2><span style="font-size:11.5px;color:var(--dk-muted, #64748b)">${n} reading${n === 1 ? '' : 's'}${p.defaultUnit ? ` · ${esc(p.defaultUnit)}` : ''}${conds.length > 1 ? ` · ${conds.length} run conditions, each in the table below` : ''}</span></div>
      <div class="card-body"><div class="detail-grid" style="grid-template-columns:repeat(${conds.length > 1 ? 3 : 7},1fr)">
        ${conds.length > 1 ? '' : `${kpi('Mean', fmt(mean(vals)))}${kpi('SD', fmt(sd(vals)))}${kpi('Min', fmt(vals.length ? Math.min(...vals) : null))}${kpi('Max', fmt(vals.length ? Math.max(...vals) : null))}`}
        ${kpi('Spec', esc(_paramSpecText(p) || '—'))}
        ${kpi('Fails', fails ? `<span style="color:var(--dk-red-fg, #dc2626)">${fails}</span>` : '—', withSpec ? `${fails} of ${withSpec} readings with a spec` : 'No spec applies')}
        ${kpi('Fail rate', rate == null ? '<span style="color:var(--dk-faint, #94a3b8)">—</span>' : `<span style="color:${rate === 0 ? 'var(--dk-green-fg, #16a34a)' : rate < 20 ? 'var(--dk-amber-fg, #d97706)' : 'var(--dk-red-fg, #dc2626)'}">${rate}%</span>`)}
      </div>${conds.length > 1 ? `<table class="tmpl-usage-table" style="margin-top:10px"><thead><tr><th>Run condition</th><th style="text-align:right">Readings</th><th style="text-align:right">Mean</th><th style="text-align:right">SD</th><th style="text-align:right">Min</th><th style="text-align:right">Max</th></tr></thead><tbody>${conds.map(c => { const a = valsByCond.get(c); return `<tr><td>${esc(tagOf(c))}</td><td style="text-align:right">${a.length}</td><td style="text-align:right">${fmt(mean(a))}</td><td style="text-align:right">${fmt(sd(a))}</td><td style="text-align:right">${fmt(a.length ? Math.min(...a) : null)}</td><td style="text-align:right">${fmt(a.length ? Math.max(...a) : null)}</td></tr>`; }).join('')}</tbody></table><div style="font-size:11px;color:var(--text-muted);margin-top:4px">Each run condition is its own series, never averaged together.</div>` : ''}${worst ? `<div style="font-size:12px;color:var(--text-muted);margin-top:8px">Worst offenders: ${esc(worst)}</div>` : ''}${allVals.length < n ? `<div style="font-size:11px;color:var(--text-muted);margin-top:6px">${n - allVals.length} non-numeric reading${n - allVals.length === 1 ? '' : 's'} excluded from mean / SD / min / max.</div>` : ''}</div></div>`;
    let inst = [...byInst.values()].map(g => ({ inst: g.inst + (conds.length > 1 ? ' · ' + tagOf(g.cond) : ''), n: g.n, mean: mean(g.vals), fails: g.fails }));
    inst = (typeof sortData === 'function') ? sortData(inst, 'pmPerf', (g, col) => col === 'mean' ? (g.mean == null ? -Infinity : g.mean) : g[col]) : inst;
    const instCard = `<div class="card" style="margin-bottom:16px"><div class="card-header"><h2>By instrument</h2><span style="font-size:11.5px;color:var(--dk-muted, #64748b)">${inst.length} instrument${inst.length === 1 ? '' : 's'} · a mean that differs between units is a calibration question — see Instrument Drift in Test Analytics</span></div>
      <div class="table-wrap"><table id="pm-perf-table" class="tmpl-usage-table resizable-cols" data-no-freeze>
        <thead><tr>${h.th('pmPerf', 'inst', 'Instrument')}${h.th('pmPerf', 'n', 'Readings', true)}${h.th('pmPerf', 'mean', 'Mean', true)}${h.th('pmPerf', 'fails', 'Fails', true)}</tr></thead>
        <tbody>${inst.map(g => `<tr data-row-id="${esc(g.inst)}"><td data-col="inst">${esc(g.inst)}</td><td data-col="n" style="text-align:right;font-variant-numeric:tabular-nums">${g.n}</td><td data-col="mean" style="text-align:right;font-variant-numeric:tabular-nums">${fmt(g.mean)}</td><td data-col="fails" style="text-align:right;font-variant-numeric:tabular-nums;color:${g.fails ? 'var(--dk-red-fg, #dc2626)' : 'var(--dk-faint, #94a3b8)'}">${g.fails || '—'}</td></tr>`).join('')}</tbody>
      </table></div></div>`;
    return summary + instCard;
  };
}
// "Included in panels" (Definition tab): the panels that list this method,
// whether it is required there (red dot) and the panel's spec. Structural, so
// it shows for every method, including one with no reports yet.
function _pmPanelsCardHtml(p, measurements) {
  const panels = (db.templates || []).map(t => { const row = (t.parameters || []).find(r => (r.parameterId && r.parameterId === p.id) || (!r.parameterId && ((r.parameter || r.name) || '').trim().toLowerCase() === (p.name || '').trim().toLowerCase())); return row ? { t, row } : null; }).filter(Boolean);
  const chips = panels.map(({ t, row }) => `<a class="badge badge-blue" style="cursor:pointer" onclick="navigate('template-detail','${t.id}')" title="Open panel${row.required ? ' · required here' : ''}${row.specRaw ? ` · spec ${esc(row.specRaw)}` : ''}">${esc(t.name || t.uid || 'Panel')}${row.required ? '<span style="color:var(--dk-red-fg, #dc2626);margin-left:5px" title="Required">●</span>' : ''}${row.specRaw ? `<span style="margin-left:6px;padding-left:6px;border-left:1px solid currentColor;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:400;opacity:.75">${esc(row.specRaw)}</span>` : ''}</a>`).join('');
  const usage = measurements
    ? `Measured <strong>${measurements}</strong> time${measurements === 1 ? '' : 's'}: see the <a style="color:var(--primary);cursor:pointer" onclick="_pmTab('usage')">Usage</a> tab for where and how well.`
    : 'Not measured in any test report yet.';
  return `<div class="card" style="margin-top:16px">
      <div class="card-header"><h2>Included in panels</h2><span style="font-size:11.5px;color:var(--dk-muted, #64748b)">${panels.length ? `${panels.length} panel${panels.length === 1 ? '' : 's'}${panels.some(x => x.row.required) ? ' · <span style="color:var(--dk-red-fg, #dc2626)">●</span> required' : ''}` : 'not in any panel yet'}</span></div>
      <div class="card-body">
        ${panels.length ? `<div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px">${chips}</div>` : `<div style="font-size:13px;color:var(--text-muted);margin-bottom:10px">Add it to a panel from the panel's Edit, so reports run from that panel capture it.</div>`}
        <div style="font-size:12.5px;color:var(--text-muted)">${usage}</div>
      </div>
    </div>`;
}
function _pmUsageHtml(p) {
  _pmUsageRegister();
  if (typeof _usageTabHtml !== 'function') return '';
  return _usageTabHtml({
    kind: 'method', record: p, tests: _pmUsageTests(p), measFilter: _pmMeasMatch(p), viewPrefix: 'pm', idPrefix: 'pm', state: _pmUsage, setFn: '_pmUsageSet',
    note: 'Usage counts every measurement linked to this method (by id, or by exact name for older reports). Fails and pass rate apply this method\'s spec, or the panel\'s where the report was run from one.',
    emptyText: 'No test report measures this method yet. Once one does, usage appears here: which formulas, batches and samples it was measured on, the value summary and per-instrument split, and the reports themselves.',
    where: 'Where this method was measured: by formula, batch, sample, project or lab',
    performanceHtml: _pmPerformanceHtml(p),
  });
}

// The read-only "Run conditions" card (test methods; test panels since 35t,
// whose whole-panel conditions were set in the editor and shown nowhere).
// intro is HTML. '' when no condition is declared.
function flRunConditionsCardHtml(conds, intro) {
  const _condTypeLabel = { choice: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.ui.object.c2837d167d", { defaultValue: "Choice" }) : ('Choice')), number: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.ui.object.0508cd44ed", { defaultValue: "Number" }) : ('Number')), text: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.ui.object.15c25d5332", { defaultValue: "Text" }) : ('Text')) };
  const condList = Array.isArray(conds) ? conds.filter(c => c && (c.label || c.key)) : [];
  return condList.length ? `
    <div class="card" style="margin-top:16px">
      <div class="card-header"><h2>Run conditions</h2></div>
      <div class="card-body">
        ${intro}
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px">
          ${condList.map(c => {
            const typeLabel = _condTypeLabel[c.type] || (c.type ? esc(String(c.type)) : 'Text');
            const hasDefault = c.default != null && String(c.default).trim() !== '';
            let detail = '';
            if (c.type === 'choice' && Array.isArray(c.options) && c.options.length) {
              detail = `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">${c.options.map(o => {
                const isDef = hasDefault && String(c.default) === String(o);
                return `<span class="badge" style="background:${isDef ? 'var(--primary)' : 'var(--dk-band, #eef2f7)'};color:${isDef ? '#fff' : 'var(--text)'};font-weight:500;font-size:11px"${isDef ? ' title="Default"' : ''}>${esc(String(o))}</span>`;
              }).join('')}</div>`;
            } else {
              const bits = [];
              if (c.unit) bits.push(`unit <strong>${esc(String(c.unit))}</strong>`);
              if (hasDefault) bits.push(`default <strong>${esc(String(c.default))}</strong>`);
              if (bits.length) detail = `<div style="font-size:12px;color:var(--text-muted);margin-top:6px">${bits.join(' · ')}</div>`;
            }
            return `<div style="padding:10px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <span style="font-size:13.5px;font-weight:600;color:var(--text)">${esc(String(c.label || c.key))}</span>
                <span class="badge badge-blue" style="font-size:10.5px">${typeLabel}</span>
              </div>
              ${detail}
            </div>`;
          }).join('')}
        </div>
      </div>
    </div>` : '';
}

function renderParameterDetail(id) {
  const p = getParameter(id);
  if (!p) { navigate('parameters'); return; }
  {
    const _star = (typeof favStarHtml === 'function') ? favStarHtml('parameter', p.id) + ' ' : '';
    document.getElementById('page-title').innerHTML = _star + esc(p.name || '(unnamed method)');
  }
  // Spine kept lean per the topbar convention: Edit · Report · Find by Results
  // stay visible; Duplicate / Copy / Share / Delete force-park into ⋯
  // (data-of="always"), Delete last as the danger action.
  document.getElementById('topbar-actions').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.html.template.37318604f1", { defaultValue: "{{p0}} {{p1}} <button class=\"btn btn-secondary btn-sm\" data-of=\"always\" onclick=\"duplicateParameterUI('{{p2}}')\">{{p3}} Duplicate</button> <button class=\"btn btn-secondary btn-sm\" data-of=\"always\" data-of-sep=\"before\" onclick=\"_pmOpenAnalytics('{{p4}}')\" title=\"Open Test Analytics on this parameter (Rankings, and Instrument Drift)\"><img class=\"svg-icon\" src=\"icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f\" alt=\"\" aria-hidden=\"true\"> Open in Test Analytics</button> <button class=\"btn btn-secondary btn-sm\" data-of=\"always\" onclick=\"_pmCompareReports('{{p5}}')\" title=\"Compare the test reports that measure this method side by side\">⇄ Compare reports</button> <button class=\"btn btn-secondary btn-sm\" data-of=\"always\" onclick=\"openSpecChangeModal(scForMethod('{{p6}}'))\" title=\"Change this method's spec on the reports you pick, without touching the others\"><img class=\"svg-icon\" src=\"icns-svg/menu-bar/test-reports.svg?v=c10516d302\" alt=\"\" aria-hidden=\"true\"> Change spec on its reports…</button> {{p7}} <!-- Edit is this library page's main action, blue and last like the lab pages' next step (Jun, 19 Oct). --> <button class=\"btn btn-primary btn-sm\" title=\"Edit this record\" onclick=\"openParameterModal('{{p8}}')\">{{p9}} Edit</button> <button class=\"btn btn-danger btn-sm\" data-of=\"always\" onclick=\"confirmDeleteParameter('{{p10}}','{{p11}}')\">{{p12}} Delete</button>", p0: typeof openReportModal === 'function' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.html.template.f58307fa90", { defaultValue: "<button class=\"btn btn-secondary btn-sm\" data-of=\"always\" onclick=\"openReportModal('testmethod','{{p0}}')\" title=\"Generate a method SOP / spec sheet (PDF) with optional AI summary\"><img class=\"print-icon\" src=\"icns-svg/actions/report.svg?v=2a4ccf44a0\" alt=\"\"> Report</button>", p0: p.id }) : (`<button class="btn btn-secondary btn-sm" data-of="always" onclick="openReportModal('testmethod','${p.id}')" title="Generate a method SOP / spec sheet (PDF) with optional AI summary"><img class="print-icon" src="icns-svg/actions/report.svg?v=2a4ccf44a0" alt=""> Report</button>`)) : '', p1: typeof openFindByResultsFor === 'function' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.html.template.d693535543", { defaultValue: "<button class=\"btn btn-secondary btn-sm\" onclick=\"openFindByResultsFor('{{p0}}')\" title=\"Find formulas/samples/batches by their measured values for this parameter\"><img class=\"svg-icon\" src=\"icns-svg/menu-bar/search.svg?v=a511dc8d72\" alt=\"\"> Find by Results</button>", p0: escJsAttr(p.name || '') }) : (`<button class="btn btn-secondary btn-sm" onclick="openFindByResultsFor('${escJsAttr(p.name || '')}')" title="Find formulas/samples/batches by their measured values for this parameter"><img class="svg-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt=""> Find by Results</button>`)) : '', p2: p.id, p3: ICON.dup || '⎘', p4: p.id, p5: p.id, p6: escJsAttr(p.id), p7: typeof flShareTrioHtml === 'function' ? flShareTrioHtml('parameter', p.id, 'test method', true) : '', p8: p.id, p9: ICON.edit, p10: p.id, p11: escJsAttr(p.name || ''), p12: ICON.cross }) : (`
    ${typeof openReportModal === 'function' ? `<button class="btn btn-secondary btn-sm" data-of="always" onclick="openReportModal('testmethod','${p.id}')" title="Generate a method SOP / spec sheet (PDF) with optional AI summary"><img class="print-icon" src="icns-svg/actions/report.svg?v=2a4ccf44a0" alt=""> Report</button>` : ''}
    ${typeof openFindByResultsFor === 'function' ? `<button class="btn btn-secondary btn-sm" onclick="openFindByResultsFor('${escJsAttr(p.name || '')}')" title="Find formulas/samples/batches by their measured values for this parameter"><img class="svg-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt=""> Find by Results</button>` : ''}
    <button class="btn btn-secondary btn-sm" data-of="always" onclick="duplicateParameterUI('${p.id}')">${ICON.dup || '⎘'} Duplicate</button>
    <button class="btn btn-secondary btn-sm" data-of="always" data-of-sep="before" onclick="_pmOpenAnalytics('${p.id}')" title="Open Test Analytics on this parameter (Rankings, and Instrument Drift)"><img class="svg-icon" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt="" aria-hidden="true"> Open in Test Analytics</button>
    <button class="btn btn-secondary btn-sm" data-of="always" onclick="_pmCompareReports('${p.id}')" title="Compare the test reports that measure this method side by side">⇄ Compare reports</button>
    <button class="btn btn-secondary btn-sm" data-of="always" onclick="openSpecChangeModal(scForMethod('${escJsAttr(p.id)}'))" title="Change this method's spec on the reports you pick, without touching the others"><img class="svg-icon" src="icns-svg/menu-bar/test-reports.svg?v=c10516d302" alt="" aria-hidden="true"> Change spec on its reports…</button>
    ${typeof flShareTrioHtml === 'function' ? flShareTrioHtml('parameter', p.id, 'test method', true) : ''}
    <!-- Edit is this library page's main action, blue and last like the lab pages' next step (Jun, 19 Oct). -->
    <button class="btn btn-primary btn-sm" title="Edit this record" onclick="openParameterModal('${p.id}')">${ICON.edit} Edit</button>
    <button class="btn btn-danger btn-sm" data-of="always" onclick="confirmDeleteParameter('${p.id}','${escJsAttr(p.name || '')}')">${ICON.cross} Delete</button>
  `));
  const safeName = esc(p.name || '');
  const spec = _paramSpecText(p);
  const u = _paramUsage(p);

  // Canonical-definition facts strip.
  const _analyteSibs = p.analyte ? (db.parameters || []).filter(x => x.id !== p.id && (x.analyte || '').trim().toLowerCase() === p.analyte.trim().toLowerCase()).length : 0;
  // Only the facts that are set (13v): empty boxes ("Analyte —") took as much
  // room as real ones, and a ranked / text method's unit and decimals mean
  // nothing. What's missing is offered once, in a line under the facts.
  const _graded = p.type === 'ordinal' || p.type === 'categorical';
  const facts = [
    { label: 'Analyte', value: p.analyte ? `${esc(p.analyte)}${_analyteSibs ? ` <span style="color:var(--text-muted);font-weight:400">· ${_analyteSibs} other method${_analyteSibs === 1 ? '' : 's'}</span>` : ''}` : '—' },
    { label: 'Category', value: p.category ? `<span class="badge badge-blue fl-val" style="font-size:11px">${esc(p.category)}</span>` : '—' },
    { label: 'Type', value: flMeasTypePill(p.type) },
    { label: 'Default Unit', value: p.defaultUnit ? esc(p.defaultUnit) : '—' },
    { label: 'Default Method', value: p.defaultMethod ? esc(p.defaultMethod) : '—' },
    { label: 'Spec', value: spec ? `<span style="font-family:ui-monospace,Menlo,monospace">${esc(spec)}</span>` : '—' },
    { label: 'Decimals', value: p.decimals != null ? esc(String(p.decimals)) : 'auto' },
    { label: 'Version', value: 'v' + esc(String(p.version || 1)) },
  ].filter(f => {
    if (f.label === 'Type' || f.label === 'Version') return true;
    if (f.label === 'Spec') return true;
    if (_graded && (f.label === 'Default Unit' || f.label === 'Decimals')) return false;
    if (f.label === 'Decimals') return p.decimals != null;
    return f.value !== '—';
  });
  const _missing = [!p.analyte && 'analyte', !p.category && 'category', !p.defaultMethod && 'default method'].filter(Boolean);

  // SOP / training sections — only rendered when authored.
  // `html: true` means the value is already trusted HTML (e.g. an Equipment
  // link rendered via equipmentRefHtml); otherwise it's escaped at render.
  const equipHtml = p.equipment ? (typeof equipmentRefHtml === 'function'
    ? equipmentRefHtml(p.equipment, p.equipmentId, { withGlyph: false, status: true })
    : esc(p.equipment)) : '';
  const sopSections = [
    ['Procedure / SOP', p.sopText, { pre: true }],
    ['Sample Preparation', p.samplePrep, { pre: true }],
    ['Equipment / Instruments', equipHtml, { pre: false, html: true }],
    ['Calculation / Formula', p.calcFormula, { pre: true }],
    ['Notes', p.notes, { pre: true }],
  ].filter(([, val]) => val && String(val).trim());

  // Declared run conditions — read-only mirror of the Edit form's "Run
  // conditions" table, so a declared condition is visible without opening
  // Edit. Only rendered when the method actually declares conditions.
  const condSection = flRunConditionsCardHtml(p.conditions, `<div style="font-size:12.5px;color:var(--text-muted);margin-bottom:12px">Settings every measurement using this method records — so a value carries the conditions it was measured under and stays comparable across runs.</div>`);

  const _usageTests = _pmUsageTests(p);
  document.getElementById('content').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.html.template.54f4125c68", { defaultValue: "<div class=\"breadcrumb\"> <a onclick=\"navigate('parameters')\">Test Methods</a> <span class=\"sep\">›</span> <span>{{p0}}</span> </div> {{p1}} <div class=\"tabs\" id=\"pm-tabs\"> <div class=\"tab{{p2}}\" onclick=\"_pmTab('definition')\">Definition</div> <div class=\"tab{{p3}}\" onclick=\"_pmTab('usage')\">Usage{{p4}}</div> <div class=\"tab{{p5}}\" onclick=\"_pmTab('history')\" title=\"Every change: who, when, and what changed\">{{p6}}</div> </div> <div id=\"pm-pane-definition\" {{p7}}> <div class=\"card\"> <div class=\"card-body\"> <div style=\"display:flex;gap:14px;align-items:flex-start\"> {{p8}} <div style=\"min-width:0;flex:1\"> <div style=\"display:flex;align-items:center;gap:8px;flex-wrap:wrap\"> <span onclick=\"event.stopPropagation()\">{{p9}}</span> <h1 style=\"margin:0;font-size:22px;font-weight:600\">{{p10}}</h1> {{p11}} {{p12}} </div> {{p13}} </div> </div> </div> </div> <div class=\"card\" style=\"margin-top:16px\"> <div class=\"card-header\"><h2>Definition</h2></div> <div class=\"card-body\"> <div style=\"display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:14px\"> {{p14}} </div> {{p15}} {{p16}} </div> </div> {{p17}} {{p18}} {{p19}} {{p20}} {{p21}} {{p22}} </div> <div id=\"pm-pane-usage\" {{p23}}> {{p24}} </div> <div id=\"pm-pane-history\" {{p25}}> {{p26}} </div>", p0: safeName, p1: typeof flTalkBarHtml === 'function' ? flTalkBarHtml('parameter', p) : '', p2: ['usage', 'history'].includes(_pmLastTab) ? '' : ' active', p3: _pmLastTab === 'usage' ? ' active' : '', p4: flTabCount(_usageTests.length), p5: _pmLastTab === 'history' ? ' active' : '', p6: typeof flHistoryTabLabel === 'function' ? flHistoryTabLabel('parameter', p.id) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.html.template.32470b9e82", { defaultValue: "History" }) : ('History')), p7: ['usage', 'history'].includes(_pmLastTab) ? 'style="display:none"' : '', p8: coverThumbDetail(p), p9: typeof favStarHtml === 'function' ? favStarHtml('parameter', p.id) : '', p10: safeName, p11: p.retired ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.html.template.ba9dfb3c3a", { defaultValue: "<span class=\"badge\" style=\"background:var(--dk-raised, #f1f5f9);color:var(--dk-faint, #94a3b8)\">retired</span>" }) : (`<span class="badge" style="background:var(--dk-raised, #f1f5f9);color:var(--dk-faint, #94a3b8)">retired</span>`)) : '', p12: p.approvedBy ? `<span class="badge badge-blue fl-val" title="Approved by">✓ ${esc(p.approvedBy)}</span>` : '', p13: p.uid ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.html.template.7844c13443", { defaultValue: "<div style=\"font-family:monospace;font-size:11.5px;color:var(--text-muted);margin-top:6px\">{{p0}} · updated {{p1}}</div>", p0: esc(p.uid), p1: shortDate(p.updatedAt || p.createdAt) }) : (`<div style="font-family:monospace;font-size:11.5px;color:var(--text-muted);margin-top:6px">${esc(p.uid)} · updated ${shortDate(p.updatedAt || p.createdAt)}</div>`)) : '', p14: facts.map(f => `
            <div style="padding:10px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px">
              <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px;font-weight:600">${f.label}</div>
              <div style="font-size:14px;font-weight:500;margin-top:3px;color:var(--text)">${f.value}</div>
            </div>`).join(''), p15: (() => {
          // A ranked method's grading scale, in order, with the spec's passing
          // grades shaded (13u) — the scale was only named in the Edit form.
          if (p.type !== 'ordinal') return '';
          if (typeof _trSyncCustomScales === 'function') _trSyncCustomScales();
          const sc = p.scaleKey && typeof TEST_ORDINAL_SCALES !== 'undefined' ? TEST_ORDINAL_SCALES[p.scaleKey] : null;
          const grades = (Array.isArray(p.customScale) && p.customScale.length) ? p.customScale : (sc ? sc.values : null);
          const fl = (p.acceptanceCriteria && p.acceptanceCriteria.minValue) || null;
          return `<div style="margin-top:14px;padding:10px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px">
            <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px;font-weight:600">Grading scale${grades ? ` · ${esc(Array.isArray(p.customScale) && p.customScale.length ? 'custom' : sc.label)} · ${grades.length} grades` : ''}</div>
            ${grades ? _pmScaleChipsHtml(grades, fl) : `<div style="font-size:12.5px;color:var(--dk-amber-fg, #b45309);margin-top:4px">No scale set — readings can't be ranked or checked against a floor. Edit the method to pick one, or define a custom scale.</div>`}
          </div>`;
        })(), p16: (_missing.length || !sopSections.length) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.html.template.b2381ca88d", { defaultValue: "<div style=\"margin-top:12px;font-size:12px;color:var(--text-muted)\"> {{p0}}{{p1}} <a onclick=\"openParameterModal('{{p2}}')\" style=\"color:var(--primary);cursor:pointer;margin-left:2px\">Add in Edit</a> </div>", p0: _missing.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.html.template.ed2f41764c", { defaultValue: "No {{p0}} yet.", p0: _missing.length > 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.html.template.f420438b1c", { defaultValue: "{{p0}} or {{p1}}", p0: _missing.slice(0, -1).join(', '), p1: _missing[_missing.length - 1] }) : (_missing.slice(0, -1).join(', ') + ' or ' + _missing[_missing.length - 1])) : _missing[0] }) : (`No ${_missing.length > 1 ? _missing.slice(0, -1).join(', ') + ' or ' + _missing[_missing.length - 1] : _missing[0]} yet.`)) : '', p1: !sopSections.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.html.template.260af072d1", { defaultValue: "{{p0}}No SOP / training detail yet — the procedure, sample prep and calculation make it a trainable, auditable standard.", p0: _missing.length ? ' ' : '' }) : (`${_missing.length ? ' ' : ''}No SOP / training detail yet — the procedure, sample prep and calculation make it a trainable, auditable standard.`)) : '', p2: p.id }) : (`<div style="margin-top:12px;font-size:12px;color:var(--text-muted)">
          ${_missing.length ? `No ${_missing.length > 1 ? _missing.slice(0, -1).join(', ') + ' or ' + _missing[_missing.length - 1] : _missing[0]} yet.` : ''}${!sopSections.length ? `${_missing.length ? ' ' : ''}No SOP / training detail yet — the procedure, sample prep and calculation make it a trainable, auditable standard.` : ''}
          <a onclick="openParameterModal('${p.id}')" style="color:var(--primary);cursor:pointer;margin-left:2px">Add in Edit</a>
        </div>`)) : '', p17: sopSections.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.html.template.bcf11fe5bf", { defaultValue: "<div class=\"card\" style=\"margin-top:16px\"> <div class=\"card-header\"><h2>Method &amp; Training</h2></div> <div class=\"card-body\" style=\"display:flex;flex-direction:column;gap:16px\"> {{p0}} </div> </div>", p0: sopSections.map(([label, val, opts]) => `
          <div>
            <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px;font-weight:600;margin-bottom:5px">${label}</div>
            <div style="${opts.pre ? 'white-space:pre-wrap;' : ''}font-size:13.5px;line-height:1.55;color:var(--text)">${opts.html ? String(val) : esc(String(val))}</div>
          </div>`).join('') }) : (`
    <div class="card" style="margin-top:16px">
      <div class="card-header"><h2>Method &amp; Training</h2></div>
      <div class="card-body" style="display:flex;flex-direction:column;gap:16px">
        ${sopSections.map(([label, val, opts]) => `
          <div>
            <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px;font-weight:600;margin-bottom:5px">${label}</div>
            <div style="${opts.pre ? 'white-space:pre-wrap;' : ''}font-size:13.5px;line-height:1.55;color:var(--text)">${opts.html ? String(val) : esc(String(val))}</div>
          </div>`).join('')}
      </div>
    </div>`)) : '', p18: condSection, p19: _pmPanelsCardHtml(p, u.measurements), p20: typeof attachSectionHtml === 'function' ? attachSectionHtml('parameter', p.id) : '', p21: typeof renderNotebookHtml === 'function' ? renderNotebookHtml('parameter', p.id) : '', p22: typeof renderEntityAuditFooterHtml === 'function' ? renderEntityAuditFooterHtml('parameter', p.id, { historyJs: "_pmTab('history')" }) : '', p23: _pmLastTab === 'usage' ? '' : 'style="display:none"', p24: _pmUsageHtml(p), p25: _pmLastTab === 'history' ? '' : 'style="display:none"', p26: typeof flHistoryPanelHtml === 'function' ? flHistoryPanelHtml('parameter', p.id, { hostId: 'pm-history' }) : '' }) : (`
    <div class="breadcrumb">
      <a onclick="navigate('parameters')">Test Methods</a>
      <span class="sep">›</span>
      <span>${safeName}</span>
    </div>
    ${typeof flTalkBarHtml === 'function' ? flTalkBarHtml('parameter', p) : ''}

    <div class="tabs" id="pm-tabs">
      <div class="tab${['usage', 'history'].includes(_pmLastTab) ? '' : ' active'}" onclick="_pmTab('definition')">Definition</div>
      <div class="tab${_pmLastTab === 'usage' ? ' active' : ''}" onclick="_pmTab('usage')">Usage${flTabCount(_usageTests.length)}</div>
      <div class="tab${_pmLastTab === 'history' ? ' active' : ''}" onclick="_pmTab('history')" title="Every change: who, when, and what changed">${typeof flHistoryTabLabel === 'function' ? flHistoryTabLabel('parameter', p.id) : 'History'}</div>
    </div>

    <div id="pm-pane-definition" ${['usage', 'history'].includes(_pmLastTab) ? 'style="display:none"' : ''}>
    <div class="card">
      <div class="card-body">
        <div style="display:flex;gap:14px;align-items:flex-start">
          ${coverThumbDetail(p)}
          <div style="min-width:0;flex:1">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <span onclick="event.stopPropagation()">${typeof favStarHtml === 'function' ? favStarHtml('parameter', p.id) : ''}</span>
              <h1 style="margin:0;font-size:22px;font-weight:600">${safeName}</h1>
              ${p.retired ? `<span class="badge" style="background:var(--dk-raised, #f1f5f9);color:var(--dk-faint, #94a3b8)">retired</span>` : ''}
              ${p.approvedBy ? `<span class="badge badge-blue fl-val" title="Approved by">✓ ${esc(p.approvedBy)}</span>` : ''}
            </div>
            ${p.uid ? `<div style="font-family:monospace;font-size:11.5px;color:var(--text-muted);margin-top:6px">${esc(p.uid)} · updated ${shortDate(p.updatedAt || p.createdAt)}</div>` : ''}
          </div>
        </div>
      </div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-header"><h2>Definition</h2></div>
      <div class="card-body">
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:14px">
          ${facts.map(f => `
            <div style="padding:10px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px">
              <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px;font-weight:600">${f.label}</div>
              <div style="font-size:14px;font-weight:500;margin-top:3px;color:var(--text)">${f.value}</div>
            </div>`).join('')}
        </div>
        ${(() => {
          // A ranked method's grading scale, in order, with the spec's passing
          // grades shaded (13u) — the scale was only named in the Edit form.
          if (p.type !== 'ordinal') return '';
          if (typeof _trSyncCustomScales === 'function') _trSyncCustomScales();
          const sc = p.scaleKey && typeof TEST_ORDINAL_SCALES !== 'undefined' ? TEST_ORDINAL_SCALES[p.scaleKey] : null;
          const grades = (Array.isArray(p.customScale) && p.customScale.length) ? p.customScale : (sc ? sc.values : null);
          const fl = (p.acceptanceCriteria && p.acceptanceCriteria.minValue) || null;
          return `<div style="margin-top:14px;padding:10px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px">
            <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px;font-weight:600">Grading scale${grades ? ` · ${esc(Array.isArray(p.customScale) && p.customScale.length ? 'custom' : sc.label)} · ${grades.length} grades` : ''}</div>
            ${grades ? _pmScaleChipsHtml(grades, fl) : `<div style="font-size:12.5px;color:var(--dk-amber-fg, #b45309);margin-top:4px">No scale set — readings can't be ranked or checked against a floor. Edit the method to pick one, or define a custom scale.</div>`}
          </div>`;
        })()}
        ${(_missing.length || !sopSections.length) ? `<div style="margin-top:12px;font-size:12px;color:var(--text-muted)">
          ${_missing.length ? `No ${_missing.length > 1 ? _missing.slice(0, -1).join(', ') + ' or ' + _missing[_missing.length - 1] : _missing[0]} yet.` : ''}${!sopSections.length ? `${_missing.length ? ' ' : ''}No SOP / training detail yet — the procedure, sample prep and calculation make it a trainable, auditable standard.` : ''}
          <a onclick="openParameterModal('${p.id}')" style="color:var(--primary);cursor:pointer;margin-left:2px">Add in Edit</a>
        </div>` : ''}
      </div>
    </div>

    ${sopSections.length ? `
    <div class="card" style="margin-top:16px">
      <div class="card-header"><h2>Method &amp; Training</h2></div>
      <div class="card-body" style="display:flex;flex-direction:column;gap:16px">
        ${sopSections.map(([label, val, opts]) => `
          <div>
            <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px;font-weight:600;margin-bottom:5px">${label}</div>
            <div style="${opts.pre ? 'white-space:pre-wrap;' : ''}font-size:13.5px;line-height:1.55;color:var(--text)">${opts.html ? String(val) : esc(String(val))}</div>
          </div>`).join('')}
      </div>
    </div>` : ''}

    ${condSection}

    ${_pmPanelsCardHtml(p, u.measurements)}

    ${typeof attachSectionHtml === 'function' ? attachSectionHtml('parameter', p.id) : ''}
    ${typeof renderNotebookHtml === 'function' ? renderNotebookHtml('parameter', p.id) : ''}
    ${typeof renderEntityAuditFooterHtml === 'function' ? renderEntityAuditFooterHtml('parameter', p.id, { historyJs: "_pmTab('history')" }) : ''}
    </div>

    <div id="pm-pane-usage" ${_pmLastTab === 'usage' ? '' : 'style="display:none"'}>
      ${_pmUsageHtml(p)}
    </div>
    <div id="pm-pane-history" ${_pmLastTab === 'history' ? '' : 'style="display:none"'}>
      ${typeof flHistoryPanelHtml === 'function' ? flHistoryPanelHtml('parameter', p.id, { hostId: 'pm-history' }) : ''}
    </div>
  `));

  if (typeof attachRenderInto === 'function') {
    requestAnimationFrame(() => {
      attachRenderInto(`attach-list-${p.id}`, 'parameter', p.id);
    });
  }
  requestAnimationFrame(() => { if (typeof _usageWireTables === 'function' && typeof _usageTables === 'function') _usageWireTables(_usageTables('pm', 'pm')); });
}

// ============================================================
// EXAMPLES PICKER — "Examples" modal
// ============================================================
// Mirrors the Equipment / Step Presets / Test Panels examples pickers.
// Curated content lives in data/test-method-examples.json. Each picked
// entry lands as a new db.parameters row via createParameter. The
// existing Test Panels examples importer (in templates.js) also benefits
// from a richer library — once a user imports method examples, the
// Panels importer's _tmplResolveParameterId finds them by name and
// links instead of minting new records.

let _paramExamplesCache = null;
let _paramExamplesSelectedKeys = new Set();
let _paramExamplesPreviewKey = null;
let _paramExamplesCategoryFilter = null;
let _paramExamplesSearchQuery = '';
let _paramExamplesHideInLib = false;
let _paramLastImportedId = null;

async function _loadParameterExamples() {
  if (_paramExamplesCache) return _paramExamplesCache;
  try {
    const res = await fetch('data/test-method-examples.json', { cache: 'reload' });
    if (!res.ok) throw new Error('fetch failed: ' + res.status);
    _paramExamplesCache = await res.json();
    return _paramExamplesCache;
  } catch (e) {
    console.error('Failed to load example test methods', e);
    return null;
  }
}

async function openParameterExamplesPicker() {
  _paramExamplesSelectedKeys = new Set();
  _paramExamplesPreviewKey = null;
  _paramExamplesCategoryFilter = null;
  _paramExamplesSearchQuery = '';
  _paramExamplesHideInLib = false;
  if (typeof flExResetSession === 'function') flExResetSession();
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.dialog.modal.52f9416df0", { defaultValue: "⊞ Example test methods" }) : ('⊞ Example test methods')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.dialog.modal.3190f30897", { defaultValue: "<div style=\"padding:40px;text-align:center;color:var(--dk-muted, #64748b)\">Loading examples…</div>" }) : (`<div style="padding:40px;text-align:center;color:var(--dk-muted, #64748b)">Loading examples…</div>`)), () => _importSelectedParameterExamples(), /*wide*/ true, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.dialog.modal.e6d3dfc5f0", { defaultValue: "⇣ Import selected" }) : ('⇣ Import selected')));
  const data = await _loadParameterExamples();
  const modalBody = document.querySelector('.modal-body');
  if (!modalBody) return;
  if (!data) {
    modalBody.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.html.template.467bff8a2b", { defaultValue: "<div style=\"padding:40px;text-align:center;color:var(--dk-red-fg, #b91c1c)\">Couldn't load examples. Check the browser console for details.</div>" }) : (`<div style="padding:40px;text-align:center;color:var(--dk-red-fg, #b91c1c)">Couldn't load examples. Check the browser console for details.</div>`));
    return;
  }
  modalBody.innerHTML = _renderParameterExamplesPickerBody(data);
}

function _paramExamplesFilterList(data) {
  let list = data.methods || [];
  if (_paramExamplesCategoryFilter) list = list.filter(m => m.category === _paramExamplesCategoryFilter);
  const q = (_paramExamplesSearchQuery || '').trim().toLowerCase();
  if (q) {
    list = list.filter(m => {
      // analyte included so searching the PROPERTY ("viscosity") surfaces every
      // instrument-specific method for it, not just the ones with it in the name.
      const fields = [m.name, m.analyte, m.category, m.defaultUnit, m.defaultMethod, m.specRaw, m.notes].filter(Boolean).join(' ').toLowerCase();
      return fields.includes(q);
    });
  }
  if (_paramExamplesHideInLib) { const idx = flExLibIndex(db.parameters); list = list.filter(m => !flExInLib(m, idx)); }
  // Category (pill order) → analyte → name, so the analyte blocks below come
  // out A–Z and the methods inside each block too (build 32r).
  return flExSort(list, data.categories, m => m.category, m => (m.analyte || '').trim() || '\uffff');
}

// Group the left card by ANALYTE (the property measured), not by file order.
// With 130+ examples the useful question is "what measures viscosity?" — and
// the answer spans instruments (Brookfield / Ford cup / Krebs / Zahn /
// kinematic) that sort nowhere near each other by name. Grouping by analyte
// puts them in one block. Single-method analytes render as a plain row (a
// header for a group of one is just noise). In the unfiltered All view each
// category gets a heading above its analyte blocks (build 32r).
function _paramExamplesListHtml(methods) {
  const idx = flExLibIndex(db.parameters);
  const analyteBlocks = (ms) => {
    const byAnalyte = new Map();
    ms.forEach(m => {
      const a = (m.analyte || '').trim() || '—';
      if (!byAnalyte.has(a)) byAnalyte.set(a, []);
      byAnalyte.get(a).push(m);
    });
    return [...byAnalyte.entries()].map(([analyte, list]) => {
      if (list.length < 2) return list.map(m => _paramExampleRowHtml(m, idx)).join('');
      return `<div class="param-ex-group" style="margin:6px 0 2px;padding:3px 8px;font-size:10.5px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;display:flex;align-items:center;gap:6px">
        <span>${esc(analyte)}</span>
        <span style="font-weight:400;color:var(--dk-faint, #cbd5e1)">${list.length}</span>
      </div>${list.map(m => _paramExampleRowHtml(m, idx)).join('')}`;
    }).join('');
  };
  if (_paramExamplesCategoryFilter) return analyteBlocks(methods);
  const byCat = new Map();
  methods.forEach(m => { const c = m.category || 'Other'; if (!byCat.has(c)) byCat.set(c, []); byCat.get(c).push(m); });
  return [...byCat.entries()].map(([cat, ms]) =>
    `<div class="fl-ex-group"><span>${esc(cat)}</span><span class="fl-ex-group-n">${ms.length}</span></div>${analyteBlocks(ms)}`).join('');
}

function _paramExamplesSetHideInLib(on) {
  _paramExamplesHideInLib = !!on;
  // Hidden rows must not be imported unseen: hiding un-ticks them (32w).
  if (on && _paramExamplesCache) { const idx = flExLibIndex(db.parameters); (_paramExamplesCache.methods || []).forEach(x => { if (flExInLib(x, idx)) _paramExamplesSelectedKeys.delete(x.key); }); }
  _paramExamplesPreviewKey = null;
  const body = document.querySelector('.modal-body');
  if (body && _paramExamplesCache) body.innerHTML = _renderParameterExamplesPickerBody(_paramExamplesCache);
}

function _renderParameterExamplesPickerBody(data) {
  const methods = _paramExamplesFilterList(data);
  const selCount = _paramExamplesSelectedKeys.size;

  const pills = [
    { key: null, label: `All (${data.methods.length})` },
    ...data.categories.map(cat => ({
      key: cat,
      label: `${cat} (${data.methods.filter(m => m.category === cat).length})`,
    })),
  ].map(p => {
    const on = (_paramExamplesCategoryFilter || null) === (p.key || null);
    const safe = p.key ? escJsAttr(p.key) : '';
    return `<button class="ing-filter-chip${on ? ' on' : ''}" onclick="_paramExamplesSetCategory(${p.key ? `'${safe}'` : 'null'})">${esc(p.label)}</button>`;
  }).join('');

  const listItems = _paramExamplesListHtml(methods);
  const _libIdx = flExLibIndex(db.parameters);
  const _nInLib = (data.methods || []).filter(m => flExInLib(m, _libIdx)).length;

  const previewItem = methods.find(m => m.key === _paramExamplesPreviewKey) || methods[0];
  if (previewItem && !_paramExamplesPreviewKey) _paramExamplesPreviewKey = previewItem.key;
  const previewHtml = previewItem ? _renderParameterExamplePreview(previewItem) :
    `<div style="padding:30px;text-align:center;color:var(--dk-faint, #94a3b8);font-size:12.5px">No methods match the current filter.</div>`;

  return `
    <div style="padding:10px 14px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:8px;margin-bottom:14px;font-size:12px;color:var(--dk-amber-fg, #78350f);line-height:1.5">
      <strong><span class="fl-warn" aria-hidden="true"></span> Example methods, not authoritative specs.</strong>
      Method references are typical for the category — verify the unit, standard, and spec range against the current edition and your own product's QA spec before relying on these.
    </div>

    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">${pills}</div>

    <div style="margin-bottom:10px;display:flex;align-items:center;gap:12px">
      <input id="param-ex-search" type="text" placeholder="Search methods…" value="${esc(_paramExamplesSearchQuery)}" oninput="_paramExamplesSetSearch(this.value)" style="flex:1;min-width:0;padding:6px 10px;border:1px solid var(--border);border-radius:10px;font-size:13px" />
      ${flExLibToggleHtml(_nInLib, _paramExamplesHideInLib, '_paramExamplesSetHideInLib')}
    </div>

    <div style="display:grid;grid-template-columns:minmax(280px,1fr) minmax(360px,1.4fr);gap:14px;height:55vh;min-height:300px">
      <div id="param-ex-list" style="overflow-y:auto;min-height:0;border:1px solid var(--border);border-radius:8px;padding:6px;background:var(--dk-subtle, #fafbff)">
        ${listItems || `<div style="padding:20px;text-align:center;color:var(--dk-faint, #94a3b8)">No methods match the current filter.</div>`}
      </div>
      <div id="param-ex-preview" style="overflow-y:auto;min-height:0;border:1px solid var(--border);border-radius:8px;padding:14px;background:var(--dk-surface, #fff)">
        ${previewHtml}
      </div>
    </div>

    <div style="margin-top:12px;padding:8px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px;font-size:12px;color:var(--dk-text-3, #475569);display:flex;align-items:center;gap:10px">
      <strong id="param-ex-selcount" style="color:${selCount ? 'var(--dk-sky-fg, #0369a1)' : 'var(--dk-faint, #94a3b8)'}">${selCount}</strong>
      <span id="param-ex-selword">method${selCount === 1 ? '' : 's'} selected for import.</span>
      <span style="margin-left:auto;color:var(--dk-faint, #94a3b8);font-size:11px">Imported methods become regular Test Method records you can edit, rename, or delete.</span>
    </div>
  `;
}

function _paramExampleRowHtml(m, idx) {
  const inLib = flExInLib(m, idx || flExLibIndex(db.parameters));
  const checked = _paramExamplesSelectedKeys.has(m.key);
  const isPreview = _paramExamplesPreviewKey === m.key;
  const safe = escJsAttr(m.key);
  const condBits = [];
  if (m.defaultUnit) condBits.push(esc(m.defaultUnit));
  if (m.defaultMethod) condBits.push(esc(m.defaultMethod));
  return `<div class="param-ex-row${isPreview ? ' preview' : ''}${inLib ? ' fl-ex-row-inlib' : ''}" data-key="${esc(m.key)}" onclick="_paramExamplesPreview('${safe}')" style="display:flex;gap:10px;padding:10px 12px;cursor:pointer;border-radius:6px;border:1px solid ${isPreview ? '#bfdbfe' : 'transparent'};background:${isPreview ? 'var(--dk-blue-bg, #eff6ff)' : (checked ? 'var(--dk-amber-bg, #fffbeb)' : 'transparent')};margin-bottom:4px">
    <input type="checkbox" ${checked ? 'checked' : ''} onclick="event.stopPropagation();_paramExamplesToggle('${safe}')" style="margin-top:2px;width:14px;height:14px;cursor:pointer" />
    <div style="flex:1;min-width:0">
      <div style="font-size:13px;font-weight:600;color:var(--dk-text, #0f172a);line-height:1.3">${esc(m.name)}${inLib ? flExInLibBadgeHtml() : ''}</div>
      ${condBits.length ? `<div style="font-size:11.5px;color:var(--dk-muted, #64748b);line-height:1.4;margin-top:2px">${condBits.join(' · ')}</div>` : ''}
      <div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:3px">${esc(m.category)}${m.specRaw ? ` · spec ${esc(m.specRaw)}` : ''}</div>
    </div>
  </div>`;
}

function _renderParameterExamplePreview(m) {
  if (!m) return '';
  const rows = [
    ['Category',       m.category],
    ['Measurement type', _PARAM_TYPE_LABELS[m.type] || m.type || 'scalar'],
    ['Default unit',   m.defaultUnit],
    ['Default method', m.defaultMethod],
    ['Acceptance',     m.specRaw],
  ].filter(([, v]) => v);
  const specTable = rows.length ? `
    <table style="width:100%;border-collapse:collapse;margin-top:8px">
      <tbody>${rows.map(([k, v]) => `<tr>
        <td style="padding:4px 8px;font-size:11.5px;color:var(--dk-muted, #64748b);width:38%;vertical-align:top">${esc(k)}</td>
        <td style="padding:4px 8px;font-size:12px;color:var(--dk-text, #0f172a)${k === 'Acceptance' ? ';font-family:ui-monospace,Menlo,monospace' : ''}">${esc(String(v))}</td>
      </tr>`).join('')}</tbody>
    </table>` : '';
  return `
    <div style="margin-bottom:6px;display:flex;align-items:flex-start;justify-content:space-between;gap:10px">
      <div style="min-width:0;flex:1">
        <div style="font-size:14px;font-weight:600;color:var(--dk-text, #0f172a)">${esc(m.name)}${flExInLib(m, flExLibIndex(db.parameters)) ? flExInLibBadgeHtml() : ''}</div>
      </div>
      <span class="badge badge-blue fl-val" style="font-size:11px;white-space:nowrap">${esc(m.category)}</span>
    </div>
    ${specTable}
    ${m.samplePrep ? `<div style="margin-top:10px;padding:8px 10px;background:var(--dk-sky-bg, #f0f9ff);border-left:3px solid #38bdf8;border-radius:4px;font-size:11.5px;color:var(--dk-sky-fg, #075985);line-height:1.5">
      <strong style="color:var(--dk-sky-fg, #0369a1)">Sample prep:</strong> ${esc(m.samplePrep)}
    </div>` : ''}
    ${m.notes ? `<div style="margin-top:10px;padding:8px 10px;background:var(--dk-subtle, #f8fafc);border-left:3px solid var(--dk-line, #cbd5e1);border-radius:4px;font-size:11.5px;color:var(--dk-text-3, #475569);line-height:1.5">
      <strong style="color:var(--dk-text-2, #334155)">Notes:</strong> ${esc(m.notes)}
    </div>` : ''}
    <div style="margin-top:10px;padding:6px 10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:11px;color:var(--dk-amber-fg, #78350f)">
      Verify the unit, standard reference, and acceptance range against the current edition and your own product spec.
    </div>`;
}

function _paramExamplesSetCategory(cat) {
  _paramExamplesCategoryFilter = cat || null;
  _paramExamplesPreviewKey = null;
  const body = document.querySelector('.modal-body');
  if (body && _paramExamplesCache) body.innerHTML = _renderParameterExamplesPickerBody(_paramExamplesCache);
}

function _paramExamplesSetSearch(q) {
  _paramExamplesSearchQuery = q || '';
  if (!_paramExamplesCache) return;
  const methods = _paramExamplesFilterList(_paramExamplesCache);
  if (!methods.find(m => m.key === _paramExamplesPreviewKey)) {
    _paramExamplesPreviewKey = methods[0]?.key || null;
  }
  const listEl = document.getElementById('param-ex-list');
  if (listEl) {
    listEl.innerHTML = methods.length
      ? _paramExamplesListHtml(methods)
      : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.html.template.4facf8b1a2", { defaultValue: "<div style=\"padding:20px;text-align:center;color:var(--dk-faint, #94a3b8)\">No methods match.</div>" }) : (`<div style="padding:20px;text-align:center;color:var(--dk-faint, #94a3b8)">No methods match.</div>`));
  }
  const previewEl = document.getElementById('param-ex-preview');
  if (previewEl) {
    const preview = methods.find(m => m.key === _paramExamplesPreviewKey);
    previewEl.innerHTML = preview ? _renderParameterExamplePreview(preview) :
      (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.html.template.cd06581244", { defaultValue: "<div style=\"padding:30px;text-align:center;color:var(--dk-faint, #94a3b8);font-size:12.5px\">No methods match.</div>" }) : (`<div style="padding:30px;text-align:center;color:var(--dk-faint, #94a3b8);font-size:12.5px">No methods match.</div>`));
  }
}

function _paramExamplesPreview(key) {
  _paramExamplesPreviewKey = key;
  if (!_paramExamplesCache) return;
  const methods = _paramExamplesFilterList(_paramExamplesCache);
  const preview = methods.find(m => m.key === key);
  const previewEl = document.getElementById('param-ex-preview');
  if (previewEl && preview) {
    previewEl.innerHTML = _renderParameterExamplePreview(preview);
    previewEl.scrollTop = 0;
  }
  document.querySelectorAll('.param-ex-row').forEach(row => {
    const rowKey = row.getAttribute('data-key');
    const isPreview = rowKey === key;
    const isSelected = _paramExamplesSelectedKeys.has(rowKey);
    row.style.background = isPreview ? 'var(--dk-blue-bg, #eff6ff)' : (isSelected ? 'var(--dk-amber-bg, #fffbeb)' : 'transparent');
    row.style.borderColor = isPreview ? 'var(--dk-blue-line, #bfdbfe)' : 'transparent';
  });
}

function _paramExamplesToggle(key) {
  if (_paramExamplesSelectedKeys.has(key)) _paramExamplesSelectedKeys.delete(key);
  else _paramExamplesSelectedKeys.add(key);
  const ex = (_paramExamplesCache?.methods || []).find(m => m.key === key);
  flExWarnIfInLib(ex, flExLibIndex(db.parameters), _paramExamplesSelectedKeys.has(key));
  document.querySelectorAll('.param-ex-row').forEach(row => {
    const rowKey = row.getAttribute('data-key');
    const isPreview = _paramExamplesPreviewKey === rowKey;
    const isSelected = _paramExamplesSelectedKeys.has(rowKey);
    row.style.background = isPreview ? 'var(--dk-blue-bg, #eff6ff)' : (isSelected ? 'var(--dk-amber-bg, #fffbeb)' : 'transparent');
    const cb = row.querySelector('input[type="checkbox"]');
    if (cb) cb.checked = isSelected;
  });
  const sel = document.getElementById('param-ex-selcount');
  if (sel) {
    const n = _paramExamplesSelectedKeys.size;
    sel.textContent = String(n);
    sel.style.color = n ? 'var(--dk-sky-fg, #0369a1)' : 'var(--dk-faint, #94a3b8)';
    const lbl = document.getElementById('param-ex-selword');
    if (lbl) lbl.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.text.assigned.1f09fa6c54", { defaultValue: "method{{p0}} selected for import.", p0: n === 1 ? '' : 's' }) : (`method${n === 1 ? '' : 's'} selected for import.`));
  }
}

function _importSelectedParameterExamples() {
  if (!_paramExamplesCache || !_paramExamplesSelectedKeys.size) {
    flRefuse('Tick at least one method to import.');
    return false;
  }
  const picks = _paramExamplesCache.methods.filter(m => _paramExamplesSelectedKeys.has(m.key));
  let imported = 0;
  let lastId = null;
  picks.forEach(m => {
    const type = m.type || 'scalar';
    const specRaw = m.specRaw || '';
    // An ordinal spec (">=4B") only resolves against its scale — parsed with
    // none, every graded example imported with no acceptance criteria.
    const scaleKey = (type === 'ordinal' && m.scaleKey && typeof TEST_ORDINAL_SCALES !== 'undefined' && TEST_ORDINAL_SCALES[m.scaleKey]) ? m.scaleKey : '';
    const acceptanceCriteria = specRaw && typeof _parseSpec === 'function'
      ? _parseSpec(specRaw, type, scaleKey ? TEST_ORDINAL_SCALES[scaleKey].values : null)
      : null;
    const created = createParameter({
      exampleKey: m.key,   // "In library" survives a later rename (32r)
      name: m.name,
      // The curated analyte is the whole point of importing an example: it's the
      // PROPERTY (Viscosity) behind an instrument-specific name (Viscosity (Ford
      // cup #4)), so imported methods group with each other and with the user's
      // own. Fall back to the same derivation the Method modal uses, so an
      // example without a curated analyte still lands with a sensible one
      // instead of blank (the modal's auto-derive only fires on typing).
      analyte: m.analyte || (typeof _pmDeriveAnalyte === 'function' ? _pmDeriveAnalyte(m.name) : ''),
      category: m.category || '',
      type, scaleKey,
      defaultUnit:   m.defaultUnit   || '',
      defaultMethod: m.defaultMethod || '',
      // The curated instrument is what lets a Test Report DERIVE which
      // equipment produced each measurement (js/views/testing.js
      // _trMeasInstrument). Example names are curated to match the Equipment
      // example library verbatim, so resolve to a live record when one exists —
      // storing the id keeps the link across a later rename.
      equipment: m.equipment || '',
      equipmentId: (() => {
        const nm = (m.equipment || '').trim().toLowerCase();
        if (!nm) return '';
        const hit = (db.equipment || []).find(e => e && (e.name || '').trim().toLowerCase() === nm);
        return hit ? hit.id : '';
      })(),
      specRaw, acceptanceCriteria,
      sopText:    m.sopText    || '',
      samplePrep: m.samplePrep || '',
      notes:      m.notes      || '',
      // Declared run conditions (heating rate, which heat, …). The importer
      // hand-maps fields rather than spreading, so this must be listed or the
      // seeded conditions silently drop on import.
      conditions: Array.isArray(m.conditions) ? m.conditions : [],
    });
    if (created) { imported++; lastId = created.id; }
  });
  _paramLastImportedId = lastId;
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.parameters.message.toast.226f46916b", { defaultValue: "Imported {{p0}} example method{{p1}} into your library. Each is editable — adjust unit, standard reference, and spec to match your product's QA criteria.", p0: imported, p1: imported === 1 ? '' : 's' }) : (`Imported ${imported} example method${imported === 1 ? '' : 's'} into your library.\n\nEach is editable — adjust unit, standard reference, and spec to match your product's QA criteria.`)));
  renderParameters();
  if (lastId) {
    requestAnimationFrame(() => {
      const row = document.querySelector(`[data-row-id="${lastId}"]`);
      if (row) { row.scrollIntoView({ behavior: 'smooth', block: 'center' }); row.style.transition = 'background 1.5s'; row.style.background = 'var(--dk-amber-bg, #fffbeb)'; setTimeout(() => row.style.background = '', 1800); }
    });
  }
}
