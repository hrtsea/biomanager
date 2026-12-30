var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// APPROVED SOURCES (ASL/AML) — supplier traceability, Phase 1.
// ------------------------------------------------------------
// An ingredient is a FUNCTIONAL SLOT; a "source" is a supplier/manufacturer
// qualified to fill it. Multiple sources can supply the same ingredient without
// touching any formula (the whole point — see docs/SUPPLIER_TRACEABILITY_PLAN.md).
// A received lot references the source it came from via lot.sourceId (Phase 1b).
//
// Phase 1 stores supplier/manufacturer as NAME strings; Phase 2 promotes them to
// first-class db.suppliers[] entities. Supplier = who you buy from; manufacturer =
// who made it (recalls/equivalence hinge on the manufacturer).
//
//   ing.sources[] = { id, supplier, manufacturer, partNo, grade,
//                     status:'trial'|'qualified'|'disqualified', primary:bool,
//                     qualifiedDate, notes, createdAt }
//
// Sync: ingredient is a synced entity, so every write goes through
// updateIngredient() (saveDB + _proHook) — never a bare saveDB.
// ============================================================

const _SRC_STATUSES = ['qualified', 'trial', 'disqualified'];
// Same grade vocabulary the +Ingredient form offers (otherSelectHtml).
const _SRC_GRADE_OPTIONS = ['', 'ACS Reagent', 'HPLC', 'USP', 'NF', 'FCC', 'Technical', 'Laboratory', 'Pharmaceutical', 'Food'];
// Distinct supplier + manufacturer names already used across the workspace — feeds
// a <datalist> so the source modal offers selection-assist without a fixed list.
function _srcKnownNames() {
  const set = new Set();
  (db.suppliers || []).forEach(s => { if (s && s.name && !s._trashed) set.add(String(s.name).trim()); });
  (db.ingredients || []).forEach(i => {
    if (i && i.supplier) set.add(String(i.supplier).trim());
    (i && i.sources || []).forEach(s => {
      if (s.supplier) set.add(String(s.supplier).trim());
      if (s.manufacturer) set.add(String(s.manufacturer).trim());
    });
  });
  return [...set].filter(Boolean).sort((a, b) => a.localeCompare(b));
}
function _srcNow() { return (typeof now === 'function') ? now() : new Date().toISOString(); }
function _srcId() { return (typeof uid === 'function') ? uid() : ('src-' + Math.random().toString(36).slice(2)); }
function _srcT(v) { return (v == null ? '' : String(v)).trim(); }
function _srcStatus(s) { return _SRC_STATUSES.indexOf(s) >= 0 ? s : 'qualified'; }

// Real, stored sources (may be empty).
function ingSources(ing) { return (ing && Array.isArray(ing.sources)) ? ing.sources : []; }

// A source object seeded from the ingredient's legacy scalar supplier/catalog, so
// an un-migrated ingredient still has a primary source to show / attach lots to.
function _srcFromLegacy(ing) {
  return { id: _srcId(), supplier: _srcT(ing.supplier), manufacturer: '', partNo: _srcT(ing.catalog),
           grade: _srcT(ing.grade), status: 'qualified', primary: true, qualifiedDate: null,
           notes: '', createdAt: _srcNow() };
}

// Display list: real sources if any; else a synthetic primary from the legacy
// scalar (marked implied, id:'' — not persisted until a write materializes it).
function ingSourcesForDisplay(ing) {
  const real = ingSources(ing);
  if (real.length) return real;
  if (ing && _srcT(ing.supplier)) {
    return [{ id: '', supplier: _srcT(ing.supplier), manufacturer: '', partNo: _srcT(ing.catalog),
              grade: _srcT(ing.grade), status: 'qualified', primary: true, implied: true }];
  }
  return [];
}

// Real sources as a fresh array, seeding the legacy source first so the FIRST
// write never silently drops the ingredient's existing supplier.
function _materializedSources(ing) {
  const real = ingSources(ing);
  if (real.length) return real.map(s => ({ ...s }));
  if (_srcT(ing.supplier)) return [_srcFromLegacy(ing)];
  return [];
}

function primarySource(ing) {
  const list = ingSourcesForDisplay(ing);
  return list.find(s => s.primary) || list[0] || null;
}
function sourceById(ing, id) {
  if (!id) return null;
  return ingSources(ing).find(s => s.id === id) || null;
}
// Resolve the source a lot came from (falls back to the lot's legacy supplier string).
// Resolves a lot to its approved source. Lots received before the sources
// list existed carry only a free-text `supplier`; those fall back to a
// case-insensitive name match against the ingredient's sources (marked
// `implied:true`) so legacy stock still traces to the source it came from —
// and a later disqualification of that source still flags the lot.
function resolveLotSource(lot, ing) {
  if (!lot || !ing) return null;
  if (lot.sourceId) { const s = sourceById(ing, lot.sourceId); if (s) return s; }
  const name = _srcT(lot.supplier).toLowerCase();
  if (!name) return null;
  // The same list the Approved sources table shows: an ingredient with only its legacy supplier shows it as the
  // qualified primary, so its lots come from it (8 Dec dogfood: the Release dialog called BASF "not an approved source"
  // while the table behind it listed BASF, Primary).
  const hit = ingSourcesForDisplay(ing).find(s => _srcT(s.supplier).toLowerCase() === name || _srcT(s.manufacturer).toLowerCase() === name);
  return hit ? { ...hit, implied: true } : null;
}
// A supplier / manufacturer name as a LINK to its record on the Inventory ›
// Suppliers sub-view (Phase 2a entity), when one exists and inventory is on;
// plain text otherwise. Back from the supplier page returns to the tab you left
// (the ingredient detail's return capturer stamps {id, tab} on the history entry).
// 16px logo mark for inline supplier names. Used ONLY inside the Inventory
// section (Materials / Overview supplier cell); supplier links elsewhere
// (an ingredient's Approved sources, lot lists) stay text-only — Jun,
// 2026-09-15. Real logos only, no monogram. Empty when unknown / no logo.
function supplierLogoMarkHtml(nameOrRec, id) {
  const rec = (nameOrRec && typeof nameOrRec === 'object') ? nameOrRec
    : ((id && typeof supplierById === 'function' && supplierById(id)) || (typeof supplierByName === 'function' && supplierByName(_srcT(nameOrRec))) || null);
  if (!rec || !rec.coverThumb) return '';
  return `<img src="${esc(rec.coverThumb)}" alt="" style="width:16px;height:16px;object-fit:contain;vertical-align:-3px;margin-right:5px;border-radius:3px;background:var(--dk-surface, #fff)" />`;
}
function supplierLinkHtml(name, id, style) {
  const nm = _srcT(name);
  if (!nm) return '';
  const on = (typeof _inventoryFeatureOn !== 'function') || _inventoryFeatureOn();
  const rec = on ? ((id && typeof supplierById === 'function' && supplierById(id)) || (typeof supplierByName === 'function' && supplierByName(nm)) || null) : null;
  // A supplier in Trash (35v): say so and offer it back, instead of plain text
  // that looked like a record that never existed.
  if (!rec && on && id && typeof flTrashEntryFor === 'function' && flTrashEntryFor('supplier', id)) {
    return `${esc(nm)} <span style="color:var(--text-muted)">${flMsg('ui.inst.in_trash', null, "(in Trash)")}</span>` + (typeof _flCanRestore === 'function' && _flCanRestore()
      ? ` · <a href="#" style="color:var(--primary)" onclick="event.stopPropagation();flRestoreRef('${escJsAttr(flTrashEntryFor('supplier', id).trashId)}');return false">${flMsg('ui.inst.restore', null, "Restore")}</a>` : '');
  }
  if (!rec) return esc(nm);
  return `<a href="#" onclick="event.stopPropagation();navigate('supplier-detail','${escJsAttr(rec.id)}');return false" title="${flMsg('ui.invsrc.open_supplier', { p0: esc(rec.name), p1: esc(rec.uid || 'supplier') }, "Open {{p0}} ({{p1}}) — Inventory › Suppliers")}" style="color:var(--primary);text-decoration:none;${style || ''}">${esc(nm)}</a>`;
}
// Source label with both parties linked: "Manufacturer (via Supplier)".
function sourceLabelHtml(s) {
  if (!s) return '';
  const sup = _srcT(s.supplier), man = _srcT(s.manufacturer);
  if (man && sup && man.toLowerCase() !== sup.toLowerCase()) return supplierLinkHtml(man, s.manufacturerId) + flMsg('ui.invsrc.via_pre', null, " (via ") + supplierLinkHtml(sup, s.supplierId) + flMsg('ui.invsrc.via_suf', null, ")");
  return man ? supplierLinkHtml(man, s.manufacturerId) : (sup ? supplierLinkHtml(sup, s.supplierId) : '');
}
// Compact label: "Manufacturer (via Supplier)" when they differ, else whichever exists.
function sourceLabel(s) {
  if (!s) return '';
  const sup = _srcT(s.supplier), man = _srcT(s.manufacturer);
  if (man && sup && man.toLowerCase() !== sup.toLowerCase()) return man + flMsg('ui.invsrc.via_pre', null, " (via ") + sup + flMsg('ui.invsrc.via_suf', null, ")");
  return man || sup || '';
}

// Phase 2a: resolve a source's supplier / manufacturer names to db.suppliers[]
// entities (find-or-create by normalised name) and stamp the ids. Names stay.
function _srcStampEntities(src) {
  if (typeof supplierEntityFor !== 'function') return src;
  // When a name matches an existing record by normalised form ("Dow Inc." → Dow),
  // store the record's spelling so every source/lot shows one name per vendor.
  if (src.supplier && !src.supplierId) { const e = supplierEntityFor(src.supplier, 'supplier', 'source save'); if (e) { src.supplierId = e.id; if (e.name) src.supplier = e.name; } }
  if (src.manufacturer && !src.manufacturerId) { const e = supplierEntityFor(src.manufacturer, 'manufacturer', 'source save'); if (e) { src.manufacturerId = e.id; if (e.name) src.manufacturer = e.name; } }
  return src;
}

// Duplicate guard for the Add / Edit source modal. Identity of a source row on
// one ingredient = supplier + manufacturer + part # + grade (normalised like the
// supplier records, so "Dow Inc." ≡ "Dow"). Same vendor with a different part
// number or grade is a legitimate second source and is allowed. Returns the
// clashing source or null.
function _srcDuplicateOf(ing, data, exceptId) {
  const nz = v => (typeof _supNorm === 'function') ? _supNorm(v) : _srcT(v).toLowerCase().replace(/\s+/g, ' ');
  const key = s => [nz(s.supplier), nz(s.manufacturer), _srcT(s.partNo).toLowerCase(), _srcT(s.grade).toLowerCase()].join('|');
  const k = key(data);
  return ingSources(ing).find(s => s && s.id !== exceptId && key(s) === k) || null;
}

// ---- mutations (all route through updateIngredient → saveDB + _proHook) ----
// Every sources write also mirrors the PRIMARY source's supplier into the legacy
// `ing.supplier` string, so the list column, filter chips, CSV, AI context and MCP
// all agree with the Approved Sources card (pre-26y they silently drifted).
// A disqualified source can't be the default for new lots (build 33e): when
// the primary is (or becomes) disqualified, primary moves to the best other
// source (qualified before trial). The only source stays primary: nothing
// better exists, and Receive lot warns when it's picked.
function _srcFixPrimary(next) {
  const cur = next.find(s => s.primary);
  if (!cur || cur.status !== 'disqualified') return next;
  const alt = next.filter(s => s !== cur && s.status !== 'disqualified')
    .sort((a, b) => (_SRC_STATUS_RANK[a.status] ?? 9) - (_SRC_STATUS_RANK[b.status] ?? 9))[0];
  if (alt) next.forEach(s => { s.primary = (s === alt); });
  return next;
}
function _srcPatch(next) {
  _srcFixPrimary(next);
  const p = next.find(s => s.primary) || next[0] || null;
  return { sources: next, supplier: p ? _srcT(p.supplier) : '', supplierId: p ? (p.supplierId || null) : null };
}
// opts.replaceImplied: this save IS the implied legacy row, made real (its Edit, or Add source pre-filled from it),
// so don't also materialize the legacy row beside it. Jun, 22 Oct: changing the Grade of the implied BASF row
// left two BASF sources, "Tech" (the legacy row, materialized) and "Technical" (the edit).
function addIngredientSource(ingId, data, opts) {
  const ing = (db.ingredients || []).find(i => i.id === ingId);
  if (!ing) return null;
  const next = (opts && opts.replaceImplied) ? ingSources(ing).map(s => ({ ...s })) : _materializedSources(ing);
  const src = { id: _srcId(), supplier: _srcT(data.supplier), manufacturer: _srcT(data.manufacturer),
                partNo: _srcT(data.partNo), grade: _srcT(data.grade), status: _srcStatus(data.status),
                primary: false, qualifiedDate: data.qualifiedDate || null, notes: _srcT(data.notes),
                createdAt: _srcNow() };
  _srcStampEntities(src);
  next.push(src);
  if (next.length === 1 || data.primary) next.forEach(s => { s.primary = (s === src); });
  updateIngredient(ingId, _srcPatch(next));
  return src;
}
function updateIngredientSource(ingId, srcId, data) {
  const ing = (db.ingredients || []).find(i => i.id === ingId);
  if (!ing) return;
  const next = _materializedSources(ing);
  const src = next.find(s => s.id === srcId);
  if (!src) return;
  ['supplier', 'manufacturer', 'partNo', 'grade', 'notes'].forEach(k => { if (data[k] != null) src[k] = _srcT(data[k]); });
  if (data.supplier != null) src.supplierId = null;          // name changed → re-resolve below
  if (data.manufacturer != null) src.manufacturerId = null;
  _srcStampEntities(src);
  if (data.status) src.status = _srcStatus(data.status);
  if (data.qualifiedDate !== undefined) src.qualifiedDate = data.qualifiedDate || null;
  if (data.primary) next.forEach(s => { s.primary = (s.id === srcId); });
  updateIngredient(ingId, _srcPatch(next));
}
function setPrimarySource(ingId, srcId) {
  const ing = (db.ingredients || []).find(i => i.id === ingId);
  if (!ing) return;
  const next = _materializedSources(ing);
  const tgt = next.find(s => s.id === srcId);
  if (!tgt) return;
  if (tgt.status === 'disqualified' && next.some(s => s !== tgt && s.status !== 'disqualified')) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory-sources.message.toast.18744c137f", { defaultValue: "A disqualified source can’t be the primary (the default for new lots). Qualify it first." }) : ('A disqualified source can’t be the primary (the default for new lots). Qualify it first.')));
    return;
  }
  next.forEach(s => { s.primary = (s.id === srcId); });
  updateIngredient(ingId, _srcPatch(next));
}
function removeIngredientSource(ingId, srcId) {
  const ing = (db.ingredients || []).find(i => i.id === ingId);
  if (!ing || !Array.isArray(ing.sources)) return;
  // A source a lot still references can't be removed — a dangling sourceId breaks the trace chain.
  const used = (db.lots || []).some(l => l.ingredientId === ingId && l.sourceId === srcId && !l._trashed && !l.deletedAt);
  if (used) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory-sources.message.toast.8830baf6d2", { defaultValue: "This source is used by one or more lots — reassign or delete those lots first." }) : ('This source is used by one or more lots — reassign or delete those lots first.'))); return; }
  const wasPrimary = (ing.sources.find(s => s.id === srcId) || {}).primary;
  const next = ing.sources.filter(s => s.id !== srcId).map(s => ({ ...s }));
  if (wasPrimary && next.length && !next.some(s => s.primary)) next[0].primary = true;
  updateIngredient(ingId, _srcPatch(next));
}

// Identification-tab "Supplier" value once an ingredient has real sources: the
// primary source plus a "+N more" link into the Approved Sources card. The field
// itself is read-only in that state — sources are the single edit surface.
function ingSupplierSummaryHtml(ing) {
  const list = ingSources(ing);
  if (!list.length) return null;
  const p = list.find(s => s.primary) || list[0];
  const more = list.length - 1;
  const go = `_ingOpenTabViaNav('${escJsAttr(ing.id)}','inventory')`;
  return `<span>${sourceLabelHtml(p) || '—'}</span>`
    + (more ? ` <a href="#" onclick="${go};return false" style="font-size:12px;color:var(--text-muted);text-decoration:none;white-space:nowrap" title="${flMsg('ui.invsrc.manage_title', null, "Manage approved sources on the Inventory tab")}">· ${more > 1 ? flMsg('ui.invsrc.more_sources_many', { p0: more }, "+{{p0}} more sources") : flMsg('ui.invsrc.more_sources_one', { p0: more }, "+{{p0}} more source")}</a>` : '')
    + `<div style="font-size:11px;color:var(--text-muted);margin-top:2px">${list.length > 1 ? flMsg('ui.invsrc.primary_of_many', { p0: list.length }, "Primary of {{p0}} approved sources") : flMsg('ui.invsrc.primary_of_one', { p0: list.length }, "Primary of {{p0}} approved source")} · <a href="#" onclick="${go};return false" style="color:inherit">${flMsg('ui.invsrc.manage_link', null, "manage")}</a></div>`;
}

// ---- UI: Approved Sources card (ingredient Inventory tab) ------------------
function _srcStatusLabel(status) {
  if (status === 'trial') return flMsg('ui.col.trial', null, "Trial");
  if (status === 'disqualified') return flMsg('ui.col.disqualified', null, "Disqualified");
  return flMsg('ui.col.qualified', null, "Qualified");
}
function _srcStatusBadge(status) {
  const map = {
    qualified:    { t: _srcStatusLabel('qualified'),    bg: 'var(--dk-green-bg, #f0fdf4)', fg: 'var(--dk-green-fg, #15803d)', bd: 'var(--dk-green-line, #bbf7d0)' },
    trial:        { t: _srcStatusLabel('trial'),        bg: 'var(--dk-amber-bg, #fffbeb)', fg: 'var(--dk-amber-fg, #b45309)', bd: 'var(--dk-amber-line, #fde68a)' },
    disqualified: { t: _srcStatusLabel('disqualified'), bg: 'var(--dk-red-bg, #fef2f2)', fg: 'var(--dk-red-fg, #b91c1c)', bd: 'var(--dk-red-line, #fecaca)' },
  };
  const s = map[status] || map.qualified;
  return `<span style="display:inline-block;font-size:10.5px;font-weight:600;padding:1px 7px;border-radius:10px;background:${s.bg};color:${s.fg};border:1px solid ${s.bd}">${s.t}</span>`;
}

// Sort state for the Approved Sources card, per ingredient (mirrors the Lots /
// Stock-movements cards). dir 1 = the column's natural order (primary first,
// qualified first, A→Z); -1 = reversed. Default: primary first, then supplier A→Z.
const _ingSrcSort = {};
const _SRC_STATUS_RANK = { qualified: 0, trial: 1, disqualified: 2 };
function _srcSortVal(s, col) {
  if (col === 'primary') return s.primary ? 0 : 1;
  if (col === 'status') return _SRC_STATUS_RANK[s.status] != null ? _SRC_STATUS_RANK[s.status] : 9;
  if (col === 'supplier') return (_srcT(s.supplier) || _srcT(s.manufacturer)).toLowerCase();
  return _srcT(s[col]).toLowerCase();   // partNo, grade
}
function _srcSortedFor(ingId, sources) {
  const st = _ingSrcSort[ingId] || { col: 'primary', dir: 1 };
  const numeric = st.col === 'primary' || st.col === 'status';
  return sources.slice().sort((a, b) => {
    const va = _srcSortVal(a, st.col), vb = _srcSortVal(b, st.col);
    let c = numeric ? (va - vb) : String(va).localeCompare(String(vb));
    if (c === 0) c = _srcSortVal(a, 'supplier').localeCompare(_srcSortVal(b, 'supplier'));   // stable tiebreak
    return c * st.dir;
  });
}
// Same column flips direction; a new column starts in its natural order.
// Re-renders just the card (outerHTML swap) so the rest of the page holds.
function _ingSrcSortClick(ingId, col) {
  const cur = _ingSrcSort[ingId] || { col: 'primary', dir: 1 };
  if (cur.col === col) cur.dir = -cur.dir; else { cur.col = col; cur.dir = 1; }
  _ingSrcSort[ingId] = cur;
  _ingSourcesRerender(ingId);
}

function inventorySourcesCardHtml(ing, editing) {
  if (typeof _lotsFeatureOn === 'function' && !_lotsFeatureOn()) return '';
  const sources = _srcSortedFor(ing.id, ingSourcesForDisplay(ing));
  const addBtn = editing
    ? `<button class="btn btn-secondary btn-sm" onclick="openIngredientSourceModal('${ing.id}')" title="${flMsg('ui.invsrc.add_title', null, "Add an approved supplier / manufacturer for this material")}">⊕ ${flMsg('ui.invsrc.add_source', null, "Add source")}</button>`
    : '';
  // The count is the rows shown (Jun, 25 Nov). A source read from the ingredient's Supplier field counted as "—", which
  // read as a glitch beside its own row.
  const header = `<div class="card-header" style="display:flex;justify-content:space-between;align-items:center">
      <h2 style="display:flex;align-items:center;gap:8px">${flMsg('ui.invsrc.card_title', null, "Approved sources")} <span style="font-size:12px;color:var(--text-muted);font-weight:400">${sources.length}</span></h2>
      ${addBtn}
    </div>`;

  if (!sources.length) {
    return `<div class="card" id="ing-sources-card" style="margin-top:16px">${header}
      <div class="card-body"><div style="font-size:12px;color:var(--text-muted);line-height:1.5">
        ${flMsg('ui.invsrc.empty_body', null, "No approved sources yet. Add the supplier(s) — and, where it differs, the manufacturer — qualified to supply this material. Lots you receive can then record which source they came from, so a supplier change never touches a formula.")}
      </div></div></div>`;
  }

  const rows = sources.map(s => {
    // Primary column: the primary row says so outright; other rows offer "Set
    // primary" in edit mode (a dash in read mode). Left-aligned under the header.
    const primaryCell = s.primary
      ? `<span title="${flMsg('ui.invsrc.primary_tip', null, "Primary source — the default for new lots")}" style="display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:600;color:var(--dk-amber-fg, #b45309);background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:10px;padding:1px 8px;white-space:nowrap">★ ${flMsg('ui.sup.col_primary', null, "Primary")}</span>`
      : (editing && s.id
          ? `<button class="btn btn-secondary btn-sm btn-mini" onclick="setPrimarySourceUI('${ing.id}','${s.id}')" title="${flMsg('ui.invsrc.set_primary_tip', null, "Make this the primary source")}" style="padding:1px 7px;font-size:11px">${flMsg('ui.invsrc.set_primary', null, "Set primary")}</button>`
          : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>');
    const acts = (editing && !s.implied)
      ? `<div style="display:flex;gap:4px;justify-content:flex-end">
           <button class="btn btn-secondary btn-sm btn-mini" onclick="openIngredientSourceModal('${ing.id}','${s.id}')" title="${flMsg('ui.invsrc.edit_source_tip', null, "Edit source")}" style="padding:2px 8px">${flMsg('ui.cost.edit', null, "Edit")}</button>
           <button class="btn btn-secondary btn-sm btn-mini" onclick="removeIngredientSourceUI('${ing.id}','${s.id}')" title="${flMsg('ui.invsrc.remove_source_tip', null, "Remove source")}" style="padding:2px 7px"><span class="fl-cross" aria-hidden="true"></span></button>
         </div>`
      : (editing && s.implied
          ? `<button class="btn btn-secondary btn-sm btn-mini" onclick="openIngredientSourceModal('${ing.id}')" title="${flMsg('ui.invsrc.save_implied_tip', null, "Save this as a first-class source you can qualify and attach lots to")}" style="padding:2px 8px">${flMsg('ui.cost.edit', null, "Edit")}</button>`
          : '');
    const man = _srcT(s.manufacturer);
    return `<tr style="border-bottom:1px solid var(--border)">
      <td style="padding:6px 10px">
        <div style="font-weight:600">${_srcT(s.supplier) ? supplierLinkHtml(s.supplier, s.supplierId, 'font-weight:600') : '—'}</div>
        ${man ? `<div style="font-size:11.5px;color:var(--text-muted)">${flMsg('ui.invsrc.mfr_pre', null, "mfr: ")}${supplierLinkHtml(man, s.manufacturerId)}</div>` : ''}
      </td>
      <td style="padding:6px 10px;font-size:12px;font-family:monospace;color:var(--text-muted)">${esc(_srcT(s.partNo) || '—')}</td>
      <td style="padding:6px 10px;font-size:12px;color:var(--text-muted)">${esc(_srcT(s.grade) || '—')}</td>
      <td style="padding:6px 10px">${_srcStatusBadge(s.status)}</td>
      <td style="padding:6px 10px;text-align:left">${primaryCell}</td>
      <td style="padding:6px 10px;text-align:right">${acts}</td>
    </tr>`;
  }).join('');

  const _st = _ingSrcSort[ing.id] || { col: 'primary', dir: 1 };
  const _arrow = c => _st.col === c ? (_st.dir > 0 ? ' ▲' : ' ▼') : '';
  const _thStyle = 'text-align:left;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted);font-weight:600';
  const th = t => `<th style="${_thStyle}">${t}</th>`;
  const sth = (col, t, tip) => `<th style="${_thStyle};cursor:pointer;user-select:none"${tip ? ` title="${esc(tip)}"` : ''} onclick="_ingSrcSortClick('${ing.id}','${col}')">${t}${_arrow(col)}</th>`;
  return `<div class="card" id="ing-sources-card" style="margin-top:16px">${header}
    <div class="card-body" style="padding:0">
      <table style="width:100%;border-collapse:collapse">
        <thead><tr style="background:var(--dk-subtle, #f8fafc);border-bottom:1px solid var(--border)">
          ${sth('supplier', flMsg('ui.invsrc.col_supplier', null, "Supplier / manufacturer"))}${sth('partNo', flMsg('ui.sup.col_part_no', null, "Part #"))}${sth('grade', flMsg('ui.col.grade', null, "Grade"))}${sth('status', flMsg('ui.col.status', null, "Status"), flMsg('ui.invsrc.status_order_tip', null, "Qualified → Trial → Disqualified"))}${sth('primary', flMsg('ui.sup.col_primary', null, "Primary"), flMsg('ui.invsrc.primary_first_tip', null, "Primary source first"))}${th('')}
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div></div>`;
}

function _ingSourcesRerender(ingId) {
  const ing = (db.ingredients || []).find(i => i.id === ingId);
  const card = document.getElementById('ing-sources-card');
  if (ing && card) card.outerHTML = inventorySourcesCardHtml(ing, !!(typeof _ingTabEditing !== 'undefined' && _ingTabEditing && _ingTabEditing.inventory));
}
function setPrimarySourceUI(ingId, srcId) { setPrimarySource(ingId, srcId); _ingSourcesRerender(ingId); }
function removeIngredientSourceUI(ingId, srcId) {
  const doIt = () => { removeIngredientSource(ingId, srcId); _ingSourcesRerender(ingId); };
  if (typeof confirmDataAction === 'function') {
    confirmDataAction({ title: flMsg('ui.invsrc.remove_confirm_title', null, "Remove this approved source?"), message: flMsg('ui.invsrc.remove_confirm_msg', null, "Lots already received keep their history."), confirmLabel: flMsg('ui.inst.remove', null, "Remove"), danger: true, onConfirm: doIt });
  } else doIt();
}

function openIngredientSourceModal(ingId, srcId) {
  const ing = (db.ingredients || []).find(i => i.id === ingId);
  if (!ing) return;
  // Editing a real source, or pre-filling from the implied legacy row on first add.
  const existing = srcId ? sourceById(ing, srcId) : null;
  // No real sources yet but a legacy supplier: the form opens on the implied row (its Edit, or Add source).
  const fromImplied = !existing && !ingSources(ing).length && !!_srcT(ing.supplier);
  const seed = existing || (!ingSources(ing).length && _srcT(ing.supplier)
    ? { supplier: _srcT(ing.supplier), manufacturer: '', partNo: _srcT(ing.catalog), grade: _srcT(ing.grade), status: 'qualified', primary: true }
    : { status: 'qualified', primary: !(ing.sources || []).length });   // first real source → primary
  const statusOpts = _SRC_STATUSES.map(s => `<option value="${s}"${(seed.status || 'qualified') === s ? ' selected' : ''}>${_srcStatusLabel(s)}</option>`).join('');
  const _sub = 'font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0';
  const _names = (typeof _srcKnownNames === 'function') ? _srcKnownNames() : [];
  const _nameList = `<datalist id="src-names">${_names.map(n => `<option value="${esc(n)}"></option>`).join('')}</datalist>`;
  const _gradeSel = (typeof otherSelectHtml === 'function')
    ? otherSelectHtml('src-grade', _SRC_GRADE_OPTIONS, seed.grade || '')
    : `<input id="src-grade" value="${esc(seed.grade || '')}" placeholder="${flMsg('ui.invsrc.ph_grade', null, "e.g. Technical, USP")}" />`;
  showModal(existing ? flMsg('ui.invsrc.modal_edit', null, "Edit Source") : flMsg('ui.invsrc.modal_new', null, "New Source"), `
    <div class="form-grid">
      ${_nameList}
      <div class="form-group">
        <label>${flMsg('ui.col.supplier', null, "Supplier")} <span style="${_sub}">${flMsg('ui.invsrc.supplier_hint', null, "(or a manufacturer)")}</span></label>
        <input id="src-supplier" list="src-names" value="${esc(seed.supplier || '')}" placeholder="${flMsg('ui.invsrc.ph_supplier', null, "Who you buy from, e.g. Brenntag")}" oninput="_srcMatchHint('src-supplier')" />
        <div id="src-supplier-hint" style="font-size:11px;color:var(--text-muted);margin-top:3px;min-height:14px"></div>
      </div>
      <div class="form-group">
        <label>${flMsg('ui.col.manufacturer', null, "Manufacturer")} <span style="${_sub}">${flMsg('ui.invsrc.manufacturer_hint', null, "(if different)")}</span></label>
        <input id="src-manufacturer" list="src-names" value="${esc(seed.manufacturer || '')}" placeholder="${flMsg('ui.invsrc.ph_manufacturer', null, "Who makes it, e.g. Dow")}" oninput="_srcMatchHint('src-manufacturer')" />
        <div id="src-manufacturer-hint" style="font-size:11px;color:var(--text-muted);margin-top:3px;min-height:14px"></div>
      </div>
      <div class="form-group">
        <label>${flMsg('ui.invsrc.fld_partno', null, "Supplier part #")}</label>
        <input id="src-partno" value="${esc(seed.partNo || '')}" placeholder="${flMsg('ui.invsrc.ph_partno', null, "Catalog / SKU")}" />
      </div>
      <div class="form-group">
        <label>${flMsg('ui.col.grade', null, "Grade")}</label>
        ${_gradeSel}
      </div>
      <div class="form-group">
        <label>${flMsg('ui.invsrc.fld_status', null, "Qualification status")}</label>
        <select id="src-status" onchange="_srcStatusChange()">${statusOpts}</select>
      </div>
      <div class="form-group">
        <label>${flMsg('ui.invsrc.fld_qdate', null, "Qualified date")}</label>
        <input id="src-qdate" type="date" value="${esc(seed.qualifiedDate || '')}" />
      </div>
      <div class="form-group span-2">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;text-transform:none;letter-spacing:0;font-weight:400">
          <input type="checkbox" id="src-primary" ${existing && seed.primary && seed.status !== 'disqualified' ? 'checked' : ''}${seed.status === 'disqualified' ? ' disabled' : ''} style="width:15px;height:15px" />
          ${flMsg('ui.invsrc.primary_label', null, "Primary source")} <span style="${_sub}">${flMsg('ui.invsrc.default_new_lots', null, "(the default for new lots)")}</span>
        </label>
        <div id="src-primary-note" style="font-size:11px;color:var(--text-muted);margin-top:2px;${seed.status === 'disqualified' ? '' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory-sources.dialog.modal.234b979060", { defaultValue: "display:none" }) : ('display:none'))}">${flMsg('ui.invsrc.dq_default_note', null, "A disqualified source can’t be the default for new lots.")}</div>
      </div>
      <div class="form-group span-2">
        <label>${flMsg('ui.col.notes', null, "Notes")}</label>
        <input id="src-notes" value="${esc(seed.notes || '')}" placeholder="${flMsg('ui.invsrc.ph_notes', null, "Qualification ref, distributor of record, …")}" />
      </div>
    </div>
  `, () => {
    const supplier = _srcT(v('src-supplier'));
    const manufacturer = _srcT(v('src-manufacturer'));
    if (!supplier && !manufacturer) { flRefuse(flMsg('ui.invsrc.err_supplier_required', null, "Enter a supplier or manufacturer.")); return false; }
    const _grade = (typeof getSelectOrOther === 'function') ? getSelectOrOther('src-grade') : v('src-grade');
    const data = { supplier, manufacturer, partNo: v('src-partno'), grade: _grade,
      status: v('src-status'), qualifiedDate: v('src-qdate') || null, notes: v('src-notes'),
      primary: !!(document.getElementById('src-primary') || {}).checked && v('src-status') !== 'disqualified' };
    const dup = _srcDuplicateOf(ing, data, existing ? srcId : null);
    if (dup) {
      flRefuse(flMsg('ui.invsrc.err_duplicate', { p0: (sourceLabel(dup) || dup.supplier) + (dup.partNo ? ' · ' + dup.partNo : '') + (dup.grade ? ' · ' + dup.grade : ''), p1: _srcStatusLabel(dup.status || 'qualified') }, "{{p0}} is already an approved source of this ingredient ({{p1}}) — edit that row instead, or give this one a different part # or grade."));
      return false;
    }
    // Saved from the implied row with the same supplier: that row, edited, not a second one beside it. A different
    // supplier typed over the pre-fill is a real second source, and the legacy one is kept as before.
    const _nz = x => (typeof _supNorm === 'function') ? _supNorm(x) : _srcT(x).toLowerCase();
    const sameAsImplied = fromImplied && _nz(supplier) === _nz(ing.supplier);
    if (existing) updateIngredientSource(ingId, srcId, data);
    else addIngredientSource(ingId, data, { replaceImplied: sameAsImplied });
    _ingSourcesRerender(ingId);
    toast(existing ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory-sources.message.toast.7ddbc2b780", { defaultValue: "Source updated." }) : ('Source updated.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory-sources.message.toast.9125a9bcdc", { defaultValue: "Source added." }) : ('Source added.')));
  });
  // Paint the match hints for pre-filled names.
  setTimeout(() => { _srcMatchHint('src-supplier'); _srcMatchHint('src-manufacturer'); }, 0);
  document.getElementById('src-supplier')?.focus();
}

// Primary starts ticked only for a source being edited that is primary. A new one starts unticked, even when the
// form is pre-filled from the implied legacy row: a second supplier typed over it became primary (supplier-swap sim,
// 19 Nov: a trial grade took over new lots). The legacy row stays primary when it is materialized beside it.
// Status → Primary (33e): Disqualified unticks and locks Primary.
function _srcStatusChange() {
  const dq = (document.getElementById('src-status') || {}).value === 'disqualified';
  const cb = document.getElementById('src-primary'), note = document.getElementById('src-primary-note');
  if (cb) { if (dq) cb.checked = false; cb.disabled = dq; }
  if (note) note.style.display = dq ? '' : 'none';
}
// Under the Supplier / Manufacturer inputs: which supplier RECORD (Inventory ›
// Suppliers) this name will attach to on save — or that a new one will be made.
// Surfaces the record's country / contact without copying them onto the source.
function _srcMatchHint(inputId) {
  const el = document.getElementById(inputId), out = document.getElementById(inputId + '-hint');
  if (!el || !out) return;
  const on = (typeof _inventoryFeatureOn !== 'function') || _inventoryFeatureOn();
  // Exact / "did you mean" / new: one shared line (supplierNameHintHtml, 33d).
  out.innerHTML = (on && typeof supplierNameHintHtml === 'function') ? supplierNameHintHtml(_srcT(el.value), inputId) : '';
}
