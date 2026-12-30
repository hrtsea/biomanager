var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// TEMPLATES
// ============================================================
// Search query persists across re-renders within one session so the
// list keeps its filter when the user opens / closes the panel modal.
let _tmplSearchQuery = '';
let _tmplFavOnly = false;   // toolbar "★ Favorites" filter (module state)
let _tmplViewMode = lsNormalizeViewMode(localStorage.getItem('formlab_tmpl_view_mode'), 'table');

// Filter row state. Industry (multi-select chip), Spec coverage
// (None / Partial / Full), and Usage (Used / Unused). All three
// groups AND together; chips within a group are OR'd. Mirrors the
// pattern used by Formulations / Projects / Step Presets lists.
// Persisted across reload so the filter sticks.
const _tmplFilters = { industry: new Set(), specCoverage: new Set(), usage: new Set() };
let _tmplFilterRowVisible = false;
(function _restoreTmplFiltersFromStorage() {
  try {
    const s = JSON.parse(localStorage.getItem('formlab_tmpl_filters') || 'null');
    if (s && typeof s === 'object') {
      if (Array.isArray(s.industry))         _tmplFilters.industry     = new Set(s.industry);
      if (Array.isArray(s.specCoverage))     _tmplFilters.specCoverage = new Set(s.specCoverage);
      if (Array.isArray(s.usage))            _tmplFilters.usage        = new Set(s.usage);
      if (typeof s.rowVisible === 'boolean') _tmplFilterRowVisible     = s.rowVisible;
    }
  } catch {}
})();
function _persistTmplFilters() {
  try {
    localStorage.setItem('formlab_tmpl_filters', JSON.stringify({
      industry:     [..._tmplFilters.industry],
      specCoverage: [..._tmplFilters.specCoverage],
      usage:        [..._tmplFilters.usage],
      rowVisible:   _tmplFilterRowVisible,
    }));
  } catch {}
}

function _tmplActiveFilterCount() {
  return _tmplFilters.industry.size + _tmplFilters.specCoverage.size + _tmplFilters.usage.size;
}

// Returns the spec-coverage bucket id for a template.
// 'full' = every parameter has a spec; 'none' = none do; 'partial' otherwise.
function _tmplSpecCoverageBucket(t) {
  const params = t.parameters || [];
  if (!params.length) return 'none';
  const withSpec = params.filter(p => !!(p.specRaw || p.acceptanceCriteria)).length;
  if (withSpec === 0) return 'none';
  if (withSpec === params.length) return 'full';
  return 'partial';
}
function _tmplUsageBucket(t) {
  const n = (db.testResults || []).filter(tr => tr.templateId === t.id).length;
  return n > 0 ? 'used' : 'unused';
}

const _TMPL_SPEC_OPTIONS  = [
  { id: 'full',    label: '✓ ' + flMsg('ui.tpl.spec_full', null, "Full specs") },
  { id: 'partial', label: '◐ ' + flMsg('ui.tpl.spec_partial', null, "Partial") },
  { id: 'none',    label: '○ ' + flMsg('ui.tpl.spec_none', null, "No specs") },
];
const _TMPL_USAGE_OPTIONS = [
  { id: 'used',   label: '◉ ' + flMsg('ui.tpl.usage_used', null, "Used in tests") },
  { id: 'unused', label: '◯ ' + flMsg('ui.tpl.usage_unused', null, "Unused") },
];

function _tmplChipsHtml(field, values, labelFn) {
  if (!values.length) return `<span style="color:var(--dk-faint, #94a3b8);font-size:12px;font-style:italic">${flMsg('ui.list.none', null, "none")}</span>`;
  return values.map(v => {
    const on = _tmplFilters[field].has(v);
    const safe = escJsAttr(v);
    return `<button class="ing-filter-chip${on ? ' on' : ''}" onclick="toggleTmplFilter('${field}','${safe}')">${esc(labelFn ? labelFn(v) : String(v))}</button>`;
  }).join('');
}

function _tmplFilterRowHtml() {
  // Industries derived from existing panels. Sentinel "__none__" catches
  // panels with no industry set.
  const industries = [...new Set((db.templates || [])
    .map(t => (t.industry || '').trim())
    .map(x => x || '__none__'))].sort((a, b) => {
      if (a === '__none__') return 1;
      if (b === '__none__') return -1;
      return a.localeCompare(b);
    });
  const industryLabel = id => id === '__none__' ? flMsg('ui.tpl.no_industry', null, "— No industry —") : id;
  const specLabel  = id => _TMPL_SPEC_OPTIONS.find(o => o.id === id)?.label || id;
  const usageLabel = id => _TMPL_USAGE_OPTIONS.find(o => o.id === id)?.label || id;
  return `<div class="ing-filter-row" id="tmpl-filter-row" style="${_tmplFilterRowVisible ? '' : 'display:none'}">
    <div class="ing-filter-group"><span class="ing-filter-label">${flMsg('ui.col.industry', null, "Industry")}</span><div class="ing-filter-chips">${_tmplChipsHtml('industry', industries, industryLabel)}</div></div>
    <div class="ing-filter-group"><span class="ing-filter-label" title="${flMsg('ui.tpl.filter_specs_title', null, "How many of the panel's parameters carry an acceptance spec")}">${flMsg('ui.tpl.filter_specs', null, "Specs")}</span><div class="ing-filter-chips">${_tmplChipsHtml('specCoverage', _TMPL_SPEC_OPTIONS.map(o => o.id), specLabel)}</div></div>
    <div class="ing-filter-group"><span class="ing-filter-label" title="${flMsg('ui.tpl.filter_usage_title', null, "Whether any test result uses this panel")}">${flMsg('ui.col.usage', null, "Usage")}</span><div class="ing-filter-chips">${_tmplChipsHtml('usage', _TMPL_USAGE_OPTIONS.map(o => o.id), usageLabel)}</div></div>
    <div class="ing-filter-group" style="margin-left:auto"><button class="btn btn-secondary btn-sm" onclick="clearTmplFilters()">× ${flMsg('ui.tpl.clear_all', null, "Clear all")}</button></div>
  </div>`;
}

// Filter opens as a near-fullscreen modal (mirrors ingredients/formulas).
function toggleTmplFilterRow() {
  if (document.getElementById('tmpl-filter-overlay')) { closeTmplFilterOverlay(); return; }
  _tmplFilterRowVisible = true;
  const back = document.createElement('div');
  back.id = 'tmpl-filter-overlay';
  back.className = 'ing-filter-backdrop';
  back.innerHTML = `
    <div class="ing-filter-overlay" role="dialog" aria-modal="true" aria-label="${flMsg('ui.tpl.filter_overlay_aria', null, "Filter test panels")}">
      <div class="ing-filter-overlay-head">
        <span>${flMsg('ui.common.filter', null, "Filter")}</span>
        <button class="ing-filter-overlay-close" onclick="closeTmplFilterOverlay()" aria-label="${flMsg('ui.tpl.close_filters', null, "Close filters")}"><span class="fl-cross" aria-hidden="true"></span></button>
      </div>
      <div class="ing-filter-overlay-body">${_tmplFilterRowHtml()}</div>
    </div>`;
  flFilterMount(back);
  back.addEventListener('mousedown', e => { if (e.target === back) closeTmplFilterOverlay(); });
  document.addEventListener('keydown', _tmplFilterOverlayEsc);
  _updateTmplFilterBadge();
  _persistTmplFilters();
}
function closeTmplFilterOverlay() {
  const ov = document.getElementById('tmpl-filter-overlay');
  if (ov) flFilterUnmount(ov);
  document.removeEventListener('keydown', _tmplFilterOverlayEsc);
  _tmplFilterRowVisible = false;
  _updateTmplFilterBadge();
  _persistTmplFilters();
}
function _tmplFilterOverlayEsc(e) { if (typeof flFilterEscOk === 'function' ? flFilterEscOk(e) : e.key === 'Escape') closeTmplFilterOverlay(); }

function toggleTmplFilter(field, value) {
  const set = _tmplFilters[field];
  if (!set) return;
  if (set.has(value)) set.delete(value);
  else set.add(value);
  const wrap = document.getElementById('tmpl-filter-row');
  if (wrap) wrap.outerHTML = _tmplFilterRowHtml();
  _updateTmplFilterBadge();
  _persistTmplFilters();
  filterTemplates();
}

function clearTmplFilters() {
  _tmplFilters.industry.clear();
  _tmplFilters.specCoverage.clear();
  _tmplFilters.usage.clear();
  const search = document.getElementById('tmpl-search');
  if (search) search.value = '';
  _tmplSearchQuery = '';
  const wrap = document.getElementById('tmpl-filter-row');
  if (wrap) wrap.outerHTML = _tmplFilterRowHtml();
  _updateTmplFilterBadge();
  _persistTmplFilters();
  filterTemplates();
}

function _updateTmplFilterBadge() {
  const btn = document.getElementById('tmpl-filter-toggle');
  if (!btn) return;
  const n = _tmplActiveFilterCount();
  btn.innerHTML = `${(typeof ICON !== 'undefined' ? ICON.funnel : '')}${n ? ` <span class="ing-filter-badge">${n}</span>` : ''}`;
  btn.title = _tmplFilterRowVisible ? flMsg('ui.ta.hide_filters', null, "Hide filters") : flMsg('ui.ing.filters_title', null, "Show filters");
  const on = _tmplFilterRowVisible;
  btn.style.background = on ? 'var(--dk-blue-bg, #eff6ff)' : '';
  btn.style.borderColor = on ? 'var(--primary)' : '';
  btn.style.color = on ? 'var(--primary)' : '';
}

// Page title carries the count: "Test Panels (N)" / "(X of Y)".
function _updateTmplHeaderCount(shown) {
  const el = document.getElementById('page-title');
  if (!el) return;
  const total = db.templates.length;
  el.textContent = shown === total ? flMsg('ui.count.test_panels', { total }, `Test Panels (${total})`) : flMsg('ui.count.test_panels_filtered', { shown, total }, `Test Panels (${shown} of ${total})`);
}

// Zebra-stripe the visible data rows.
function _stripeTmplRows() { flStripeRows('#tmpl-table tbody'); }

// Toggle the compact parameter list in a panel's row (Ingredients "Used In"
// style): the count pill stays put and the parameter badges reveal below, so
// the row top-aligns instead of the params eating a wide inline block.
function toggleTmplParams(id, btn) {
  const el = document.getElementById('tmpl-params-' + id);
  if (!el) return;
  const willOpen = !el.classList.contains('open');
  el.style.display = willOpen ? 'flex' : 'none';
  el.classList.toggle('open', willOpen);
  const tri = btn && btn.querySelector('.fl-tri');
  if (tri) tri.className = willOpen ? 'fl-tri fl-tri-down' : 'fl-tri fl-tri-right';
}

// Cards-per-row (max 6) control for the Columns picker (cards view).
let _tmplCardsPerRow = parseInt(localStorage.getItem('formlab_tmpl_cards_per_row') || '0', 10) || 0;
function setTmplCardsPerRow(n) { _tmplCardsPerRow = Math.min(6, parseInt(n,10) || 0); if (typeof saveViewPref === 'function') saveViewPref('formlab_tmpl_cards_per_row', String(_tmplCardsPerRow)); else { try { localStorage.setItem('formlab_tmpl_cards_per_row', _tmplCardsPerRow); } catch (_) {} } filterTemplates(); }
// Pro cross-device view-pref sync: re-read view mode + cards-per-row after a pull.
try { if (typeof registerViewPrefRehydrator === 'function') registerViewPrefRehydrator(function () { _tmplViewMode = lsNormalizeViewMode(localStorage.getItem('formlab_tmpl_view_mode'), 'table'); _tmplCardsPerRow = parseInt(localStorage.getItem('formlab_tmpl_cards_per_row') || '0', 10) || 0; }); } catch (_) {}
function _tmplPerRowControlHtml(view) {
  if (view !== 'templates-cards') return '';
  let opts = `<option value="0"${!_tmplCardsPerRow ? ' selected' : ''}>${flMsg('ui.tpl.auto', null, "Auto")}</option>`;
  for (let n = 1; n <= 6; n++) opts += `<option value="${n}"${_tmplCardsPerRow === n ? ' selected' : ''}>${n}</option>`;
  return `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;padding-bottom:10px;border-bottom:1px solid var(--border)">
    <label style="font-size:13px;font-weight:500">${flMsg('ui.tpl.cards_per_row', null, "Cards per row")}</label>
    <select onchange="setTmplCardsPerRow(this.value)" style="padding:5px 8px;border:1px solid var(--border);border-radius:6px;font-size:13px;background:var(--dk-surface, #fff)">${opts}</select>
  </div>`;
}

function setTmplViewMode(mode) {
  const next = (mode === 'cards' || mode === 'table') ? mode : 'table';
  if (next === _tmplViewMode) return;
  _tmplViewMode = next;
  if (typeof saveViewPref === 'function') saveViewPref('formlab_tmpl_view_mode', next);
  else { try { localStorage.setItem('formlab_tmpl_view_mode', next); } catch (_) {} }
  renderTemplates();
}

function renderTemplates() {
  _updateTmplHeaderCount(db.templates.length);   // page title carries the count
  _viewInfoHtml = flMsg('ui.tpl.view_info', null, "<strong>Test Panels</strong> define a reusable set of measurement parameters plus their acceptance specs. Load a panel when creating a test result to auto-fill the measurements table, and tests inherit any spec set here (per-test override still possible). Need a starting point? Click <em>Examples</em> above to import curated panels covering paints, polymers, cosmetics, pharma, food, cleaning, adhesives, inks, and lubricants — each is a starting template, verify before relying on it for QA decisions.");
  document.getElementById('topbar-actions').innerHTML = `
    <button class="btn btn-info-subtle" onclick="showInfoPopover(this)" title="${flMsg('ui.tpl.about_title', null, "About Test Panels")}" aria-label="${flMsg('ui.tpl.about_title', null, "About Test Panels")}"><span class="fl-info" aria-hidden="true"></span><span class="topbar-of-label">&nbsp;${flMsg('ui.tpl.about_title', null, "About Test Panels")}</span></button>
    <button class="btn btn-secondary" onclick="openTemplateExamplesPicker()" title="${flMsg('ui.tpl.examples_title_tip', null, "Example test panels for paints, cosmetics, polymers, pharma, food and more. Verify before QA use.")}"><span class="fl-panels" aria-hidden="true"></span> ${flMsg('ui.ing.examples', null, "Examples")}</button>
    ${typeof lsExportMenuHtml === 'function' ? lsExportMenuHtml({ tableId: 'tmpl-table', csvFilename: 'test-panels', pdfOnclick: "printTable('tmpl-table','" + flMsg('ui.dash.map.templates.name', null, 'Test Panels') + "')", btnClass: 'btn btn-secondary' }) : ''}
    ${typeof flPasteBtnHtml === 'function' ? flPasteBtnHtml('template', flMsg('ui.tpl.entity_name', null, "test panel")) : ''}
    <button class="btn btn-primary" onclick="openTemplateModal()" title="${flMsg('ui.tpl.new_panel_title', null, "New Panel")}" aria-label="${flMsg('ui.tpl.new_panel_title', null, "New Panel")}">+<span class="tb-cta-label">&nbsp;${flMsg('ui.tpl.new_panel_cta', null, "Panel")}</span></button>`;
  // Cards-mode uses the cards-specific column registry for the field picker;
  // table-mode uses the regular one. Icon-only cogwheel (right of Sort).
  const fieldsBtn = `<span class="ing-cols-btn">${_tmplViewMode === 'cards'
    ? colsBtn('templates-cards', flMsg('ui.common.card_fields', null, "Card fields"), true)
    : colsBtn('templates', flMsg('ui.common.columns', null, "Columns"), true)}</span>`;
  const _tmplToolbar = lsListToolbarHtml({ view: 'templates', tableId: 'tmpl-table', csvFilename: 'test-panels', pdfOnclick: "printTable('tmpl-table','" + flMsg('ui.dash.map.templates.name', null, 'Test Panels') + "')", fieldsBtn, exportMenu: false, compact: true });
  // Test Panels supports Table + Cards (no Group — limited natural
  // grouping dimensions). Override the Group button label to hide it
  // by passing only the two modes we want.
  const viewToggle = _tmplViewToggleHtml();
  const _initialList = _filterTemplateList(db.templates);
  const activeFilters = _tmplActiveFilterCount();
  document.getElementById('content').innerHTML = `
    <div class="card list-card">
      <div class="card-header">
        <div class="ing-toolbar" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;flex:1">
          <span class="ing-search-wrap"><input id="tmpl-search" type="text" placeholder="${flMsg('ui.ing.search_placeholder', null, "Search & filter")}" oninput="filterTemplates()" title="${flMsg('ui.tpl.search_title', null, "Free-text or smart query over name / industry / description / parameters.")}" /><button type="button" class="ing-search-clear" onclick="_sfClear('tmpl-search')" title="${flMsg('ui.ing.clear_search', null, "Clear search")}" aria-label="${flMsg('ui.ing.clear_search', null, "Clear search")}">✕</button><button type="button" class="ing-search-info" aria-label="${flMsg('ui.ing.search_help', null, "Search and filter help")}" data-help="${flMsg('ui.tpl.help_search_data', null, "<strong>Search &amp; filter</strong><div style='margin-top:4px'>Filter by name / industry / description, or write a query.</div><div style='margin-top:8px'><b>Try:</b></div><div>• industry == 'Paints &amp; Coatings' AND parameters &gt; 5</div><div>• pH AND Viscosity</div><div>• fullSpec == true</div><div style='margin-top:8px;opacity:.8'>Fields: name, industry, description, parameters, specCoverage, usage, parameterNames. Operators: &gt; &lt; &gt;= &lt;= == != AND OR NOT contains</div>")}" onmouseenter="_ingSearchInfoEnter(this)" onmouseleave="_ingSearchInfoHide()" onclick="_ingSearchInfoToggle(this)"><span class="fl-info" aria-hidden="true" style="width:15px;height:15px"></span></button></span>
          <button id="tmpl-fav-toggle" type="button" class="btn btn-secondary btn-sm${_tmplFavOnly ? ' btn-active' : ''}" onclick="toggleTmplFavOnly()" title="${flMsg('ui.tpl.fav_title', null, "Show only favorited test panels")}">${_tmplFavOnly ? '★' : '☆'} ${flMsg('ui.list.favorites', null, "Favorites")}</button>
          ${viewToggle}
          <button id="tmpl-filter-toggle" class="btn btn-secondary btn-sm ing-filter-btn" onclick="toggleTmplFilterRow()" title="${flMsg('ui.ing.filters_title', null, "Show filters")}" aria-label="${flMsg('ui.ing.filter_aria', null, "Filter")}">${ICON.funnel}${activeFilters ? ` <span class="ing-filter-badge">${activeFilters}</span>` : ''}</button>
          ${_tmplToolbar}
        </div>
      </div>
      <div id="tmpl-search-status" style="display:none"></div>
      <div id="tmpl-bulk-bar-wrap" style="display:${_tmplViewMode==='table'?'':'none'}">${_bulkBarHtml('tmpl-tbody','bulkDeleteTemplates()', '<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="tmplBulkCompare()" title="' + flMsg('ui.tpl.compare_tip', null, "Compare the selected panels side by side, parameter coverage &amp; specs, differences highlighted") + '">⊞ ' + flMsg('ui.tpl.compare_btn', null, "Compare") + '</button>')}</div>
      <div id="tmpl-cards-bulk-bar-wrap" style="display:${_tmplViewMode==='cards'?'':'none'}">${_bulkBarHtml('tmpl-cards-region','bulkDeleteTemplates()', '<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="tmplBulkCompare()" title="' + flMsg('ui.tpl.compare_tip', null, "Compare the selected panels side by side, parameter coverage &amp; specs, differences highlighted") + '">⊞ ' + flMsg('ui.tpl.compare_btn', null, "Compare") + '</button>')}</div>
      <div id="tmpl-table-region" style="display:${_tmplViewMode==='table'?'':'none'}">
        <div class="table-wrap">
          <table id="tmpl-table">
            <thead><tr>
              ${bulkCheckboxTh('tmpl-tbody')}
              ${thSort('templates','uid',flMsg('ui.col.id', null, "ID"))}
              ${thSort('templates','name',flMsg('ui.col.name', null, "Name"))}
              ${thSort('templates','industry',flMsg('ui.col.industry', null, "Industry"))}
              ${thSort('templates','description',flMsg('ui.col.description', null, "Description"))}
              ${thSort('templates','paramCount',flMsg('ui.col.parameters', null, "Parameters"))}
              ${thSort('templates','usage',flMsg('ui.col.usage', null, "Usage"))}
              <th data-col="actions" style="text-align:right">${flMsg('ui.col.actions', null, "Actions")}</th>
            </tr></thead>
            <tbody id="tmpl-tbody">
              ${renderTemplateRows(_initialList)}
            </tbody>
          </table>
        </div>
      </div>
      <div id="tmpl-cards-region" style="display:${_tmplViewMode==='cards'?'':'none'};padding:14px calc(var(--fl-pad, 24px) - 6px)">
        ${_tmplViewMode === 'cards' ? _renderTemplateCardsHtml(_initialList) : ''}
      </div>
    </div>`;
  // Restore the search query value so the input keeps its content after
  // re-render (mirrors how Formulas handles persistent search).
  const searchInput = document.getElementById('tmpl-search');
  if (searchInput && _tmplSearchQuery) searchInput.value = _tmplSearchQuery;

  // Parameters-per-Panel chart was removed from this view (data is
  // already visible in the Parameters column with its mini-bar).
  requestAnimationFrame(() => { applyColConfig('tmpl-table','templates'); _stripeTmplRows(); if (typeof _bulkUpdateBar==='function') _bulkUpdateBar(_tmplBulkRegion()); });
}

// Two-mode view toggle (Table / Cards) — Test Panels skips Group,
// so we hand-roll a smaller version of lsViewToggleHtml.
function _tmplViewToggleHtml() {
  return `<div class="view-toggle" role="group" aria-label="${flMsg('ui.toolbar.view_mode', null, "View mode")}">
    ${[['table',flMsg('ui.toolbar.table', null, "Table")],['cards',flMsg('ui.toolbar.cards', null, "Cards")]].map(([m, lbl]) =>
      `<button class="view-toggle-btn${_tmplViewMode===m?' on':''}" onclick="setTmplViewMode('${m}')">${lbl}</button>`
    ).join('')}
  </div>`;
}

// Cards-view renderer — one card per panel showing name, UID, param
// count, spec coverage indicator, and usage count. Click anywhere to
// open the panel editor; kebab menu offers Edit / Duplicate / Delete.
function _renderTemplateCardsHtml(list) {
  if (!list.length) return `<div style="text-align:center;padding:32px;color:var(--text-muted);font-size:13px">No panels ${_tmplSearchQuery ? flMsg('ui.tpl.cards_empty_search', null, "match the current search") : flMsg('ui.tpl.cards_empty_suffix', null, "yet. Click \"+ Panel\" to create one.")}</div>`;
  list = _sortTemplateList(list);   // honor the active sort (same order as the table)
  const hidden = flColHidden('templates-cards');
  const show = k => !hidden.has(k);
  // Pre-compute usage counts in one pass
  const usageByTemplate = new Map();
  (db.testResults || []).forEach(tr => {
    if (!tr.templateId) return;
    usageByTemplate.set(tr.templateId, (usageByTemplate.get(tr.templateId) || 0) + 1);
  });
  return `<div class="ing-card-grid"${_tmplCardsPerRow ? ` style="grid-template-columns:repeat(${_tmplCardsPerRow},minmax(0,1fr))"` : ''}>${list.map(t => {
    const ps = t.parameters || [];
    const useCount = usageByTemplate.get(t.id) || 0;
    const withSpec = ps.filter(p => p.specRaw || p.acceptanceCriteria).length;
    const allDefined = ps.length && withSpec === ps.length;
    const noneDefined = !withSpec;
    const specColor = allDefined ? '#16a34a' : noneDefined ? '#94a3b8' : '#d97706';
    const safeName = escJsAttr(t.name || '');
    return `<div class="ing-card" data-row-id="${t.id}" onclick="navigate('template-detail','${t.id}')">
      <label class="card-select" onclick="event.stopPropagation()" title="${flMsg('ui.tpl.select_for_action', null, "Select for compare or delete")}">
        <input type="checkbox" class="bulk-row-cb" value="${t.id}" onclick="event.stopPropagation()" onchange="bulkCbChange('tmpl-cards-region')">
      </label>
      <div class="card-kebab-wrap" onclick="event.stopPropagation()">
        <button class="card-kebab" onclick="event.stopPropagation();_toggleCardKebab(this)" title="${flMsg('ui.tpl.more_actions', null, "More actions")}" aria-label="${flMsg('ui.tpl.more_actions', null, "More actions")}">⋮</button>
        <div class="card-kebab-menu">
          <button onclick="event.stopPropagation();_closeCardKebab(this);navigate('template-detail','${t.id}')">${ICON.open} ${flMsg('ui.tpl.view', null, "View")}</button>
          <button onclick="event.stopPropagation();_closeCardKebab(this);openTemplateModal('${t.id}')">${ICON.edit} ${flMsg('ui.tpl.edit', null, "Edit")}</button>
          <button onclick="event.stopPropagation();_closeCardKebab(this);duplicateTemplateUI('${t.id}')">${ICON.dup || '⎘'} ${flMsg('ui.tpl.duplicate', null, "Duplicate")}</button>
          ${typeof flCopyMenuItemHtml === 'function' ? flCopyMenuItemHtml('template', t.id) : ''}
          <button class="danger" onclick="event.stopPropagation();_closeCardKebab(this);confirmDelete('template','${t.id}','${safeName}',event)">✕ ${flMsg('ui.tpl.delete', null, "Delete")}</button>
        </div>
      </div>
      <div class="ing-card-body" style="padding:12px">
        <!-- Full-width name, at most three lines (rest on hover); the ID on its own line. -->
        <div class="fl-card-name" style="font-weight:600;font-size:14px;line-height:1.25;color:var(--text);word-break:break-word" data-tip-cropped data-tip="${esc(t.name)}"><span onclick="event.stopPropagation()" style="margin-right:4px">${favStarHtml('template', t.id)}</span>${esc(t.name)}</div>
        ${show('uid') ? `<div style="margin-top:4px;min-width:0"><span style="font-family:monospace;font-size:10.5px;color:var(--text-muted);white-space:nowrap;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:1px 6px;display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;vertical-align:middle">${esc(t.uid || '')}</span></div>` : ''}
        ${show('description') && t.description ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:6px;line-height:1.35">${esc(t.description)}</div>` : ''}
        ${show('industry') && t.industry ? `<div style="margin-top:6px"><span class="badge badge-blue fl-val" style="font-size:11px;cursor:pointer" onclick="event.stopPropagation();_tmplFilterByIndustry('${escJsAttr(t.industry)}')" title="${flMsg('ui.tpl.filter_to_industry_cards', { industry: esc(t.industry) }, "Filter to {{industry}} panels")}">${esc(t.industry)}</span></div>` : ''}
        ${show('paramCount') && ps.length ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:8px">
          ${ps.slice(0, 5).map(p => `<span class="badge badge-gray">${esc(p.parameter || p.name || '')}</span>`).join('')}
          ${ps.length > 5 ? `<span class="badge badge-gray" title="${esc(ps.slice(5).map(p => p.parameter || p.name || '').join(', '))}">${flMsg('ui.tpl.more_count', { n: ps.length - 5 }, "+{{n}} more")}</span>` : ''}
        </div>` : ''}
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;font-size:11.5px;color:var(--text-muted)">
          ${show('specCoverage') && ps.length ? `<span style="color:${specColor}" title="${flMsg('ui.tpl.specs_defined_title', null, "Parameters with a defined acceptance spec")}">${flMsg('ui.tpl.specs_defined_cards', { a: withSpec, b: ps.length }, "{{a}}/{{b}} specs defined")}</span>` : '<span></span>'}
          ${show('usage') ? (useCount > 0
            ? `<a onclick="event.stopPropagation();navigate('testing')" style="color:var(--primary);cursor:pointer;font-variant-numeric:tabular-nums">${useCount === 1 ? flMsg('ui.tpl.card_usage_one', { n: useCount }, "{{n}} test") : flMsg('ui.tpl.card_usage_many', { n: useCount }, "{{n}} tests")}</a>`
            : `<span style="color:var(--dk-faint, #cbd5e1)">${flMsg('ui.tpl.card_unused', null, "unused")}</span>`) : ''}
        </div>
        <div class="card-select-gutter" aria-hidden="true"></div>
      </div>
    </div>`;
  }).join('')}</div>`;
}

// Filter the panel list by the current search query. Matches against
// the panel name, description, and any parameter name — so typing "pH"
// will find every panel that includes a pH parameter, not just panels
// named pH.
function _filterTemplateList(list) {
  // Chip filters apply first (cheap O(n) passes per active group),
  // independent of and ANDed with the search query.
  if (_tmplFilters.industry.size) {
    list = list.filter(t => _tmplFilters.industry.has((t.industry || '').trim() || '__none__'));
  }
  if (_tmplFilters.specCoverage.size) {
    list = list.filter(t => _tmplFilters.specCoverage.has(_tmplSpecCoverageBucket(t)));
  }
  if (_tmplFilters.usage.size) {
    list = list.filter(t => _tmplFilters.usage.has(_tmplUsageBucket(t)));
  }
  if (_tmplFavOnly && typeof isFavorite === 'function') list = list.filter(t => isFavorite('template', t.id));
  const rawQ = (_tmplSearchQuery || '').trim();
  if (!rawQ) { if (typeof _renderSmartStatusInto === 'function') _renderSmartStatusInto('tmpl-search-status', { isSmart: false }); return list; }
  // Smart-query path via shared engine — falls back to plain text when
  // the query isn't a structured expression. Matches the pattern used
  // by every other entity list.
  const smart = (typeof runSmartFilter === 'function')
    ? runSmartFilter(rawQ, list, _smartTemplateView, _smartTemplateVocab)
    : { filtered: list, isSmart: false };
  // Surface parse-error / "parsed as smart" feedback if the status div
  // exists on this view (cards mode + table mode both share it).
  if (typeof _renderSmartStatusInto === 'function') {
    _renderSmartStatusInto('tmpl-search-status', smart);
  }
  if (smart.isSmart) return smart.filtered;
  const q = rawQ.toLowerCase();
  return list.filter(t => {
    const fields = [t.name, t.description, t.uid, t.industry].filter(Boolean).join(' ').toLowerCase();
    if (fields.includes(q)) return true;
    return (t.parameters || []).some(p =>
      (p.parameter || p.name || '').toLowerCase().includes(q)
    );
  });
}

// Click handler for the Industry chip on a template row — drops the
// industry name into the search box, which re-uses the existing
// filter machinery. Saves users having to type / spell the industry
// to slice their library.
function _tmplFilterByIndustry(industry) {
  const input = document.getElementById('tmpl-search');
  if (!input) return;
  input.value = industry;
  _tmplSearchQuery = industry;
  filterTemplates();
}

function toggleTmplFavOnly() {
  _tmplFavOnly = !_tmplFavOnly;
  const b = document.getElementById('tmpl-fav-toggle');
  if (b) { b.classList.toggle('btn-active', _tmplFavOnly); b.innerHTML = (_tmplFavOnly ? '★' : '☆') + ' ' + flMsg('ui.list.favorites', null, "Favorites"); }
  filterTemplates();
}

// Live-search handler — re-renders whichever region is active (table
// tbody OR cards grid) + updates the heading count.
function filterTemplates() {
  _tmplSearchQuery = (document.getElementById('tmpl-search')?.value || '');
  const list = _filterTemplateList(db.templates);
  if (_tmplViewMode === 'cards') {
    const region = document.getElementById('tmpl-cards-region');
    if (region) region.innerHTML = _renderTemplateCardsHtml(list);
  } else {
    const tbody = document.getElementById('tmpl-tbody');
    if (tbody) tbody.innerHTML = renderTemplateRows(list);
    _stripeTmplRows();
  }
  _updateTmplHeaderCount(list.length);
  if (typeof _bulkUpdateBar==='function') _bulkUpdateBar(_tmplBulkRegion());
}

// Shared sort accessor so the card grid orders identically to the table
// (view key 'templates'). Cards used to render the raw, unsorted list — so
// a sort click reordered the table but left the cards untouched.
function _sortTemplateList(list) {
  return sortData(list, 'templates', (t, col) => {
    if (col === 'paramCount') return (t.parameters||[]).length;
    if (col === 'usage')      return (db.testResults || []).filter(tr => tr.templateId === t.id).length;
    if (col === 'industry')   return t.industry || '~'; // empty industries sort last
    return t[col] ?? '';
  });
}

function renderTemplateRows(list) {
  list = _sortTemplateList(list);
  if (!list.length) return '<tr class="empty-row"><td colspan="8">' + flMsg('ui.panels.empty', null, "No panels yet. Click \"+ Panel\" to create one.") + '</td></tr>';
  const maxParams = Math.max(...list.map(t => (t.parameters||[]).length));
  // Pre-compute usage counts once per render so we don't loop testResults
  // O(n²) when rendering a long template list.
  const usageByTemplate = new Map();
  (db.testResults || []).forEach(tr => {
    if (!tr.templateId) return;
    usageByTemplate.set(tr.templateId, (usageByTemplate.get(tr.templateId) || 0) + 1);
  });
  return list.map(t => {
    const useCount = usageByTemplate.get(t.id) || 0;
    return `
    <tr data-row-id="${t.id}">
      ${bulkCheckboxTd(t.id,'tmpl-tbody')}
      <td data-col="uid">${uidBadge(t.uid)}</td>
      <td data-col="name"><span onclick="event.stopPropagation()" style="margin-right:5px">${favStarHtml('template', t.id)}</span><a style="color:var(--primary);cursor:pointer;font-weight:600" onclick="navigate('template-detail','${t.id}')">${esc(t.name)}</a></td>
      <td data-col="industry">${t.industry ? `<span class="badge badge-blue fl-val" style="font-size:11px;cursor:pointer" onclick="event.stopPropagation();_tmplFilterByIndustry('${escJsAttr(t.industry)}')" title="${flMsg('ui.tpl.filter_to_industry_rows', { industry: esc(t.industry) }, "Filter to {{industry}} panels")}">${esc(t.industry)}</span>` : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'}</td>
      <td data-col="description" style="color:var(--text-muted)">${esc(t.description||'—')}</td>
      <td data-col="paramCount">
        <div style="display:flex;align-items:center;gap:10px">
          ${miniBar((t.parameters||[]).length, maxParams, '#a5b4fc')}
          ${(t.parameters||[]).length
            ? `<button class="usedin-pill" onclick="event.stopPropagation();toggleTmplParams('${t.id}',this)" title="${flMsg('ui.tpl.show_params_title', null, "Show / hide the panel's parameters")}">${(t.parameters||[]).length === 1 ? flMsg('ui.tpl.param_pill_one', { n: (t.parameters||[]).length }, "{{n}} param") : flMsg('ui.tpl.param_pill_many', { n: (t.parameters||[]).length }, "{{n}} params")} <span class="fl-tri fl-tri-right"></span></button>`
            : '<span style="color:var(--text-muted)">' + flMsg('ui.tpl.no_parameters', null, "No parameters") + '</span>'}
        </div>
        ${(t.parameters||[]).length ? `<div class="tmpl-params" id="tmpl-params-${t.id}" style="display:none;flex-wrap:wrap;gap:4px;margin-top:6px">${(t.parameters||[]).map(p => `<span class="badge badge-gray">${esc(p.parameter || p.name || '')}</span>`).join('')}</div>` : ''}
        ${(() => {
          // Phase E — spec coverage indicator. Tells the user at a
          // glance how many of the panel's parameters have a
          // template-level spec defined. A row with low coverage is a
          // hint that the panel is incomplete (without specs, no
          // measurement using this panel can auto-pass-fail).
          const ps = t.parameters || [];
          if (!ps.length) return '';
          const withSpec = ps.filter(p => p.specRaw || p.acceptanceCriteria).length;
          const allDefined = withSpec === ps.length;
          const noneDefined = withSpec === 0;
          const color = allDefined ? 'var(--dk-green-fg, #16a34a)' : noneDefined ? 'var(--dk-faint, #94a3b8)' : 'var(--dk-amber-fg, #d97706)';
          return `<div style="font-size:11px;color:${color};margin-top:4px" title="${flMsg('ui.tpl.specs_defined_title_detail', null, "Parameters with a defined acceptance spec. Measurements inherit these unless overridden per-test.")}">
            ${flMsg('ui.tpl.specs_defined_rows', { a: withSpec, b: ps.length }, "{{a}}/{{b}} specs defined")}
          </div>`;
        })()}
      </td>
      <td data-col="usage" style="white-space:nowrap;vertical-align:middle">
        ${useCount > 0
          ? `<a onclick="navigate('testing')" style="color:var(--primary);cursor:pointer;font-size:12.5px;font-variant-numeric:tabular-nums" title="${useCount === 1 ? flMsg('ui.tpl.referenced_by_one', { n: useCount }, "This panel is referenced by {{n}} test report. Click to jump to Test Reports.") : flMsg('ui.tpl.referenced_by_many', { n: useCount }, "This panel is referenced by {{n}} test reports. Click to jump to Test Reports.")}">${useCount === 1 ? flMsg('ui.tpl.row_usage_one', { n: useCount }, "{{n}} test") : flMsg('ui.tpl.row_usage_many', { n: useCount }, "{{n}} tests")}</a>`
          : `<span style="color:var(--dk-faint, #cbd5e1);font-size:12.5px" title="${flMsg('ui.tpl.no_report_yet_title', null, "No test report has used this panel yet. Authoring a panel doesn't track usage until a test loads it.")}">${flMsg('ui.tpl.row_unused', null, "unused")}</span>`}
      </td>
      <td data-col="actions" style="white-space:nowrap;text-align:right">${rowActionKebabHtml([
        { label: flMsg('ui.tpl.edit', null, "Edit"), icon: ICON.edit, onclick: `openTemplateModal('${t.id}')` },
        { label: flMsg('ui.tpl.duplicate', null, "Duplicate"), icon: (ICON.dup || '⎘'), onclick: `duplicateTemplateUI('${t.id}')` },
        { label: flMsg('ui.tpl.delete', null, "Delete"), icon: '<span class="fl-cross" aria-hidden="true"></span>', danger: true, onclick: `confirmDelete('template','${t.id}','${escJsAttr(t.name)}',event)` },
      ])}</td>
    </tr>`;
  }).join('');
}

// The bulk-select container currently in view (table tbody or card grid) — the
// bulk machinery is container-agnostic, so we read whichever is showing.
function _tmplBulkRegion() { return _tmplViewMode === 'cards' ? 'tmpl-cards-region' : 'tmpl-tbody'; }

// What deleting these Test Panels touches (build 35z). Reports read their spec,
// required readings and panel-wide conditions from the panel, so the dialog
// counts them and says they keep working (in Trash, and after a permanent
// delete via the copy each report keeps). Lines are HTML-escaped; the last,
// un-bulleted line is the reassurance. inUse gates Shift+click (js/modals.js).
function _templateDeleteImpact(ids) {
  const set = new Set(ids);
  const one = ids.length === 1;
  const plural = (n, w, pl) => `${n} ${n === 1 ? w : (pl || w + 's')}`;
  const reports = (db.testResults || []).filter(t => t && set.has(t.templateId));
  let spec = 0;
  reports.forEach(t => (t.measurements || []).forEach(m => {
    try { if (typeof _resolveSpec === 'function' && _resolveSpec(m, t.templateId).source === 'template') spec++; } catch (_) {}
  }));
  let req = 0, conds = 0;
  ids.forEach(id => {
    const p = (db.templates || []).find(x => x && x.id === id);
    if (!p) return;
    req += (p.parameters || []).filter(r => r && (r.required || r.minReps)).length;
    conds += (p.conditions || []).filter(c => c && c.key).length;
  });
  const lines = [];
  if (reports.length) {
    lines.push(reports.length === 1
      ? flMsg('ui.tpl.del_impact_one', { n: reports.length }, "• {{n}} test report was run on it.")
      : flMsg('ui.tpl.del_impact_many', { n: reports.length }, "• {{n}} test reports were run on them."));
    const dep = [spec ? (spec === 1
      ? (one ? flMsg('ui.tpl.del_impact_spec_one_its', { n: spec }, "{{n}} reading uses its spec") : flMsg('ui.tpl.del_impact_spec_one_their', { n: spec }, "{{n}} reading uses their spec"))
      : (one ? flMsg('ui.tpl.del_impact_spec_many_its', { n: spec }, "{{n}} readings use its spec") : flMsg('ui.tpl.del_impact_spec_many_their', { n: spec }, "{{n}} readings use their spec"))) : '',
      req ? flMsg('ui.tpl.del_impact_req', { n: req }, "{{n}} required parameters decide which reports are incomplete") : '',
      conds ? flMsg('ui.tpl.del_impact_conds', { n: conds }, "{{n}} panel-wide conditions") : ''].filter(Boolean);
    if (dep.length) lines.push(`• ${dep.join('; ')}.`);
    lines.push('\\n' + (one ? flMsg('ui.tpl.del_reassure_one', null, "Nothing changes: while it is in Trash, reports keep using it, shown as \"(in Trash)\" with a Restore link. If you delete it permanently, each report keeps a copy first, so no result changes.") : flMsg('ui.tpl.del_reassure_many', null, "Nothing changes: while they are in Trash, reports keep using them, shown as \"(in Trash)\" with a Restore link. If you delete them permanently, each report keeps a copy first, so no result changes.")));
  }
  return { lines, inUse: reports.length > 0 };
}

function bulkDeleteTemplates(_confirmed) {
  const ids = getBulkSelected(_tmplBulkRegion());
  if (!ids.length) return;
  if (!_confirmed) {
    const imp = _templateDeleteImpact(ids);
    const inUse = ids.filter(id => _templateDeleteImpact([id]).inUse).length;
    confirmDataAction({
      title: ids.length === 1 ? flMsg('ui.tpl.del_title_one', { n: ids.length }, "Delete {{n}} test panel?") : flMsg('ui.tpl.del_title_many', { n: ids.length }, "Delete {{n}} test panels?"),
      message: (ids.length === 1 ? flMsg('ui.tpl.del_recover_one', null, "You can recover this in Trash.") : flMsg('ui.tpl.del_recover_many', null, "You can recover these in Trash.")) + (imp.lines.length ? '\n\n' + (ids.length === 1 ? flMsg('ui.tpl.del_in_use_one', null, "In use:") : flMsg('ui.tpl.del_in_use_many', { n: inUse, total: ids.length }, "{{n}} of the {{total}} are in use:")) + '\n' + imp.lines.join('\n') : ''),
      confirmLabel: ids.length > 1 ? flMsg('ui.tpl.del_confirm_n', { n: ids.length }, "Delete {{n}}") : flMsg('ui.tpl.delete', null, "Delete"),
      danger: true,
      onConfirm: () => bulkDeleteTemplates(true)
    });
    return;
  }
  ids.forEach(id => deleteTemplate(id));
  flKeepScroll(renderTemplates);
}

// ---- Compare selected Test Panels (multi-select → coverage matrix) -----------
// Panels are SETS of parameters, so the useful comparison is coverage overlap,
// not flat fields: rows = the union of parameters across the selected panels,
// columns = the panels, each cell = that param's spec in the panel (or "not in
// panel"). Cells that differ from the first panel are highlighted — showing at a
// glance which parameters a panel is missing and where two panels disagree on a
// spec. A meta section up top compares the panel-level counts. Built to
// reconcile overlapping panels.
const _TP_COMPARE_MAX = 6;   // panels get wide (spec strings per column); cap for legibility
let _tpCompareDiffOnly = false;
let _tpComparePanels = [];
let _tpCompareNote = '';

function tmplBulkCompare(idsArg) {
  // idsArg lets a caller (e.g. the AI assistant) seed the comparison directly;
  // otherwise read the current multi-select.
  const ids = (Array.isArray(idsArg) && idsArg.length) ? idsArg
    : ((typeof getBulkSelected === 'function') ? getBulkSelected(_tmplBulkRegion()) : []);
  let panels = ids.map(id => getTemplate(id)).filter(Boolean);
  if (panels.length < 2) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.templates.message.toast.635ca82945", { defaultValue: "Select at least 2 test panels to compare." }) : ('Select at least 2 test panels to compare.'))); return; }
  _tpCompareNote = '';
  if (panels.length > _TP_COMPARE_MAX) { _tpCompareNote = flMsg('ui.tpl.compare_showing', { max: _TP_COMPARE_MAX, n: panels.length }, "Showing the first {{max}} of {{n}} selected."); panels = panels.slice(0, _TP_COMPARE_MAX); }
  _tpComparePanels = panels;
  _tpCompareDiffOnly = false;
  _tpRenderCompareOverlay();
}

// A panel-row's display spec — the raw string, else reconstructed from criteria.
function _tpSpecOf(row) {
  if (!row) return '';
  if (row.specRaw) return String(row.specRaw);
  if (row.acceptanceCriteria && typeof _formatSpec === 'function') {
    const type = row.type || (row.valueType === 'Categorical' ? 'categorical' : 'scalar');
    try { return _formatSpec(row.acceptanceCriteria, type) || ''; } catch (_) { return ''; }
  }
  return '';
}

// Sections of rows { label, raw[], html[] }. `raw` drives diff (compare to the
// first column, mirroring the method compare); `html` is the rendered cell.
function _tpCompareSections(panels) {
  const metaRow = (label, fn) => {
    const raw = panels.map(t => String(fn(t) == null ? '' : fn(t)).trim());
    return { label, raw, html: raw.map(v => esc(v === '' ? '—' : v)) };
  };
  const meta = [
    metaRow(flMsg('ui.col.parameters', null, "Parameters"), t => (t.parameters || []).length),
    metaRow(flMsg('ui.tpl.specs_defined_meta', null, "Specs defined"), t => { const ps = t.parameters || []; return `${ps.filter(p => p.specRaw || p.acceptanceCriteria).length} / ${ps.length}`; }),
    metaRow(flMsg('ui.tpl.required', null, "Required"), t => (t.parameters || []).filter(p => p.required).length),
    metaRow(flMsg('ui.col.industry', null, "Industry"), t => t.industry),
    metaRow(flMsg('ui.col.description', null, "Description"), t => t.description),
  ];

  // Union of parameters across panels, keyed by normalized name, first-seen order.
  const lookups = panels.map(t => {
    const m = new Map();
    (t.parameters || []).forEach(r => { const k = (r.parameter || r.name || '').trim().toLowerCase(); if (k) m.set(k, r); });
    return m;
  });
  const order = [], seen = new Map();
  panels.forEach(t => (t.parameters || []).forEach(r => {
    const disp = (r.parameter || r.name || '').trim(), k = disp.toLowerCase();
    if (k && !seen.has(k)) { seen.set(k, disp); order.push(k); }
  }));
  const coverage = order.map(k => {
    const raw = [], html = [];
    lookups.forEach(m => {
      const r = m.get(k);
      if (!r) { raw.push('ABSENT'); html.push('<span style="color:var(--dk-faint, #cbd5e1)">' + flMsg('ui.tpl.not_in_panel', null, "— not in panel") + '</span>'); }
      else { const s = _tpSpecOf(r).trim(); raw.push('P:' + s); html.push(s ? esc(s) : '<span style="color:var(--dk-green-fg, #16a34a)">' + flMsg('ui.tpl.included', null, "✓ included") + '</span>'); }
    });
    return { label: seen.get(k), raw, html };
  });

  return [
    { title: flMsg('ui.col.panel', null, "Panel"), rows: meta },
    { title: flMsg('ui.tpl.param_coverage', { n: order.length }, "Parameter coverage ({{n}} total)"), rows: coverage },
  ];
}

function _tpRenderCompareOverlay() {
  const panels = _tpComparePanels;
  if (!panels || panels.length < 2) return;
  const sections = _tpCompareSections(panels);
  const isDiff = r => r.raw.some(v => v !== r.raw[0]);
  const nDiff = sections.reduce((a, s) => a + s.rows.filter(isDiff).length, 0);

  if (typeof flCompareSetSpec === 'function') {
    flCompareSetSpec({
      kind: 'panels', title: flMsg('ui.tpl.compare_title', null, "Compare Test Panels"), filename: 'test-panel-comparison',
      diffOnly: _tpCompareDiffOnly,
      columns: panels.map(t => ({ name: t.name || '', uid: t.uid || '' })),
      // `html`, not `raw`: raw holds diff sentinels ('ABSENT', 'P:<spec>').
      // flCompareCellText reduces the markup back to its display text.
      sections: sections.map(sec => ({ title: sec.title,
        rows: sec.rows.filter(r => !_tpCompareDiffOnly || isDiff(r)).map(r => ({ label: r.label, vals: r.html })) }))
        .filter(sec => sec.rows.length),
    });
  }

  const prev = document.getElementById('tp-compare-overlay');
  if (prev) prev.remove();
  const ov = document.createElement('div');
  ov.id = 'tp-compare-overlay';
  ov.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(15,23,42,0.55);display:flex;flex-direction:column';
  ov.innerHTML = `
    <div style="display:flex;align-items:center;gap:12px;padding:11px 16px;background:#0f172a;color:#fff;flex-shrink:0">
      <span style="font-weight:600;font-size:13.5px">${flMsg('ui.tpl.compare_heading', { n: panels.length }, "Compare Test Panels ({{n}})")}</span>
      <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--dk-dim, #cbd5e1);cursor:pointer;user-select:none">
        <input type="checkbox" id="tp-compare-diffonly" ${_tpCompareDiffOnly ? 'checked' : ''} onchange="_tpCompareDiffOnly=this.checked;_tpRenderCompareOverlay()" style="width:14px;height:14px">
        ${flMsg('ui.tpl.diff_only', null, "Differences only")}${nDiff ? ` <span style="color:#93c5fd">(${nDiff})</span>` : ''}
      </label>
      ${_tpCompareNote ? `<span style="font-size:11.5px;color:#93c5fd">${esc(_tpCompareNote)}</span>` : ''}
      <span style="flex:1"></span>
      ${typeof flCompareExportMenuHtml === 'function' ? flCompareExportMenuHtml() : ''}
      <button class="btn btn-secondary btn-sm" id="tp-compare-close">✕ ${flMsg('ui.common.close', null, "Close")}</button>
    </div>
    <div style="flex:1;min-height:0;padding:16px;overflow:hidden;display:flex;justify-content:center">
      <div style="background:var(--dk-surface, #fff);border-radius:8px;box-shadow:0 6px 30px rgba(0,0,0,0.3);max-width:100%;max-height:100%;align-self:flex-start;overflow:auto">
        ${flCompareMatrixHtml({ cols: panels.map(t => ({ name: t.name, uid: t.uid })), sections, diffOnly: _tpCompareDiffOnly, emptyText: flMsg('ui.tpl.no_differences', null, "No differences — the selected panels have identical parameters &amp; specs."), minColW: Math.max(150, Math.min(300, Math.floor(720 / panels.length))) })}
      </div>
    </div>`;
  document.body.appendChild(ov);
  const close = () => { if (typeof flCompareCloseMenus === 'function') flCompareCloseMenus(); ov.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  ov.querySelector('#tp-compare-close').onclick = close;
  ov.addEventListener('click', e => { if (e.target === ov) close(); });
}

// Clone a template and re-render the list with the new row highlighted
// + scrolled into view. Mirrors duplicateSampleUI / duplicateBatchUI.
function duplicateTemplateUI(id) {
  const copy = duplicateTemplate(id);
  if (!copy) return;
  renderTemplates();
  requestAnimationFrame(() => {
    // Universal lookup — works in both table (tr[data-row-id]) and
    // cards mode (div.ing-card[data-row-id]). Previously fell back to
    // a text-search inside tmpl-tbody, which silently failed in cards
    // mode because the tbody didn't exist.
    // Pages with both a hidden table region and a visible cards/group
    // region keep the row in BOTH DOM trees. Pick the one that the
    // user actually sees (offsetParent !== null means it has a visible
    // ancestor chain).
    const matches = document.querySelectorAll(`[data-row-id="${copy.id}"]`);
    const row = [...matches].find(el => el.offsetParent !== null) || matches[0];
    if (!row) return;
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (typeof flPaintRowFlash === 'function') flPaintRowFlash(row, FL_RETURN_FLASH, 'background-color 0.6s', 2500);
  });
}

// ============================================================
// TEMPLATE DETAIL PAGE — read-only view of one panel
// ============================================================
// Mirrors the layout convention used by Sample / Batch / Formulation
// detail pages: breadcrumb → meta card with audit footer → parameter
// table (read-only) → usage stats → related test reports.
// ---- Usage tab ---------------------------------------------------------------
// "Usage" = test reports created FROM this panel (templateId). Ad-hoc reports
// that merely measure the same parameters are deliberately not counted — by
// parameter overlap every pH reading would become panel usage.
let _tmplLastTab = 'definition';
function _tmplTab(name) {
  _tmplLastTab = ['usage', 'history'].includes(name) ? name : 'definition';   // History: Jun, 22 Oct
  document.querySelectorAll('#tmpl-tabs .tab').forEach(el => el.classList.toggle('active', el.textContent.trim().toLowerCase().startsWith(_tmplLastTab)));
  ['definition', 'usage', 'history'].forEach(t => {
    const el = document.getElementById('tmpl-pane-' + t);
    if (el) el.style.display = t === _tmplLastTab ? '' : 'none';
  });
}
function _tmplOpenAnalytics(id) {
  if (typeof _taState !== 'undefined') { _taState.panelIds = [id]; if (typeof _taPersist === 'function') _taPersist(); }
  navigate('test-analytics');
}
function _tmplCompareReports(id) {
  const ids = (db.testResults || []).filter(tr => tr.templateId === id).map(tr => tr.id);
  if (!ids.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.templates.message.toast.a1fa4e4833", { defaultValue: "No test reports use this panel yet." }) : ('No test reports use this panel yet.'))); return; }
  if (typeof openTestCompareWith === 'function') openTestCompareWith('tests', ids);
}
// Default sort per Usage table + re-render on header click (sticky tab keeps Usage open).
const _TMPL_USAGE_VIEWS = ['tmplUsageFormula', 'tmplUsageBatch', 'tmplUsageSample', 'tmplUsageProject', 'tmplUsageLab', 'tmplPerf', 'tmplCompleteness', 'tmplReports'];
// View-key → table-id map for one Usage tab (viewPrefix e.g. 'tmpl', idPrefix e.g. 'tmpl').
function _usageTables(vp, ip) {
  const m = {};
  ['Formula', 'Batch', 'Sample', 'Project', 'Lab'].forEach(g => { m[vp + 'Usage' + g] = ip + '-usage-' + g.toLowerCase() + '-table'; });
  m[vp + 'Perf'] = ip + '-perf-table'; m[vp + 'Completeness'] = ip + '-completeness-table'; m[vp + 'Reports'] = ip + '-reports-table';
  return m;
}
// Register default sorts + the header-click re-render for a Usage tab's tables.
function _usageRegisterViews(vp, isOpen, rerender) {
  if (typeof DEFAULT_SORT !== 'undefined') {
    ['Formula', 'Batch', 'Sample', 'Project', 'Lab'].forEach(g => { DEFAULT_SORT[vp + 'Usage' + g] = { col: 'reports', dir: 'desc' }; });
    DEFAULT_SORT[vp + 'Perf'] = { col: 'fails', dir: 'desc' };
    DEFAULT_SORT[vp + 'Completeness'] = { col: 'date', dir: 'desc' };
    DEFAULT_SORT[vp + 'Reports'] = { col: 'date', dir: 'desc' };
  }
  if (typeof _SORT_RENDER_MAP !== 'undefined') {
    Object.keys(_usageTables(vp, vp)).forEach(v => { _SORT_RENDER_MAP[v] = () => { if (isOpen()) rerender(); }; });
  }
}
function _usageWireTables(map) {
  if (typeof applyColConfig !== 'function') return;
  Object.entries(map).forEach(([view, id]) => { if (document.getElementById(id)) applyColConfig(id, view); });
}
const _TMPL_USAGE_TABLES = _usageTables('tmpl', 'tmpl');
_usageRegisterViews('tmpl', () => typeof currentView !== 'undefined' && currentView === 'template-detail' && typeof _currentParams !== 'undefined' && !!_currentParams, () => renderTemplateDetail(_currentParams));
// Usage tab layout state: which section is open and which grain the breakdown
// table uses. Sticky for the session (and remembered on this device) so a
// header-sort re-render or a Back doesn't reset the view.
let _tmplUsage = (function () {
  const d = { section: 'breakdown', grain: 'Formula' };
  try { return Object.assign(d, JSON.parse(localStorage.getItem('formlab_tmpl_usage_v1') || '{}')); } catch (_) { return d; }
})();
function _tmplUsageSet(key, val) {
  _tmplUsage[key] = val;
  try { localStorage.setItem('formlab_tmpl_usage_v1', JSON.stringify(_tmplUsage)); } catch (_) {}
  const pane = document.getElementById('tmpl-pane-usage');
  const t = (typeof _currentParams !== 'undefined' && _currentParams) ? getTemplate(_currentParams) : null;
  if (!pane || !t) return;
  const tests = (db.testResults || []).filter(tr => tr.templateId === t.id);
  pane.innerHTML = _tmplUsageHtml(t, tests);
  requestAnimationFrame(_tmplWireUsageTables);
}
function _tmplWireUsageTables() { _usageWireTables(_TMPL_USAGE_TABLES); }
// Shared Usage-tab builder (Test Panels + Test Methods). ctx:
//   kind 'panel'|'method' · record · tests (reports in scope) · measFilter(m,tr)
//   (null = every measurement) · viewPrefix / idPrefix (sort keys + table ids)
//   · state {section, grain} · setFn (global name the controls call) · note ·
//   emptyText · where (Breakdown tooltip) · performanceHtml(helpers) for kinds
//   whose Performance section isn't the panel one.
function _usageTabHtml(ctx) {
  const t = ctx.record, tests = ctx.tests;
  const measOf = tr => (tr.measurements || []).filter(m => !ctx.measFilter || ctx.measFilter(m, tr));
  const P = ctx.viewPrefix, ID = ctx.idPrefix, ST = ctx.state, SET = ctx.setFn;
  if (!tests.length) {
    return `<div class="card" style="margin-bottom:16px"><div class="card-body" style="color:var(--text-muted);font-size:13px">${ctx.emptyText}</div></div>`;
  }
  const samplesById = new Map((db.samples || []).map(s => [s.id, s]));
  const batchesById = new Map((db.batches || []).map(b => [b.id, b]));
  const formsById   = new Map((db.formulations || []).map(f => [f.id, f]));
  const projById    = new Map((db.projects || []).map(p => [p.id, p]));
  const evalPF = (typeof _evalPassFail === 'function') ? _evalPassFail : null;
  const date = tr => (tr.testDate || flLocalDay(tr.createdAt));
  // Per-report context + fail count (computed once).
  const rows = tests.map(tr => {
    const s = samplesById.get(tr.sampleId) || null;
    const b = s ? (batchesById.get(s.batchId) || null) : null;
    const f = (s && s.formulationId) ? (formsById.get(s.formulationId) || null) : (b ? (formsById.get(b.formulationId) || null) : null);
    const pr = f && f.projectId ? (projById.get(f.projectId) || null) : null;
    let fails = 0, readings = 0;
    measOf(tr).forEach(m => { readings++; if (evalPF && evalPF(m, tr.templateId) === 'fail') fails++; });
    return { tr, s, b, f, pr, fails, readings, date: date(tr) };
  });
  const totalReadings = rows.reduce((n, r) => n + r.readings, 0);
  const totalFails    = rows.reduce((n, r) => n + r.fails, 0);
  const evaluated = rows.reduce((n, r) => n + (tr => measOf(tr).filter(m => evalPF && evalPF(m, tr.templateId) !== 'no-criteria').length)(r.tr), 0);
  const passRate = evaluated ? Math.round(100 * (evaluated - totalFails) / evaluated) : null;
  const lastUsed = rows.map(r => r.date).filter(Boolean).sort().pop() || '—';
  const distinct = (fn) => new Set(rows.map(fn).filter(Boolean)).size;

  // ---- KPIs
  // Figures read as figures (30 Nov layout check: they were body text under a label).
  const kpi = (label, value, title) => `<div class="detail-field" title="${esc(title || '')}"><div class="label">${label}</div><div class="value" style="font-size:18px;font-weight:600;font-variant-numeric:tabular-nums">${value}</div></div>`;
  const kpis = `<div class="card" style="margin-bottom:16px"><div class="card-body">
    <div class="detail-grid" style="grid-template-columns:repeat(6,1fr)">
      ${kpi(flMsg('ui.tpl.usage_reports', null, 'Reports'), tests.length)}
      ${kpi(flMsg('ui.tpl.usage_last_used', null, 'Last used'), esc(lastUsed))}
      ${kpi(flMsg('ui.col.formulas', null, 'Formulas'), distinct(r => r.f && r.f.id))}
      ${kpi(flMsg('ui.col.batches', null, 'Batches'), distinct(r => r.b && r.b.id))}
      ${kpi(flMsg('ui.col.samples', null, 'Samples'), distinct(r => r.s && r.s.id))}
      ${kpi(flMsg('ui.test.pass_rate', null, "Pass rate"), passRate == null ? '<span style="color:var(--dk-faint, #94a3b8)" title="No spec on any parameter, so nothing to pass or fail">—</span>' : `<span style="color:${passRate >= 90 ? 'var(--dk-green-fg, #16a34a)' : passRate >= 70 ? 'var(--dk-amber-fg, #d97706)' : 'var(--dk-red-fg, #dc2626)'}">${passRate}%</span>`, evaluated ? `${evaluated - totalFails} of ${evaluated} readings with a spec passed` : '')}
    </div>
    <div style="font-size:11px;color:var(--text-muted);margin-top:8px">${ctx.note}</div>
  </div></div>`;

  // ---- Reports over time (last 12 months, inline bars)
  const months = []; const now = new Date();
  for (let i = 11; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); }   // local month: toISOString slid a month east of UTC
  const perMonth = months.map(m => rows.filter(r => r.date.slice(0, 7) === m).length);
  const maxM = Math.max(1, ...perMonth);
  // Every month named under its bar, the year at January and the first; a count over each bar that has one (30 Nov: only
  // the two ends were labelled, as "2025-12" and "2026-11"). Square bars (Jun: "bar plots should use square corners").
  const mName = (m, i) => { const [y, mo] = m.split('-').map(Number); const n = new Date(y, mo - 1, 1).toLocaleString('en-US', { month: 'short' }); return (i === 0 || mo === 1) ? `${n} ${y}` : n; };
  const spark = `<div style="display:flex;align-items:flex-end;gap:4px;height:62px">${perMonth.map((n, i) => `<div title="${n === 1 ? flMsg('ui.tpl.spark_one', { month: months[i], n: n }, "{{month}}: {{n}} report") : flMsg('ui.tpl.spark_many', { month: months[i], n: n }, "{{month}}: {{n}} reports")}" style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:stretch;height:100%"><div style="text-align:center;font-size:10px;line-height:12px;color:var(--text-muted);font-variant-numeric:tabular-nums">${n || ''}</div><div style="height:${Math.max(2, Math.round(44 * n / maxM))}px;background:${n ? 'var(--primary)' : 'var(--dk-line-soft, #e2e8f0)'}"></div></div>`).join('')}</div>
    <div style="display:flex;gap:4px;font-size:10.5px;color:var(--text-muted);margin-top:4px">${months.map((m, i) => `<span style="flex:1;text-align:center;white-space:nowrap">${mName(m, i)}</span>`).join('')}</div>`;
  const timeCard = `<div class="card" style="margin-bottom:16px"><div class="card-header"><h2>${flMsg('ui.tpl.reports_over_time', null, "Reports over time")}</h2><span style="font-size:11.5px;color:var(--dk-muted, #64748b)">${flMsg('ui.tpl.last_12_months', { a: perMonth.reduce((a, b) => a + b, 0), b: tests.length }, "last 12 months · {{a}} of {{b}}")}</span></div><div class="card-body">${spark}</div></div>`;

  // ---- Breakdown tables (one per grain)
  const openLink = (uids) => (uids.length && typeof openRecordsInList === 'function')
    ? `<a style="color:var(--primary);cursor:pointer;font-weight:600" onclick="openRecordsInList('test', ${esc(JSON.stringify(uids))})" title="${uids.length === 1 ? flMsg('ui.tpl.open_reports_one', { n: uids.length }, "Open these {{n}} report in the Test Reports list") : flMsg('ui.tpl.open_reports_many', { n: uids.length }, "Open these {{n}} reports in the Test Reports list")}">${uids.length}</a>` : `<strong>${uids.length}</strong>`;
  // Sortable (thSort / sortData, view keys tmplUsage*) + width-adjustable
  // (applyColConfig on the table ids, wired after render) + banded rows.
  const th = (view, col, label, right) => (typeof thSort === 'function') ? thSort(view, col, label, right ? 'text-align:right;' : '') : `<th data-col="${col}">${label}</th>`;
  const grainTitle = {
    Formula: flMsg('ui.tpl.grain_formula', null, "Formula"),
    Batch: flMsg('ui.tpl.grain_batch', null, "Batch"),
    Sample: flMsg('ui.tpl.grain_sample', null, "Sample"),
    Project: flMsg('ui.tpl.grain_project', null, "Project"),
    Lab: flMsg('ui.tpl.grain_lab', null, "Lab / operator"),
  };
  const grainNoun = {
    Formula: flMsg('ui.tpl.grain_noun_formula', null, "formula"),
    Batch: flMsg('ui.tpl.grain_noun_batch', null, "batch"),
    Sample: flMsg('ui.tpl.grain_noun_sample', null, "sample"),
    Project: flMsg('ui.tpl.grain_noun_project', null, "project"),
    Lab: flMsg('ui.tpl.grain_noun_lab', null, "lab / operator"),
  };
  const grainCount = {
    Formula: (n) => flMsg('ui.tpl.grain_count_formula', { n: n }, "{{n}} formulas"),
    Batch: (n) => flMsg('ui.tpl.grain_count_batch', { n: n }, "{{n}} batches"),
    Sample: (n) => flMsg('ui.tpl.grain_count_sample', { n: n }, "{{n}} samples"),
    Project: (n) => flMsg('ui.tpl.grain_count_project', { n: n }, "{{n}} projects"),
    Lab: (n) => flMsg('ui.tpl.grain_count_lab', { n: n }, "{{n}} labs / operators"),
  };
  const grain = (key, title, keyFn, labelHtml, labelOf) => {
    const groups = new Map();
    rows.forEach(r => { const k = keyFn(r); if (!k) return; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); });
    if (!groups.size) return '';
    const view = P + 'Usage' + key;
    let list = [...groups.entries()].map(([k, rs]) => ({ k, rs, label: labelOf(k, rs[0]), reports: rs.length, last: rs.map(r => r.date).filter(Boolean).sort().pop() || '', fails: rs.reduce((n, r) => n + r.fails, 0) }));
    list = (typeof sortData === 'function') ? sortData(list, view, (g, col) => col === 'label' ? g.label : col === 'last' ? g.last : g[col]) : list.sort((a, b) => b.reports - a.reports);
    // The first ten, then "Show all N" (30 Nov: 88 formulas, each with an "Open N" button). The count itself opens the
    // reports in the Test Reports list.
    const cap = 10, all = !!ST.all, shown = all ? list : list.slice(0, cap);
    const more = list.length > cap ? `<div style="padding:8px 14px;font-size:12.5px"><a style="color:var(--primary);cursor:pointer" onclick="${SET}('all', ${all ? 'false' : 'true'})">${all ? flMsg('ui.tpl.show_first', { n: cap }, "Show the first {{n}}") : flMsg('ui.tpl.show_all', { n: list.length }, "Show all {{n}}")}</a></div>` : '';
    const noun = title.toLowerCase();
    const plural = list.length === 1 ? noun : (noun === 'batch' ? 'batches' : noun === 'lab / operator' ? 'labs / operators' : noun + 's');
    return `<div class="card" style="margin-bottom:16px">
      <div class="card-header" style="gap:8px 12px;flex-wrap:wrap">${grainHead}<span style="font-size:11.5px;color:var(--dk-muted, #64748b)">${grainCount[title] ? grainCount[title](list.length) : `${list.length} ${plural}`}</span></div>
      <div class="table-wrap"><table id="${ID}-usage-${key.toLowerCase()}-table" class="tmpl-usage-table resizable-cols" data-no-freeze>
        <thead><tr>${th(view, 'label', grainTitle[title] || title)}${th(view, 'reports', flMsg('ui.tpl.usage_reports', null, "Reports"), true)}${th(view, 'last', flMsg('ui.tpl.last_run', null, "Last run"))}${th(view, 'fails', flMsg('ui.tpl.fails', null, "Fails"), true)}</tr></thead>
        <tbody>${shown.map(g => `<tr data-row-id="${esc(String(g.k))}"><td data-col="label">${labelHtml(g.k, g.rs[0])}</td>
            <td data-col="reports" style="text-align:right;font-variant-numeric:tabular-nums">${openLink(g.rs.map(r => r.tr.uid).filter(Boolean))}</td>
            <td data-col="last" style="font-size:12.5px">${esc(g.last || '—')}</td>
            <td data-col="fails" style="text-align:right;font-variant-numeric:tabular-nums;color:${g.fails ? 'var(--dk-red-fg, #dc2626)' : 'var(--dk-faint, #94a3b8)'}">${g.fails || '—'}</td></tr>`).join('')}</tbody>
      </table></div>${more}</div>`;
  };
  const link = (route, id, label, popAttr) => `<a style="color:var(--primary);cursor:pointer" onclick="navigate('${route}','${id}')"${popAttr ? ` ${popAttr}="${id}"` : ''}>${esc(label)}</a>`;
  const GRAINS = {
    Formula: () => grain('Formula', 'Formula', r => r.f && r.f.id, (k, r) => link('formulation-detail', k, r.f.name || r.f.uid, 'data-formula-popover-id'), (k, r) => r.f.name || r.f.uid || ''),
    Batch:   () => grain('Batch', 'Batch',   r => r.b && r.b.id, (k, r) => link('batch-detail', k, r.b.uid || k) + (r.f ? ` <span style="font-size:11px;color:var(--text-muted)">· ${esc(r.f.name)}</span>` : ''), (k, r) => r.b.uid || ''),
    Sample:  () => grain('Sample', 'Sample',  r => r.s && r.s.id, (k, r) => link('sample-detail', k, r.s.uid || r.s.name || k, 'data-sample-popover-id') + (r.f ? ` <span style="font-size:11px;color:var(--text-muted)">· ${esc(r.f.name)}</span>` : ''), (k, r) => r.s.uid || r.s.name || ''),
    Project: () => grain('Project', 'Project', r => r.pr && r.pr.id, (k, r) => link('project-detail', k, r.pr.name || k), (k, r) => r.pr.name || ''),
    Lab:     () => grain('Lab', 'Lab / operator', r => [r.tr.lab || '', r.tr.performedBy || ''].filter(Boolean).join(' · ') || null, (k) => `<span>${esc(k)}</span>`, (k) => k),
  };
  const grainKey = GRAINS[ST.grain] ? ST.grain : 'Formula';
  // The grouping picker lives IN the header of the table it groups ("By
  // [Formula · Batch · …]"), so it reads as part of that card and leaves with it.
  const grainSeg = `<span class="fl-seg-group sm" role="group" aria-label="${flMsg('ui.tpl.group_by', null, "Group by")}">${Object.keys(GRAINS).map(g => `<button type="button" class="fl-seg${grainKey === g ? ' on' : ''}" aria-pressed="${grainKey === g}" onclick="${SET}('grain','${g}')">${grainTitle[g] || g}</button>`).join('')}</span>`;
  const grainHead = `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0"><h2 style="margin:0">${flMsg('ui.tpl.by', null, "By")}</h2>${grainSeg}</div>`;
  const breakdown = GRAINS[grainKey]() || `<div class="card" style="margin-bottom:16px"><div class="card-header" style="gap:8px 12px;flex-wrap:wrap">${grainHead}</div><div class="card-body" style="color:var(--text-muted);font-size:13px">${flMsg('ui.tpl.nothing_to_group', { noun: grainNoun[grainKey] || grainKey }, "Nothing to group by {{noun}}: the reports in scope are not linked to one.")}</div></div>`;

  // ---- Performance by parameter
  const params = t.parameters || [];
  const perfRows = params.map(p => {
    const pname = (p.parameter || p.name || '').trim(); const pid = p.parameterId || '';
    let n = 0, fails = 0, withSpec = 0; const offenders = new Map();
    rows.forEach(r => measOf(r.tr).forEach(m => {
      const hit = (pid && m.parameterId === pid) || (!m.parameterId || !pid ? (m.parameter || '').trim().toLowerCase() === pname.toLowerCase() : false);
      if (!hit) return;
      n++;
      const pf = evalPF ? evalPF(m, r.tr.templateId) : 'no-criteria';
      if (pf !== 'no-criteria') withSpec++;
      if (pf === 'fail') { fails++; const key = r.s ? (r.s.uid || r.s.id) : (r.tr.uid || ''); offenders.set(key, (offenders.get(key) || 0) + 1); }
    }));
    const worst = [...offenders.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, c]) => `${k}${c > 1 ? ` ×${c}` : ''}`).join(', ');
    const rate = withSpec ? Math.round(100 * fails / withSpec) : null;
    return { pname, pid, n, fails, withSpec, rate, worst, spec: p.specRaw || '' };
  });
  const perfSorted = (typeof sortData === 'function') ? sortData(perfRows, P + 'Perf', (r, col) => col === 'rate' ? (r.rate == null ? -1 : r.rate) : r[col]) : perfRows;
  const perfCard = `<div class="card" style="margin-bottom:16px">
    <div class="card-header"><h2>${flMsg('ui.tpl.perf_title', null, "Performance by parameter")}</h2><span style="font-size:11.5px;color:var(--dk-muted, #64748b)">${flMsg('ui.tpl.readings_fails', { readings: totalReadings, fails: totalFails }, "{{readings}} readings · {{fails}} fails")}</span></div>
    <div class="table-wrap"><table id="${ID}-perf-table" class="tmpl-usage-table resizable-cols" data-no-freeze>
      <thead><tr>${th(P + 'Perf', 'pname', flMsg('ui.col.parameter', null, "Parameter"))}${th(P + 'Perf', 'spec', flMsg('ui.col.spec', null, "Spec"))}${th(P + 'Perf', 'n', flMsg('ui.tpl.readings', null, "Readings"), true)}${th(P + 'Perf', 'fails', flMsg('ui.tpl.fails', null, "Fails"), true)}${th(P + 'Perf', 'rate', flMsg('ui.tpl.fail_rate', null, "Fail rate"), true)}${th(P + 'Perf', 'worst', flMsg('ui.tpl.worst_offenders', null, "Worst offenders"))}</tr></thead>
      <tbody>${perfSorted.map(r => `<tr data-row-id="${esc(r.pid || r.pname)}">
        <td data-col="pname"><strong>${typeof paramRefHtml === 'function' ? paramRefHtml(r.pname, r.pid) : esc(r.pname)}</strong></td>
        <td data-col="spec" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px;color:${r.spec ? 'var(--text)' : 'var(--dk-faint, #cbd5e1)'}">${esc(r.spec) || '—'}</td>
        <td data-col="n" style="text-align:right;font-variant-numeric:tabular-nums">${r.n}</td>
        <td data-col="fails" style="text-align:right;font-variant-numeric:tabular-nums;color:${r.fails ? 'var(--dk-red-fg, #dc2626)' : 'var(--dk-faint, #94a3b8)'}">${r.fails || '—'}</td>
        <td data-col="rate" style="text-align:right;font-variant-numeric:tabular-nums">${r.rate == null ? '<span style="color:var(--dk-faint, #94a3b8)" title="' + flMsg('ui.tpl.no_spec', null, "No spec") + '">—</span>' : `<span style="color:${r.rate === 0 ? 'var(--dk-green-fg, #16a34a)' : r.rate < 20 ? 'var(--dk-amber-fg, #d97706)' : 'var(--dk-red-fg, #dc2626)'}">${r.rate}%</span>`}</td>
        <td data-col="worst" style="font-size:12px;color:var(--text-muted)">${esc(r.worst) || '—'}</td>
      </tr>`).join('')}</tbody>
    </table></div></div>`;

  // ---- Completeness (required params missing / under-replicated)
  let complCard = '';
  if (ctx.kind === 'panel' && typeof _resolveCompleteness === 'function') {
    const flagged = [];
    rows.forEach(r => { const c = _resolveCompleteness(r.tr, r.tr.templateId); const miss = (c.missingRequired || []).length, under = (c.underReplicated || []).length; if (miss + under) flagged.push({ r, miss, under, c }); });
    complCard = `<div class="card" style="margin-bottom:16px">
      <div class="card-header"><h2>${flMsg('ui.tpl.completeness', null, "Completeness")}</h2><span style="font-size:11.5px;color:${flagged.length ? 'var(--dk-amber-fg, #d97706)' : 'var(--dk-green-fg, #16a34a)'}">${flagged.length ? flMsg('ui.tpl.incomplete_reports', { n: flagged.length }, "{{n}} incomplete reports") : flMsg('ui.tpl.every_report_complete', null, "every report has full data for this panel")}</span></div>
      ${flagged.length ? `<div class="table-wrap"><table id="${ID}-completeness-table" class="tmpl-usage-table resizable-cols" data-no-freeze>
        <thead><tr>${th(P + 'Completeness', 'report', flMsg('ui.tpl.report', null, "Report"))}${th(P + 'Completeness', 'sample', flMsg('ui.col.sample', null, "Sample"))}${th(P + 'Completeness', 'date', flMsg('ui.col.date', null, "Date"))}${th(P + 'Completeness', 'gaps', flMsg('ui.col.gaps', null, "Gaps"), true)}</tr></thead>
        <tbody>${((typeof sortData === 'function') ? sortData(flagged, P + 'Completeness', (x, col) => col === 'report' ? (x.r.tr.reportName || x.r.tr.uid || '') : col === 'sample' ? ((x.r.s && x.r.s.uid) || '') : col === 'date' ? x.r.date : (x.miss + x.under)) : flagged).map(({ r, miss, under, c }) => `<tr data-row-id="${r.tr.id}">
          <td data-col="report">${link('test-detail', r.tr.id, r.tr.reportName || r.tr.uid)}</td>
          <td data-col="sample">${r.s ? link('sample-detail', r.s.id, r.s.uid || r.s.id, 'data-sample-popover-id') : '—'}</td>
          <td data-col="date" style="font-size:12.5px">${esc(r.date || '—')}</td>
          <td data-col="gaps" style="font-size:12.5px;text-align:right">${miss ? flMsg('ui.tpl.missing_params', { n: miss, params: esc((c.missingRequired || []).slice(0, 3).join(', ')) + (miss > 3 ? '…' : '') }, "{{n}} missing ({{params}})") : ''}${miss && under ? ' · ' : ''}${under ? flMsg('ui.tpl.under_replicated', { n: under }, "{{n}} under-replicated") : ''}</td>
        </tr>`).join('')}</tbody></table></div>` : ''}
    </div>`;
  }

  // ---- Instruments actually used (resolved per measurement)
  let instrCard = '';
  if (typeof _trMeasInstrument === 'function') {
    const counts = new Map();
    rows.forEach(r => measOf(r.tr).forEach(m => { let nm = ''; try { nm = (_trMeasInstrument(m, r.tr) || {}).name || ''; } catch (_) {} if (nm) counts.set(nm, (counts.get(nm) || 0) + 1); }));
    if (counts.size) instrCard = `<div class="card" style="margin-bottom:16px">
      <div class="card-header"><h2>${flMsg('ui.tpl.instruments_used', null, "Instruments used")}</h2><span style="font-size:11.5px;color:var(--dk-muted, #64748b)">${flMsg('ui.tpl.resolved_per_meas', null, "resolved per measurement")}</span></div>
      <div class="card-body" style="display:flex;flex-wrap:wrap;gap:8px">${[...counts.entries()].sort((a, b) => b[1] - a[1]).map(([nm, n]) => `<span class="badge" style="font-size:12px;padding:3px 10px">${esc(nm)} <span style="color:var(--text-muted)">· ${n}</span></span>`).join('')}</div></div>`;
  }

  // ---- The reports themselves
  const sorted = (typeof sortData === 'function')
    ? sortData(rows, P + 'Reports', (r, col) => col === 'report' ? (r.tr.reportName || r.tr.uid || '') : col === 'sample' ? ((r.s && r.s.uid) || '') : col === 'formula' ? ((r.f && r.f.name) || '') : col === 'lab' ? (r.tr.lab || '') : r[col])
    : rows.slice().sort((a, b) => b.date.localeCompare(a.date));
  const reportsCard = `<div class="card" style="margin-bottom:16px">
    <div class="card-header"><h2>${flMsg('ui.tpl.reports_count', { n: tests.length }, "Reports ({{n}})")}</h2>${typeof openInListBtnHtml === 'function' ? openInListBtnHtml('test', tests) : ''}</div>
    <div class="table-wrap"><table id="${ID}-reports-table" class="tmpl-usage-table resizable-cols" data-no-freeze>
      <thead><tr>${th(P + 'Reports', 'report', flMsg('ui.tpl.report', null, "Report"))}${th(P + 'Reports', 'sample', flMsg('ui.col.sample', null, "Sample"))}${th(P + 'Reports', 'formula', flMsg('ui.col.formula', null, "Formula"))}${th(P + 'Reports', 'date', flMsg('ui.col.date', null, "Date"))}${th(P + 'Reports', 'lab', flMsg('ui.col.lab', null, "Lab"))}${th(P + 'Reports', 'readings', flMsg('ui.col.measurements', null, "Measurements"), true)}${th(P + 'Reports', 'fails', flMsg('ui.tpl.fails', null, "Fails"), true)}</tr></thead>
      <tbody>${sorted.slice(0, 50).map(r => `<tr data-row-id="${r.tr.id}">
        <td data-col="report">${link('test-detail', r.tr.id, r.tr.reportName || r.tr.uid)}</td>
        <td data-col="sample">${r.s ? link('sample-detail', r.s.id, r.s.uid || r.s.id, 'data-sample-popover-id') : '<span style="color:var(--text-muted)">—</span>'}</td>
        <td data-col="formula" style="font-size:12.5px">${r.f ? link('formulation-detail', r.f.id, r.f.name || r.f.uid, 'data-formula-popover-id') : '—'}</td>
        <td data-col="date" style="font-size:12.5px">${esc(r.date || '—')}</td>
        <td data-col="lab" style="font-size:12.5px">${esc(r.tr.lab || '—')}</td>
        <td data-col="readings" style="text-align:right;font-variant-numeric:tabular-nums">${r.readings}</td>
        <td data-col="fails" style="text-align:right;font-variant-numeric:tabular-nums;color:${r.fails ? 'var(--dk-red-fg, #dc2626)' : 'var(--dk-faint, #94a3b8)'}">${r.fails || '—'}</td>
      </tr>`).join('')}${tests.length > 50 ? `<tr><td colspan="7" style="text-align:center;color:var(--text-muted);font-size:12px;padding:8px">${flMsg('ui.tpl.showing_recent', { n: tests.length, open: tests.length }, "Showing 50 most recent of {{n}} — use Open {{open}} above for the full list.")}</td></tr>` : ''}</tbody>
    </table></div></div>`;

  // Sections: Breakdown (one grain-switched table) · Performance · Reports —
  // a segmented control, not a second tab row, so it reads as a view switch.
  const section = ['breakdown', 'performance', 'reports'].includes(ST.section) ? ST.section : 'breakdown';
  const seg = [['breakdown', flMsg('ui.tpl.breakdown', null, "Breakdown"), ctx.where], ['performance', ctx.performanceLabel || flMsg('ui.tpl.performance', null, "Performance"), ctx.performanceTip || flMsg('ui.tpl.perf_tip', null, "Per-parameter pass/fail, incomplete reports, instruments used")], ['reports', flMsg('ui.tpl.reports_count', { n: tests.length }, "Reports ({{n}})"), ctx.reportsTip || flMsg('ui.tpl.reports_tip', null, "Every report created from this panel")]]
    .map(([k, lbl, tip]) => `<button type="button" class="fl-seg${section === k ? ' on' : ''}" aria-pressed="${section === k}" onclick="${SET}('section','${k}')" title="${esc(tip)}">${lbl}</button>`).join('');
  // The section switcher is a bare segmented control, NOT a card: it decides
  // what the cards below show, so it sits over them rather than among them.
  // The Breakdown grouping lives in the Breakdown card's own header.
  const controls = `<div style="margin:4px 0 12px"><span class="fl-seg-group" role="group" aria-label="${flMsg('ui.tpl.usage_section', null, "Usage section")}">${seg}</span></div>`;
  const body = section === 'performance' ? (ctx.performanceHtml ? ctx.performanceHtml({ rows, th, link, measOf, openBtn: openLink }) : (perfCard + complCard + instrCard)) : section === 'reports' ? reportsCard : breakdown;
  return kpis + timeCard + controls + body;
}

function _tmplUsageHtml(t, tests) {
  return _usageTabHtml({
    kind: 'panel', record: t, tests, measFilter: null, viewPrefix: 'tmpl', idPrefix: 'tmpl', state: _tmplUsage, setFn: '_tmplUsageSet',
    note: flMsg('ui.tpl.usage_note', null, "Usage counts reports created from this panel. Ad-hoc reports that measure the same parameters are not included."),
    emptyText: flMsg('ui.tpl.usage_empty', null, "No test reports use this panel yet. Pick it when creating a test report and usage appears here: which formulas, batches and samples it was run on, how each parameter performs against its spec, and which reports came in incomplete."),
    where: flMsg('ui.tpl.usage_where', null, "Where this panel was run: by formula, batch, sample, project or lab"),
  });
}

// Under a panel parameter: its Test Method's instrument and status pill, only when the instrument has a problem (out of
// service, retired, calibration failed / overdue / never / due soon; Jun, 30 Nov), so you see which tests it affects.
function _tmplParamInstrumentProblemHtml(p) {
  if (typeof flEquipResolve !== 'function' || typeof flEquipProblemPillHtml !== 'function') return '';
  const pm = p.parameterId ? (db.parameters || []).find(x => x && x.id === p.parameterId)
    : (db.parameters || []).find(x => x && !x.retired && String(x.name || '').trim().toLowerCase() === String(p.parameter || p.name || '').trim().toLowerCase());
  if (!pm || !(pm.equipment || pm.equipmentId)) return '';
  const e = flEquipResolve(pm.equipment, pm.equipmentId);
  const pill = e ? flEquipProblemPillHtml(e) : '';
  if (!pill) return '';
  return `<div style="font-size:11.5px;color:var(--text-muted);margin-top:3px;display:flex;align-items:center;gap:6px;flex-wrap:wrap">${equipmentRefHtml(e.name || pm.equipment, e.id, { withGlyph: false })} ${pill}</div>`;
}
function renderTemplateDetail(id) {
  const t = getTemplate(id);
  if (!t) { navigate('templates'); return; }
  const ps = t.parameters || [];
  const relatedTests = (db.testResults || []).filter(tr => tr.templateId === t.id);
  // Sort newest test first so the related-tests list reads as a recent-activity feed
  relatedTests.sort(flNewestTest);
  // Per-formulation breakdown of usage
  const samplesById = new Map((db.samples || []).map(s => [s.id, s]));
  const formNameById = new Map((db.formulations || []).map(f => [f.id, f.name]));
  const usageByForm = new Map();
  relatedTests.forEach(tr => {
    const s = samplesById.get(tr.sampleId);
    const fid = s?.formulationId || '(unknown)';
    usageByForm.set(fid, (usageByForm.get(fid) || 0) + 1);
  });
  const withSpec = ps.filter(p => p.specRaw || p.acceptanceCriteria).length;
  const requiredCount = ps.filter(p => p.required).length;
  const withMinReps = ps.filter(p => p.minReps && p.minReps > 1).length;

  {
    const _star = (typeof favStarHtml === 'function') ? favStarHtml('template', t.id) + ' ' : '';
    document.getElementById('page-title').innerHTML = _star + esc(t.name || t.uid || '');
  }
  // Lean spine per the topbar convention: Edit · Report · Find by Results stay
  // visible; Duplicate / Copy / Share / Delete force-park into ⋯
  // (data-of="always"), Delete last as the danger action.
  document.getElementById('topbar-actions').innerHTML = `
    ${typeof openReportModal === 'function' ? `<button class="btn btn-secondary btn-sm" data-of="always" onclick="openReportModal('testpanel','${t.id}')" title="${flMsg('ui.tpl.report_title', null, "Generate a panel spec sheet (PDF) with optional AI summary")}"><img class="print-icon" src="icns-svg/actions/report.svg?v=2a4ccf44a0" alt=""> ${flMsg('ui.tpl.report_btn', null, "Report")}</button>` : ''}
    ${typeof openFindByResultsForPanel === 'function' ? `<button class="btn btn-secondary btn-sm" onclick="openFindByResultsForPanel('${t.id}')" title="${flMsg('ui.tpl.find_by_results_title', null, "Find formulas/samples tested with this panel and filter by their results")}"><img class="svg-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt=""> ${flMsg('ui.page.find', null, "Find by Results")}</button>` : ''}
    <button class="btn btn-secondary btn-sm" data-of="always" onclick="duplicateTemplateUI('${t.id}')" title="${flMsg('ui.tpl.clone_title', null, "Clone this panel as a starting point for a related variant")}">${ICON.dup || '⎘'} ${flMsg('ui.tpl.duplicate', null, "Duplicate")}</button>
    <button class="btn btn-secondary btn-sm" data-of="always" data-of-sep="before" onclick="_tmplOpenAnalytics('${t.id}')" title="${flMsg('ui.tpl.open_analytics_title', null, "Open Test Analytics filtered to this panel's reports (coverage, rankings, failures, drift)")}"><img class="svg-icon" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt="" aria-hidden="true"> ${flMsg('ui.tpl.open_analytics_btn', null, "Open in Test Analytics")}</button>
    <button class="btn btn-secondary btn-sm" data-of="always" onclick="_tmplCompareReports('${t.id}')" title="${flMsg('ui.tpl.compare_reports_title', null, "Compare this panel's test reports side by side")}">⇄ ${flMsg('ui.tpl.compare_reports_btn', null, "Compare reports")}</button>
    ${typeof flShareTrioHtml === 'function' ? flShareTrioHtml('template', t.id, flMsg('ui.tpl.entity_name', null, "test panel"), true) : ''}
    <!-- Edit is this library page's main action, blue and last like the lab pages' next step (Jun, 19 Oct). -->
    <button class="btn btn-primary btn-sm" title="${flMsg('ui.tpl.edit_record_title', null, "Edit this record")}" onclick="openTemplateModal('${t.id}')">${ICON.edit} ${flMsg('ui.tpl.edit', null, "Edit")}</button>
    <button class="btn btn-danger btn-sm" data-of="always" onclick="confirmDelete('template','${t.id}','${escJsAttr(t.name)}')">✕ ${flMsg('ui.tpl.delete', null, "Delete")}</button>
  `;

  document.getElementById('content').innerHTML = `
    <div class="breadcrumb">
      <a onclick="navigate('templates')">${flMsg('ui.dash.map.templates.name', null, "Test Panels")}</a>
      <span class="sep">›</span>
      <span>${esc(t.name || t.uid)}</span>
    </div>
    ${typeof flTalkBarHtml === 'function' ? flTalkBarHtml('template', t) : ''}

    <div class="tabs" id="tmpl-tabs">
      <div class="tab${['usage', 'history'].includes(_tmplLastTab) ? '' : ' active'}" onclick="_tmplTab('definition')">${flMsg('ui.tpl.tab_definition', null, "Definition")}</div>
      <div class="tab${_tmplLastTab === 'usage' ? ' active' : ''}" onclick="_tmplTab('usage')">${flMsg('ui.col.usage', null, "Usage")}${flTabCount(relatedTests.length)}</div>
      <div class="tab${_tmplLastTab === 'history' ? ' active' : ''}" onclick="_tmplTab('history')" title="${flMsg('ui.tpl.tab_history_title', null, "Every change: who, when, and what changed")}">${typeof flHistoryTabLabel === 'function' ? flHistoryTabLabel('template', t.id) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.templates.html.template.96e4ac8475", { defaultValue: "History" }) : ('History'))}</div>
    </div>

    <div id="tmpl-pane-definition" ${['usage', 'history'].includes(_tmplLastTab) ? 'style="display:none"' : ''}>
    <!-- Meta -->
    <div class="card" style="margin-bottom:16px">
      <div class="card-body">
        <div class="detail-grid" style="grid-template-columns:repeat(4,1fr)">
          <div class="detail-field"><div class="label">${flMsg('ui.col.id', null, "ID")}</div><div class="value">${uidBadge(t.uid)}</div></div>
          <div class="detail-field"><div class="label">${flMsg('ui.col.parameters', null, "Parameters")}</div><div class="value">${ps.length}</div></div>
          <div class="detail-field"><div class="label">${flMsg('ui.tpl.specs_defined_meta', null, "Specs defined")}</div><div class="value" style="color:${withSpec === ps.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.templates.html.template.b5e8c0194d", { defaultValue: "var(--dk-green-fg, #16a34a)" }) : ('var(--dk-green-fg, #16a34a)')) : withSpec === 0 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.templates.html.template.b3ef50f4b8", { defaultValue: "var(--dk-faint, #94a3b8)" }) : ('var(--dk-faint, #94a3b8)')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.templates.html.template.382b9e815f", { defaultValue: "var(--dk-amber-fg, #d97706)" }) : ('var(--dk-amber-fg, #d97706)'))}">${withSpec} / ${ps.length}</div></div>
          <div class="detail-field"><div class="label">${flMsg('ui.col.used_in', null, "Used In")}</div><div class="value">${relatedTests.length === 1 ? flMsg('ui.tpl.detail_usage_one', { n: relatedTests.length }, "{{n}} test") : flMsg('ui.tpl.detail_usage_many', { n: relatedTests.length }, "{{n}} tests")}</div></div>
          <div class="detail-field" style="grid-column:span 4"><div class="label">${flMsg('ui.col.description', null, "Description")}</div><div class="value">${esc(t.description||'—')}</div></div>
        </div>
        ${typeof renderEntityAuditFooterHtml === 'function' ? renderEntityAuditFooterHtml('template', t.id, { historyJs: "_tmplTab('history')" }) : ''}
      </div>
    </div>

    <!-- Parameters (read-only) -->
    <div class="card" style="margin-bottom:16px">
      <div class="card-header">
        <h2>${flMsg('ui.tpl.parameters_count', { n: ps.length }, "Parameters ({{n}})")}</h2>
        <span style="font-size:11.5px;color:var(--dk-muted, #64748b)">${flMsg('ui.tpl.required_count', { n: requiredCount }, "{{n}} required")}${withMinReps ? ` · ${flMsg('ui.tpl.with_replicate_min', { n: withMinReps }, "{{n}} with replicate minimum")}` : ''}</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>${flMsg('ui.col.parameter', null, "Parameter")}</th>
              <th>${flMsg('ui.col.type', null, "Type")}</th>
              <th>${flMsg('ui.col.default_unit', null, "Default Unit")}</th>
              <th>${flMsg('ui.col.default_method', null, "Default Method")}</th>
              <th title="${flMsg('ui.tpl.spec_inherited_title', null, "Acceptance spec inherited by every measurement of this parameter")}">${flMsg('ui.col.spec', null, "Spec")}</th>
              <th title="${flMsg('ui.tpl.required_title', null, "Marked required; tests missing this parameter are flagged Incomplete")}">${flMsg('ui.tpl.required', null, "Required")}</th>
              <th title="${flMsg('ui.tpl.min_reps_title', null, "Minimum replicates expected per measurement")}">${flMsg('ui.tpl.min_reps', null, "Min reps")}</th>
              <th>${flMsg('ui.col.notes', null, "Notes")}</th>
            </tr>
          </thead>
          <tbody>
            ${ps.length ? ps.map((p, i) => {
              const type = p.type || (p.valueType === 'Categorical' ? 'categorical' : 'scalar');
              const typeBadge = flMeasTypePill(type);   // shared colours (14b)
              return `<tr>
                <td style="color:var(--text-muted)">${i + 1}</td>
                <td><strong>${typeof paramRefHtml === 'function' ? paramRefHtml(p.parameter || p.name || '', p.parameterId) : esc(p.parameter || p.name || '')}</strong>${_tmplParamInstrumentProblemHtml(p)}</td>
                <td>${typeBadge}</td>
                <td>${esc(p.unit || '—')}</td>
                <td style="font-size:12.5px">${esc(p.method || '—')}</td>
                <td style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px;color:${p.specRaw || p.acceptanceCriteria ? 'var(--text)' : 'var(--dk-faint, #cbd5e1)'}">${esc(p.specRaw || '') || '—'}</td>
                <td style="text-align:center">${p.required ? '<span style="color:var(--dk-red-fg, #dc2626);font-weight:600" title="' + flMsg('ui.tpl.required', null, "Required") + '">●</span>' : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'}</td>
                <td style="text-align:center;font-variant-numeric:tabular-nums">${(p.minReps && p.minReps > 1) ? p.minReps : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'}</td>
                <td style="font-size:12px;color:var(--text-muted);white-space:pre-line">${esc(p.notes || '')}</td>
              </tr>`;
            }).join('') : '<tr class="empty-row"><td colspan="9">' + flMsg('ui.tpl.no_params_defined', null, "No parameters defined yet. Use Edit to add some.") + '</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>

    ${typeof instrumentsCardHtml === 'function' ? instrumentsCardHtml(t.instruments) : ''}

    ${typeof flRunConditionsCardHtml === 'function' ? flRunConditionsCardHtml(t.conditions, `<div style="font-size:12.5px;color:var(--text-muted);margin-bottom:12px">${flMsg('ui.tpl.run_cond_intro', null, "Conditions that belong to the whole run (the storage arm a stability pull came from, the ambient conditions on the day), entered once per report and stamped onto every measurement.")}</div>`) : ''}

    ${typeof attachSectionHtml === 'function' ? attachSectionHtml('template', t.id) : ''}

    ${typeof renderNotebookHtml === 'function' ? renderNotebookHtml('template', t.id) : ''}
    </div>

    <div id="tmpl-pane-usage" ${_tmplLastTab === 'usage' ? '' : 'style="display:none"'}>
      ${_tmplUsageHtml(t, relatedTests)}
    </div>
    <div id="tmpl-pane-history" ${_tmplLastTab === 'history' ? '' : 'style="display:none"'}>
      ${typeof flHistoryPanelHtml === 'function' ? flHistoryPanelHtml('template', t.id, { hostId: 'tmpl-history' }) : ''}
    </div>
  `;

  // Populate attachments list async (IDB). Same pattern as other
  // detail pages. Test panels commonly carry external standards
  // documents (ASTM/ISO PDFs), method validation reports, and
  // reference instrument photos — natural fit for attachments.
  if (typeof attachRenderInto === 'function') {
    requestAnimationFrame(() => {
      attachRenderInto(`attach-list-${t.id}`, 'template', t.id);
    });
  }
  // Usage tables: persisted column widths + drag handles (applyColConfig).
  requestAnimationFrame(_tmplWireUsageTables);
}

let _tmplParams = [];

// Preloaded common values for the datalist autocompletes. Reference
// material for lab teams who don't want to type from scratch. Merged
// with db-derived values at modal-open time so once a team has used a
// param/unit/method in any panel or measurement, it surfaces here too.
const _TMPL_COMMON_PARAMS = [
  'pH', 'Viscosity', 'Density', 'Hardness', 'Tensile Strength',
  'Yield Strength', 'Elongation', 'Color', 'Gloss (60°)', 'Opacity (contrast ratio)',
  'Adhesion', 'Drying time (touch)', 'Tinting strength', 'Coverage',
  'Scrub resistance', 'Flexibility (mandrel)', 'Particle size',
  'Molecular weight', 'Solids content', 'Moisture content',
];
const _TMPL_COMMON_UNITS = [
  'g', 'kg', 'mg', 'mL', 'L', '%', 'mol/L', 'ppm',
  'mPa·s', 'cP', 'KU', 'GU', 'cycles', 'm²/L', 'cm', 'mm', 'μm', 'nm',
  'MPa', 'GPa', 'N', '°C', '°F', 'min', 's', 'gsm', 'wt%',
];
const _TMPL_COMMON_METHODS = [
  'ASTM D2196', 'ASTM D412', 'ASTM D3359', 'ASTM D3363', 'ASTM D1640',
  'ASTM D523', 'ASTM D2244', 'ASTM D3424',
  'ISO 2811-2', 'ISO 22196', 'ISO 6504',
  'Visual inspection', 'Lab method A', 'In-house SOP',
];

// Union of preloaded common values + everything already used in the db.
// Returns { parameters, units, methods } sorted alphabetically, deduped.
function _tmplDatalistValues() {
  const params = new Set(_TMPL_COMMON_PARAMS);
  const units  = new Set(_TMPL_COMMON_UNITS);
  const methods = new Set(_TMPL_COMMON_METHODS);
  (db.templates || []).forEach(t => (t.parameters || []).forEach(p => {
    if (p.parameter) params.add(p.parameter);
    if (p.unit)      units.add(p.unit);
    if (p.method)    methods.add(p.method);
  }));
  (db.testResults || []).forEach(t => (t.measurements || []).forEach(m => {
    if (m.parameter) params.add(m.parameter);
    if (m.unit)      units.add(m.unit);
    if (m.method)    methods.add(m.method);
  }));
  const sortAlpha = arr => [...arr].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  return { parameters: sortAlpha(params), units: sortAlpha(units), methods: sortAlpha(methods) };
}

function _tmplDatalistsHtml() {
  const { parameters, units, methods } = _tmplDatalistValues();
  // Library-backed suggestions list the canonical Test Methods first (so
  // picking one links the row + auto-fills), then any other names already
  // used in the db. The label hints which entries are standardized methods.
  const libNames = new Set();
  const libOpts = (db.parameters || []).filter(p => !p.retired)
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    .map(p => { libNames.add((p.name || '').toLowerCase()); return `<option value="${esc(p.name)}">${flMsg('ui.tpl.test_method_label', null, "Test Method")} · ${esc(p.defaultUnit || p.type || '')}</option>`; }).join('');
  const otherOpts = parameters.filter(n => !libNames.has(n.toLowerCase())).map(p => `<option value="${esc(p)}">`).join('');
  return `
    <datalist id="tmpl-paramlib-suggestions" data-fl-order="source">${libOpts}${otherOpts}</datalist>
    <datalist id="tmpl-param-suggestions">${parameters.map(p => `<option value="${esc(p)}">`).join('')}</datalist>
    <datalist id="tmpl-unit-suggestions" data-fl-order="source">${units.map(u => `<option value="${esc(u)}">`).join('')}</datalist>
    <datalist id="tmpl-method-suggestions">${methods.map(m => `<option value="${esc(m)}">`).join('')}</datalist>
  `;
}

// When a panel parameter's name matches a Test Method in the library
// (case-insensitive, non-retired), link the row to that method by id and
// auto-fill type / unit / method / spec — but only into cells the user
// left blank, so it never clobbers something already typed. A non-matching
// name clears the link, keeping free-text fully supported.
function tmplPickParameterLib(inputEl) {
  const tr = inputEl.closest('tr');
  if (!tr) return;
  const name = (inputEl.value || '').trim().toLowerCase();
  const match = name ? (db.parameters || []).find(p => !p.retired && (p.name || '').trim().toLowerCase() === name) : null;
  // A link to a method in Trash survives while the name still matches it (35x).
  const kept = (!match && inputEl.dataset.paramId && typeof _trMethodById === 'function') ? _trMethodById(inputEl.dataset.paramId) : null;
  if (kept && (kept.name || '').trim().toLowerCase() === name) return;
  if (!match) {
    inputEl.dataset.paramId = '';
    inputEl.style.borderLeft = '';
    inputEl.closest('td')?.classList.remove('tm-linked');
    inputEl.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.templates.attr.title.c3486f0b2e", { defaultValue: "Type a name. If it matches a Test Method, its unit / method / spec auto-fill and the row links to that method." }) : ('Type a name. If it matches a Test Method, its unit / method / spec auto-fill and the row links to that method.'));
    _tmplSyncScaleSelect(tr);
    return;
  }
  inputEl.dataset.paramId = match.id;
  inputEl.style.borderLeft = '3px solid var(--primary)';
  inputEl.closest('td')?.classList.add('tm-linked');   // 🔗 before the name (26k; the blue edge alone read as decoration)
  inputEl.title = flMsg('ui.tpl.linked_method_pre', null, "🔗 Linked to Test Method") + ' ' + (match.uid || match.name);
  const setIfBlank = (sel, val) => { const el = tr.querySelector(sel); if (el && !el.value.trim() && val) el.value = val; };
  const typeSel = tr.querySelector('.tm-type');
  if (typeSel && match.type) { typeSel.value = match.type; if (typeof tmplUpdateSpecPlaceholder === 'function') tmplUpdateSpecPlaceholder(typeSel); }
  setIfBlank('.tm-unit', match.defaultUnit);
  setIfBlank('.tm-method', match.defaultMethod);
  const specStr = match.specRaw || (typeof _formatSpec === 'function' ? _formatSpec(match.acceptanceCriteria, match.type || 'scalar') : '');
  setIfBlank('.tm-spec', specStr);
  _tmplSyncScaleSelect(tr);
}

// Resolve the parameterId to persist on a saved panel row. Order:
//   1. an explicitly-picked id that still exists in the library, or is in
//      Trash (35x: saving used to mint a same-name duplicate, and restoring
//      the original then left two)
//   2. an existing non-retired library entry whose name matches (case-insensitive)
//   3. mint a new library entry from this row's snapshot (keeps the registry complete)
// Returns '' only if there's no name (shouldn't happen — caller guards).
function _tmplResolveParameterId(pickedId, out) {
  if (!Array.isArray(db.parameters)) db.parameters = [];
  if (pickedId && (db.parameters.some(p => p.id === pickedId)
    || (typeof flTrashEntryFor === 'function' && flTrashEntryFor('parameter', pickedId)))) return pickedId;
  const name = (out.parameter || '').trim();
  if (!name) return '';
  const lc = name.toLowerCase();
  const existing = db.parameters.find(p => !p.retired && (p.name || '').trim().toLowerCase() === lc);
  if (existing) {
    // Teach the library what it can't hold a choice about. Not the unit or method (Jun, 2026-10-18):
    // an empty default there may be on purpose ("pH has no unit"), and a panel row's "g" refilled it.
    const patch = {};
    // Not the spec (14q): it stays on the panel row, which is judged first. On
    // the shared method it judged every other panel's readings that set none.
    if (existing.type === 'ordinal' && !existing.scaleKey && out.scaleKey) patch.scaleKey = out.scaleKey;
    if (Object.keys(patch).length && typeof updateParameter === 'function') updateParameter(existing.id, patch);
    return existing.id;
  }
  if (typeof createParameter !== 'function') return '';
  const created = createParameter({
    name, type: out.type || 'scalar', scaleKey: out.scaleKey || '',
    defaultUnit: out.unit || '', defaultMethod: out.method || '',
    specRaw: '', acceptanceCriteria: null,   // the panel row keeps its spec (14q)
  });
  return created ? created.id : '';
}

// Set true by a "Save anyway?" confirm so the next save pass skips the
// spec-change-impact gate. Reset on modal open + after a successful save.
let _tmplForceSave = false;

// "How this table works" box on the panel editor: open until the viewer
// collapses it once, then it stays collapsed (per browser; build 32o). The
// comment on the box always promised this, but it was hard-coded open.
const _TMPL_HELP_LS = 'formlab_tmpl_help_closed';
function _tmplHelpOpen() {
  try { return localStorage.getItem(_TMPL_HELP_LS) !== '1'; } catch (_) { return true; }
}
function _tmplHelpRemember(open) {
  try { if (open) localStorage.removeItem(_TMPL_HELP_LS); else localStorage.setItem(_TMPL_HELP_LS, '1'); } catch (_) {}
}

// Industry on a panel (Jun 12-13: "how do you change Industry"): before 39h only an example import set it.
// Suggestions = the example panels' industries + any already in use, A–Z.
const _TMPL_INDUSTRIES = ['Paints & Coatings', 'Inks & Printing', 'Adhesives & Sealants', 'Polymers & Plastics', 'Cosmetics & Personal Care', 'Cleaning Products', 'Pharma', 'Food & Beverage', 'Lubricants & Fuels', 'Cementitious & Construction', 'Crop Protection'];
function _tmplIndustryOptions() {
  const used = (db.templates || []).map(t => (typeof t.industry === 'string' ? t.industry.trim() : '')).filter(Boolean);
  return [...new Set([..._TMPL_INDUSTRIES, ...used])].sort((a, b) => a.localeCompare(b));
}
function openTemplateModal(id) {
  _tmplForceSave = false;
  const tmpl = id ? getTemplate(id) : null;
  _tmplParams = tmpl?.parameters?.length
    ? JSON.parse(JSON.stringify(tmpl.parameters))
    : [{ parameter: '', type: 'scalar', valueType: 'Numerical', unit: '', method: '', notes: '', specRaw: '' }];

  showModal(`${tmpl ? flMsg('ui.tpl.edit', null, "Edit") : flMsg('ui.tpl.new', null, "New")} ${flMsg('ui.tpl.title_singular', null, "Test Panel")}`, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.templates.dialog.modal.5a6a50f637", { defaultValue: "{{p0}} <div class=\"form-grid\"> {{p1}} <div class=\"form-group span-2\"> <label>{{p2}}</label> <input id=\"tm-name\" value=\"{{p3}}\" placeholder=\"e.g. Polymer Release Testing\" required /> </div> <div class=\"form-group\"> <label>{{p4}}</label> <input id=\"tm-desc\" value=\"{{p5}}\" placeholder=\"{{p6}}\" /> </div> <div class=\"form-group\"> <label>{{p7}} <span style=\"color:var(--text-muted);font-weight:400\">{{p8}}</span></label> <input id=\"tm-industry\" value=\"{{p9}}\" placeholder=\"e.g. Paints & Coatings\" list=\"tm-industry-suggestions\" /> <datalist id=\"tm-industry-suggestions\">{{p10}}</datalist> </div> </div> <hr class=\"section-divider\" /> <div style=\"display:flex;align-items:center;justify-content:space-between;margin-bottom:10px\"> <span class=\"section-title\">{{p11}}</span> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"tmplAddParamRow()\">{{p12}}</button> </div> <!-- Inline help banner — short field-by-field guidance plus the most common spec-syntax patterns. Dismissable; once closed it stays closed in this browser (_tmplHelpOpen). The intent is to onboard a new user without making power users sit through it forever. --> <details class=\"tmpl-help\" {{p13}} ontoggle=\"_tmplHelpRemember(this.open)\" style=\"background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:10px;padding:10px 12px;margin-bottom:10px;font-size:12px;line-height:1.55;color:var(--dk-blue-fg, #1e3a8a)\"> <summary style=\"cursor:pointer;font-weight:600;color:var(--dk-blue-fg, #1e40af);letter-spacing:0.02em;text-transform:uppercase;font-size:11px\">{{p14}} <span style=\"font-weight:400;color:var(--dk-muted, #64748b);text-transform:none;letter-spacing:0\">{{p15}}</span></summary> <div style=\"display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px 18px;margin-top:8px\"> <div>{{p16}}</div> <div>{{p17}}</div> <div>{{p18}}</div> <div>{{p19}}</div> </div> <div style=\"margin-top:8px;padding-top:6px;border-top:1px dashed var(--dk-blue-line, #bfdbfe)\"> <strong>{{p20}}</strong>: <code style=\"background:var(--dk-surface, #fff);padding:1px 5px;border-radius:3px;font-size:11px\">85..105</code> {{p21}} <code style=\"background:var(--dk-surface, #fff);padding:1px 5px;border-radius:3px;font-size:11px\">&gt;=8</code> {{p22}} <code style=\"background:var(--dk-surface, #fff);padding:1px 5px;border-radius:3px;font-size:11px\">&lt;=10</code> {{p23}} <code style=\"background:var(--dk-surface, #fff);padding:1px 5px;border-radius:3px;font-size:11px\">=7</code> {{p24}} <code style=\"background:var(--dk-surface, #fff);padding:1px 5px;border-radius:3px;font-size:11px\">=pass</code> {{p25}} <code style=\"background:var(--dk-surface, #fff);padding:1px 5px;border-radius:3px;font-size:11px\">&gt;=HB</code> {{p26}} </div> </details> {{p27}} <div style=\"overflow-x:auto\"> <table style=\"width:100%;border-collapse:collapse;font-size:13px\"> <thead> <tr style=\"background:var(--dk-subtle, #f8fafc)\"> <th style=\"text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:18%\">{{p28}}</th> <th style=\"text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:16%\">{{p29}}</th> <th style=\"text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:9%\">{{p30}}</th> <th style=\"text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:12%\">{{p31}}</th> <th style=\"text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:14%\" title=\"{{p32}}\">{{p33}}</th> <th style=\"text-align:center;padding:6px 4px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:60px\" title=\"{{p34}}\">{{p35}}</th> <th style=\"text-align:center;padding:6px 4px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:60px\" title=\"{{p36}}\">{{p37}}</th> <th style=\"text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted)\">{{p38}}</th> <th style=\"width:32px;border-bottom:2px solid var(--border)\"></th> </tr> </thead> <tbody id=\"tmpl-param-body\"> {{p39}} </tbody> </table> </div> <div id=\"tmpl-param-warning\" style=\"color:var(--danger);font-size:12px;margin-top:6px;display:none\">{{p40}}</div> {{p41}} <hr class=\"section-divider\" /> {{p42}}", p0: _tmplDatalistsHtml(), p1: uidFieldHtml('TMPL', db.templates, tmpl?.uid, { compact: true }), p2: flMsg('ui.tpl.panel_name_required', null, "Panel Name *"), p3: esc(tmpl?.name||''), p4: flMsg('ui.col.description', null, "Description"), p5: esc(tmpl?.description||''), p6: flMsg('ui.tpl.desc_placeholder', null, "Brief description of what this panel covers"), p7: flMsg('ui.col.industry', null, "Industry"), p8: flMsg('ui.tpl.optional', null, "(optional)"), p9: esc(tmpl?.industry||''), p10: _tmplIndustryOptions().map(x => `<option value="${esc(x)}"></option>`).join(''), p11: flMsg('ui.col.parameters', null, "Parameters"), p12: flMsg('ui.tpl.add_parameter', null, "+ Add Parameter"), p13: _tmplHelpOpen() ? 'open' : '', p14: flMsg('ui.tpl.help_how_title', null, "How this table works"), p15: flMsg('ui.tpl.help_toggle_hint', null, "— click to show or hide"), p16: flMsg('ui.tpl.help_param', null, "<strong>Parameter</strong> — what's being measured (start typing for suggestions)."), p17: flMsg('ui.tpl.help_type', null, "<strong>Type</strong> — Number, Ranked scale (grades such as HB or 4B), Text (pass / fail, a word), Curve (readings over time), Distribution."), p18: flMsg('ui.tpl.help_unit_method', null, "<strong>Default Unit / Method</strong> — pre-filled when a test uses this panel; user can still override per-measurement."), p19: flMsg('ui.tpl.help_spec', null, "<strong>Spec</strong> — acceptance range. Tests inherit this and auto-pass-fail. Edit once, propagates everywhere."), p20: flMsg('ui.tpl.help_spec_syntax', null, "Spec syntax"), p21: flMsg('ui.tpl.syntax_range', null, "range ·"), p22: flMsg('ui.tpl.syntax_min_only', null, "min only ·"), p23: flMsg('ui.tpl.syntax_max_only', null, "max only ·"), p24: flMsg('ui.tpl.syntax_exact_target', null, "exact target ·"), p25: flMsg('ui.tpl.syntax_categorical', null, "categorical ·"), p26: flMsg('ui.tpl.help_syntax_tail', null, "ordinal · blank = no spec."), p27: id && typeof scBorrowerNoteHtml === 'function' ? scBorrowerNoteHtml('panel', id) : '', p28: flMsg('ui.col.parameter', null, "Parameter"), p29: flMsg('ui.col.type', null, "Type"), p30: flMsg('ui.col.default_unit', null, "Default Unit"), p31: flMsg('ui.col.default_method', null, "Default Method"), p32: flMsg('ui.tpl.spec_col_title', null, "Acceptance spec applied to every test using this panel (per-measurement override still possible)"), p33: flMsg('ui.col.spec', null, "Spec"), p34: flMsg('ui.tpl.req_col_title', null, "Required; tests using this panel get flagged as Incomplete if this parameter has no value"), p35: flMsg('ui.tpl.req_col', null, "Req"), p36: flMsg('ui.tpl.minreps_col_title', null, "Minimum replicates expected. If a test enters fewer measurements of this parameter, it's flagged as Incomplete. Blank or 1 = no replicate check."), p37: flMsg('ui.tpl.min_reps', null, "Min reps"), p38: flMsg('ui.col.notes', null, "Notes"), p39: _tmplParams.map((row, i) => tmplParamRowHtml(row, i)).join(''), p40: flMsg('ui.tpl.at_least_one_param', null, "At least one parameter is required."), p41: typeof instrumentsEditorHtml === 'function' ? instrumentsEditorHtml(tmpl?.instruments || [], 'tmpl-instruments-rows') : '', p42: typeof flCondEditorHtml === 'function' ? flFoldHtml('tmpl-cond-fold', flMsg('ui.tpl.run_cond_fold_title', null, "Run conditions (whole panel)"), flMsg('ui.tpl.run_cond_fold_hint', null, "Storage arm, ambient conditions on the day…"), !!(tmpl?.conditions || []).length,
      flCondEditorHtml('tmpl-cond-body', tmpl?.conditions, '' + flMsg('ui.tpl.run_cond_intro', null, "Conditions that belong to the whole run (the storage arm a stability pull came from, the ambient conditions on the day), entered once per report and stamped onto every measurement.") + ' <span style="cursor:help;border-bottom:1px dotted currentColor" data-tip="' + flMsg('ui.tpl.declared_once_tip', null, "Declared once for the whole panel. Method-specific settings stay on the Test Method.") + '">' + flMsg('ui.tpl.panel_or_method', null, "Panel or method?") + '</span>')) : '' }) : (`
    ${_tmplDatalistsHtml()}
    <div class="form-grid">
      ${uidFieldHtml('TMPL', db.templates, tmpl?.uid, { compact: true })}
      <div class="form-group span-2">
        <label>${flMsg('ui.tpl.panel_name_required', null, "Panel Name *")}</label>
        <input id="tm-name" value="${esc(tmpl?.name||'')}" placeholder="e.g. Polymer Release Testing" required />
      </div>
      <div class="form-group">
        <label>${flMsg('ui.col.description', null, "Description")}</label>
        <input id="tm-desc" value="${esc(tmpl?.description||'')}" placeholder="${flMsg('ui.tpl.desc_placeholder', null, "Brief description of what this panel covers")}" />
      </div>
      <div class="form-group">
        <label>${flMsg('ui.col.industry', null, "Industry")} <span style="color:var(--text-muted);font-weight:400">${flMsg('ui.tpl.optional', null, "(optional)")}</span></label>
        <input id="tm-industry" value="${esc(tmpl?.industry||'')}" placeholder="e.g. Paints & Coatings" list="tm-industry-suggestions" />
        <datalist id="tm-industry-suggestions">${_tmplIndustryOptions().map(x => `<option value="${esc(x)}"></option>`).join('')}</datalist>
      </div>
    </div>

    <hr class="section-divider" />
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
      <span class="section-title">${flMsg('ui.col.parameters', null, "Parameters")}</span>
      <button type="button" class="btn btn-secondary btn-sm" onclick="tmplAddParamRow()">${flMsg('ui.tpl.add_parameter', null, "+ Add Parameter")}</button>
    </div>

    <!-- Inline help banner — short field-by-field guidance plus the
         most common spec-syntax patterns. Dismissable; once closed it
         stays closed in this browser (_tmplHelpOpen). The intent is to onboard a new
         user without making power users sit through it forever. -->
    <details class="tmpl-help" ${_tmplHelpOpen() ? 'open' : ''} ontoggle="_tmplHelpRemember(this.open)" style="background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:10px;padding:10px 12px;margin-bottom:10px;font-size:12px;line-height:1.55;color:var(--dk-blue-fg, #1e3a8a)">
      <summary style="cursor:pointer;font-weight:600;color:var(--dk-blue-fg, #1e40af);letter-spacing:0.02em;text-transform:uppercase;font-size:11px">${flMsg('ui.tpl.help_how_title', null, "How this table works")} <span style="font-weight:400;color:var(--dk-muted, #64748b);text-transform:none;letter-spacing:0">${flMsg('ui.tpl.help_toggle_hint', null, "— click to show or hide")}</span></summary>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px 18px;margin-top:8px">
        <div>${flMsg('ui.tpl.help_param', null, "<strong>Parameter</strong> — what's being measured (start typing for suggestions).")}</div>
        <div>${flMsg('ui.tpl.help_type', null, "<strong>Type</strong> — Number, Ranked scale (grades such as HB or 4B), Text (pass / fail, a word), Curve (readings over time), Distribution.")}</div>
        <div>${flMsg('ui.tpl.help_unit_method', null, "<strong>Default Unit / Method</strong> — pre-filled when a test uses this panel; user can still override per-measurement.")}</div>
        <div>${flMsg('ui.tpl.help_spec', null, "<strong>Spec</strong> — acceptance range. Tests inherit this and auto-pass-fail. Edit once, propagates everywhere.")}</div>
      </div>
      <div style="margin-top:8px;padding-top:6px;border-top:1px dashed var(--dk-blue-line, #bfdbfe)">
        <strong>${flMsg('ui.tpl.help_spec_syntax', null, "Spec syntax")}</strong>:
        <code style="background:var(--dk-surface, #fff);padding:1px 5px;border-radius:3px;font-size:11px">85..105</code> ${flMsg('ui.tpl.syntax_range', null, "range ·")}
        <code style="background:var(--dk-surface, #fff);padding:1px 5px;border-radius:3px;font-size:11px">&gt;=8</code> ${flMsg('ui.tpl.syntax_min_only', null, "min only ·")}
        <code style="background:var(--dk-surface, #fff);padding:1px 5px;border-radius:3px;font-size:11px">&lt;=10</code> ${flMsg('ui.tpl.syntax_max_only', null, "max only ·")}
        <code style="background:var(--dk-surface, #fff);padding:1px 5px;border-radius:3px;font-size:11px">=7</code> ${flMsg('ui.tpl.syntax_exact_target', null, "exact target ·")}
        <code style="background:var(--dk-surface, #fff);padding:1px 5px;border-radius:3px;font-size:11px">=pass</code> ${flMsg('ui.tpl.syntax_categorical', null, "categorical ·")}
        <code style="background:var(--dk-surface, #fff);padding:1px 5px;border-radius:3px;font-size:11px">&gt;=HB</code> ${flMsg('ui.tpl.help_syntax_tail', null, "ordinal · blank = no spec.")}
      </div>
    </details>
    ${id && typeof scBorrowerNoteHtml === 'function' ? scBorrowerNoteHtml('panel', id) : ''}
    <div style="overflow-x:auto">
      <table style="width:100%;border-collapse:collapse;font-size:13px">
        <thead>
          <tr style="background:var(--dk-subtle, #f8fafc)">
            <th style="text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:18%">${flMsg('ui.col.parameter', null, "Parameter")}</th>
            <th style="text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:16%">${flMsg('ui.col.type', null, "Type")}</th>
            <th style="text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:9%">${flMsg('ui.col.default_unit', null, "Default Unit")}</th>
            <th style="text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:12%">${flMsg('ui.col.default_method', null, "Default Method")}</th>
            <th style="text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:14%" title="${flMsg('ui.tpl.spec_col_title', null, "Acceptance spec applied to every test using this panel (per-measurement override still possible)")}">${flMsg('ui.col.spec', null, "Spec")}</th>
            <th style="text-align:center;padding:6px 4px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:60px" title="${flMsg('ui.tpl.req_col_title', null, "Required; tests using this panel get flagged as Incomplete if this parameter has no value")}">${flMsg('ui.tpl.req_col', null, "Req")}</th>
            <th style="text-align:center;padding:6px 4px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);width:60px" title="${flMsg('ui.tpl.minreps_col_title', null, "Minimum replicates expected. If a test enters fewer measurements of this parameter, it's flagged as Incomplete. Blank or 1 = no replicate check.")}">${flMsg('ui.tpl.min_reps', null, "Min reps")}</th>
            <th style="text-align:left;padding:6px 8px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted)">${flMsg('ui.col.notes', null, "Notes")}</th>
            <th style="width:32px;border-bottom:2px solid var(--border)"></th>
          </tr>
        </thead>
        <tbody id="tmpl-param-body">
          ${_tmplParams.map((row, i) => tmplParamRowHtml(row, i)).join('')}
        </tbody>
      </table>
    </div>
    <div id="tmpl-param-warning" style="color:var(--danger);font-size:12px;margin-top:6px;display:none">${flMsg('ui.tpl.at_least_one_param', null, "At least one parameter is required.")}</div>

    ${typeof instrumentsEditorHtml === 'function' ? instrumentsEditorHtml(tmpl?.instruments || [], 'tmpl-instruments-rows') : ''}

    <hr class="section-divider" />
    ${typeof flCondEditorHtml === 'function' ? flFoldHtml('tmpl-cond-fold', flMsg('ui.tpl.run_cond_fold_title', null, "Run conditions (whole panel)"), flMsg('ui.tpl.run_cond_fold_hint', null, "Storage arm, ambient conditions on the day…"), !!(tmpl?.conditions || []).length,
      flCondEditorHtml('tmpl-cond-body', tmpl?.conditions, '' + flMsg('ui.tpl.run_cond_intro', null, "Conditions that belong to the whole run (the storage arm a stability pull came from, the ambient conditions on the day), entered once per report and stamped onto every measurement.") + ' <span style="cursor:help;border-bottom:1px dotted currentColor" data-tip="' + flMsg('ui.tpl.declared_once_tip', null, "Declared once for the whole panel. Method-specific settings stay on the Test Method.") + '">' + flMsg('ui.tpl.panel_or_method', null, "Panel or method?") + '</span>')) : ''}
  `)), () => {
    const name = v('tm-name').trim();
    if (!name) { flRefuse(flMsg('ui.tpl.panel_name_required_toast', null, "Panel name is required."), 'tm-name'); return false; }
    const uid = v('modal-uid').trim();
    const uidErr = validateUid(uid, tmpl?.id);
    if (uidErr) { flRefuse(uidErr, 'modal-uid'); return false; }

    const rows = document.querySelectorAll('#tmpl-param-body tr');
    const parameters = [];
    rows.forEach(tr => {
      const param = tr.querySelector('.tm-param')?.value?.trim();
      if (!param) return;
      const type = tr.querySelector('.tm-type')?.value || 'scalar';
      // Derive legacy valueType for code paths that still read it.
      const valueType = type === 'categorical' ? 'Categorical' : 'Numerical';
      // Parse the spec input into structured acceptanceCriteria. Empty
      // = no spec defined for this param. Invalid syntax → null; we
      // store the raw text so the editor round-trips, but downstream
      // pass/fail eval simply sees no spec.
      const specRaw = tr.querySelector('.tm-spec')?.value?.trim() || '';
      const scaleKey = type === 'ordinal' ? _tmplRowScaleKey(tr) : '';
      const acceptanceCriteria = specRaw
        ? (typeof _parseSpec === 'function' ? _parseSpec(specRaw, type, _tmplScaleValues(scaleKey)) : null)
        : null;
      const required = !!tr.querySelector('.tm-required')?.checked;
      const minRepsRaw = tr.querySelector('.tm-minreps')?.value || '';
      const minReps = minRepsRaw && Number.isFinite(+minRepsRaw) && +minRepsRaw > 1
        ? Math.floor(+minRepsRaw)
        : null;
      const out = {
        parameter: param,
        type,
        valueType,
        unit:   tr.querySelector('.tm-unit')?.value?.trim()   || '',
        method: tr.querySelector('.tm-method')?.value?.trim() || '',
        notes:  tr.querySelector('.tm-notes')?.value?.trim()  || '',
      };
      if (scaleKey)           out.scaleKey = scaleKey;
      if (specRaw)            out.specRaw = specRaw;
      if (acceptanceCriteria) out.acceptanceCriteria = acceptanceCriteria;
      // Persist completeness fields only when set — keep older templates'
      // schema clean (absence = not required, no replicate check).
      if (required) out.required = true;
      if (minReps)  out.minReps  = minReps;
      // Link this row to the shared Test Methods library. The hidden
      // data-param-id (set when the user picked a library entry) wins;
      // otherwise find-or-create by name so the library stays the complete
      // registry and renaming never detaches history. The inline snapshot
      // fields above are kept regardless — the library is the default
      // source, not the record of truth for a saved panel.
      const pickedId = tr.querySelector('.tm-param')?.dataset.paramId || '';
      const pid = _tmplResolveParameterId(pickedId, out);
      if (pid) out.parameterId = pid;
      parameters.push(out);
    });

    if (parameters.length === 0) {
      document.getElementById('tmpl-param-warning').style.display = '';
      return false;
    }
    document.getElementById('tmpl-param-warning').style.display = 'none';

    // Phase D — cascade warning. When EDITING an existing template,
    // compare each param's old vs new specRaw. For each spec that
    // changed, count how many existing measurements would inherit
    // the new value (i.e. don't have their own per-measurement
    // acceptanceCriteria override). Surface to the user before saving
    // so they understand the blast radius of a template-level edit.
    if (tmpl) {
      const oldParams = tmpl.parameters || [];
      const changes = [];
      parameters.forEach(p => {
        const old = oldParams.find(o => (o.parameter || o.name) === p.parameter);
        if (!old) return;
        const oldRaw = old.specRaw || '';
        const newRaw = p.specRaw || '';
        if (oldRaw === newRaw) return;
        // Count inheriting measurements (no own acceptanceCriteria)
        // across all tests that reference this template.
        let n = 0;
        (db.testResults || []).forEach(t => {
          if (t.templateId !== tmpl.id) return;
          (t.measurements || []).forEach(m => {
            if ((m.parameter || '') !== p.parameter) return;
            if (m.acceptanceCriteria) return;  // override, won't be affected
            n++;
          });
        });
        if (n > 0) changes.push({ param: p.parameter, oldRaw: oldRaw || flMsg('ui.tpl.none_paren', null, "(none)"), newRaw: newRaw || flMsg('ui.tpl.none_paren', null, "(none)"), count: n });
      });
      if (changes.length > 0 && !_tmplForceSave) {
        const lines = changes.map(c => `  • ${esc(c.param)}:  ${esc(c.oldRaw)}  <span class="fl-ar fl-ar-e"></span>  ${esc(c.newRaw)}  (${c.count === 1 ? flMsg('ui.tpl.inheriting_one', { n: c.count }, '{{n}} existing measurement inherits') : flMsg('ui.tpl.inheriting_many', { n: c.count }, '{{n}} existing measurements inherit')})`).join('\n');
        const msg = flMsg('ui.tpl.spec_change_msg', { n: changes.length, lines: lines }, "Panel spec changes will affect {{n}} parameters:\n\n{{lines}}\n\nMeasurements inheriting from the panel will see the new spec immediately (pass/fail status may change). Measurements with their own override are unaffected.");
        confirmDataAction({ title: flMsg('ui.tpl.apply_spec_changes', null, "Apply spec changes?"), message: msg, confirmLabel: flMsg('ui.tpl.save_changes', null, "Save changes"), danger: true, onConfirm: () => { _tmplForceSave = true; submitModal(); } });
        return false;
      }
    }

    const instruments = (typeof readInstrumentsFromContainer === 'function')
      ? readInstrumentsFromContainer('tmpl-instruments-rows') : [];
    const conditions = (typeof _pmReadConditions === 'function') ? _pmReadConditions('tmpl-cond-body') : [];
    const data = { uid, name, description: v('tm-desc'), industry: (v('tm-industry') || '').trim(), parameters, instruments, conditions };
    if (tmpl) updateTemplate(tmpl.id, data); else flCreatedToast(createTemplate(data));
    _tmplForceSave = false;
    // If editing from the detail page, redraw it in place; otherwise the list.
    if (currentView === 'template-detail' && tmpl) renderTemplateDetail(tmpl.id);
    else renderTemplates();
  }, true);
  // New panel: start in Name (the ID is already suggested).
  if (!tmpl) document.getElementById('tm-name')?.focus();
}

// Ranked scale rows (Jun, 3 Dec: "in Test Panel, how to add a scale"): a scale picker under Type. A row linked to a
// Test Method that has a scale uses that one (shown, locked); otherwise the row's pick (row.scaleKey) is saved, a new
// method minted from the row gets it, and the row's spec is read against it (before 26l a panel row's ">=HB" was parsed
// with no scale, so it judged nothing). Custom scales are made on the Test Method form.
// Custom scales are registered by the test report editor (_trSyncCustomScales); the panel editor asks for them too
// (dogfooding 3 Dec: a linked Soot method showed "Pick a scale…" and saved no criteria until a report had been opened).
function _tmplSyncScales() { if (typeof _trSyncCustomScales === 'function') { try { _trSyncCustomScales(); } catch (_) {} } }
function _tmplMethodScaleKey(pid) {
  _tmplSyncScales();
  const m = pid && (db.parameters || []).find(p => p.id === pid);
  if (!m || m.type !== 'ordinal' || typeof TEST_ORDINAL_SCALES === 'undefined') return '';
  if (m.scaleKey && TEST_ORDINAL_SCALES[m.scaleKey]) return m.scaleKey;
  // A method with its own grades but no scale key reads on those grades (as _trRowScaleKey does).
  return (!m.scaleKey && TEST_ORDINAL_SCALES['custom:' + m.id]) ? 'custom:' + m.id : '';
}
function _tmplScaleValues(key) {
  _tmplSyncScales();
  return (key && typeof TEST_ORDINAL_SCALES !== 'undefined' && TEST_ORDINAL_SCALES[key]) ? TEST_ORDINAL_SCALES[key].values : null;
}
function _tmplScaleOptionsHtml(sel) {
  if (typeof TEST_ORDINAL_SCALES === 'undefined') return '';
  return '<option value="">' + flMsg('ui.tpl.pick_scale', null, "Pick a scale…") + '</option>'
    + Object.entries(TEST_ORDINAL_SCALES).filter(([k]) => !k.startsWith('custom:') || k === sel)
      .map(([k, sc]) => `<option value="${esc(k)}"${k === sel ? ' selected' : ''}>${esc(sc.label)}</option>`).join('');
}
// The row's scale: its linked method's when that has one, else the picker's.
function _tmplRowScaleKey(tr) {
  const pid = tr?.querySelector('.tm-param')?.dataset.paramId || '';
  return _tmplMethodScaleKey(pid) || tr?.querySelector('.tm-scale')?.value || '';
}
function _tmplSpecPlaceholderFor(type, scaleKey) {
  if (type === 'ordinal') {
    const v = _tmplScaleValues(scaleKey);
    return v && v.length ? '>=' + v[Math.floor(v.length / 2)] : flMsg('ui.tpl.pick_scale_then_grade', null, "pick a scale, then >=grade");
  }
  return {
    scalar:       '85..105 · >=8 · <=9.5 · =7',
    categorical:  '=pass',
    time_series:  'final value: >=4 · 85..105',
    distribution: 'D50 10..20 · D90 <=30',
  }[type] || '85..105';
}
// Lock the picker to the linked method's scale, or free it for the row's own pick.
function _tmplSyncScaleSelect(tr) {
  const sel = tr?.querySelector('.tm-scale');
  if (!sel) return;
  const type = tr.querySelector('.tm-type')?.value || 'scalar';
  const mk = _tmplMethodScaleKey(tr.querySelector('.tm-param')?.dataset.paramId || '');
  if (mk) { sel.innerHTML = _tmplScaleOptionsHtml(mk); sel.value = mk; }
  sel.disabled = !!mk;
  sel.title = mk ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.templates.attr.title.9fca3caeba", { defaultValue: "Set on the linked Test Method" }) : ('Set on the linked Test Method')) : '';
  sel.style.display = type === 'ordinal' ? '' : 'none';
  const spec = tr.querySelector('.tm-spec');
  if (spec) spec.placeholder = _tmplSpecPlaceholderFor(type, _tmplRowScaleKey(tr));
}
function tmplScaleChanged(sel) {
  const tr = sel.closest('tr');
  _tmplSyncScaleSelect(tr);
  const spec = tr?.querySelector('.tm-spec');
  if (spec && spec.value.trim()) tmplValidateSpec(spec);
}

function tmplParamRowHtml(row, i) {
  // Resolve the row's specific type. New templates store `type`
  // (scalar/ordinal/categorical/time_series/distribution). Legacy
  // templates only have `valueType` (Numerical/Categorical) — coerce
  // by mapping Categorical→categorical, Numerical→scalar.
  const type = row.type || (row.valueType === 'Categorical' ? 'categorical' : 'scalar');
  // Build the spec input text: use specRaw if stored, otherwise format
  // from any stored acceptanceCriteria so editing existing templates
  // shows the same value the user originally entered.
  let specStr = row.specRaw || '';
  if (!specStr && row.acceptanceCriteria && typeof _formatSpec === 'function') {
    specStr = _formatSpec(row.acceptanceCriteria, type);
  }
  // Spec placeholder/helptext varies by type — gives the user a hint
  // about the syntax expected for the parameter they just picked.
  const methodScale = _tmplMethodScaleKey(row.parameterId);
  const scaleKey = methodScale || (type === 'ordinal' && row.scaleKey) || '';
  const specPlaceholder = _tmplSpecPlaceholderFor(type, scaleKey);
  // Shared input style — bigger padding + slightly larger font than the
  // pre-polish version (5px / 13px → 7px / 13.5px) so each cell breathes
  // and matches the form-grid inputs in the top half of the modal.
  // All cell controls share one box so heights stay uniform across the row:
  // border-box + a fixed 34px height makes the <select> and text <input>s
  // line up exactly. The notes <textarea> reuses the base (not the fixed
  // height) with min-height:34px so it sits at the same resting height but
  // can still grow.
  // vertical-align:top keeps every control aligned to the cell top — a
  // <textarea>'s baseline sits ~2px above an <input>'s, so leaving them on
  // the default `baseline` makes the Notes box ride high. Pin all to `top`.
  const baseStyle  = 'width:100%;box-sizing:border-box;vertical-align:top;padding:6px 9px;border:1px solid var(--border);border-radius:5px;font-size:13.5px';
  const inputStyle = baseStyle + ';height:34px';
  const monoStyle  = inputStyle + ';font-family:ui-monospace,SFMono-Regular,Menlo,monospace';
  const notesStyle = baseStyle + ';min-height:34px;line-height:1.45;resize:vertical;font-family:inherit';
  return `<tr style="border-bottom:1px solid var(--border);vertical-align:top" data-tmpl-row="${i}">
    <td class="tm-param-cell${row.parameterId ? ' tm-linked' : ''}" style="padding:6px 5px"><input class="tm-param" list="tmpl-paramlib-suggestions" value="${esc(row.parameter||'')}" data-param-id="${esc(row.parameterId||'')}" onchange="tmplPickParameterLib(this)" placeholder="e.g. Viscosity" title="${row.parameterId ? flMsg('ui.tpl.linked_method_in_lib', null, '🔗 Linked to a Test Method in the library') : flMsg('ui.tpl.type_a_name_title', null, 'Type a name. If it matches a Test Method, its unit / method / spec auto-fill and the row links to that method.')}" style="${inputStyle}${row.parameterId ? ';border-left:3px solid var(--primary)' : ''}" /></td>
    <td style="padding:6px 5px">
      <select class="tm-type" onchange="tmplUpdateSpecPlaceholder(this)" data-tip="${esc(flMeasTypeHint(type))}" style="${inputStyle}">
        <option value="scalar"       ${type==='scalar'?'selected':''}>${flMsg('ui.tpl.type_number', null, "Number")}</option>
        <option value="ordinal"      ${type==='ordinal'?'selected':''}>${flMsg('ui.tpl.type_ranked_scale', null, "Ranked scale")}</option>
        <option value="categorical"  ${type==='categorical'?'selected':''}>${flMsg('ui.tpl.type_text', null, "Text")}</option>
        <option value="time_series"  ${type==='time_series'?'selected':''}>${flMsg('ui.tpl.type_curve', null, "Curve")}</option>
        <option value="distribution" ${type==='distribution'?'selected':''}>${flMsg('ui.tpl.type_distribution', null, "Distribution")}</option>
      </select>
      <select class="tm-scale" aria-label="${flMsg('ui.tpl.grading_scale', null, "Grading scale")}" onchange="tmplScaleChanged(this)"${methodScale ? ' disabled title="' + flMsg('ui.tpl.set_on_linked_method', null, 'Set on the linked Test Method') + '"' : ''} style="${inputStyle};margin-top:4px${type === 'ordinal' ? '' : ';display:none'}">${_tmplScaleOptionsHtml(scaleKey)}</select>
    </td>
    <td style="padding:6px 5px"><input class="tm-unit" list="tmpl-unit-suggestions" value="${esc(row.unit||'')}" placeholder="${flMsg('ui.tpl.unit_placeholder', null, "unit")}" style="${inputStyle}" /></td>
    <td style="padding:6px 5px"><input class="tm-method" list="tmpl-method-suggestions" value="${esc(row.method||'')}" placeholder="e.g. ASTM D2196" style="${inputStyle}" /></td>
    <td style="padding:6px 5px"><input class="tm-spec" value="${esc(specStr)}" placeholder="${specPlaceholder}" title="${flMsg('ui.tpl.spec_syntax_short', null, "Spec syntax — scalar: 85..105 / >=8.0 / <=9.5 / =7. Categorical: =pass. Ordinal: >=HB. Blank = no spec.")}" onblur="tmplValidateSpec(this)" style="${monoStyle}" /></td>
    <td style="padding:6px 4px;text-align:center"><input type="checkbox" class="tm-required" ${row.required ? 'checked' : ''} title="${flMsg('ui.tpl.required_check_title', null, "Mark this parameter as REQUIRED. Tests that don't supply a value get flagged as Incomplete in pass/fail rollups.")}" style="width:16px;height:16px;cursor:pointer" /></td>
    <td style="padding:6px 4px;text-align:center"><input type="number" class="tm-minreps" value="${row.minReps != null ? Number(row.minReps) : ''}" min="1" step="1" placeholder="1" title="${flMsg('ui.tpl.minreps_title', null, "Minimum number of replicate measurements expected. Tests with fewer get flagged as Incomplete. Blank or 1 = no replicate check.")}" style="${inputStyle};text-align:center;padding-left:4px;padding-right:4px" /></td>
    <td style="padding:6px 5px"><textarea class="tm-notes" rows="1" placeholder="${flMsg('ui.tpl.notes_placeholder', null, "Free-text…")}" style="${notesStyle}">${esc(row.notes||'')}</textarea></td>
    <td style="padding:6px 3px;text-align:center;vertical-align:top"><button type="button" onclick="tmplRemoveParamRow(this)" title="${flMsg('ui.tpl.remove_param', null, "Remove this parameter")}" style="background:none;border:none;cursor:pointer;color:var(--danger);font-size:17px;padding:6px 4px;border-radius:4px" onmouseover="this.style.background='var(--dk-red-bg2, #fee2e2)'" onmouseout="this.style.background='none'"><span class="fl-cross" aria-hidden="true"></span></button></td>
  </tr>`;
}

// Re-set the spec input's placeholder when the user changes the type,
// so the syntax hint stays accurate.
function tmplUpdateSpecPlaceholder(typeSelectEl) {
  if (typeof flMeasTypeHint === 'function') typeSelectEl.dataset.tip = flMeasTypeHint(typeSelectEl.value);   // 14r
  const tr = typeSelectEl.closest('tr');
  if (!tr) return;
  _tmplSyncScaleSelect(tr);
}

// On blur, parse the spec input via _parseSpec to validate the syntax.
// Empty (= no spec defined) is valid. Invalid → red border + tooltip.
function tmplValidateSpec(inputEl) {
  const tr = inputEl.closest('tr');
  const type = tr?.querySelector('.tm-type')?.value || 'scalar';
  const raw = inputEl.value.trim();
  if (!raw) {
    inputEl.style.borderColor = 'var(--border)';
    inputEl.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.templates.attr.title.0457ea4e71", { defaultValue: "Spec syntax — scalar: 85..105 / >=8.0 / <=9.5 / =7. Categorical: =pass. Ordinal: >=HB. Time series: a range for the final value. Distribution: D50 10..20 / D90 <=30 (no name = D50). Blank = no spec." }) : ('Spec syntax — scalar: 85..105 / >=8.0 / <=9.5 / =7. Categorical: =pass. Ordinal: >=HB. Time series: a range for the final value. Distribution: D50 10..20 / D90 <=30 (no name = D50). Blank = no spec.'));
    return;
  }
  // _parseSpec is defined in testing.js. Both scripts load globally so
  // it's available here.
  const scale = type === 'ordinal' ? _tmplScaleValues(_tmplRowScaleKey(tr)) : null;
  if (type === 'ordinal' && !scale) {
    inputEl.style.borderColor = '#dc2626';
    inputEl.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.templates.attr.title.dcc6ed688d", { defaultValue: "Pick a grading scale first." }) : ('Pick a grading scale first.'));
    return;
  }
  const parsed = (typeof _parseSpec === 'function') ? _parseSpec(raw, type, scale) : null;
  if (parsed) {
    inputEl.style.borderColor = '#16a34a';
    inputEl.title = flMsg('ui.tpl.valid_spec', null, "Valid spec:") + ' ' + JSON.stringify(parsed);
  } else {
    inputEl.style.borderColor = '#dc2626';
    inputEl.title = flMsg('ui.tpl.invalid_spec', { type: type }, "Invalid spec syntax for type \"{{type}}\". Try: 85..105 (range), >=8 (min only), <=10 (max only), =7 (target). Categorical: =pass.");
  }
}

function tmplAddParamRow() {
  const tbody = document.getElementById('tmpl-param-body');
  const tr = document.createElement('tr');
  tr.style.borderBottom = '1px solid var(--border)';
  tr.innerHTML = tmplParamRowHtml({ parameter:'', type:'scalar', valueType:'Numerical', unit:'', method:'', notes:'', specRaw:'' }, tbody.children.length);
  tbody.appendChild(tr);
}

function tmplRemoveParamRow(btn) {
  const tbody = document.getElementById('tmpl-param-body');
  if (tbody.children.length > 1) btn.closest('tr').remove();
}

// ============================================================
// TEMPLATE EXAMPLES PICKER — "Examples"
// ============================================================
// Lets the user browse a curated catalog of example test panels by
// industry, preview the parameters, and import the ones they want
// into their own library. Source is data/test-panel-examples.json,
// fetched lazily on first open and cached for the session.
//
// Critically: the modal is loud about "these are EXAMPLES, not
// authoritative specifications." Each imported panel is marked
// description-wise so users don't accidentally treat a starting-
// point spec as a release-grade spec.

let _tmplExamplesCache = null;          // { _meta, industries, panels }
let _tmplExamplesSelectedKeys = new Set();
let _tmplExamplesPreviewKey = null;
let _tmplExamplesIndustryFilter = null; // null = all
let _tmplExamplesHideInLib = false;

async function _loadTemplateExamples() {
  if (_tmplExamplesCache) return _tmplExamplesCache;
  try {
    const res = await fetch('data/test-panel-examples.json', { cache: 'reload' });
    if (!res.ok) throw new Error('fetch failed: ' + res.status);
    _tmplExamplesCache = await res.json();
    return _tmplExamplesCache;
  } catch (e) {
    console.error('Failed to load example test panels', e);
    return null;
  }
}

async function openTemplateExamplesPicker() {
  _tmplExamplesSelectedKeys = new Set();
  _tmplExamplesPreviewKey = null;
  _tmplExamplesIndustryFilter = null;
  _tmplExamplesHideInLib = false;
  if (typeof flExResetSession === 'function') flExResetSession();
  // Show a loading modal first so the click is responsive — replace
  // the body once the fetch completes.
  showModal(flMsg('ui.tpl.ex_title', null, "⊞ Example test panels"), `<div style="padding:40px;text-align:center;color:var(--dk-muted, #64748b)">${flMsg('ui.tpl.ex_loading', null, "Loading examples…")}</div>`, () => _importSelectedTemplateExamples(), /*wide*/ true, null, flMsg('ui.tpl.ex_import_btn', null, "⇣ Import selected"));
  const data = await _loadTemplateExamples();
  const modalBody = document.querySelector('.modal-body');
  if (!modalBody) return; // modal closed while loading
  if (!data) {
    modalBody.innerHTML = `<div style="padding:40px;text-align:center;color:var(--dk-red-fg, #b91c1c)">${flMsg('ui.tpl.ex_load_error', null, "Couldn't load examples. Check the browser console for details.")}</div>`;
    return;
  }
  modalBody.innerHTML = _renderTemplateExamplesPickerBody(data);
  _tmplExamplesSyncImport();
}
// Import waits for a tick, whichever way the ticks changed.
function _tmplExamplesSyncImport() {
  const btn = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
  if (btn) btn.disabled = !_tmplExamplesSelectedKeys.size;
}

// Industry filter + "hide in library", in pill order then A–Z (build 32r).
function _tmplExamplesFilterList(data) {
  let list = data.panels || [];
  if (_tmplExamplesIndustryFilter) list = list.filter(p => p.industry === _tmplExamplesIndustryFilter);
  if (_tmplExamplesHideInLib) { const idx = flExLibIndex(db.templates); list = list.filter(p => !flExInLib(p, idx)); }
  return flExSort(list, data.industries, p => p.industry);
}

function _tmplExampleRowHtml(p, idx) {
  const checked = _tmplExamplesSelectedKeys.has(p.key);
  const isPreview = _tmplExamplesPreviewKey === p.key;
  const inLib = flExInLib(p, idx);
  const safe = escJsAttr(p.key);
  return `<div class="tmpl-ex-row${isPreview ? ' preview' : ''}${inLib ? ' fl-ex-row-inlib' : ''}" data-key="${esc(p.key)}" onclick="_tmplExamplesPreview('${safe}')" style="display:flex;gap:10px;padding:10px 12px;cursor:pointer;border-radius:6px;border:1px solid ${isPreview ? '#bfdbfe' : 'transparent'};background:${isPreview ? 'var(--dk-blue-bg, #eff6ff)' : (checked ? 'var(--dk-amber-bg, #fffbeb)' : 'transparent')};margin-bottom:4px">
      <input type="checkbox" ${checked ? 'checked' : ''} onclick="event.stopPropagation();_tmplExamplesToggle('${safe}')" style="margin-top:2px;width:14px;height:14px;cursor:pointer" />
      <div style="flex:1;min-width:0">
        <div style="font-size:13px;font-weight:600;color:var(--dk-text, #0f172a);line-height:1.3">${esc(p.name)}${inLib ? flExInLibBadgeHtml() : ''}</div>
        <div style="font-size:11.5px;color:var(--dk-muted, #64748b);line-height:1.4;margin-top:2px">${esc(p.description || '')}</div>
        <div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:3px;line-height:1.4">${esc(p.industry)} ·&nbsp;${flMsg('ui.tpl.ex_parameters', { n: p.parameters?.length || 0 }, '{{n}} parameters')}${p.methodSource ? ` ·&nbsp;<i>${esc(p.methodSource)}</i>` : ''}</div>
      </div>
    </div>`;
}

function _tmplExamplesSetHideInLib(on) {
  _tmplExamplesHideInLib = !!on;
  // Hidden rows must not be imported unseen: hiding un-ticks them (32w).
  if (on && _tmplExamplesCache) { const idx = flExLibIndex(db.templates); (_tmplExamplesCache.panels || []).forEach(x => { if (flExInLib(x, idx)) _tmplExamplesSelectedKeys.delete(x.key); }); }
  _tmplExamplesPreviewKey = null;
  const body = document.querySelector('.modal-body');
  if (body && _tmplExamplesCache) body.innerHTML = _renderTemplateExamplesPickerBody(_tmplExamplesCache);
  _tmplExamplesSyncImport();
}

function _renderTemplateExamplesPickerBody(data) {
  const panels = _tmplExamplesFilterList(data);
  const selCount = _tmplExamplesSelectedKeys.size;
  // Industry pills
  const pills = [
    { key: null, label: `${flMsg('ui.tpl.ex_all', null, "All")} (${data.panels.length})` },
    ...data.industries.map(ind => ({
      key: ind,
      label: `${ind} (${data.panels.filter(p => p.industry === ind).length})`,
    })),
  ].map(p => {
    const on = (_tmplExamplesIndustryFilter || null) === (p.key || null);
    const safe = p.key ? escJsAttr(p.key) : '';
    return `<button class="ing-filter-chip${on ? ' on' : ''}" onclick="_tmplExamplesSetIndustry(${p.key ? `'${safe}'` : 'null'})">${esc(p.label)}</button>`;
  }).join('');

  // Panel list (left column): grouped by industry in the All view.
  const _libIdx = flExLibIndex(db.templates);
  const listItems = flExListHtml(panels, !_tmplExamplesIndustryFilter, p => p.industry, p => _tmplExampleRowHtml(p, _libIdx));
  const _nInLib = (data.panels || []).filter(p => flExInLib(p, _libIdx)).length;

  // Preview (right column)
  const previewPanel = panels.find(p => p.key === _tmplExamplesPreviewKey) || panels[0];
  if (previewPanel && !_tmplExamplesPreviewKey) _tmplExamplesPreviewKey = previewPanel.key;
  const previewHtml = previewPanel ? _renderTemplateExamplePreview(previewPanel) :
    `<div style="padding:30px;text-align:center;color:var(--dk-faint, #94a3b8);font-size:12.5px">${flMsg('ui.tpl.ex_no_panels_industry', null, "No panels in this industry.")}</div>`;

  return `
    <!-- Loud disclaimer up top — sets expectations before any browsing happens -->
    <div style="padding:10px 14px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:8px;margin-bottom:14px;font-size:12px;color:var(--dk-amber-fg, #78350f);line-height:1.5">
      <strong><span class="fl-warn" aria-hidden="true"></span> ${flMsg('ui.tpl.ex_disclaimer_head', null, "These are example starting points, not authoritative specifications.")}</strong>
      ${flMsg('ui.tpl.ex_disclaimer_body', null, "Method references are provided so you can verify against the current edition of each standard. Spec ranges shown are typical for the listed application class; <strong>your own product spec is your responsibility</strong>. Always verify every parameter, unit, method, and acceptance range before using these in any QA or release decision.")}
    </div>

    <!-- Industry filter pills -->
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;align-items:center">${pills}${_nInLib ? `<span style="margin-left:auto">${flExLibToggleHtml(_nInLib, _tmplExamplesHideInLib, '_tmplExamplesSetHideInLib')}</span>` : ''}</div>

    <!-- Two-column layout: list | preview. Both columns scroll independently.
         The fixed height (not max-height) on the grid plus min-height:0 on
         each column is the magic combo that makes grid items respect
         overflow — without it, items default to min-height:auto and grow
         to fit content, turning the modal body into the only scroll
         container. -->
    <div style="display:grid;grid-template-columns:minmax(280px,1fr) minmax(360px,1.4fr);gap:14px;height:60vh;min-height:300px">
      <div id="tmpl-ex-list" style="overflow-y:auto;min-height:0;border:1px solid var(--border);border-radius:8px;padding:6px;background:var(--dk-subtle, #fafbff)">
        ${listItems || `<div style="padding:20px;text-align:center;color:var(--dk-faint, #94a3b8)">${flMsg('ui.tpl.ex_no_panels_industry', null, "No panels in this industry.")}</div>`}
      </div>
      <div id="tmpl-ex-preview" style="overflow-y:auto;min-height:0;border:1px solid var(--border);border-radius:8px;padding:14px;background:var(--dk-surface, #fff)">
        ${previewHtml}
      </div>
    </div>

    <!-- Selection summary -->
    <div style="margin-top:12px;padding:8px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px;font-size:12px;color:var(--dk-text-3, #475569);display:flex;align-items:center;gap:10px">
      <strong id="tmpl-ex-selcount" style="color:${selCount ? 'var(--dk-sky-fg, #0369a1)' : 'var(--dk-faint, #94a3b8)'}">${selCount}</strong>
      <span id="tmpl-ex-selword">${selCount === 1 ? flMsg('ui.tpl.ex_sel_one', null, 'panel selected for import.') : flMsg('ui.tpl.ex_sel_many', null, 'panels selected for import.')}</span>
      <span style="margin-left:auto;color:var(--dk-faint, #94a3b8);font-size:11px">${flMsg('ui.tpl.ex_tagged_hint', null, "Imports are tagged as \"Example\" in the description so you can re-find them.")}</span>
    </div>
  `;
}

function _renderTemplateExamplePreview(panel) {
  if (!panel) return '';
  const rows = (panel.parameters || []).map(p => `
    <tr>
      <td style="padding:5px 8px;font-size:12px">${esc(p.parameter)}</td>
      <td style="padding:5px 8px;font-size:12px;color:var(--dk-muted, #64748b)">${esc(p.unit || '—')}</td>
      <td style="padding:5px 8px;font-size:12px;color:var(--dk-muted, #64748b);font-family:ui-monospace,SFMono-Regular,Menlo,monospace">${esc(flSpecDisplay(p.specRaw).replace(/^= (?!-?[\d.])/, '').replace(/\s*\|\s*/g, ' or ') || '—')}</td>
      <td style="padding:5px 8px;font-size:11px;color:var(--dk-faint, #94a3b8);font-style:italic">${esc(p.method || '')}</td>
    </tr>`).join('');
  return `
    <div style="margin-bottom:10px">
      <div style="font-size:14px;font-weight:600;color:var(--dk-text, #0f172a)">${esc(panel.name)}${flExInLib(panel, flExLibIndex(db.templates)) ? flExInLibBadgeHtml() : ''}</div>
      <div style="font-size:11.5px;color:var(--dk-muted, #64748b);margin-top:3px">${esc(panel.description || '')}</div>
      ${panel.methodSource ? `<div style="font-size:11px;color:var(--dk-faint, #94a3b8);font-style:italic;margin-top:4px">${esc(panel.methodSource)}</div>` : ''}
    </div>
    <table style="width:100%;border-collapse:collapse">
      <thead><tr style="background:var(--dk-subtle, #f8fafc)">
        <th style="padding:5px 8px;text-align:left;font-size:11px;color:var(--dk-text-3, #475569);font-weight:400">${flMsg('ui.col.parameter', null, "Parameter")}</th>
        <th style="padding:5px 8px;text-align:left;font-size:11px;color:var(--dk-text-3, #475569);font-weight:400">${flMsg('ui.col.unit', null, "Unit")}</th>
        <th style="padding:5px 8px;text-align:left;font-size:11px;color:var(--dk-text-3, #475569);font-weight:400">${flMsg('ui.tpl.typical_spec', null, "Typical spec")}</th>
        <th style="padding:5px 8px;text-align:left;font-size:11px;color:var(--dk-text-3, #475569);font-weight:400">${flMsg('ui.col.method', null, "Method")}</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div style="margin-top:10px;padding:6px 10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:11px;color:var(--dk-amber-fg, #78350f)">
      ${flMsg('ui.tpl.ex_spec_footer', null, "\"Typical spec\" values are <strong>not</strong> your product's spec — they're application-class starting points. Verify and adjust after import.")}
    </div>`;
}

function _tmplExamplesSetIndustry(industry) {
  _tmplExamplesIndustryFilter = industry || null;
  // Reset preview to first panel of new filter
  _tmplExamplesPreviewKey = null;
  const body = document.querySelector('.modal-body');
  if (body && _tmplExamplesCache) body.innerHTML = _renderTemplateExamplesPickerBody(_tmplExamplesCache);
}

function _tmplExamplesPreview(key) {
  _tmplExamplesPreviewKey = key;
  // Surgical update: refresh just the preview pane + the row-highlight
  // class in the left list. Avoids re-rendering the whole modal body
  // (which would reset the left list's scroll position — the user just
  // scrolled down to find this row, snapping back to top would be rude).
  if (!_tmplExamplesCache) return;
  const panels = _tmplExamplesFilterList(_tmplExamplesCache);
  const preview = panels.find(p => p.key === key);
  const previewEl = document.getElementById('tmpl-ex-preview');
  if (previewEl && preview) {
    previewEl.innerHTML = _renderTemplateExamplePreview(preview);
    previewEl.scrollTop = 0; // new panel <span class="fl-ar fl-ar-e"></span> start from the top
  }
  // Update row backgrounds + border to reflect the new preview selection.
  document.querySelectorAll('.tmpl-ex-row').forEach(row => {
    const rowKey = row.getAttribute('data-key');
    const isPreview = rowKey === key;
    const isSelected = _tmplExamplesSelectedKeys.has(rowKey);
    row.style.background = isPreview ? 'var(--dk-blue-bg, #eff6ff)' : (isSelected ? 'var(--dk-amber-bg, #fffbeb)' : 'transparent');
    row.style.borderColor = isPreview ? 'var(--dk-blue-line, #bfdbfe)' : 'transparent';
  });
}

function _tmplExamplesToggle(key) {
  if (_tmplExamplesSelectedKeys.has(key)) _tmplExamplesSelectedKeys.delete(key);
  else _tmplExamplesSelectedKeys.add(key);
  const ex = (_tmplExamplesCache?.panels || []).find(p => p.key === key);
  flExWarnIfInLib(ex, flExLibIndex(db.templates), _tmplExamplesSelectedKeys.has(key));
  // Surgical update: just refresh row backgrounds (selected rows show
  // amber tint) + the selection summary bar at the bottom. No re-render
  // of the body so scroll positions persist.
  document.querySelectorAll('.tmpl-ex-row').forEach(row => {
    const rowKey = row.getAttribute('data-key');
    const isPreview = _tmplExamplesPreviewKey === rowKey;
    const isSelected = _tmplExamplesSelectedKeys.has(rowKey);
    row.style.background = isPreview ? 'var(--dk-blue-bg, #eff6ff)' : (isSelected ? 'var(--dk-amber-bg, #fffbeb)' : 'transparent');
    // Sync the row checkbox UI in case the toggle was driven by a row click
    // (a future enhancement) rather than a direct checkbox click.
    const cb = row.querySelector('input[type="checkbox"]');
    if (cb) cb.checked = isSelected;
  });
  _tmplExamplesSyncImport();
  const sel = document.getElementById('tmpl-ex-selcount');
  if (sel) {
    const n = _tmplExamplesSelectedKeys.size;
    sel.textContent = String(n);
    sel.style.color = n ? 'var(--dk-sky-fg, #0369a1)' : 'var(--dk-faint, #94a3b8)';
    const lbl = document.getElementById('tmpl-ex-selword');
    if (lbl) lbl.textContent = n === 1 ? flMsg('ui.tpl.ex_sel_one', null, 'panel selected for import.') : flMsg('ui.tpl.ex_sel_many', null, 'panels selected for import.');
  }
}

function _importSelectedTemplateExamples() {
  if (!_tmplExamplesCache || !_tmplExamplesSelectedKeys.size) {
    flRefuse(flMsg('ui.tpl.ex_tick_one', null, "Tick at least one panel to import."));
    return false; // keep modal open
  }
  const picks = _tmplExamplesCache.panels.filter(p => _tmplExamplesSelectedKeys.has(p.key));
  let imported = 0;
  // Track how many Test Method library records the import populated, to
  // surface in the toast — the cross-entity bookkeeping is the whole
  // point of routing each panel row through _tmplResolveParameterId.
  let methodsCreated = 0;
  let methodsLinked = 0;
  picks.forEach(panel => {
    const parameters = (panel.parameters || []).map(p => {
      const type = p.type || (p.valueType === 'Categorical' ? 'categorical' : 'scalar');
      const valueType = type === 'categorical' ? 'Categorical' : 'Numerical';
      const specRaw = p.specRaw || '';
      // A ranked row names its scale; its spec (">= 4B") only resolves against
      // that scale's grades, so parsing with none dropped the criteria.
      const scaleKey = (type === 'ordinal' && p.scaleKey && typeof TEST_ORDINAL_SCALES !== 'undefined' && TEST_ORDINAL_SCALES[p.scaleKey]) ? p.scaleKey : '';
      const acceptanceCriteria = specRaw && typeof _parseSpec === 'function'
        ? _parseSpec(specRaw, type, scaleKey ? TEST_ORDINAL_SCALES[scaleKey].values : null)
        : null;
      const out = {
        name: p.parameter,
        parameter: p.parameter,
        type,
        ...(scaleKey ? { scaleKey } : {}),
        valueType,
        unit: p.unit || '',
        method: p.method || '',
        notes: p.notes || '',
      };
      if (specRaw) out.specRaw = specRaw;
      if (acceptanceCriteria) out.acceptanceCriteria = acceptanceCriteria;
      // Find-or-create the Test Method library record for this row, so
      // (a) the imported panel row carries a stable parameterId pointing
      // at a real method, and (b) the Test Methods library is auto-
      // populated by panel imports — share the SAME method record across
      // every panel that references it (e.g. Gloss 60° once, used by 4
      // panels). _tmplResolveParameterId already implements the right
      // find-or-create-or-patch logic; we just have to call it here.
      if (Array.isArray(db.parameters)) {
        const beforeCount = db.parameters.length;
        const pid = _tmplResolveParameterId('', out);
        if (pid) {
          out.parameterId = pid;
          if (db.parameters.length > beforeCount) methodsCreated++;
          else methodsLinked++;
        }
      }
      return out;
    });
    // Description carries the "Example" tag + industry + method source so
    // the user can re-find imported panels and so the QA framing stays
    // visible at the panel level (not just in the picker modal).
    const descParts = [
      flMsg('ui.tpl.ex_desc_tag', { industry: panel.industry }, "Example panel · {{industry}}"),
      panel.description || '',
      panel.methodSource ? `(${panel.methodSource})` : '',
      flMsg('ui.tpl.ex_verify_desc', null, "Verify parameters, units, methods, and spec ranges before relying on this for QA decisions."),
    ].filter(Boolean);
    createTemplate({
      exampleKey: panel.key,   // "In library" survives a later rename (32r)
      name: panel.name,
      industry: panel.industry,  // explicit field so the templates list can
                                  // show + filter by industry without parsing
                                  // the description
      description: descParts.join(' — '),
      parameters,
    });
    imported++;
  });
  // A title line, then the Test Methods it touched and the one thing to do next.
  const one = imported === 1, n = (c) => `${c} test method${c === 1 ? '' : 's'}`;
  const methodsBit = methodsCreated ? flMsg('ui.tpl.ex_methods_added', { n: methodsCreated }, "Added {{n}}.") : methodsLinked ? flMsg('ui.tpl.ex_methods_uses', { n: methodsLinked }, "Uses {{n}} from your library.") : '';
  toast(flMsg('ui.tpl.ex_imported_one_into', { n: imported, plural: one ? '' : 's' }, "Imported {{n}} example panel{{plural}}") + '\n' + methodsBit + flMsg('ui.tpl.ex_verify_qa', { its: one ? 'its' : 'their', it: one ? 'it' : 'them' }, "Check {{its}} specs before using {{it}} for QA."));// Re-render the Test Panels list (modal closes via the standard Save flow).
  renderTemplates();
  return true; // close modal
}
