var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// EQUIPMENT — the Instruments library. A piece of Equipment is
// the canonical record for one instrument (viscometer, oven,
// balance…): name, model, serial, manufacturer, location, owner,
// service status, notes, plus per-record attachments (calibration
// certs, setup photos). Test Panels and Step Presets reference it
// from their instruments[] via a stable equipmentId; the inline
// entry keeps a name/model snapshot so it still renders if the
// record is deleted, and renaming the record never detaches a
// panel. Test Methods loosely reference equipment by name.
//
// This is Tier 2 of the instruments work (the inline instruments[]
// shipped first). Calibration / maintenance tracking is
// intentionally deferred — this is the registry + linking layer.
//
// CRUD lives in db.js (createEquipment / updateEquipment /
// deleteEquipment / getEquipment / duplicateEquipment).
// ============================================================

const _EQUIP_STATUSES = ['In service', 'Out of service', 'Retired'];
const _EQUIP_STATUS_STYLE = {
  'In service':     'background:var(--dk-green-bg2, #dcfce7);color:var(--dk-green-fg, #15803d)',
  'Out of service': 'background:var(--dk-amber-bg2, #fef3c7);color:var(--dk-amber-fg, #b45309)',
  'Retired':        'background:var(--dk-raised, #f1f5f9);color:var(--dk-muted, #64748b)',
};

// Broad equipment-type buckets, used to seed the modal picker, drive list
// filter chips, and group the examples library. Free-text overrides are
// supported via otherSelectHtml, so a record can land outside any of these.
const _EQUIP_CATEGORIES = [
  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.equipment.ui.var.bf4a4ca3e6", { defaultValue: "Mixing & dispersion" }) : ('Mixing & dispersion')),
  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.equipment.ui.var.96e5eec96f", { defaultValue: "Viscometers & rheology" }) : ('Viscometers & rheology')),
  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.equipment.ui.var.9dbf4f52f0", { defaultValue: "Measurement & gauges" }) : ('Measurement & gauges')),
  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.equipment.ui.var.55ded93f03", { defaultValue: "Balances & weighing" }) : ('Balances & weighing')),
  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.equipment.ui.var.19711e9c29", { defaultValue: "Conditioning & environment" }) : ('Conditioning & environment')),
  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.equipment.ui.var.ca4ce83c65", { defaultValue: "Particle & surface" }) : ('Particle & surface')),
  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.equipment.ui.var.e436f283ff", { defaultValue: "Optical & color" }) : ('Optical & color')),
  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.equipment.ui.var.4eb3881674", { defaultValue: "Mechanical testing" }) : ('Mechanical testing')),
  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.equipment.ui.var.fb3e0365f7", { defaultValue: "Analytical" }) : ('Analytical')),
];

// ── Equipment visual identity ──────────────────────────────────────────────
// Equipment seldom has a setup photo, so a category-keyed monogram tile gives
// every record a consistent visual anchor across the list, cards, detail header
// and the Step / Step-Preset equipment pickers. A real cover photo (coverThumb)
// always wins. Mirrors the people-avatar pattern (deterministic colour + short
// code) rather than a per-category icon set, so custom user-typed categories
// still get a stable tile and no new image assets are needed.
const _EQUIP_CAT_GLYPH = {
  'Mixing & dispersion':        { abbrev: 'MX', tone: 0 },
  'Viscometers & rheology':     { abbrev: 'VR', tone: 1 },
  'Measurement & gauges':       { abbrev: 'MG', tone: 2 },
  'Balances & weighing':        { abbrev: 'BW', tone: 6 },
  'Conditioning & environment': { abbrev: 'CE', tone: 3 },
  'Particle & surface':         { abbrev: 'PS', tone: 4 },
  'Optical & color':            { abbrev: 'OC', tone: 5 },
  'Mechanical testing':         { abbrev: 'MT', tone: 6 },
  'Analytical':                 { abbrev: 'AN', tone: 7 },
};
// Muted single-hue {bg,fg} pairs — light fill, dark text (badge styling).
const _EQUIP_GLYPH_TONES = [
  { bg: '#eef2ff', fg: '#4338ca' }, // indigo
  { bg: '#ccfbf1', fg: '#0f766e' }, // teal
  { bg: '#fef3c7', fg: '#92400e' }, // amber
  { bg: '#e0f2fe', fg: '#075985' }, // sky
  { bg: '#f3e8ff', fg: '#6b21a8' }, // purple
  { bg: '#fce7f3', fg: '#9d174d' }, // pink
  { bg: '#e2e8f0', fg: '#334155' }, // slate
  { bg: '#dcfce7', fg: '#166534' }, // green
];

// Pure: category → { abbrev, bg, fg }. Canonical categories use a curated code;
// custom ones get word-initials + a hashed tone (stable per string); empty
// category returns abbrev:'' (caller falls back to the record name's initials).
function equipmentCategoryGlyph(category) {
  const cat = String(category || '').trim();
  if (!cat) return { abbrev: '', bg: '#f1f5f9', fg: '#64748b' };
  const canon = _EQUIP_CAT_GLYPH[cat];
  if (canon) return Object.assign({ abbrev: canon.abbrev }, _EQUIP_GLYPH_TONES[canon.tone]);
  const words = cat.split(/[\s&/]+/).filter(Boolean);
  const abbrev = (words.slice(0, 2).map(w => w[0]).join('') || cat[0]).toUpperCase();
  let h = 0; for (let i = 0; i < cat.length; i++) h = (h * 31 + cat.charCodeAt(i)) >>> 0;
  return Object.assign({ abbrev }, _EQUIP_GLYPH_TONES[h % _EQUIP_GLYPH_TONES.length]);
}

// DOM thumb for an equipment record at `size` px. Cover photo wins; else a
// category monogram tile; else (no category) the record name's initials.
function equipmentCoverHtml(e, size, opts) {
  size = size || 40; opts = opts || {};
  const radius = opts.radius != null ? opts.radius : 6;
  const base = `width:${size}px;height:${size}px;border-radius:${radius}px;flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;vertical-align:middle;overflow:hidden`;
  if (e && e.coverThumb) {
    return `<img src="${esc(e.coverThumb)}" alt="" style="${base};object-fit:cover;border:1px solid var(--border)" />`;
  }
  const g = equipmentCategoryGlyph(e && e.category);
  let abbrev = g.abbrev;
  if (!abbrev) {
    const nm = String((e && e.name) || '').trim();
    abbrev = (nm.replace(/[^A-Za-z0-9]/g, '').slice(0, 2) || nm.slice(0, 2) || '—').toUpperCase();
  }
  const title = (e && e.category) || (e && e.name) || flMsg('ui.col.equipment', null, 'Equipment');
  return `<span style="${base};background:${g.bg};color:${g.fg}" title="${esc(title)}"><span style="font-size:${Math.round(size * 0.34)}px;font-weight:700;letter-spacing:.02em;font-family:ui-monospace,Menlo,monospace">${esc(abbrev)}</span></span>`;
}

let _equipSearchQuery = '';
let _equipFavOnly = false;
let _equipCategoryFilter = new Set(); // empty = all (multi-select)
let _equipViewMode = lsNormalizeViewMode(localStorage.getItem('formlab_equip_view_mode'), 'table');
// Pro cross-device view-pref sync: re-read after a cloud pull mirrors the value in.
try { if (typeof registerViewPrefRehydrator === 'function') registerViewPrefRehydrator(function () { _equipViewMode = lsNormalizeViewMode(localStorage.getItem('formlab_equip_view_mode'), 'table'); }); } catch (_) {}

function toggleEquipFavOnly() {
  _equipFavOnly = !_equipFavOnly;
  renderEquipment();
}

function setEquipViewMode(mode) {
  const next = (mode === 'cards' || mode === 'table') ? mode : 'table';
  if (next === _equipViewMode) return;
  _equipViewMode = next;
  if (typeof saveViewPref === 'function') saveViewPref('formlab_equip_view_mode', next);
  else { try { localStorage.setItem('formlab_equip_view_mode', next); } catch (_) {} }
  renderEquipment();
}

function _equipViewToggleHtml() {
  return `<div class="view-toggle" role="group" aria-label="${flMsg('ui.toolbar.view_mode', null, "View mode")}">
    ${[['table', flMsg('ui.toolbar.table', null, 'Table')], ['cards', flMsg('ui.toolbar.cards', null, 'Cards')]].map(([m, lbl]) =>
      `<button class="view-toggle-btn${_equipViewMode === m ? ' on' : ''}" onclick="setEquipViewMode('${m}')">${lbl}</button>`
    ).join('')}
  </div>`;
}

// Which panels / step presets / methods / formulas / batches reference
// this equipment. Prefers the stable equipmentId; falls back to name
// match so legacy / unresolved inline entries still count.
//
// Each match category is a separate list so the "Used in" card on the
// detail page can group by entity type — clicking through opens the
// referencing record. A formulation/batch counts once even if multiple
// steps reference the same equipment.
// equipment id → Set(report ids) from each measurement's RESOLVED instrument,
// built once and reused for ~1 s so a list render (cards + sort) scans the
// readings once instead of once per unit per comparison.
let _equipRepIdx = null;
function _equipReportIndex() {
  const now = Date.now();
  if (_equipRepIdx && now - _equipRepIdx.at < 1000 && _equipRepIdx.n === (db.testResults || []).length) return _equipRepIdx.map;
  const map = new Map();
  const byName = new Map((db.equipment || []).map(e => [(e.name || '').trim().toLowerCase(), e.id]));
  (db.testResults || []).forEach(tr => (tr.measurements || []).forEach(m => {
    let r = null; try { r = (typeof _trMeasInstrument === 'function') ? _trMeasInstrument(m, tr) : null; } catch (_) { r = null; }
    [r, ...(Array.isArray(m && m.alsoUsed) ? m.alsoUsed : [])].forEach(x => {
      const eid = x && (x.equipmentId || byName.get((x.name || '').trim().toLowerCase()));
      if (!eid) return;
      if (!map.has(eid)) map.set(eid, new Set());
      map.get(eid).add(tr.id);
    });
  }));
  _equipRepIdx = { at: now, n: (db.testResults || []).length, map };
  return map;
}

function _equipUsage(e) {
  if (!e) return { panels: [], presets: [], methods: [], formulas: [], batches: [], tests: [] };
  const id = e.id;
  const nm = (e.name || '').trim().toLowerCase();

  // Matches an instrument-list entry: either the stored equipmentId hit,
  // or the legacy name matches (case-insensitive, exact).
  const instMatch = (arr) => (arr || []).some(x =>
    (x.equipmentId && x.equipmentId === id) ||
    (!x.equipmentId && (x.name || '').trim().toLowerCase() === nm));
  // Matches a single equipment string field: prefers the linked id, falls
  // back to exact (case-insensitive) name equality. Legacy free-text that
  // happens to mention the equipment name in a longer string is NOT counted
  // here — it would create too many false positives for one-word names.
  const fieldMatch = (eqId, eqName) =>
    (eqId && eqId === id) || (!eqId && nm && (eqName || '').trim().toLowerCase() === nm);

  // A step (and a Step Preset) can use several pieces of equipment: the legacy
  // single equipment/equipmentId holds only the FIRST, so the rest live only in
  // equipmentList and went uncounted (35w).
  const stepMatch = (s) => !!s && (fieldMatch(s.equipmentId, s.equipment) ||
    (Array.isArray(s.equipmentList) && s.equipmentList.some(x => x && fieldMatch(x.equipmentId, x.name))));

  const panels  = (db.templates || []).filter(t => instMatch(t.instruments));
  const presets = (db.procedureTemplates || []).filter(t =>
    instMatch(t.instruments) || stepMatch(t));
  // Methods reference equipment via the single picker; legacy entries
  // may still be free text — match by name occurrence for compat.
  const methods = (db.parameters || []).filter(p =>
    fieldMatch(p.equipmentId, p.equipment) ||
    (!p.equipmentId && nm && (p.equipment || '').toLowerCase().includes(nm)));

  // Formulation steps: any step referencing this equipment.
  const formulas = (db.formulations || []).filter(f =>
    (f.steps || []).some(stepMatch));

  // Batches: any of the batch-level equipment (multi-select equipmentUsedList,
  // or the legacy single equipmentUsed), or any step override.
  const batches = (db.batches || []).filter(b =>
    fieldMatch(b.equipmentUsedId, b.equipmentUsed) ||
    (Array.isArray(b.equipmentUsedList) && b.equipmentUsedList.some(e => e && fieldMatch(e.equipmentId, e.name))) ||
    (b.stepsOverride || []).some(stepMatch));

  // Test reports with a reading taken ON this instrument, resolved per
  // measurement (measurement override → its Test Method's equipment → the
  // report default), exactly as the Usage tab counts them. The report-level
  // field alone missed most readings (a pH meter showed "1 method" beside 204
  // reports on its Usage tab).
  const repIds = _equipReportIndex().get(id) || new Set();
  const tests = (typeof _trMeasInstrument === 'function')
    ? (db.testResults || []).filter(t => repIds.has(t.id))
    : (db.testResults || []).filter(t => fieldMatch(t.equipmentId, t.instrument));   // resolver not loaded: report-level field

  return { panels, presets, methods, formulas, batches, tests };
}

// Compact summary of a _equipUsage result: total count + a human-readable
// bits list ("2 panels · 1 preset · 3 formulas"). One source of truth so
// the list, cards, and sort comparator all agree on the same total.
// `total` = REAL use (reports with a reading on it + batches run on it), the
// same count as the detail page's Usage badge. Definitions that merely NAME
// the unit (panels / presets / methods / formula steps) are `named`: shown
// after the use and only a tie-break in the sort (`sortKey`), so a unit named
// in 3 presets but never run no longer outranks one with 204 reports.
function _equipUsageSummary(u) {
  const reports = (u.tests || []).length, batches = u.batches.length;
  const bits = [];
  if (reports) bits.push(flMsg('ui.eq.usage_reports', { n: reports, s: reports === 1 ? '' : 's' }, `${reports} report${reports === 1 ? '' : 's'}`));
  if (batches) bits.push(flMsg('ui.eq.usage_batches', { n: batches, s: batches === 1 ? '' : 'es' }, `${batches} batch${batches === 1 ? '' : 'es'}`));
  const nb = [];
  if (u.panels.length)   nb.push(flMsg('ui.eq.usage_panels', { n: u.panels.length, s: u.panels.length === 1 ? '' : 's' }, `${u.panels.length} panel${u.panels.length === 1 ? '' : 's'}`));
  if (u.presets.length)  nb.push(flMsg('ui.eq.usage_presets', { n: u.presets.length, s: u.presets.length === 1 ? '' : 's' }, `${u.presets.length} preset${u.presets.length === 1 ? '' : 's'}`));
  if (u.methods.length)  nb.push(flMsg('ui.eq.usage_methods', { n: u.methods.length, s: u.methods.length === 1 ? '' : 's' }, `${u.methods.length} method${u.methods.length === 1 ? '' : 's'}`));
  if (u.formulas.length) nb.push(flMsg('ui.eq.usage_formulas', { n: u.formulas.length, s: u.formulas.length === 1 ? '' : 's' }, `${u.formulas.length} formula${u.formulas.length === 1 ? '' : 's'}`));
  const named = u.panels.length + u.presets.length + u.methods.length + u.formulas.length;
  const total = reports + batches;
  if (!total) bits.push(flMsg('ui.tpl.card_unused', null, 'unused'));
  if (nb.length) bits.push(flMsg('ui.eq.named_in', { list: nb.join(', ') }, `named in ${nb.join(', ')}`));
  return { total, named, sortKey: total + named / 1000, bits };
}

function renderEquipment() {
  _updateEquipHeaderCount((db.equipment || []).length);   // count now lives in the page title
    _viewInfoHtml = flMsg('ui.eq.view_info', null, "<strong>Equipment</strong> is your instrument registry — viscometers, ovens, balances, mixers and the like, each with its model, serial, location, owner and service status. Test Panels, Step Presets, Test Methods and Test Reports link their instruments to these records, so you get one place to manage each piece of gear, attach calibration certs &amp; setup photos, and see everywhere it's used — including every test run on it. Add an instrument on a panel and it lands here automatically.");
  document.getElementById('topbar-actions').innerHTML = `
    <button class="btn btn-info-subtle" onclick="showInfoPopover(this)" title="${flMsg('ui.eq.about_title', null, "About Equipment")}" aria-label="${flMsg('ui.eq.about_title', null, "About Equipment")}"><span class="fl-info" aria-hidden="true"></span><span class="topbar-of-label">&nbsp;${flMsg('ui.eq.about_title', null, "About Equipment")}</span></button>
    <button class="btn btn-secondary" onclick="openEquipmentExamplesPicker()" title="${flMsg('ui.eq.examples_tip', null, "Example equipment records by category. Edit after import.")}"><span class="fl-panels" aria-hidden="true"></span> ${flMsg('ui.ing.examples', null, "Examples")}</button>
    ${typeof lsExportMenuHtml === 'function' ? lsExportMenuHtml({ tableId: 'equip-table', csvFilename: 'equipment', pdfOnclick: "printTable('equip-table','" + flMsg('ui.col.equipment', null, 'Equipment') + "')", btnClass: 'btn btn-secondary' }) : ''}
    ${typeof flPasteBtnHtml === 'function' ? flPasteBtnHtml('equipment', flMsg('ui.edtw.noun_equipment_record', null, 'equipment record')) : ''}
    <button class="btn btn-primary" onclick="openEquipmentModal()" title="${flMsg('ui.eq.modal_new', null, "New Equipment")}" aria-label="${flMsg('ui.eq.modal_new', null, "New Equipment")}">+<span class="tb-cta-label">&nbsp;${flMsg('ui.col.equipment', null, "Equipment")}</span></button>`;
  const all = db.equipment || [];
  const _list = _filterEquipList(all);
  const fieldsBtn = `<span class="ing-cols-btn">${_equipViewMode === 'cards'
    ? colsBtn('equipment-cards', flMsg('ui.common.card_fields', null, 'Card fields'), true)
    : colsBtn('equipment', flMsg('ui.common.columns', null, 'Columns'), true)}</span>`;
  const _equipToolbar = lsListToolbarHtml({ view: 'equipment', tableId: 'equip-table', csvFilename: 'equipment', pdfOnclick: "printTable('equip-table','" + flMsg('ui.col.equipment', null, 'Equipment') + "')", fieldsBtn, exportMenu: false, compact: true });
  document.getElementById('content').innerHTML = `
    <div class="card list-card">
      <div class="card-header">
        <div class="ing-toolbar" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;flex:1">
          <span class="ing-search-wrap"><input id="equip-search" type="text" placeholder="${flMsg('ui.ing.search_placeholder', null, "Search & filter")}" oninput="filterEquipment()" title="${flMsg('ui.eq.search_title', null, "Search name, model, serial, maker, location, category or asset tag")}" /><button type="button" class="ing-search-clear" onclick="_sfClear('equip-search')" title="${flMsg('ui.ing.clear_search', null, "Clear search")}" aria-label="${flMsg('ui.ing.clear_search', null, "Clear search")}">✕</button><button type="button" class="ing-search-info" aria-label="${flMsg('ui.ing.search_help', null, "Search and filter help")}" data-help="${flMsg('ui.eq.search_help_html', null, "<strong>Search &amp; filter</strong><div style='margin-top:4px'>Filter by name / model / serial / maker / location / category, or write a query.</div><div style='margin-top:8px'><b>Try:</b></div><div>• category == 'Viscometers'</div><div>• location contains 'Lab 2'</div><div>• status == 'active' AND usage &gt; 0</div><div style='margin-top:8px;opacity:.8'>Fields: name, model, serial, maker, location, category, asset, status, usage. Operators: &gt; &lt; &gt;= &lt;= == != AND OR NOT contains</div>")}" onmouseenter="_ingSearchInfoEnter(this)" onmouseleave="_ingSearchInfoHide()" onclick="_ingSearchInfoToggle(this)"><span class="fl-info" aria-hidden="true" style="width:15px;height:15px"></span></button></span>
          <button class="btn btn-secondary btn-sm${_equipFavOnly ? ' btn-active' : ''}" onclick="toggleEquipFavOnly()" title="${flMsg('ui.eq.fav_title', null, "Show only favorited equipment")}">${_equipFavOnly ? '★' : '☆'} ${flMsg('ui.list.favorites', null, "Favorites")}</button>
          ${_equipViewToggleHtml()}
          <button id="equip-filter-toggle" class="btn btn-secondary btn-sm ing-filter-btn" onclick="toggleEquipFilterRow()" title="${flMsg('ui.eq.filter_title', null, "Filter by category")}" aria-label="${flMsg('ui.ing.filter_aria', null, "Filter")}">${ICON.funnel}${_equipActiveFilterCount() ? ` <span class="ing-filter-badge">${_equipActiveFilterCount()}</span>` : ''}</button>
          <button class="btn btn-secondary btn-sm" onclick="equipPrintLabels()" title="${flMsg('ui.eq.labels_tip', null, "Barcode / QR labels for the selection, or everything shown")}">${ICON.barcode} ${flMsg('ui.equip.labels', null, "Labels")}</button>
          ${_equipToolbar}
        </div>
      </div>
      <div id="equip-search-status" style="display:none"></div>
      <div id="equip-bulk-bar-wrap" style="display:${_equipViewMode === 'table' ? '' : 'none'}">${_bulkBarHtml('equip-tbody','bulkDeleteEquipment()', '<button class="btn btn-secondary btn-sm" onclick="bulkSetEquipStatus()" title="' + flMsg('ui.eq.bulk_set_status_tip', null, "Set the same status on every selected equipment record") + '">⇲ ' + flMsg('ui.bat.set_status', null, "Set Status") + '</button><button class="btn btn-secondary btn-sm" onclick="equipPrintLabels()" title="' + flMsg('ui.eq.bulk_print_tip', null, "Print barcode / QR asset labels for the selected equipment") + '">' + (typeof ICON !== 'undefined' ? ICON.barcode : '') + ' ' + flMsg('ui.tc.print_labels', null, "Print labels") + '</button>')}</div>
      <div id="equip-table-region" style="display:${_equipViewMode === 'table' ? '' : 'none'}">
        <div class="table-wrap">
          <table id="equip-table">
            <thead><tr>
              ${bulkCheckboxTh('equip-tbody')}
              ${thSort('equipment','uid',flMsg('ui.col.id', null, 'ID'))}
              ${thSort('equipment','name',flMsg('ui.col.name', null, 'Name'))}
              ${thSort('equipment','category',flMsg('ui.col.category', null, 'Category'))}
              ${thSort('equipment','assetTag',flMsg('ui.col.asset_tag', null, 'Asset Tag'))}
              ${thSort('equipment','model',flMsg('ui.col.model', null, 'Model'))}
              ${thSort('equipment','manufacturer',flMsg('ui.col.manufacturer', null, 'Manufacturer'))}
              ${thSort('equipment','location',flMsg('ui.col.location', null, 'Location'))}
              ${thSort('equipment','status',flMsg('ui.col.status', null, 'Status'))}
              ${thSort('equipment','calibration',flMsg('ui.col.calibration', null, 'Calibration'))}
              ${thSort('equipment','usage',flMsg('ui.col.usage', null, 'Usage'))}
              <th data-col="actions">${flMsg('ui.col.actions', null, 'Actions')}</th>
            </tr></thead>
            <tbody id="equip-tbody">
              ${renderEquipmentRows(_list)}
            </tbody>
          </table>
        </div>
      </div>
      <div id="equip-cards-region" style="display:${_equipViewMode === 'cards' ? '' : 'none'};padding:14px calc(var(--fl-pad, 24px) - 6px)">
        ${_equipViewMode === 'cards' ? _renderEquipCardsHtml(_list) : ''}
      </div>
    </div>
  `;
  const searchInput = document.getElementById('equip-search');
  if (searchInput && _equipSearchQuery) searchInput.value = _equipSearchQuery;
  if (_equipViewMode === 'table') requestAnimationFrame(() => { applyColConfig('equip-table', 'equipment'); _stripeEquipRows(); });
  if (typeof _bulkUpdateBar === 'function') _bulkUpdateBar('equip-tbody');
}

// Page title carries the count: "Equipment (N)" / "(X of Y)" when filtered.
function _updateEquipHeaderCount(total) {
  const el = document.getElementById('page-title');
  if (!el) return;
  const filtering = _equipSearchQuery || _equipFavOnly || _equipCategoryFilter.size;
  const shown = filtering ? _filterEquipList(db.equipment || []).length : total;
  el.textContent = filtering ? flMsg('ui.count.equipment_filtered', { shown, total }, `Equipment (${shown} of ${total})`) : flMsg('ui.count.equipment', { total }, `Equipment (${total})`);
}

// Zebra-band the visible data rows (skips the empty-state row). Mirrors
// _stripeParamRows / _stripeTmplRows; .row-band styling from the shared list CSS.
function _stripeEquipRows() { flStripeRows('#equip-table tbody'); }

// ---- Filter modal (Category) — mirrors the Test Methods / Test Panels filter. ----
function _equipActiveFilterCount() { return _equipCategoryFilter.size; }
function _equipFilterBodyHtml() {
  return `<div class="ing-filter-row">
    <div class="ing-filter-group"><span class="ing-filter-label">${flMsg('ui.col.category', null, "Category")}</span><div class="ing-filter-chips">${_equipCategoryChipsHtml(db.equipment || [])}</div></div>
    <div class="ing-filter-group" style="margin-left:auto"><button class="btn btn-secondary btn-sm" onclick="clearEquipFilters()">× ${flMsg('ui.tpl.clear_all', null, "Clear all")}</button></div>
  </div>`;
}
function toggleEquipFilterRow() {
  if (document.getElementById('equip-filter-overlay')) { closeEquipFilterOverlay(); return; }
  flOpenFilterModal('equip-filter-overlay', 'equip-filter-body', flMsg('ui.eq.filter_modal_title', null, 'Filter equipment'), _equipFilterBodyHtml(), () => _updateEquipFilterBadge(false));
  _updateEquipFilterBadge(true);
}
function closeEquipFilterOverlay() { flCloseFilterModal('equip-filter-overlay', () => _updateEquipFilterBadge(false)); }
function _refreshEquipFilterUI() {
  const body = document.getElementById('equip-filter-body');
  if (body) body.innerHTML = _equipFilterBodyHtml();
  _updateEquipFilterBadge(!!document.getElementById('equip-filter-overlay'));
}
function _updateEquipFilterBadge(open) {
  const btn = document.getElementById('equip-filter-toggle');
  if (btn) _applyFilterToggleVisualState(btn, open, _equipActiveFilterCount(), true);
}
function clearEquipFilters() {
  _equipCategoryFilter.clear();
  const search = document.getElementById('equip-search');
  if (search) search.value = '';
  _equipSearchQuery = '';
  filterEquipment();
  _refreshEquipFilterUI();
}

// Cards-view renderer — one card per piece of equipment. Name + status badge
// always shown; the rest gate on the 'equipment-cards' field picker.
function _renderEquipCardsHtml(list) {
  const sorted = sortData(list, 'equipment', (e, col) => {
    if (col === 'usage') { return _equipUsageSummary(_equipUsage(e)).sortKey; }
    if (col === 'calibration') return typeof eqCalSortKey === 'function' ? eqCalSortKey(e) : '';
    return e[col] ?? '';
  });
  if (!sorted.length) {
    return `<div style="text-align:center;padding:32px;color:var(--text-muted);font-size:13px">${flMsg(_equipSearchQuery ? 'ui.equip.empty_match_search' : 'ui.equip.empty_add', null, _equipSearchQuery ? flMsg('ui.equip.empty_match_search', null, 'No equipment matches the current search.') : flMsg('ui.equip.empty_add', null, 'No equipment yet. Click "+ Equipment" to add one.'))}</div>`;
  }
  const hidden = flColHidden('equipment-cards');
  const show = k => !hidden.has(k);
  return `<div class="ing-card-grid">${sorted.map(e => {
    const u = _equipUsage(e);
    const { total: usageN, bits: usageBits } = _equipUsageSummary(u);
    const safeName = escJsAttr(e.name || '');
    const stStyle = _EQUIP_STATUS_STYLE[e.status] || _EQUIP_STATUS_STYLE['Retired'];
    return `<div class="ing-card" data-row-id="${e.id}" onclick="navigate('equipment-detail','${e.id}')">
      <div class="card-kebab-wrap" onclick="event.stopPropagation()">
        <button class="card-kebab" onclick="event.stopPropagation();_toggleCardKebab(this)" title="${flMsg('ui.tpl.more_actions', null, "More actions")}" aria-label="${flMsg('ui.tpl.more_actions', null, "More actions")}">⋮</button>
        <div class="card-kebab-menu">
          <button onclick="event.stopPropagation();_closeCardKebab(this);navigate('equipment-detail','${e.id}')">${ICON.open} ${flMsg('ui.cli.act_open', null, 'Open')}</button>
          <button onclick="event.stopPropagation();_closeCardKebab(this);openEquipmentModal('${e.id}')">${ICON.edit} ${flMsg('ui.cli.act_edit', null, 'Edit')}</button>
          <button onclick="event.stopPropagation();_closeCardKebab(this);duplicateEquipmentUI('${e.id}')">${ICON.dup || '⎘'} ${flMsg('ui.tpl.duplicate', null, 'Duplicate')}</button>
          ${typeof flCopyMenuItemHtml === 'function' ? flCopyMenuItemHtml('equipment', e.id) : ''}
          <button class="danger" onclick="event.stopPropagation();_closeCardKebab(this);confirmDeleteEquipment('${e.id}','${safeName}',event)">✕ ${flMsg('ui.docs.confirm_delete', null, 'Delete')}</button>
        </div>
      </div>
      <div class="ing-card-body" style="padding:12px">
        <div style="float:left;margin:2px 10px 4px 0">${equipmentCoverHtml(e, 40)}</div>
        <div style="font-weight:600;font-size:14px;line-height:1.25;color:var(--text);word-break:break-word;padding-right:22px" title="${esc(e.name || '')}"><span onclick="event.stopPropagation()" style="margin-right:4px">${favStarHtml('equipment', e.id)}</span>${esc(e.name || '—')}</div>
        <div style="margin-top:5px">
          <span class="badge" style="${stStyle};font-size:10px;white-space:nowrap">${esc(e.status || 'In service')}</span>${show('category') && e.category ? `<span class="badge badge-blue fl-val" style="font-size:10px;margin-left:5px">${esc(e.category)}</span>` : ''}
        </div>
        ${show('uid') && (e.uid || e.model) ? `<div style="font-family:monospace;font-size:11px;color:var(--text-muted);margin-top:5px">${esc(e.uid || '')}${show('model') && e.model ? ' · ' + esc(e.model) : ''}${show('assetTag') && e.assetTag ? ' · ' + esc(e.assetTag) : ''}</div>` : (show('model') && e.model ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:5px;font-family:monospace">${esc(e.model)}</div>` : '')}
        ${(show('manufacturer') && e.manufacturer) || (show('location') && e.location) ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:6px">${[show('manufacturer') ? esc(e.manufacturer || '') : '', show('location') ? esc(e.location || '') : ''].filter(Boolean).join(' · ')}</div>` : ''}
        ${show('usage') ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:6px">${esc(usageBits.join(' · '))}</div>` : ''}
        <div style="clear:both"></div>
      </div>
    </div>`;
  }).join('')}</div>`;
}

function _filterEquipList(list) {
  if (_equipFavOnly && typeof isFavorite === 'function') list = list.filter(e => isFavorite('equipment', e.id));
  if (_equipCategoryFilter.size) list = list.filter(e => _equipCategoryFilter.has((e.category || '').trim()));
  const rawQ = (_equipSearchQuery || '').trim();
  if (!rawQ) { if (typeof _renderSmartStatusInto === 'function') _renderSmartStatusInto('equip-search-status', { isSmart: false }); return list; }
  // Smart-query path via the shared engine — makes the query support the search
  // box advertises (category == 'Viscometers', status == 'active' AND usage > 0).
  // Falls back to plain substring when the input isn't a structured expression.
  const smart = (typeof runSmartFilter === 'function')
    ? runSmartFilter(rawQ, list, _smartEquipmentView, _smartEquipmentVocab)
    : { filtered: list, isSmart: false };
  if (typeof _renderSmartStatusInto === 'function') _renderSmartStatusInto('equip-search-status', smart);
  if (smart.isSmart) return smart.filtered;
  const q = rawQ.toLowerCase();
  return list.filter(e => {
    const fields = [e.uid, e.name, e.category, e.assetTag, e.model, e.serial, e.manufacturer, e.location, e.owner, e.status, e.notes]
      .filter(Boolean).join(' ').toLowerCase();
    return fields.includes(q);
  });
}

// Category filter pills. Counts reflect the unfiltered library; clicking a
// chip narrows _filterEquipList. The "All" chip clears the filter. A chip
// is rendered for every distinct category seen in the library — including
// user-typed customs — so the user never has a category that's invisible
// to the chip row.
function _equipCategoryChipsHtml(allEquipment) {
  const counts = new Map();
  (allEquipment || []).forEach(e => {
    const c = (e.category || '').trim();
    if (!c) return;
    counts.set(c, (counts.get(c) || 0) + 1);
  });
  // Always show the canonical categories first (in their original order),
  // then any custom categories sorted alphabetically. Hide chips for
  // canonical categories that have zero records, so a fresh DB shows
  // "All" + nothing — instead of 8 zero-count chips.
  const canonical = _EQUIP_CATEGORIES.filter(c => counts.has(c));
  const customs = [...counts.keys()].filter(c => !_EQUIP_CATEGORIES.includes(c)).sort();
  const ordered = [...canonical, ...customs];
  if (!ordered.length) return `<span style="color:var(--dk-faint, #94a3b8);font-size:12px;font-style:italic">${flMsg('ui.list.none', null, 'none')}</span>`;
  // Multi-select: empty set = all, so no "All" pill — chips toggle, Clear all resets.
  return ordered.map(c => {
    const on = _equipCategoryFilter.has(c);
    const safe = escJsAttr(c);
    return `<button class="ing-filter-chip${on ? ' on' : ''}" onclick="_equipSetCategoryFilter('${safe}')">${esc(`${c} (${counts.get(c)})`)}</button>`;
  }).join('');
}

function _equipSetCategoryFilter(cat) {
  if (!cat) return;
  if (_equipCategoryFilter.has(cat)) _equipCategoryFilter.delete(cat);
  else _equipCategoryFilter.add(cat);
  filterEquipment();
  _refreshEquipFilterUI();
}

function renderEquipmentRows(list) {
  const sorted = sortData(list, 'equipment', (e, col) => {
    if (col === 'usage') { return _equipUsageSummary(_equipUsage(e)).sortKey; }
    if (col === 'calibration') return typeof eqCalSortKey === 'function' ? eqCalSortKey(e) : '';
    return e[col] ?? '';
  });
  if (!sorted.length) {
    return `<tr class="empty-row"><td colspan="12">${flMsg((_equipSearchQuery || _equipCategoryFilter.size) ? 'ui.equip.empty_match_filter' : 'ui.equip.empty_table', null, (_equipSearchQuery || _equipCategoryFilter.size) ? flMsg('ui.equip.empty_match_filter', null, 'No equipment matches the current filter.') : flMsg('ui.equip.empty_table', null, 'No equipment yet. Click "+ Equipment" — or "Examples" to import curated starters — or add an instrument on a Test Panel / Step Preset and it lands here automatically.'))}</td></tr>`;
  }
  return sorted.map(e => {
    const u = _equipUsage(e);
    const { total: usageN, bits: usageBits } = _equipUsageSummary(u);
    const safeName = escJsAttr(e.name || '');
    const stStyle = _EQUIP_STATUS_STYLE[e.status] || _EQUIP_STATUS_STYLE['Retired'];
    return `<tr data-row-id="${e.id}">
      ${bulkCheckboxTd(e.id, 'equip-tbody')}
      <td data-col="uid">${typeof uidNavBadge === 'function' ? uidNavBadge(e.uid, 'equipment-detail', e.id) : esc(e.uid || '')}</td>
      <td data-col="name"><span onclick="event.stopPropagation()" style="margin-right:5px">${favStarHtml('equipment', e.id)}</span><span data-export-skip style="margin-right:7px">${equipmentCoverHtml(e, 22, { radius: 4 })}</span><a style="color:var(--primary);cursor:pointer;font-weight:600;vertical-align:middle" onclick="navigate('equipment-detail','${e.id}')">${esc(e.name || '—')}</a></td>
      <td data-col="category" style="font-size:12.5px">${e.category ? `<span class="badge badge-blue fl-val" style="font-size:10.5px">${esc(e.category)}</span>` : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'}</td>
      <td data-col="assetTag" style="font-size:12.5px;font-family:ui-monospace,Menlo,monospace">${esc(e.assetTag || '') || '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'}</td>
      <td data-col="model" style="font-size:12.5px">${esc(e.model || '') || '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'}</td>
      <td data-col="manufacturer" style="font-size:12.5px">${esc(e.manufacturer || '') || '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'}</td>
      <td data-col="location" style="font-size:12.5px">${esc(e.location || '') || '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'}</td>
      <td data-col="status"><span class="badge" style="${stStyle};font-size:11px">${esc(e.status || 'In service')}</span></td>
      <td data-col="calibration" style="white-space:nowrap">${(typeof eqCalOn === 'function' && eqCalOn() && typeof eqCalChipHtml === 'function') ? eqCalChipHtml(eqCalStatus(e)) : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'}</td>
      <td data-col="usage" style="font-size:12px;color:var(--text-muted)">${usageN ? esc(usageBits.join(' · ')) : `<span style="color:var(--dk-faint, #cbd5e1)">${esc(usageBits.join(' · '))}</span>`}</td>
      <td data-col="actions" style="white-space:nowrap;text-align:right">${rowActionKebabHtml([
        { label: flMsg('ui.cli.act_edit', null, 'Edit'), icon: ICON.edit, onclick: `openEquipmentModal('${e.id}')` },
        { label: flMsg('ui.tpl.duplicate', null, 'Duplicate'), icon: (ICON.dup || '⎘'), onclick: `duplicateEquipmentUI('${e.id}')` },
        { label: flMsg('ui.docs.confirm_delete', null, 'Delete'), icon: '<span class="fl-cross" aria-hidden="true"></span>', danger: true, onclick: `confirmDeleteEquipment('${e.id}','${safeName}',event)` },
      ])}</td>
    </tr>`;
  }).join('');
}

function filterEquipment() {
  _equipSearchQuery = (document.getElementById('equip-search')?.value || '');
  const list = _filterEquipList(db.equipment || []);
  if (_equipViewMode === 'cards') {
    const region = document.getElementById('equip-cards-region');
    if (region) region.innerHTML = _renderEquipCardsHtml(list);
  } else {
    const tbody = document.getElementById('equip-tbody');
    if (tbody) { tbody.innerHTML = renderEquipmentRows(list); _stripeEquipRows(); }
    if (typeof _bulkUpdateBar === 'function') _bulkUpdateBar('equip-tbody');
  }
  _updateEquipHeaderCount((db.equipment || []).length);
}

function duplicateEquipmentUI(id) {
  const copy = duplicateEquipment(id);
  if (!copy) return;
  renderEquipment();
  requestAnimationFrame(() => {
    const row = document.querySelector(`#equip-tbody [data-row-id="${copy.id}"]`);
    if (!row) return;
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (typeof flPaintRowFlash === 'function') flPaintRowFlash(row, FL_RETURN_FLASH, 'background-color 0.6s', 2500);
  });
  toast(flMsg('ui.eq.duplicated', { name: copy.name }, `Duplicated → "${copy.name}".`));
}

// Print asset labels. Initial asset-tagging is a whole-set task, so the default
// is "labels for what's shown" (search + filter applied) — but once you have
// ticked rows you almost always mean just those (a re-tag, a new arrival), so a
// selection wins. Same rule as the lots table, and it keeps the cards view (which
// has no bulk bar) working off the filter.
function equipPrintLabels() {
  const sel = (typeof getBulkSelected === 'function') ? getBulkSelected('equip-tbody') : [];
  const ids = sel.length ? sel : _filterEquipList(db.equipment || []).map(e => e.id);
  if (!ids.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.equipment.message.toast.0ddbc258de", { defaultValue: "No equipment to label." }) : ('No equipment to label.'))); return; }
  if (typeof openLabelPrintModal === 'function') openLabelPrintModal('equipment', ids);
}

function openEquipmentModal(id) {
  const e = id ? getEquipment(id) : null;
  const status = e?.status || 'In service';
  showModal(e ? flMsg('ui.eq.modal_edit', null, 'Edit Equipment') : flMsg('ui.eq.modal_new', null, 'New Equipment'), `
    <div class="form-grid">
      ${uidFieldHtml('EQP', db.equipment, e?.uid, { compact: true })}
      <div class="form-group span-2">
        <label>${flMsg('ui.eq.field_name', null, 'Name *')}</label>
        <input id="eq-name" value="${esc(e?.name || '')}" placeholder="e.g. Brookfield DV2T Viscometer" required />
      </div>
      <div class="form-group">
        <label>${flMsg('ui.col.category', null, 'Category')} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">${flMsg('ui.eq.category_hint', null, "(pick or type a custom one)")}</span></label>
        ${otherSelectHtml('eq-category', ['', ..._EQUIP_CATEGORIES], e?.category || '')}
      </div>
      <div class="form-group">
        <label>${flMsg('ui.col.status', null, 'Status')}</label>
        <select id="eq-status">${_EQUIP_STATUSES.map(s => `<option value="${s}" ${status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
      </div>
      <div class="form-group">
        <label>${flMsg('ui.col.manufacturer', null, 'Manufacturer')}</label>
        <input id="eq-mfr" list="eq-mfr-list" value="${esc(e?.manufacturer || '')}" placeholder="AMETEK Brookfield" />${typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('eq-mfr-list', 'equipment.manufacturer') : ''}
      </div>
      <div class="form-group">
        <label>${flMsg('ui.col.model', null, 'Model')}</label>
        <input id="eq-model" list="eq-model-list" value="${esc(e?.model || '')}" placeholder="DV2T" />${typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('eq-model-list', 'equipment.model') : ''}
      </div>
      <div class="form-group">
        <label>${flMsg('ui.eq.field_serial', null, 'Serial #')}</label>
        <input id="eq-serial" value="${esc(e?.serial || '')}" placeholder="SN-00482" />
      </div>
      <div class="form-group">
        <label>${flMsg('ui.col.asset_tag', null, 'Asset Tag')} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">${flMsg('ui.eq.asset_hint', null, "(your internal #)")}</span></label>
        <input id="eq-asset" value="${esc(e?.assetTag || '')}" placeholder="LAB-INV-104" title="${flMsg('ui.eq.asset_tip', null, "Your lab's internal asset / inventory number, separate from the manufacturer serial.")}" />
      </div>
      <div class="form-group">
        <label>${flMsg('ui.col.location', null, 'Location')}</label>
        <input id="eq-location" list="eq-location-list" value="${esc(e?.location || '')}" placeholder="QC Lab: Bench 3" />${typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('eq-location-list', 'equipment.location') : ''}
      </div>
      <div class="form-group">
        <label>${flMsg('ui.eq.field_maxbatch', null, 'Max batch')} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">${flMsg('ui.cost.modal_optional', null, "(optional)")}</span></label>
        <input id="eq-maxbatch" value="${esc(e?.maxBatch || '')}" placeholder="e.g. 20 kg or 50 L" />
      </div>
      <div class="form-group">
        <label>${flMsg('ui.eq.field_owner', null, 'Owner / Custodian')}</label>
        <input id="eq-owner" value="${esc(e?.owner || '')}" placeholder="Lab manager" data-fl-person="equipment.owner" />
      </div>
      <div class="form-group span-2">
        <label>${flMsg('ui.col.notes', null, 'Notes')}</label>
        <textarea id="eq-notes" style="min-height:60px" placeholder="${flMsg('ui.eq.notes_placeholder', null, 'Settings, quirks, calibration cadence…')}">${esc(e?.notes || '')}</textarea>
      </div>
    </div>
    <div style="font-size:11.5px;color:var(--text-muted);margin-top:6px;line-height:1.5">${flMsg('ui.eq.modal_foot', null, "Calibration certificates &amp; setup photos attach on the detail page after saving.")}</div>
  `, () => {
    const name = v('eq-name')?.trim();
    if (!name) { flRefuse(flMsg('ui.eq.name_required', null, 'Equipment name is required.'), 'eq-name'); return false; }
    const uidVal = v('modal-uid')?.trim();
    const uidErr = validateUid(uidVal, e?.id);
    if (uidErr) { flRefuse(uidErr, 'modal-uid'); return false; }
    const data = {
      uid: uidVal || undefined,
      name,
      category:     getSelectOrOther('eq-category') || '',
      assetTag:     v('eq-asset')?.trim()    || '',
      model:        v('eq-model')?.trim()    || '',
      serial:       v('eq-serial')?.trim()   || '',
      manufacturer: v('eq-mfr')?.trim()      || '',
      status:       v('eq-status')           || 'In service',
      location:     v('eq-location')?.trim() || '',
      owner:        v('eq-owner')?.trim()    || '',
      maxBatch:     v('eq-maxbatch')?.trim() || '',   // DF-1216 S5: a batch bigger than this is flagged
      notes:        v('eq-notes')            || '',
    };
    if (e) updateEquipment(e.id, data); else flCreatedToast(createEquipment(data));
    if (currentView === 'equipment-detail' && e) renderEquipmentDetail(e.id);
    else renderEquipment();
  });
  // New equipment: start in Name (the ID is already suggested).
  if (!e) document.getElementById('eq-name')?.focus();
}

// What deleting this equipment touches (build 35w). The dialog used to name
// only panels and step presets, when the real use is test reports (readings
// taken on it), batches run on it, and the methods and formula steps that name
// it. Every one keeps the name; the link shows "(in Trash) · Restore" and
// reconnects on restore. Lines are HTML-escaped; inUse gates Shift+click's
// no-confirm delete, as for the other record types.
function _equipDeleteImpact(ids) {
  const set = new Set(ids);
  const plural = (n, w, pl) => `${n} ${n === 1 ? w : (pl || w + 's')}`;
  const acc = { panels: new Set(), presets: new Set(), methods: new Set(), formulas: new Set(), batches: new Set(), tests: new Set() };
  ids.forEach(id => {
    const e = (db.equipment || []).find(x => x && x.id === id);
    if (!e) return;
    const u = _equipUsage(e);
    Object.keys(acc).forEach(k => (u[k] || []).forEach(r => r && acc[k].add(r.id)));
  });
  // Readings taken on it, resolved per measurement the way the Usage tab counts.
  let readings = 0;
  if (acc.tests.size && typeof _trMeasInstrument === 'function') {
    const byName = new Map((db.equipment || []).map(e => [(e.name || '').trim().toLowerCase(), e.id]));
    (db.testResults || []).forEach(t => {
      if (!t || !acc.tests.has(t.id)) return;
      (t.measurements || []).forEach(m => {
        let r = null; try { r = _trMeasInstrument(m, t); } catch (_) { r = null; }
        if ([r, ...(Array.isArray(m && m.alsoUsed) ? m.alsoUsed : [])].some(x => { const eid = x && (x.equipmentId || byName.get((x.name || '').trim().toLowerCase())); return eid && set.has(eid); })) readings++;
      });
    });
  }
  const lines = [], reads = readings ? ' ' + flMsg('ui.eq.del_impact_readings', { n: readings, s: readings === 1 ? '' : 's' }, `(${readings} reading${readings === 1 ? '' : 's'})`) : '';
  const nT = acc.tests.size, nB = acc.batches.size;
  if (nT) lines.push(nT === 1
    ? flMsg('ui.eq.del_impact_report_one', { reads, n: nT }, `• ${nT} test report${reads} records it as the instrument.`)
    : flMsg('ui.eq.del_impact_report_many', { reads, n: nT }, `• ${nT} test reports${reads} record them as the instrument.`));
  if (nB) lines.push(nB === 1
    ? flMsg('ui.eq.del_impact_batch_one', { n: nB }, '• 1 batch was made with it.')
    : flMsg('ui.eq.del_impact_batch_many', { n: nB }, `• ${nB} batches were made with them.`));
  const named = [
    acc.formulas.size ? plural(acc.formulas.size, 'formula') : '',
    acc.methods.size ? plural(acc.methods.size, 'test method') : '',
    acc.panels.size ? plural(acc.panels.size, 'test panel') : '',
    acc.presets.size ? plural(acc.presets.size, 'step preset') : '',
  ].filter(Boolean);
  if (named.length) lines.push('• ' + flMsg('ui.eq.named_in', { list: named.join(', ') }, `named in ${named.join(', ')}`) + '.');
  return { lines, inUse: lines.length > 0 };
  return { lines, inUse: lines.length > 0 };
}
function _equipDeleteImpactTail(imp, one, head) {
  if (!imp.lines.length) return '';
  return `\n\n${head || flMsg('ui.tpl.del_in_use_one', null, 'In use:')}\n${imp.lines.join('\n')}\n\n${flMsg('ui.eq.del_tail_restore', { what: one ? flMsg('ui.test.it', null, 'it') : flMsg('ui.test.them', null, 'them') }, `They all keep the name, shown as "(in Trash)" with a Restore link, and reconnect when you restore ${one ? flMsg('ui.test.it', null, 'it') : flMsg('ui.test.them', null, 'them')}.`)}`;
}

function confirmDeleteEquipment(id, name, ev, _confirmed) {
  const doDelete = () => {
    deleteEquipment(id);
    if (currentView === 'equipment-detail') navigate('equipment');
    else flKeepScroll(renderEquipment);
  };
  const imp = _equipDeleteImpact([id]);
  // Shift+click the row ⋮ Delete skips the confirmation (reversible → Trash),
  // but only when nothing uses it: an in-use delete always says what it touches.
  if (ev && ev.shiftKey && !imp.inUse) { doDelete(); if (typeof toast === 'function') toast(flMsg('ui.eq.deleted_toast', { name }, `Deleted "${name}" → Trash`)); return; }
  if (!_confirmed) {
    confirmDataAction({
      title: flMsg('ui.eq.delete_title_one', { name: esc(name) }, `Delete "${esc(name)}"?`),
      message: flMsg('ui.docs.recover_in_trash', null, 'You can recover this in Trash.') + _equipDeleteImpactTail(imp, true),
      confirmLabel: flMsg('ui.docs.confirm_delete', null, 'Delete'), danger: true,
      onConfirm: () => confirmDeleteEquipment(id, name, null, true),
    });
    return;
  }
  doDelete();
}

// ---- Bulk actions (table view) ----
function bulkDeleteEquipment(_confirmed) {
  const ids = getBulkSelected('equip-tbody');
  if (!ids.length) return;
  if (!_confirmed) {
    confirmDataAction({
      title: ids.length === 1 ? flMsg('ui.eq.delete_one_title', { n: ids.length }, `Delete ${ids.length} equipment record?`) : flMsg('ui.eq.delete_title_many', { n: ids.length }, `Delete ${ids.length} equipment records?`),
      message: `${(ids.length === 1 ? flMsg('ui.docs.recover_in_trash', null, 'You can recover this in Trash.') : flMsg('ui.proj.recover_many', null, 'You can recover these in Trash.'))}${(() => {
        const inUse = ids.filter(id => _equipDeleteImpact([id]).inUse).length;
        return _equipDeleteImpactTail(_equipDeleteImpact(ids), ids.length === 1,
          ids.length === 1 ? flMsg('ui.tpl.del_in_use_one', null, 'In use:') : flMsg('ui.eq.del_in_use_many', { n: inUse, total: ids.length }, `${inUse} of the ${ids.length} are in use:`));
      })()}`,
      confirmLabel: ids.length > 1 ? flMsg('ui.eq.del_confirm_n', { n: ids.length }, `Delete ${ids.length}`) : flMsg('ui.docs.confirm_delete', null, 'Delete'), danger: true,
      onConfirm: () => bulkDeleteEquipment(true),
    });
    return;
  }
  ids.forEach(id => deleteEquipment(id));
  flKeepScroll(renderEquipment);
}

// EQ1 (0186): In service / Out of service without opening Edit, for whoever logs calibrations (Technicians too).
// Retired, and bringing a retired instrument back, stay with "Edit the shared libraries" (the server refuses the rest).
function openEquipStatusModal(eqId) {
  const e = typeof getEquipment === 'function' ? getEquipment(eqId) : (db.equipment || []).find(x => x.id === eqId);
  if (!e) return;
  const caps = typeof window !== 'undefined' ? window.flMyCaps : null;
  const lib = !Array.isArray(caps) || caps.includes('library.edit');
  const cur = e.status || 'In service';
  if (!lib && cur === 'Retired') { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.equipment.message.toast.bdeff5d2e6", { defaultValue: "This instrument is retired. Bringing it back needs \"Edit the shared libraries\": ask a lab manager or a formulator." }) : ('This instrument is retired. Bringing it back needs "Edit the shared libraries": ask a lab manager or a formulator.'))); return; }
  const opts = _EQUIP_STATUSES.filter(st => lib || st !== 'Retired');
  showModal(flMsg('ui.eq.status_modal_title', null, 'Instrument status'), `<div class="form-group"><label>${flMsg('ui.col.status', null, 'Status')}</label>
      <select id="eq-status-set">${opts.map(st => `<option value="${st}"${st === cur ? ' selected' : ''}>${st}</option>`).join('')}</select></div>
      <div class="form-group"><label for="eq-status-why">${flMsg('ui.cost.modal_reason', null, 'Reason')} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">${flMsg('ui.cost.modal_optional', null, "(optional)")}</span></label>
      <input id="eq-status-why" type="text" maxlength="160" placeholder="e.g. Sent for repair, back from service" />
      <div style="font-size:12px;color:var(--text-muted);margin-top:6px">${flMsg('ui.eq.status_why_note', null, "The change and its reason are recorded in the instrument's History.")}</div></div>`, () => {
    const st = (document.getElementById('eq-status-set') || {}).value;
    if (!st || st === cur) return true;
    // Why it changed, kept with the trail row (dogfooding 30 Nov: History read "In service → Out of service" and no more).
    const why = ((document.getElementById('eq-status-why') || {}).value || '').replace(/\s+/g, ' ').trim();
    if (why) { try { if (window.__pro && typeof window.__pro.setReason === 'function') window.__pro.setReason('equipment', eqId, `${cur} → ${st}: ${why}`); } catch (_) {} }
    updateEquipment(eqId, { status: st }, why ? { auditNote: `${cur} → ${st}: ${why}` } : undefined);
    if (typeof renderEquipmentDetail === 'function') renderEquipmentDetail(eqId);
    toast(flMsg('ui.eq.status_toast', { name: e.name || '', status: st }, `${e.name || flMsg('ui.eq.the_instrument', null, 'The instrument')} is now ${st}.`));
    return true;
  }, 'narrow', null, flMsg('ui.test.save', null, 'Save'));
}

function bulkSetEquipStatus() {
  bulkSetStatusPicker('equip-tbody', flMsg('ui.edtw.noun_equipment_record', null, 'equipment record'), _EQUIP_STATUSES, (id, patch) => updateEquipment(id, patch), renderEquipment);
}

// ---- Detail page ----
// ---- Usage tab (shared builder in templates.js: _usageTabHtml) ----------------
// Equipment has two kinds of usage: MEASUREMENTS whose resolved instrument is
// this unit (row → method → run inheritance, same as the report page) and
// PROCESS use (batches run on it, formulas / presets whose steps call for it).
let _eqLastTab = 'definition';
function _eqTab(name) {
  _eqLastTab = ['usage', 'history'].includes(name) ? name : 'definition';   // History: Jun, 22 Oct
  document.querySelectorAll('#eq-tabs .tab').forEach(el => el.classList.toggle('active', el.textContent.trim().toLowerCase().startsWith(_eqLastTab)));
  ['definition', 'usage', 'history'].forEach(t => {
    const el = document.getElementById('eq-pane-' + t);
    if (el) el.style.display = t === _eqLastTab ? '' : 'none';
  });
}
let _eqUsage = (function () {
  const d = { section: 'breakdown', grain: 'Formula' };
  try { return Object.assign(d, JSON.parse(localStorage.getItem('formlab_eq_usage_v1') || '{}')); } catch (_) { return d; }
})();
let _eqUsageRegistered = false;
function _eqUsageRegister() {
  if (_eqUsageRegistered || typeof _usageRegisterViews !== 'function') return;
  _eqUsageRegistered = true;
  const open = () => typeof currentView !== 'undefined' && currentView === 'equipment-detail' && typeof _currentParams !== 'undefined' && !!_currentParams;
  _usageRegisterViews('eq', open, () => renderEquipmentDetail(_currentParams));
  if (typeof DEFAULT_SORT !== 'undefined') DEFAULT_SORT.eqProcess = { col: 'date', dir: 'desc' };
  if (typeof _SORT_RENDER_MAP !== 'undefined') _SORT_RENDER_MAP.eqProcess = () => { if (open()) renderEquipmentDetail(_currentParams); };
}
function _eqTables() { const m = (typeof _usageTables === 'function') ? _usageTables('eq', 'eq') : {}; m.eqProcess = 'eq-process-table'; return m; }
function _eqMeasMatch(e) {
  const id = e.id, nm = (e.name || '').trim().toLowerCase();
  return (m, tr) => {
    let r = null; try { r = (typeof _trMeasInstrument === 'function') ? _trMeasInstrument(m, tr) : null; } catch (_) { r = null; }
    // Its own instrument, or one named under Also used (24 Dec).
    return [r, ...(Array.isArray(m && m.alsoUsed) ? m.alsoUsed : [])].some(x => !!x && (x.equipmentId ? x.equipmentId === id : (!!nm && (x.name || '').trim().toLowerCase() === nm)));
  };
}
function _eqUsageTests(e) {
  const match = _eqMeasMatch(e);
  return (db.testResults || []).filter(tr => (tr.measurements || []).some(m => match(m, tr)));
}
// ---- Readings in doubt (Jun, 30 Nov: "Flag doubtful readings") ----------------------------------------------------
// A reading is in doubt when its instrument (a) was Out of service when the report was saved (m.instrumentOos, stamped
// by the test save), or (b) is in the window of a failed or out-of-tolerance calibration (eqCalSuspect: after the last
// good calibration, up to the failure or the repair's pass). Both show an amber "In doubt" mark beside the result, on the
// report and in Test Performance, with the reason on hover. Nothing is changed in the reading itself.
let _flDoubtMemo = null;
function _flDoubtIndex() {
  const now = Date.now(), eqs = (typeof db !== 'undefined' && db.equipment) || [], trs = (typeof db !== 'undefined' && db.testResults) || [];
  const sig = eqs.length + ':' + trs.length;
  if (_flDoubtMemo && now - _flDoubtMemo.at < 2000 && _flDoubtMemo.sig === sig) return _flDoubtMemo.map;
  const map = typeof eqCalDoubtIndex === 'function' && typeof _trMeasInstrument === 'function'
    ? eqCalDoubtIndex(eqs, trs, _trMeasInstrument, typeof flTodayIso === 'function' ? flTodayIso() : undefined) : new Map();
  _flDoubtMemo = { at: now, sig, map };
  return map;
}
// { why } when this reading is in doubt, else null (the rule is eqCalReadingDoubt, shared with the MCP server).
function flReadingDoubt(m, t) {
  if (!m || typeof eqCalReadingDoubt !== 'function') return null;
  return eqCalReadingDoubt(m, t, m.instrumentOos ? null : _flDoubtIndex(), typeof _trMeasInstrument === 'function' ? _trMeasInstrument : null);
}
function flDoubtPillHtml(d) {
  return d ? `<span class="fl-doubt" title="${esc(d.why)}">${flMsg('ui.test.in_doubt', null, 'In doubt')}</span>` : '';
}
// The test save stamps a reading taken on an instrument that is Out of service now, so the mark stays after it returns
// to service. An edit keeps an earlier stamp while the reading's instrument is the same.
function flStampOosReadings(measurements, run, prev) {
  if (!Array.isArray(measurements) || typeof _trMeasInstrument !== 'function') return;
  const prevBy = new Map((prev || []).map(m => [String(m.parameter || '').trim().toLowerCase(), m]));
  const today = flTodayIso();
  measurements.forEach(m => {
    if (!m) return;
    const find = ins => { const nm = String((ins && ins.name) || '').trim().toLowerCase();
      return ins ? (db.equipment || []).find(x => x && !x._trashed && (ins.equipmentId ? x.id === ins.equipmentId : (!!nm && String(x.name || '').trim().toLowerCase() === nm))) : null; };
    const units = [_trMeasInstrument(m, run), ...(Array.isArray(m.alsoUsed) ? m.alsoUsed : [])].map(find).filter(Boolean);
    const e = units.find(x => x.status === 'Out of service') || units[0];
    const was = prevBy.get(String(m.parameter || '').trim().toLowerCase());
    if (was && was.instrumentOos && units.some(x => was.instrumentOos.eqId === x.id)) { m.instrumentOos = was.instrumentOos; return; }
    if (e && e.status === 'Out of service') m.instrumentOos = { eqId: e.id, name: e.name || e.uid || '', at: today };
    else delete m.instrumentOos;
  });
}
function _eqUsageSet(key, val) {
  _eqUsage[key] = val;
  try { localStorage.setItem('formlab_eq_usage_v1', JSON.stringify(_eqUsage)); } catch (_) {}
  const pane = document.getElementById('eq-pane-usage');
  const e = (typeof _currentParams !== 'undefined' && _currentParams) ? getEquipment(_currentParams) : null;
  if (!pane || !e) return;
  pane.innerHTML = _eqUsageHtml(e);
  requestAnimationFrame(() => { if (typeof _usageWireTables === 'function') _usageWireTables(_eqTables()); });
}
function _eqOpenAnalytics(id) {
  if (typeof _taState !== 'undefined') { _taState.mode = 'instruments'; if (typeof _taPersist === 'function') _taPersist(); }
  navigate('test-analytics');
}
// Process use: batches run on this unit, newest first (sortable, view eqProcess).
function _eqProcessHtml(e, u) {
  const th = (view, col, label, right) => (typeof thSort === 'function') ? thSort(view, col, label, right ? 'text-align:right;' : '') : `<th data-col="${col}">${label}</th>`;
  const link = (route, id, label, popAttr) => `<a style="color:var(--primary);cursor:pointer" onclick="navigate('${route}','${id}')"${popAttr ? ` ${popAttr}="${id}"` : ''}>${esc(label)}</a>`;
  const fById = new Map((db.formulations || []).map(f => [f.id, f]));
  let rows = (u.batches || []).map(b => { const f = fById.get(b.formulationId) || null; return { b, f, date: flLocalDay(b.preparedDate || b.createdAt), qty: b.targetQuantity != null ? `${b.targetQuantity}${b.unit ? ' ' + b.unit : ''}` : '' }; });
  rows = (typeof sortData === 'function') ? sortData(rows, 'eqProcess', (r, col) => col === 'batch' ? (r.b.uid || '') : col === 'formula' ? ((r.f && r.f.name) || '') : col === 'status' ? (r.b.status || '') : col === 'qty' ? (parseFloat(r.b.targetQuantity) || 0) : r.date) : rows;
  const openBtn = (u.batches || []).length && typeof openRecordsInList === 'function'
    ? `<button class="btn btn-secondary btn-sm" onclick="openRecordsInList('batches', ${esc(JSON.stringify(u.batches.map(b => b.uid).filter(Boolean)))})" title="${flMsg('ui.eq.open_batches_tip', null, "Open these batches in the Batches list")}">${flMsg('ui.dash.widget.open_these', { n: u.batches.length }, "Open " + u.batches.length)}</button>` : '';
  return `<div class="card" style="margin-bottom:16px">
    <div class="card-header"><h2>${flMsg('ui.eq.process_use', null, "Process use")}</h2><span style="font-size:11.5px;color:var(--dk-muted, #64748b);display:flex;gap:8px;align-items:center">${flMsg('ui.eq.process_summary', { b: rows.length, f: (u.formulas || []).length, p: (u.presets || []).length }, `${rows.length} batch${rows.length === 1 ? '' : 'es'} run on it · ${(u.formulas || []).length} formula${(u.formulas || []).length === 1 ? '' : 's'} and ${(u.presets || []).length} preset${(u.presets || []).length === 1 ? '' : 's'} call for it in a step`)}${openBtn}</span></div>
    ${rows.length ? `<div class="table-wrap"><table id="eq-process-table" class="tmpl-usage-table resizable-cols" data-no-freeze>
      <thead><tr>${th('eqProcess', 'batch', flMsg('ui.col.batch', null, 'Batch'))}${th('eqProcess', 'formula', flMsg('ui.col.formula', null, 'Formula'))}${th('eqProcess', 'date', flMsg('ui.col.prepared', null, 'Prepared'))}${th('eqProcess', 'qty', flMsg('ui.bprint.target_qty', null, 'Target qty'), true)}${th('eqProcess', 'status', flMsg('ui.col.status', null, 'Status'))}</tr></thead>
      <tbody>${rows.map(r => `<tr data-row-id="${r.b.id}"><td data-col="batch">${link('batch-detail', r.b.id, r.b.uid || r.b.id)}</td><td data-col="formula">${r.f ? link('formulation-detail', r.f.id, r.f.name || r.f.uid, 'data-formula-popover-id') : '—'}</td><td data-col="date" style="font-size:12.5px">${esc(r.date || '—')}</td><td data-col="qty" style="text-align:right;font-variant-numeric:tabular-nums">${esc(r.qty || '—')}</td><td data-col="status">${typeof batchStatusBadge === 'function' ? batchStatusBadge(r.b.status) : esc(r.b.status || '—')}</td></tr>`).join('')}</tbody>
    </table></div>` : `<div class="card-body" style="color:var(--text-muted);font-size:13px">${flMsg('ui.eq.process_empty', null, 'No batch records it as used equipment yet.')}</div>`}
  </div>`;
}
// References: the records whose DEFINITION names this equipment (panels,
// presets, methods, formula steps). Structural, so it lives on the Definition
// tab (shown for every unit, even one never used), not under Performance.
function _eqRefsHtml(e, u, footHtml) {
  const chips = (records, route, label) => records.length
    ? `<div style="margin-bottom:10px"><div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px;font-weight:600;margin-bottom:5px">${label}</div>
        <div style="display:flex;flex-wrap:wrap;gap:8px">${records.map(r => `<a class="badge badge-blue" style="cursor:pointer" onclick="navigate('${route}','${r.id}')">${esc(r.name || r.uid || r.id)}</a>`).join('')}</div></div>` : '';
  const n = u.panels.length + u.presets.length + u.methods.length + u.formulas.length;
  return `<div class="card" style="margin-top:16px"><div class="card-header"><h2>${flMsg('ui.eq.referenced_by', null, 'Referenced by')}</h2><span style="font-size:11.5px;color:var(--dk-muted, #64748b)">${n ? flMsg('ui.eq.refs_named', { n }, `${n} definition${n === 1 ? ' names' : 's name'} this equipment`) : flMsg('ui.eq.refs_none', null, 'not named in any panel, preset, method or formula step yet')}</span></div>
    <div class="card-body">${n ? `${chips(u.panels, 'template-detail', flMsg('ui.dash.map.templates.name', null, 'Test Panels'))}${chips(u.presets, 'procedure-template-detail', flMsg('ui.dash.map.procedure_templates.name', null, 'Step Presets'))}${chips(u.methods, 'parameter-detail', flMsg('ui.dash.map.parameters.name', null, 'Test Methods'))}${chips(u.formulas, 'formulation-detail', flMsg('ui.eq.formula_steps', null, 'Formulas (steps)'))}` : ''}${footHtml ? `<div style="font-size:12.5px;color:var(--text-muted)">${footHtml}</div>` : ''}</div>
  </div>`;
}
// Performance for an instrument: what it measured, per parameter, against the
// fleet mean for the same parameter on OTHER units (the bias question).
function _eqPerformanceHtml(e, u) {
  return (h) => {
    const match = _eqMeasMatch(e);
    const evalPF = (typeof _evalPassFail === 'function') ? _evalPassFail : null;
    const val = m => { try { const ts = (typeof _perfTrendScalar === 'function') ? _perfTrendScalar(m) : { value: parseFloat(m.value) }; return Number(ts.value); } catch (_) { return parseFloat(m.value); } };
    // Per parameter × RUN CONDITION (13q): a unit that ran the 40 °C pulls was
    // compared with everyone's ambient readings and showed a false bias.
    const mine = new Map(), fleet = new Map(), pairs = [];
    (db.testResults || []).forEach(tr => (tr.measurements || []).forEach(m => {
      const pn = (m.parameter || '').trim(); if (!pn) return;
      const cond = typeof flReadingCondKey === 'function' ? flReadingCondKey(m, tr) : '';
      const v = val(m);
      const here = match(m, tr);
      if (here) pairs.push({ m, t: tr });
      const bucket = here ? mine : fleet;
      const k = pn + '\u0000' + cond;
      if (!bucket.has(k)) bucket.set(k, { k, pn, cond, pid: m.parameterId || '', n: 0, vals: [], fails: 0, unit: '' });
      // The means carry the unit (30 Nov: "4994.4" with none).
      const g = bucket.get(k); g.n++; if (!g.unit && m.unit) g.unit = m.unit; if (Number.isFinite(v)) g.vals.push(v);
      if (here && evalPF && evalPF(m, tr.templateId) === 'fail') g.fails++;
    }));
    // A parameter here under two or more conditions is named per condition.
    const condsHere = new Map();
    mine.forEach(g => { if (!condsHere.has(g.pn)) condsHere.set(g.pn, []); condsHere.get(g.pn).push(g.cond); });
    const label = (g) => {
      const cs = (condsHere.get(g.pn) || []).slice().sort((x, y) => ((x ? 1 : 0) - (y ? 1 : 0)) || x.localeCompare(y));
      if (cs.length < 2 || !g.cond) return g.pn;
      const tags = (typeof flCondTags === 'function') ? flCondTags(cs.map(c => c ? flCondKeyLabel(c) : '')) : cs;
      return `${g.pn} · ${tags[cs.indexOf(g.cond)]}`;
    };
    // Rows in the shared parameter order (type groups, the test panel's order).
    const order = (typeof flParamGroupsOf === 'function') ? flParamGroupsOf(pairs).flatMap(x => x.params) : [];
    const oi = (pn) => { const i = order.indexOf(pn); return i < 0 ? 1e6 : i; };
    const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
    const fmt = v => v == null ? '—' : (typeof _fmtPerfValue === 'function' ? _fmtPerfValue(v) : (+v.toPrecision(4)).toString());
    let rows = [...mine.values()]
      .sort((a, b) => (oi(a.pn) - oi(b.pn)) || ((a.cond ? 1 : 0) - (b.cond ? 1 : 0)) || a.cond.localeCompare(b.cond))
      .map(g => { const f = fleet.get(g.k); const mm = mean(g.vals), fm = f ? mean(f.vals) : null; const bias = (mm != null && fm != null && fm !== 0) ? (mm - fm) / Math.abs(fm) * 100 : null; return { pn: label(g), param: g.pn, pid: g.pid, n: g.n, mean: mm, fails: g.fails, fleet: fm, fleetN: f ? f.n : 0, bias, unit: g.unit }; });
    rows = (typeof sortData === 'function') ? sortData(rows, 'eqPerf', (r, col) => (col === 'mean' || col === 'fleet' || col === 'bias') ? (r[col] == null ? -Infinity : r[col]) : r[col]) : rows;
    const table = rows.length ? `<div class="table-wrap"><table id="eq-perf-table" class="tmpl-usage-table resizable-cols" data-no-freeze>
      <thead><tr>${h.th('eqPerf', 'pn', flMsg('ui.col.parameter', null, 'Parameter'))}${h.th('eqPerf', 'n', flMsg('ui.tpl.readings', null, 'Readings'), true)}${h.th('eqPerf', 'mean', flMsg('ui.eq.perf_mean_here', null, 'Mean here'), true)}${h.th('eqPerf', 'fleet', flMsg('ui.eq.perf_mean_elsewhere', null, 'Mean elsewhere'), true)}${h.th('eqPerf', 'bias', flMsg('ui.eq.perf_bias', null, 'Bias'), true)}${h.th('eqPerf', 'fails', flMsg('ui.tpl.fails', null, 'Fails'), true)}</tr></thead>
      <tbody>${rows.map(r => `<tr data-row-id="${esc(r.pid || r.pn)}">
        <td data-col="pn"><strong>${typeof paramRefHtml === 'function' ? paramRefHtml(r.param, r.pid) : esc(r.param)}</strong>${r.pn !== r.param ? ` <span style="font-size:11px;color:var(--dk-muted, #64748b)">· ${esc(r.pn.slice(r.param.length + 3))}</span>` : ''}</td>
        <td data-col="n" style="text-align:right;font-variant-numeric:tabular-nums">${r.n}</td>
        <td data-col="mean" style="text-align:right;font-variant-numeric:tabular-nums">${fmt(r.mean)}${r.mean != null && r.unit ? ` <span style="font-size:11px;color:var(--dk-muted, #64748b)">${esc(r.unit)}</span>` : ''}</td>
        <td data-col="fleet" style="text-align:right;font-variant-numeric:tabular-nums;color:${r.fleetN ? 'var(--text)' : 'var(--dk-faint, #94a3b8)'}" title="${r.fleetN ? flMsg('ui.eq.perf_fleet_tip', { n: r.fleetN }, `${r.fleetN} reading${r.fleetN === 1 ? '' : 's'} of this parameter on other instruments`) : flMsg('ui.eq.perf_fleet_none', null, 'No other instrument measures this parameter')}">${r.fleetN ? fmt(r.fleet) + (r.fleet != null && r.unit ? ` <span style="font-size:11px;color:var(--dk-muted, #64748b)">${esc(r.unit)}</span>` : '') : flMsg('ui.eq.perf_only_here', null, 'only here')}</td>
        <td data-col="bias" style="text-align:right;font-variant-numeric:tabular-nums;color:${r.bias == null ? 'var(--dk-faint, #94a3b8)' : Math.abs(r.bias) < 2 ? 'var(--dk-green-fg, #16a34a)' : Math.abs(r.bias) < 10 ? 'var(--dk-amber-fg, #d97706)' : 'var(--dk-red-fg, #dc2626)'}" title="${flMsg('ui.eq.perf_bias_tip', null, 'Mean here vs mean on other instruments, as a share of the latter')}">${r.bias == null ? '—' : `${r.bias > 0 ? '+' : ''}${r.bias.toFixed(1)}%`}</td>
        <td data-col="fails" style="text-align:right;font-variant-numeric:tabular-nums;color:${r.fails ? 'var(--dk-red-fg, #dc2626)' : 'var(--dk-faint, #94a3b8)'}">${r.fails || '—'}</td>
      </tr>`).join('')}</tbody></table></div>` : '';
    const perf = `<div class="card" style="margin-bottom:16px"><div class="card-header"><h2>${flMsg('ui.eq.perf_title', null, 'Measured on this instrument')}</h2><span style="font-size:11.5px;color:var(--dk-muted, #64748b)">${flMsg('ui.eq.perf_note', { n: rows.length, s: rows.length === 1 ? '' : 's' }, `${rows.length} parameter${rows.length === 1 ? '' : 's'} · Bias compares this unit's mean with the same parameter on other instruments — see Instrument Drift in Test Analytics for the time view`)}</span></div>${table}</div>`;
    return perf + _eqProcessHtml(e, u);
  };
}
function _eqUsageHtml(e) {
  _eqUsageRegister();
  const u = _equipUsage(e);
  const tests = _eqUsageTests(e);
  if (!tests.length) {
    // Process equipment (no measurements resolve to it): lead with process use.
    const last = (u.batches || []).map(b => flLocalDay(b.preparedDate || b.createdAt)).filter(Boolean).sort().pop() || '—';
    const kpi = (label, value) => `<div class="detail-field"><div class="label">${label}</div><div class="value">${value}</div></div>`;
    const fset = new Set((u.batches || []).map(b => b.formulationId).filter(Boolean));
    return `<div class="card" style="margin-bottom:16px"><div class="card-body"><div class="detail-grid" style="grid-template-columns:repeat(5,1fr)">
        ${kpi(flMsg('ui.eq.kpi_batches_run', null, 'Batches run'), (u.batches || []).length)}${kpi(flMsg('ui.tpl.last_run', null, 'Last run'), esc(last))}${kpi(flMsg('ui.eq.kpi_formulas_batches', null, 'Formulas (batches)'), fset.size)}${kpi(flMsg('ui.eq.formula_steps', null, 'Formulas (steps)'), (u.formulas || []).length)}${kpi(flMsg('ui.col.measurements', null, 'Measurements'), '<span style="color:var(--dk-faint, #94a3b8)" title="' + flMsg('ui.eq.no_meas_tip', null, 'No test measurement resolves to this equipment as its instrument') + '">' + flMsg('ui.list.none', null, 'none') + '</span>')}
      </div><div style="font-size:11px;color:var(--text-muted);margin-top:8px">${Array.isArray(window.flMyCaps) && !window.flMyCaps.includes('project.see_all') ? `${flMsg('ui.eq.counts_only_your_projects', null, "Counts only your projects. Restricted projects you're not in may have used it.")}` : flMsg('ui.eq.no_meas_note', {}, 'No measurements resolve to this unit as their instrument, so it reads as process equipment: batches that used it, and the definitions that call for it.')}</div></div></div>`
      + _eqProcessHtml(e, u);
  }
  if (typeof _usageTabHtml !== 'function') return '';
  return _usageTabHtml({
    kind: 'equipment', record: e, tests, measFilter: _eqMeasMatch(e), viewPrefix: 'eq', idPrefix: 'eq', state: _eqUsage, setFn: '_eqUsageSet',
    note: flMsg('ui.eq.usage_note', null, 'Every reading taken on this unit: named on the measurement, set by its Test Method, or the report\'s default. Batches run on it are under Performance & process.'),   // one line (30 Nov)
    emptyText: '',
    where: flMsg('ui.eq.usage_where', null, 'Where readings from this instrument landed: by formula, batch, sample, project or lab'),
    performanceLabel: flMsg('ui.eq.usage_perf_label', null, 'Performance & process'), performanceTip: flMsg('ui.eq.usage_perf_tip', null, 'What this unit measured vs other instruments (bias), and the batches run on it'),
    reportsTip: flMsg('ui.eq.usage_reports_tip', null, 'Every report with a measurement taken on this instrument'),
    performanceHtml: _eqPerformanceHtml(e, u),
  });
}

function renderEquipmentDetail(id) {
  const e = getEquipment(id);
  if (!e) { navigate('equipment'); return; }
  {
    const _star = (typeof favStarHtml === 'function') ? favStarHtml('equipment', e.id) + ' ' : '';
    document.getElementById('page-title').innerHTML = _star + esc(e.name || flMsg('ui.eq.unnamed', null, '(unnamed equipment)'));
  }
  // Edit in the top bar: last and blue since 19 Oct (Jun: a library page's main action, like the lab pages' next step;
  // it was first and grey from 2026-10-08). It opens
  // the Edit Equipment dialog, as the list's ⋯ Edit does: one editor for the record
  // (19o, Jun: Equipment edits in a dialog like almost everything else; the on-page
  // Properties editor it had since v1.11.141 is gone).
  document.getElementById('topbar-actions').innerHTML = `
    <button class="btn btn-secondary btn-sm" data-of="always" onclick="duplicateEquipmentUI('${e.id}')">${ICON.dup || '⎘'} ${flMsg('ui.tpl.duplicate', null, 'Duplicate')}</button>
    <button class="btn btn-secondary btn-sm" onclick="openLabelPrintModal('equipment',['${e.id}'])" title="${flMsg('ui.eq.detail_label_tip', null, 'Print a barcode / QR asset label for this equipment')}">${ICON.barcode} ${flMsg('ui.eq.detail_label', null, 'Label')}</button>
    ${typeof openReportModal === 'function' ? `<button class="btn btn-secondary btn-sm" data-of="always" onclick="openReportModal('equipment','${e.id}')"><img class="print-icon" src="icns-svg/actions/report.svg?v=2a4ccf44a0" alt=""> ${flMsg('ui.tpl.report', null, 'Report')}</button>` : ''}
    <button class="btn btn-secondary btn-sm" data-of="always" data-of-sep="before" onclick="_eqOpenAnalytics('${e.id}')" title="${flMsg('ui.eq.analytics_tip', null, 'Open Test Analytics on Instrument Drift — compare what each instrument reads over time')}"><img class="svg-icon" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt="" aria-hidden="true"> ${flMsg('ui.eq.analytics_btn', null, 'Open in Test Analytics')}</button>
    ${typeof flShareTrioHtml === 'function' ? flShareTrioHtml('equipment', e.id, 'equipment', true) : ''}
    <!-- Edit is this library page's main action, blue and last like the lab pages' next step (Jun, 19 Oct). -->
    <button class="btn btn-primary btn-sm" title="${flMsg('ui.tpl.edit_record_title', null, 'Edit this record')}" onclick="openEquipmentModal('${e.id}')">${ICON.edit} ${flMsg('ui.cli.act_edit', null, 'Edit')}</button>
    <button class="btn btn-danger btn-sm" data-of="always" onclick="confirmDeleteEquipment('${e.id}','${escJsAttr(e.name || '')}')"><span class="fl-cross" aria-hidden="true"></span> ${flMsg('ui.docs.confirm_delete', null, 'Delete')}</button>
  `;
  const safeName = esc(e.name || '');
  const stStyle = _EQUIP_STATUS_STYLE[e.status] || _EQUIP_STATUS_STYLE['Retired'];
  const u = _equipUsage(e);
  const { total: usageN } = _equipUsageSummary(u);

  const specs = [
    [flMsg('ui.col.category', null, 'Category'), e.category], [flMsg('ui.col.asset_tag', null, 'Asset Tag'), e.assetTag],
    [flMsg('ui.col.model', null, 'Model'), e.model], [flMsg('ui.eq.field_serial', null, 'Serial #'), e.serial], [flMsg('ui.col.manufacturer', null, 'Manufacturer'), e.manufacturer],
    [flMsg('ui.col.location', null, 'Location'), e.location], [flMsg('ui.eq.field_owner', null, 'Owner / Custodian'), e.owner],
  ].filter(([, val]) => val && String(val).trim());

  const _usageCount = (typeof _eqUsageTests === 'function' ? _eqUsageTests(e).length : 0) + (u.batches || []).length;
  document.getElementById('content').innerHTML = `
    <div class="breadcrumb">
      <a onclick="navigate('equipment')">${flMsg('ui.col.equipment', null, 'Equipment')}</a>
      <span class="sep">›</span>
      <span>${safeName}</span>
    </div>
    ${typeof flTalkBarHtml === 'function' ? flTalkBarHtml('equipment', e) : ''}

    <div class="tabs" id="eq-tabs">
      <div class="tab${['usage', 'history'].includes(_eqLastTab) ? '' : ' active'}" onclick="_eqTab('definition')">${flMsg('ui.tpl.tab_definition', null, 'Definition')}</div>
      <div class="tab${_eqLastTab === 'usage' ? ' active' : ''}" onclick="_eqTab('usage')">${flMsg('ui.col.usage', null, 'Usage')}${flTabCount(_usageCount)}</div>
      <div class="tab${_eqLastTab === 'history' ? ' active' : ''}" onclick="_eqTab('history')" title="${flMsg('ui.tpl.tab_history_title', null, 'Every change: who, when, and what changed')}">${typeof flHistoryTabLabel === 'function' ? flHistoryTabLabel('equipment', e.id) : flMsg('ui.audit.history', null, 'History')}</div>
    </div>

    <div id="eq-pane-definition" ${['usage', 'history'].includes(_eqLastTab) ? 'style="display:none"' : ''}>
    <div class="card">
      <div class="card-body">
        <div style="display:flex;gap:14px;align-items:flex-start">
          ${e.coverThumb ? coverThumbDetail(e) : equipmentCoverHtml(e, 72, { radius: 8 })}
          <div style="min-width:0;flex:1">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <span onclick="event.stopPropagation()">${typeof favStarHtml === 'function' ? favStarHtml('equipment', e.id) : ''}</span>
              <h1 style="margin:0;font-size:22px;font-weight:600">${safeName}</h1>
              <button type="button" class="badge eq-status-btn" style="${stStyle};border:0;cursor:pointer" title="${flMsg('ui.eq.status_title', null, 'Set In service / Out of service')}" onclick="openEquipStatusModal('${e.id}')">${esc(e.status || 'In service')} <span aria-hidden="true">▾</span></button>
            </div>
            ${e.uid ? `<div style="font-family:monospace;font-size:11.5px;color:var(--text-muted);margin-top:6px">${esc(e.uid)}${e.model ? ' · ' + esc(e.model) : ''} · ${flMsg('ui.eq.updated_on', { d: shortDate(e.updatedAt || e.createdAt) }, 'updated ' + shortDate(e.updatedAt || e.createdAt))}</div>` : ''}
          </div>
        </div>
      </div>
    </div>

    <div class="card" style="margin-top:16px">
      <!-- No Edit here: the top bar's Edit opens the same dialog (30 Nov, Jun: "two edit buttons, do we need both?"). -->
      <div class="card-header">
        <h2>${flMsg('ui.fprint.sec_properties', null, 'Properties')}</h2>
      </div>
      <div class="card-body">
        ${(specs.length
              ? `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:14px">
                  ${specs.map(([label, val]) => `
                    <div style="padding:10px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px">
                      <div style="font-size:11px;color:var(--text-muted);letter-spacing:normal;font-weight:600">${label}</div>
                      <div style="font-size:14px;font-weight:500;margin-top:3px;color:var(--text)">${esc(String(val))}</div>
                    </div>`).join('')}
                </div>`
              : (e.notes ? '' : `<div style="color:var(--text-muted);font-size:13px;font-style:italic">${flMsg('ui.eq.no_properties', {}, 'No properties recorded yet — click Edit to add category, model, serial, location, and more.')}</div>`))
            // Notes (35t): the Edit dialog and the examples import write them, but
            // the page never showed them. Freeform notes over time go in the
            // Notebook below; this is the record's own standing note.
            + (e.notes ? `<div style="${specs.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.equipment.html.template.dfd991d558", { defaultValue: "margin-top:14px;" }) : ('margin-top:14px;')) : ''}padding:10px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px"><div style="font-size:11px;color:var(--text-muted);font-weight:600">${flMsg('ui.col.notes', null, 'Notes')}</div><div style="font-size:13.5px;margin-top:3px;color:var(--text);white-space:pre-wrap">${esc(String(e.notes))}</div></div>` : '')}
      </div>
    </div>

    ${typeof eqCalCardHtml === 'function' ? eqCalCardHtml(e) : ''}

    ${_eqRefsHtml(e, u, _usageCount ? `${flMsg('ui.eq.refs_usage_link', null, 'Measurements and batches that used it are on the <a style="color:var(--primary);cursor:pointer" onclick="_eqTab(\'usage\')">Usage</a> tab.')}` : Array.isArray(window.flMyCaps) && !window.flMyCaps.includes('project.see_all') ? "No measurements or batches in your projects have used it." : flMsg('ui.eq.refs_foot_none', null, "No measurements or batches have used it yet."))}

    ${typeof attachSectionHtml === 'function' ? attachSectionHtml('equipment', e.id) : ''}
    ${typeof renderNotebookHtml === 'function' ? renderNotebookHtml('equipment', e.id) : ''}
    ${typeof renderEntityAuditFooterHtml === 'function' ? renderEntityAuditFooterHtml('equipment', e.id, { historyJs: "_eqTab('history')" }) : ''}
    </div>

    <div id="eq-pane-usage" ${_eqLastTab === 'usage' ? '' : 'style="display:none"'}>
      ${_eqUsageHtml(e)}
    </div>
    <div id="eq-pane-history" ${_eqLastTab === 'history' ? '' : 'style="display:none"'}>
      ${typeof flHistoryPanelHtml === 'function' ? flHistoryPanelHtml('equipment', e.id, { hostId: 'eq-history' }) : ''}
    </div>
  `;
  requestAnimationFrame(() => { if (typeof _usageWireTables === 'function') _usageWireTables(_eqTables()); });

  if (typeof attachRenderInto === 'function') {
    requestAnimationFrame(() => {
      attachRenderInto(`attach-list-${e.id}`, 'equipment', e.id);
    });
  }
}

// Datalist of equipment names for the shared instruments editor + the
// Test Method equipment field. Non-retired first.
function equipmentDatalistHtml(datalistId) {
  const opts = (db.equipment || [])
    .slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    .map(e => `<option value="${esc(e.name)}">${esc(e.model || e.status || '')}</option>`).join('');
  return `<datalist id="${datalistId || 'equipment-suggestions'}">${opts}</datalist>`;
}

// ============================================================
// EXAMPLES PICKER — "Examples" modal
// ============================================================
// Mirrors the Step Presets / Test Panels examples pickers. Curated content
// lives in data/equipment-examples.json, fetched lazily on first open and
// cached for the session. Category filter chips up top, free-text search
// next, two-pane list+preview, multi-select via row checkboxes, "⇣ Import
// selected" lands each pick as a new db.equipment row (asset tag / serial
// / location / owner intentionally blank — the user fills those in).

let _equipExamplesCache = null;
let _equipExamplesSelectedKeys = new Set();
let _equipExamplesPreviewKey = null;
let _equipExamplesCategoryFilter = null;
let _equipExamplesSearchQuery = '';
let _equipExamplesHideInLib = false;
// Remember the last-imported equipment id so the post-import render can
// scroll the new row into view (matches the duplicate-equipment UX).
let _equipLastImportedId = null;

async function _loadEquipmentExamples() {
  if (_equipExamplesCache) return _equipExamplesCache;
  try {
    const res = await fetch('data/equipment-examples.json', { cache: 'reload' });
    if (!res.ok) throw new Error('fetch failed: ' + res.status);
    _equipExamplesCache = await res.json();
    return _equipExamplesCache;
  } catch (e) {
    console.error('Failed to load example equipment', e);
    return null;
  }
}

async function openEquipmentExamplesPicker() {
  _equipExamplesSelectedKeys = new Set();
  _equipExamplesPreviewKey = null;
  _equipExamplesCategoryFilter = null;
  _equipExamplesSearchQuery = '';
  _equipExamplesHideInLib = false;
  if (typeof flExResetSession === 'function') flExResetSession();
  showModal(flMsg('ui.eq.ex_modal_title', null, '⊞ Example equipment'), `<div style="padding:40px;text-align:center;color:var(--dk-muted, #64748b)">${flMsg('ui.tpl.ex_loading', null, 'Loading examples…')}</div>`, () => _importSelectedEquipmentExamples(), /*wide*/ true, null, flMsg('ui.tpl.ex_import_btn', null, '⇣ Import selected'));
  const data = await _loadEquipmentExamples();
  const modalBody = document.querySelector('.modal-body');
  if (!modalBody) return;
  if (!data) {
    modalBody.innerHTML = `<div style="padding:40px;text-align:center;color:var(--dk-red-fg, #b91c1c)">${flMsg('ui.eq.ex_load_err', {}, "Couldn't load examples. Check the browser console for details.")}</div>`;
    return;
  }
  modalBody.innerHTML = _renderEquipmentExamplesPickerBody(data);
}

function _equipExamplesFilterList(data) {
  let list = data.equipment || [];
  if (_equipExamplesCategoryFilter) {
    list = list.filter(e => e.category === _equipExamplesCategoryFilter);
  }
  const q = (_equipExamplesSearchQuery || '').trim().toLowerCase();
  if (q) {
    list = list.filter(e => {
      const fields = [e.name, e.category, e.model, e.manufacturer, e.notes].filter(Boolean).join(' ').toLowerCase();
      return fields.includes(q);
    });
  }
  if (_equipExamplesHideInLib) { const idx = flExLibIndex(db.equipment); list = list.filter(e => !flExInLib(e, idx)); }
  return flExSort(list, data.categories, e => e.category);
}

// Grouped by category in the All view; "In library" marking (build 32r).
function _equipExamplesListHtml(items) {
  const idx = flExLibIndex(db.equipment);
  return flExListHtml(items, !_equipExamplesCategoryFilter, e => e.category, e => _equipExampleRowHtml(e, idx));
}

function _equipExamplesSetHideInLib(on) {
  _equipExamplesHideInLib = !!on;
  // Hidden rows must not be imported unseen: hiding un-ticks them (32w).
  if (on && _equipExamplesCache) { const idx = flExLibIndex(db.equipment); (_equipExamplesCache.equipment || []).forEach(x => { if (flExInLib(x, idx)) _equipExamplesSelectedKeys.delete(x.key); }); }
  _equipExamplesPreviewKey = null;
  const body = document.querySelector('.modal-body');
  if (body && _equipExamplesCache) body.innerHTML = _renderEquipmentExamplesPickerBody(_equipExamplesCache);
}

function _renderEquipmentExamplesPickerBody(data) {
  const equipment = _equipExamplesFilterList(data);
  const selCount = _equipExamplesSelectedKeys.size;

  // Category filter pills
  const pills = [
    { key: null, label: flMsg('ui.tpl.ex_all', null, 'All') + ' (' + data.equipment.length + ')' },
    ...data.categories.map(cat => ({
      key: cat,
      label: `${cat} (${data.equipment.filter(e => e.category === cat).length})`,
    })),
  ].map(p => {
    const on = (_equipExamplesCategoryFilter || null) === (p.key || null);
    const safe = p.key ? escJsAttr(p.key) : '';
    return `<button class="ing-filter-chip${on ? ' on' : ''}" onclick="_equipExamplesSetCategory(${p.key ? `'${safe}'` : 'null'})">${esc(p.label)}</button>`;
  }).join('');

  const listItems = _equipExamplesListHtml(equipment);
  const _libIdx = flExLibIndex(db.equipment);
  const _nInLib = (data.equipment || []).filter(e => flExInLib(e, _libIdx)).length;

  const previewItem = equipment.find(e => e.key === _equipExamplesPreviewKey) || equipment[0];
  if (previewItem && !_equipExamplesPreviewKey) _equipExamplesPreviewKey = previewItem.key;
  const previewHtml = previewItem ? _renderEquipmentExamplePreview(previewItem) :
    `<div style="padding:30px;text-align:center;color:var(--dk-faint, #94a3b8);font-size:12.5px">${flMsg('ui.equip.empty_match_filter', {}, 'No equipment matches the current filter.')}</div>`;

  return `
    <div style="padding:10px 14px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:8px;margin-bottom:14px;font-size:12px;color:var(--dk-amber-fg, #78350f);line-height:1.5">
      <strong><span class="fl-warn" aria-hidden="true"></span> ${flMsg('ui.eq.ex_warn_title', null, 'Example records, not validated for your lab.')}</strong>
      ${flMsg('ui.eq.ex_warn_note', null, 'Model numbers and notes are common real-world references — adjust each one to match the actual unit on YOUR bench (asset tag, serial, location, calibration cadence).')}
    </div>

    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">${pills}</div>

    <div style="margin-bottom:10px;display:flex;align-items:center;gap:12px">
      <input id="equip-ex-search" type="text" placeholder="${flMsg('ui.eq.ex_search_placeholder', null, 'Search equipment…')}" value="${esc(_equipExamplesSearchQuery)}" oninput="_equipExamplesSetSearch(this.value)" style="flex:1;min-width:0;padding:6px 10px;border:1px solid var(--border);border-radius:10px;font-size:13px" />
      ${flExLibToggleHtml(_nInLib, _equipExamplesHideInLib, '_equipExamplesSetHideInLib')}
    </div>

    <div style="display:grid;grid-template-columns:minmax(280px,1fr) minmax(360px,1.4fr);gap:14px;height:55vh;min-height:300px">
      <div id="equip-ex-list" style="overflow-y:auto;min-height:0;border:1px solid var(--border);border-radius:8px;padding:6px;background:var(--dk-subtle, #fafbff)">
        ${listItems || `<div style="padding:20px;text-align:center;color:var(--dk-faint, #94a3b8)">${flMsg('ui.equip.empty_match_filter', { }, 'No equipment matches the current filter.')}</div>`}
      </div>
      <div id="equip-ex-preview" style="overflow-y:auto;min-height:0;border:1px solid var(--border);border-radius:8px;padding:14px;background:var(--dk-surface, #fff)">
        ${previewHtml}
      </div>
    </div>

    <div style="margin-top:12px;padding:8px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px;font-size:12px;color:var(--dk-text-3, #475569);display:flex;align-items:center;gap:10px">
      <strong id="equip-ex-selcount" style="color:${selCount ? 'var(--dk-sky-fg, #0369a1)' : 'var(--dk-faint, #94a3b8)'}">${selCount}</strong>
      <span id="equip-ex-selword">${flMsg('ui.eq.ex_selword', { n: selCount, s: selCount === 1 ? flMsg('ui.ingf.piece', null, 'piece') : flMsg('ui.cost.pieces', null, 'pieces') }, (selCount === 1 ? 'piece' : 'pieces') + ' of equipment selected for import.')}</span>
      <span style="margin-left:auto;color:var(--dk-faint, #94a3b8);font-size:11px">${flMsg('ui.eq.ex_regular_note', null, 'Imported records are regular library entries you can edit, rename, or delete.')}</span>
    </div>
  `;
}

function _equipExampleRowHtml(e, idx) {
  const inLib = flExInLib(e, idx || flExLibIndex(db.equipment));
  const checked = _equipExamplesSelectedKeys.has(e.key);
  const isPreview = _equipExamplesPreviewKey === e.key;
  const safe = escJsAttr(e.key);
  return `<div class="equip-ex-row${isPreview ? ' preview' : ''}${inLib ? ' fl-ex-row-inlib' : ''}" data-key="${esc(e.key)}" onclick="_equipExamplesPreview('${safe}')" style="display:flex;gap:10px;padding:10px 12px;cursor:pointer;border-radius:6px;border:1px solid ${isPreview ? '#bfdbfe' : 'transparent'};background:${isPreview ? 'var(--dk-blue-bg, #eff6ff)' : (checked ? 'var(--dk-amber-bg, #fffbeb)' : 'transparent')};margin-bottom:4px">
    <input type="checkbox" ${checked ? 'checked' : ''} onclick="event.stopPropagation();_equipExamplesToggle('${safe}')" style="margin-top:2px;width:14px;height:14px;cursor:pointer" />
    <div style="flex:1;min-width:0">
      <div style="font-size:13px;font-weight:600;color:var(--dk-text, #0f172a);line-height:1.3">${esc(e.name)}${inLib ? flExInLibBadgeHtml() : ''}</div>
      ${e.model || e.manufacturer ? `<div style="font-size:11.5px;color:var(--dk-muted, #64748b);line-height:1.4;margin-top:2px;font-family:ui-monospace,Menlo,monospace">${esc(e.model || '')}${e.model && e.manufacturer ? ' · ' : ''}${esc(e.manufacturer || '')}</div>` : ''}
      <div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:3px">${esc(e.category)}</div>
    </div>
  </div>`;
}

function _renderEquipmentExamplePreview(item) {
  if (!item) return '';
  const rows = [
    [flMsg('ui.col.category', null, 'Category'),     item.category],
    [flMsg('ui.col.model', null, 'Model'),        item.model],
    [flMsg('ui.col.manufacturer', null, 'Manufacturer'), item.manufacturer],
    // Pro: the interval it is imported with (22s); a typical start, the lab's SOP decides.
    [flMsg('ui.col.calibration', null, 'Calibration'),  (item.calIntervalMonths && typeof eqCalOn === 'function' && eqCalOn()) ? flMsg('ui.eq.ex_cal_interval', { n: item.calIntervalMonths }, `Every ${item.calIntervalMonths} months (typical; set on import)`) : ''],
  ].filter(([, v]) => v);
  const specTable = rows.length ? `
    <table style="width:100%;border-collapse:collapse;margin-top:8px">
      <tbody>${rows.map(([k, v]) => `<tr>
        <td style="padding:4px 8px;font-size:11.5px;color:var(--dk-muted, #64748b);width:38%;vertical-align:top">${esc(k)}</td>
        <td style="padding:4px 8px;font-size:12px;color:var(--dk-text, #0f172a)">${esc(String(v))}</td>
      </tr>`).join('')}</tbody>
    </table>` : '';
  return `
    <div style="margin-bottom:6px;display:flex;align-items:flex-start;justify-content:space-between;gap:10px">
      <div style="min-width:0;flex:1">
        <div style="font-size:14px;font-weight:600;color:var(--dk-text, #0f172a)">${esc(item.name)}${flExInLib(item, flExLibIndex(db.equipment)) ? flExInLibBadgeHtml() : ''}</div>
      </div>
      <span class="badge badge-blue fl-val" style="font-size:11px;white-space:nowrap">${esc(item.category)}</span>
    </div>
    ${specTable}
    ${item.notes ? `<div style="margin-top:10px;padding:8px 10px;background:var(--dk-subtle, #f8fafc);border-left:3px solid var(--dk-line, #cbd5e1);border-radius:4px;font-size:11.5px;color:var(--dk-text-3, #475569);line-height:1.5">
      <strong style="color:var(--dk-text-2, #334155)">${flMsg('ui.col.notes', null, 'Notes')}:</strong> ${esc(item.notes)}
    </div>` : ''}
    <div style="margin-top:10px;padding:6px 10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:11px;color:var(--dk-amber-fg, #78350f)">
      ${flMsg('ui.eq.ex_blank_fields', null, 'Asset tag, serial #, location, and owner are intentionally left blank so you can fill in YOUR unit\'s details after import.')}
    </div>`;
}

function _equipExamplesSetCategory(cat) {
  _equipExamplesCategoryFilter = cat || null;
  _equipExamplesPreviewKey = null;
  const body = document.querySelector('.modal-body');
  if (body && _equipExamplesCache) body.innerHTML = _renderEquipmentExamplesPickerBody(_equipExamplesCache);
}

function _equipExamplesSetSearch(q) {
  _equipExamplesSearchQuery = q || '';
  if (!_equipExamplesCache) return;
  const equipment = _equipExamplesFilterList(_equipExamplesCache);
  if (!equipment.find(e => e.key === _equipExamplesPreviewKey)) {
    _equipExamplesPreviewKey = equipment[0]?.key || null;
  }
  const listEl = document.getElementById('equip-ex-list');
  if (listEl) {
    listEl.innerHTML = equipment.length
      ? _equipExamplesListHtml(equipment)
      : `<div style="padding:20px;text-align:center;color:var(--dk-faint, #94a3b8)">${flMsg('ui.equip.empty_match_filter', null, 'No equipment matches.')}</div>`;
  }
  const previewEl = document.getElementById('equip-ex-preview');
  if (previewEl) {
    const preview = equipment.find(e => e.key === _equipExamplesPreviewKey);
    previewEl.innerHTML = preview ? _renderEquipmentExamplePreview(preview) :
      `<div style="padding:30px;text-align:center;color:var(--dk-faint, #94a3b8);font-size:12.5px">${flMsg('ui.equip.empty_match_filter', undefined, 'No equipment matches.')}</div>`;
  }
}

function _equipExamplesPreview(key) {
  _equipExamplesPreviewKey = key;
  if (!_equipExamplesCache) return;
  const equipment = _equipExamplesFilterList(_equipExamplesCache);
  const preview = equipment.find(e => e.key === key);
  const previewEl = document.getElementById('equip-ex-preview');
  if (previewEl && preview) {
    previewEl.innerHTML = _renderEquipmentExamplePreview(preview);
    previewEl.scrollTop = 0;
  }
  document.querySelectorAll('.equip-ex-row').forEach(row => {
    const rowKey = row.getAttribute('data-key');
    const isPreview = rowKey === key;
    const isSelected = _equipExamplesSelectedKeys.has(rowKey);
    row.style.background = isPreview ? 'var(--dk-blue-bg, #eff6ff)' : (isSelected ? 'var(--dk-amber-bg, #fffbeb)' : 'transparent');
    row.style.borderColor = isPreview ? 'var(--dk-blue-line, #bfdbfe)' : 'transparent';
  });
}

function _equipExamplesToggle(key) {
  if (_equipExamplesSelectedKeys.has(key)) _equipExamplesSelectedKeys.delete(key);
  else _equipExamplesSelectedKeys.add(key);
  const ex = (_equipExamplesCache?.equipment || []).find(e => e.key === key);
  flExWarnIfInLib(ex, flExLibIndex(db.equipment), _equipExamplesSelectedKeys.has(key));
  document.querySelectorAll('.equip-ex-row').forEach(row => {
    const rowKey = row.getAttribute('data-key');
    const isPreview = _equipExamplesPreviewKey === rowKey;
    const isSelected = _equipExamplesSelectedKeys.has(rowKey);
    row.style.background = isPreview ? 'var(--dk-blue-bg, #eff6ff)' : (isSelected ? 'var(--dk-amber-bg, #fffbeb)' : 'transparent');
    const cb = row.querySelector('input[type="checkbox"]');
    if (cb) cb.checked = isSelected;
  });
  const sel = document.getElementById('equip-ex-selcount');
  if (sel) {
    const n = _equipExamplesSelectedKeys.size;
    sel.textContent = String(n);
    sel.style.color = n ? 'var(--dk-sky-fg, #0369a1)' : 'var(--dk-faint, #94a3b8)';
    const lbl = document.getElementById('equip-ex-selword');
    if (lbl) lbl.textContent = flMsg('ui.eq.ex_selword', { n, s: n === 1 ? flMsg('ui.ingf.piece', null, 'piece') : flMsg('ui.cost.pieces', null, 'pieces') }, (n === 1 ? 'piece' : 'pieces') + ' of equipment selected for import.');
  }
}

function _importSelectedEquipmentExamples() {
  if (!_equipExamplesCache || !_equipExamplesSelectedKeys.size) {
    flRefuse(flMsg('ui.eq.ex_tick_one', null, 'Tick at least one piece of equipment to import.'));
    return false; // keep modal open
  }
  const picks = _equipExamplesCache.equipment.filter(e => _equipExamplesSelectedKeys.has(e.key));
  let imported = 0;
  let lastId = null;
  picks.forEach(item => {
    // Map to db schema. Drop the picker-only `key`. Leave assetTag /
    // serial / location / owner blank — the user fills them in for
    // their specific unit.
    const created = createEquipment({
      exampleKey: item.key,   // "In library" survives a later rename (32r)
      name: item.name,
      category: item.category || '',
      model: item.model || '',
      manufacturer: item.manufacturer || '',
      notes: item.notes || '',
      status: 'In service',
      // A typical calibration interval to start from (22s), on Pro (equipment.calibration).
      ...((item.calIntervalMonths && typeof eqCalOn === 'function' && eqCalOn()) ? { calIntervalMonths: item.calIntervalMonths } : {}),
    });
    if (created) { imported++; lastId = created.id; }
  });
  _equipLastImportedId = lastId;
  toast(flMsg('ui.eq.ex_imported_toast', { n: imported, s: imported === 1 ? '' : 's' }, `Imported ${imported} example record${imported === 1 ? '' : 's'} into your Equipment library.\n\nEach is editable — set the asset tag, serial #, location, and owner for YOUR specific unit.`));
  renderEquipment();
  // After re-render, scroll the last-imported row into view.
  if (lastId) {
    requestAnimationFrame(() => {
      const row = document.querySelector(`[data-row-id="${lastId}"]`);
      if (row) { row.scrollIntoView({ behavior: 'smooth', block: 'center' }); row.style.transition = 'background 1.5s'; row.style.background = 'var(--dk-amber-bg, #fffbeb)'; setTimeout(() => row.style.background = '', 1800); }
    });
  }
}

// ============================================================
// EQUIPMENT REPORT (30 Nov, Jun: "check the Equipment report layout too" → there was none → "Yes, build it").
// One instrument on paper: identity and service status, its calibration standing and history, readings to doubt after
// an out-of-tolerance calibration, what it measured (per parameter), where it is named, and the reports that used it.
// Rides the report engine (js/report-engine.js): deterministic facts, the AI only words them. Here, not in
// js/equipment-calibration.js, whose copy in mcp/vendor must stay identical (it uses that file's eqCal* at call time).
// ============================================================
// Readings taken ON this instrument, resolved per measurement as the Usage tab counts them.
function _eqRptReadings(e) {
  const nm = String((e && e.name) || '').trim().toLowerCase();
  const out = [];
  (db.testResults || []).forEach(t => {
    if (!t || t._trashed || t.deletedAt) return;
    (t.measurements || []).forEach(m => {
      let r = null; try { r = (typeof _trMeasInstrument === 'function') ? _trMeasInstrument(m, t) : null; } catch (_) { r = null; }
      const hit = [r, ...(Array.isArray(m && m.alsoUsed) ? m.alsoUsed : [])].some(x => x && (x.equipmentId ? x.equipmentId === e.id : (nm && String(x.name || '').trim().toLowerCase() === nm)));
      if (hit) out.push({ t, m });
    });
  });
  return out;
}
if (typeof registerReportSpec === 'function') registerReportSpec('equipment', {
  title: flMsg('ui.eq.rpt_title', null, 'Equipment Report'),
  find: id => (db.equipment || []).find(x => x && x.id === id),
  name: e => e.name || e.uid || flMsg('ui.col.equipment', null, 'Equipment'),
  gather: e => {
    const usage = (typeof _equipUsage === 'function') ? _equipUsage(e) : { panels: [], presets: [], methods: [], formulas: [], batches: [], tests: [] };
    const reads = _eqRptReadings(e);
    const tests = [...new Set(reads.map(x => x.t))].sort(flNewestTest);
    const cal = eqCalStatus(e), hist = eqCalHistory(e), suspect = eqCalSuspect(e, tests);
    const byParam = new Map();
    reads.forEach(({ t, m }) => {
      const k = String(m.parameter || '').trim() || '—';
      const P = byParam.get(k) || { name: k, n: 0, pass: 0, fail: 0, first: '', last: '', unit: m.unit || '' };
      P.n++;
      const st = (typeof _evalPassFail === 'function') ? _evalPassFail(m, t.templateId) : '';
      if (st === 'pass') P.pass++; else if (st === 'fail') P.fail++;
      const d = t.testDate ? String(t.testDate).slice(0, 10) : (t.createdAt && typeof flLocalDay === 'function' ? flLocalDay(t.createdAt) : '');   // a saved time is its local day
      if (d && (!P.first || d < P.first)) P.first = d;
      if (d && (!P.last || d > P.last)) P.last = d;
      byParam.set(k, P);
    });
    return { e, usage, reads, tests, cal, hist, suspect, params: [...byParam.values()].sort((a, b) => b.n - a.n) };
  },
  aiContext: f => {
    const e = f.e;
    return [
      'Report type: Equipment (one instrument).',
      `Equipment: ${e.name || '—'} (${e.uid || '—'})${e.category ? '; ' + e.category : ''}${e.manufacturer ? '; ' + e.manufacturer : ''}${e.model ? ' ' + e.model : ''}. Status: ${e.status || 'In service'}.`,
      f.cal.state !== 'none' ? `Calibration: ${eqCalStatusText(f.cal)}${f.cal.interval ? `; every ${f.cal.interval} months` : ''}; ${f.hist.length} calibration(s) on record.` : 'No calibration tracked.',
      f.suspect ? `Out-of-tolerance calibration on ${f.suspect.at} (${f.suspect.kind}): ${f.suspect.tests.length} report(s) and ${f.suspect.batches.length} batch(es) since the last good calibration are in doubt.` : '',
      `Used for ${f.reads.length} reading(s) in ${f.tests.length} test report(s) across ${f.params.length} parameter(s).`,
      f.params.length ? `Per parameter: ${f.params.slice(0, 8).map(p => `${p.name} ${p.n} readings${p.fail ? ', ' + p.fail + ' out of spec' : ''}`).join('; ')}.` : '',
    ].filter(Boolean).join('\n');
  },
  sections: (f, detail) => {
    const e = f.e, out = [];
    const off = e.status && e.status !== 'In service';
    const calBad = ['overdue', 'failed'].includes(f.cal.state);
    const banner = (off || calBad || f.suspect) ? `<div style="border:1px solid var(--dk-red-line, #fca5a5);background:var(--dk-red-bg, #fef2f2);border-radius:8px;padding:11px 13px;margin:0 0 12px;font-size:13px;color:var(--dk-red-fg, #991b1b);line-height:1.5"><strong>⚠ ${off ? _rEsc(e.status) : calBad ? _rEsc(eqCalStatusText(f.cal)) : f.suspect && f.suspect.fixedAt ? flMsg('ui.eq.rpt_readings_review', null, 'Readings to review') : flMsg('ui.eq.rpt_out_of_tol', null, 'Out of tolerance')}.</strong> ${f.suspect
      ? flMsg('ui.eq.rpt_suspect_banner', { at: _rEsc(f.suspect.at), adj: f.suspect.kind === 'adjusted' ? ' (adjusted, then passed)' : '', fixed: f.suspect.fixedAt ? `; it passed again on ${_rEsc(f.suspect.fixedAt)}` : '', reports: _rPl(f.suspect.tests.length, 'report'), batches: _rPl(f.suspect.batches.length, 'batch', 'batches'), since: _rEsc(typeof eqCalSinceText === 'function' ? eqCalSinceText(f.suspect) : 'since ' + (f.suspect.since || 'it was first used')) }, `A calibration on ${_rEsc(f.suspect.at)} found it out of tolerance${f.suspect.kind === 'adjusted' ? ' (adjusted, then passed)' : ''}${f.suspect.fixedAt ? `; it passed again on ${_rEsc(f.suspect.fixedAt)}` : ''}: ${_rPl(f.suspect.tests.length, 'report')} and ${_rPl(f.suspect.batches.length, 'batch', 'batches')} ${_rEsc(typeof eqCalSinceText === 'function' ? eqCalSinceText(f.suspect) : 'since ' + (f.suspect.since || 'it was first used'))} are listed below to review.`)
      : off ? flMsg('ui.eq.rpt_banner_oos', null, 'It should not be used for new measurements.') : flMsg('ui.eq.rpt_banner_cal', null, 'Calibrate it before new measurements.')}</div>` : '';
    const fx = [
      [flMsg('ui.rpt.col_category', null, 'Category'), e.category], [flMsg('ui.col.manufacturer', null, 'Manufacturer'), e.manufacturer], [flMsg('ui.col.model', null, 'Model'), e.model], [flMsg('ui.eq.rpt_serial', null, 'Serial'), e.serial],
      [flMsg('ui.col.asset_tag', null, 'Asset Tag'), e.assetTag], [flMsg('ui.col.location', null, 'Location'), e.location], [flMsg('ui.col.owner', null, 'Owner'), e.owner], [flMsg('ui.col.status', null, 'Status'), e.status || 'In service'],
      [flMsg('ui.col.calibration', null, 'Calibration'), f.cal.state !== 'none' ? eqCalStatusText(f.cal) : ''],
      [flMsg('ui.eq.rpt_interval', null, 'Interval'), f.cal.interval ? flMsg('ui.eq.rpt_every_months', { n: f.cal.interval }, `Every ${f.cal.interval} month${f.cal.interval === 1 ? '' : 's'}`) : ''],
      [flMsg('ui.eq.rpt_last_cal', null, 'Last calibrated'), f.cal.last ? f.cal.last + (f.cal.lastResult ? ' (' + (_EQ_CAL_RESULT_LABEL[f.cal.lastResult] || f.cal.lastResult) + ')' : '') : ''],
    ].filter(r => r[1] != null && r[1] !== '');
    out.push({ title: flMsg('ui.rpt.sec_overview', null, 'Overview'), html:
      `${banner}<div class="kpis">${_rKpi(flMsg('ui.rpt.col_test_reports', null, 'Test reports'), f.tests.length)}${_rKpi(flMsg('ui.tpl.readings', null, 'Readings'), f.reads.length)}${_rKpi(flMsg('ui.col.parameters', null, 'Parameters'), f.params.length)}${_rKpi(flMsg('ui.eq.rpt_kpi_methods', null, 'Methods'), f.usage.methods.length)}${f.hist.length ? _rKpi(flMsg('ui.eq.rpt_kpi_cals', null, 'Calibrations'), f.hist.length) : ''}</div>
      ${_rFacts(fx)}
      ${e.notes ? `<p style="font-size:12.5px;color:var(--dk-text-2, #334155);margin-top:8px;white-space:pre-line">${_rEsc(e.notes)}</p>` : ''}` });
    if (detail === 'low') return out;

    if (f.hist.length) out.push({ title: flMsg('ui.eq.rpt_cal_hist', { n: f.hist.length }, `Calibration history (${f.hist.length})`), html: _rTable(
      [{ t: flMsg('ui.col.date', null, 'Date'), i: 'date', nw: true }, { t: flMsg('ui.rpt.col_result', null, 'Result'), i: 'res', html: true }, { t: flMsg('ui.rpt.col_by', null, 'By'), i: 'by' }, { t: flMsg('ui.eq.rpt_next_due', null, 'Next due'), i: 'due', nw: true }, { t: flMsg('ui.frg.certificate', null, 'Certificate'), i: 'cert', nw: true }, { t: flMsg('ui.col.notes', null, 'Notes'), i: 'notes' }],
      // The certificate is logged as certificateRef (a number) or certificateId (an attached file), 30 Nov.
      f.hist.map(c => { const r = String(c.result || '').trim().toLowerCase(); return { date: c.date || '—',
        res: r === 'fail' ? '<span class="pill bad">' + flMsg('ui.audit.cal.fail', null, 'Fail') + '</span>' : r === 'adjusted' ? '<span class="pill warn">' + flMsg('ui.audit.cal.adjusted_pass', null, 'Adjusted, then pass') + '</span>' : r === 'pass' ? '<span class="pill ok">' + flMsg('ui.audit.cal.pass', null, 'Pass') + '</span>' : _rEsc(c.result || '—'),
        by: c.by || c.byName || '', due: c.nextDue || '', cert: c.certificateRef || c.certificate || c.certNo || c.cert || (c.certificateId ? (((e.fileAttachments || []).find(x => x && x.id === c.certificateId) || {}).name || flMsg('ui.eq.rpt_attached', null, 'Attached')) : ''), notes: c.notes || '' }; })) });

    if (f.suspect && (f.suspect.made || []).length) out.push({ title: `Batches made on it, to review (${f.suspect.made.length})`, html: _rTable(
      [{ t: 'Batch', i: 'uid', nw: true }, { t: 'Prepared', i: 'date', nw: true }, { t: 'Status', i: 'status', nw: true }, { t: 'Hold', i: 'hold', nw: true }],
      f.suspect.made.map(b => ({ uid: b.uid || '', date: _rDate(b.preparedDate || b.createdAt), status: b.status || '', hold: b.fgHold && b.fgHold.at ? (b.fgHold.releasedAt ? 'Released' : 'On hold') : '' }))) });
    if (f.suspect && f.suspect.tests.length) out.push({ title: flMsg('ui.eq.rpt_review_n', { n: f.suspect.tests.length }, `Readings to review (${f.suspect.tests.length})`), html:
      `<p class="muted" style="margin-bottom:6px">${flMsg('ui.eq.rpt_dated_pre', null, 'Reports dated ')}${_rEsc(typeof eqCalSinceText === 'function' ? eqCalSinceText(f.suspect).replace(/^since /, 'after ') : 'after ' + (f.suspect.since || 'its first use'))}${f.suspect.until ? flMsg('ui.eq.rpt_up_to', null, ' up to ') + _rEsc(f.suspect.until) + (f.suspect.untilAt ? flMsg('ui.eq.rpt_until_at', null, ' (that day, only those entered before the calibration)') : '') : ''}.</p>`
      + _rTable([{ t: flMsg('ui.tpl.report', {}, 'Report'), i: 'uid', nw: true }, { t: flMsg('ui.col.date', null, 'Date'), i: 'date', nw: true }, { t: flMsg('ui.col.sample', null, 'Sample'), i: 'sample', nw: true }, { t: flMsg('ui.col.batch', null, 'Batch'), i: 'batch', nw: true }],
        f.suspect.tests.map(t => { const sm = (db.samples || []).find(x => x.id === t.sampleId); const b = sm && sm.batchId ? (db.batches || []).find(x => x.id === sm.batchId) : null;
          return { uid: t.uid || '', date: _rDate(t.testDate), sample: sm ? (sm.uid || '') : '', batch: b ? (b.uid || '') : '' }; })) });

    if (f.params.length) out.push({ title: flMsg('ui.eq.rpt_readings_by_param', { n: f.params.length }, `Readings by parameter (${f.params.length})`), html: _rTable(
      [{ t: flMsg('ui.col.parameter', null, 'Parameter'), i: 'name' }, { t: flMsg('ui.tpl.readings', null, 'Readings'), i: 'n', num: true }, { t: flMsg('ui.audit.cal.pass', null, 'Pass'), i: 'pass', html: true }, { t: flMsg('ui.eq.rpt_first', null, 'First'), i: 'first', nw: true }, { t: flMsg('ui.col.latest', null, 'Latest'), i: 'last', nw: true }],
      f.params.map(p => ({ name: p.name, n: p.n, pass: (p.pass + p.fail) ? `<span class="pill ${p.fail ? 'bad' : 'ok'}">${p.pass}/${p.pass + p.fail}</span>` : '—', first: p.first, last: p.last }))) });

    const named = [
      ...f.usage.methods.map(x => ({ kind: flMsg('ui.test.fallback_method', null, 'Test method'), uid: x.uid || '', name: x.name || '' })),
      ...f.usage.panels.map(x => ({ kind: flMsg('ui.test.fallback_panel', null, 'Test panel'), uid: x.uid || '', name: x.name || '' })),
      ...f.usage.presets.map(x => ({ kind: flMsg('ui.recfav.step_preset', null, 'Step preset'), uid: x.uid || '', name: x.name || '' })),
      ...f.usage.formulas.map(x => ({ kind: flMsg('ui.eq.rpt_formula_step', null, 'Formula step'), uid: x.uid || '', name: x.name || '' })),
      ...f.usage.batches.map(x => ({ kind: flMsg('ui.col.batch', null, 'Batch'), uid: x.uid || '', name: x.name || '' })),
    ];
    if (named.length) out.push({ title: flMsg('ui.eq.rpt_named_n', { n: named.length }, `Where it is named (${named.length})`), html: _rTable([{ t: flMsg('ui.col.type', null, 'Type'), i: 'kind', nw: true }, { t: flMsg('ui.col.id', null, 'ID'), i: 'uid', nw: true }, { t: flMsg('ui.col.name', null, 'Name'), i: 'name' }], named) });

    if (detail !== 'high') return out;
    if (f.tests.length) out.push({ title: flMsg('ui.rpt.sec_test_reports_n', { n: f.tests.length }, `Test reports (${f.tests.length})`), html: _rTable(
      [{ t: flMsg('ui.tpl.report', null, 'Report'), i: 'uid', nw: true }, { t: flMsg('ui.col.name', null, 'Name'), i: 'name' }, { t: flMsg('ui.col.date', null, 'Date'), i: 'date', nw: true }, { t: flMsg('ui.col.sample', null, 'Sample'), i: 'sample', nw: true }, { t: flMsg('ui.eq.rpt_measured_on', null, 'Measured on it'), i: 'params' }],
      f.tests.map(t => ({ uid: t.uid || '', name: t.reportName || t.name || '', date: _rDate(t.testDate || t.createdAt),
        sample: ((db.samples || []).find(x => x.id === t.sampleId) || {}).uid || '',
        params: [...new Set(f.reads.filter(r => r.t === t).map(r => r.m.parameter).filter(Boolean))].join(', ') }))) });
    return out;
  },
});

// Hold every finished batch a failed or out-of-tolerance calibration puts in doubt, in one step (30 Nov, Jun: "Yes, add
// it"; the drill had 81 to hold one by one). The same hold as a batch's own Hold: setBatchHold, the same role gate
// (batch.record or lot.release), one trail row per batch. Planned, cancelled and failed batches, and those already on
// hold, are left as they are. What already shipped is said, so the reader knows to go to the Trace for those.
// Close the review of a failed / out-of-tolerance calibration (Jun, 30 Nov: a doubt no longer expires with later
// calibrations; someone closes it on purpose, with a reason). Kept as its own entry on the instrument (calReviews), so
// the failed calibration itself is never altered; History shows it; Reopen undoes it. "Edit the shared libraries".
function flEqCloseReviewUI(eqId, calId) {
  const e = (db.equipment || []).find(x => x && x.id === eqId);
  if (!e || typeof showModal !== 'function' || typeof eqCalSuspect !== 'function') return;
  const sus = eqCalSuspect(e, _eqUsageTests(e));
  const c = (e.calibrations || []).find(x => x && x.id === calId);
  if (!c) return;
  const mine = sus && sus.calId === calId ? sus : null;
  const n = mine ? mine.tests.length : 0, nb = mine ? mine.batches.length : 0;
  // What closing would leave behind, named (24 Dec: it closed over a held batch and a reading nobody retested, unsaid).
  const left = mine && typeof eqCalUnresolved === 'function' ? eqCalUnresolved(e, mine, db.testResults) : { tests: [], held: [], undecided: [] };
  const names = l => l.slice(0, 5).map(x => esc(x.uid || 'a record')).join(', ') + (l.length > 5 ? ` and ${l.length - 5} more` : '');
  const open = [left.tests.length ? `Not retested: <span translate="no">${names(left.tests)}</span>.` : '', left.held.length ? `Still on hold: <span translate="no">${names(left.held)}</span>. Release each one separately.` : '',
    left.undecided.length ? `Never held or released: <span translate="no">${names(left.undecided)}</span>.` : ''].filter(Boolean);
  const openHtml = open.length ? `<div class="eq-rv-open" style="margin:0 0 10px;padding:8px 10px;border-radius:10px;font-size:12.5px;line-height:1.55;background:var(--dk-amber-bg, #fffbeb);color:var(--dk-amber-fg, #92400e)">${open.map(x => `<div>${x}</div>`).join('')}</div>` : '';
  showModal(flMsg('ui.ecal.close_review', null, 'Close the review'),
    `<p style="margin:0 0 10px;font-size:12.5px;line-height:1.55;color:var(--text-muted)">${flMsg('ui.eq.close_review_body', { name: esc(e.name || e.uid || flMsg('ui.eq.this_instrument', null, 'This instrument')), why: String(c.result).toLowerCase() === 'adjusted' ? flMsg('ui.test.was_out_of_tol', null, 'was found out of tolerance') : flMsg('ui.test.failed_calibration', null, 'failed calibration'), date: '<strong style="color:var(--text)">' + esc(c.date || '') + '</strong>', n: n || nb ? flMsg('ui.eq.review_window_reports', { items: [n ? flMsg('ui.eq.review_window_reports_only', { n }, `${n} test report${n === 1 ? '' : 's'}`) : '', nb ? flMsg('ui.eq.review_window_batches_only', { n: nb }, `${nb} batch${nb === 1 ? '' : 'es'}`) : ''].filter(Boolean).join(' ' + flMsg('ui.rv.and', null, 'and') + ' ') }, `; ${[n ? `${n} test report${n === 1 ? '' : 's'}` : '', nb ? `${nb} batch${nb === 1 ? '' : 'es'}` : ''].filter(Boolean).join(' and ')} used it in that window`) : '', clear: nb ? flMsg('ui.eq.clear_readings_and_batches', null, 'its readings and batches') : flMsg('ui.eq.clear_readings', null, 'its readings') }, `${esc(e.name || e.uid || 'This instrument')} ${String(c.result).toLowerCase() === 'adjusted' ? 'was found out of tolerance' : 'failed calibration'} on <strong style="color:var(--text)">${esc(c.date || '')}</strong>${n || nb ? `; ${[n ? `${n} test report${n === 1 ? '' : 's'}` : '', nb ? `${nb} batch${nb === 1 ? '' : 'es'}` : ''].filter(Boolean).join(' and ')} used it in that window` : ''}. Closing the review clears the doubt from ${nb ? 'its readings and batches' : 'its readings'}.`)}</p>
     ${openHtml}
     <label for="eq-rv-reason" style="display:block;font-size:12px;font-weight:600;margin-bottom:4px;text-transform:none;letter-spacing:normal">${flMsg('ui.cost.modal_reason', { }, 'Reason')}</label>
     <textarea id="eq-rv-reason" maxlength="240" rows="3" placeholder="e.g. Reviewed: the readings sit inside the ±5% tolerance after correction; no batch affected" style="width:100%;padding:8px 10px;border:1px solid var(--border);border-radius:10px;font-size:14px;line-height:1.4;box-sizing:border-box;resize:vertical"></textarea>
     <div style="font-size:11.5px;color:var(--text-muted);margin-top:4px">${flMsg('ui.eq.review_kept_history', null, "Kept in the instrument's History. Reopen undoes it.")}</div>`,
    () => {
      const reason = ((document.getElementById('eq-rv-reason') || {}).value || '').replace(/\s+/g, ' ').trim();
      if (!reason) { typeof flRefuse === 'function' ? flRefuse(flMsg('ui.eq.close_reason_err', null, 'Give the reason for closing the review.'), 'eq-rv-reason') : toast(flMsg('ui.eq.give_reason', null, 'Give a reason.')); return false; }
      const rec = { id: (typeof uid === 'function' ? uid() : 'rv' + Date.now()), calId, at: (typeof now === 'function' ? now() : new Date().toISOString()), by: (typeof flMyName === 'function' && flMyName()) || '', reason };
      const why = `Review of the ${c.date || ''} ${String(c.result).toLowerCase() === 'adjusted' ? 'out-of-tolerance finding' : 'failure'} closed: ${reason}`;
      try { if (window.__pro && typeof window.__pro.setReason === 'function') window.__pro.setReason('equipment', eqId, why); } catch (_) {}
      // A refused save returns null and has said why: no "closed" after it (dogfooding 7 Dec, Olu as QA reviewer).
      if (!updateEquipment(eqId, { calReviews: [...(Array.isArray(e.calReviews) ? e.calReviews : []), rec] }, { auditNote: why })) return false;
      if (typeof renderEquipmentDetail === 'function' && typeof currentView !== 'undefined' && currentView === 'equipment-detail') renderEquipmentDetail(eqId);
      toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.equipment.message.toast.234f7e9714", { defaultValue: "Review closed. Its readings no longer read In doubt." }) : ('Review closed. Its readings no longer read In doubt.')));
      return true;
    }, false, null, flMsg('ui.ecal.close_review', null, 'Close the review'));
}
function flEqReopenReviewUI(eqId, calId) {
  const e = (db.equipment || []).find(x => x && x.id === eqId);
  const c = e && (e.calibrations || []).find(x => x && x.id === calId);
  if (!c) return;
  const go = () => {
    const why = `Review of the ${c.date || ''} ${String(c.result).toLowerCase() === 'adjusted' ? 'out-of-tolerance finding' : 'failure'} reopened`;
    const rec = { id: (typeof uid === 'function' ? uid() : 'rv' + Date.now()), calId, at: (typeof now === 'function' ? now() : new Date().toISOString()), by: (typeof flMyName === 'function' && flMyName()) || '', reopened: true };
    try { if (window.__pro && typeof window.__pro.setReason === 'function') window.__pro.setReason('equipment', eqId, why); } catch (_) {}
    if (!updateEquipment(eqId, { calReviews: [...(Array.isArray(e.calReviews) ? e.calReviews : []), rec] }, { auditNote: why })) return;
    if (typeof renderEquipmentDetail === 'function' && typeof currentView !== 'undefined' && currentView === 'equipment-detail') renderEquipmentDetail(eqId);
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.equipment.message.toast.cead573218", { defaultValue: "Review reopened. Its readings read In doubt again." }) : ('Review reopened. Its readings read In doubt again.')));
  };
  if (typeof confirmDataAction !== 'function') { go(); return; }
  confirmDataAction({ title: flMsg('ui.eq.reopen_title', null, 'Reopen the review?'), message: flMsg('ui.eq.reopen_msg', { date: esc(c.date || '') }, `The readings in the ${esc(c.date || '')} window read <strong>In doubt</strong> again, on reports, batches, the CoA and for the assistant.`), confirmLabel: flMsg('ui.ecal.reopen', null, 'Reopen'), onConfirm: go });
}
function flEqHoldSuspectUI(eqId) {
  const e = (db.equipment || []).find(x => x && x.id === eqId);
  if (!e || typeof showModal !== 'function' || typeof eqCalSuspect !== 'function') return;
  if (typeof _batchHoldMay === 'function' && !_batchHoldMay()) return;
  const sus = eqCalSuspect(e, _eqUsageTests(e));
  if (!sus || !sus.batches.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.equipment.message.toast.da6c09963d", { defaultValue: "No batch is in doubt." }) : ('No batch is in doubt.'))); return; }
  const held = b => !!(b.fgHold && b.fgHold.at && !b.fgHold.releasedAt);
  const todo = sus.batches.filter(b => !held(b) && !['Planned', 'Cancelled', 'Failed'].includes(b.status) && !(typeof eqCalBatchDecided === 'function' && eqCalBatchDecided(e, sus, b)));
  const already = sus.batches.filter(held).length;
  const gone = todo.filter(b => (Array.isArray(b.stockLedger) ? b.stockLedger : []).some(x => x && x.kind === 'shipment')).map(b => esc(b.uid || b.id));
  if (!todo.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.equipment.message.toast.2bd4afa3be", { defaultValue: "Every batch in doubt is already on hold." }) : ('Every batch in doubt is already on hold.'))); return; }
  const why = flMsg('ui.eq.hold_why', { name: e.name || e.uid || flMsg('ui.eq.an_instrument', null, 'an instrument'), uid: e.uid ? ' (' + e.uid + ')' : '', why: sus.kind === 'adjusted' ? flMsg('ui.eq.find_oot', null, 'found out of tolerance') : flMsg('ui.test.failed_calibration', null, 'failed calibration'), at: sus.at, since: typeof eqCalSinceText === 'function' ? eqCalSinceText(sus) : flMsg('ui.eq.since_date', { d: sus.since || flMsg('ui.eq.first_use', null, 'its first use') }, 'since ' + (sus.since || 'its first use')) }, `Made or measured on ${e.name} || e.uid || 'an instrument'}${e.uid ? ' (' + e.uid + ')' : ''}, ${sus.kind === 'adjusted' ? 'found out of tolerance' : 'failed calibration'} on ${sus.at}; readings ${typeof eqCalSinceText === 'function' ? eqCalSinceText(sus) : 'since ' + (sus.since || 'its first use')} in doubt`);
  const pl = (n, w, ws) => `${n} ${n === 1 ? w : (ws || w + 's')}`;
  showModal(flMsg('ui.ecal.put_hold', { n: todo.length }, `Put ${pl(todo.length, 'batch', 'batches')} on hold`),
    `<p style="margin:0 0 10px;font-size:12.5px;color:var(--text-muted);line-height:1.5">${flMsg('ui.eq.hold_no_shipment', null, 'No shipment of these batches can be recorded until each is released.')}${already ? ` ${flMsg('ui.eq.hold_already', { n: already }, `${pl(already, 'batch is', 'batches are')} already on hold.`)}` : ''}${gone.length ? flMsg('ui.eq.hold_shipped_list', { p0: `<span translate="no">${gone.join(', ')}</span>`, p1: gone.length === 1 ? flMsg('ui.eq.hold_shipped_one', null, 'its') : flMsg('ui.eq.hold_shipped_many', null, "each one's") }, `<strong>Already shipped: <span translate="no">${gone.join(', ')}</span>.</strong> Run ${gone.length === 1 ? 'its' : "each one's"} Trace for who to notify.`) : ''}</p>
     <div style="max-height:120px;overflow:auto;margin:0 0 12px;font-size:12.5px;line-height:1.6;color:var(--text)" translate="no">${todo.map(b => esc(b.uid || b.id)).join(', ')}</div>
     <label for="eq-hold-reason" style="display:block;font-size:12px;font-weight:600;margin-bottom:4px;text-transform:none;letter-spacing:normal">${flMsg('ui.cost.modal_reason', {}, 'Reason')}</label>
     <textarea id="eq-hold-reason" maxlength="200" rows="3" style="width:100%;padding:8px 10px;border:1px solid var(--border);border-radius:10px;font-size:14px;line-height:1.4;box-sizing:border-box;resize:vertical">${esc(why.slice(0, 200))}</textarea>`,
    () => {
      const reason = ((document.getElementById('eq-hold-reason') || {}).value || '').replace(/\s+/g, ' ').trim();
      if (!reason) { typeof flRefuse === 'function' ? flRefuse(flMsg('ui.bstk.hold_reason_err', {}, 'Give a reason for the hold.'), 'eq-hold-reason') : toast(flMsg('ui.bstk.hold_reason_err', null, 'Give a reason for the hold.')); return false; }
      const at = (typeof now === 'function') ? now() : new Date().toISOString(), by = (typeof flMyName === 'function' && flMyName()) || '';
      let ok = 0;
      todo.forEach(b => { if (setBatchHold(b.id, { reason, at, by }, flMsg('ui.stk.put_on_hold_prefix', null, 'Put on hold: ') + reason)) ok++; });
      if (typeof renderEquipmentDetail === 'function' && typeof currentView !== 'undefined' && currentView === 'equipment-detail') renderEquipmentDetail(eqId);
      toast(ok === todo.length ? flMsg('ui.eq.hold_done', { n: ok }, `✓ ${pl(ok, 'batch', 'batches')} on hold.`) : flMsg('ui.eq.hold_partial', { ok, total: todo.length }, `${ok} of ${todo.length} put on hold; the rest were refused.`));
      return true;
    }, false, null, flMsg('ui.stk.put_on_hold', null, 'Put on hold'));
}
