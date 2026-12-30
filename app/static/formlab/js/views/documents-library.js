// ============================================================
// DOCUMENTS LIBRARY — a read-only, workspace-wide view of every uploaded
// file, so documents aren't only reachable through their parent entity.
// Aggregates THREE stores (pure aggregation — no new store, no migration):
//   1. ingredient.documents[]  — SDS / PDS / CoA / Other  (downloadIngredientDoc)
//   2. db.attachments[]        — test-result attachments   (openAttachment)
//   3. notebookEntries[].attachments[] — notebook files    (openNotebookAttachment)
// Reuses DOC_TYPES, ingDocuments, docExpiryStatus, the expiry-badge helper.
// ============================================================

// Multi-select filter sets (empty = all), matching the other library views.
let _docLibFilter = { types: new Set(), expiries: new Set(), fmts: new Set(), q: '' };
// Quick-filter tile above the table (one at a time; null = none). 'missing' and
// 'lotcoa' are not document filters: they open a list (ingredients without an
// SDS / in-stock lots without a CoA) under the tiles instead.
const _DOCLIB_PANEL_KPIS = new Set(['missing', 'lotcoa']);
let _docLibKpi = null;
const _DOCLIB_RECENT_DAYS = 7;
// Pure predicate for a document tile. statusOf(doc) → docExpiryStatus shape.
function _docLibKpiMatch(it, key, now, statusOf) {
  if (key === 'recent') {
    const t = it.uploadedAt ? new Date(it.uploadedAt).getTime() : NaN;
    return Number.isFinite(t) && (now - t) <= _DOCLIB_RECENT_DAYS * 86400000 && t <= now + 60000;
  }
  if (!it.doc) return false;   // expiry only exists on ingredient documents
  const st = statusOf(it.doc).status;
  if (key === 'expired') return st === 'expired';
  if (key === 'soon') return st === 'soon';
  if (key === 'noexp') return st === 'none' && (it.typeKey === 'SDS' || it.typeKey === 'COA');
  return true;
}
let _docLibNotesBack = false;
function _docLibSetKpi(key) {
  // Back from the notes, the tile flashes (Jun, 14 Dec), as a folder does.
  if (key === 'notes') { if (typeof openNotebookFeed === 'function') { _docLibNotesBack = true; openNotebookFeed(); } return; }
  _docLibKpi = (_docLibKpi === key) ? null : key;
  renderDocumentsLibrary();
}
// Zebra-band the visible document rows.
function _stripeDocRows() { flStripeRows('#doclib-table tbody'); }

// Light re-render of just the rows + title (keeps the toolbar, the focused
// Smart Search field, and an open filter modal in place).
function _docLibRefreshRows() {
  _docLibSmartStatus();
  const tb = document.getElementById('doclib-rows');
  // A redraw (a column change, a filter) keeps what was selected, as long as it's still listed.
  const keep = tb && typeof getBulkSelected === 'function' ? new Set(getBulkSelected('doclib-rows')) : null;
  if (tb) tb.innerHTML = _docLibRowsHtml();
  if (keep && keep.size) { tb.querySelectorAll('.bulk-row-cb').forEach(cb => { if (keep.has(cb.value)) cb.checked = true; }); if (typeof bulkCbChange === 'function') bulkCbChange('doclib-rows'); }
  const fg = document.getElementById('doclib-folders'); if (fg) fg.innerHTML = _docFoldersHtml();
  const cg = document.getElementById('doclib-cards');
  if (cg) { cg.innerHTML = _docLibCardsInnerHtml(); _docLibLoadThumbs(); }
  setTimeout(_docHdrScan, 0);
  if (typeof applyColConfig === 'function') applyColConfig('doclib-table', 'documents');
  _stripeDocRows();
  if (typeof _bulkUpdateBar === 'function') _bulkUpdateBar('doclib-rows');
  const all = _docLibAll(); const shown = _docLibFiltered().length;
  const pt = document.getElementById('page-title');
  if (pt) pt.textContent = (shown !== all.length) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.text.assigned.0e90813cf8", { defaultValue: "Documents ({{p0}} of {{p1}})", p0: shown, p1: all.length }) : (`Documents (${shown} of ${all.length})`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.text.assigned.ba92495d35", { defaultValue: "Documents ({{p0}})", p0: all.length }) : (`Documents (${all.length})`));
}

// Status line under the search box (smart query active / parse error / unknown field).
function _docLibSmartStatus() {
  if (typeof _renderSmartStatusInto !== 'function') return;
  const rawQ = (_docLibFilter.q || '').trim();
  const state = (rawQ && typeof runSmartFilter === 'function')
    ? runSmartFilter(rawQ, [], _smartDocumentView, _smartDocumentVocab) : { isSmart: false };
  _renderSmartStatusInto('doclib-search-status', state);
}

// ---- Filter modal (Type / Format / Expiry) — mirrors the other library views. ----
function _docLibActiveFilterCount() {
  return _docLibFilter.types.size + _docLibFilter.fmts.size + _docLibFilter.expiries.size;
}
function _docLibFilterChips(field, options) {
  const set = _docLibFilter[field];
  return options.map(([v, label]) => {
    const on = set.has(v);
    const safe = escJsAttr(v);
    return `<button class="ing-filter-chip${on ? ' on' : ''}" onclick="_docLibToggleFilter('${field}','${safe}')">${esc(label)}</button>`;
  }).join('');
}
function _docLibFilterBodyHtml() {
  const typeOpts = (typeof DOC_TYPES !== 'undefined' ? Object.entries(DOC_TYPES).map(([k, m]) => [k, m.abbr]) : [])
    .concat([['TEST', 'Test'], ['NOTE', 'Notebook'], ['FILE', 'Upload']]);
  const canExpiry = _docLibCanExpiry();
  return `<div class="ing-filter-row">
    <div class="ing-filter-group"><span class="ing-filter-label">Type</span><div class="ing-filter-chips">${_docLibFilterChips('types', typeOpts)}</div></div>
    <div class="ing-filter-group"><span class="ing-filter-label">Format</span><div class="ing-filter-chips">${_docLibFilterChips('fmts', [['pdf', 'PDF'], ['image', 'Image']])}</div></div>
    ${canExpiry ? `<div class="ing-filter-group"><span class="ing-filter-label">Expiry</span><div class="ing-filter-chips">${_docLibFilterChips('expiries', [['current', 'Valid'], ['soon', 'Expiring soon'], ['expired', 'Expired'], ['none', 'No expiry']])}</div></div>` : ''}
    <div class="ing-filter-group" style="margin-left:auto"><button class="btn btn-secondary btn-sm" onclick="clearDocFilters()">× Clear all</button></div>
  </div>`;
}
function _docLibToggleFilter(field, value) {
  const set = _docLibFilter[field];
  if (!set) return;
  if (set.has(value)) set.delete(value);
  else set.add(value);
  _docLibRefreshRows();
  _docLibRefreshFilterUI();
}
function toggleDocFilterRow() {
  if (document.getElementById('doc-filter-overlay')) { closeDocFilterOverlay(); return; }
  flOpenFilterModal('doc-filter-overlay', 'doc-filter-body', 'Filter documents', _docLibFilterBodyHtml(), () => _updateDocFilterBadge(false));
  _updateDocFilterBadge(true);
}
function closeDocFilterOverlay() { flCloseFilterModal('doc-filter-overlay', () => _updateDocFilterBadge(false)); }
function _docLibRefreshFilterUI() {
  const body = document.getElementById('doc-filter-body');
  if (body) body.innerHTML = _docLibFilterBodyHtml();
  _updateDocFilterBadge(!!document.getElementById('doc-filter-overlay'));
}
function _updateDocFilterBadge(open) {
  const btn = document.getElementById('doc-filter-toggle');
  if (btn) _applyFilterToggleVisualState(btn, open, _docLibActiveFilterCount(), true);
}
function clearDocFilters() {
  _docLibFilter.types.clear();
  _docLibFilter.fmts.clear();
  _docLibFilter.expiries.clear();
  _docLibFilter.q = '';
  if (_docLibKpi) { _docLibKpi = null; renderDocumentsLibrary(); }
  const inp = document.getElementById('doclib-search');
  if (inp) inp.value = '';
  _docLibRefreshRows();
  _docLibRefreshFilterUI();
}

// File format from MIME (preferred) or filename extension. kind drives the
// Images/PDFs filter; label is the little badge (JPG, PNG, PDF…).
function _docFormat(it) {
  if (it.badge === 'LINK') return { kind: 'other', label: 'LINK' };   // external URL, no file format
  const m = (it.mime || '').toLowerCase();
  const raw = (String(it.name || '').split('.').pop() || '').toLowerCase();
  // Only treat it as an extension if it looks like one — else an
  // extension-less name (e.g. "Supplier portal") would become the label.
  const ext = (raw && raw.length <= 5 && /^[a-z0-9]+$/.test(raw) && raw !== String(it.name || '').toLowerCase()) ? raw : '';
  if (m.startsWith('image/') || /^(jpe?g|png|gif|webp|bmp|svg|heic|tiff?)$/.test(ext)) {
    return { kind: 'image', label: (ext || 'IMG').toUpperCase() };
  }
  if (m === 'application/pdf' || ext === 'pdf') return { kind: 'pdf', label: 'PDF' };
  return { kind: 'other', label: (ext || 'FILE').toUpperCase() };
}

function _docLibCanExpiry() {
  return (typeof hasFeature === 'function') ? hasFeature('docs.expiry') : false;
}

// Resolve a notebook entry's parent entity → label + jump target.
const _NB_DETAIL = { ingredient: 1, formulation: 1, batch: 1, sample: 1, project: 1, test: 1, testResult: 1, template: 1, parameter: 1, equipment: 1, procedureTemplate: 1 };
// Notes on a test report are 'testResult' (older ones 'test'); step presets are
// 'procedureTemplate'. Neither resolved, so their rows named no record (36c).
const _NB_DBKEY = { ingredient: 'ingredients', formulation: 'formulations', batch: 'batches', sample: 'samples', project: 'projects', test: 'testResults', testResult: 'testResults', template: 'templates', parameter: 'parameters', equipment: 'equipment', procedureTemplate: 'procedureTemplates' };
const _NB_ROUTE = { test: 'test-detail', testResult: 'test-detail', procedureTemplate: 'procedure-template-detail' };
function _nbEntity(ne) {
  const arr = db[_NB_DBKEY[ne.entityType]] || [];
  const e = arr.find(x => x && x.id === ne.entityId);
  if (!e) {
    // Its record is gone (36c): name it from Trash, or say it was deleted, and
    // don't link to a page that no longer exists.
    const tt = ne.entityType === 'test' ? 'testResult' : ne.entityType;
    const tr = (typeof flTrashEntryFor === 'function') ? flTrashEntryFor(tt, ne.entityId) : null;
    const nm = tr && tr.item ? (tr.item.name || tr.item.uid || tr.item.lotNumber || ne.entityType) + ' (in Trash)' : `deleted ${ne.entityType || 'record'}`;
    return { name: nm, jump: '' };
  }
  const name = e.name || e.reportName || e.uid || ne.entityType;
  const jump = (_NB_DETAIL[ne.entityType] && ne.entityId) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.var.98e055b96f", { defaultValue: "navigate('{{p0}}','{{p1}}')", p0: _NB_ROUTE[ne.entityType] || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.var.f4033a06ff", { defaultValue: "{{p0}}-detail", p0: ne.entityType }) : (ne.entityType + '-detail')), p1: ne.entityId }) : (`navigate('${_NB_ROUTE[ne.entityType] || ne.entityType + '-detail'}','${ne.entityId}')`)) : '';
  return { name, jump };
}

// Flatten all three stores into a common item shape.
function _docLibAll() {
  const out = [];
  // 1. Ingredient documents
  (db.ingredients || []).forEach(ing => (ing.documents || []).forEach(d => {
    const meta = (typeof DOC_TYPES !== 'undefined' && DOC_TYPES[d.docType]) ? DOC_TYPES[d.docType] : null;
    out.push({
      kind: 'ingredient', recordType: 'ingredient', typeKey: d.docType || 'OTHER', badge: meta ? meta.abbr : (d.docType || 'DOC'),
      name: d.filename, size: d.size, mime: d.type || null,
      // Opened from a DOCUMENT row, so land on the tab that holds it.
      linkLabel: ing.name || '(ingredient)', jump: `navigate('ingredient-detail',${idParams(ing.id, d.docType === 'SDS' ? 'safety' : 'documents')})`,
      open: `downloadIngredientDoc('${ing.id}','${d.id}')`,
      version: d.version, lot: d.lotNumber, source: d.source, doc: d, ingId: ing.id,
      uploadedAt: d.uploadedAt || null, addedBy: d.addedBy || null,
    });
  }));
  // 2. Test-result attachments
  (db.attachments || []).forEach(a => {
    const t = (db.testResults || []).find(x => x && x.id === a.testResultId);
    out.push({
      kind: 'test', recordType: 'test', typeKey: 'TEST', badge: 'TEST',
      name: a.fileName, size: a.fileSize, mime: a.fileType || a.mime || null,
      linkLabel: (t ? ('Test ' + (t.uid || t.id)) : 'Test') + (a.measurementParameter ? ' · ' + a.measurementParameter : ''),
      jump: t ? `navigate('test-detail',${idParams(a.testResultId, a.measurementParameter ? 'overview' : 'documents')})` : '',   // a measurement's file is in its row
      open: `openAttachment('${a.id}')`, testAttId: a.id,
      version: null, lot: null, source: null, doc: null,
      uploadedAt: a.uploadedAt || null, addedBy: a.addedBy || null,
    });
  });
  // 3. Notebook attachments
  //    A withdrawn (retracted) note's files stay on the note, not here (Jun 12-13, 39l).
  (db.notebookEntries || []).filter(ne => ne && !ne.retracted).forEach(ne => (ne.attachments || []).forEach(att => {
    const ent = _nbEntity(ne);
    out.push({
      kind: 'notebook', recordType: 'notebook', typeKey: 'NOTE', badge: 'NOTE',
      name: att.filename || att.name, size: att.size, mime: att.type || null,   // notebook files store `name` (they all read "(unnamed)" before 36c)
      linkLabel: 'Note · ' + ent.name, jump: ent.jump,
      open: `openNotebookAttachment('${ne.id}','${att.id}',false)`, nbEntryId: ne.id, nbAttId: att.id,
      version: null, lot: null, source: null, doc: null,
      uploadedAt: att.uploadedAt || null, addedBy: att.addedBy || ne.author || null,   // a note's file is its author's
    });
  }));
  // 4. Generic per-record uploads (record.fileAttachments[]) — the "⤴ Upload"
  //    files + external links scattered across formulations, ingredients,
  //    batches, samples, equipment, etc. Surfaces them in one place so they're
  //    not only reachable through their parent record. attachOpenInTab handles
  //    both kinds (opens a link, previews/downloads an upload).
  const _attColl = (typeof _ATTACH_ENTITY_COLL !== 'undefined') ? _ATTACH_ENTITY_COLL : {};
  const _attLabel = { formulation: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.object.22c2798db3", { defaultValue: "Formula" }) : ('Formula')), ingredient: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.object.ecef39af57", { defaultValue: "Ingredient" }) : ('Ingredient')), batch: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.object.720869765a", { defaultValue: "Batch" }) : ('Batch')), sample: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.object.f9303a5596", { defaultValue: "Sample" }) : ('Sample')), test: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.object.28e60f0423", { defaultValue: "Test" }) : ('Test')), project: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.object.a69d5c765a", { defaultValue: "Project" }) : ('Project')), template: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.object.cb6729ac2e", { defaultValue: "Panel" }) : ('Panel')), procedureTemplate: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.object.7784c16bc7", { defaultValue: "Procedure" }) : ('Procedure')), parameter: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.object.86e6479d4e", { defaultValue: "Parameter" }) : ('Parameter')), equipment: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.object.78222a16be", { defaultValue: "Equipment" }) : ('Equipment')), supplier: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.object.880dfef7ed", { defaultValue: "Supplier" }) : ('Supplier')), client: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.object.1ea36e98f0", { defaultValue: "Client" }) : ('Client')) };
  Object.keys(_attColl).forEach(etype => {
    (db[_attColl[etype]] || []).forEach(rec => (rec.fileAttachments || []).forEach(a => {
      const isLink = a.kind === 'link';
      out.push({
        kind: 'attachment', recordType: etype, typeKey: 'FILE', badge: isLink ? 'LINK' : 'FILE',
        name: a.name, size: isLink ? null : a.size, mime: a.mime || null,
        linkLabel: (_attLabel[etype] || etype) + ' · ' + (rec.name || rec.uid || '(record)'),
        jump: `navigate('${etype}-detail',${etype === 'sample' ? idParams(rec.id, 'documents') : `'${rec.id}'`})`,
        open: `attachOpenInTab('${a.id}')`,
        attId: a.id,   // enables bulk-select / delete from this aggregate view
        version: null, lot: null, source: null, doc: null,
        uploadedAt: a.createdAt || null,   // createdAt IS the upload time for record attachments
        addedBy: a.addedBy || null,
      });
    }));
  });
  return out;
}

// Map an item to its Type filter key (matches the chip keys).
function _docItemTypeKey(it) {
  return it.kind === 'test' ? 'TEST' : it.kind === 'notebook' ? 'NOTE' : it.kind === 'attachment' ? 'FILE' : (it.kind === 'ingredient' ? it.typeKey : null);
}
// Smart query: one flat field map per document row (see smart-search.js for
// the language). Rows are FILES, so the fields describe the file and what it
// is attached to, not the record itself.
function _smartDocumentView(it) {
  if (!it) return (typeof _smartProxy === 'function') ? _smartProxy({}) : {};
  const DAY = 86400000;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const exp = it.doc && it.doc.expiryDate ? new Date(String(it.doc.expiryDate).slice(0, 10) + 'T00:00:00') : null;
  const up = it.uploadedAt ? new Date(it.uploadedAt) : null;
  // "Formula · Name" / "Note · Name" → Name; test labels ("Test T-1 · pH") stay whole.
  const linked = (it.kind === 'attachment' || it.kind === 'notebook')
    ? String(it.linkLabel || '').replace(/^[^·]*·\s*/, '') : String(it.linkLabel || '');
  const view = {
    type:       String(it.kind === 'ingredient' ? (it.typeKey || 'OTHER') : (it.badge || '')).toUpperCase(),
    format:     _docFormat(it).kind,
    name:       it.name || '',
    file:       it.name || '',
    linked:     linked || it.linkLabel || '',
    record:     it.recordType || it.kind || '',
    lot:        it.lot || '',
    version:    it.version != null ? String(it.version) : '',
    source:     it.source || '',
    added_by:   it.addedBy || '',
    expires_in: (exp && !isNaN(exp)) ? Math.round((exp - today) / DAY) : null,
    expiry:     null,   // alias of expires_in (filled below)
    expired:    !!(exp && !isNaN(exp) && exp < today),
    age_days:   (up && !isNaN(up)) ? Math.floor((Date.now() - up.getTime()) / DAY) : null,
    size_kb:    Number.isFinite(+it.size) && it.size != null ? Math.round(+it.size / 102.4) / 10 : null,
  };
  view.expiry = view.expires_in;
  return (typeof _smartProxy === 'function') ? _smartProxy(view) : view;
}
function _smartDocumentVocab() {
  return ['type', 'format', 'name', 'file', 'linked', 'record', 'lot', 'version', 'source', 'added_by', 'expires_in', 'expiry', 'expired', 'age_days', 'size_kb'];
}

function _docLibFiltered() {
  const rawQ = (_docLibFilter.q || '').trim();
  const smart = (rawQ && typeof runSmartFilter === 'function')
    ? runSmartFilter(rawQ, [], _smartDocumentView, _smartDocumentVocab) : { isSmart: false };
  const q = smart.isSmart ? '' : rawQ.toLowerCase();
  let pred = null;
  if (smart.isSmart && !smart.error && typeof compileSmartQuery === 'function') {
    try { pred = compileSmartQuery(rawQ); } catch (_) { pred = null; }
  }
  const { types, expiries, fmts } = _docLibFilter;
  const kpi = (_docLibKpi && !_DOCLIB_PANEL_KPIS.has(_docLibKpi)) ? _docLibKpi : null;
  const now = Date.now();
  const statusOf = (typeof docExpiryStatus === 'function') ? docExpiryStatus : () => ({ status: 'none' });
  return _docLibAll().filter(it => {
    if (kpi && !_docLibKpiMatch(it, kpi, now, statusOf)) return false;
    if (types.size) { const tk = _docItemTypeKey(it); if (!tk || !types.has(tk)) return false; }
    if (expiries.size) {
      if (!it.doc) return false;   // only ingredient docs have expiry
      const st = (typeof docExpiryStatus === 'function') ? docExpiryStatus(it.doc).status : 'none';
      if (!expiries.has(st)) return false;
    }
    if (fmts.size && !fmts.has(_docFormat(it).kind)) return false;
    if (_docTreeSel.lib && _docTreeNode(it).lib !== _docTreeSel.lib) return false;
    if (_docTreeSel.item && _docTreeNode(it).item !== _docTreeSel.item) return false;
    if (pred && !pred(_smartDocumentView(it))) return false;
    if (q) {
      const hay = ((it.name || '') + ' ' + (it.linkLabel || '') + ' ' + (it.lot || '') + ' ' + (it.source || '') + ' ' + (it.badge || '') + ' ' + (it.typeKey || '') + ' ' + (it.addedBy || '')).toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function _docLibBadgeStyle(kind) {
  if (kind === 'test') return 'background:var(--dk-sky-bg, #ecfeff);color:var(--dk-sky-fg, #155e75)';
  if (kind === 'notebook') return 'background:var(--dk-amber-bg2, #fef3c7);color:var(--dk-amber-fg, #92400e)';
  if (kind === 'attachment') return 'background:var(--dk-green-bg, #f0fdf4);color:var(--dk-green-fg, #166534)';   // generic upload / link
  return 'background:var(--dk-indigo-bg, #eef2ff);color:var(--dk-indigo-fg, #3730a3)';   // ingredient
}

function _docLibSortAccessor(it, col) {
  switch (col) {
    case 'type': return it.badge;
    case 'document': return it.name;
    case 'linked': return it.linkLabel;
    case 'version': return it.version;
    case 'lot': return it.lot;
    case 'expiry': return (it.doc && it.doc.expiryDate) ? it.doc.expiryDate : '';
    case 'source': return it.source;
    case 'uploaded': return it.uploadedAt || '';   // ISO strings sort lexically
    case 'size': return (it.size != null && isFinite(it.size)) ? it.size : -1;
    default: return '';
  }
}

function _docLibRowsHtml() {
  const canExpiry = _docLibCanExpiry();
  let rows = _docLibFiltered();
  if (!rows.length) {
    return `<tr><td colspan="${canExpiry ? 10 : 9}" style="padding:24px;text-align:center;color:var(--text-muted)">No documents match these filters.</td></tr>`;
  }
  const sortKeys = (typeof getSortState === 'function') ? getSortState('documents') : [];
  if (sortKeys.length && typeof sortData === 'function') {
    rows = sortData(rows, 'documents', _docLibSortAccessor);
  } else {
    // Default (no explicit sort): expired → expiring → NEWEST uploaded first.
    // Compliance triage stays on top; the tiebreaker (and the whole list once
    // nothing is expiring) is recency, not the old alphabetical-by-linked-item —
    // which read as arbitrary. ISO uploadedAt sorts lexically; undated docs fall
    // to the bottom of their bucket. Users wanting a pure date sort click the
    // Uploaded column (persists).
    const rank = s => (s === 'expired' ? 0 : s === 'soon' ? 1 : 2);
    rows.sort((a, b) => {
      const sa = a.doc && typeof docExpiryStatus === 'function' ? docExpiryStatus(a.doc).status : 'none';
      const sb = b.doc && typeof docExpiryStatus === 'function' ? docExpiryStatus(b.doc).status : 'none';
      return rank(sa) - rank(sb) || String(b.uploadedAt || '').localeCompare(String(a.uploadedAt || ''));
    });
  }
  _docLibRowItems = rows;
  return rows.map((it, ri) => {
    const sizeStr = (it.size != null && isFinite(it.size)) ? (it.size / 1024).toFixed(0) + ' KB' : '—';
    const fmt = _docFormat(it);
    const fmtBg = fmt.kind === 'image' ? 'background:var(--dk-sky-bg, #ecfeff);color:var(--dk-sky-fg, #155e75)' : fmt.kind === 'pdf' ? 'background:var(--dk-red-bg, #fef2f2);color:var(--dk-red-fg, #991b1b)' : 'background:var(--dk-raised, #f1f5f9);color:var(--dk-text-3, #475569)';
    const fmtChip = `<span title="${esc(it.mime || fmt.label)}" style="font-size:9px;font-weight:700;border-radius:3px;padding:0 4px;margin-left:6px;${fmtBg}">${esc(fmt.label)}</span>`;
    const expiryCell = (canExpiry && it.doc && typeof _docExpiryBadgeHtml === 'function')
      ? (_docExpiryBadgeHtml(it.doc, true) || (it.doc.expiryDate ? esc(it.doc.expiryDate) : '—'))
      : (it.doc && it.doc.expiryDate ? esc(it.doc.expiryDate) : '—');
    const linkCell = it.jump
      ? `<span role="button" tabindex="0" onclick="${it.jump}" style="color:var(--primary);cursor:pointer">${esc(it.linkLabel)}</span>`
      : `<span style="color:var(--text-muted)">${esc(it.linkLabel)}</span>`;
    // Deletable rows carry a stable id + a delete path: ingredient documents
    // (ing/doc pair → docRemove) and generic record uploads (att:<id> →
    // attachDelete). Test-result & notebook attachments stay "linked" references
    // we don't delete from this aggregate view (they have their own flows), so
    // they get an empty placeholder cell to keep the columns aligned.
    const deletable = !!((it.doc && it.ingId) || it.attId);
    const bulkId = it.attId ? `att:${it.attId}` : (deletable ? `${it.ingId}:${it.doc.id}` : '');
    const bulkTd = deletable ? bulkCheckboxTd(bulkId, 'doclib-rows') : `<td class="bulk-check-col"></td>`;
    return `<tr${deletable ? ` data-row-id="${esc(bulkId)}"` : ''} data-pv-i="${ri}" ondblclick="_docViewOpen('rows', ${ri})" oncontextmenu="_docItemMenu(event, 'rows', ${ri}, this)">
      ${bulkTd}
      <td data-col="document"><img class="dl-ft-ic" src="icns-svg/filetypes/${_docFileIcon(it)}.svg" alt="" aria-hidden="true">${_docHdrTag(it)}<span class="dl-name">${esc(it.name || '(unnamed)')}</span></td>
      <td data-col="type" style="white-space:nowrap"><span style="font-size:10.5px;font-weight:700;border-radius:4px;padding:1px 6px;${_docLibBadgeStyle(it.kind)}">${esc(it.badge)}</span></td>
      <td data-col="linked">${linkCell}</td>
      <td data-col="version" style="color:var(--text-muted)">${it.version ? esc(String(it.version)) : '—'}</td>
      <td data-col="lot" style="color:var(--text-muted)">${it.lot ? esc(String(it.lot)) : '—'}</td>
      ${canExpiry ? `<td data-col="expiry" style="white-space:nowrap">${expiryCell}</td>` : ''}
      <td data-col="source" style="color:var(--text-muted)">${it.source ? esc(String(it.source)) : '—'}</td>
      <td data-col="uploaded" style="color:var(--text-muted);white-space:nowrap" title="${it.uploadedAt ? esc(new Date(it.uploadedAt).toLocaleString()) : ''}${it.addedBy ? ' · ' + esc(it.addedBy) : ''}">${it.uploadedAt ? esc(flLocalDay(it.uploadedAt)) : '—'}${it.addedBy ? `<div style="font-size:11px;max-width:180px;overflow:hidden;text-overflow:ellipsis">${esc(it.addedBy)}</div>` : ''}</td>
      <td data-col="size" style="color:var(--text-muted);white-space:nowrap;text-align:right">${sizeStr}</td>
    </tr>`;
  }).join('');
}

// Ingredients with NO SDS attached — the top compliance angle.
function _docLibMissingSdsHtml() {
  const missing = (db.ingredients || []).filter(ing =>
    (typeof ingDocuments === 'function' ? ingDocuments(ing, 'SDS') : (ing.documents || []).filter(d => d.docType === 'SDS')).length === 0
  );
  if (!missing.length) return `<div style="font-size:12.5px;color:var(--dk-green-fg, #16a34a)">✓ Every ingredient has at least one SDS.</div>`;
  const links = missing.slice(0, 200).map(ing =>
    // Missing an SDS: Safety is where you upload one.
    `<span role="button" tabindex="0" onclick="navigate('ingredient-detail',${idParams(ing.id, 'safety')})" style="color:var(--primary);cursor:pointer;font-size:12px">${esc(ing.name || '(ingredient)')}</span>`
  ).join('<span style="color:var(--border)"> · </span>');
  return `<div style="font-size:12.5px;color:var(--dk-amber-fg, #b45309);margin-bottom:6px"><span class="fl-warn" aria-hidden="true"></span> ${missing.length} ingredient${missing.length === 1 ? '' : 's'} missing an SDS</div>
    <div style="max-height:120px;overflow:auto;line-height:1.9">${links}${missing.length > 200 ? ` <span style="color:var(--text-muted)">… +${missing.length - 200} more</span>` : ''}</div>`;
}

// Tile row: clickable counts that filter the table. Expiry tiles need the
// docs.expiry feature (same gate as the Expiry column).
function _docLibKpiHtml(all, canExpiry) {
  const ings = db.ingredients || [];
  const hasSds = ing => (typeof ingDocuments === 'function' ? ingDocuments(ing, 'SDS') : (ing.documents || []).filter(d => d.docType === 'SDS')).length > 0;
  const missing = ings.filter(ing => !hasSds(ing)).length;
  const pct = ings.length ? Math.round(((ings.length - missing) / ings.length) * 100) : 100;
  const now = Date.now();
  const statusOf = (typeof docExpiryStatus === 'function') ? docExpiryStatus : () => ({ status: 'none' });
  const count = key => all.filter(it => _docLibKpiMatch(it, key, now, statusOf)).length;
  const ok = '<span class="fl-check" aria-hidden="true"></span> 0';
  // Problem tiles: red/amber when > 0, green check when clear.
  const problem = (key, label, n, tone) => ({ key, label, n, value: n ? n : ok, tone: n ? tone : 'green' });
  const tiles = [];
  if (canExpiry) {
    tiles.push(problem('expired', 'Expired', count('expired'), 'red'));
    tiles.push(problem('soon', 'Expiring in 30 days', count('soon'), 'amber'));
  }
  tiles.push(problem('missing', `Missing SDS · ${pct}% covered`, missing, 'amber'));
  if (canExpiry) tiles.push(problem('noexp', 'SDS / CoA without expiry', count('noexp'), 'amber'));
  const canLots = _docLibCanLots();
  const lotRows = canLots ? _docLibLotsMissingCoa() : [];
  if (canLots) tiles.push(problem('lotcoa', 'Lots in stock without CoA', lotRows.length, 'amber'));
  // Notes (39j): the notebook's text isn't a file, so the tile opens the notes view (Activity, notes only).
  const notesN = (db.auditLog || []).filter(e => e && e.entityType === 'note' && e.action === 'create').length;   // = the view's "Notes (N)"
  tiles.push({ key: 'notes', label: 'Notebook notes', n: notesN, value: notesN, tone: 'neutral' });
  const recentN = count('recent');
  tiles.push({ key: 'recent', label: `Added last ${_DOCLIB_RECENT_DAYS} days`, n: recentN, value: recentN, tone: 'neutral' });
  const tileFn = (typeof _invKpiTile === 'function') ? _invKpiTile
    : (label, value, tone, onclick) => `<button type="button" class="btn btn-secondary btn-sm" onclick="${onclick}">${value} ${esc(label)}</button>`;
  const row = tiles.map(t => tileFn(t.label, t.value, t.tone, `_docLibSetKpi('${t.key}')`, _docLibKpi === t.key)).join('');
  const panel = _docLibKpi === 'missing' ? _docLibMissingSdsHtml()
    : (_docLibKpi === 'lotcoa' && canLots) ? _docLibLotsMissingCoaHtml(lotRows) : '';
  const body = `<div style="display:flex;gap:8px;flex-wrap:wrap;padding-top:6px;margin-bottom:${panel ? '8px' : '0'}">${row}</div>
    ${panel ? `<div class="card" style="margin-bottom:0"><div class="card-body" style="padding:12px 16px">${panel}</div></div>` : ''}`;
  // Above the full-width list, as Inventory's (25 Oct); an open panel scrolls in its own box so the table keeps room.
  const wrap = `flex:0 0 auto;padding:10px var(--fl-pad, 24px) 6px${panel ? ';max-height:45vh;overflow:auto' : ''}`;
  if (typeof flKpiFoldHtml !== 'function') return `<div style="${wrap}">${body}</div>`;
  // Folds under "Overview" (37u); open while a tile filters the list.
  const items = tiles.map(t => ({ label: t.label, n: t.n, tone: t.tone }));
  return `<div style="${wrap}">${flKpiFoldHtml('documents', body, items, { forceOpen: !!_docLibKpi })}</div>`;
}

// ---- Lots in stock without a CoA (Pro: inventory.lots) ----
function _docLibCanLots() {
  return (typeof hasFeature === 'function') ? hasFeature('inventory.lots') : false;
}
function _docLibRestoreLotCoa(ingId, docId) {
  if (typeof restoreTrashedFileById === 'function' && restoreTrashedFileById(`file~ingredient~${ingId}~${docId}`)) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.message.toast.1cc0002852", { defaultValue: "CoA restored" }) : ('CoA restored')));
    if (typeof renderDocumentsLibrary === 'function') flKeepScroll(renderDocumentsLibrary);
  }
}
function _docLibLotsMissingCoa() {
  return (typeof lotsMissingCoa === 'function') ? lotsMissingCoa(db.lots || [], db.ingredients || []) : [];
}
function _docLibLotsMissingCoaHtml(rows) {
  if (!rows.length) return `<div style="font-size:12.5px;color:var(--dk-green-fg, #16a34a)"><span class="fl-check" aria-hidden="true"></span> Every lot in stock has a CoA.</div>`;
  const th = (t, right) => `<th style="text-align:${right ? 'right' : 'left'};padding:6px 10px;font-size:10.5px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);border-bottom:2px solid var(--border)">${t}</th>`;
  const body = rows.map(({ lot, ing, hasCoaDocs, coaInTrash }) => {
    const ingName = ing ? (ing.name || ing.uid) : '(ingredient)';
    const ingCell = ing
      ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('ingredient-detail',${idParams(ing.id, 'inventory')})" title="Open this ingredient's lots">${esc(ingName)}</a>`
      : esc(ingName);
    const rem = +(parseFloat(lot.qtyRemaining) || 0).toFixed(3);
    // A CoA already on file → link it to the lot; none yet → upload on the ingredient.
    const action = !ing ? ''
      : coaInTrash   // its linked CoA is in Trash (36g): one click brings it back, still linked
        ? `<button class="btn btn-secondary btn-sm" onclick="_docLibRestoreLotCoa('${ing.id}','${escJsAttr(coaInTrash.id)}')" title="${esc(coaInTrash.filename || 'CoA')} is in Trash; restore it and this lot is covered again">Restore CoA</button>`
      : hasCoaDocs
        ? `<button class="btn btn-secondary btn-sm" onclick="openLotAdjustModal('${lot.id}','${ing.id}')" title="Pick one of this ingredient's CoA documents for this lot">Link CoA</button>`
        : `<button class="btn btn-secondary btn-sm" onclick="navigate('ingredient-detail',${idParams(ing.id, 'documents')})" title="This ingredient has no CoA yet; upload one on its Documents tab">Upload CoA</button>`;
    return `<tr>
      <td style="padding:6px 10px">${ingCell}</td>
      <td style="padding:6px 10px;font-weight:600">${esc(lot.lotNumber || lot.uid || '')}${lot.status === 'hold' ? ' <span style="font-size:10px;color:var(--dk-amber-fg, #b45309);font-weight:600">ON HOLD</span>' : ''}${coaInTrash ? ' <span style="font-size:10px;color:var(--text-muted);font-weight:600">CoA in Trash</span>' : ''}</td>
      <td style="padding:6px 10px;text-align:right;font-variant-numeric:tabular-nums">${esc(String(rem))} ${esc(lot.unit || '')}</td>
      <td style="padding:6px 10px;color:var(--text-muted);white-space:nowrap">${esc(flLocalDay(lot.receivedDate) || '—')}</td>
      <td style="padding:6px 10px;color:var(--text-muted)">${esc(lot.supplier || '—')}</td>
      <td style="padding:6px 10px;text-align:right">${action}</td>
    </tr>`;
  }).join('');
  return `<div style="font-size:12.5px;color:var(--dk-amber-fg, #b45309);margin-bottom:8px"><span class="fl-warn" aria-hidden="true"></span> ${rows.length} lot${rows.length === 1 ? '' : 's'} in stock without a Certificate of Analysis</div>
    <div style="max-height:260px;overflow:auto">
      <table class="fl-band" style="width:100%;border-collapse:collapse;font-size:12.5px">
        <thead><tr>${th('Ingredient')}${th('Lot')}${th('Remaining', true)}${th('Received')}${th('Supplier')}${th('', true)}</tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>`;
}

function _docLibExport(kind) {
  if (kind === 'print') { if (typeof printTable === 'function') printTable('doclib-table', 'Document register'); }
  else { if (typeof exportTableCSV === 'function') exportTableCSV('doclib-table', 'document-register'); }
}

function _docLibSearchInput(v) {
  _docLibFilter.q = v;
  // Light re-render (rows only) so the Smart Search field keeps focus + caret —
  // no full re-render that would recreate the input mid-keystroke.
  _docLibRefreshRows();
}

// ---- Folder tree (Dan, 12 Dec): Library › item › documents, on/off from the Columns menu ------------------------
const _DOC_TREE_LIB = { ingredient: 'Ingredients', formulation: 'Formulas', batch: 'Batches', sample: 'Samples', test: 'Test Reports',
  project: 'Projects', equipment: 'Equipment', supplier: 'Suppliers', template: 'Test Panels', procedureTemplate: 'Step Presets',
  parameter: 'Test Methods', notebook: 'Notebook' };
const _DOC_TREE_ICON = { Ingredients: 'ingredients', Formulas: 'formulas', Batches: 'batches', Samples: 'samples', 'Test Reports': 'test-reports',
  Projects: 'file', Equipment: 'equipment', Suppliers: 'inventory', 'Test Panels': 'test-panels', 'Step Presets': 'step-presets',
  'Test Methods': 'test-methods', Notebook: 'file', Other: 'file' };
let _docTreeSel = { lib: null, item: null };
function _docTreeCollapsed() {   // folded by default on a phone, where it would take most of the screen
  let v = null; try { v = localStorage.getItem('formlab_doclib_tree_collapsed'); } catch (_) {}
  return v === '1' || (v == null && typeof window !== 'undefined' && window.innerWidth < 768);
}
function _docTreeCollapse(on) {
  try { localStorage.setItem('formlab_doclib_tree_collapsed', on ? '1' : '0'); } catch (_) {}
  const panel = document.getElementById('doclib-tree');
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (on && panel && !calm) { panel.classList.add('dlt-closing'); setTimeout(renderDocumentsLibrary, 200); return; }   // slide shut, then swap in the tab
  _docTreeAnimIn = !on && !calm;
  renderDocumentsLibrary();
}
let _docTreeAnimIn = false;
function _docTreeOn() { try { return localStorage.getItem('formlab_doclib_tree') !== '0'; } catch (_) { return true; } }   // on by default (Dan, 12 Dec)
function _docTreeSet(on) {
  try { localStorage.setItem('formlab_doclib_tree', on ? '1' : '0'); } catch (_) {}
  if (!on) _docTreeSel = { lib: null, item: null };
  // Ticked from the Columns menu: keep the menu open (Dan, 12 Dec). The page redraw would replace the ⚙ the menu hangs
  // from, so put the old ⚙ back in place of the new one.
  const menuOpen = !!document.getElementById('col-picker');
  const oldBtn = menuOpen ? document.querySelector('#content .ing-cols-btn button') : null;
  window._fldHoldOpen = menuOpen;
  renderDocumentsLibrary();
  const newBtn = oldBtn && document.querySelector('#content .ing-cols-btn button');
  if (newBtn && newBtn !== oldBtn) newBtn.replaceWith(oldBtn);
  if (menuOpen) requestAnimationFrame(() => requestAnimationFrame(() => { window._fldHoldOpen = false; }));
}
// The Columns menu's control (shown above the column list on the Documents page only).
function _docTreeControlHtml(view) {
  if (view !== 'documents') return '';
  return `<label><input type="checkbox" ${_docTreeOn() ? 'checked' : ''} onchange="_docTreeSet(this.checked)" style="width:14px;height:14px;margin:0"> Libraries</label>`;
}
// Where a document files: its library (the record type) and its item (the record).
function _docTreeNode(it) {
  const lib = _DOC_TREE_LIB[it.recordType] || 'Other';
  let item = String(it.linkLabel || '(none)');
  if (it.kind === 'attachment' || it.kind === 'notebook') item = item.replace(/^[^·]*·\s*/, '');   // "Formula · X" → "X"
  if (it.kind === 'test') item = item.replace(/\s*·.*$/, '');                                       // "Test T-12 · pH" → "Test T-12"
  return { lib, item };
}
function _docTreeHtml() {
  const all = _docLibAll();
  const libs = new Map();
  all.forEach(it => {
    const n = _docTreeNode(it);
    if (!libs.has(n.lib)) libs.set(n.lib, new Map());
    const items = libs.get(n.lib);
    if (!items.has(n.item)) items.set(n.item, []);
    items.get(n.item).push(it);
  });
  const pick = (lib, item) => { const c = `_docTreePick(${lib == null ? 'null' : `'${escJsAttr(lib)}'`}, ${item == null ? 'null' : `'${escJsAttr(item)}'`})`; return `onpointerdown="if(event.button===0)${c}" onclick="if(event.detail===0)${c}"`; };
  let h = `<div class="dlt-head"><span class="dlt-title">Libraries</span><button class="asm-sidebar-close" onclick="_docTreeCollapse(true)" aria-label="Collapse libraries">‹</button></div>`
    + `<button type="button" class="dlt-row dlt-root${!_docTreeSel.lib ? ' on' : ''}" ${pick(null, null)}><img class="dlt-ic" src="icns-svg/menu-bar/file.svg?v=8f35aeef55" alt="">Attached Documents<span class="dlt-n">${all.length}</span></button>`;
  // Libraries only (Dan, 12 Dec): the records inside a library open as folders in the main area.
  [...libs.keys()].sort().forEach(lib => {
    const items = libs.get(lib);
    const n = [...items.values()].reduce((a, v) => a + v.length, 0);
    h += `<button type="button" class="dlt-row dlt-lib${_docTreeSel.lib === lib ? ' on' : ''}" ${pick(lib, null)}><img class="dlt-ic" src="icns-svg/menu-bar/${_DOC_TREE_ICON[lib] || 'file'}.svg" alt=""><span class="dlt-t">${esc(lib)}</span><span class="dlt-n">${n}</span></button>`;
  });
  return h;
}
function _docTreePick(lib, item) {
  // A history step, so the top bar's back / forward arrows walk the folders (Dan, 12 Dec).
  if (typeof navigate === 'function') return navigate('documents', lib ? { folder: lib, item: item || null } : null);
  _docTreeSel = { lib, item }; renderDocumentsLibrary();
}
// Inside a library and no record picked yet: the main area shows the library's records as folders.
function _docFoldersMode() { return _docTreeOn() && !!_docTreeSel.lib && !_docTreeSel.item; }
function _docFoldersHtml() {
  const lib = _docTreeSel.lib, groups = new Map();
  _docLibFiltered().forEach(it => { const n = _docTreeNode(it); if (n.lib !== lib) return; if (!groups.has(n.item)) groups.set(n.item, []); groups.get(n.item).push(it); });
  if (!groups.size) return `<div class="dlf-empty">No documents in ${esc(lib)} match.</div>`;
  const sel = `document.querySelectorAll('#doclib-folders .sel').forEach(x => x !== this && x.classList.remove('sel')); this.classList.add('sel')`;
  if (_docLibView === 'table') {   // Table: one row per folder (Dan, 12 Dec); click selects, double-click opens
    const last = docs => docs.map(d => d.uploadedAt || '').sort().pop() || '';
    return `<div class="table-wrap"><table class="dlft" data-std="docFolders"><thead><tr><th>Folder</th><th>Documents</th><th>Last uploaded</th></tr></thead><tbody>` +
      [...groups.keys()].sort((a, b) => a.localeCompare(b)).map(item => {
        const docs = groups.get(item), lu = last(docs);
        return `<tr class="dlf-row" data-dlf-item="${esc(item)}" tabindex="0" onclick="${sel}" oncontextmenu="_docFolderMenu(event, '${escJsAttr(lib)}', '${escJsAttr(item)}')" ondblclick="_docTreePick('${escJsAttr(lib)}', '${escJsAttr(item)}')" onkeydown="if(event.key==='Enter')_docTreePick('${escJsAttr(lib)}', '${escJsAttr(item)}')">
          <td><img class="dl-ft-ic" src="icns-svg/workspace-files/folder.svg?v=3418e5e5a4" alt=""><span class="dl-name">${esc(item)}</span></td>
          <td>${docs.length}</td><td>${lu ? esc(flLocalDay(lu)) : ''}</td></tr>`;
      }).join('') + `</tbody></table></div>`;
  }
  return [...groups.keys()].sort((a, b) => a.localeCompare(b)).map(item => {
    const docs = groups.get(item);
    return `<div class="dlf" data-dlf-item="${esc(item)}" role="button" tabindex="0" oncontextmenu="_docFolderMenu(event, '${escJsAttr(lib)}', '${escJsAttr(item)}')" onclick="document.querySelectorAll('#doclib-folders .dlf.sel').forEach(x => x !== this && x.classList.remove('sel')); this.classList.add('sel')" ondblclick="_docTreePick('${escJsAttr(lib)}', '${escJsAttr(item)}')" onkeydown="if(event.key==='Enter')_docTreePick('${escJsAttr(lib)}', '${escJsAttr(item)}')">
      <div class="dlf-pv"><div class="dlf-folder"><span class="dlf-lib-ic" style="--ic:url('/icns-svg/menu-bar/${_DOC_TREE_ICON[lib] || 'file'}.svg')"></span></div></div>
      <div class="dlc-name" title="${esc(item)}">${esc(item)}</div>
      <div class="dlc-line"><span class="dlc-sub">${docs.length} document${docs.length === 1 ? '' : 's'}</span></div>
    </div>`;
  }).join('');
}
// Where you are: Attached Documents › Library › Record, each step clickable.
function _docCrumbsHtml() {
  const { lib, item } = _docTreeSel;
  if (!_docTreeOn() || !lib) return '';
  const step = (label, l, i, last) => last ? `<span class="dlb-cur">${esc(label)}</span>` : `<button type="button" class="dlb-step" onpointerdown="if(event.button===0)_docTreePick(${l == null ? 'null' : `'${escJsAttr(l)}'`}, ${i == null ? 'null' : `'${escJsAttr(i)}'`})">${esc(label)}</button>`;
  return `<div class="dlb">${step('Attached Documents', null, null, false)}<span class="dlb-sep">›</span>${step(lib, lib, null, !item)}${item ? `<span class="dlb-sep">›</span>${step(item, lib, item, true)}` : ''}</div>`;
}

let _docLibRowItems = [];   // the rows as drawn (the viewer and right-click read them)

// ---- Cards view (Dan, 12 Dec; mock docs/ui-design/documents-cards.html) -----------------------------------
// The preview carries the FILE type (its shape, a thumbnail for images, an icns-svg/filetypes icon in the corner);
// the chip carries the TTLab type (SDS, CoA, Test, Note, File). Local build, not shipped yet.
let _docLibView = (() => { try { return localStorage.getItem('formlab_doclib_view') === 'cards' ? 'cards' : 'table'; } catch (_) { return 'table'; } })();
function _docLibSetView(m) {
  _docLibView = m === 'cards' ? 'cards' : 'table';
  try { localStorage.setItem('formlab_doclib_view', _docLibView); } catch (_) {}
  renderDocumentsLibrary();
}
function _docLibViewToggleHtml() {
  return `<div class="view-toggle" role="group" aria-label="View">${[['table', 'Table'], ['cards', 'Cards']].map(([m, l]) =>
    `<button class="view-toggle-btn${_docLibView === m ? ' on' : ''}" onclick="_docLibSetView('${m}')">${l}</button>`).join('')}</div>`;
}
// File type → icon in icns-svg/filetypes/ (same map as the mock).
// What a file is (Dan, 13 Dec: audio, and code / markup that opens as plain text), then its icon. A known type without
// an icon of its own shows file.svg (Other without the question mark); a type we don't know shows other.svg.
const _DOC_CODE_EXT = /^(py|pyw|ipynb|r|m|jl|js|mjs|cjs|ts|tsx|jsx|html?|xhtml|css|scss|less|json|jsonl|geojson|xml|yaml|yml|toml|ini|cfg|conf|env|properties|sh|bash|zsh|fish|ps1|bat|cmd|c|h|cc|cpp|cxx|hpp|cs|java|kt|kts|swift|go|rs|rb|php|pl|lua|sql|tex|bib|rtf|srt|vtt|gcode|nc|ino|v|vhd|sv|asm|s|f90|f|for|tsv|csv)$/;   // not .dat or .mat: those are often binary, so they go through "Open as"
const _DOC_AUDIO_EXT = /^(mp3|wav|wave|m4a|aac|flac|ogg|oga|opus|aif|aiff|wma|mid|midi|amr|caf)$/;
function _docFileType(it) {
  if (it.badge === 'LINK') return 'other';
  const m = (it.mime || '').toLowerCase();
  const ext = (String(it.name || '').split('.').pop() || '').toLowerCase();
  if (m === 'image/gif' || ext === 'gif') return 'gif';
  if (m.startsWith('image/') || /^(jpe?g|png|webp|bmp|heic|heif|avif|tiff?|ico|svg)$/.test(ext)) return 'image';   // an SVG shows as a picture (<img> runs none of its scripts)
  if (m.startsWith('video/') || /^(mp4|mov|m4v|webm|mkv|avi)$/.test(ext)) return 'video';
  if (m.startsWith('audio/') || _DOC_AUDIO_EXT.test(ext)) return 'audio';
  if (m === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (/^(csv|tsv)$/.test(ext) || m === 'text/csv') return 'csv';
  if (/^(xlsx?|numbers|ods)$/.test(ext) || /spreadsheet|ms-excel/.test(m)) return 'spreadsheet';
  if (/^(docx?|pages|odt)$/.test(ext) || /wordprocessing|msword/.test(m)) return 'doc';
  if (/^(pptx?|key|odp)$/.test(ext) || /presentation|powerpoint/.test(m)) return 'slides';
  if (/^(txt|md|markdown|log|text)$/.test(ext) || m === 'text/plain' || m === 'text/markdown') return 'text';
  if (ext === 'zip' || /zip/.test(m)) return 'zip';
  if (_DOC_CODE_EXT.test(ext) || /^text\//.test(m) || /json|xml|javascript|x-sh|x-python/.test(m)) return 'code';
  return 'other';
}
const _DOC_TYPE_ICON = { code: 'file', zip: 'file' };   // audio has its own (Dan, 14 Dec)
function _docFileIcon(it) { const t = _docFileType(it); return _DOC_TYPE_ICON[t] || t; }
const _DOC_TYPE_LABEL = { TEST: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.object.28e60f0423", { defaultValue: "Test" }) : ('Test')), NOTE: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.object.ded9915316", { defaultValue: "Note" }) : ('Note')), FILE: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.object.a2ede549b4", { defaultValue: "File" }) : ('File')), LINK: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.object.3714bbf16f", { defaultValue: "Link" }) : ('Link')) };
function _docLibDateShort(iso) {
  if (!iso) return '';
  const d = new Date(iso); if (isNaN(d)) return '';
  return 'Added ' + d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
let _docLibCardItems = [];
function _docLibCardsInnerHtml() {
  _docLibCardItems = _docLibFiltered();
  if (!_docLibCardItems.length) return `<div style="grid-column:1/-1;color:var(--text-muted);padding:24px;text-align:center">No documents match.</div>`;
  return _docLibCardItems.map((it, i) => {
    const icon = _docFileIcon(it), photo = icon === 'image' || icon === 'gif';
    const ftype = _docFileType(it);
    const shape = photo ? 'photo' : (icon === 'csv' || icon === 'spreadsheet' || icon === 'slides' || icon === 'video' || ftype === 'audio') ? 'wide' : 'page';
    const pvKind = ftype === 'csv' ? 'csv' : ({ text: 'text', code: 'text', zip: 'tree', video: 'video', audio: 'audio', other: 'sniff' })[ftype] || '';   // drawn from the file (13 Dec); unknown: from its first bytes
    const typeLbl = _DOC_TYPE_LABEL[it.badge] || it.badge || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.object.a2ede549b4", { defaultValue: "File" }) : ('File'));
    const pv = photo ? `<div class="dlc-thumb" data-dlc-i="${i}"></div>`
      : shape === 'wide' ? `<div class="dlc-sheet">${'<span></span>'.repeat(20)}</div>`
      : `<div class="dlc-lines"><i style="width:55%"></i><i></i><i style="width:86%"></i><i style="width:90%"></i><i style="width:70%"></i><i style="width:80%"></i></div>`;
    const deletable = !!((it.doc && it.ingId) || it.attId);
    const bulkId = it.attId ? `att:${it.attId}` : (deletable ? `${it.ingId}:${it.doc.id}` : '');
    const on = bulkId && document.querySelector(`#doclib-rows .bulk-row-cb[value="${CSS.escape(bulkId)}"]:checked`);
    return `<div class="dlc${on ? ' sel' : ''}" data-bulk="${esc(bulkId)}" data-keep-selection oncontextmenu="_docItemMenu(event, 'cards', ${i}, this)" onclick="_docLibCardClick(event, this)" ondblclick="_docViewOpen('cards', ${i})" role="button" tabindex="0">
      <div class="dlc-pv"><div class="dlc-doc dlc-${shape}" data-dlc-pdf="${icon === 'pdf' ? i : ''}"${pvKind ? ` data-dlc-pv="${pvKind}" data-dlc-n="${i}"` : ''}>${pv}<span class="dlc-pages" hidden></span><span class="dlc-corner"><img class="dlc-ic" src="icns-svg/filetypes/${icon}.svg" alt="">${_docHdrTag(it)}</span></div></div>
      <div class="dlc-name" title="${esc(it.name || '')}">${esc(it.name || '(unnamed)')}</div>
      <div class="dlc-line"><span class="dlc-chip">${esc(typeLbl)}</span><span class="dlc-sub">${esc(_docLibDateShort(it.uploadedAt))}</span></div>
      ${it.linkLabel ? `<div class="dlc-line"><span class="dlc-link"${it.jump ? ` onclick="event.stopPropagation();${it.jump}"` : ''}>${esc(it.linkLabel)}</span></div>` : ''}
    </div>`;
  }).join('');
}
// A card click selects like a table row click (plain = only this, ⌘ = toggle, ⇧ = range): it replays the click on
// the card's (hidden) table row, so the list's one selection, its bulk bar and ⌘A all stay shared.
function _docLibCardClick(e, card) {
  const id = card.dataset.bulk; if (!id) return;
  const tr = document.querySelector(`#doclib-rows tr[data-row-id="${CSS.escape(id)}"]`); if (!tr) return;
  tr.dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey }));
}
// A card's box drives the hidden table row's box, so the shared bulk bar (count, Delete, Export) works unchanged.
function _docLibCardPick(cb, bulkId) {
  const row = document.querySelector(`#doclib-rows .bulk-row-cb[value="${CSS.escape(bulkId)}"]`);
  if (row) row.checked = cb.checked;
  const card = cb.closest('.dlc'); if (card) card.classList.toggle('sel', cb.checked);
  document.getElementById('doclib-cards')?.classList.toggle('dlc-picking', !!document.querySelector('#doclib-cards .dlc-cb:checked'));
  if (typeof bulkCbChange === 'function') bulkCbChange('doclib-rows');
}
// PDF first pages and page counts (pdf.js, js/vendor/pdfjs-6.5.438, loaded only when a PDF card shows).
// Rendered on this device into a canvas; kept in memory so each file renders once per session.
let _dlcPdfLib = null;
const _dlcPdfCache = new Map();   // key → { canvas snapshot (ImageBitmap-like via toDataURL avoided), pages }
async function _dlcPdfjs() {
  if (!_dlcPdfLib) {
    _dlcPdfLib = import(new URL('/js/vendor/pdfjs-6.5.438/pdf.min.mjs', location.origin).href).then(m => {
      m.GlobalWorkerOptions.workerSrc = new URL('js/vendor/pdfjs-6.5.438/pdf.worker.min.mjs', location.origin + '/').href;
      return m;
    }).catch(e => { _dlcPdfLib = null; throw e; });
  }
  return _dlcPdfLib;
}
async function _dlcPdfBytes(it) {
  if (it._getBlob || it.nbEntryId || it.testAttId) { const b = await _docItemBlob(it); return b ? new Uint8Array(await b.arrayBuffer()) : null; }
  let blob = null;
  if (it.doc) {
    const url = typeof resolveDocBlobUrl === 'function' ? await resolveDocBlobUrl(it.doc) : null;
    if (url) blob = await (await fetch(url)).blob();
    else if (typeof _sampleDocPdf === 'function' && !it.doc.blobRef && !it.doc.dataUrl) blob = _sampleDocPdf(it.doc);   // demo placeholder docs
  } else if (it.attId && typeof attachGet === 'function') {
    const a = await attachGet(it.attId); blob = a && a.blob;
  }
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}
async function _dlcRenderPdf(host, it) {
  // Notebook and test-report files too (39k): before, they had no key, so their cards kept the blank page.
  const key = it.doc ? 'doc:' + (it.doc.id || it.name) : it.attId ? 'att:' + it.attId
    : it.nbEntryId ? 'nb:' + it.nbEntryId + ':' + it.nbAttId : it.testAttId ? 'test:' + it.testAttId : null;
  if (!key) return;
  let hit = _dlcPdfCache.get(key);
  if (!hit) {
    const bytes = await _dlcPdfBytes(it); if (!bytes) return;
    const lib = await _dlcPdfjs();
    const pdf = await lib.getDocument({ data: bytes, isEvalSupported: false }).promise;
    const page = await pdf.getPage(1);
    const vp1 = page.getViewport({ scale: 1 });
    const W = 122 * 2, scale = W / vp1.width, vp = page.getViewport({ scale });
    const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    hit = { canvas: c, pages: pdf.numPages };
    _dlcPdfCache.set(key, hit);
    try { (pdf.destroy || pdf.cleanup || (() => {})).call(pdf); } catch (_) {}
  }
  if (!host.isConnected) return;
  const c = document.createElement('canvas'); c.width = hit.canvas.width; c.height = hit.canvas.height; c.className = 'dlc-pdfimg';
  c.getContext('2d').drawImage(hit.canvas, 0, 0);
  host.querySelector('.dlc-lines')?.replaceWith(c);
  const pg = host.querySelector('.dlc-pages');
  if (pg && hit.pages > 1) { pg.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.text.assigned.b51a92f5e7", { defaultValue: "1 of {{p0}}", p0: hit.pages }) : (`1 of ${hit.pages}`)); pg.hidden = false; }
}
async function _docLibLoadPdfs() {
  for (const host of document.querySelectorAll('#doclib-cards .dlc-doc[data-dlc-pdf]:not([data-dlc-pdf=""])')) {
    const it = _docLibCardItems[+host.dataset.dlcPdf];
    if (it) { try { await _dlcRenderPdf(host, it); } catch (e) { console.warn('[docs] PDF preview', it.name, e && e.message); } }
  }
}
// The bar's Clear / Select all change the table's boxes: mirror them onto the cards.
if (typeof registerBulkSelHook === 'function') registerBulkSelHook('doclib-rows', (ids) => {
  const set = new Set(ids || []);
  document.querySelectorAll('#doclib-cards .dlc[data-bulk]').forEach(c => {
    const on = !!c.dataset.bulk && set.has(c.dataset.bulk);
    c.classList.toggle('sel', on); const cb = c.querySelector('.dlc-cb'); if (cb) cb.checked = on;
  });
  document.getElementById('doclib-cards')?.classList.toggle('dlc-picking', set.size > 0);
});
// Real thumbnails for images, loaded after paint (blobs are local or fetched).
async function _docLibLoadThumbs() {
  _docLibLoadPdfs();
  _docLibLoadPreviews();
  const els = document.querySelectorAll('#doclib-cards .dlc-thumb[data-dlc-i]');
  for (const el of els) {
    const it = _docLibCardItems[+el.dataset.dlcI]; if (!it) continue;
    try {
      let url = null;
      if (it.doc && typeof resolveDocBlobUrl === 'function') url = await resolveDocBlobUrl(it.doc);
      else if (it.attId && typeof attachGet === 'function') { const a = await attachGet(it.attId); if (a && a.blob) url = URL.createObjectURL(a.blob); }
      else { const b = await _docItemBlob(it); if (b) url = URL.createObjectURL(b); }   // notebook + test-report photos (39k): the viewer's lookup
      if (url && el.isConnected) el.style.backgroundImage = `url("${url}")`;
    } catch (_) {}
  }
}

function renderDocumentsLibrary() {
  // The open folder lives in the page's params (see _docTreePick), so Back / Forward restore it.
  let cp = null; try { cp = _currentParams; } catch (_) {}   // the router's params; empty (undefined) means Attached Documents
  const _prevSel = _docTreeSel;
  if (typeof navigate === 'function') { cp = cp || {}; _docTreeSel = { lib: cp.folder || null, item: cp.item || null }; }
  // Back out of a record's files: the folder you came from flashes, the app's yellow "here it is" (Jun, 14 Dec).
  const _backTo = (_prevSel && _prevSel.item && _prevSel.lib === _docTreeSel.lib && !_docTreeSel.item) ? _prevSel.item : null;
  const content = document.getElementById('content');
  if (!content) return;
  const all = _docLibAll();
  const canExpiry = _docLibCanExpiry();
  const ta = document.getElementById('topbar-actions');
  const impT = _docImportTarget(), impNo = impT && _docWriteWhy(impT.etype);
  const impBtn = impT ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.var.67cb53a940", { defaultValue: "<button class=\"btn btn-secondary{{p0}}\"{{p1}} onclick=\"_docImportPick()\"><img class=\"dl-icon\" src=\"icns-svg/actions/import.svg?v=6ecba9920d\" alt=\"\"> Import</button>", p0: impNo ? ' dl-off' : '', p1: impNo ? ` aria-disabled="true" data-tip="${esc(impNo)}"` : '' }) : (`<button class="btn btn-secondary${impNo ? ' dl-off' : ''}"${impNo ? ` aria-disabled="true" data-tip="${esc(impNo)}"` : ''} onclick="_docImportPick()"><img class="dl-icon" src="icns-svg/actions/import.svg?v=6ecba9920d" alt=""> Import</button>`)) : '';
  if (ta) ta.innerHTML = impBtn + (all.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.html.template.9531aaf216", { defaultValue: "<span class=\"card-kebab-wrap\" style=\"position:static;display:inline-flex\"> <button class=\"btn btn-secondary\" onclick=\"_toggleCardKebab(this)\" title=\"Export the document register\"><img class=\"dl-icon\" src=\"icns-svg/actions/export.svg?v=a571b71cd4\" alt=\"\"> Export <span class=\"fl-dd-chev fl-menu-chev\" aria-hidden=\"true\"></span></button> <div class=\"card-kebab-menu\"> <button onclick=\"_closeAllCardKebabs();_docLibExport('csv')\" title=\"Export the current list to CSV\"><img class=\"svg-icon\" src=\"icns-svg/actions/export.svg?v=a571b71cd4\" alt=\"\"> CSV (.csv)</button> <button onclick=\"_closeAllCardKebabs();_docLibExport('print')\" title=\"Print / Save as PDF\"><img class=\"svg-icon\" src=\"icns-svg/actions/printer.svg?v=c22bc95dcb\" alt=\"\"> Print / PDF…</button> </div> </span>" }) : (`
    <span class="card-kebab-wrap" style="position:static;display:inline-flex">
      <button class="btn btn-secondary" onclick="_toggleCardKebab(this)" title="Export the document register"><img class="dl-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> Export <span class="fl-dd-chev fl-menu-chev" aria-hidden="true"></span></button>
      <div class="card-kebab-menu">
        <button onclick="_closeAllCardKebabs();_docLibExport('csv')" title="Export the current list to CSV"><img class="svg-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> CSV (.csv)</button>
        <button onclick="_closeAllCardKebabs();_docLibExport('print')" title="Print / Save as PDF"><img class="svg-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> Print / PDF…</button>
      </div>
    </span>`)) : '');
  // Count in the page title — "(N)" / "(X of Y)" when a filter/search narrows it.
  const pt = document.getElementById('page-title');
  if (pt) {
    const shown = _docLibFiltered().length;
    pt.textContent = (shown !== all.length) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.text.assigned.0e90813cf8", { defaultValue: "Documents ({{p0}} of {{p1}})", p0: shown, p1: all.length }) : (`Documents (${shown} of ${all.length})`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.text.assigned.ba92495d35", { defaultValue: "Documents ({{p0}})", p0: all.length }) : (`Documents (${all.length})`));
  }

  const fieldsBtn = `<span class="ing-cols-btn">${typeof colsBtn === 'function' ? colsBtn('documents', 'Columns', true) : ''}</span>`;
  const docToolbar = (typeof lsListToolbarHtml === 'function')
    ? lsListToolbarHtml({ view: 'documents', tableId: 'doclib-table', csvFilename: 'document-register', pdfOnclick: "_docLibExport('print')", fieldsBtn, exportMenu: false, compact: true })
    : fieldsBtn;

  if (!all.length) {
    content.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.html.template.e1cb2c8923", { defaultValue: "<div class=\"card\" style=\"margin:var(--fl-pad, 24px)\"><div class=\"card-body\" style=\"text-align:center;color:var(--text-muted);padding:36px\"> No documents uploaded yet. Attach SDS / PDS / CoA / Other PDFs from an ingredient's <strong>Documents</strong> / <strong>Safety</strong> tabs, files to test results or notebook entries, or any record's <strong>⤴ Upload</strong> — they'll all show up here. </div></div>" }) : (`<div class="card" style="margin:var(--fl-pad, 24px)"><div class="card-body" style="text-align:center;color:var(--text-muted);padding:36px">
      No documents uploaded yet. Attach SDS / PDS / CoA / Other PDFs from an ingredient's <strong>Documents</strong> / <strong>Safety</strong> tabs, files to test results or notebook entries, or any record's <strong>⤴ Upload</strong> — they'll all show up here.
    </div></div>`));
    return;
  }

  document.body.classList.toggle('doclib-cards-on', _docLibView === 'cards' || _docFoldersMode());   // CSS hides the table in Cards
  // Full width like the other library lists (Jun, 25 Oct): the toolbar stays, the table scrolls under its header.
  content.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.html.template.4ddc634a2e", { defaultValue: "<div class=\"card list-card\"> {{p0}} <div class=\"card-header\"> <div class=\"ing-toolbar\" style=\"display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;flex:1\"> <span class=\"ing-search-wrap\"><input id=\"doclib-search\" type=\"text\" placeholder=\"Search & filter\" value=\"{{p1}}\" oninput=\"_docLibSearchInput(this.value)\" title=\"Search, or a query: type == COA AND expires_in &lt; 60\" /><button type=\"button\" class=\"ing-search-clear\" onclick=\"_sfClear('doclib-search')\" title=\"Clear search\" aria-label=\"Clear search\">✕</button><button type=\"button\" class=\"ing-search-info\" aria-label=\"Search and filter help\" data-help=\"<strong>Search &amp; filter</strong><div style='margin-top:4px'>Filter by file name, type, linked record, lot or source, or write a query.</div><div style='margin-top:8px'><b>Try:</b></div><div>• type in [SDS, COA]</div><div>• type == COA AND expires_in &lt; 60</div><div>• record == batch</div><div>• linked contains 'titanium'</div><div>• age_days &lt;= 30 AND size_kb &gt; 500</div><div style='margin-top:8px;opacity:.8'>Fields: type, format, name, linked, record, lot, version, source, expires_in (days, negative = expired), expired, age_days, size_kb. Operators: &gt; &lt; &gt;= &lt;= == != AND OR NOT contains in [ ]</div><div style='margin-top:6px;opacity:.8'>Searches file details, not the text inside the files.</div>\" onmouseenter=\"_ingSearchInfoEnter(this)\" onmouseleave=\"_ingSearchInfoHide()\" onclick=\"_ingSearchInfoToggle(this)\"><span class=\"fl-info\" aria-hidden=\"true\" style=\"width:15px;height:15px\"></span></button></span> {{p2}} <button id=\"doc-filter-toggle\" class=\"btn btn-secondary btn-sm ing-filter-btn\" onclick=\"toggleDocFilterRow()\" title=\"Filter by type / format / expiry\" aria-label=\"Filter\">{{p3}}{{p4}}</button> {{p5}} </div> </div> <div id=\"doclib-search-status\" style=\"display:none\"></div> <div id=\"doclib-bulk-bar-wrap\">{{p6}}</div> <div class=\"dlt-wrap{{p7}}\"> {{p8}} <div class=\"dlt-main\"> {{p9}} {{p10}} <div id=\"doclib-table-region\"> <div class=\"table-wrap\"> <table id=\"doclib-table\"> <thead><tr> {{p11}} {{p12}} {{p13}} {{p14}} {{p15}} {{p16}} {{p17}} {{p18}} {{p19}} {{p20}} </tr></thead> <tbody id=\"doclib-rows\">{{p21}}</tbody> </table> </div> </div> </div> </div> </div>", p0: _docLibKpiHtml(all, canExpiry), p1: esc(_docLibFilter.q || ''), p2: _docLibViewToggleHtml(), p3: ICON.funnel, p4: _docLibActiveFilterCount() ? ` <span class="ing-filter-badge">${_docLibActiveFilterCount()}</span>` : '', p5: docToolbar, p6: _bulkBarHtml('doclib-rows', 'bulkDeleteDocuments()', ''), p7: _docTreeOn() ? ' has-tree' : '', p8: !_docTreeOn() ? '' : _docTreeCollapsed()
        ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.html.template.f8805a8a80", { defaultValue: "<button class=\"asm-sidebar-toggle dlt-tab\" onclick=\"_docTreeCollapse(false)\" aria-label=\"Expand libraries\" aria-expanded=\"false\"><span class=\"asm-sidebar-tablbl\">Libraries</span></button>" }) : (`<button class="asm-sidebar-toggle dlt-tab" onclick="_docTreeCollapse(false)" aria-label="Expand libraries" aria-expanded="false"><span class="asm-sidebar-tablbl">Libraries</span></button>`))
        : `<aside id="doclib-tree" class="dlt${_docTreeAnimIn ? ' dlt-opening' : ''}" aria-label="Libraries">${_docTreeHtml()}</aside>`, p9: _docCrumbsHtml(), p10: _docFoldersMode() ? `<div id="doclib-folders" class="${_docLibView === 'table' ? 'dlf-list' : 'dlc-grid'}">${_docFoldersHtml()}</div>`
        : _docLibView === 'cards' ? `<div id="doclib-cards" class="dlc-grid">${_docLibCardsInnerHtml()}</div>` : '', p11: bulkCheckboxTh('doclib-rows'), p12: thSort('documents', 'document', 'Document'), p13: thSort('documents', 'type', 'Type'), p14: thSort('documents', 'linked', 'Linked to'), p15: thSort('documents', 'version', 'Ver.'), p16: thSort('documents', 'lot', 'Lot'), p17: canExpiry ? thSort('documents', 'expiry', 'Expiry') : '', p18: thSort('documents', 'source', 'Source'), p19: thSort('documents', 'uploaded', 'Uploaded'), p20: thSort('documents', 'size', 'Size', 'text-align:right'), p21: _docLibRowsHtml() }) : (`
    <div class="card list-card">
      ${_docLibKpiHtml(all, canExpiry)}
      <div class="card-header">
      <div class="ing-toolbar" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;flex:1">
        <span class="ing-search-wrap"><input id="doclib-search" type="text" placeholder="Search & filter" value="${esc(_docLibFilter.q || '')}" oninput="_docLibSearchInput(this.value)" title="Search, or a query: type == COA AND expires_in &lt; 60" /><button type="button" class="ing-search-clear" onclick="_sfClear('doclib-search')" title="Clear search" aria-label="Clear search">✕</button><button type="button" class="ing-search-info" aria-label="Search and filter help" data-help="<strong>Search &amp; filter</strong><div style='margin-top:4px'>Filter by file name, type, linked record, lot or source, or write a query.</div><div style='margin-top:8px'><b>Try:</b></div><div>• type in [SDS, COA]</div><div>• type == COA AND expires_in &lt; 60</div><div>• record == batch</div><div>• linked contains 'titanium'</div><div>• age_days &lt;= 30 AND size_kb &gt; 500</div><div style='margin-top:8px;opacity:.8'>Fields: type, format, name, linked, record, lot, version, source, expires_in (days, negative = expired), expired, age_days, size_kb. Operators: &gt; &lt; &gt;= &lt;= == != AND OR NOT contains in [ ]</div><div style='margin-top:6px;opacity:.8'>Searches file details, not the text inside the files.</div>" onmouseenter="_ingSearchInfoEnter(this)" onmouseleave="_ingSearchInfoHide()" onclick="_ingSearchInfoToggle(this)"><span class="fl-info" aria-hidden="true" style="width:15px;height:15px"></span></button></span>
        ${_docLibViewToggleHtml()}
        <button id="doc-filter-toggle" class="btn btn-secondary btn-sm ing-filter-btn" onclick="toggleDocFilterRow()" title="Filter by type / format / expiry" aria-label="Filter">${ICON.funnel}${_docLibActiveFilterCount() ? ` <span class="ing-filter-badge">${_docLibActiveFilterCount()}</span>` : ''}</button>
        ${docToolbar}
      </div>
      </div>
      <div id="doclib-search-status" style="display:none"></div>
      <div id="doclib-bulk-bar-wrap">${_bulkBarHtml('doclib-rows', 'bulkDeleteDocuments()', '')}</div>
      <div class="dlt-wrap${_docTreeOn() ? ' has-tree' : ''}">
      ${!_docTreeOn() ? '' : _docTreeCollapsed()
        ? `<button class="asm-sidebar-toggle dlt-tab" onclick="_docTreeCollapse(false)" aria-label="Expand libraries" aria-expanded="false"><span class="asm-sidebar-tablbl">Libraries</span></button>`
        : `<aside id="doclib-tree" class="dlt${_docTreeAnimIn ? ' dlt-opening' : ''}" aria-label="Libraries">${_docTreeHtml()}</aside>`}
      <div class="dlt-main">
      ${_docCrumbsHtml()}
      ${_docFoldersMode() ? `<div id="doclib-folders" class="${_docLibView === 'table' ? 'dlf-list' : 'dlc-grid'}">${_docFoldersHtml()}</div>`
        : _docLibView === 'cards' ? `<div id="doclib-cards" class="dlc-grid">${_docLibCardsInnerHtml()}</div>` : ''}
      <div id="doclib-table-region">
      <div class="table-wrap">
        <table id="doclib-table">
          <thead><tr>
            ${bulkCheckboxTh('doclib-rows')}
            ${thSort('documents', 'document', 'Document')}
            ${thSort('documents', 'type', 'Type')}
            ${thSort('documents', 'linked', 'Linked to')}
            ${thSort('documents', 'version', 'Ver.')}
            ${thSort('documents', 'lot', 'Lot')}
            ${canExpiry ? thSort('documents', 'expiry', 'Expiry') : ''}
            ${thSort('documents', 'source', 'Source')}
            ${thSort('documents', 'uploaded', 'Uploaded')}
            ${thSort('documents', 'size', 'Size', 'text-align:right')}
          </tr></thead>
          <tbody id="doclib-rows">${_docLibRowsHtml()}</tbody>
        </table>
      </div>
      </div>
      </div>
      </div>
    </div>`));

  if (typeof applyColConfig === 'function') requestAnimationFrame(() => { applyColConfig('doclib-table', 'documents'); _stripeDocRows(); });
  else requestAnimationFrame(_stripeDocRows);
  if (typeof _bulkUpdateBar === 'function') _bulkUpdateBar('doclib-rows');
  _docLibSmartStatus();
  if (_docLibView === 'cards') _docLibLoadThumbs();
  setTimeout(_docHdrScan, 0);
  _docTreeAnimIn = false;
  if (_docLibNotesBack) {
    _docLibNotesBack = false;
    if (typeof flFlashRow === 'function') requestAnimationFrame(() => flFlashRow(document.querySelector('[onclick="_docLibSetKpi(\'notes\')"]')));
  }
  if (_backTo && typeof flFlashRow === 'function') requestAnimationFrame(() => {
    const el = [...document.querySelectorAll('#doclib-folders [data-dlf-item]')].find(x => x.dataset.dlfItem === _backTo);
    if (!el) return;
    if (!el.classList.contains('dlf')) { flFlashRow(el); return; }   // Table: the row
    try { el.scrollIntoView({ block: 'nearest' }); } catch (_) {}
    el.classList.remove('dlf-back'); void el.offsetWidth; el.classList.add('dlf-back');   // Cards: the folder and its name (CSS)
    setTimeout(() => el.classList.remove('dlf-back'), 1700);
  });
}

// Bulk-delete the selected documents. Only ingredient documents are selectable
// (see _docLibRowsHtml) — each checkbox value is an "ingredientId:docId" pair,
// so we split it back apart and route through the low-level docRemove().
async function bulkDeleteDocuments(_confirmed) {
  const ids = getBulkSelected('doclib-rows');
  if (!ids.length) return;
  if (!_confirmed) {
    confirmDataAction({
      title: `Delete ${ids.length} document${ids.length !== 1 ? 's' : ''}?`,
      message: `${(ids.length === 1 ? 'You can recover this in Trash.' : 'You can recover these in Trash.')}${(() => {
        // CoAs that lots link to (36g), as the single-document dialog says.
        const docIds = new Set(ids.filter(p => p.indexOf('att:') !== 0).map(p => p.slice(p.indexOf(':') + 1)));
        const lots = (db.lots || []).filter(l => l && l.coaDocId && docIds.has(l.coaDocId));
        return lots.length ? `\n\n${lots.length} lot${lots.length === 1 ? '' : 's'} (${lots.slice(0, 6).map(l => esc(l.lotNumber || l.uid || 'lot')).join(', ')}${lots.length > 6 ? ', …' : ''}) use${lots.length === 1 ? 's' : ''} one as ${lots.length === 1 ? 'its' : 'their'} Certificate of Analysis: shown as "CoA (in Trash)" until restored, and the link is kept.` : '';
      })()}`,
      confirmLabel: ids.length > 1 ? `Delete ${ids.length}` : 'Delete', danger: true,
      onConfirm: () => bulkDeleteDocuments(true),
    });
    return;
  }
  for (const pair of ids) {
    // Generic record upload (att:<id>) → attachDelete (async: removes from the
    // parent record + cleans the local/Storage blob). Others are ingId:docId.
    if (pair.indexOf('att:') === 0) { try { await attachDelete(pair.slice(4)); } catch (_) {} continue; }
    const sep = pair.indexOf(':');
    if (sep < 0) continue;
    docRemove(pair.slice(0, sep), pair.slice(sep + 1), true);
  }
  flKeepScroll(renderDocumentsLibrary);
}

// A press anywhere but a folder tile drops the folder selection (cards and rows clear through the list's own rule).
document.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || (e.target.closest && e.target.closest('#doclib-folders .dlf, #doclib-folders .dlf-row'))) return;
  document.querySelectorAll('#doclib-folders .sel').forEach(x => x.classList.remove('sel'));
});

// ---- Full-screen viewer (Dan, 12 Dec): every Open shows the document full screen. PDFs as all their pages, pictures
// fit to the screen, anything else its icon with Download. ← / → step through the list, Esc closes.
let _docView = null;   // { list, i }
function _docViewOpen(from, i, as) {
  const list = from === 'cards' ? (_docLibCardItems || []) : (_docLibRowItems || []);
  if (!list[i]) return;
  // Focus comes back to the card or row it was opened from (a right-click menu's row is gone by then).
  const src = from === 'cards' ? document.querySelectorAll('#doclib-cards .dlc')[i] : document.querySelector(`#doclib-rows tr[data-pv-i="${i}"]`);
  _docViewOpenList(list, i, as);
  if (src) { if (!src.hasAttribute('tabindex')) src.tabIndex = -1; _docViewReturnFocus = src; }
}
let _docViewReturnFocus = null;
function _docViewOpenList(list, i, as) {
  if (!_docView) _docViewReturnFocus = document.activeElement;
  _docView = { list, i, as: as || null };
  let ov = document.getElementById('doc-viewer');
  if (!ov) {
    ov = document.createElement('div'); ov.id = 'doc-viewer'; ov.className = 'dv'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.tabIndex = -1;
    document.body.appendChild(ov);
    window.addEventListener('keydown', _docViewKey, true);
  }
  _docViewPaint();
}
// Any file, from anywhere in the app (a record's Files, an ingredient's documents, a notebook entry, a test's
// attachment): { name, mime, blob } or { name, mime, getBlob }. Opens in the same full-screen viewer.
function flViewFile(f) {
  if (!f) return;
  _docViewOpenList([{ name: f.name || 'file', mime: f.mime || '', badge: 'FILE', _getBlob: f.getBlob || (async () => f.blob), linkLabel: f.where || '', jump: f.jump || '' }], 0);
}
if (typeof window !== 'undefined') window.flViewFile = flViewFile;
function _docViewPickAs(kind) {
  if (!_docView) return;
  const box = document.getElementById('dv-always'), it = _docView.list[_docView.i];
  if (box && box.checked) _docOpenAsPref(it, kind);
  _docView.as = kind; _docView.forced = true; _docViewDrop(); _docViewPaint();
}
function _docViewOpenAs(kind) { if (!_docView) return; _docView.as = kind; _docView.forced = false; _docViewDrop(); _docViewPaint(); }
// What a file's first bytes say it is (for Open as…'s warning): pdf, image, folder (zip), video, text, or null.
async function _docSniff(blob) {
  const u = new Uint8Array(await blob.slice(0, 512).arrayBuffer()), a = (o, s) => [...s].every((ch, k) => u[o + k] === ch.charCodeAt(0));
  if (a(0, '%PDF')) return 'pdf';
  if (a(0, 'PK\x03\x04')) return 'folder';
  if ((u[0] === 0xff && u[1] === 0xd8) || a(0, '\x89PNG') || a(0, 'GIF8') || (a(0, 'RIFF') && a(8, 'WEBP')) || a(0, 'BM') || (a(4, 'ftyp') && /^(heic|heix|avif|mif1)/.test(String.fromCharCode(...u.slice(8, 12))))) return 'image';
  if (a(0, 'ID3') || a(0, 'fLaC') || a(0, 'OggS') || (a(0, 'RIFF') && a(8, 'WAVE')) || (a(0, 'FORM') && a(8, 'AIFF')) || (a(4, 'ftyp') && /^M4A/.test(String.fromCharCode(...u.slice(8, 11)))) || (u[0] === 0xff && (u[1] & 0xf6) === 0xf0) || (u[0] === 0xff && (u[1] & 0xe0) === 0xe0 && u[1] !== 0xd8)) return 'audio';
  if (a(4, 'ftyp') || (u[0] === 0x1a && u[1] === 0x45 && u[2] === 0xdf && u[3] === 0xa3)) return 'video';
  // Text when its start is mostly readable (Dan, 13 Dec: world.voxl, a JSON header on binary data, shows something
  // as text and as nothing else). Bytes 128+ count as readable (UTF-8).
  const head = u.subarray(0, 256);
  if (head.length && head.filter(x => x === 9 || x === 10 || x === 13 || (x >= 32 && x !== 127)).length >= head.length * 0.8) return 'text';
  return null;
}
function _docViewBack() { const p = _docView && _docView.parent; if (!p) return; _docView = p; _docViewDrop(); _docViewPaint(); }
let _docViewUrls = [];   // a deck's pictures, let go with the view
function _docViewDrop() {
  const p = _docViewPdf; _docViewPdf = null; if (p) { try { (p.destroy || p.cleanup || (() => {})).call(p); } catch (_) {} }
  _docViewUrls.forEach(u => { try { URL.revokeObjectURL(u); } catch (_) {} }); _docViewUrls = [];
}
function _docViewClose() {
  _docViewDrop();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  const ov = document.getElementById('doc-viewer'); if (ov) ov.remove();
  window.removeEventListener('keydown', _docViewKey, true);
  _docView = null;
  const back = _docViewReturnFocus; _docViewReturnFocus = null;
  if (back && back.isConnected) { try { back.focus({ preventScroll: true }); } catch (_) {} }
}
function _docViewStep(d) {
  if (!_docView) return;
  const n = _docView.i + d; if (n < 0 || n >= _docView.list.length) return;
  _docView.i = n; _docView.as = null; _docView.forced = false; _docViewDrop(); _docViewPaint();
}
function _docViewKey(e) {
  if (!_docView) return;
  if (document.getElementById('modal-backdrop')) return;   // a dialog over the viewer (Open as… warning, Delete) keeps its own keys
  // The viewer owns the keyboard: nothing reaches the page under it (list ⌘A, hotkeys, row keys). Typing in its page
  // box still works; ⌘A selects nothing on the page; ⌘P prints the document.
  const typing = e.target && e.target.closest && e.target.closest('#doc-viewer input');
  if (typing && e.key !== 'Tab') return;
  if (typing) { e.stopImmediatePropagation(); _docViewTab(e); return; }   // the page box handles its own keys and stops them there (_docViewPgKey)
  e.stopImmediatePropagation();
  const cmd = e.metaKey || e.ctrlKey, k = String(e.key).toLowerCase();
  if (e.key === 'Tab') { _docViewTab(e); return; }
  if (cmd && k === 'a' && !typing) { e.preventDefault(); return; }
  if (cmd && k === 'p') { e.preventDefault(); _docViewPrint(); return; }
  if (cmd && (k === '=' || k === '+')) { e.preventDefault(); _docViewZoomBy(1); return; }
  if (cmd && (k === '-' || k === '_')) { e.preventDefault(); _docViewZoomBy(-1); return; }
  if (cmd && k === '0') { e.preventDefault(); _docViewZoom(1); return; }
  if (typing && e.key !== 'Escape') return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); _docViewClose(); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); _docViewStep(-1); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); _docViewStep(1); }
}
function _docViewTab(e) {
  const ov = document.getElementById('doc-viewer'); if (!ov) return;
  const f = [...ov.querySelectorAll('button:not([disabled]), input, [tabindex="0"], video[controls]')].filter(x => x.offsetParent !== null || x.closest('.dv-bar'));
  if (!f.length) { e.preventDefault(); return; }
  const at = f.indexOf(document.activeElement);
  const next = e.shiftKey ? (at <= 0 ? f.length - 1 : at - 1) : (at < 0 || at === f.length - 1 ? 0 : at + 1);
  e.preventDefault(); f[next].focus();
}
function _docViewLibOne(lib) { return String(lib || 'Record').replace(/(ch|sh|x)es$/, '$1').replace(/s$/, ''); }
function _docViewSideOn() { try { return localStorage.getItem('formlab_docview_side') !== '0'; } catch (_) { return true; } }
function _docViewSide(on) {
  try { localStorage.setItem('formlab_docview_side', on ? '1' : '0'); } catch (_) {}
  const ov = document.getElementById('doc-viewer'); if (ov) ov.classList.toggle('dv-side-off', !on);
  const b = ov && ov.querySelector('.dv-side-btn'); if (b) b.setAttribute('aria-pressed', on ? 'true' : 'false');
}
const _DV_ICON = (cls, label, onclick, extra = '') => `<button type="button" class="dv-ib" aria-label="${label}" onclick="${onclick}"${extra}><span class="dv-m ${cls}" aria-hidden="true"></span></button>`;
function _docViewPaint() {
  const ov = document.getElementById('doc-viewer'); if (!ov || !_docView) return;
  const { list, i } = _docView, it = list[i];
  const icon = _docFileIcon(it), photo = icon === 'image' || icon === 'gif';
  const typeLbl = _DOC_TYPE_LABEL[it.badge] || it.badge || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.object.a2ede549b4", { defaultValue: "File" }) : ('File'));
  const jump = it.jump ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.ui.var.ae31cee7fc", { defaultValue: "_docViewClose();{{p0}}", p0: it.jump }) : (`_docViewClose();${it.jump}`)) : '';
  ov.classList.toggle('dv-pdf', icon === 'pdf');
  ov.classList.toggle('dv-side-off', !_docViewSideOn());
  ov.innerHTML = `
    <div class="dv-bar">
      <div class="dv-title">
        ${icon === 'pdf' ? `<button type="button" class="dv-ib dv-side-btn" aria-label="Page sidebar" aria-pressed="${_docViewSideOn()}" onclick="_docViewSide(!_docViewSideOn())"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2"/><path d="M6 3v10"/></svg></button>` : ''}
        ${_docView.parent ? `<button type="button" class="dv-tb dv-back" onclick="_docViewBack()">‹ ${esc((_docView.parent.list[_docView.parent.i] || {}).name || 'Back')}</button>` : ''}
        <img class="dv-ic" src="icns-svg/filetypes/${icon}.svg" alt="">${_docHdrTag(it)}
        <div class="dv-tx">
          <div class="dv-l1"><span class="dv-name" title="${esc(it.name || '')}">${esc(it.name || '(unnamed)')}</span><span class="dlc-chip">${esc(typeLbl)}</span></div>
          ${icon === 'pdf' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.html.template.d7ccb7da21", { defaultValue: "<div class=\"dv-pg\">Page <input class=\"dv-pg-in\" type=\"text\" inputmode=\"numeric\" value=\"1\" aria-label=\"Page number\" onfocus=\"this.select()\" oninput=\"_docViewPgTyped(this)\" onkeydown=\"_docViewPgKey(event, this)\" onblur=\"_docViewMark(_docViewCur || 1)\"> of <span class=\"dv-pg-n\">–</span></div>" }) : (`<div class="dv-pg">Page <input class="dv-pg-in" type="text" inputmode="numeric" value="1" aria-label="Page number" onfocus="this.select()" oninput="_docViewPgTyped(this)" onkeydown="_docViewPgKey(event, this)" onblur="_docViewMark(_docViewCur || 1)"> of <span class="dv-pg-n">–</span></div>`)) : ''}
        </div>
      </div>
      <div class="dv-mid">${icon === 'pdf' || photo ? `<div class="dv-zoom">
        <button type="button" class="dv-ib" aria-label="Zoom out" onclick="_docViewZoomBy(-1)"><span class="dv-zm">−</span></button>
        <button type="button" class="dv-zpct" aria-label="Zoom to fit" onclick="_docViewZoom(1)">100%</button>
        <button type="button" class="dv-ib" aria-label="Zoom in" onclick="_docViewZoomBy(1)"><span class="dv-zm">+</span></button></div>` : ''}</div>
      <div class="dv-acts">
        ${jump ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.html.template.af27a33348", { defaultValue: "<button type=\"button\" class=\"dv-tb\" onclick=\"{{p0}}\">Show Attached {{p1}}</button>", p0: jump, p1: esc(_docViewLibOne(_docTreeNode(it).lib)) }) : (`<button type="button" class="dv-tb" onclick="${jump}">Show Attached ${esc(_docViewLibOne(_docTreeNode(it).lib))}</button>`)) : ''}
        ${_DV_ICON('dv-m-print', 'Print', '_docViewPrint()')}
        ${_DV_ICON('dv-m-export', 'Download', '_docViewDownload()')}
        <span class="dv-sep"></span>
        <button type="button" class="dv-x" aria-label="Full screen" onclick="_docViewFull()"><span class="dv-m dv-m-full" aria-hidden="true"></span></button>
        <button type="button" class="dv-x" aria-label="Close" onclick="_docViewClose()"><span class="dv-m dv-m-x" aria-hidden="true"></span></button>
      </div>
    </div>
    <div class="dv-body">
      ${icon === 'pdf' ? `<aside class="dv-side" aria-label="Pages"></aside>` : ''}
      <div class="dv-stage" onclick="if(event.target===this)_docViewClose()">${_docViewLoadingHtml(_docViewKind(it, _docView.as), it)}</div>
    </div>`;
  _docViewZ = 1; _docViewCur = 1;
  _docViewLoad(ov, it, icon, photo, i);
  // Keyboard focus starts on the viewer's Close (and lands back there after its contents change).
  if (!ov.contains(document.activeElement)) { const x = ov.querySelector('.dv-x[aria-label="Close"]'); try { (x || ov).focus({ preventScroll: true }); } catch (_) {} }
}
let _docViewZ = 1, _docViewCur = 1, _docViewPdf = null, _docViewW = 0, _docViewImgW = 0, _docViewZT = 0;
let _docViewPgT = 0, _docViewJumpTo = 0, _docViewJumpUntil = 0, _docViewJumpTop = 0;
function _docViewPgTyped(inp) {   // typing a page number jumps there (a moment after the last digit)
  clearTimeout(_docViewPgT);
  const v = inp.value.replace(/\D/g, ''); if (v !== inp.value) inp.value = v;
  if (v) _docViewPgT = setTimeout(() => _docViewGoPage(v, true), 350);
}
function _docViewPgKey(e, inp) {
  e.stopPropagation();   // nothing typed here reaches the page behind the viewer
  if ((e.metaKey || e.ctrlKey) && /^[=+\-_0p]$/.test(String(e.key).toLowerCase())) { inp.blur(); _docViewKey(e); return; }
  if (e.key === 'Enter') { clearTimeout(_docViewPgT); _docViewGoPage(inp.value); inp.blur(); }
  else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const n = (parseInt(inp.value, 10) || _docViewCur) + (e.key === 'ArrowDown' ? 1 : -1); _docViewGoPage(n, true); }
  else if (e.key === 'Escape') { inp.blur(); }
}
function _docViewGoPage(v, keepBox) {
  const ov = document.getElementById('doc-viewer'); if (!ov) return;
  const pages = ov.querySelectorAll('.dv-page'); if (!pages.length) return;
  const n = Math.max(1, Math.min(pages.length, parseInt(v, 10) || 1));
  const st = ov.querySelector('.dv-stage');
  _docViewJumpTo = n; _docViewJumpUntil = Date.now() + 300; _docViewJumpTop = pages[n - 1].offsetTop - 88;
  st.scrollTop = _docViewJumpTop;   // straight there (Dan, 12 Dec)
  _docViewMark(n, keepBox);
}
function _docViewMark(n, keepBox) {
  const ov = document.getElementById('doc-viewer'); if (!ov) return;
  _docViewCur = n;
  const inp = ov.querySelector('.dv-pg-in'); if (inp && (document.activeElement !== inp || keepBox)) { inp.value = n; if (keepBox && document.activeElement === inp) inp.select(); }
  ov.querySelectorAll('.dv-th.on').forEach(t => t.classList.remove('on'));
  const th = ov.querySelector(`.dv-th[data-n="${n}"]`);
  if (th) { th.classList.add('on'); const side = th.parentElement, r = th.offsetTop - side.scrollTop; if (r < 0 || r + th.offsetHeight > side.clientHeight) side.scrollTo({ top: th.offsetTop - 12, behavior: 'smooth' }); }
}
// Zoom: 25%–400% of fit. The pages stretch at once and redraw sharp a moment later; the page in view stays in view.
const _DV_STEPS = [.25, .5, .75, 1, 1.25, 1.5, 2, 3, 4];
function _docViewZoomBy(d) {
  const z = _docViewZ, i = d > 0 ? _DV_STEPS.findIndex(s => s > z + 1e-6) : _DV_STEPS.length - 1 - [..._DV_STEPS].reverse().findIndex(s => s < z - 1e-6);
  if (i >= 0 && i < _DV_STEPS.length) _docViewZoom(_DV_STEPS[i]);
}
function _docViewZoom(z, instant) {
  const ov = document.getElementById('doc-viewer'); if (!ov) return;
  z = Math.max(.25, Math.min(4, z));
  const st = ov.querySelector('.dv-stage'), old = _docViewZ;
  const fx = st.scrollWidth > st.clientWidth ? (st.scrollLeft + st.clientWidth / 2) / st.scrollWidth : .5;
  const fy = (st.scrollTop + st.clientHeight / 2) / Math.max(1, st.scrollHeight);
  _docViewZ = z;
  const pct = ov.querySelector('.dv-zpct'); if (pct) pct.textContent = Math.round(z * 100) + '%';
  ov.classList.toggle('dv-zoomed', z > 1);
  ov.querySelectorAll('.dv-page').forEach(c => { c.style.width = Math.round(_docViewW * z) + 'px'; });
  const img = ov.querySelector('.dv-img');
  if (img) { if (z === 1) { img.style.width = ''; img.style.maxWidth = ''; img.style.maxHeight = ''; } else { img.style.maxWidth = 'none'; img.style.maxHeight = 'none'; img.style.width = Math.round(_docViewImgW * z) + 'px'; } }
  // Animated (0.2 s) except while pinching; the spot under the center stays put the whole way.
  ov.classList.toggle('dv-zinstant', !!instant);
  const hold = () => { st.scrollLeft = fx * st.scrollWidth - st.clientWidth / 2; st.scrollTop = fy * st.scrollHeight - st.clientHeight / 2; };
  hold();
  if (!instant) { const t0 = performance.now(), tick = () => { hold(); if (performance.now() - t0 < 260 && _docViewZ === z) requestAnimationFrame(tick); }; requestAnimationFrame(tick); }
  if (old !== z && _docViewPdf) { clearTimeout(_docViewZT); _docViewZT = setTimeout(_docViewSharpen, 250); }
}
async function _docViewSharpen() {   // redraw the pages near the screen at the new size so text stays crisp
  const ov = document.getElementById('doc-viewer'), pdf = _docViewPdf; if (!ov || !pdf) return;
  const st = ov.querySelector('.dv-stage'), top = st.scrollTop - 1200, bot = st.scrollTop + st.clientHeight + 1200;
  for (const c of ov.querySelectorAll('.dv-page')) { if (c.offsetTop + c.offsetHeight >= top && c.offsetTop <= bot) _docViewDrawPage(c, pdf); }
}
function _docViewFull() {
  const ov = document.getElementById('doc-viewer'); if (!ov) return;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); else if (ov.requestFullscreen) ov.requestFullscreen().catch(() => {});
}
// Why a file's bytes came back empty (Dan, 14 Dec: a video from the iPad showed "No preview", wouldn't play, and
// Download had nothing to save). No cloud copy means it never finished uploading from the device that added it.
function _docMissingWhy(it) {
  let ref = it && it.doc;
  if (!ref && it && it.attId && typeof _attachFind === 'function') { const h = _attachFind(it.attId); ref = h && h.att; }
  if (!ref && it && it.nbEntryId) { const e = (db.notebookEntries || []).find(x => x && x.id === it.nbEntryId); ref = e && (e.attachments || []).find(x => x && x.id === it.nbAttId); }
  if (!ref && it && it.testAttId) ref = (db.attachments || []).find(x => x && x.id === it.testAttId);
  const br = ref && ref.blobRef;
  if (br && !br.storagePath) return 'This file hasn\u2019t finished uploading. The device that added it still has it: open TTLab there and it will upload.';
  return 'Check the connection and try again.';
}
async function _docItemBlob(it) {
  if (!it) return null;
  if (it._getBlob) return it._getBlob();
  if (it.attId && typeof attachGet === 'function') { const a = await attachGet(it.attId); return a && a.blob || null; }
  let ref = it.doc;
  if (!ref && it.nbEntryId) { const e = (db.notebookEntries || []).find(x => x && x.id === it.nbEntryId); ref = e && (e.attachments || []).find(x => x && x.id === it.nbAttId); }
  if (!ref && it.testAttId) ref = (db.attachments || []).find(x => x && x.id === it.testAttId);
  if (ref && typeof resolveDocBlobUrl === 'function') {
    const u = await resolveDocBlobUrl(ref);
    if (u) return (await fetch(u)).blob();
    if (it.doc && !it.doc.blobRef && !it.doc.dataUrl && typeof _sampleDocPdf === 'function') return _sampleDocPdf(it.doc);   // demo placeholder docs
  }
  return null;
}
async function _docViewUrl(it) {
  if (it._getBlob || it.nbEntryId || it.testAttId) { const b = await _docItemBlob(it); return b ? URL.createObjectURL(b) : null; }
  if (it.doc && typeof resolveDocBlobUrl === 'function') { const u = await resolveDocBlobUrl(it.doc); if (u) return u; }
  if (it.attId && typeof attachGet === 'function') { const a = await attachGet(it.attId); if (a && a.blob) return URL.createObjectURL(a.blob); }
  if (_docFileIcon(it) === 'pdf') { const b = await _dlcPdfBytes(it); if (b) return URL.createObjectURL(new Blob([b], { type: 'application/pdf' })); }
  return null;
}
// Always a real download (a save, never a new tab), named as the file (Dan, 12 Dec).
async function _docViewDownload() {
  if (!_docView) return;
  const it = _docView.list[_docView.i];
  if (typeof flExportAllowed === 'function' && !flExportAllowed('file', 'a document', _docViewExportOpts(it, true))) return;   // what members can take out (0114); EX1
  const url = await _docViewUrl(it);
  if (!url) { if (it.open) { try { new Function(it.open)(); } catch (_) {} } return; }
  const a = document.createElement('a'); a.href = url; a.download = it.name || 'document'; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
}
// The record a document belongs to, for the export gate's mark and log (EX1): as the record's own file buttons pass it.
function _docViewExportOpts(it, download) {
  if (!it || typeof flFileExportOpts !== 'function') return undefined;
  if (it.attId && typeof _attachExportOpts === 'function') return _attachExportOpts(it.attId, download);
  let rec = null, type = it.recordType;
  if (it.ingId) { rec = (db.ingredients || []).find(r => r.id === it.ingId); type = 'ingredient'; }
  else { const m = /navigate\('([\w]+)-detail',(?:\{id:)?'([^']+)'/.exec(it.jump || ''); const coll = m && typeof _ATTACH_ENTITY_COLL !== 'undefined' ? _ATTACH_ENTITY_COLL[m[1]] : null; if (coll) { rec = (db[coll] || []).find(r => r.id === m[2]); type = m[1]; } }
  return flFileExportOpts(rec, type, it.name, '', download);
}
async function _docViewPrint() {
  if (!_docView) return;
  const it = _docView.list[_docView.i], kind = _docViewKind(it, _docView.as);
  if (typeof flExportAllowed === 'function' && !flExportAllowed('file', 'a document', _docViewExportOpts(it, true))) return;   // printing takes it out too
  // Safety (Dan, 13 Dec: "no backdoors"): a file is never handed to the browser to run. A PDF prints from a copy typed
  // as a PDF (so an HTML file opened "as PDF" can't load as a page); a picture or text prints inside a frame that runs
  // no scripts, with the text escaped. Anything else isn't printed.
  const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  if (kind === 'pdf') {
    const bytes = await _dlcPdfBytes(it); if (!bytes) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.message.toast.699acbd07f", { defaultValue: "Nothing to print for this file." }) : ('Nothing to print for this file.'))); return; }
    f.src = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  } else if (kind === 'image' || kind === 'text') {
    const b = await _docItemBlob(it); if (!b) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.message.toast.699acbd07f", { defaultValue: "Nothing to print for this file." }) : ('Nothing to print for this file.'))); return; }
    f.setAttribute('sandbox', 'allow-same-origin allow-modals');   // no allow-scripts
    f.srcdoc = kind === 'image'
      ? `<img src="${esc(URL.createObjectURL(new Blob([b], { type: 'image/*' })))}" style="max-width:100%">`
      : `<pre style="font:12px/1.5 ui-monospace,Menlo,monospace;white-space:pre-wrap;word-break:break-word">${esc(await b.slice(0, 2 * 1024 * 1024).text())}</pre>`;
  } else { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.message.toast.56dd5e286c", { defaultValue: "Print works for PDFs, pictures and text." }) : ('Print works for PDFs, pictures and text.'))); return; }
  f.onload = () => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (_) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.message.toast.25838a75b3", { defaultValue: "This browser would not print it. Download it and print from there." }) : ('This browser would not print it. Download it and print from there.'))); } setTimeout(() => f.remove(), 60000); };
  document.body.appendChild(f);
}
const _DV_AS = [['pdf', 'PDF'], ['image', 'Image'], ['word', 'Word'], ['deck', 'PowerPoint'], ['text', 'Text'], ['audio', 'Audio'], ['video', 'Video'], ['folder', 'Folder (ZIP)'], ['hex', 'Hex']];
// Loading and failing, said plainly (Dan, 14 Dec: "Loading video…" with the TTLab mark, and an error when it can't).
const _DV_WORD = { word: 'document', deck: 'presentation', video: 'video', audio: 'sound', pdf: 'PDF', image: 'picture', folder: 'folder', text: 'text', hex: 'file' };
function _docViewLoadingHtml(kind, it) {
  const sz = it && it.size && typeof attachFormatBytes === 'function' ? attachFormatBytes(it.size) : '';
  return `<div class="dv-load" role="status"><img class="dv-load-mark" src="/icns-svg/formlab-logos/favicon-blue-animated.svg?v=f80d4624e9" alt="">
    <div class="dv-load-t">Loading ${_DV_WORD[kind] || 'file'}…</div>${sz ? `<div class="dv-load-s">${esc(sz)}</div>` : ''}<span class="dv-load-bar"><i></i></span></div>`;
}
// title + why, Try again, and Download when there are bytes to save.
function _docViewErrHtml(icon, title, why, canSave) {
  return `<div class="dv-none dv-err" role="alert"><span class="dv-err-ic"><img src="icns-svg/filetypes/${icon}.svg" alt=""><b aria-hidden="true">!</b></span>
    <div class="dv-err-t">${esc(title)}</div>${why ? `<p>${esc(why)}</p>` : ''}
    <div class="dv-err-acts"><button type="button" class="dv-tb" onclick="_docViewPaint()">Try again</button>${canSave ? '<button type="button" class="dv-tb" onclick="_docViewDownload()">Download</button>' : ''}</div></div>`;
}
// What a media element's error code means, in words.
function _docMediaWhy(el, word) {
  const c = el && el.error && el.error.code;
  if (c === 4) return `This browser can't play this ${word}'s format. Download it and open it on this computer.`;
  if (c === 3) return `The ${word} is damaged or uses a format this browser can't decode.`;
  if (c === 2) return 'The connection dropped while loading it.';
  return `The ${word} couldn't be started.`;
}
function _docViewKind(it, as) {
  if (as) return as;
  const t = _docFileType(it);
  if (t === 'doc' && _docIsDocx(it)) return 'word';
  if (t === 'slides' && _docIsPptx(it)) return 'deck';   // a .pptx reads as slides (Dan, 14 Dec); .ppt / .key don't   // a .docx reads as a document (Dan, 14 Dec); .doc / .pages don't
  return t === 'gif' ? 'image' : (t === 'csv' || t === 'code') ? 'text' : t === 'zip' ? 'folder' : t;
}
// "Always open .xyz as …" (per computer): a file type we don't know opens straight as what you chose last time.
function _docOpenAsPref(it, set) {
  const ext = (String((it && it.name) || '').split('.').pop() || '').toLowerCase(); if (!ext || ext === String(it.name || '').toLowerCase()) return null;
  let all = {}; try { all = JSON.parse(localStorage.getItem('formlab_open_as') || '{}') || {}; } catch (_) {}
  if (set !== undefined) { if (set) all[ext] = set; else delete all[ext]; try { localStorage.setItem('formlab_open_as', JSON.stringify(all)); } catch (_) {} return set; }
  return all[ext] || null;
}
// Try a file we don't know as every type and keep the ones that give anything usable at all (Dan, 13 Dec).
const _docProbeCache = new Map();
async function _docProbe(it, blob) {
  const key = _docItemKey(it); if (_docProbeCache.has(key)) return _docProbeCache.get(key);
  const ok = [], sniff = await _docSniff(blob).catch(() => null);
  const head = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
  if (head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46) {   // %PDF
    try { const lib = await _dlcPdfjs(); const d = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false }).promise; if (d.numPages) ok.push('pdf'); try { d.destroy(); } catch (_) {} } catch (_) {}
  }
  try { const bm = await createImageBitmap(blob); if (bm.width && bm.height) ok.push('image'); bm.close && bm.close(); } catch (_) {}
  if (head[0] === 0x50 && head[1] === 0x4b) { try { const z = await _zipEntries(blob); if (z.some(e => e.name === 'word/document.xml')) ok.push('word'); if (z.some(e => e.name === 'ppt/presentation.xml')) ok.push('deck'); if (z.length) ok.push('folder'); } catch (_) {} }
  const media = await new Promise(res => {   // plays as sound, or as moving pictures
    const v = document.createElement('video'), u = URL.createObjectURL(_docPlayable(blob, it)); let done = false;
    const end = (r) => { if (done) return; done = true; URL.revokeObjectURL(u); v.removeAttribute('src'); res(r); };
    v.muted = true; v.preload = 'metadata';
    v.onloadedmetadata = () => end(v.videoWidth > 0 ? 'video' : (isFinite(v.duration) && v.duration > 0 ? 'audio' : null));
    v.onerror = () => end(null); setTimeout(() => end(null), 2500); v.src = u;
  });
  if (media) ok.push(media);
  if (sniff === 'text') ok.push('text');
  _docProbeCache.set(key, ok);
  return ok;
}
function _docViewAsHtml(cur) {
  return `<div class="dv-as"><span>Open as</span>${_DV_AS.map(([k, l]) => `<button type="button" class="dv-tb${cur === k ? ' on' : ''}" onclick="_docViewOpenAs('${k}')">${l}</button>`).join('')}</div>`;
}
async function _docViewLoad(ov, it, icon, photo, i) {
  const stage = ov.querySelector('.dv-stage'), side = ov.querySelector('.dv-side');
  const as = _docView.as, kind = _docViewKind(it, as);
  const still = () => stage.isConnected && _docView && _docView.i === i && _docView.as === as;
  // Open as… a type the file doesn't look like: warn, and open anyway on OK (Dan, 12 Dec), never just refuse.
  if (as && as !== 'hex' && !_docView.forced) {   // Hex shows any file as it is: nothing to warn about
    const b0 = await _docItemBlob(it).catch(() => null), looks = b0 ? await _docSniff(b0) : null;
    if (!still()) return;
    if (looks && looks !== as && !(as === 'text' && looks === 'text')) {
      const label = (_DV_AS.find(x => x[0] === as) || [, as])[1];
      stage.innerHTML = '';
      showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.dialog.modal.8bea86cfe6", { defaultValue: "Open as {{p0}}?", p0: label }) : (`Open as ${label}?`)), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.dialog.modal.30db87433b", { defaultValue: "<p style=\"margin:0\">{{p0}} doesn't look like {{p1}} {{p2}} file. It may not show correctly.</p>", p0: esc(it.name || 'This file'), p1: /^[AEIOU]/.test(label) ? 'an' : 'a', p2: esc(label) }) : (`<p style="margin:0">${esc(it.name || 'This file')} doesn't look like ${/^[AEIOU]/.test(label) ? 'an' : 'a'} ${esc(label)} file. It may not show correctly.</p>`)),
        () => { if (_docView && _docView.i === i && _docView.as === as) { _docView.forced = true; _docViewPaint(); } },
        false, () => { if (_docView && _docView.i === i && _docView.as === as) { _docView.as = null; _docViewPaint(); } }, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.dialog.modal.c65b1e37dc", { defaultValue: "Open anyway" }) : ('Open anyway')));
      return;
    }
  }
  if (kind === 'other' && !as) {
    const pref = _docOpenAsPref(it);
    if (pref) { _docView.as = pref; _docView.forced = true; return _docViewPaint(); }
    const b0 = await _docItemBlob(it).catch(() => null); if (!still()) return;
    const ok = b0 ? await _docProbe(it, b0) : []; if (!still()) return;
    if (ok.length === 1) { _docView.as = ok[0]; _docView.forced = true; return _docViewPaint(); }   // only one works: just open it (Dan, 13 Dec)
    if (ok.length) {
      const ext = (String(it.name || '').split('.').pop() || '').toLowerCase(), hasExt = ext && ext !== String(it.name || '').toLowerCase();
      stage.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.html.template.0c7d15386b", { defaultValue: "<div class=\"dv-none dv-pick\"><img src=\"icns-svg/filetypes/{{p0}}.svg\" alt=\"\"><p>Open {{p1}} as</p> <div class=\"dv-as\">{{p2}}</div> {{p3}} <button type=\"button\" class=\"dv-tb\" onclick=\"_docViewDownload()\">Download</button></div>", p0: icon, p1: esc(it.name || 'this file'), p2: ok.map((k, n) => `<button type="button" class="dv-tb${n ? '' : ' on'}" onclick="_docViewPickAs('${k}')">${(_DV_AS.find(x => x[0] === k) || [, k])[1]}</button>`).join(''), p3: hasExt ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.html.template.809d5db82a", { defaultValue: "<label class=\"dv-always\"><input type=\"checkbox\" id=\"dv-always\"> Always open .{{p0}} files this way</label>", p0: esc(ext) }) : (`<label class="dv-always"><input type="checkbox" id="dv-always"> Always open .${esc(ext)} files this way</label>`)) : '' }) : (`<div class="dv-none dv-pick"><img src="icns-svg/filetypes/${icon}.svg" alt=""><p>Open ${esc(it.name || 'this file')} as</p>
        <div class="dv-as">${ok.map((k, n) => `<button type="button" class="dv-tb${n ? '' : ' on'}" onclick="_docViewPickAs('${k}')">${(_DV_AS.find(x => x[0] === k) || [, k])[1]}</button>`).join('')}</div>
        ${hasExt ? `<label class="dv-always"><input type="checkbox" id="dv-always"> Always open .${esc(ext)} files this way</label>` : ''}
        <button type="button" class="dv-tb" onclick="_docViewDownload()">Download</button></div>`));
      return;
    }
  }
  const none = (why) => { if (still()) stage.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.html.template.192e9f2d93", { defaultValue: "<div class=\"dv-none\"><img src=\"icns-svg/filetypes/{{p0}}.svg\" alt=\"\"><p>{{p1}}</p>{{p2}}<button type=\"button\" class=\"dv-tb\" onclick=\"_docViewDownload()\">Download</button></div>", p0: icon, p1: why || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.html.template.a60bcb4ec4", { defaultValue: "No preview for this file." }) : ('No preview for this file.')), p2: _docViewAsHtml(as) }) : (`<div class="dv-none"><img src="icns-svg/filetypes/${icon}.svg" alt=""><p>${why || 'No preview for this file.'}</p>${_docViewAsHtml(as)}<button type="button" class="dv-tb" onclick="_docViewDownload()">Download</button></div>`)); };
  // No bytes at all: say why, and offer no Download (there is nothing to save).
  const word = _DV_WORD[kind] || 'file';
  const gone = () => { if (still()) stage.innerHTML = _docViewErrHtml(icon, `This ${word} couldn't be loaded`, _docMissingWhy(it), false); };
  try {
    if (kind === 'image') {
      const b = await _docItemBlob(it); if (!b) return gone();
      const url = URL.createObjectURL(as ? new Blob([b], { type: 'image/*' }) : b);
      if (!still()) return;
      stage.innerHTML = `<img class="dv-img" src="${esc(url)}" alt="${esc(it.name || '')}">`;
      const im = stage.querySelector('.dv-img'); im.onload = () => { _docViewImgW = im.clientWidth; }; im.onerror = () => none(as ? 'It could not be shown as a picture.' : '');
      _docViewWheel(stage);
      return;
    }
    if (kind === 'audio') {
      const b = await _docItemBlob(it); if (!b || !still()) return b ? null : gone();
      stage.innerHTML = `<div class="dv-none dv-audio"><img src="icns-svg/filetypes/${icon}.svg" alt=""><p>${esc(it.name || '')}</p><audio controls src="${esc(URL.createObjectURL(_docPlayable(b, it)))}"></audio></div>`;
      const au = stage.querySelector('audio');
      au.onerror = () => { if (still()) stage.innerHTML = _docViewErrHtml(icon, as ? 'It couldn\u2019t be played as sound' : 'This sound couldn\u2019t be played', _docMediaWhy(au, 'sound'), true); };
      return;
    }
    if (kind === 'video') {
      const b = await _docItemBlob(it); if (!b || !still()) return b ? null : gone();
      // The loader stays up until the video knows its size, then the player takes its place (not first frame: iOS loads no
      // data before a tap, so that never fires there).
      const ld = stage.querySelector('.dv-load'); if (ld) { const t = ld.querySelector('.dv-load-t'); if (t) t.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.text.assigned.7bd54883f2", { defaultValue: "Preparing video…" }) : ('Preparing video…')); }
      const v = document.createElement('video'); v.className = 'dv-video'; v.controls = true; v.preload = 'auto'; v.playsInline = true; v.hidden = true;
      let ready = false;
      const fail = (why) => { if (ready || !still()) return; ready = true; stage.innerHTML = _docViewErrHtml(icon, as ? 'It couldn\u2019t be played as a video' : 'This video couldn\u2019t be played', why, true); };
      v.onloadedmetadata = () => { if (ready || !still()) return; ready = true; const l = stage.querySelector('.dv-load'); if (l) l.remove(); v.hidden = false; };
      v.onerror = () => fail(_docMediaWhy(v, 'video'));
      setTimeout(() => fail('It took too long to start. Try again, or download it.'), 20000);
      stage.appendChild(v); v.src = URL.createObjectURL(_docPlayable(b, it));
      return;
    }
    if (kind === 'hex') {   // any file's bytes: offset, hex, and the bytes that are text (the first 64 KB)
      const b = await _docItemBlob(it); if (!b) return gone();
      const u = new Uint8Array(await b.slice(0, 65536).arrayBuffer()); if (!still()) return;
      const lines = [];
      for (let o = 0; o < u.length; o += 16) {
        const row = u.subarray(o, o + 16);
        lines.push(o.toString(16).padStart(8, '0') + '  ' + Array.from(row, x => x.toString(16).padStart(2, '0')).join(' ').padEnd(47) + '  ' + Array.from(row, x => x >= 32 && x < 127 ? String.fromCharCode(x) : '·').join(''));
      }
      stage.innerHTML = `<pre class="dv-text dv-hex">${esc(lines.join('\n'))}${b.size > 65536 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.html.template.a5fb4f24f3", { defaultValue: "… first 64 KB of {{p0}}", p0: typeof attachFormatBytes === 'function' ? attachFormatBytes(b.size) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.html.template.6cd3557c59", { defaultValue: "{{p0}} bytes", p0: b.size }) : (b.size + ' bytes')) }) : (`\n\n… first 64 KB of ${typeof attachFormatBytes === 'function' ? attachFormatBytes(b.size) : b.size + ' bytes'}`)) : ''}</pre>`;
      return;
    }
    if (kind === 'word') {   // a Word document: its text, headings, lists and tables (Dan, 14 Dec)
      const b = await _docItemBlob(it); if (!b) return gone();
      let html; try { html = await _docxHtml(b); } catch (_) { return none('It could not be read as a Word document. Download it to open it in Word or Pages.'); }
      if (!still()) return;
      stage.innerHTML = `<div class="dv-word">${html}</div>`;
      return;
    }
    if (kind === 'deck') {   // a PowerPoint: each slide's text, tables and pictures where the deck puts them (Dan, 14 Dec)
      const b = await _docItemBlob(it); if (!b) return gone();
      let html; try { html = await _pptxHtml(b); } catch (_) { return none('It could not be read as a PowerPoint. Download it to open it in PowerPoint or Keynote.'); }
      if (!still()) { _docViewUrls.forEach(u => URL.revokeObjectURL(u)); _docViewUrls = []; return; }
      stage.innerHTML = `<div class="dv-deck">${html}</div>`;
      return;
    }
    if (kind === 'text') {   // plain text, CSV, logs: the first 2 MB as written
      const b = await _docItemBlob(it); if (!b) return gone();
      // A binary file read as text (Dan, 13 Dec: world.voxl came out scrambled): bytes that aren't text show as dots.
      const t = _docShowText(new Uint8Array(await b.slice(0, 2 * 1024 * 1024).arrayBuffer())); if (!still()) return;
      stage.innerHTML = `<pre class="dv-text">${esc(t)}${b.size > 2 * 1024 * 1024 ? '\n\n…' : ''}</pre>`;
      return;
    }
    if (kind === 'folder') {   // a ZIP opened like a folder: its files, each opens here
      const b = await _docItemBlob(it); if (!b) return gone();
      let ents; try { ents = await _zipEntries(b); } catch (_) { return none('It could not be opened as a folder (ZIP).'); }
      if (!still()) return;
      // A directory listing (Dan, 13 Dec): folders first, then files, each level indented under its folder.
      const files = ents.filter(e => !/\/$/.test(e.name) && !/(^|\/)(__MACOSX\/|\.DS_Store$)/.test(e.name));
      const kids = files.map(e => ({ name: e.name.split('/').pop(), path: e.name, size: e.usize, badge: 'FILE', linkLabel: it.name, _getBlob: () => e.extract() }));
      _docView.kids = kids;
      const root = { dirs: new Map(), files: [] };
      kids.forEach((k, n) => { const parts = k.path.split('/'); let node = root; parts.slice(0, -1).forEach(d => { if (!node.dirs.has(d)) node.dirs.set(d, { dirs: new Map(), files: [] }); node = node.dirs.get(d); }); node.files.push(n); });
      const size = (v) => v != null ? (typeof attachFormatBytes === 'function' ? attachFormatBytes(v) : v + ' B') : '';
      const rows = [], walk = (node, depth) => {
        [...node.dirs.keys()].sort((x, y) => x.localeCompare(y)).forEach(d => {
          rows.push(`<div class="dv-zip-row dv-zip-dir" style="--d:${depth}"><img src="icns-svg/workspace-files/folder.svg?v=3418e5e5a4" alt=""><span class="dv-zip-name">${esc(d)}</span></div>`);
          walk(node.dirs.get(d), depth + 1);
        });
        node.files.slice().sort((x, y) => kids[x].name.localeCompare(kids[y].name)).forEach(n => {
          rows.push(`<button type="button" class="dv-zip-row" style="--d:${depth}" onclick="_docViewZipOpen(${n})"><img src="icns-svg/filetypes/${_docFileIcon(kids[n])}.svg" alt=""><span class="dv-zip-name">${esc(kids[n].name)}</span><span class="dv-zip-size">${size(kids[n].size)}</span></button>`);
        });
      };
      walk(root, 0);
      stage.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.html.template.d40c20fd3e", { defaultValue: "<div class=\"dv-zip\"><div class=\"dv-zip-h\">{{p0}} file{{p1}} in {{p2}}</div>{{p3}}</div>", p0: files.length, p1: files.length === 1 ? '' : 's', p2: esc(it.name || 'this folder'), p3: rows.join('') }) : (`<div class="dv-zip"><div class="dv-zip-h">${files.length} file${files.length === 1 ? '' : 's'} in ${esc(it.name || 'this folder')}</div>${rows.join('')}</div>`));
      return;
    }
    if (kind !== 'pdf') return none();
    const bytes = await _dlcPdfBytes(it); if (!bytes) return gone();
    const lib = await _dlcPdfjs();
    let pdf;
    try { pdf = await lib.getDocument({ data: bytes, isEvalSupported: false }).promise; } catch (_) { return none(as ? 'It could not be read as a PDF.' : ''); }
    if (!still()) return;
    stage.innerHTML = ''; if (side) side.innerHTML = '';
    const nEl = ov.querySelector('.dv-pg-n'); if (nEl) nEl.textContent = pdf.numPages;
    const W = Math.min(900, stage.clientWidth - 64), dpr = Math.min(2, window.devicePixelRatio || 1);
    _docViewW = W; _docViewPdf = pdf; _docViewWheel(stage);
    stage.addEventListener('scroll', () => {
      if (_docViewJumpTo && Date.now() < _docViewJumpUntil && Math.abs(stage.scrollTop - _docViewJumpTop) > 4 && stage.scrollTop < stage.scrollHeight - stage.clientHeight - 4) return;
      _docViewJumpTo = 0;
      const line = stage.scrollTop + stage.clientHeight / 3; let n = 1;
      for (const c of stage.querySelectorAll('.dv-page')) { if (c.offsetTop <= line) n = +c.dataset.n; else break; }
      if (n !== _docViewCur) _docViewMark(n);
    }, { passive: true });
    // Every page gets its place at once (sized like page 1); a page draws only when it comes near the screen, so a
    // 300-page file opens as fast as a 3-page one. The sidebar's small pages draw the same way.
    const first = (await pdf.getPage(1)).getViewport({ scale: 1 }), ratio = first.height / first.width;
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) _docViewDrawPage(e.target, pdf); }), { root: stage, rootMargin: '1200px 0px' });
    const sio = side ? new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) _docViewDrawThumb(e.target, pdf); }), { root: side, rootMargin: '600px 0px' }) : null;
    for (let n = 1; n <= pdf.numPages; n++) {
      const c = document.createElement('canvas'); c.className = 'dv-page'; c.dataset.n = n;
      c.width = 10; c.height = Math.round(10 * ratio); c.style.width = Math.round(W * _docViewZ) + 'px';
      c.setAttribute('aria-label', (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.js.text.de7a4308f7", { defaultValue: "Page {{p0}} of {{p1}}", p0: n, p1: pdf.numPages }) : (`Page ${n} of ${pdf.numPages}`)));
      stage.appendChild(c); io.observe(c);
      if (side) {
        const t = document.createElement('button'); t.type = 'button'; t.className = 'dv-th' + (n === 1 ? ' on' : ''); t.dataset.n = n;
        t.setAttribute('aria-label', (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.js.text.1ccf0faa07", { defaultValue: "Page {{p0}}", p0: n }) : (`Page ${n}`))); t.onclick = () => _docViewGoPage(n);
        const tc = document.createElement('canvas'); tc.width = 112; tc.height = Math.round(112 * ratio);
        t.appendChild(tc); const lb = document.createElement('span'); lb.textContent = n; t.appendChild(lb);
        side.appendChild(t); sio.observe(t);
      }
    }
  } catch (e) { console.warn('[docs] viewer', it.name, e && e.message); none(); }
}
// Draw one page at the current zoom (again only when the zoom changed since it was drawn).
async function _docViewDrawPage(c, pdf) {
  const z = _docViewZ; if (c.dataset.z === String(z) || c._busy || _docViewPdf !== pdf) return;
  c._busy = true;
  try {
    const page = await pdf.getPage(+c.dataset.n), dpr = Math.min(2, window.devicePixelRatio || 1);
    const vp1 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: Math.min(4, (_docViewW * z / vp1.width) * dpr) });
    const tmp = document.createElement('canvas'); tmp.width = Math.round(vp.width); tmp.height = Math.round(vp.height);
    await page.render({ canvasContext: tmp.getContext('2d'), viewport: vp }).promise;
    if (!c.isConnected || _docViewPdf !== pdf) return;
    c.width = tmp.width; c.height = tmp.height; c.getContext('2d').drawImage(tmp, 0, 0); c.dataset.z = String(z);
  } catch (_) {} finally { c._busy = false; if (c.isConnected && c.dataset.z !== String(_docViewZ)) _docViewDrawPage(c, pdf); }
}
async function _docViewDrawThumb(t, pdf) {
  if (t.dataset.drawn || _docViewPdf !== pdf) return; t.dataset.drawn = '1';
  try {
    const page = await pdf.getPage(+t.dataset.n), dpr = Math.min(2, window.devicePixelRatio || 1);
    const vp1 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: (112 * dpr) / vp1.width });
    const tc = t.querySelector('canvas'); tc.width = Math.round(vp.width); tc.height = Math.round(vp.height);
    await page.render({ canvasContext: tc.getContext('2d'), viewport: vp }).promise;
  } catch (_) { delete t.dataset.drawn; }
}
function _docViewZipOpen(n) {
  if (!_docView || !_docView.kids) return;
  const parent = { list: _docView.list, i: _docView.i, as: _docView.as, parent: _docView.parent };
  _docViewDrop();
  _docView = { list: _docView.kids, i: n, as: null, parent };
  _docViewPaint();
}
// A ZIP's table of contents (the central directory at its end), and each file's bytes on demand.
async function _zipEntries(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer()), dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let e = -1;
  for (let p = buf.length - 22; p >= Math.max(0, buf.length - 65557); p--) if (dv.getUint32(p, true) === 0x06054b50) { e = p; break; }
  if (e < 0) throw new Error('not a zip');
  const count = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true);
  const dec = new TextDecoder(), out = [];
  for (let k = 0; k < count; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('bad zip');
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
    const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), lho = dv.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nlen));
    out.push({ name, usize, extract: async () => {
      const at = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true), data = buf.subarray(at, at + csize);
      if (method === 0) return new Blob([data]);
      if (method === 8 && typeof DecompressionStream === 'function') return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      throw new Error('This ZIP uses a compression this browser cannot open.');
    } });
    p += 46 + nlen + elen + clen;
  }
  return out;
}

// A .docx (Dan, 14 Dec): its own words, read from word/document.xml. Text only goes in, escaped: nothing in the file
// runs, links aren't followed and pictures aren't shown. Headings, bold / italic / underline, lists, breaks and tables.
function _docIsDocx(it) {
  const ext = (String((it && it.name) || '').split('.').pop() || '').toLowerCase();
  return ext === 'docx' || /wordprocessingml/.test(String((it && it.mime) || ''));
}
async function _docxHtml(blob) {
  const ent = (await _zipEntries(blob)).find(e => e.name === 'word/document.xml');
  if (!ent) throw new Error('not a docx');
  const xml = new DOMParser().parseFromString(await (await ent.extract()).text(), 'application/xml');
  if (xml.getElementsByTagName('parsererror').length) throw new Error('bad xml');
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const kids = (el, name) => [...el.childNodes].filter(n => n.nodeType === 1 && n.namespaceURI === W && (!name || n.localName === name));
  const kid = (el, name) => kids(el, name)[0] || null;
  const on = (rpr, name) => { const x = rpr && kid(rpr, name); if (!x) return false; const v = x.getAttributeNS(W, 'val'); return v == null || !/^(0|false|none)$/.test(v); };
  const run = (r) => {
    const rpr = kid(r, 'rPr'); let t = '';
    kids(r).forEach(n => {
      if (n.localName === 't') t += esc(n.textContent);
      else if (n.localName === 'tab') t += '&emsp;';
      else if (n.localName === 'br' || n.localName === 'cr') t += '<br>';
    });
    if (!t) return '';
    if (on(rpr, 'b')) t = `<b>${t}</b>`;
    if (on(rpr, 'i')) t = `<i>${t}</i>`;
    if (on(rpr, 'u')) t = `<u>${t}</u>`;
    if (on(rpr, 'strike')) t = `<s>${t}</s>`;
    return t;
  };
  const inline = (p) => kids(p).map(n => n.localName === 'r' ? run(n)
    : (n.localName === 'hyperlink' || n.localName === 'ins' || n.localName === 'smartTag') ? inline(n) : '').join('');
  const para = (p) => {
    const ppr = kid(p, 'pPr'), sty = ((ppr && kid(ppr, 'pStyle')) || { getAttributeNS: () => '' }).getAttributeNS(W, 'val') || '';
    const body = inline(p);
    const h = /^Title$/i.test(sty) ? 1 : (/^Heading\s*([1-6])$/i.exec(sty) || [])[1];
    if (h) return body ? `<h${Math.min(+h + (/^Title$/i.test(sty) ? 0 : 1), 6)}>${body}</h${Math.min(+h + (/^Title$/i.test(sty) ? 0 : 1), 6)}>` : '';
    const list = ppr && kid(ppr, 'numPr'), lvl = list && kid(list, 'ilvl') ? +kid(list, 'ilvl').getAttributeNS(W, 'val') || 0 : 0;
    if (list) return `<p class="dv-word-li" style="--l:${lvl}">${body || '&nbsp;'}</p>`;
    const jc = ppr && kid(ppr, 'jc'), align = jc && /^(center|right|both)$/.test(jc.getAttributeNS(W, 'val')) ? jc.getAttributeNS(W, 'val') : '';
    return `<p${align ? ` style="text-align:${align === 'both' ? 'justify' : align}"` : ''}>${body || '&nbsp;'}</p>`;
  };
  const block = (el) => kids(el).map(n => n.localName === 'p' ? para(n)
    : n.localName === 'tbl' ? `<table>${kids(n, 'tr').map(tr => `<tr>${kids(tr, 'tc').map(tc => `<td>${block(tc)}</td>`).join('')}</tr>`).join('')}</table>`
    : n.localName === 'sdt' ? block(kid(n, 'sdtContent') || n) : '').join('');
  const body = xml.getElementsByTagNameNS(W, 'body')[0];
  if (!body) throw new Error('no body');
  const html = block(body);
  return html.replace(/<p>&nbsp;<\/p>/g, '').trim() ? html : '<p class="dv-word-empty">This document has no text.</p>';
}

// A .pptx (Dan, 14 Dec): each slide as a page, its text boxes, tables and pictures placed where the deck puts them.
// Text goes in escaped; pictures only as images made here from the file's own media (an <img> runs nothing); no links,
// no animation, no speaker notes. Colors only as 6-digit hex. Theme colors and a layout's own art aren't drawn: the
// text sits on white, in dark text unless the slide paints its own background.
function _docIsPptx(it) {
  const ext = (String((it && it.name) || '').split('.').pop() || '').toLowerCase();
  return ext === 'pptx' || /presentationml/.test(String((it && it.mime) || ''));
}
async function _pptxHtml(blob) {
  const ents = await _zipEntries(blob);
  const ent = (n) => ents.find(e => e.name === n);
  const xmlOf = async (n) => { const e = ent(n); if (!e) return null; const x = new DOMParser().parseFromString(await (await e.extract()).text(), 'application/xml'); return x.getElementsByTagName('parsererror').length ? null : x; };
  const A = 'http://schemas.openxmlformats.org/drawingml/2006/main', P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const pres = await xmlOf('ppt/presentation.xml'); if (!pres) throw new Error('not a pptx');
  const sz = pres.getElementsByTagNameNS(P, 'sldSz')[0];
  const cx = (sz && +sz.getAttribute('cx')) || 12192000, cy = (sz && +sz.getAttribute('cy')) || 6858000, wPt = cx / 12700;
  const el = (x, ns, name) => [...x.childNodes].filter(n => n.nodeType === 1 && n.namespaceURI === ns && n.localName === name);
  const one = (x, ns, name) => (x && el(x, ns, name)[0]) || null;
  const deep = (x, ns, name) => (x && x.getElementsByTagNameNS(ns, name)[0]) || null;
  const hex = (x) => { const c = x && deep(x, A, 'srgbClr'), v = c && c.getAttribute('val'); return v && /^[0-9a-f]{6}$/i.test(v) ? '#' + v : null; };
  const pct = (v, of) => (v / of * 100).toFixed(3) + '%';
  const order = [...pres.getElementsByTagNameNS(P, 'sldId')].map(n => n.getAttributeNS(R, 'id'));
  const prels = await xmlOf('ppt/_rels/presentation.xml.rels');
  const target = (rels, id) => { const r = rels && [...rels.getElementsByTagName('Relationship')].find(n => n.getAttribute('Id') === id); return r ? r.getAttribute('Target') : null; };
  let files = order.map(id => target(prels, id)).filter(Boolean).map(t => 'ppt/' + t.replace(/^\/?ppt\//, '').replace(/^\.\//, ''));
  if (!files.length) files = ents.map(e => e.name).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => +a.match(/\d+/)[0] - +b.match(/\d+/)[0]);
  const out = [];
  for (const [si, f] of files.entries()) {
    const sl = await xmlOf(f); if (!sl) continue;
    const rels = await xmlOf(f.replace(/slides\/(slide\d+\.xml)$/, 'slides/_rels/$1.rels'));
    const bgPr = deep(sl, P, 'bgPr'), bg = bgPr && one(bgPr, A, 'solidFill') ? hex(one(bgPr, A, 'solidFill')) : null;
    const shapes = [];
    // A group's children live in its own space: map them back onto the slide.
    const walk = (tree, map) => {
      [...tree.childNodes].filter(n => n.nodeType === 1 && n.namespaceURI === P).forEach(n => {
        const xf = deep(one(n, P, n.localName === 'graphicFrame' ? 'xfrm' : (n.localName === 'grpSp' ? 'grpSpPr' : 'spPr')) || n, A, 'xfrm') || one(n, P, 'xfrm');
        const off = xf && one(xf, A, 'off'), ext = xf && one(xf, A, 'ext');
        const box = off && ext ? map({ x: +off.getAttribute('x'), y: +off.getAttribute('y'), w: +ext.getAttribute('cx'), h: +ext.getAttribute('cy') }) : null;
        if (n.localName === 'grpSp') {
          const co = xf && one(xf, A, 'chOff'), ce = xf && one(xf, A, 'chExt');
          if (box && co && ce && +ce.getAttribute('cx') && +ce.getAttribute('cy')) {
            const sx = box.w / +ce.getAttribute('cx'), sy = box.h / +ce.getAttribute('cy'), ox = +co.getAttribute('x'), oy = +co.getAttribute('y');
            walk(n, (b) => ({ x: box.x + (b.x - ox) * sx, y: box.y + (b.y - oy) * sy, w: b.w * sx, h: b.h * sy }));
          } else walk(n, map);
        } else if (/^(sp|pic|graphicFrame|cxnSp)$/.test(n.localName)) shapes.push({ n, box });
      });
    };
    const tree = deep(sl, P, 'spTree'); if (tree) walk(tree, (b) => b);
    const para = (ap, dflt, color) => {
      const ppr = one(ap, A, 'pPr'), algn = ppr && ppr.getAttribute('algn'), bu = ppr && one(ppr, A, 'buChar');
      let t = '';
      [...ap.childNodes].filter(r => r.nodeType === 1 && r.namespaceURI === A).forEach(r => {
        if (r.localName === 'br') { t += '<br>'; return; }
        if (r.localName !== 'r' && r.localName !== 'fld') return;
        const rpr = one(r, A, 'rPr'), tx = one(r, A, 't'); if (!tx) return;
        let h = esc(tx.textContent); if (!h) return;
        const size = rpr && +rpr.getAttribute('sz'), c = color && rpr ? hex(one(rpr, A, 'solidFill')) : null;
        const st = [size ? `font-size:${(size / 100 / wPt * 100).toFixed(3)}cqw` : '', c ? `color:${c}` : ''].filter(Boolean).join(';');
        if (rpr && rpr.getAttribute('b') === '1') h = `<b>${h}</b>`;
        if (rpr && rpr.getAttribute('i') === '1') h = `<i>${h}</i>`;
        if (rpr && rpr.getAttribute('u') && rpr.getAttribute('u') !== 'none') h = `<u>${h}</u>`;
        t += st ? `<span style="${st}">${h}</span>` : h;
      });
      const a = algn === 'ctr' ? 'center' : algn === 'r' ? 'right' : algn === 'just' ? 'justify' : '';
      const mark = bu && bu.getAttribute('char') ? esc(bu.getAttribute('char').slice(0, 2)) + ' ' : '';
      return `<p style="font-size:${(dflt / wPt * 100).toFixed(3)}cqw${a ? ';text-align:' + a : ''}">${t ? mark + t : '&nbsp;'}</p>`;
    };
    const body = (txb, dflt, color) => txb ? el(txb, A, 'p').map(ap => para(ap, dflt, color)).join('') : '';
    // A placeholder with no position of its own takes the usual place of its kind.
    const usual = { title: [5, 4, 90, 16], ctrTitle: [8, 28, 84, 22], subTitle: [12, 54, 76, 20], body: [5, 24, 90, 68], obj: [5, 24, 90, 68] };
    const parts = [];
    let flow = 24;
    for (const { n, box } of shapes) {
      const ph = deep(n, P, 'ph'), type = (ph && ph.getAttribute('type')) || (ph ? 'body' : '');
      if (/^(dt|ftr|sldNum|hdr)$/.test(type)) continue;   // date, footer and slide number come from the layout
      let pos;
      if (box) pos = `left:${pct(box.x, cx)};top:${pct(box.y, cy)};width:${pct(box.w, cx)};height:${pct(box.h, cy)}`;
      else { const u = usual[type] || [5, flow, 90, 20]; if (!usual[type]) flow = Math.min(flow + 22, 80); pos = `left:${u[0]}%;top:${u[1]}%;width:${u[2]}%;height:${u[3]}%`; }
      const isTitle = /^(title|ctrTitle)$/.test(type), dflt = isTitle ? 40 : type === 'subTitle' ? 24 : 20;
      if (n.localName === 'pic') {
        const blip = deep(n, A, 'blip'), rid = blip && blip.getAttributeNS(R, 'embed'), t = rid && target(rels, rid);
        const path = t && ('ppt/' + t.replace(/^\.\.\//, '')).replace(/^ppt\/ppt\//, 'ppt/');
        const m = path && /\.(png|jpe?g|gif|bmp|webp)$/i.exec(path), e = m && ent(path);
        if (!e) continue;
        const url = URL.createObjectURL(new Blob([await e.extract()], { type: 'image/' + m[1].toLowerCase().replace('jpg', 'jpeg') }));
        _docViewUrls.push(url);
        parts.push(`<img class="dv-sh" style="${pos}" src="${url}" alt="">`);
        continue;
      }
      if (n.localName === 'graphicFrame') {
        const tbl = deep(n, A, 'tbl'); if (!tbl) continue;
        parts.push(`<div class="dv-sh" style="${pos}"><table>${el(tbl, A, 'tr').map(tr => `<tr>${el(tr, A, 'tc').map(tc => `<td>${body(one(tc, A, 'txBody'), 14, !!bg)}</td>`).join('')}</tr>`).join('')}</table></div>`);
        continue;
      }
      const spPr = one(n, P, 'spPr'), fill = spPr && one(spPr, A, 'solidFill') ? hex(one(spPr, A, 'solidFill')) : null;
      const txt = body(one(n, P, 'txBody'), dflt, !!(bg || fill));
      if (!txt.replace(/<p[^>]*>&nbsp;<\/p>/g, '') && !fill) continue;
      const anchor = deep(n, A, 'bodyPr'), mid = anchor && anchor.getAttribute('anchor') === 'ctr' || (!anchor || !anchor.getAttribute('anchor')) && /^(ctrTitle|title)$/.test(type);
      parts.push(`<div class="dv-sh${isTitle ? ' dv-sh-title' : ''}${mid ? ' dv-sh-mid' : ''}" style="${pos}${fill ? ';background:' + fill : ''}">${txt}</div>`);
    }
    out.push(`<div class="dv-slide" style="aspect-ratio:${cx} / ${cy}${bg ? ';background:' + bg : ''}" aria-label="Slide ${si + 1}">${parts.join('')}</div><div class="dv-slide-n">${si + 1} / ${files.length}</div>`);
  }
  if (!out.length) throw new Error('no slides');
  return out.join('');
}

// Pinch on a trackpad (and Ctrl + wheel) zooms the document, not the page behind.
function _docViewWheel(stage) {
  if (stage._dvWheel) return; stage._dvWheel = true;
  let acc = 0;
  stage.addEventListener('wheel', (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault(); acc += e.deltaY;
    if (Math.abs(acc) < 8) return;
    _docViewZoom(Math.round(_docViewZ * Math.exp(-acc * 0.01) * 100) / 100, true); acc = 0;
  }, { passive: false });
}

// ---- Import onto a record (Dan, 12 Dec) ----------------------------------------------------------------------------
// Inside a record's folder (Ingredients › Linalool), Import Documents or a drop onto the page attaches the files to that
// record, the same as its own Upload button: role check, fingerprint, activity log, Trash. (A separate "My Documents"
// area was built and taken out the same day: Jun, its files sat where teammates could reach them, which nobody would
// expect and which is hard to explain to a team.)
function _docImportTarget(at) {
  const { lib, item } = at || _docTreeSel;
  if (!lib || !item) return null;
  const it = _docLibAll().find(x => { const n = _docTreeNode(x); return n.lib === lib && n.item === item; });
  if (it && it.kind === 'ingredient' && it.ingId) return { etype: 'ingredient', id: it.ingId, label: item };
  const m = it && /navigate\('([\w]+)-detail',(?:\{id:)?'([^']+)'/.exec(it.jump || '');
  if (m && typeof _ATTACH_ENTITY_COLL !== 'undefined' && _ATTACH_ENTITY_COLL[m[1]]) return { etype: m[1], id: m[2], label: item };
  return null;
}
function _docTooBig(file, max) { return `${/^image\//.test(file.type || '') ? 'Image' : /^video\//.test(file.type || '') ? 'Video' : 'File'} over the size of ${max}.`; }
// Right-click a record's folder: Open, Import Documents… (into that record).
function _docFolderMenu(e, lib, item) {
  if (typeof flDropdownOpen !== 'function') return;
  e.preventDefault(); e.stopPropagation();
  const t = _docImportTarget({ lib, item });
  const no = t && _docWriteWhy(t.etype);
  _docMenuAt(e, [{ label: 'Open', onclick: () => _docTreePick(lib, item) }, { label: 'Import Documents…', disabled: !t || !!no, sub: no || '', onclick: () => _docImportPick(t) }]);
}
function _docMenuAt(e, rows) {
  const anchor = document.createElement('span');
  anchor.style.cssText = `position:fixed;left:${e.clientX}px;top:${e.clientY}px;width:1px;height:1px`;
  document.body.appendChild(anchor);
  flDropdownOpen(anchor, { style: { kind: 'action' }, align: 'left', rows });
  setTimeout(() => anchor.remove(), 400);
}
// Right-click empty space inside an open record's folder: Import Documents…
document.addEventListener('contextmenu', (e) => {
  const main = e.target.closest && e.target.closest('#content .dlt-main'); if (!main) return;
  if (e.target.closest('.dlc, .dlf, .dlf-row, #doclib-rows tr[data-row-id], thead, input, button, a')) return;
  const t = _docImportTarget(); if (!t || typeof flDropdownOpen !== 'function') return;
  e.preventDefault();
  const no = _docWriteWhy(t.etype);
  _docMenuAt(e, [{ label: 'Import Documents…', disabled: !!no, sub: no || '', onclick: () => _docImportPick(t) }]);
});
// Why this person can't add (or, del, remove) a file on a record of this type, or null (Team, 12 Dec QA): view-only
// members and read-only tabs can't; a Team role needs the record's ability (and trash.delete to remove). The same
// answers the server gives; asked here so the control is greyed with the reason instead of failing after.
function _docWriteWhy(etype, del) {
  const b = document.body;
  if (b.classList.contains('fv-viewer')) return 'View-only access: you can open files here, not add or remove them.';
  if (b.classList.contains('fl-tab-ro')) return 'Read-only here: another TTLab tab is editing.';
  const g = window.FL_ROLE_GATE, caps = window.flMyCaps;
  if (g && Array.isArray(caps)) {
    const add = typeof flFileCapMissing === 'function' ? flFileCapMissing(etype) : null;
    if (add) return g.message(caps, add);
    if (del) { const t = g.missing(caps, ['trash.delete']); if (t) return g.message(caps, t); }
  }
  return null;
}
function _docImportPick(target) {
  target = target || _docImportTarget(); if (!target) return;
  const why = _docWriteWhy(target.etype); if (why) { if (typeof toast === 'function') toast(why); return; }
  const inp = document.createElement('input'); inp.type = 'file'; inp.multiple = true;
  // In the page while the picker is open (Dan, 14 Dec, iPad): a file Google Drive has to export first (a Google Doc or
  // Slides) can keep Apple's picker busy a long time, and Safari can drop a detached input's change in that wait.
  inp.style.display = 'none'; document.body.appendChild(inp);
  inp.onchange = () => { const f = [...(inp.files || [])]; inp.remove(); _docImport(f, target || _docImportTarget()); };
  inp.addEventListener('cancel', () => inp.remove());
  inp.click();
}
async function _docImport(files, target) {
  files = [...(files || [])]; if (!files.length || !target) return;
  const no = _docWriteWhy(target.etype); if (no) { if (typeof toast === 'function') toast(no); return; }
  let done = 0; const skipped = [];
  for (const file of files) {
    try {
      if (file.size > ATTACH_PER_FILE_MAX) { skipped.push(_docTooBig(file, attachFormatBytes(ATTACH_PER_FILE_MAX))); continue; }
      await attachAdd(target.etype, target.id, 'upload', { name: file.name, mime: file.type || '', size: file.size, blob: file });
      done++;
    } catch (e) { skipped.push((e && e.message) || ('Could not add ' + file.name + '.')); }
  }
  renderDocumentsLibrary();
  // Plain words (Dan, 12 Dec): what was added, and why anything wasn't.
  const why = [...new Set(skipped)].join(' ');
  if (typeof toast === 'function') toast(done ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.documents-library.message.toast.a92bf3dc55", { defaultValue: "Added {{p0}} file{{p1}} to {{p2}}.", p0: done, p1: done === 1 ? '' : 's', p2: target.label }) : (`Added ${done} file${done === 1 ? '' : 's'} to ${target.label}.`)) + (why ? ' ' + why : '') : why);
}
// A drop anywhere on an open record's folder.
document.addEventListener('dragover', (e) => {
  const main = e.target.closest && e.target.closest('.dlt-main'); if (!main || !e.dataTransfer || ![...(e.dataTransfer.types || [])].includes('Files')) return;
  const t = _docImportTarget(); if (!t) return;
  e.preventDefault();
  if (_docWriteWhy(t.etype)) { e.dataTransfer.dropEffect = 'none'; return; }
  e.dataTransfer.dropEffect = 'copy'; document.body.classList.add('doclib-dragging');
});
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('doclib-dragging'); });
document.addEventListener('drop', (e) => {
  const main = e.target.closest && e.target.closest('.dlt-main');
  document.body.classList.remove('doclib-dragging');
  if (!main || !e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
  const t = _docImportTarget(); if (!t) return;
  e.preventDefault(); _docImport(e.dataTransfer.files, t);
});

// ---- HDR pictures (Dan, 12 Dec): a purple "HDR" right of the file icon --------------------------------------------
// Read from the file's first 512 KB, once per file per session:
//   JPEG / HEIC gain maps (Ultra HDR "hdrgm", ISO 21496-1, Apple's HDR gain map),
//   PNG cICP, AVIF / HEIC nclx color boxes with a PQ (16) or HLG (18) transfer.
const _docHdrCache = new Map();
function _docItemKey(it) { return it ? (it.doc ? 'doc:' + (it.doc.id || it.name) : it.attId ? 'att:' + it.attId : (it.kind + ':' + it.name + ':' + (it.linkLabel || ''))) : null; }
function _docHdrTag(it) { return _docHdrCache.get(_docItemKey(it)) === true ? `<span class="dl-hdr" title="High dynamic range picture">HDR</span>` : ''; }
function _docBytesHdr(u8) {
  const txt = new TextDecoder('latin1').decode(u8);
  if (/hdrgm:|ns\.adobe\.com\/hdr-gain-map|urn:iso:std:iso:ts:21496|aux:hdrgainmap|HDRGainMap/.test(txt)) return true;
  const pq = (t) => t === 16 || t === 18;
  let i = txt.indexOf('cICP');                                   // PNG: primaries, transfer, matrix, full range
  if (i >= 0 && pq(u8[i + 5])) return true;
  i = -1;
  while ((i = txt.indexOf('colrnclx', i + 1)) >= 0) {             // ISO BMFF: primaries (2 bytes), transfer (2 bytes)
    if (pq((u8[i + 10] << 8) | u8[i + 11])) return true;
  }
  return false;
}
async function _docHdrBlob(it) {
  if (it.attId && typeof attachGet === 'function') { const a = await attachGet(it.attId); return a && a.blob; }
  if (it.doc && typeof resolveDocBlobUrl === 'function') { const u = await resolveDocBlobUrl(it.doc); return u ? (await fetch(u)).blob() : null; }
  return null;
}
let _docHdrBusy = false;
async function _docHdrScan() {
  if (_docHdrBusy) return; _docHdrBusy = true;
  try {
    const seen = new Set(), list = [...(_docLibRowItems || []), ...(_docLibCardItems || [])].filter(it => _docFileIcon(it) === 'image');
    for (const it of list) {
      const k = _docItemKey(it); if (!k || seen.has(k)) continue; seen.add(k);
      if (!_docHdrCache.has(k)) {
        let hdr = false;
        try { const b = await _docHdrBlob(it); if (b) hdr = _docBytesHdr(new Uint8Array(await b.slice(0, 512 * 1024).arrayBuffer())); } catch (_) {}
        _docHdrCache.set(k, hdr);
        if (!hdr) continue;
      } else if (_docHdrCache.get(k) !== true) continue;
      // Mark what's on screen now (no redraw).
      (_docLibRowItems || []).forEach((r, ri) => { if (_docItemKey(r) !== k) return; const ic = document.querySelector(`#doclib-rows tr[data-pv-i="${ri}"] img.dl-ft-ic`); if (ic && !(ic.nextElementSibling && ic.nextElementSibling.classList.contains('dl-hdr'))) ic.insertAdjacentHTML('afterend', _docHdrTag(r)); });
      const cards = document.querySelectorAll('#doclib-cards .dlc');
      (_docLibCardItems || []).forEach((c, ci) => { if (_docItemKey(c) !== k) return; const corner = cards[ci] && cards[ci].querySelector('.dlc-corner'); if (corner && !corner.querySelector('.dl-hdr')) corner.insertAdjacentHTML('beforeend', _docHdrTag(c)); });
    }
  } finally { _docHdrBusy = false; }
}

// ---- Right-click a document (Dan, 12 Dec): Open, Open as… (a file we can't show), Download, its record, Delete ----
function _docItemMenu(e, from, i, el) {
  const list = from === 'cards' ? (_docLibCardItems || []) : (_docLibRowItems || []), it = list[i];
  if (!it || typeof flDropdownOpen !== 'function') return;
  e.preventDefault(); e.stopPropagation();
  // A right-click on an unselected item selects just it (as Finder does); on a selected one keeps the selection.
  const id = from === 'cards' ? el.dataset.bulk : el.getAttribute('data-row-id');
  const cb = id && document.querySelector(`#doclib-rows .bulk-row-cb[value="${CSS.escape(id)}"]`);
  if (cb && !cb.checked) {
    document.querySelectorAll('#doclib-rows .bulk-row-cb:checked').forEach(x => { x.checked = false; });
    cb.checked = true; if (typeof bulkCbChange === 'function') bulkCbChange('doclib-rows');
  }
  const kind = _docViewKind(it), known = ['pdf', 'image', 'word', 'deck', 'text', 'audio', 'video', 'folder'].includes(kind);
  const rows = [{ label: 'Open', onclick: () => _docViewOpen(from, i) }];
  if (!known) _DV_AS.forEach(([k, l]) => rows.push({ group: 'Open as', label: l, onclick: () => _docViewOpen(from, i, k) }));
  rows.push({ label: 'Download', onclick: () => { _docViewOpenList(list, i); _docViewDownload().then(_docViewClose); } });
  if (it.jump) rows.push({ label: `Show Attached ${_docViewLibOne(_docTreeNode(it).lib)}`, onclick: it.jump });
  const etype = it.kind === 'ingredient' ? 'ingredient' : it.recordType;
  const noDel = cb && _docWriteWhy(etype, true);
  if (cb) rows.push({ label: 'Delete…', danger: true, disabled: !!noDel, sub: noDel || '', onclick: () => bulkDeleteDocuments() });
  const anchor = document.createElement('span');
  anchor.style.cssText = `position:fixed;left:${e.clientX}px;top:${e.clientY}px;width:1px;height:1px`;
  document.body.appendChild(anchor);
  flDropdownOpen(anchor, { style: { kind: 'action' }, align: 'left', rows });
  setTimeout(() => anchor.remove(), 400);
}

// ---- Card previews from the file itself (Dan, 13 Dec) -------------------------------------------------------------
// Text and code: their first lines. CSV: its first cells. A ZIP: a small tree like its real folders. Video: a frame.
// Audio: its waveform. Drawn once per file per session; everything shown as text is escaped (nothing in a file runs).
const _dlcPvCache = new Map();
async function _docLibLoadPreviews() {
  const els = [...document.querySelectorAll('#doclib-cards .dlc-doc[data-dlc-pv]')];
  for (const host of els) {
    const it = _docLibCardItems[+host.dataset.dlcN]; if (!it || !host.isConnected) continue;
    const kind = host.dataset.dlcPv, key = kind + ':' + _docItemKey(it);
    let html = _dlcPvCache.get(key);
    if (html === undefined) {
      try { html = await _dlcPreviewHtml(kind, it); } catch (_) { html = null; }
      _dlcPvCache.set(key, html);
    }
    if (!html || !host.isConnected) continue;
    host.querySelectorAll('.dlc-lines, .dlc-sheet').forEach(x => x.remove());
    host.insertAdjacentHTML('afterbegin', html);
  }
}
// Bytes as text to show: real UTF-8 as is; otherwise (a binary file read as text) each byte that isn't text is a dot.
function _docShowText(raw) {
  let t; try { t = new TextDecoder('utf-8', { fatal: true }).decode(raw); } catch (_) { t = null; }
  if (t == null) {   // keep the readable start as UTF-8 if it is, dot the rest
    t = Array.from(raw, x => (x === 9 || x === 10 || x === 13 || (x >= 32 && x < 127)) ? String.fromCharCode(x) : '·').join('');
  }
  return t.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '·');
}
// Media goes to the player with a real media type taken from its name (Dan, 13 Dec). Files from the cloud arrive
// typed as plain binary on purpose (flInertBlob: nothing downloaded is ever run); Chrome sniffs and plays them anyway,
// Safari refuses ("No preview"). A .mov is the MP4 container: labeled video/mp4, which every browser plays (H.264).
const _DOC_MEDIA_TYPE = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', qt: 'video/mp4', webm: 'video/webm', mkv: 'video/webm', ogv: 'video/ogg',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', wave: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg',
  flac: 'audio/flac', aif: 'audio/aiff', aiff: 'audio/aiff', caf: 'audio/x-caf', amr: 'audio/amr' };
function _docPlayable(b, it) {
  if (!b) return b;
  const ext = (String((it && it.name) || '').split('.').pop() || '').toLowerCase();
  const t = String(b.type || '').toLowerCase();
  const want = _DOC_MEDIA_TYPE[ext] || (t === 'video/quicktime' ? 'video/mp4' : null);
  return want && t !== want ? new Blob([b], { type: want }) : b;
}
async function _dlcPreviewHtml(kind, it) {
  const b = await _docItemBlob(it); if (!b) return null;
  if (kind === 'sniff') {   // a type we don't know: what "Always open as" says, else what its first bytes say
    const k = _docOpenAsPref(it) || await _docSniff(b).catch(() => null);
    kind = k === 'folder' ? 'tree' : k === 'text' ? 'text' : k === 'audio' ? 'audio' : k === 'video' ? 'video' : k === 'image' ? 'image' : null;
    if (!kind) return null;
  }
  if (kind === 'image') return `<div class="dlc-thumb" style="background-image:url('${URL.createObjectURL(new Blob([b], { type: 'image/*' }))}')"></div>`;
  if (kind === 'text') {
    const t = _docShowText(new Uint8Array(await b.slice(0, 4096).arrayBuffer())).replace(/\r/g, '');
    const lines = t.split('\n').slice(0, 18).map(l => esc(l.slice(0, 80))).join('\n');
    return lines.trim() ? `<pre class="dlc-txt">${lines}</pre>` : null;
  }
  if (kind === 'csv') {
    const t = (await b.slice(0, 8192).text()).replace(/\r/g, '');
    const sep = (t.split('\n')[0].match(/\t/g) || []).length > (t.split('\n')[0].match(/,/g) || []).length ? '\t' : ',';
    const rows = t.split('\n').filter(Boolean).slice(0, 5).map(r => r.split(sep).slice(0, 4));
    if (!rows.length) return null;
    return `<div class="dlc-sheet dlc-sheet-real">${rows.map((r, ri) => [0, 1, 2, 3].map(ci => `<span class="${ri ? '' : 'h'}">${esc(String(r[ci] == null ? '' : r[ci]).replace(/^"|"$/g, '').slice(0, 14))}</span>`).join('')).join('')}</div>`;
  }
  if (kind === 'tree') {
    const ents = (await _zipEntries(b)).filter(e => !/(^|\/)(__MACOSX\/|\.DS_Store$)/.test(e.name));
    const root = { dirs: new Map(), files: [] };
    ents.forEach(e => { const parts = e.name.split('/').filter(Boolean), isDir = /\/$/.test(e.name); let n = root;
      (isDir ? parts : parts.slice(0, -1)).forEach(d => { if (!n.dirs.has(d)) n.dirs.set(d, { dirs: new Map(), files: [] }); n = n.dirs.get(d); });
      if (!isDir) n.files.push(parts[parts.length - 1]); });
    const rows = [], walk = (n, d) => {
      for (const k of [...n.dirs.keys()].sort()) { if (rows.length >= 11) return; rows.push(`<div style="--d:${d}"><b class="f"></b>${esc(k)}</div>`); walk(n.dirs.get(k), d + 1); }
      for (const f of n.files.slice().sort()) { if (rows.length >= 11) return; rows.push(`<div style="--d:${d}"><b></b>${esc(f)}</div>`); }
    };
    walk(root, 0);
    return rows.length ? `<div class="dlc-tree">${rows.join('')}</div>` : null;
  }
  if (kind === 'video') {
    const url = URL.createObjectURL(_docPlayable(b, it));
    try {
      const src = await new Promise((res) => {
        const v = document.createElement('video'); let done = false; const end = (r) => { if (!done) { done = true; res(r); } };
        v.muted = true; v.preload = 'auto'; v.playsInline = true;
        v.onloadeddata = () => { try { v.currentTime = Math.min(1, (v.duration || 2) / 4); } catch (_) { end(null); } };
        v.onseeked = () => { try { const c = document.createElement('canvas'), w = 380; c.width = w; c.height = Math.round(w * (v.videoHeight || 9) / (v.videoWidth || 16)); c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); end(c.toDataURL('image/jpeg', .8)); } catch (_) { end(null); } };
        v.onerror = () => end(null); setTimeout(() => end(null), 6000); v.src = url;
      });
      return src ? `<div class="dlc-thumb" style="background-image:url('${src}')"></div>` : null;
    } finally { URL.revokeObjectURL(url); }
  }
  if (kind === 'audio') {
    if (b.size > 30 * 1024 * 1024 || typeof OfflineAudioContext === 'undefined') return null;
    const ctx = new OfflineAudioContext(1, 2, 44100);
    const buf = await ctx.decodeAudioData(await b.arrayBuffer());
    const ch = buf.getChannelData(0), bars = 48, step = Math.max(1, Math.floor(ch.length / bars)), peaks = [];
    for (let i = 0; i < bars; i++) { let m = 0; for (let j = i * step, e = Math.min(ch.length, j + step); j < e; j += 16) m = Math.max(m, Math.abs(ch[j])); peaks.push(m); }
    const top = Math.max(.001, ...peaks);
    return `<div class="dlc-wave">${peaks.map(v => `<i style="height:${Math.max(6, Math.round(100 * v / top))}%"></i>`).join('')}</div>`;
  }
  return null;
}

// From a record's Attachments (Dan, 13 Dec): its folder on the Documents page (Attached Documents › library › record).
function flGoToDocuments(etype, id) {
  const coll = typeof _ATTACH_ENTITY_COLL !== 'undefined' ? _ATTACH_ENTITY_COLL[etype] : null;
  const rec = coll && (db[coll] || []).find(r => r && r.id === id);
  const lib = _DOC_TREE_LIB[etype];
  if (!rec || !lib) return navigate('documents');
  if (!_docTreeOn()) _docTreeSet(true);
  navigate('documents', { folder: lib, item: rec.name || rec.uid || '(record)' });
}
if (typeof window !== 'undefined') window.flGoToDocuments = flGoToDocuments;
