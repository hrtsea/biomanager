var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// STEP PRESETS — saved manufacturing steps that can be applied
// to any formula's procedure. Reduces typing the same "Heat to
// 60°C and mix at 200 RPM for 15 min" across dozens of formulas.
//
// (User-facing label is "Step Presets"; the internal entity name
// stays `procedureTemplate` / `db.procedureTemplates` to avoid a
// schema migration and to preserve back-compat with any exported
// JSON the user already has saved.)
//
// Schema:
//   db.procedureTemplates = [{
//     id, uid, name, industry, description, duration, temperature,
//     equipment, rpm, notes, createdAt, updatedAt
//   }]
// `industry` is optional and is added by the Browse-examples picker; user-
// created presets won't have it and render "—" in the Industry column.
// ============================================================

function createProcedureTemplate(data) {
  if (!Array.isArray(db.procedureTemplates)) db.procedureTemplates = [];
  // An ID like every other library record (18 Nov: the six presets had none). The server's uid column fell back to the
  // internal id; it now gets STEP-0001 and on.
  const t = { id: uid(), uid: (typeof genUid === 'function' ? genUid('STEP', db.procedureTemplates) : undefined), createdAt: now(), updatedAt: now(), ...data };
  if (!t.uid) delete t.uid;
  db.procedureTemplates.push(t);
  if (typeof _audit === 'function') _audit('create', 'procedureTemplate', t.id, `Created step preset "${t.name}"`);
  saveDB();
  if (typeof _proHook === 'function') _proHook('procedureTemplate', 'create', t);
  return t;
}
function updateProcedureTemplate(id, data) {
  const i = (db.procedureTemplates || []).findIndex(x => x.id === id);
  if (i < 0) return null;
  db.procedureTemplates[i] = { ...db.procedureTemplates[i], ...data, updatedAt: now() };
  if (typeof _audit === 'function') _audit('update', 'procedureTemplate', id, `Updated step preset "${db.procedureTemplates[i].name}"`);
  saveDB();
  if (typeof _proHook === 'function') _proHook('procedureTemplate', 'update', db.procedureTemplates[i]);
  return db.procedureTemplates[i];
}
// Soft delete to Trash like every other record (build 36a). It used to remove
// the preset outright: no Restore, the single-delete dialog never said so, its
// uploaded files were never reclaimed (that happens on a Trash purge), and in
// Pro the soft-deleted cloud row was invisible in Trash on every device.
function deleteProcedureTemplate(id) {
  const t = (db.procedureTemplates || []).find(x => x.id === id);
  if (!t) return;
  db.procedureTemplates = db.procedureTemplates.filter(x => x.id !== id);
  if (typeof _trashPush === 'function') _trashPush('procedureTemplate', t);
  if (typeof _audit === 'function') _audit('delete', 'procedureTemplate', id, `Deleted step preset "${t.name}" (moved to trash)`);
  saveDB();
  if (typeof _proHook === 'function') _proHook('procedureTemplate', 'delete', { id });
}
function getProcedureTemplate(id) {
  return (db.procedureTemplates || []).find(x => x.id === id);
}

// Persistent search query + view mode so the list keeps its filter and
// chosen view across re-renders (after creating / editing / deleting).
let _ptmplSearchQuery = '';
let _ptmplFavOnly = false;   // toolbar "★ Favorites" filter (module state)
let _ptmplViewMode = lsNormalizeViewMode(localStorage.getItem('formlab_ptmpl_view_mode'), 'table');

// Filter row state. Mirrors the pattern used by Formulations / Projects /
// Ingredients lists — Industry as a multi-select (mostly the curated
// industries from the Browse-examples picker), plus process-trait
// booleans (hasHeat / hasCool / hasMix) that match against step text
// the same way the smart-search engine does. Persisted across reload
// so the filter sticks once a user has dialed in their working set.
const _ptmplFilters = { industry: new Set(), traits: new Set() };
let _ptmplFilterRowVisible = false;
(function _restorePtmplFiltersFromStorage() {
  try {
    const s = JSON.parse(localStorage.getItem('formlab_ptmpl_filters') || 'null');
    if (s && typeof s === 'object') {
      if (Array.isArray(s.industry))         _ptmplFilters.industry = new Set(s.industry);
      if (Array.isArray(s.traits))           _ptmplFilters.traits   = new Set(s.traits);
      if (typeof s.rowVisible === 'boolean') _ptmplFilterRowVisible = s.rowVisible;
    }
  } catch {}
})();
function _persistPtmplFilters() {
  try {
    localStorage.setItem('formlab_ptmpl_filters', JSON.stringify({
      industry: [..._ptmplFilters.industry],
      traits:   [..._ptmplFilters.traits],
      rowVisible: _ptmplFilterRowVisible,
    }));
  } catch {}
}

function _ptmplActiveFilterCount() {
  return _ptmplFilters.industry.size + _ptmplFilters.traits.size;
}

// Process-trait label table. Same patterns the smart-search engine
// uses (see _smartProcedureTemplateView in smart-search.js) — keeping
// them in sync ensures the chip filter and the smart-query results
// agree on what "has heat" means.
const _PTMPL_TRAITS = [
  { id: 'hasHeat', label: '♨ Heat',  rx: /heat|warm|reflux|bake|fire/i },
  { id: 'hasCool', label: '❄ Cool',  rx: /cool|chill|fridge|freeze/i },
  { id: 'hasMix',  label: '⟳ Mix',  rx: /mix|stir|shake|blend|homogen/i },
];
function _ptmplMatchesTrait(t, trait) {
  const def = _PTMPL_TRAITS.find(x => x.id === trait);
  if (!def) return true;
  const text = `${t.description || ''} ${t.notes || ''} ${t.equipment || ''}`;
  return def.rx.test(text);
}

function _ptmplChipsHtml(field, values, labelFn) {
  if (!values.length) return `<span style="color:var(--dk-faint, #94a3b8);font-size:12px;font-style:italic">none</span>`;
  return values.map(v => {
    const on = _ptmplFilters[field].has(v);
    const safe = escJsAttr(v);
    return `<button class="ing-filter-chip${on ? ' on' : ''}" onclick="toggleptmplFilter('${field}','${safe}')">${esc(labelFn ? labelFn(v) : String(v))}</button>`;
  }).join('');
}

function _ptmplFilterRowHtml() {
  // Industries pulled from existing presets (covers both seeded examples
  // and any custom industries the user typed). Sorted alphabetically;
  // a sentinel "__none__" chip catches presets with no industry set.
  const industries = [...new Set((db.procedureTemplates || [])
    .map(t => (t.industry || '').trim())
    .map(x => x || '__none__'))].sort((a, b) => {
      if (a === '__none__') return 1;   // push "no industry" to the end
      if (b === '__none__') return -1;
      return a.localeCompare(b);
    });
  const industryLabel = id => id === '__none__' ? '— No industry —' : id;
  const traitIds = _PTMPL_TRAITS.map(t => t.id);
  const traitLabel = id => _PTMPL_TRAITS.find(t => t.id === id)?.label || id;
  return `<div class="ing-filter-row" id="ptmpl-filter-row" style="${_ptmplFilterRowVisible ? '' : 'display:none'}">
    <div class="ing-filter-group"><span class="ing-filter-label">Industry</span><div class="ing-filter-chips">${_ptmplChipsHtml('industry', industries, industryLabel)}</div></div>
    <div class="ing-filter-group"><span class="ing-filter-label" title="Match presets whose step description / notes / equipment mention the relevant process verb">Process</span><div class="ing-filter-chips">${_ptmplChipsHtml('traits', traitIds, traitLabel)}</div></div>
    <div class="ing-filter-group" style="margin-left:auto"><button class="btn btn-secondary btn-sm" onclick="clearPtmplFilters()">× Clear all</button></div>
  </div>`;
}

// Filter opens as a near-fullscreen modal (mirrors ingredients/formulas).
function toggleptmplFilterRow() {
  if (document.getElementById('ptmpl-filter-overlay')) { closePtmplFilterOverlay(); return; }
  _ptmplFilterRowVisible = true;
  const back = document.createElement('div');
  back.id = 'ptmpl-filter-overlay';
  back.className = 'ing-filter-backdrop';
  back.innerHTML = `
    <div class="ing-filter-overlay" role="dialog" aria-modal="true" aria-label="Filter step presets">
      <div class="ing-filter-overlay-head">
        <span>Filter</span>
        <button class="ing-filter-overlay-close" onclick="closePtmplFilterOverlay()" aria-label="Close filters"><span class="fl-cross" aria-hidden="true"></span></button>
      </div>
      <div class="ing-filter-overlay-body">${_ptmplFilterRowHtml()}</div>
    </div>`;
  flFilterMount(back);
  back.addEventListener('mousedown', e => { if (e.target === back) closePtmplFilterOverlay(); });
  document.addEventListener('keydown', _ptmplFilterOverlayEsc);
  _updatePtmplFilterBadge();
  _persistPtmplFilters();
}
function closePtmplFilterOverlay() {
  const ov = document.getElementById('ptmpl-filter-overlay');
  if (ov) flFilterUnmount(ov);
  document.removeEventListener('keydown', _ptmplFilterOverlayEsc);
  _ptmplFilterRowVisible = false;
  _updatePtmplFilterBadge();
  _persistPtmplFilters();
}
function _ptmplFilterOverlayEsc(e) { if (typeof flFilterEscOk === 'function' ? flFilterEscOk(e) : e.key === 'Escape') closePtmplFilterOverlay(); }

function toggleptmplFilter(field, value) {
  const set = _ptmplFilters[field];
  if (!set) return;
  if (set.has(value)) set.delete(value);
  else set.add(value);
  const wrap = document.getElementById('ptmpl-filter-row');
  if (wrap) wrap.outerHTML = _ptmplFilterRowHtml();
  _updatePtmplFilterBadge();
  _persistPtmplFilters();
  filterProcedureTemplates();
}

function clearPtmplFilters() {
  _ptmplFilters.industry.clear();
  _ptmplFilters.traits.clear();
  const search = document.getElementById('ptmpl-search');
  if (search) search.value = '';
  _ptmplSearchQuery = '';
  const wrap = document.getElementById('ptmpl-filter-row');
  if (wrap) wrap.outerHTML = _ptmplFilterRowHtml();
  _updatePtmplFilterBadge();
  _persistPtmplFilters();
  filterProcedureTemplates();
}

function _updatePtmplFilterBadge() {
  const btn = document.getElementById('ptmpl-filter-toggle');
  if (!btn) return;
  const n = _ptmplActiveFilterCount();
  btn.innerHTML = `${(typeof ICON !== 'undefined' ? ICON.funnel : '')}${n ? ` <span class="ing-filter-badge">${n}</span>` : ''}`;
  btn.title = _ptmplFilterRowVisible ? 'Hide filters' : 'Show filters';
  const on = _ptmplFilterRowVisible;
  btn.style.background = on ? 'var(--dk-blue-bg, #eff6ff)' : '';
  btn.style.borderColor = on ? 'var(--primary)' : '';
  btn.style.color = on ? 'var(--primary)' : '';
}

// Page title carries the count: "Step Presets (N)" / "(X of Y)".
function _updatePtmplHeaderCount(shown) {
  const el = document.getElementById('page-title');
  if (!el) return;
  const total = (db.procedureTemplates || []).length;
  el.textContent = shown === total ? flMsg('ui.count.step_presets', { total }, `Step Presets (${total})`) : flMsg('ui.count.step_presets_filtered', { shown, total }, `Step Presets (${shown} of ${total})`);
}

function _stripePtmplRows() { flStripeRows('#ptmpl-table tbody'); }

// Cards-per-row (max 6) control for the Columns picker (cards view).
let _ptmplCardsPerRow = parseInt(localStorage.getItem('formlab_ptmpl_cards_per_row') || '0', 10) || 0;
function setPtmplCardsPerRow(n) { _ptmplCardsPerRow = Math.min(6, parseInt(n,10) || 0); if (typeof saveViewPref === 'function') saveViewPref('formlab_ptmpl_cards_per_row', String(_ptmplCardsPerRow)); else { try { localStorage.setItem('formlab_ptmpl_cards_per_row', _ptmplCardsPerRow); } catch (_) {} } filterProcedureTemplates(); }
// Pro cross-device view-pref sync: re-read view mode + cards-per-row after a pull.
try { if (typeof registerViewPrefRehydrator === 'function') registerViewPrefRehydrator(function () { _ptmplViewMode = lsNormalizeViewMode(localStorage.getItem('formlab_ptmpl_view_mode'), 'table'); _ptmplCardsPerRow = parseInt(localStorage.getItem('formlab_ptmpl_cards_per_row') || '0', 10) || 0; }); } catch (_) {}
function _ptmplPerRowControlHtml(view) {
  if (view !== 'procedureTemplates-cards') return '';
  let opts = `<option value="0"${!_ptmplCardsPerRow ? ' selected' : ''}>Auto</option>`;
  for (let n = 1; n <= 6; n++) opts += `<option value="${n}"${_ptmplCardsPerRow === n ? ' selected' : ''}>${n}</option>`;
  return `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;padding-bottom:10px;border-bottom:1px solid var(--border)">
    <label style="font-size:13px;font-weight:500">Cards per row</label>
    <select onchange="setPtmplCardsPerRow(this.value)" style="padding:5px 8px;border:1px solid var(--border);border-radius:6px;font-size:13px;background:var(--dk-surface, #fff)">${opts}</select>
  </div>`;
}

function setPtmplViewMode(mode) {
  const next = (mode === 'cards' || mode === 'table') ? mode : 'table';
  if (next === _ptmplViewMode) return;
  _ptmplViewMode = next;
  if (typeof saveViewPref === 'function') saveViewPref('formlab_ptmpl_view_mode', next);
  else { try { localStorage.setItem('formlab_ptmpl_view_mode', next); } catch (_) {} }
  renderProcedureTemplates();
}

function renderProcedureTemplates() {
  const all = db.procedureTemplates || [];
  _updatePtmplHeaderCount(all.length);   // page title carries the count
  _viewInfoHtml = `<strong>Step Presets</strong> are reusable manufacturing-step definitions — name + description, plus optional duration / temperature / RPM / equipment / instruments. When building a formula's procedure, pick one to drop its fields into the step you're editing. Curated starters are available under <em>Examples</em>.`;
  document.getElementById('topbar-actions').innerHTML = `
    <button class="btn btn-info-subtle" onclick="showInfoPopover(this)" title="${flMsg('ui.pt.about', null, "About Step Presets")}" aria-label="${flMsg('ui.pt.about', null, "About Step Presets")}"><span class="fl-info" aria-hidden="true"></span><span class="topbar-of-label">&nbsp;${flMsg('ui.pt.about', null, "About Step Presets")}</span></button>
    <button class="btn btn-secondary" onclick="openProcedureExamplesPicker()" title="${flMsg('ui.pt.examples_title', null, "Example step presets for paints, polymers, food, cosmetics and more. Verify before production use.")}"><span class="fl-panels" aria-hidden="true"></span> ${flMsg('ui.ing.examples', null, "Examples")}</button>
    ${typeof lsExportMenuHtml === 'function' ? lsExportMenuHtml({ tableId: 'ptmpl-table', csvFilename: 'procedure-templates', pdfOnclick: "printTable('ptmpl-table','Step Presets')", btnClass: 'btn btn-secondary' }) : ''}
    ${typeof flPasteBtnHtml === 'function' ? flPasteBtnHtml('procedureTemplate', 'step preset') : ''}
    <button class="btn btn-primary" onclick="openProcedureTemplateModal()" title="${flMsg('ui.pt.new_preset', null, "New Preset")}" aria-label="${flMsg('ui.pt.new_preset', null, "New Preset")}">+<span class="tb-cta-label">&nbsp;${flMsg('ui.pt.preset', null, "Preset")}</span></button>`;
  const fieldsBtn = `<span class="ing-cols-btn">${_ptmplViewMode === 'cards'
    ? colsBtn('procedureTemplates-cards', 'Card fields', true)
    : colsBtn('procedureTemplates', 'Columns', true)}</span>`;
  const _ptmplToolbar = lsListToolbarHtml({ view: 'procedureTemplates', tableId: 'ptmpl-table', csvFilename: 'procedure-templates', pdfOnclick: "printTable('ptmpl-table','Step Presets')", fieldsBtn, exportMenu: false, compact: true });
  let _initialList = _filterPtmplList(all);
  if (_ptmplFavOnly && typeof isFavorite === 'function') _initialList = _initialList.filter(t => isFavorite('procedureTemplate', t.id));
  const activeFilters = _ptmplActiveFilterCount();
  document.getElementById('content').innerHTML = `
    <div class="card list-card">
      <div class="card-header">
        <div class="ing-toolbar" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;flex:1">
          <span class="ing-search-wrap"><input id="ptmpl-search" type="text" placeholder="Search & filter" oninput="filterProcedureTemplates()" title="Free-text or smart query over name / industry / description / steps." /><button type="button" class="ing-search-clear" onclick="_sfClear('ptmpl-search')" title="Clear search" aria-label="Clear search">✕</button><button type="button" class="ing-search-info" aria-label="Search and filter help" data-help="<strong>Search &amp; filter</strong><div style='margin-top:4px'>Filter by name / industry / description, or write a query.</div><div style='margin-top:8px'><b>Try:</b></div><div>• industry == 'Pharma' AND hasHeat == true</div><div>• temperature &gt; 60 AND hasMix == true</div><div>• steps &gt;= 3</div><div style='margin-top:8px;opacity:.8'>Fields: name, industry, description, equipment, duration, temperature, rpm, steps, hasHeat/hasCool/hasMix. Operators: &gt; &lt; &gt;= &lt;= == != AND OR NOT contains</div>" onmouseenter="_ingSearchInfoEnter(this)" onmouseleave="_ingSearchInfoHide()" onclick="_ingSearchInfoToggle(this)"><span class="fl-info" aria-hidden="true" style="width:15px;height:15px"></span></button></span>
          <button id="ptmpl-fav-toggle" type="button" class="btn btn-secondary btn-sm${_ptmplFavOnly ? ' btn-active' : ''}" onclick="togglePtmplFavOnly()" title="Show only favorited step presets">${_ptmplFavOnly ? '★' : '☆'} ${flMsg('ui.list.favorites', null, "Favorites")}</button>
          ${_ptmplViewToggleHtml()}
          <button id="ptmpl-filter-toggle" class="btn btn-secondary btn-sm ing-filter-btn" onclick="toggleptmplFilterRow()" title="Show filters" aria-label="Filter">${ICON.funnel}${activeFilters ? ` <span class="ing-filter-badge">${activeFilters}</span>` : ''}</button>
          ${_ptmplToolbar}
        </div>
      </div>
      <div id="ptmpl-search-status" style="display:none"></div>
      <div id="ptmpl-bulk-bar-wrap" style="display:${_ptmplViewMode==='table'?'':'none'}">${_bulkBarHtml('ptmpl-tbody','bulkDeleteProcedureTemplates()', '')}</div>
      <div id="ptmpl-table-region" style="display:${_ptmplViewMode==='table'?'':'none'}">
        <div class="table-wrap">
          <table id="ptmpl-table">
            <thead><tr>
              ${bulkCheckboxTh('ptmpl-tbody')}
              ${thSort('procedureTemplates','name','Name')}
              ${thSort('procedureTemplates','industry','Industry')}
              ${thSort('procedureTemplates','description','Description')}
              ${thSort('procedureTemplates','conditions','Conditions')}
              ${thSort('procedureTemplates','equipment','Equipment')}
              ${thSort('procedureTemplates','updatedAt','Updated')}
              <th data-col="actions">Actions</th>
            </tr></thead>
            <tbody id="ptmpl-tbody">
              ${renderProcedureTemplateRows(_initialList)}
            </tbody>
          </table>
        </div>
      </div>
      <div id="ptmpl-cards-region" style="display:${_ptmplViewMode==='cards'?'':'none'};padding:14px calc(var(--fl-pad, 24px) - 6px)">
        ${_ptmplViewMode === 'cards' ? _renderPtmplCardsHtml(_initialList) : ''}
      </div>
    </div>
  `;
  // Restore search input value across re-renders
  const searchInput = document.getElementById('ptmpl-search');
  if (searchInput && _ptmplSearchQuery) searchInput.value = _ptmplSearchQuery;

  requestAnimationFrame(() => { applyColConfig('ptmpl-table', 'procedureTemplates'); _stripePtmplRows(); });
  if (typeof _bulkUpdateBar === 'function') _bulkUpdateBar('ptmpl-tbody');
}

// Two-mode view toggle (Table / Cards). Procedure templates skip Group
// — no clean grouping dimension worth a button.
function _ptmplViewToggleHtml() {
  return `<div class="view-toggle" role="group" aria-label="View mode">
    ${[['table','Table'],['cards','Cards']].map(([m, lbl]) =>
      `<button class="view-toggle-btn${_ptmplViewMode===m?' on':''}" onclick="setPtmplViewMode('${m}')">${lbl}</button>`
    ).join('')}
  </div>`;
}

// Cards-view renderer — one card per procedure template showing name,
// description, conditions strip (duration · temp · RPM), equipment,
// and last-updated date. Click anywhere to edit; kebab for delete.
function _renderPtmplCardsHtml(list) {
  if (!list.length) return `<div style="text-align:center;padding:32px;color:var(--text-muted);font-size:13px">${flMsg(_ptmplSearchQuery ? 'ui.pt.empty_match' : 'ui.pt.empty_cards', null, _ptmplSearchQuery ? 'No step presets match the current search.' : 'No step presets yet. Click "+ Preset" to create one, or "Examples" above to import curated starters.')}</div>`;
  list = _sortPtmplList(list);   // honor the active sort (same order as the table)
  const hidden = flColHidden('procedureTemplates-cards');
  const show = k => !hidden.has(k);
  return `<div class="ing-card-grid"${_ptmplCardsPerRow ? ` style="grid-template-columns:repeat(${_ptmplCardsPerRow},minmax(0,1fr))"` : ''}>${list.map(t => {
    const conditions = [];
    // Escaped: these go in as HTML, and a synced or imported preset can hold text where the form takes a number
    // (QA, 17 Nov: "5<img …>" ran on the list and the detail page).
    if (t.duration)    conditions.push(`⏱︎ ${esc(String(t.duration))} min`);
    if (flHasNum(t.temperature)) conditions.push(`${esc(String(t.temperature))}°C`);   // 0 °C is a temperature (35t)
    if (t.rpm)         conditions.push(`<span class="fl-ar fl-redo" aria-hidden="true"></span> ${esc(String(t.rpm))} RPM`);
    const safeName = escJsAttr(t.name || '');
    return `<div class="ing-card" data-row-id="${t.id}" onclick="navigate('procedure-template-detail','${t.id}')">
      <div class="card-kebab-wrap" onclick="event.stopPropagation()">
        <button class="card-kebab" onclick="event.stopPropagation();_toggleCardKebab(this)" title="More actions" aria-label="More actions">⋮</button>
        <div class="card-kebab-menu">
          <button onclick="event.stopPropagation();_closeCardKebab(this);navigate('procedure-template-detail','${t.id}')">${ICON.open} Open</button>
          <button onclick="event.stopPropagation();_closeCardKebab(this);openProcedureTemplateModal('${t.id}')">${ICON.edit} Edit</button>
          ${typeof flCopyMenuItemHtml === 'function' ? flCopyMenuItemHtml('procedureTemplate', t.id) : ''}
          <button class="danger" onclick="event.stopPropagation();_closeCardKebab(this);confirmDeleteProcedureTemplate('${t.id}','${safeName}',false,event)">✕ Delete</button>
        </div>
      </div>
      <div class="ing-card-body" style="padding:12px">
        <div class="fl-card-name" style="font-weight:600;font-size:14px;line-height:1.2;color:var(--text);word-break:break-word" data-tip-cropped data-tip="${esc(t.name || '')}"><span onclick="event.stopPropagation()" style="margin-right:4px">${favStarHtml('procedureTemplate', t.id)}</span>${esc(t.name || '—')}</div>
        ${show('industry') && t.industry ? `<div style="margin-top:6px"><span class="badge badge-blue fl-val" style="font-size:11px;cursor:pointer" onclick="event.stopPropagation();_ptmplFilterByIndustry('${escJsAttr(t.industry)}')" title="Filter to ${esc(t.industry)} presets">${esc(t.industry)}</span></div>` : ''}
        ${show('description') && t.description ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;line-height:1.4">${esc(t.description)}</div>` : ''}
        ${show('conditions') && conditions.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:10px;font-size:11.5px;color:var(--dk-text-3, #475569)">
          ${conditions.map(c => `<span style="background:var(--dk-raised, #f1f5f9);border-radius:9999px;padding:2px 8px;white-space:nowrap">${c}</span>`).join('')}
        </div>` : ''}
        ${(show('equipment') && t.equipment) || (show('updatedAt') && (t.updatedAt || t.createdAt)) ? `<div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;font-size:11.5px;color:var(--text-muted)">
          <span>${show('equipment') ? esc(t.equipment || '') : ''}</span>
          <span>${show('updatedAt') ? shortDate(t.updatedAt || t.createdAt) : ''}</span>
        </div>` : ''}
      </div>
    </div>`;
  }).join('')}</div>`;
}

// Filter the list by the current search query. Routes through the
// shared smart-search engine when the query looks structured (has
// comparison operators or AND/OR/NOT/contains), falls back to plain
// substring search otherwise — same pattern as every other entity list.
function _filterPtmplList(list) {
  // Industry + process-trait chips apply first. They're independent of
  // the search box (the search adds another narrowing pass on top).
  if (_ptmplFilters.industry.size) {
    list = list.filter(t => _ptmplFilters.industry.has((t.industry || '').trim() || '__none__'));
  }
  if (_ptmplFilters.traits.size) {
    list = list.filter(t => {
      for (const trait of _ptmplFilters.traits) {
        if (!_ptmplMatchesTrait(t, trait)) return false;
      }
      return true;
    });
  }
  const rawQ = (_ptmplSearchQuery || '').trim();
  if (!rawQ) { if (typeof _renderSmartStatusInto === 'function') _renderSmartStatusInto('ptmpl-search-status', { isSmart: false }); return list; }
  const smart = (typeof runSmartFilter === 'function')
    ? runSmartFilter(rawQ, list, _smartProcedureTemplateView, _smartProcedureTemplateVocab)
    : { filtered: list, isSmart: false };
  if (typeof _renderSmartStatusInto === 'function') {
    _renderSmartStatusInto('ptmpl-search-status', smart);
  }
  if (smart.isSmart) return smart.filtered;
  const q = rawQ.toLowerCase();
  return list.filter(t => {
    const fields = [t.uid, t.name, t.industry, t.description, t.equipment, t.notes].filter(Boolean).join(' ').toLowerCase();
    return fields.includes(q);
  });
}

// Click handler for the Industry chip on a preset row — drops the
// industry name into the search box, which re-uses the existing filter
// machinery. Saves the user having to type / spell the industry name
// to slice their library.
function _ptmplFilterByIndustry(industry) {
  const input = document.getElementById('ptmpl-search');
  if (!input) return;
  input.value = industry;
  _ptmplSearchQuery = industry;
  filterProcedureTemplates();
}

function togglePtmplFavOnly() {
  _ptmplFavOnly = !_ptmplFavOnly;
  const b = document.getElementById('ptmpl-fav-toggle');
  if (b) { b.classList.toggle('btn-active', _ptmplFavOnly); b.innerHTML = (_ptmplFavOnly ? '★' : '☆') + ' ' + flMsg('ui.list.favorites', null, "Favorites"); }
  filterProcedureTemplates();
}

// Live-search handler — re-renders whichever region is active (table
// tbody OR cards grid) + updates heading count.
function filterProcedureTemplates() {
  _ptmplSearchQuery = (document.getElementById('ptmpl-search')?.value || '');
  let list = _filterPtmplList(db.procedureTemplates || []);
  if (_ptmplFavOnly && typeof isFavorite === 'function') list = list.filter(t => isFavorite('procedureTemplate', t.id));
  if (_ptmplViewMode === 'cards') {
    const region = document.getElementById('ptmpl-cards-region');
    if (region) region.innerHTML = _renderPtmplCardsHtml(list);
  } else {
    const tbody = document.getElementById('ptmpl-tbody');
    if (tbody) tbody.innerHTML = renderProcedureTemplateRows(list);
    _stripePtmplRows();
    if (typeof _bulkUpdateBar === 'function') _bulkUpdateBar('ptmpl-tbody');
  }
  _updatePtmplHeaderCount(list.length);
}

// Pure row-rendering. Pulled out of renderProcedureTemplates so the
// live-search handler can re-render just the tbody without rebuilding
// the toolbar / heading / table wrapper. The `sortData` call wires this
// table into the global sort registry — same machinery as Formulas etc.
// Shared sort accessor so BOTH the table rows and the card grid order
// identically off the global sort registry (view key 'procedureTemplates').
// Cards used to render the raw, unsorted list — so a sort click reordered
// the table but left the cards untouched.
function _sortPtmplList(list) {
  return sortData(list, 'procedureTemplates', (t, col) => {
    if (col === 'conditions') {
      // Composite "Conditions" sort: rank by duration first, then temp,
      // then RPM. Templates with none of these sort last.
      return (t.duration || 0) * 1e6 + (t.temperature || 0) * 1e3 + (t.rpm || 0);
    }
    if (col === 'updatedAt') return t.updatedAt || t.createdAt || '';
    if (col === 'industry')  return t.industry || '~'; // empty industries sort last
    return t[col] ?? '';
  });
}

function renderProcedureTemplateRows(list) {
  const sorted = _sortPtmplList(list);
  if (!sorted.length) {
    return `<tr class="empty-row"><td colspan="8">${flMsg(_ptmplSearchQuery ? 'ui.pt.empty_match' : 'ui.pt.empty_table', null, _ptmplSearchQuery ? 'No step presets match the current search.' : 'No step presets yet. Click "+ Preset" to create one, or "Examples" to import curated starter presets.')}</td></tr>`;
  }
  return sorted.map(t => `<tr data-row-id="${t.id}">
    ${bulkCheckboxTd(t.id,'ptmpl-tbody')}
    <td data-col="name"><span onclick="event.stopPropagation()" style="margin-right:5px">${favStarHtml('procedureTemplate', t.id)}</span><a style="color:var(--primary);cursor:pointer;font-weight:600" onclick="navigate('procedure-template-detail','${t.id}')">${esc(t.name||'—')}</a></td>
    <td data-col="industry">${t.industry ? `<span class="badge badge-blue fl-val" style="font-size:11px;cursor:pointer" onclick="event.stopPropagation();_ptmplFilterByIndustry('${escJsAttr(t.industry)}')" title="Filter to ${esc(t.industry)} presets">${esc(t.industry)}</span>` : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'}</td>
    <td data-col="description" style="font-size:12.5px;color:var(--text-muted)">${esc(t.description||'—')}</td>
    <td data-col="conditions" style="font-size:12px;color:var(--text-muted);white-space:nowrap">${[t.duration ? `⏱︎ ${esc(String(t.duration))} min` : '', flHasNum(t.temperature) ? `${esc(String(t.temperature))}°C` : '', t.rpm ? `<span class="fl-ar fl-redo" aria-hidden="true"></span> ${esc(String(t.rpm))} RPM` : ''].filter(Boolean).join(' · ')}</td>
    <td data-col="equipment" style="font-size:12.5px">${esc(t.equipment||'—')}</td>
    <td data-col="updatedAt" style="font-size:12px;color:var(--text-muted)">${shortDate(t.updatedAt || t.createdAt)}</td>
    <td data-col="actions" style="white-space:nowrap">
      <button class="btn btn-secondary btn-sm btn-icon" onclick="navigate('procedure-template-detail','${t.id}')" title="Open">${ICON.open}</button>
      <button class="btn btn-secondary btn-sm btn-icon" onclick="openProcedureTemplateModal('${t.id}')" title="Edit">${ICON.edit}</button>
      <button class="btn btn-danger btn-sm btn-icon" onclick="confirmDeleteProcedureTemplate('${t.id}','${escJsAttr(t.name)}',false,event)" title="Delete"><span class="fl-cross" aria-hidden="true"></span></button>
    </td>
  </tr>`).join('');
}

// Bulk delete for the Step Presets table. Mirrors bulkDeleteSamples:
// gather checked ids, confirm once via the in-app dialog, then loop the
// low-level deleteProcedureTemplate() and re-render.
function bulkDeleteProcedureTemplates(_confirmed) {
  const ids = getBulkSelected('ptmpl-tbody');
  if (!ids.length) return;
  if (!_confirmed) {
    confirmDataAction({
      title: `Delete ${ids.length} step preset${ids.length !== 1 ? 's' : ''}?`,
      message: `${(ids.length === 1 ? 'You can recover this in Trash.' : 'You can recover these in Trash.')} Formula steps made from ${ids.length !== 1 ? 'them' : 'it'} aren't affected.`,
      confirmLabel: ids.length > 1 ? `Delete ${ids.length}` : 'Delete',
      danger: true,
      onConfirm: () => bulkDeleteProcedureTemplates(true)
    });
    return;
  }
  ids.forEach(id => deleteProcedureTemplate(id));
  flKeepScroll(renderProcedureTemplates);
}

function openProcedureTemplateModal(id) {
  const t = id ? getProcedureTemplate(id) : null;
  // Equipment is now multi-select (mirrors a formula Step's equipmentList).
  // Seed the chip row from every legacy source so nothing is lost: the new
  // equipmentList, the old single `equipment` string, AND any names from the
  // retired per-preset instruments[] editor — deduped by name. On save the
  // chips become equipmentList and instruments[] is cleared (migration done).
  const initialEquip = [];
  {
    const seen = new Set();
    const push = (name, eid) => {
      const nm = String(name || '').trim();
      if (!nm) return;
      const k = nm.toLowerCase();
      if (seen.has(k)) return;
      seen.add(k);
      initialEquip.push({ name: nm, equipmentId: eid || '' });
    };
    // equipmentList is authoritative when present. The flat `equipment` is only
    // a derived comma-joined SUMMARY of it, so fall back to it (as a single
    // legacy name) ONLY when there's no list — otherwise the joined string would
    // be added as a bogus extra chip.
    if (Array.isArray(t?.equipmentList) && t.equipmentList.length) {
      t.equipmentList.forEach(e => push(e.name, e.equipmentId));
    } else if (t?.equipment) {
      push(t.equipment, t.equipmentId);
    }
    // Migrate legacy per-preset instruments names (individual names) regardless.
    if (Array.isArray(t?.instruments)) t.instruments.forEach(i => push(i.name, i.equipmentId));
  }
  showModal(`${t ? 'Edit' : 'New'} Step Preset`, `
    <div class="form-grid">
      <div class="form-group span-2">
        <label>Name *</label>
        <input id="pt-name" value="${esc(t?.name||'')}" placeholder="e.g. Standard emulsification" required />
      </div>
      <div class="form-group span-2">
        <label>Step Description *</label>
        <textarea id="pt-desc" style="min-height:80px" placeholder="e.g. Pre-disperse the thickener in water, then add the oil phase slowly under high shear">${esc(t?.description||'')}</textarea>
      </div>
      <div class="form-group">
        <label>Duration (min)</label>
        <input id="pt-dur" type="number" min="0" step="1" value="${t?.duration||''}" placeholder="e.g. 15" />
      </div>
      <div class="form-group">
        <label>Temperature (°C)</label>
        <input id="pt-temp" type="number" step="0.1" data-unit="°C" value="${t?.temperature ?? ''}" placeholder="e.g. 75" />
      </div>
      <div class="form-group">
        <label>Mixing Speed (RPM)</label>
        <input id="pt-rpm" type="number" min="0" step="1" value="${t?.rpm||''}" placeholder="e.g. 1500" />
      </div>
      <div class="form-group">
        <label>Industry <span style="color:var(--text-muted);font-weight:400">(optional)</span></label>
        <input id="pt-industry" value="${esc(t?.industry||'')}" placeholder="e.g. Paints & Coatings" list="pt-industry-suggestions" />
        <datalist id="pt-industry-suggestions">
          <option value="Paints & Coatings"></option>
          <option value="Polymers & Adhesives"></option>
          <option value="Food & Beverage"></option>
          <option value="Cosmetics & Personal Care"></option>
          <option value="Cleaning Products"></option>
          <option value="Cementitious & Construction"></option>
          <option value="Crop Protection"></option>
        </datalist>
      </div>
      <div class="form-group span-2">
        <label>Equipment <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(add as many as needed)</span></label>
        ${_ptEquipmentPickerHtml(initialEquip)}
      </div>
      <div class="form-group span-2">
        <label>Notes / Critical Points</label>
        <textarea id="pt-notes">${esc(t?.notes||'')}</textarea>
      </div>
    </div>
  `, () => {
    const name = v('pt-name')?.trim();
    if (!name) { flRefuse('Preset name is required.', 'pt-name'); return false; }
    const desc = v('pt-desc')?.trim();
    if (!desc) { flRefuse('Step description is required.', 'pt-desc'); return false; }
    // Read the multi-equipment chips → equipmentList; derive the flat `equipment`
    // summary (comma-joined names) + first linked id for the table/search/detail
    // and step-seed back-compat. instruments[] is set empty: its names were
    // migrated into the chips when the modal opened (see initialEquip).
    if ([nv('pt-dur'), nv('pt-rpm')].some(x => Number.isFinite(x) && x < 0)) { flRefuse('Duration and mixing speed can’t be negative.'); return false; }
    const equipmentList = _ptReadEquipment();
    const equipment = equipmentList.map(e => e.name).join(', ');
    const equipmentId = (equipmentList.find(e => e.equipmentId) || {}).equipmentId || '';
    const data = {
      name, description: desc,
      industry: v('pt-industry') || '',
      duration: nv('pt-dur'), temperature: nv('pt-temp'),
      equipment, equipmentId, equipmentList,
      rpm: nv('pt-rpm'), notes: v('pt-notes'),
      instruments: [],
    };
    // One without an ID gets one the next time someone who may edit it saves it (never in the background).
    if (t && !t.uid && typeof genUid === 'function') data.uid = genUid('STEP', db.procedureTemplates || []);
    if (t) updateProcedureTemplate(t.id, data); else flCreatedToast(createProcedureTemplate(data));
    // If the modal was opened from the detail page (Edit topbar
    // button), redraw the detail page in place. Otherwise the list.
    if (currentView === 'procedure-template-detail' && t) renderProcedureTemplateDetail(t.id);
    else renderProcedureTemplates();
  });
  // New preset: start in Name.
  if (!t) document.getElementById('pt-name')?.focus();
}

// ── Step Preset equipment (multi-select) ───────────────────────────────────
// A preset can list several pieces of equipment, mirroring a formula Step's
// equipmentList. Both feed the same rich equipment picker popover (eqOpenPicker,
// defined in formulations.js); the chips (#pt-eq-chips) are the source of truth
// read at save. The chip markup is local so its remove button is preset-scoped.
function _ptEquipmentChipHtml(name, equipmentId) {
  const nm = String(name || '').trim();
  if (!nm) return '';
  const e = equipmentId ? (db.equipment || []).find(x => x.id === equipmentId) : null;
  const glyph = (e && typeof equipmentCoverHtml === 'function')
    ? equipmentCoverHtml(e, 16, { radius: 3 })
    : '<span class="fl-gear" aria-hidden="true"></span>';
  return `<span class="step-ref-chip" data-eq-name="${esc(nm)}" data-eq-id="${esc(equipmentId || '')}" style="display:inline-flex;align-items:center;gap:6px;padding:3px 6px 3px 6px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--dk-line, #cbd5e1);border-radius:9999px;font-size:12px;color:var(--dk-text-2, #334155)">
    ${glyph}
    <span>${esc(nm)}</span>${(!e && equipmentId && typeof flTrashEntryFor === 'function' && flTrashEntryFor('equipment', equipmentId)) ? '<span style="color:var(--text-muted)" title="This equipment is in Trash; saving keeps the link, and restoring it reconnects this step">(in Trash)</span>' : ''}
    <button type="button" onclick="_ptRemoveEquipment(this)" style="background:none;border:none;cursor:pointer;color:var(--dk-text-2, #334155);padding:0 2px;line-height:1" title="Remove"><span class="fl-cross" aria-hidden="true"></span></button>
  </span>`;
}

function _ptEquipmentPickerHtml(initialList) {
  initialList = initialList || [];
  const chips = initialList.map(e => _ptEquipmentChipHtml(e.name, e.equipmentId)).join('');
  return `<button type="button" class="eq-pick-trigger btn btn-secondary btn-sm" onclick="eqOpenPicker(this,'pt-eq-chips',_ptEquipmentChipHtml)" style="margin-bottom:6px"><span class="fl-gear" aria-hidden="true"></span> Add equipment…</button>
    <div id="pt-eq-chips" style="display:flex;flex-wrap:wrap;gap:6px">${chips}</div>`;
}

function _ptRemoveEquipment(btn) {
  btn?.closest('.step-ref-chip')?.remove();
}

// Read the chip row into [{ name, equipmentId }] at save time.
function _ptReadEquipment() {
  const chips = document.getElementById('pt-eq-chips');
  if (!chips) return [];
  return Array.from(chips.querySelectorAll('.step-ref-chip')).map(c => ({
    name: c.getAttribute('data-eq-name') || '',
    equipmentId: c.getAttribute('data-eq-id') || '',
  })).filter(e => e.name);
}

// Shift+click skips the confirmation: a delete goes to Trash, and nothing
// depends on a preset (applying one copies it into the step, no back-link).
function confirmDeleteProcedureTemplate(id, name, _confirmed, ev) {
  const skip = !_confirmed && ev && ev.shiftKey;
  if (!_confirmed && !skip) { confirmDataAction({ title: `Delete "${esc(name)}"?`, message: `You can recover this in Trash. Formula steps made from it aren't affected.`, confirmLabel: 'Delete', danger: true, onConfirm: () => confirmDeleteProcedureTemplate(id, name, true) }); return; }
  deleteProcedureTemplate(id);
  if (skip && typeof toast === 'function') toast(`Deleted "${name}" → Trash`);
  // Deletion from the detail page kicks the user back to the list.
  if (currentView === 'procedure-template-detail') navigate('procedure-templates');
  else flKeepScroll(renderProcedureTemplates);
}

// Step Presets used to open straight into a modal — no deep-linkable
// detail route, no place to attach files, no cross-references. This
// detail page is the real home for a preset: a header, the process
// conditions block, notes, attachments, and a notebook. The edit
// modal still exists and is reachable via the "Edit" button so
// rapid editing doesn't get any slower.
function renderProcedureTemplateDetail(id) {
  const t = getProcedureTemplate(id);
  if (!t) { navigate('procedure-templates'); return; }
  {
    const _star = (typeof favStarHtml === 'function') ? favStarHtml('procedureTemplate', t.id) + ' ' : '';
    document.getElementById('page-title').innerHTML = _star + esc(t.name || '(unnamed preset)');
  }
  document.getElementById('topbar-actions').innerHTML = `
    ${typeof flShareTrioHtml === 'function' ? flShareTrioHtml('procedureTemplate', t.id, 'step preset', true) : ''}
    <!-- Edit is this library page's main action, blue and last like the lab pages' next step (Jun, 19 Oct). -->
    <button class="btn btn-primary btn-sm" title="Edit this record" onclick="openProcedureTemplateModal('${t.id}')">${ICON.edit} Edit</button>
    <button class="btn btn-danger btn-sm" data-of="always" onclick="confirmDeleteProcedureTemplate('${t.id}','${escJsAttr(t.name||'')}')">${ICON.cross} Delete</button>
  `;

  const safeName = esc(t.name || '');
  const conditions = [];
  if (t.duration)    conditions.push({ label: 'Duration',    value: `${esc(String(t.duration))} min`, icon: '⏱︎' });
  if (flHasNum(t.temperature)) conditions.push({ label: 'Temperature', value: `${esc(String(t.temperature))}°C`, icon: '' });
  if (t.rpm)         conditions.push({ label: 'Mixing Speed', value: `${esc(String(t.rpm))} RPM`, icon: '<span class="fl-ar fl-redo" aria-hidden="true"></span>' });
  // Equipment is multi-select: render each entry as a link when tied to a live
  // Equipment record; legacy free-text (no equipmentId) keeps its flat label.
  // Falls back to the single `equipment` string for presets saved before the
  // equipmentList migration.
  {
    const eqList = (Array.isArray(t.equipmentList) && t.equipmentList.length)
      ? t.equipmentList
      : (t.equipment ? [{ name: t.equipment, equipmentId: t.equipmentId || '' }] : []);
    const refHtml = eqList.filter(e => e && e.name)
      .map(e => (typeof equipmentRefHtml === 'function')
        ? equipmentRefHtml(e.name, e.equipmentId, { withGlyph: false })
        : esc(e.name))
      .join(', ');
    if (refHtml) conditions.push({ label: 'Equipment', value: refHtml, icon: '<span class="fl-gear" aria-hidden="true"></span>' });
  }

  document.getElementById('content').innerHTML = `
    <div class="breadcrumb">
      <a onclick="navigate('procedure-templates')">Step Presets</a>
      <span class="sep">›</span>
      <span>${safeName}</span>
    </div>

    <div class="card">
      <div class="card-body">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
          <div style="min-width:0;flex:1">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <span onclick="event.stopPropagation()">${typeof favStarHtml === 'function' ? favStarHtml('procedureTemplate', t.id) : ''}</span>
              <h1 style="margin:0;font-size:22px;font-weight:600">${safeName}</h1>
              ${t.industry ? `<span class="badge badge-blue fl-val" style="cursor:pointer" onclick="navigate('procedure-templates');setTimeout(()=>{ const i=document.getElementById('ptmpl-search'); if(i){ i.value='${escJsAttr(t.industry||'')}'; _ptmplSearchQuery='${escJsAttr(t.industry||'')}'; filterProcedureTemplates(); }},80)" title="Filter list to ${esc(t.industry)} presets">${esc(t.industry)}</span>` : ''}
            </div>
            ${t.uid ? `<div style="font-family:monospace;font-size:11.5px;color:var(--text-muted);margin-top:6px">${esc(t.uid)}</div>` : ''}
          </div>
        </div>
      </div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-header"><h2>Procedure</h2></div>
      <div class="card-body">
        ${t.description ? `<div style="white-space:pre-wrap;font-size:13.5px;line-height:1.55;color:var(--text)">${esc(t.description)}</div>` : '<div style="color:var(--text-muted);font-style:italic;font-size:13px">No description provided.</div>'}
      </div>
    </div>

    ${conditions.length ? `
    <div class="card" style="margin-top:16px">
      <div class="card-header"><h2>Process Conditions</h2></div>
      <div class="card-body">
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:14px">
          ${conditions.map(c => `
            <div style="display:flex;align-items:center;gap:10px;padding:10px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px">
              <span style="font-size:20px">${c.icon}</span>
              <div style="min-width:0">
                <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px;font-weight:600">${c.label}</div>
                <div style="font-size:14px;font-weight:500;margin-top:2px;color:var(--text)">${c.value}</div>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    </div>
    ` : ''}

    ${t.notes ? `
    <div class="card" style="margin-top:16px">
      <div class="card-header"><h2>Notes / Critical Points</h2></div>
      <div class="card-body">
        <div style="white-space:pre-wrap;font-size:13px;line-height:1.55;color:var(--text)">${esc(t.notes)}</div>
      </div>
    </div>
    ` : ''}

    ${typeof instrumentsCardHtml === 'function' ? instrumentsCardHtml(t.instruments) : ''}

    ${typeof attachSectionHtml === 'function' ? attachSectionHtml('procedureTemplate', t.id) : ''}

    ${typeof renderNotebookHtml === 'function' ? renderNotebookHtml('procedureTemplate', t.id) : ''}

    ${typeof flHistoryPanelHtml === 'function' ? flHistoryPanelHtml('procedureTemplate', t.id, { card: true }) : ''}
  `;

  // Populate the attachments list async (IDB) — same pattern as the
  // other detail pages.
  if (typeof attachRenderInto === 'function') {
    requestAnimationFrame(() => {
      attachRenderInto(`attach-list-${t.id}`, 'procedureTemplate', t.id);
    });
  }
}

// Apply a template's fields into the open Step modal's inputs.
function applyProcedureTemplate(templateId) {
  const t = getProcedureTemplate(templateId);
  if (!t) return;
  const set = (id, val) => { const el = document.getElementById(id); if (el != null) el.value = val == null ? '' : val; };
  set('st-desc',  t.description || '');
  set('st-dur',   t.duration ?? '');
  set('st-temp',  t.temperature ?? '');
  // Equipment: a preset can now list several pieces (equipmentList). Carry them
  // ALL into the step. The batch step modal still uses the single #st-eq input
  // (take the first); the formula step modal uses the multi chip picker
  // (#st-eq-chips) — append every preset entry not already present.
  const presetEquip = (Array.isArray(t.equipmentList) && t.equipmentList.length)
    ? t.equipmentList.filter(e => e && e.name)
    : (t.equipment ? [{ name: t.equipment, equipmentId: t.equipmentId || '' }] : []);
  const stEq = document.getElementById('st-eq');
  if (stEq) {
    const first = presetEquip[0] || { name: '', equipmentId: '' };
    stEq.value = first.name || '';
    // Also propagate the linked Equipment id so the step inherits the preset's
    // library link without the user re-picking it.
    stEq.dataset.equipmentId = first.equipmentId || '';
    if (typeof _eqPickerLink === 'function') _eqPickerLink(stEq);
  }
  const eqChips = document.getElementById('st-eq-chips');
  if (eqChips && presetEquip.length && typeof _stepEquipmentChipHtml === 'function') {
    let added = false;
    presetEquip.forEach(e => {
      const id = e.equipmentId || '';
      const already = id
        ? eqChips.querySelector(`[data-eq-id="${id}"]`)
        : [...eqChips.querySelectorAll('[data-eq-name]')].some(el => (el.getAttribute('data-eq-name') || '').trim().toLowerCase() === e.name.trim().toLowerCase());
      if (!already) { eqChips.insertAdjacentHTML('beforeend', _stepEquipmentChipHtml(e.name, id)); added = true; }
    });
  }
  set('st-rpm',   t.rpm ?? '');
  set('st-notes', t.notes || '');
}

// ============================================================
// EXAMPLES PICKER — "Examples" modal
// ============================================================
// Mirrors the Test Panels examples picker. The curated content lives in
// data/step-preset-examples.json, fetched lazily on first open and
// cached for the session.
//
// Like the test-panels picker, the modal is loud about "these are
// EXAMPLES, not validated SOPs." Imported presets keep their original
// description verbatim — the example framing is conveyed at the picker
// modal level, not baked into the preset record (presets are smaller +
// more self-contained than test panels, so the disclaimer carries less
// long-term value once the preset is in the user's library).
//
// Multi-select + "Import selected" mirrors the templates picker so the
// pattern is consistent. Industry filter chips at the top let the user
// narrow to one industry; the search input narrows further.

let _ptmplExamplesCache = null;          // { _meta, industries, presets }
let _ptmplExamplesSelectedKeys = new Set();
let _ptmplExamplesPreviewKey = null;
let _ptmplExamplesIndustryFilter = null; // null = all
let _ptmplExamplesSearchQuery = '';
let _ptmplExamplesHideInLib = false;     // "Hide the N already in your library"
// Remember the most-recently-imported preset id so the post-import
// re-render can scroll it into view (matches the duplicate-template UX).
let _ptmplLastImportedId = null;

async function _loadProcedureExamples() {
  if (_ptmplExamplesCache) return _ptmplExamplesCache;
  try {
    const res = await fetch('data/step-preset-examples.json', { cache: 'reload' });
    if (!res.ok) throw new Error('fetch failed: ' + res.status);
    _ptmplExamplesCache = await res.json();
    return _ptmplExamplesCache;
  } catch (e) {
    console.error('Failed to load example step presets', e);
    return null;
  }
}

async function openProcedureExamplesPicker() {
  _ptmplExamplesSelectedKeys = new Set();
  _ptmplExamplesPreviewKey = null;
  _ptmplExamplesIndustryFilter = null;
  _ptmplExamplesSearchQuery = '';
  _ptmplExamplesHideInLib = false;
  if (typeof flExResetSession === 'function') flExResetSession();
  // Loading placeholder first so the click feels instant — body is
  // replaced once the fetch resolves.
  showModal('⊞ Example step presets', `<div style="padding:40px;text-align:center;color:var(--dk-muted, #64748b)">Loading examples…</div>`, () => _importSelectedProcedureExamples(), /*wide*/ true, null, '⇣ Import selected');
  const data = await _loadProcedureExamples();
  const modalBody = document.querySelector('.modal-body');
  if (!modalBody) return; // modal closed while loading
  if (!data) {
    modalBody.innerHTML = `<div style="padding:40px;text-align:center;color:var(--dk-red-fg, #b91c1c)">Couldn't load examples. Check the browser console for details.</div>`;
    return;
  }
  modalBody.innerHTML = _renderProcedureExamplesPickerBody(data);
}

function _ptmplExamplesFilterList(data) {
  let list = data.presets || [];
  if (_ptmplExamplesIndustryFilter) {
    list = list.filter(p => p.industry === _ptmplExamplesIndustryFilter);
  }
  const q = (_ptmplExamplesSearchQuery || '').trim().toLowerCase();
  if (q) {
    list = list.filter(p => {
      const fields = [p.name, p.industry, p.description, p.equipment, p.notes].filter(Boolean).join(' ').toLowerCase();
      return fields.includes(q);
    });
  }
  if (_ptmplExamplesHideInLib) { const idx = flExLibIndex(db.procedureTemplates); list = list.filter(p => !flExInLib(p, idx)); }
  return flExSort(list, data.industries, p => p.industry);
}

// One example row (build 32r: shared by the body render and the search
// refresh, which used to carry two copies of this markup).
function _ptmplExampleRowHtml(p, idx) {
  const checked = _ptmplExamplesSelectedKeys.has(p.key);
  const isPreview = _ptmplExamplesPreviewKey === p.key;
  const inLib = flExInLib(p, idx);
  const safe = escJsAttr(p.key);
  const condBits = [];
  if (p.duration)    condBits.push(`⏱︎ ${p.duration} min`);
  if (flHasNum(p.temperature)) condBits.push(`${p.temperature}°C`);
  if (p.rpm)         condBits.push(`<span class="fl-ar fl-redo" aria-hidden="true"></span> ${p.rpm} RPM`);
  return `<div class="ptmpl-ex-row${isPreview ? ' preview' : ''}${inLib ? ' fl-ex-row-inlib' : ''}" data-key="${esc(p.key)}" onclick="_ptmplExamplesPreview('${safe}')" style="display:flex;gap:10px;padding:10px 12px;cursor:pointer;border-radius:6px;border:1px solid ${isPreview ? '#bfdbfe' : 'transparent'};background:${isPreview ? 'var(--dk-blue-bg, #eff6ff)' : (checked ? 'var(--dk-amber-bg, #fffbeb)' : 'transparent')};margin-bottom:4px">
      <input type="checkbox" ${checked ? 'checked' : ''} onclick="event.stopPropagation();_ptmplExamplesToggle('${safe}')" style="margin-top:2px;width:14px;height:14px;cursor:pointer" />
      <div style="flex:1;min-width:0">
        <div style="font-size:13px;font-weight:600;color:var(--dk-text, #0f172a);line-height:1.3">${esc(p.name)}${inLib ? flExInLibBadgeHtml() : ''}</div>
        <div style="font-size:11.5px;color:var(--dk-muted, #64748b);line-height:1.4;margin-top:2px">${esc(p.description || '')}</div>
        <div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:3px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <span>${esc(p.industry)}</span>
          ${condBits.length ? `<span style="color:var(--dk-dim, #cbd5e1)">·</span><span>${condBits.join(' · ')}</span>` : ''}
        </div>
      </div>
    </div>`;
}

function _ptmplExamplesListHtml(presets) {
  const idx = flExLibIndex(db.procedureTemplates);
  return flExListHtml(presets, !_ptmplExamplesIndustryFilter, p => p.industry, p => _ptmplExampleRowHtml(p, idx));
}

function _ptmplExamplesSetHideInLib(on) {
  _ptmplExamplesHideInLib = !!on;
  // Hidden rows must not be imported unseen: hiding un-ticks them (32w).
  if (on && _ptmplExamplesCache) { const idx = flExLibIndex(db.procedureTemplates); (_ptmplExamplesCache.presets || []).forEach(x => { if (flExInLib(x, idx)) _ptmplExamplesSelectedKeys.delete(x.key); }); }
  _ptmplExamplesPreviewKey = null;
  const body = document.querySelector('.modal-body');
  if (body && _ptmplExamplesCache) body.innerHTML = _renderProcedureExamplesPickerBody(_ptmplExamplesCache);
}

function _renderProcedureExamplesPickerBody(data) {
  const presets = _ptmplExamplesFilterList(data);
  const selCount = _ptmplExamplesSelectedKeys.size;

  // Industry filter pills — counts reflect the unfiltered library
  const pills = [
    { key: null, label: `All (${data.presets.length})` },
    ...data.industries.map(ind => ({
      key: ind,
      label: `${ind} (${data.presets.filter(p => p.industry === ind).length})`,
    })),
  ].map(p => {
    const on = (_ptmplExamplesIndustryFilter || null) === (p.key || null);
    const safe = p.key ? escJsAttr(p.key) : '';
    return `<button class="ing-filter-chip${on ? ' on' : ''}" onclick="_ptmplExamplesSetIndustry(${p.key ? `'${safe}'` : 'null'})">${esc(p.label)}</button>`;
  }).join('');

  // Preset list (left column): grouped by industry in the All view.
  const listItems = _ptmplExamplesListHtml(presets);
  const _libIdx = flExLibIndex(db.procedureTemplates);
  const _nInLib = (data.presets || []).filter(p => flExInLib(p, _libIdx)).length;

  // Preview (right column) — auto-pick first item if none selected
  const previewPreset = presets.find(p => p.key === _ptmplExamplesPreviewKey) || presets[0];
  if (previewPreset && !_ptmplExamplesPreviewKey) _ptmplExamplesPreviewKey = previewPreset.key;
  const previewHtml = previewPreset ? _renderProcedureExamplePreview(previewPreset) :
    `<div style="padding:30px;text-align:center;color:var(--dk-faint, #94a3b8);font-size:12.5px">No presets match the current filter.</div>`;

  return `
    <!-- Loud disclaimer — sets expectations before any browsing happens -->
    <div style="padding:10px 14px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:8px;margin-bottom:14px;font-size:12px;color:var(--dk-amber-fg, #78350f);line-height:1.5">
      <strong><span class="fl-warn" aria-hidden="true"></span> These are example starting points, not validated SOPs.</strong>
      Equipment, durations, temperatures, and mixing speeds depend on your specific scale and formula. <strong>Verify every parameter against your own equipment and process knowledge before using in production.</strong>
    </div>

    <!-- Industry filter pills -->
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">${pills}</div>

    <!-- Search row — matches name / industry / description / equipment / notes -->
    <div style="margin-bottom:10px;display:flex;align-items:center;gap:12px">
      <input id="ptmpl-ex-search" type="text" placeholder="Search presets…" value="${esc(_ptmplExamplesSearchQuery)}" oninput="_ptmplExamplesSetSearch(this.value)" style="flex:1;min-width:0;padding:6px 10px;border:1px solid var(--border);border-radius:10px;font-size:13px" />
      ${flExLibToggleHtml(_nInLib, _ptmplExamplesHideInLib, '_ptmplExamplesSetHideInLib')}
    </div>

    <!-- Two-column layout: list | preview. Both columns scroll independently.
         The fixed height (not max-height) on the grid plus min-height:0 on
         each column lets grid items respect overflow — without it, items
         default to min-height:auto and grow to fit content, turning the
         modal body into the only scroll container. Matches the templates
         picker scroll-containment fix from commit 0e8c933. -->
    <div style="display:grid;grid-template-columns:minmax(280px,1fr) minmax(360px,1.4fr);gap:14px;height:55vh;min-height:300px">
      <div id="ptmpl-ex-list" style="overflow-y:auto;min-height:0;border:1px solid var(--border);border-radius:8px;padding:6px;background:var(--dk-subtle, #fafbff)">
        ${listItems || `<div style="padding:20px;text-align:center;color:var(--dk-faint, #94a3b8)">No presets match the current filter.</div>`}
      </div>
      <div id="ptmpl-ex-preview" style="overflow-y:auto;min-height:0;border:1px solid var(--border);border-radius:8px;padding:14px;background:var(--dk-surface, #fff)">
        ${previewHtml}
      </div>
    </div>

    <!-- Selection summary -->
    <div style="margin-top:12px;padding:8px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px;font-size:12px;color:var(--dk-text-3, #475569);display:flex;align-items:center;gap:10px">
      <strong id="ptmpl-ex-selcount" style="color:${selCount ? 'var(--dk-sky-fg, #0369a1)' : 'var(--dk-faint, #94a3b8)'}">${selCount}</strong>
      <span id="ptmpl-ex-selword">preset${selCount === 1 ? '' : 's'} selected for import.</span>
      <span style="margin-left:auto;color:var(--dk-faint, #94a3b8);font-size:11px">Imported presets become regular entries you can edit, rename, or delete.</span>
    </div>
  `;
}

function _renderProcedureExamplePreview(preset) {
  if (!preset) return '';
  const condRows = [];
  if (preset.duration != null)    condRows.push(['Duration',    `${preset.duration} min`]);
  if (preset.temperature != null) condRows.push(['Temperature', `${preset.temperature} °C`]);
  if (preset.rpm != null)         condRows.push(['Mixing speed', `${preset.rpm} RPM`]);
  if (preset.equipment)           condRows.push(['Equipment',   preset.equipment]);
  const condHtml = condRows.length ? `
    <table style="width:100%;border-collapse:collapse;margin-top:8px">
      <tbody>${condRows.map(([k, v]) => `<tr>
        <td style="padding:4px 8px;font-size:11.5px;color:var(--dk-muted, #64748b);width:38%;vertical-align:top">${esc(k)}</td>
        <td style="padding:4px 8px;font-size:12px;color:var(--dk-text, #0f172a)">${esc(String(v))}</td>
      </tr>`).join('')}</tbody>
    </table>` : '';
  return `
    <div style="margin-bottom:6px;display:flex;align-items:flex-start;justify-content:space-between;gap:10px">
      <div style="min-width:0;flex:1">
        <div style="font-size:14px;font-weight:600;color:var(--dk-text, #0f172a)">${esc(preset.name)}${flExInLib(preset, flExLibIndex(db.procedureTemplates)) ? flExInLibBadgeHtml() : ''}</div>
        <div style="font-size:11.5px;color:var(--dk-muted, #64748b);margin-top:3px;line-height:1.4">${esc(preset.description || '')}</div>
      </div>
      <span class="badge badge-blue fl-val" style="font-size:11px;white-space:nowrap">${esc(preset.industry)}</span>
    </div>
    ${condHtml}
    ${preset.notes ? `<div style="margin-top:10px;padding:8px 10px;background:var(--dk-subtle, #f8fafc);border-left:3px solid var(--dk-line, #cbd5e1);border-radius:4px;font-size:11.5px;color:var(--dk-text-3, #475569);line-height:1.5">
      <strong style="color:var(--dk-text-2, #334155)">Notes:</strong> ${esc(preset.notes)}
    </div>` : ''}
    <div style="margin-top:10px;padding:6px 10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:11px;color:var(--dk-amber-fg, #78350f)">
      Verify equipment, duration, temperature, and RPM against your own process before relying on this preset.
    </div>`;
}

function _ptmplExamplesSetIndustry(industry) {
  _ptmplExamplesIndustryFilter = industry || null;
  // Reset preview to first preset of the new filter
  _ptmplExamplesPreviewKey = null;
  const body = document.querySelector('.modal-body');
  if (body && _ptmplExamplesCache) body.innerHTML = _renderProcedureExamplesPickerBody(_ptmplExamplesCache);
}

function _ptmplExamplesSetSearch(q) {
  _ptmplExamplesSearchQuery = q || '';
  // Re-render only the list + preview region. Avoid replacing the whole
  // modal body so the search input keeps focus + caret position as the
  // user types.
  if (!_ptmplExamplesCache) return;
  const presets = _ptmplExamplesFilterList(_ptmplExamplesCache);
  // Pick a sensible preview: keep the current one if it still matches,
  // else first of the filtered set.
  if (!presets.find(p => p.key === _ptmplExamplesPreviewKey)) {
    _ptmplExamplesPreviewKey = presets[0]?.key || null;
  }
  const listEl = document.getElementById('ptmpl-ex-list');
  if (listEl) {
    listEl.innerHTML = _ptmplExamplesListHtml(presets) || `<div style="padding:20px;text-align:center;color:var(--dk-faint, #94a3b8)">No presets match.</div>`;
  }
  const previewEl = document.getElementById('ptmpl-ex-preview');
  if (previewEl) {
    const preview = presets.find(p => p.key === _ptmplExamplesPreviewKey);
    previewEl.innerHTML = preview ? _renderProcedureExamplePreview(preview) :
      `<div style="padding:30px;text-align:center;color:var(--dk-faint, #94a3b8);font-size:12.5px">No presets match.</div>`;
  }
}

function _ptmplExamplesPreview(key) {
  _ptmplExamplesPreviewKey = key;
  // Surgical update: refresh just the preview pane + the row-highlight
  // border in the left list. Don't re-render the whole modal body —
  // resetting the list scroll position after every click would be
  // jarring. Matches the test-panel picker pattern from commit 0e8c933.
  if (!_ptmplExamplesCache) return;
  const presets = _ptmplExamplesFilterList(_ptmplExamplesCache);
  const preview = presets.find(p => p.key === key);
  const previewEl = document.getElementById('ptmpl-ex-preview');
  if (previewEl && preview) {
    previewEl.innerHTML = _renderProcedureExamplePreview(preview);
    previewEl.scrollTop = 0;
  }
  document.querySelectorAll('.ptmpl-ex-row').forEach(row => {
    const rowKey = row.getAttribute('data-key');
    const isPreview = rowKey === key;
    const isSelected = _ptmplExamplesSelectedKeys.has(rowKey);
    row.style.background = isPreview ? 'var(--dk-blue-bg, #eff6ff)' : (isSelected ? 'var(--dk-amber-bg, #fffbeb)' : 'transparent');
    row.style.borderColor = isPreview ? 'var(--dk-blue-line, #bfdbfe)' : 'transparent';
  });
}

function _ptmplExamplesToggle(key) {
  if (_ptmplExamplesSelectedKeys.has(key)) _ptmplExamplesSelectedKeys.delete(key);
  else _ptmplExamplesSelectedKeys.add(key);
  const ex = (_ptmplExamplesCache?.presets || []).find(p => p.key === key);
  flExWarnIfInLib(ex, flExLibIndex(db.procedureTemplates), _ptmplExamplesSelectedKeys.has(key));
  // Surgical update: just refresh row backgrounds + the selection
  // summary. No body re-render so scroll positions persist.
  document.querySelectorAll('.ptmpl-ex-row').forEach(row => {
    const rowKey = row.getAttribute('data-key');
    const isPreview = _ptmplExamplesPreviewKey === rowKey;
    const isSelected = _ptmplExamplesSelectedKeys.has(rowKey);
    row.style.background = isPreview ? 'var(--dk-blue-bg, #eff6ff)' : (isSelected ? 'var(--dk-amber-bg, #fffbeb)' : 'transparent');
    const cb = row.querySelector('input[type="checkbox"]');
    if (cb) cb.checked = isSelected;
  });
  const sel = document.getElementById('ptmpl-ex-selcount');
  if (sel) {
    const n = _ptmplExamplesSelectedKeys.size;
    sel.textContent = String(n);
    sel.style.color = n ? 'var(--dk-sky-fg, #0369a1)' : 'var(--dk-faint, #94a3b8)';
    const lbl = document.getElementById('ptmpl-ex-selword');
    if (lbl) lbl.textContent = `preset${n === 1 ? '' : 's'} selected for import.`;
  }
}

function _importSelectedProcedureExamples() {
  if (!_ptmplExamplesCache || !_ptmplExamplesSelectedKeys.size) {
    flRefuse('Tick at least one preset to import.');
    return false; // keep modal open
  }
  const picks = _ptmplExamplesCache.presets.filter(p => _ptmplExamplesSelectedKeys.has(p.key));
  let imported = 0;
  let lastId = null;
  picks.forEach(preset => {
    // Map cleanly into the existing schema. Drop the picker-only `key`
    // field; everything else lands as-is.
    const created = createProcedureTemplate({
      exampleKey: preset.key,   // "In library" survives a later rename (32r)
      name: preset.name,
      industry: preset.industry,
      description: preset.description || '',
      duration: preset.duration ?? null,
      temperature: preset.temperature ?? null,
      equipment: preset.equipment || '',
      rpm: preset.rpm ?? null,
      notes: preset.notes || '',
    });
    if (created) lastId = created.id;
    imported++;
  });
  _ptmplLastImportedId = lastId;
  toast(`Imported ${imported} example preset${imported === 1 ? '' : 's'} into your Step Presets library.\n\nEach is editable like any other preset — verify equipment, durations, and temperatures against your own process before using in production.`);
  renderProcedureTemplates();
  // Scroll the most recently imported preset into view + flash highlight.
  // Mirrors duplicateTemplateUI in templates.js.
  if (_ptmplLastImportedId) {
    const targetId = _ptmplLastImportedId;
    requestAnimationFrame(() => {
      const matches = document.querySelectorAll(`[data-row-id="${targetId}"]`);
      const row = [...matches].find(el => el.offsetParent !== null) || matches[0];
      if (!row) return;
      row.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (typeof flPaintRowFlash === 'function') flPaintRowFlash(row, FL_RETURN_FLASH, 'background-color 0.6s', 2500);
    });
  }
  return true; // close modal
}
