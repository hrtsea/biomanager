var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// DOCUMENTS — unified supporting-document store (PDS / COA / SDS / Other)
// ------------------------------------------------------------
// One model for every supporting document attached to an ingredient.
// Phase 1 (this file) ships PDS, COA, and Other on db.ingredients[i].documents[].
// SDS continues to live in its own ing.sds[] + ing.safety GHS panel for now;
// Phase 2 folds SDS into this store via a db migration (the GHS structured
// data in ing.safety stays put and stays Free — only the *file* moves).
//
// Schema — ing.documents = [{
//   id,                      // uid()
//   docType,                 // 'SDS' | 'PDS' | 'COA' | 'FRAG' | 'OTHER'
//   filename, size, type,    // file metadata
//   dataUrl,                 // base64 (survives JSON export/import, like ing.sds)
//   source,                  // 'upload' (future: 'erp' | 'extract')
//   uploadedAt,              // ISO8601
// }]
//
// Tiering (per docs/TIERING_AND_CLOUD_SYNC.md + the 2026-06-04 decision):
//   FREE  — attach / open / download / remove any document (generic storage).
//   PRO   — the *typed* intelligence layer: field extraction (PDF→data),
//           effective/expiry/version tracking + alerts, regulatory rollup.
//   Gated via hasFeature('docs.extract') / hasFeature('docs.expiry'); the
//           generic store itself is hasFeature('docs.attach') = free.
//
// Storage note: blobs now live in IndexedDB (+ Supabase Storage for Pro)
// via js/doc-blobs.js — the record keeps only a small `blobRef`, NOT base64.
// Exports re-inflate to base64 so backups stay self-contained.
// ============================================================

// 2026-06-06: blobs are off the localStorage budget (js/doc-blobs.js), so
// the old "localStorage guard" rationale for a tiny per-file cap is gone —
// raised 1.5MB → 10MB to match attachments (ATTACH_PER_FILE_MAX). The
// per-type count cap stays as a light sanity bound (UX, not storage).
const DOC_PER_FILE_MAX = 200 * 1024 * 1024;   // 200 MB per file (Dan, 13 Dec)
// Per-ingredient document caps, BY TYPE. CoA scales with LOTS (one per received
// lot), so it gets a much higher cap than SDS/PDS (which rarely need more than a
// couple of revisions). Pro is cloud-backed (Supabase Storage) rather than the
// Free tier's local IndexedDB quota, so its CoA cap is effectively unlimited —
// a high sanity ceiling, NOT Infinity, to guard against a runaway import.
const DOC_MAX_DEFAULT = 5;
const DOC_CAPS_FREE = { SDS: 5, PDS: 5, COA: 20,  FRAG: 10, OTHER: 10 };
const DOC_CAPS_PRO  = { SDS: 5, PDS: 5, COA: 500, FRAG: 25, OTHER: 25 };
function _docMaxPerType(docType) {
  const pro = (typeof hasFeature === 'function') && hasFeature('cloud.sync');   // Pro = cloud Storage
  const caps = pro ? DOC_CAPS_PRO : DOC_CAPS_FREE;
  return caps[docType] || DOC_MAX_DEFAULT;
}
const DOC_ACCEPT_TYPES = ['application/pdf'];

// docType registry — label, short glyph, and a one-line "what is this".
// SDS is listed for completeness (Phase 2) but rendered via the Safety pane
// today, so it is excluded from the Documents section UI below.
const DOC_TYPES = {
  SDS:   { get label() { return flMsg('ui.docs.type_sds', null, "Safety Data Sheet"); },  abbr: 'SDS', get hint() { return flMsg('ui.docs.hint_sds', null, "Hazard / handling / GHS"); }, inDocsSection: false },
  PDS:   { get label() { return flMsg('ui.docs.type_pds', null, "Product Data Sheet"); }, abbr: 'PDS', get hint() { return flMsg('ui.docs.hint_pds', null, "Performance specs / typical properties"); }, inDocsSection: true, findOnline: true },
  COA:   { get label() { return flMsg('ui.docs.type_coa', null, "Certificate of Analysis"); }, abbr: 'COA', get hint() { return flMsg('ui.docs.hint_coa', null, "Measured values for a received lot"); }, inDocsSection: true },
  // Jun, 23 Nov: IFRA certificates and allergen declarations had to be filed under Other. Their own band, shown on a
  // fragrance material only (or wherever one is already on file). No "Find online": suppliers issue these per product,
  // and a search mostly finds another material's certificate.
  FRAG:  { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.documents.ui.object.17dce2ccb3", { defaultValue: "Fragrance Compliance" }) : ('Fragrance Compliance')), abbr: 'FRAG', hint: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.documents.ui.object.4c0ca428d8", { defaultValue: "IFRA certificate / allergen declaration" }) : ('IFRA certificate / allergen declaration')), inDocsSection: true, fragranceOnly: true },
  OTHER: { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.documents.ui.object.8e5e18b7bd", { defaultValue: "Other Document" }) : ('Other Document')),     abbr: 'DOC', hint: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.documents.ui.object.d296bce400", { defaultValue: "Any other supporting file" }) : ('Any other supporting file')), inDocsSection: true },
};

// "Find online" search URL for publishable doc types. Only PDS qualifies:
// Product/Technical Data Sheets are published by suppliers and searchable.
// CoAs are lot-specific shipment docs (never online), so they get no link.
function docSearchUrl(docType, ing) {
  if (!DOC_TYPES[docType] || !DOC_TYPES[docType].findOnline) return null;
  const q = encodeURIComponent(`${ing.supplier || ''} ${ing.name || ''}`.trim() + ' product data sheet pdf');
  return `https://www.google.com/search?q=${q}`;
}

function _docTypeOk(t) { return Object.prototype.hasOwnProperty.call(DOC_TYPES, t); }

// All documents on an ingredient (optionally filtered by docType).
function ingDocuments(ing, docType) {
  const all = (ing && Array.isArray(ing.documents)) ? ing.documents : [];
  return docType ? all.filter(d => d.docType === docType) : all;
}

// ---- mutations (Free) --------------------------------------

async function docAttach(ingredientId, docType, file) {
  const ing = db.ingredients.find(i => i.id === ingredientId);
  if (!ing) return { error: flMsg('ui.docs.err_ingredient_not_found', null, "Ingredient not found") };
  if (!_docTypeOk(docType)) return { error: flMsg('ui.docs.err_unknown_type', null, "Unknown document type") };
  if (!DOC_ACCEPT_TYPES.includes(file.type)) {
    return { error: flMsg('ui.docs.err_pdf_only', null, "Only PDF files are accepted.") };
  }
  if (file.size > DOC_PER_FILE_MAX) {
    return { error: flMsg('ui.docs.err_file_too_large', { n: (DOC_PER_FILE_MAX / 1024 / 1024).toFixed(1) }, `File too large (max ${(DOC_PER_FILE_MAX / 1024 / 1024).toFixed(1)} MB).`) };
  }
  ing.documents = ing.documents || [];
  const _capN = _docMaxPerType(docType);
  if (ingDocuments(ing, docType).length >= _capN) {
    return Promise.resolve({ error: flMsg('ui.docs.err_max_files', { n: _capN, type: docType }, `Maximum ${_capN} ${docType} files. Remove one to add another.`) });
  }
  const docId = uid();
  try {
    // Blob → IndexedDB (+ Supabase Storage if Pro); record keeps only a
    // small blobRef, so saveDB() no longer risks the localStorage quota.
    const blobRef = await storeDocFile(file, { entityType: 'ingredient', recordId: ing.id, docId,
      onStorage: flStorageLanded('ingredients', ing.id, 'documents', docId, _docPersistIngredient) });   // re-sync once the cloud path lands
    // The live record, not `ing`: a pull during the hash / IndexedDB write can
    // replace it, and a file pushed onto the stale copy never synced (38i).
    const live = db.ingredients.find(i => i.id === ingredientId);
    if (!live) return { error: flMsg('ui.docs.err_ing_deleted', null, "The ingredient was deleted while the file was saving.") };
    live.documents = live.documents || [];
    live.documents.push({
      id:         docId,
      docType,
      filename:   file.name,
      size:       file.size,
      type:       file.type,
      blobRef,
      source:     'upload',
      uploadedAt: new Date().toISOString(),
      addedBy:    (typeof flFileAddedBy === 'function') ? flFileAddedBy() : null,
      ...((typeof flFileAddedByName === 'function' && flFileAddedByName()) ? { addedByName: flFileAddedByName() } : {}),
    });
    if (typeof flFileTrail === 'function') flFileTrail('added', 'ingredient', live, live.documents[live.documents.length - 1], DOC_TYPES[docType] && DOC_TYPES[docType].label);
    _docPersistIngredient(live);
    return { ok: true, docId };
  } catch (e) {
    console.warn('[documents] attach failed', e);
    return { error: flMsg('ui.docs.err_store_failed', null, "Could not store file") };
  }
}

function docRemove(ingredientId, docId, _confirmed) {
  const ing = db.ingredients.find(i => i.id === ingredientId);
  if (!ing || !Array.isArray(ing.documents)) return;
  const doc = ing.documents.find(d => d.id === docId);
  const label = doc?.filename || flMsg('ui.docs.this_document', null, "this document");
  if (!_confirmed) {
    confirmDataAction({
      title: flMsg('ui.docs.delete_title', { label: esc(label) }, `Delete "${esc(label)}"?`),
      message: `${flMsg('ui.docs.recover_in_trash', null, "You can recover this in Trash.")}${(() => {
        // Lots that link it as their CoA (36g): they show "CoA (in Trash)" and
        // count as missing a certificate until it is restored.
        const lots = (db.lots || []).filter(l => l && l.coaDocId === docId && l.ingredientId === ingredientId);
        if (!lots.length) return '';
        const names = lots.slice(0, 6).map(l => esc(l.lotNumber || l.uid || flMsg('ui.docs.lot_fallback', null, "lot"))).join(', ') + (lots.length > 6 ? flMsg('ui.docs.more_lots', { n: lots.length - 6 }, `, +${lots.length - 6} more`) : '');
        return `\n\n${lots.length === 1 ? flMsg('ui.docs.lots_msg_one', { names }, `Lot ${names} uses it as its Certificate of Analysis: it will show no CoA until you restore it, and keep the link.`) : flMsg('ui.docs.lots_msg_many', { names }, `Lots ${names} use it as their Certificate of Analysis: they will show no CoA until you restore it, and keep the link.`)}`;
      })()}`,
      confirmLabel: flMsg('ui.docs.confirm_delete', null, "Delete"), danger: true,
      onConfirm: () => docRemove(ingredientId, docId, true),
    });
    return;
  }
  // Recoverable delete: move the document into the ingredient's _trashedFiles[]
  // (Trash) instead of removing it + its blob outright. The blob stays until the
  // file is permanently purged from Trash (or the ingredient is).
  if (doc && typeof flFileTrail === 'function') flFileTrail('trashed', 'ingredient', ing, doc, DOC_TYPES[doc.docType] && DOC_TYPES[doc.docType].label);
  if (typeof _fileToTrash === 'function') { _fileToTrash('document', ing, 'documents', doc); }
  else { ing.documents = ing.documents.filter(d => d.id !== docId); if (doc && doc.blobRef) _docCleanupBlob(doc.blobRef); }
  _docPersistIngredient(ing);
}

// ============================================================
// UI — "Documents" section in the ingredient form
// ============================================================

function _ingModalDocumentsHtml(ing, editing = true) {
  if (!ing || !ing.id) {
    return `<div style="font-size:12.5px;color:var(--text-muted);padding:10px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px">
      ${flMsg('ui.docs.save_first', null, "Save the ingredient first to attach PDS, CoA, or other documents.")}
    </div>`;
  }
  const canExtract = (typeof hasFeature === 'function') ? hasFeature('docs.extract') : false;
  const canExpiry  = (typeof hasFeature === 'function') ? hasFeature('docs.expiry')  : false;
  const sdsN = ingDocuments(ing, 'SDS').length;
  // On the detail page "Safety" is a tab one click away, so link it.
  const onDetail = typeof document !== 'undefined' && !!document.getElementById('ing-tabs') && typeof switchIngTab === 'function';
  const safety = onDetail ? `<a style="color:var(--primary);cursor:pointer;font-weight:600" onclick="switchIngTab('safety')">${flMsg('ui.docs.tab_safety', null, "Safety")}</a>` : '<strong>' + flMsg('ui.docs.tab_safety', null, "Safety") + '</strong>';
  const note = `<div style="font-size:11px;color:var(--text-muted);margin-bottom:10px">${flMsg('ui.docs.sds_note_pre', null, "Safety Data Sheets are managed under")} ${safety}${sdsN ? ' ' + flMsg('ui.docs.sds_on_file', { n: sdsN }, `(${sdsN} on file)`) : ''}${flMsg('ui.docs.sds_note_suf', null, ".")}</div>`;
  const groups = Object.entries(DOC_TYPES).filter(([t, m]) => m.inDocsSection && (!m.fragranceOnly || _docFragranceBand(ing, t)));
  return note + `<div class="doc-bands">${groups.map(([t, meta]) => _docGroupHtml(ing, t, meta, canExtract, canExpiry, editing)).join('')}</div>`;
}

// The Fragrance Compliance band: for a fragrance material (its class or function, or any fragrance data), and for any
// ingredient that already holds such a file, so a file never goes out of reach when the class changes.
function _docFragranceBand(ing, docType) {
  if (ingDocuments(ing, docType).length) return true;
  // The Fragrance class too (dogfooding, 23 Nov): a flavor in that class is offered the Fragrance details form, and
  // that form says to attach the certificate here, yet the band was missing until limits were saved, so Natural
  // Vanilla Flavor's certificate and declaration had to go under Other.
  if (ing && ing.ingredientClass === 'fragrance') return true;
  try { return typeof flFrIsMaterial === 'function' && !!flFrIsMaterial(ing); } catch (_) { return false; }
}

function _docGroupHtml(ing, docType, meta, canExtract, canExpiry, editing = true) {
  const docs = ingDocuments(ing, docType);
  const _cap = _docMaxPerType(docType);
  const full = docs.length >= _cap;
  // Don't print a confusing "max 500" for the effectively-unlimited Pro CoA cap.
  const _capLabel = _cap >= 50 ? '' : flMsg('ui.docs.cap_suffix', { n: _cap }, `, max ${_cap}`);
  const list = docs.length
    ? `<div style="display:flex;flex-direction:column;gap:4px">
        ${docs.map(d => _docRowHtml(ing, d, canExtract, canExpiry, editing)).join('')}
      </div>`
    : `<div style="font-size:12px;color:var(--text-muted);font-style:italic">${flMsg('ui.docs.empty_files', { abbr: meta.abbr }, `No ${meta.abbr} files attached.`)}</div>`;
  // One band per type: what it is and how to add one together on the left, its files on the right.
  // Quiet text links in the edit dialog, like the other form fields' Upload (Jun, 30 Nov).
  const actions = editing ? `<div class="doc-band-actions">${flQuietLinksHtml([
        { text: flMsg('ui.att.upload', null, "Upload"), onclick: `uploadDocFromModal('${ing.id}', '${docType}')`, disabled: full, title: full ? flMsg('ui.docs.limit_reached', null, "Limit reached") : flMsg('ui.docs.upload_pdf_title', { n: (DOC_PER_FILE_MAX/1024/1024).toFixed(1) }, `Upload a PDF (max ${(DOC_PER_FILE_MAX/1024/1024).toFixed(1)} MB)`) },
        meta.findOnline ? { text: flMsg('ui.docs.find_online', null, "Find online"), href: docSearchUrl(docType, ing), title: flMsg('ui.docs.find_online_title', { abbr: meta.abbr }, `Search suppliers for a ${meta.abbr}`) } : null])}</div>` : '';
  return `
    <div class="doc-band">
      <div class="doc-band-head">
        <div class="doc-band-title">${esc(meta.label)} (${meta.abbr}${_capLabel})</div>
        <div class="doc-band-hint">${esc(meta.hint)}</div>
        ${actions}
      </div>
      <div class="doc-band-files">${list}</div>
    </div>`;
}

// Pro-gated "extract fields" affordance. Free users see a disabled ✦ Pro
// button (the upsell); Pro users see it enabled (extraction itself is a
// follow-up — stubbed to a toast for now).
function _docExtractBtn(ingredientId, docId, canExtract) {
  if (canExtract) {
    return `<button type="button" class="btn btn-secondary btn-sm btn-mini" style="padding:2px 6px;font-size:11px" onclick="extractDocFromModal('${ingredientId}', '${docId}')" title="${flMsg('ui.docs.extract_title', null, "Extract fields from this PDF")}">${flMsg('ui.docs.extract_btn', null, "Extract")}</button>`;
  }
  return `<button type="button" class="btn btn-secondary btn-sm btn-mini" style="padding:2px 6px;font-size:11px;opacity:0.6" onclick="docProUpsell()" title="${flMsg('ui.docs.pro_title', null, "Field extraction is a Pro feature")}">✦ Pro</button>`;
}

// ============================================================
// Expiry / version tracking (Pro — docs.expiry)
// ------------------------------------------------------------
// effectiveDate / expiryDate (YYYY-MM-DD) + version on the document record.
// Status badge (Valid / Expires Nd / Expired) drives compliance freshness —
// most important for SDS and CoA. Inline editor (no nested modal).
// ============================================================
function docExpiryStatus(doc) {
  if (!doc || !doc.expiryDate) return { status: 'none' };
  const exp = new Date(doc.expiryDate + 'T00:00:00');
  if (isNaN(exp.getTime())) return { status: 'none' };
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const days = Math.round((exp - today) / 86400000);
  if (days < 0)  return { status: 'expired', label: flMsg('ui.docs.status_expired', null, "Expired"),          color: 'var(--danger)' };
  if (days <= 30) return { status: 'soon',   label: flMsg('ui.docs.status_expires', { days }, `Expires ${days}d`), color: 'var(--dk-amber-fg, #b45309)' };
  return { status: 'current', label: flMsg('ui.docs.status_valid', null, "Valid"), color: 'var(--dk-green-fg, #15803d)' };
}

// Roll-up — count expired / expiring-soon documents in a set.
function docsExpiryCount(docs) {
  let expired = 0, soon = 0;
  (docs || []).forEach(d => { const s = docExpiryStatus(d); if (s.status === 'expired') expired++; else if (s.status === 'soon') soon++; });
  return { expired, soon };
}

// Inline ⚠ indicator for list rows (ingredients table / cards). Pro-gated.
// Red if any document is expired, amber if only expiring-soon. Empty otherwise.
function ingExpiryIndicatorHtml(ing) {
  if (typeof hasFeature === 'function' && !hasFeature('docs.expiry')) return '';
  const { expired, soon } = docsExpiryCount(ing && ing.documents);
  if (!expired && !soon) return '';
  const color = expired ? 'var(--danger)' : '#b45309';
  const _parts = [expired ? flMsg('ui.docs.tip_expired', { n: expired }, `${expired} expired`) : '', soon ? flMsg('ui.docs.tip_expiring', { n: soon }, `${soon} expiring soon`) : ''].filter(Boolean).join(' · ');
  const title = (expired + soon) === 1 ? flMsg('ui.docs.tip_docs_one', { parts: _parts }, `${_parts} document`) : flMsg('ui.docs.tip_docs_many', { parts: _parts }, `${_parts} documents`);
  return `<span title="${esc(title)}" style="margin-left:6px;font-size:11px;color:${color};vertical-align:middle;cursor:help"><span class="fl-warn" aria-hidden="true"></span></span>`;
}

// Small count badge for a tab label (Documents / Safety). Pro-gated. Red for
// any expired, amber for expiring-soon, nothing otherwise.
function _tabExpiryBadge(docs) {
  if (typeof hasFeature === 'function' && !hasFeature('docs.expiry')) return '';
  const { expired, soon } = docsExpiryCount(docs);
  if (expired) return `<span style="margin-left:5px;font-size:9.5px;background:var(--danger);color:#fff;padding:0 5px;border-radius:8px;vertical-align:middle" title="${expired === 1 ? flMsg('ui.docs.expired_doc_one', { n: expired }, `${expired} expired document`) : flMsg('ui.docs.expired_doc_many', { n: expired }, `${expired} expired documents`)}">${expired}</span>`;
  if (soon) return `<span style="margin-left:5px;font-size:9.5px;background:#b45309;color:#fff;padding:0 5px;border-radius:8px;vertical-align:middle" title="${soon === 1 ? flMsg('ui.docs.expiring_doc_one', { n: soon }, `${soon} document expiring soon`) : flMsg('ui.docs.expiring_doc_many', { n: soon }, `${soon} documents expiring soon`)}">${soon}</span>`;
  return '';
}

// Shared expiry affordances — reused by the Documents section (_docRowHtml)
// AND the bespoke SDS rows in the Safety pane (js/views/ingredients.js).
function _docExpiryBadgeHtml(d, canExpiry) {
  const st = docExpiryStatus(d);
  if (!canExpiry || st.status === 'none') return '';
  const titleBits = [d.effectiveDate ? flMsg('ui.docs.effective_n', { date: d.effectiveDate }, `Effective ${d.effectiveDate}`) : '', d.expiryDate ? flMsg('ui.docs.expires_n', { date: d.expiryDate }, `Expires ${d.expiryDate}`) : '', d.version ? `v${d.version}` : ''].filter(Boolean).join(' · ');
  return `<span style="font-size:10px;padding:1px 6px;border-radius:8px;border:1px solid ${st.color};color:${st.color};white-space:nowrap" title="${esc(titleBits)}">${esc(st.label)}</span>`;
}
// The 📅 editor shows for any doc when expiry tracking is on (Pro), AND for
// CoA always — because a CoA's lot # / received date is basic Free metadata.
function _docDatesBtnHtml(d, canExpiry) {
  const isCoA = d && d.docType === 'COA';
  if (!canExpiry && !isCoA) return '';
  const title = isCoA ? (canExpiry ? flMsg('ui.docs.set_coa_dates_full', null, "Set lot # / received / expiry") : flMsg('ui.docs.set_coa_dates', null, "Set lot # / received date")) : flMsg('ui.docs.set_expiry_dates', null, "Set effective / expiry date + version");
  return `<button type="button" class="btn btn-secondary btn-sm btn-mini" style="padding:2px 6px;font-size:11px" onclick="toggleDocDates('${d.id}')" title="${title}">📅</button>`;
}
function _docDatesEditorHtml(ing, d, canExpiry) {
  const isCoA = d && d.docType === 'COA';
  if (!canExpiry && !isCoA) return '';
  const lbl = 'font-size:10.5px;color:var(--text-muted);text-transform:none;font-weight:400';
  // CoA lot fields = Free (which lot this CoA certifies). Expiry/version = Pro.
  const lotFields = isCoA ? `
        <label style="${lbl}">${flMsg('ui.docs.field_lot_no', null, "Lot #")}<br><input type="text" id="dxd-lot-${d.id}" value="${esc(d.lotNumber || '')}" placeholder="LOT-…" style="font-size:12px;width:130px"></label>
        <label style="${lbl}">${flMsg('ui.docs.field_received', null, "Received")}<br><input type="date" id="dxd-rcv-${d.id}" value="${esc(d.receivedDate || '')}" style="font-size:12px"></label>` : '';
  const expFields = canExpiry ? `
        <label style="${lbl}">${flMsg('ui.docs.field_effective', null, "Effective")}<br><input type="date" id="dxd-eff-${d.id}" value="${esc(d.effectiveDate || '')}" style="font-size:12px"></label>
        <label style="${lbl}">${flMsg('ui.docs.field_expiry', null, "Expiry / review-by")}${flDateQuickHtml('dxd-exp-' + d.id, { from: 'dxd-eff-' + d.id + (isCoA ? ',dxd-rcv-' + d.id : ''), fromLabel: flMsg('ui.docs.from_label_effective', null, "effective date"), add: [[1, 'y'], [3, 'y']] })}<br><input type="date" id="dxd-exp-${d.id}" value="${esc(d.expiryDate || '')}" style="font-size:12px"></label>
        <label style="${lbl}">${flMsg('ui.docs.field_version', null, "Version")}<br><input type="text" id="dxd-ver-${d.id}" value="${esc(d.version || '')}" placeholder="3.1" style="font-size:12px;width:70px"></label>` : '';
  return `<div id="dxd-${d.id}" style="display:none;grid-column:1/-1;margin-top:6px;padding:8px;background:var(--dk-surface, #fff);border:1px dashed var(--border);border-radius:6px">
      <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end;text-transform:none">
        ${lotFields}${expFields}
        <button type="button" class="btn btn-primary btn-sm btn-mini" style="padding:3px 12px" onclick="saveDocDates('${ing.id}','${d.id}')">${flMsg('ui.docs.save', null, "Save")}</button>
      </div>
    </div>`;
}

// "⊕ Lot" — one-click receive a lot from a CoA (Pro). Opens the Receive-lot
// modal preselected to this CoA, which prefills lot #/received/expiry; the user
// only enters the quantity. Only for CoA docs when lot tracking is unlocked.
function _docCreateLotBtnHtml(ing, d) {
  if (!d || d.docType !== 'COA') return '';
  const on = (typeof _lotsFeatureOn === 'function') ? _lotsFeatureOn()
    : (typeof hasFeature !== 'function' || hasFeature('inventory.lots'));
  if (!on) return '';
  return `<button type="button" class="btn btn-secondary btn-sm btn-mini" style="padding:2px 8px;font-size:11px" onclick="openReceiveLotModal('${ing.id}','${d.id}')" title="${flMsg('ui.docs.receive_lot_title', null, "Receive a lot from this CoA; prefills lot # / received / expiry")}">⊕ ${flMsg('ui.col.lot', null, "Lot")}</button>`;
}

// CoA lot chip shown on the row when a lot # is set (or a lot links this CoA).
// On the detail page it opens the Inventory tab and flashes that lot's row
// (build 34c); in the edit modal it stays a plain chip.
function _docLotFor(ing, d) {
  const lots = ((typeof db !== 'undefined' && db.lots) || []).filter(l => l && ing && l.ingredientId === ing.id);
  return lots.find(l => l.coaDocId === d.id) || (d.lotNumber ? lots.find(l => String(l.lotNumber || '').trim() === String(d.lotNumber).trim()) : null) || null;
}
function _docLotChipHtml(d, ing) {
  if (!d || d.docType !== 'COA') return '';
  const lot = ing ? _docLotFor(ing, d) : null;
  const num = d.lotNumber || (lot && lot.lotNumber);
  if (!num) return '';
  const style = 'font-size:10px;padding:1px 6px;border-radius:4px;background:var(--dk-indigo-bg, #eef2ff);border:1px solid var(--dk-indigo-line, #c7d2fe);color:var(--dk-indigo-fg, #4338ca);white-space:nowrap';
  const onDetail = typeof document !== 'undefined' && !!document.getElementById('ing-tabs') && !document.getElementById('modal-documents-pane');
  if (lot && onDetail) {
    return `<a role="button" tabindex="0" onclick="_docOpenLot('${ing.id}','${lot.id}')" style="${style};cursor:pointer;text-decoration:none" title="${flMsg('ui.docs.open_lot_title', { lot: esc(num) }, `Open lot ${esc(num)} on the Inventory tab`)}">${flMsg('ui.docs.lot_n', { lot: esc(num) }, `Lot ${esc(num)}`)}</a>`;
  }
  return `<span style="${style}" title="${esc(d.receivedDate ? flMsg('ui.docs.received_n', { date: d.receivedDate }, `Received ${d.receivedDate}`) : flMsg('ui.docs.lot_n', { lot: num }, `Lot ${num}`))}">${flMsg('ui.docs.lot_n', { lot: esc(num) }, `Lot ${esc(num)}`)}</span>`;
}
function _docOpenLot(ingId, lotId) {
  if (typeof _bcFlagLotFlash === 'function') _bcFlagLotFlash(lotId, ingId);
  if (typeof navigate === 'function') navigate('ingredient-detail', { id: ingId, tab: 'inventory' });
}

// One document row in the Documents section. SDS rows live in the Safety pane
// and reuse the badge/btn/editor helpers above with their own remove handler.
function _docRowHtml(ing, d, canExtract, canExpiry, editing = true) {
  return `<div style="display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:8px;padding:5px 8px;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:6px;font-size:12px">
      ${flFileIconHtml(d.filename, d.mime || d.type)}
      <span style="min-width:0"><span role="button" tabindex="0" onclick="downloadIngredientDoc('${ing.id}','${d.id}',true)" style="display:block;color:var(--primary);cursor:pointer;text-decoration:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(d.filename)}</span>${typeof flFileAddedHtml === 'function' ? flFileAddedHtml(d.addedBy, d.uploadedAt, d.addedByName) : ''}</span>
      <span style="display:flex;align-items:center;gap:6px">
        ${_docLotChipHtml(d, ing)}
        ${_docExpiryBadgeHtml(d, canExpiry)}
        <span style="color:var(--text-muted)">${(d.size / 1024).toFixed(0)} KB</span>
        ${editing ? `${_docDatesBtnHtml(d, canExpiry)}
        ${_docCreateLotBtnHtml(ing, d)}
        ${_docExtractBtn(ing.id, d.id, canExtract)}
        <button type="button" class="btn btn-secondary btn-sm btn-mini" style="padding:2px 6px;font-size:11px" onclick="removeDocFromModal('${ing.id}', '${d.id}')"><span class="fl-cross" aria-hidden="true"></span></button>` : ''}
      </span>
      ${editing ? _docDatesEditorHtml(ing, d, canExpiry) : ''}
    </div>`;
}

function toggleDocDates(docId) {
  const el = document.getElementById('dxd-' + docId);
  if (el) el.style.display = (el.style.display === 'none') ? '' : 'none';
  // Open: a teammate changing these dates meanwhile says so (edit-watch.js, 11u).
  const ing = el && el.style.display !== 'none' ? (db.ingredients || []).find(i => (i.documents || []).some(d => d && d.id === docId)) : null;
  if (ing && typeof flInlineEditBegin === 'function') flInlineEditBegin('doc-dates:' + docId, {
    dbKey: 'ingredients', id: ing.id, what: flMsg('ui.docs.inline_edit_what', null, "this document's dates"), part: r => _docDatesPart(r, docId),
    container: () => document.getElementById('dxd-' + docId),
    isOpen: () => { const e = document.getElementById('dxd-' + docId); return !!(e && e.isConnected && e.style.display !== 'none'); },
    reopen: () => _docDatesRefill(ing.id, docId),
    close: () => { const e = document.getElementById('dxd-' + docId); if (e) e.style.display = 'none'; },
  });
}
const _DOC_DATE_FIELDS = [['lot', 'lotNumber'], ['rcv', 'receivedDate'], ['eff', 'effectiveDate'], ['exp', 'expiryDate'], ['ver', 'version']];
function _docDatesPart(ing, docId) {
  const d = ((ing && ing.documents) || []).find(x => x && x.id === docId);
  return d ? _DOC_DATE_FIELDS.map(([, f]) => d[f] || '') : null;
}
// Take theirs: the open editor's fields take the saved values (it stays open).
function _docDatesRefill(ingId, docId) {
  const ing = (db.ingredients || []).find(i => i.id === ingId);
  const d = ing && (ing.documents || []).find(x => x && x.id === docId);
  if (!d) return;
  _DOC_DATE_FIELDS.forEach(([k, f]) => { const e = document.getElementById(`dxd-${k}-${docId}`); if (e) e.value = d[f] || ''; });
  toggleDocDates(docId); toggleDocDates(docId);   // close + open: re-registers on this version
}

function saveDocDates(ingredientId, docId) {
  if (typeof flInlineEditHeld === 'function' && flInlineEditHeld('doc-dates:' + docId)) return;
  const ing = db.ingredients.find(i => i.id === ingredientId);
  const doc = ing && (ing.documents || []).find(d => d.id === docId);
  if (!doc) return;
  // Only touch fields whose input is actually present (an editor may show a
  // subset by tier / doc type), so a partial save never wipes other fields.
  const setFromEl = (id, field) => { const el = document.getElementById(id); if (!el) return; const v = (el.value || '').trim(); if (v) doc[field] = v; else delete doc[field]; };
  setFromEl('dxd-lot-' + docId, 'lotNumber');
  setFromEl('dxd-rcv-' + docId, 'receivedDate');
  setFromEl('dxd-eff-' + docId, 'effectiveDate');
  setFromEl('dxd-exp-' + docId, 'expiryDate');
  setFromEl('dxd-ver-' + docId, 'version');
  _docPersistIngredient(ing);   // persist + sync the document metadata change
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.documents.message.toast.715f886948", { defaultValue: "Document details saved." }) : ('Document details saved.')), 'info');
  _refreshDocSafetyViews(ingredientId);
}

// Re-render whichever document/safety surfaces are on screen. Prefer modal
// panes (an edit modal can sit on top of a detail view, so check it first).
function _refreshDocSafetyViews(ingredientId) {
  const inModal = document.getElementById('modal-safety-pane') || document.getElementById('modal-documents-pane');
  if (inModal) {
    if (typeof _refreshModalDocumentsPane === 'function') _refreshModalDocumentsPane(ingredientId);
    if (document.getElementById('modal-safety-pane') && typeof _refreshModalSafetyPane === 'function') _refreshModalSafetyPane(ingredientId);
    return;
  }
  if (document.getElementById('ing-tabs') && typeof renderIngredientDetail === 'function') {
    try { renderIngredientDetail(ingredientId); } catch (e) {}
  }
}

// Refresh whichever Documents pane(s) are on screen — the edit modal
// (#modal-documents-pane) and/or the detail view's Documents tab
// (#detail-documents-pane). The same render + handlers serve both.
function _refreshModalDocumentsPane(ingredientId) {
  const ing = db.ingredients.find(i => i.id === ingredientId);
  if (!ing) return;
  const html = _ingModalDocumentsHtml(ing);
  ['modal-documents-pane', 'detail-documents-pane'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = html;
  });
}

function uploadDocFromModal(ingredientId, docType) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/pdf';
  input.onchange = async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    const res = await docAttach(ingredientId, docType, file);
    if (res?.error) { if (typeof toast === 'function') toast(res.error); return; }
    _refreshModalDocumentsPane(ingredientId);
  };
  input.click();
}

function removeDocFromModal(ingredientId, docId) {
  const ing = db.ingredients.find(i => i.id === ingredientId);
  const doc = ing && (ing.documents || []).find(d => d.id === docId);
  const label = doc?.filename || flMsg('ui.docs.this_document', null, "this document");
  // Own the confirm so the refresh runs AFTER removal (inside onConfirm),
  // not synchronously before the user confirms — that caused the row to
  // require a second ✕ click to disappear.
  // docRemove moves the file to Trash (restorable), so say that; this used to
  // claim the removal was permanent (build 34b).
  confirmDataAction({
    title: flMsg('ui.docs.delete_title', { label: esc(label) }, `Delete "${esc(label)}"?`),
    message: flMsg('ui.docs.recover_in_trash', null, "You can recover this in Trash."),
    confirmLabel: flMsg('ui.docs.confirm_delete', null, "Delete"), danger: true,
    onConfirm: () => { docRemove(ingredientId, docId, true); _refreshModalDocumentsPane(ingredientId); },
  });
}

function extractDocFromModal(ingredientId, docId) {
  if (typeof extractDocument === 'function') { extractDocument(ingredientId, docId); return; }
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.documents.message.toast.6ac8e396c5", { defaultValue: "Field extraction is unavailable." }) : ('Field extraction is unavailable.')), 'info');
}

function docProUpsell() {
  if (typeof toast === 'function') {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.documents.message.toast.dc298a7a78", { defaultValue: "Field extraction turns your PDS/CoA PDFs into structured data — a Pro feature." }) : ('Field extraction turns your PDS/CoA PDFs into structured data — a Pro feature.')), 'info');
  }
}
