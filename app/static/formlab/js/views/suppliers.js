var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// SUPPLIERS — Inventory sub-view (Supplier traceability Phase 2a).
// ------------------------------------------------------------
// db.suppliers[] = { id, uid, name, kind:'supplier'|'manufacturer'|'both',
//   website, contact, email, phone, notes, createdAt, updatedAt }
// Before 2a a supplier was only a name string (ingredient.supplier,
// ingredient.sources[].supplier / .manufacturer, lot.supplier). Those strings
// STAY as the display fallback; records now also carry supplierId /
// manufacturerId. ensureSupplierEntities() is the idempotent name→entity
// migration (runs lazily when this view opens or a picker saves — never on
// boot, so two devices can't race-create duplicates before the first pull).
// supplierEntityFor(name) always matches by NORMALISED name first, so a
// duplicate can only arise from a genuine concurrent create (2b merge fixes).
// List + detail ride the shared inventory list engine (inventory-engine.js);
// CRUD lives in db.js (createSupplier/updateSupplier/deleteSupplier).
// ============================================================

const _SUP_KINDS = [['supplier', flMsg('ui.col.supplier', null, "Supplier")], ['manufacturer', flMsg('ui.col.manufacturer', null, "Manufacturer")], ['both', flMsg('ui.sup.kind_both', null, "Supplier + manufacturer")]];
// Datalist seed for the Country field — free text stays allowed; this only
// keeps spellings consistent so the Country facet groups cleanly.
const _SUP_COUNTRIES = ['United States', 'Canada', 'Mexico', 'Brazil', 'Argentina', 'United Kingdom', 'Ireland', 'Germany', 'France', 'Netherlands', 'Belgium', 'Switzerland', 'Austria', 'Italy', 'Spain', 'Portugal', 'Denmark', 'Sweden', 'Norway', 'Finland', 'Poland', 'Czech Republic', 'Hungary', 'Turkey', 'Israel', 'United Arab Emirates', 'Saudi Arabia', 'South Africa', 'India', 'China', 'Japan', 'South Korea', 'Taiwan', 'Singapore', 'Malaysia', 'Thailand', 'Vietnam', 'Indonesia', 'Australia', 'New Zealand'];
function _supCountryList() {
  const set = new Set(_SUP_COUNTRIES);
  (db.suppliers || []).forEach(s => { if (s && s.country) set.add(String(s.country).trim()); });
  return [...set].filter(Boolean).sort((a, b) => a.localeCompare(b));
}
// "Open in Maps" — a plain link (no embedded tiles, no third-party request until
// the user clicks) to a maps search for the address, so the app stays free of
// outside resources and works offline.
function _supMapsUrl(s) {
  if (!s || !(String(s.address || '').trim() || String(s.country || '').trim())) return '';   // a bare name isn't an address
  const q = [s.name, s.address, s.country].map(x => String(x || '').replace(/\s*\n+\s*/g, ', ').trim()).filter(Boolean).join(', ');
  return q ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q) : '';
}
// Normalised name for matching: case/whitespace-insensitive, trailing
// punctuation and a conservative corporate-suffix list stripped ("Dow Inc." ≡ "Dow").
// Shared with clients: js/name-match.js.
function _supNorm(name) { return flNameTidy(name); }
function supplierById(id) { return id ? ((db.suppliers || []).find(s => s && s.id === id) || null) : null; }
// ---- logo ------------------------------------------------------------------
// A supplier's logo is its attachment cover (coverThumb, set via ☆ Logo on an
// image attachment; downscaled copy stored ON the supplier row so it syncs
// with it). Without one, a two-letter monogram in a colour derived from the
// name keeps cards aligned and recognisable. Tables and links show the real
// logo only — a monogram in every lot row would be noise.
const _SUP_MONO_PALETTE = [['#dbeafe', '#1e40af'], ['#dcfce7', '#166534'], ['#fef3c7', '#92400e'], ['#fce7f3', '#9d174d'], ['#ede9fe', '#5b21b6'], ['#ccfbf1', '#115e59'], ['#ffedd5', '#9a3412'], ['#e0e7ff', '#3730a3']];
function _supInitials(name) {
  const words = String(name || '').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[1][0]).toUpperCase();
}
function _supMonogramColor(name) {
  let h = 0; const s = String(name || '');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return _SUP_MONO_PALETTE[h % _SUP_MONO_PALETTE.length];
}
function supplierLogoHtml(s, size, opts) {
  size = size || 44; opts = opts || {};
  const radius = opts.radius != null ? opts.radius : Math.round(size / 6);
  if (s && s.coverThumb) {
    return `<img src="${esc(s.coverThumb)}" alt="" style="width:${size}px;height:${size}px;object-fit:contain;border-radius:${radius}px;border:1px solid var(--border);background:var(--dk-surface, #fff);padding:${Math.max(1, Math.round(size / 16))}px;box-sizing:border-box" title="${esc((s && s.name) || '')}" />`;
  }
  if (opts.logoOnly) return '';
  const [bg, fg] = _supMonogramColor(s && s.name);
  return `<div style="width:${size}px;height:${size}px;border-radius:${radius}px;background:${bg};color:${fg};display:flex;align-items:center;justify-content:center;font-weight:700;font-size:${Math.round(size * 0.38)}px;letter-spacing:.02em;user-select:none" title="${esc((s && s.name) || '')}" aria-hidden="true">${esc(_supInitials(s && s.name))}</div>`;
}

function supplierByName(name) {
  const k = _supNorm(name);
  if (!k) return null;
  return (db.suppliers || []).find(s => s && !s._trashed && _supNorm(s.name) === k) || null;
}
// ---- near-miss names (build 33d) --------------------------------------------
// supplierByName only matches after tidying case, spacing and corporate
// suffixes, so "Sigma Aldrich" vs "Sigma-Aldrich" or a typo ("Brentag") used to
// create a second record silently. These catch the near misses as a HINT; they
// never merge anything by themselves.
function _supAlnum(name) { return flNameKey(name); }
function _supLev(a, b) { return flEditDistance(a, b); }
// Existing records whose name is close to `name` but not an exact (normalised)
// match: same letters ignoring punctuation / spacing, one a prefix of the other
// (4+ chars: "BASF" ~ "BASF SE"), or within 1–2 edits. opts.excludeId skips the
// record being edited; opts.limit (default 2).
function supplierNearMatches(name, opts) {
  opts = opts || {};
  return flNearNames(name, (db.suppliers || []).filter(s => s && !s._trashed), { same: _supNorm, excludeId: opts.excludeId, limit: opts.limit });
}
// The one-line hint under a supplier-name field: ✓ existing record, ⚠ "did
// you mean" (click to use that spelling), or ＋ new record on save.
// A <datalist> of every supplier name this workspace knows (records, plus names
// typed on ingredients and approved sources), for a Supplier box: the browser
// then shows the same ▾ list as Lead and Customer (Jun, 2026-10-08).
function supplierNameDatalistHtml(id) {
  const names = (typeof _srcKnownNames === 'function') ? _srcKnownNames()
    : (db.suppliers || []).filter(s => s && s.name && !s._trashed).map(s => String(s.name).trim()).sort((a, b) => a.localeCompare(b));
  return `<datalist id="${esc(id)}">${names.map(n => `<option value="${esc(n)}"></option>`).join('')}</datalist>`;
}
function supplierNameHintHtml(name, inputId, opts) {
  opts = opts || {};
  const nm = String(name == null ? '' : name).replace(/\s+/g, ' ').trim();
  if (!nm) return '';
  const rec = supplierByName(nm);
  if (rec) {
    const bits = [rec.uid, rec.country, rec.contact].filter(Boolean).map(esc).join(' · ');
    const exact = String(rec.name).replace(/\s+/g, ' ').trim().toLowerCase() === nm.toLowerCase();
    return `<span style="color:var(--dk-green-fg, #15803d)">${flMsg('ui.sup.match_prefix', null, "✓ Matches")} <strong>${esc(rec.name)}</strong>${bits ? ' (' + bits + ')' : ''}</span>${exact ? '' : ` <span title="${flMsg('ui.sup.match_title', null, "Matched by normalized name, the record's spelling is used")}">${flMsg('ui.sup.match_will_use', { name: esc(rec.name) }, "· will use “{{name}}”")}</span>`}`;
  }
  const near = supplierNearMatches(nm, opts);
  if (near.length) {
    const links = near.map(r => `<a href="#" data-name="${esc(r.name)}" onclick="event.preventDefault();_supUseName('${escJsAttr(inputId)}', this.dataset.name)" style="font-weight:600">${esc(r.name)}</a>${r.uid ? ` <span style="color:var(--text-muted)">(${esc(r.uid)})</span>` : ''}`).join(' ' + flMsg('ui.sup.or_join', null, "or") + ' ');
    return `<span style="color:var(--dk-amber-fg, #b45309)">${flMsg('ui.sup.did_you_mean_pre', null, "⚠ Did you mean")} ${links}${flMsg('ui.sup.did_you_mean_suf', null, "? Otherwise a new supplier is added.")}</span>`;
  }
  return `<span>${opts.newText || flMsg('ui.sup.new_on_save', null, "＋ New supplier, added on save")}</span>`;
}
// New / Edit Supplier › Name: live "already exists" / "similar to" line, so a
// second record for the same company is caught while typing, not after (33d).
function _supNameDupHint(selfId) {
  const inp = document.getElementById('sup-name'), out = document.getElementById('sup-name-hint');
  if (!inp || !out) return;
  const nm = String(inp.value || '').replace(/\s+/g, ' ').trim();
  const self = selfId ? supplierById(selfId) : null;
  if (!nm || (self && _supNorm(self.name) === _supNorm(nm))) { out.innerHTML = ''; return; }
  const open = r => `<a href="#" onclick="event.preventDefault();closeModal();navigate('supplier-detail','${escJsAttr(r.id)}')" style="font-weight:600">${esc(r.name)}</a>${r.uid ? ` <span style="color:var(--text-muted)">(${esc(r.uid)})</span>` : ''}`;
  const dup = supplierByName(nm);
  if (dup && dup.id !== selfId) { out.innerHTML = `<span style="color:var(--danger)">✕ ${open(dup)} ${flMsg('ui.sup.dup_exists_suf', null, "already exists. Open it to edit that record instead.")}</span>`; return; }
  const near = supplierNearMatches(nm, { excludeId: selfId });
  out.innerHTML = near.length ? `<span style="color:var(--dk-amber-fg, #b45309)">${flMsg('ui.sup.similar_pre', null, "⚠ Similar to")} ${near.map(open).join(' ' + flMsg('ui.fb.win_join_and', null, "and") + ' ')}. ${flMsg('ui.sup.similar_suf', null, "If it's the same company, open that record instead of adding another.")}</span>` : '';
}

// "Did you mean X" → put X in the field and re-run whatever hint listens to it.
function _supUseName(inputId, name) { flUseName(inputId, name); }

// ---- supplier suggestions (ingredient form: typeahead + Look up) -----------
// One pass over the ingredients: for every library supplier, how many
// ingredients use it and the status mix of the approved sources that name it.
// A free-text name no record matches yet rides along as a `legacy` row (the
// ingredient save creates its record), so the list is the workspace's whole
// supplier vocabulary, library first.
function supplierUsageMap() {
  const byId = new Map(), byKey = new Map();
  (db.suppliers || []).forEach(s => {
    if (!s || s._trashed || !String(s.name || '').trim()) return;
    const row = { id: s.id, name: s.name, kind: s.kind || 'supplier', ingredients: 0, qualified: 0, trial: 0, disqualified: 0, legacy: false };
    byId.set(s.id, row);
    const k = _supNorm(s.name);
    if (k && !byKey.has(k)) byKey.set(k, row);
  });
  const rowFor = (id, name) => {
    if (id && byId.has(id)) return byId.get(id);
    const k = _supNorm(name);
    if (!k) return null;
    if (!byKey.has(k)) byKey.set(k, { id: null, name: String(name).replace(/\s+/g, ' ').trim(), kind: 'supplier', ingredients: 0, qualified: 0, trial: 0, disqualified: 0, legacy: true });
    return byKey.get(k);
  };
  (db.ingredients || []).forEach(ing => {
    if (!ing || ing._trashed || ing.deletedAt) return;
    const used = new Set();
    const own = rowFor(ing.supplierId, ing.supplier);
    if (own) used.add(own);
    // No source rows: the Supplier field is the qualified primary source (ingSourcesForDisplay), so it counts as one.
    if (own && !(ing.sources || []).some(Boolean) && own.qualified != null) own.qualified++;
    (ing.sources || []).forEach(src => {
      if (!src) return;
      const named = new Set();
      [[src.supplierId, src.supplier], [src.manufacturerId, src.manufacturer]].forEach(([id, nm]) => {
        const r = (id || nm) ? rowFor(id, nm) : null;
        if (r) named.add(r);
      });
      const st = src.status || 'qualified';
      named.forEach(r => { used.add(r); if (r[st] != null) r[st]++; });
    });
    used.forEach(r => { r.ingredients++; });
  });
  return [...new Set([...byId.values(), ...byKey.values()])];
}
// Rank rows for a typed query: exact name, then prefix, then substring; library
// records before free-text names; then the most-used first.
function supplierSuggestions(query, rows, limit) {
  const low = x => String(x == null ? '' : x).toLowerCase().replace(/\s+/g, ' ').trim();
  const q = low(query), qn = _supNorm(query);
  const list = (rows || []).filter(r => r && (!q || low(r.name).includes(q)));
  const rank = r => !q ? 0 : (_supNorm(r.name) === qn ? 0 : (low(r.name).startsWith(q) ? 1 : 2));
  list.sort((a, b) => rank(a) - rank(b) || (a.legacy - b.legacy) || (b.ingredients - a.ingredients) || String(a.name).localeCompare(String(b.name)));
  return limit ? list.slice(0, limit) : list;
}
// Vendor names from a PubChem PUG-View categories record. Only the "Chemical
// Vendors" category: the plain substance listing mixes in every data depositor
// (KEGG, ChEBI, EPA DSSTox...), which are not suppliers. A vendor appears once
// per catalog entry, so the count ranks the broadest catalogs first.
function pubchemVendorNames(json, limit) {
  const cats = (json && json.SourceCategories && json.SourceCategories.Categories) || [];
  const cat = cats.find(c => c && c.Category === 'Chemical Vendors');
  const counts = new Map();
  ((cat && cat.Sources) || []).forEach(src => {
    const n = String((src && src.SourceName) || '').replace(/\s+/g, ' ').trim();
    if (n) counts.set(n, (counts.get(n) || 0) + 1);
  });
  const out = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(e => e[0]);
  return limit ? out.slice(0, limit) : out;
}
function _supKindMerge(cur, kind) {
  if (!kind || cur === 'both' || cur === kind) return cur || kind || 'supplier';
  return cur ? 'both' : kind;
}
// Find-or-create the entity for a name. `kind` widens an existing record's role
// (a supplier later used as a manufacturer becomes 'both'). Returns null for a
// blank name. The create is a real db write (saveDB + _proHook) — callers that
// only need a lookup use supplierByName.
function supplierEntityFor(name, kind, via) {
  const nm = String(name == null ? '' : name).replace(/\s+/g, ' ').trim();
  if (!nm) return null;
  const hit = supplierByName(nm);
  if (hit) {
    const k = _supKindMerge(hit.kind, kind);
    if (k !== hit.kind && typeof updateSupplier === 'function') updateSupplier(hit.id, { kind: k });
    return hit;
  }
  return (typeof createSupplier === 'function') ? createSupplier({ name: nm, kind: kind || 'supplier', _via: via || 'lookup' }) : null;
}

// Idempotent name→entity migration over the whole workspace. Stamps
// supplierId on ingredients (legacy field) and lots (no sourceId), and
// supplierId / manufacturerId on approved sources. Only records lacking an id
// are written, so repeat calls are no-ops (and no writes = no sync churn).
function ensureSupplierEntities() {
  if (typeof db === 'undefined' || !db) return 0;
  // A role that can't edit the shared libraries (a Technician) only reads here: opening Suppliers must not try the
  // migration's writes, or each refused one toasts "can't edit the shared libraries" (28 Nov). Someone who can runs it.
  try {
    const G = typeof window !== 'undefined' ? window.FL_ROLE_GATE : null, caps = typeof window !== 'undefined' ? window.flMyCaps : null;
    if (G && Array.isArray(caps) && G.missing(caps, ['library.edit'])) return 0;
  } catch (_) {}
  if (!Array.isArray(db.suppliers)) db.suppliers = [];
  let writes = 0;
  // Collapse same-name duplicates first. supplierEntityFor never creates one on
  // a single device, but two devices (or one device that migrated before its
  // first cloud pull) can each create "Tate & Lyle" with different ids; after
  // the pull both exist. Keep the OLDEST (the one most references already point
  // at), fold the rest in with the normal merge (refs re-pointed, duplicate →
  // Trash) — so a duplicate can't survive the next Suppliers view open.
  try {
    const groups = new Map();
    (db.suppliers || []).forEach(sp => { if (!sp || sp._trashed || sp.deletedAt) return; const k = _supNorm(sp.name); if (!k) return; (groups.get(k) || groups.set(k, []).get(k)).push(sp); });
    groups.forEach(list => {
      if (list.length < 2 || typeof mergeSuppliers !== 'function') return;
      list.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.uid || '').localeCompare(String(b.uid || '')));
      const res = mergeSuppliers(list[0].id, list.slice(1).map(x => x.id));
      writes += 1 + (res.refs || 0);
      if (typeof console !== 'undefined') console.info(`[suppliers] collapsed ${list.length - 1} duplicate(s) of "${list[0].name}" into ${list[0].uid}`);
    });
  } catch (e) { console.warn('[suppliers] dedupe', e); }
  (db.ingredients || []).forEach(ing => {
    if (!ing || ing._trashed || ing.deletedAt) return;
    const patch = {};
    if (ing.supplier && !ing.supplierId) { const e = supplierEntityFor(ing.supplier, 'supplier', 'migration: ingredient field'); if (e) patch.supplierId = e.id; }
    if (Array.isArray(ing.sources) && ing.sources.length) {
      let touched = false;
      const next = ing.sources.map(s => {
        if (!s) return s;
        const c = { ...s };
        if (c.supplier && !c.supplierId) { const e = supplierEntityFor(c.supplier, 'supplier', 'migration: source'); if (e) { c.supplierId = e.id; touched = true; } }
        if (c.manufacturer && !c.manufacturerId) { const e = supplierEntityFor(c.manufacturer, 'manufacturer', 'migration: source'); if (e) { c.manufacturerId = e.id; touched = true; } }
        return c;
      });
      if (touched) patch.sources = next;
    }
    if (Object.keys(patch).length && typeof updateIngredient === 'function') { updateIngredient(ing.id, patch); writes++; }
  });
  (db.lots || []).forEach(lot => {
    if (!lot || lot._trashed || lot.deletedAt || lot.supplierId || !lot.supplier) return;
    const e = supplierEntityFor(lot.supplier, 'supplier', 'migration: lot');
    if (e && typeof updateLot === 'function') { updateLot(lot.id, { supplierId: e.id }); writes++; }
  });
  return writes;
}

// ---- rename / merge (Phase 2b) ------------------------------------------------
// Both are an EAGER rewrite of every reference (ingredient.supplier[Id],
// source.supplier[Id] / manufacturer[Id], lot.supplier[Id]) through the normal
// update paths (saveDB + _proHook), so the name strings shown everywhere follow
// the record and Pro devices converge by row-level LWW. Records still attached
// by name only (never stamped) are matched by normalised name too.
function _supRewriteRefs(fromIds, fromNames, keeper) {
  const ids = new Set(fromIds);
  const keys = new Set((fromNames || []).map(_supNorm).filter(Boolean));
  const hits = (sid, name) => (sid && ids.has(sid)) || (!sid && keys.has(_supNorm(name)));
  let n = 0;
  (db.ingredients || []).forEach(ing => {
    if (!ing || ing._trashed || ing.deletedAt) return;
    const patch = {};
    if (hits(ing.supplierId, ing.supplier)) { patch.supplierId = keeper.id; patch.supplier = keeper.name; }
    if (Array.isArray(ing.sources) && ing.sources.length) {
      let touched = false;
      const next = ing.sources.map(s => {
        if (!s) return s;
        const c = { ...s };
        if (hits(c.supplierId, c.supplier)) { c.supplierId = keeper.id; c.supplier = keeper.name; touched = true; }
        if (hits(c.manufacturerId, c.manufacturer)) { c.manufacturerId = keeper.id; c.manufacturer = keeper.name; touched = true; }
        return c;
      });
      if (touched) patch.sources = next;
    }
    if (Object.keys(patch).length && typeof updateIngredient === 'function') { updateIngredient(ing.id, patch); n++; }
  });
  (db.lots || []).forEach(lot => {
    if (!lot || lot._trashed || lot.deletedAt) return;
    if (hits(lot.supplierId, lot.supplier) && typeof updateLot === 'function') { updateLot(lot.id, { supplierId: keeper.id, supplier: keeper.name }); n++; }
  });
  return n;
}
// Rename: update the record, then rewrite every reference's display string.
function renameSupplier(id, newName) {
  const s = supplierById(id);
  const name = String(newName == null ? '' : newName).replace(/\s+/g, ' ').trim();
  if (!s || !name || name === s.name) return { record: s, refs: 0 };
  const oldName = s.name;
  const rec = updateSupplier(id, { name });
  const refs = _supRewriteRefs([id], [oldName], rec);
  if (typeof _audit === 'function') _audit('update', 'supplier', id, `Renamed supplier "${oldName}" → "${name}" (${refs} reference${refs === 1 ? '' : 's'} updated)`);
  return { record: rec, refs };
}
// Merge: keeper absorbs the others — references re-pointed, kind widened, blank
// contact fields filled from the merged records, then the duplicates go to Trash
// (restoring one brings back an UNREFERENCED record, never re-splits anything).
function mergeSuppliers(keepId, mergeIds) {
  const keeper = supplierById(keepId);
  const others = (mergeIds || []).filter(i => i !== keepId).map(supplierById).filter(Boolean);
  if (!keeper || !others.length) return { keeper, merged: 0, refs: 0 };
  const patch = {};
  let kind = keeper.kind || 'supplier';
  others.forEach(o => {
    kind = _supKindMerge(kind, o.kind);
    ['website', 'contact', 'email', 'phone', 'address', 'country'].forEach(k => { if (!String(keeper[k] || '').trim() && String(o[k] || '').trim() && patch[k] == null) patch[k] = o[k]; });
    if (String(o.notes || '').trim()) patch.notes = [String(keeper.notes || '').trim(), `[merged from ${o.uid || o.name}] ${String(o.notes).trim()}`].filter(Boolean).join('\n');
    // Logo: keep the keeper's; adopt a dropped supplier's if the keeper has none.
    if (!keeper.coverThumb && patch.coverThumb == null && o.coverThumb) { patch.coverThumb = o.coverThumb; if (o.coverAttId) patch.coverAttId = o.coverAttId; }
    // Attachments ride along (an entry is a pointer to its blob, so moving the
    // entry keeps the file reachable; the dropped supplier is trashed anyway).
    if (Array.isArray(o.fileAttachments) && o.fileAttachments.length) {
      const have = new Set((patch.fileAttachments || keeper.fileAttachments || []).map(a => a && a.id));
      patch.fileAttachments = (patch.fileAttachments || keeper.fileAttachments || []).concat(o.fileAttachments.filter(a => a && !have.has(a.id)));
    }
    // Its deleted files too, so they stay restorable from the keeper's Trash.
    if (Array.isArray(o._trashedFiles) && o._trashedFiles.length) {
      const haveT = new Set((patch._trashedFiles || keeper._trashedFiles || []).map(a => a && a.id));
      patch._trashedFiles = (patch._trashedFiles || keeper._trashedFiles || []).concat(o._trashedFiles.filter(a => a && !haveT.has(a.id)));
    }
  });
  if (kind !== keeper.kind) patch.kind = kind;
  const rec = Object.keys(patch).length ? updateSupplier(keepId, patch) : keeper;
  const refs = _supRewriteRefs(others.map(o => o.id), others.map(o => o.name), rec);
  // Re-pointing can leave one ingredient with two approved sources that now
  // both name the keeper (it was approved from each duplicate). Fold the ones
  // that don't conflict so the ingredient doesn't read as approved twice.
  const folded = _supCollapseDuplicateSources(rec);
  // The moved files now belong to the keeper: take them off the merged-away
  // record before it goes to Trash, so purging it later can't remove the
  // keeper's files (38h).
  others.forEach(o => {
    if (Array.isArray(o.fileAttachments) && o.fileAttachments.length) o.fileAttachments = [];
    if (Array.isArray(o._trashedFiles) && o._trashedFiles.length) o._trashedFiles = [];
    deleteSupplier(o.id);
  });
  if (typeof _audit === 'function') _audit('update', 'supplier', keepId, `Merged ${others.map(o => `"${o.name}"`).join(', ')} into "${rec.name}" (${refs} reference${refs === 1 ? '' : 's'} re-pointed${folded.sources ? `, ${folded.sources} duplicate source${folded.sources === 1 ? '' : 's'} folded` : ''})`);
  return { keeper: rec, merged: others.length, refs, folded };
}

// After a merge, an ingredient may hold two approved-source rows that both point
// at `keeper` (one per former duplicate). Two such rows are folded when they do
// NOT conflict: for each of manufacturer / part # / grade, the values are equal
// or one side is blank. The primary row survives (else the first); its blanks
// are filled from the other; lots that referenced the dropped row are re-pointed
// so the trace chain stays intact. Genuinely different sources (Technical vs
// Food grade, different part numbers) are left alone.
function _supCollapseDuplicateSources(keeper) {
  const out = { sources: 0, lots: 0, ingredients: 0 };
  if (!keeper) return out;
  const nz = v => (typeof _supNorm === 'function') ? _supNorm(v) : String(v || '').trim().toLowerCase();
  const t = v => String(v == null ? '' : v).trim();
  const isKeeper = (sid, name) => (sid && sid === keeper.id) || (!sid && nz(name) === nz(keeper.name));
  const compatible = (a, b) => ['manufacturer', 'partNo', 'grade'].every(k => !t(a[k]) || !t(b[k]) || t(a[k]).toLowerCase() === t(b[k]).toLowerCase());
  (db.ingredients || []).forEach(ing => {
    if (!ing || ing._trashed || ing.deletedAt || !Array.isArray(ing.sources) || ing.sources.length < 2) return;
    const mine = ing.sources.filter(s => s && isKeeper(s.supplierId, s.supplier));
    if (mine.length < 2) return;
    const dropped = new Map();   // dropped source id → surviving source id
    const kept = [];
    // Primary first so it is always the survivor of its group.
    mine.slice().sort((a, b) => (b.primary ? 1 : 0) - (a.primary ? 1 : 0)).forEach(src => {
      const host = kept.find(k => compatible(k, src));
      if (!host) { kept.push({ ...src }); return; }
      ['manufacturer', 'manufacturerId', 'partNo', 'grade', 'leadTimeDays', 'moq', 'price', 'priceUnit', 'priceCcy', 'notes', 'qualifiedDate', 'qualifiedBy'].forEach(k => { if (!t(host[k]) && t(src[k])) host[k] = src[k]; });
      if (src.primary) host.primary = true;
      if ((src.status || 'qualified') === 'qualified' && host.status && host.status !== 'qualified') host.status = 'qualified';
      dropped.set(src.id, host.id);
    });
    if (!dropped.size) return;
    const next = ing.sources.map(s => (s && kept.find(k => k.id === s.id)) || s).filter(s => s && !dropped.has(s.id));
    const patch = (typeof _srcPatch === 'function') ? _srcPatch(next) : { sources: next };
    if (typeof updateIngredient === 'function') updateIngredient(ing.id, patch);
    (db.lots || []).forEach(lot => {
      if (!lot || lot._trashed || lot.deletedAt || lot.ingredientId !== ing.id || !dropped.has(lot.sourceId)) return;
      if (typeof updateLot === 'function') { updateLot(lot.id, { sourceId: dropped.get(lot.sourceId) }); out.lots++; }
    });
    out.sources += dropped.size; out.ingredients++;
  });
  return out;
}

// ---- merge modal: pick the record to keep among the selected ------------------
function openSupplierMergeModal(ids, keepId) {
  const recs = (ids || []).map(supplierById).filter(Boolean);
  if (recs.length < 2) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.suppliers.message.toast.9dcfc6f32e", { defaultValue: "Select at least two suppliers to merge." }) : ('Select at least two suppliers to merge.'))); return; }
  const refCount = s => { const r = _supRefs(s); return r.ingredients.length + r.lots.length; };
  const withRefs = recs.map(s => ({ s, refs: refCount(s) })).sort((a, b) => b.refs - a.refs);
  const keep = keepId && recs.some(s => s.id === keepId) ? keepId : withRefs[0].s.id;
  const rows = withRefs.map(({ s, refs }) => `
    <label style="display:flex;align-items:center;gap:10px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;cursor:pointer">
      <input type="radio" name="sup-merge-keep" value="${esc(s.id)}" ${s.id === keep ? 'checked' : ''} style="width:15px;height:15px;flex:0 0 auto" />
      <span style="font-family:monospace;font-size:11.5px;color:var(--text-muted)">${esc(s.uid || '')}</span>
      <strong style="flex:1">${esc(s.name)}</strong>
      ${_supKindBadge(s.kind)}
      <span style="font-size:11.5px;color:var(--text-muted);white-space:nowrap">${flMsg('ui.sup.ref_count', { n: refs }, "{{n}} ref(s)")}${s.country ? ' · ' + esc(s.country) : ''}</span>
    </label>`).join('');
  showModal(flMsg('ui.sup.merge_title', null, "Merge suppliers"), `
    <div style="font-size:12.5px;color:var(--text-muted);line-height:1.5;margin-bottom:10px">${flMsg('ui.sup.merge_body', null, "Choose the record to <strong>keep</strong>. Every ingredient, approved source and lot that names the others will be re-pointed to it (and relabeled with its name); the others move to Trash. Blank contact details on the kept record are filled from the merged ones. This can't be un-merged automatically.")}</div>
    <div style="display:flex;flex-direction:column;gap:6px">${rows}</div>`, () => {
    const keepSel = (document.querySelector('input[name="sup-merge-keep"]:checked') || {}).value;
    if (!keepSel) { flRefuse(flMsg('ui.sup.pick_keeper', null, "Pick the record to keep.")); return false; }
    const res = mergeSuppliers(keepSel, recs.map(s => s.id).filter(i => i !== keepSel));
    toast(flMsg('ui.sup.merged_prefix', { n: res.merged, name: res.keeper.name, refs: res.refs }, "Merged {{n}} supplier(s) into \"{{name}}\" · {{refs}} record(s) re-pointed") + (res.folded && res.folded.sources ? ' ' + flMsg('ui.sup.merged_folded', { n: res.folded.sources }, "· {{n}} duplicate source(s) folded") : '') + '.');
    if (typeof bulkClearAll === 'function') bulkClearAll('sup-tbody');
    if (typeof currentView !== 'undefined' && currentView === 'supplier-detail') navigate('supplier-detail', keepSel);
    else renderSuppliers();
  }, false, null, flMsg('ui.sup.merge_btn', null, "Merge"));
}
function bulkMergeSuppliers() {
  const ids = (typeof getBulkSelected === 'function') ? getBulkSelected('sup-tbody') : [];
  if (ids.length < 2) { toast(flMsg('ui.sup.merge_select_two_bulk', null, "Select at least two suppliers to merge.")); return; }
  openSupplierMergeModal(ids);
}
// Row / detail action: merge OTHER suppliers into this one — pick them from a list.
function openSupplierMergeIntoModal(keepId) {
  const keeper = supplierById(keepId);
  if (!keeper) return;
  const others = (db.suppliers || []).filter(s => s && s.id !== keepId && !s._trashed).sort((a, b) => a.name.localeCompare(b.name));
  if (!others.length) { toast(flMsg('ui.sup.no_other_suppliers', null, "No other suppliers to merge.")); return; }
  const opts = others.map(s => `<label style="display:flex;align-items:center;gap:8px;padding:5px 8px;border-radius:6px;cursor:pointer"><input type="checkbox" class="sup-merge-src" value="${esc(s.id)}" style="width:14px;height:14px;flex:0 0 auto" /><span style="font-family:monospace;font-size:11px;color:var(--text-muted)">${esc(s.uid || '')}</span><span style="flex:1">${esc(s.name)}</span>${s.country ? `<span style="font-size:11px;color:var(--text-muted)">${esc(s.country)}</span>` : ''}</label>`).join('');
  showModal(flMsg('ui.sup.merge_into_title', { name: esc(keeper.name) }, "Merge into \"{{name}}\""), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.suppliers.dialog.modal.d4e9b9372e", { defaultValue: "<div style=\"font-size:12.5px;color:var(--text-muted);line-height:1.5;margin-bottom:8px\">{{p0}} <strong>{{p1}}</strong>{{p2}}</div> <input id=\"sup-merge-filter\" placeholder=\"{{p3}}…\" style=\"width:100%;margin-bottom:6px\" oninput=\"(function(q){document.querySelectorAll('#sup-merge-list label').forEach(l=>{l.style.display=l.textContent.toLowerCase().includes(q)?'':'none'})})(this.value.toLowerCase())\" /> <div id=\"sup-merge-list\" style=\"max-height:300px;overflow:auto;border:1px solid var(--border);border-radius:8px;padding:4px\">{{p4}}</div>", p0: flMsg('ui.sup.merge_into_pre', null, "Tick the duplicate record(s) to fold into"), p1: esc(keeper.name), p2: flMsg('ui.sup.merge_into_suf', null, ". Their ingredients, sources and lots will be re-pointed here; they then move to Trash."), p3: flMsg('ui.common.filter', null, "Filter"), p4: opts }) : (`
    <div style="font-size:12.5px;color:var(--text-muted);line-height:1.5;margin-bottom:8px">${flMsg('ui.sup.merge_into_pre', null, "Tick the duplicate record(s) to fold into")} <strong>${esc(keeper.name)}</strong>${flMsg('ui.sup.merge_into_suf', null, ". Their ingredients, sources and lots will be re-pointed here; they then move to Trash.")}</div>
    <input id="sup-merge-filter" placeholder="${flMsg('ui.common.filter', null, "Filter")}…" style="width:100%;margin-bottom:6px" oninput="(function(q){document.querySelectorAll('#sup-merge-list label').forEach(l=>{l.style.display=l.textContent.toLowerCase().includes(q)?'':'none'})})(this.value.toLowerCase())" />
    <div id="sup-merge-list" style="max-height:300px;overflow:auto;border:1px solid var(--border);border-radius:8px;padding:4px">${opts}</div>`)), () => {
    const ids = [...document.querySelectorAll('.sup-merge-src:checked')].map(c => c.value);
    if (!ids.length) { flRefuse(flMsg('ui.sup.tick_one', null, "Tick at least one supplier to merge.")); return false; }
    const res = mergeSuppliers(keepId, ids);
    toast(flMsg('ui.sup.merged_prefix', { n: res.merged, name: res.keeper.name, refs: res.refs }, "Merged {{n}} supplier(s) into \"{{name}}\" · {{refs}} record(s) re-pointed") + (res.folded && res.folded.sources ? ' ' + flMsg('ui.sup.merged_folded', { n: res.folded.sources }, "· {{n}} duplicate source(s) folded") : '') + '.');
    if (typeof currentView !== 'undefined' && currentView === 'supplier-detail') renderSupplierDetail(keepId); else renderSuppliers();
  }, false, null, flMsg('ui.sup.merge_btn', null, "Merge"));
}

// Reverse direction: fold THIS record into another one (this one is the
// duplicate). Same mergeSuppliers, roles swapped; lands on the survivor.
function openSupplierMergeThisIntoModal(srcId) {
  const src = supplierById(srcId);
  if (!src) return;
  const others = (db.suppliers || []).filter(s => s && s.id !== srcId && !s._trashed).sort((a, b) => a.name.localeCompare(b.name));
  if (!others.length) { toast(flMsg('ui.sup.no_other_target', null, "No other supplier to merge into.")); return; }
  const refs = _supRefs(src);
  const nRefs = refs.ingredients.length + refs.sources.length + refs.lots.length;
  const opts = others.map(s => `<label style="display:flex;align-items:center;gap:8px;padding:5px 8px;border-radius:6px;cursor:pointer"><input type="radio" name="sup-merge-target" value="${esc(s.id)}" style="width:14px;height:14px;flex:0 0 auto" /><span style="font-family:monospace;font-size:11px;color:var(--text-muted)">${esc(s.uid || '')}</span><span style="flex:1">${esc(s.name)}</span>${s.country ? `<span style="font-size:11px;color:var(--text-muted)">${esc(s.country)}</span>` : ''}</label>`).join('');
  showModal(flMsg('ui.sup.merge_this_title', { name: esc(src.name) }, "Merge \"{{name}}\" into…"), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.suppliers.dialog.modal.2662262172", { defaultValue: "<div style=\"font-size:12.5px;color:var(--text-muted);line-height:1.5;margin-bottom:8px\">{{p0}} <strong>{{p1}}</strong>{{p2}} {{p3}}</div> <input id=\"sup-merge-filter\" placeholder=\"{{p4}}…\" style=\"width:100%;margin-bottom:6px\" oninput=\"(function(q){document.querySelectorAll('#sup-merge-list label').forEach(l=>{l.style.display=l.textContent.toLowerCase().includes(q)?'':'none'})})(this.value.toLowerCase())\" /> <div id=\"sup-merge-list\" style=\"max-height:300px;overflow:auto;border:1px solid var(--border);border-radius:8px;padding:4px\">{{p5}}</div>", p0: flMsg('ui.sup.merge_this_pre', null, "Pick the record that survives."), p1: esc(src.name), p2: flMsg('ui.sup.merge_this_mid', { n: nRefs }, "'s {{n}} reference(s) (ingredients, sources, lots) will be re-pointed to it; this record then moves to Trash."), p3: flMsg('ui.sup.merge_this_suf', null, "Blank contact fields on the survivor are filled from this one."), p4: flMsg('ui.common.filter', null, "Filter"), p5: opts }) : (`
    <div style="font-size:12.5px;color:var(--text-muted);line-height:1.5;margin-bottom:8px">${flMsg('ui.sup.merge_this_pre', null, "Pick the record that survives.")} <strong>${esc(src.name)}</strong>${flMsg('ui.sup.merge_this_mid', { n: nRefs }, "'s {{n}} reference(s) (ingredients, sources, lots) will be re-pointed to it; this record then moves to Trash.")} ${flMsg('ui.sup.merge_this_suf', null, "Blank contact fields on the survivor are filled from this one.")}</div>
    <input id="sup-merge-filter" placeholder="${flMsg('ui.common.filter', null, "Filter")}…" style="width:100%;margin-bottom:6px" oninput="(function(q){document.querySelectorAll('#sup-merge-list label').forEach(l=>{l.style.display=l.textContent.toLowerCase().includes(q)?'':'none'})})(this.value.toLowerCase())" />
    <div id="sup-merge-list" style="max-height:300px;overflow:auto;border:1px solid var(--border);border-radius:8px;padding:4px">${opts}</div>`)), () => {
    const pick = document.querySelector('input[name="sup-merge-target"]:checked');
    if (!pick) { flRefuse(flMsg('ui.sup.pick_target', null, "Pick the supplier to merge into.")); return false; }
    const res = mergeSuppliers(pick.value, [srcId]);
    toast(flMsg('ui.sup.merged_from_prefix', { from: src.name, to: res.keeper.name, refs: res.refs }, "Merged \"{{from}}\" into \"{{to}}\" · {{refs}} record(s) re-pointed") + (res.folded && res.folded.sources ? ' ' + flMsg('ui.sup.merged_folded', { n: res.folded.sources }, "· {{n}} duplicate source(s) folded") : '') + '.');
    if (typeof currentView !== 'undefined' && currentView === 'supplier-detail') navigate('supplier-detail', pick.value, true); else renderSuppliers();
  }, false, null, flMsg('ui.sup.merge_btn', null, "Merge"));
}

// Records in Trash that still name this supplier (35v): _supRefs walks only live
// ones, so deleting an ingredient made its supplier look unused, and restoring
// the ingredient then pointed at a supplier in Trash (or purged).
function _supTrashRefs(sup) {
  const id = sup.id, key = _supNorm(sup.name);
  const matches = (sid, name) => (sid && sid === id) || (!sid && key && _supNorm(name) === key);
  const out = { ingredients: 0, lots: 0 };
  const scan = (type, it) => {
    if (!it) return;
    if (type === 'ingredient') {
      if (matches(it.supplierId, it.supplier) || (it.sources || []).some(x => x && (matches(x.supplierId, x.supplier) || matches(x.manufacturerId, x.manufacturer)))) out.ingredients++;
    } else if (type === 'lot' && matches(it.supplierId, it.supplier)) out.lots++;
  };
  (db.trash || []).forEach(e => { if (!e) return; scan(e.type, e.item); (e.children || []).forEach(c => c && scan(c.type, c.item)); });
  return out;
}

// ---- reference walk (shared by rows, detail, delete guard) -----------------
// Everything that points at a supplier: ingredients (legacy field), approved
// sources (as supplier or manufacturer) and lots (direct supplierId, or via the
// lot's resolved source). Name-match fallback keeps pre-2a records attached.
function _supRefs(sup) {
  const id = sup.id, key = _supNorm(sup.name);
  const matches = (sid, name) => (sid && sid === id) || (!sid && key && _supNorm(name) === key);
  const ingredients = [], sources = [], lots = [];
  (db.ingredients || []).forEach(ing => {
    if (!ing || ing._trashed || ing.deletedAt) return;
    let hit = matches(ing.supplierId, ing.supplier);
    (ing.sources || []).forEach(s => {
      if (!s) return;
      const asSup = matches(s.supplierId, s.supplier), asMan = matches(s.manufacturerId, s.manufacturer);
      if (asSup || asMan) { sources.push({ ing, src: s, role: asSup && asMan ? 'both' : (asSup ? 'supplier' : 'manufacturer') }); hit = true; }
    });
    if (hit) ingredients.push(ing);
  });
  (db.lots || []).forEach(lot => {
    if (!lot || lot._trashed || lot.deletedAt) return;
    const ing = (db.ingredients || []).find(i => i.id === lot.ingredientId);
    let hit = matches(lot.supplierId, lot.supplier);
    if (!hit && lot.sourceId && ing && typeof resolveLotSource === 'function') {
      const s = resolveLotSource(lot, ing);
      if (s && (matches(s.supplierId, s.supplier) || matches(s.manufacturerId, s.manufacturer))) hit = true;
    }
    if (hit) lots.push({ lot, ing });
  });
  return { ingredients, sources, lots };
}

// ---- list rows / stats -----------------------------------------------------
function _supRows() {
  const ccy = (typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD';
  return (db.suppliers || []).filter(s => s && !s._trashed && !s.deletedAt).map(s => {
    const refs = _supRefs(s);
    const qs = { qualified: 0, trial: 0, disqualified: 0 };
    refs.sources.forEach(x => { const st = x.src.status || 'qualified'; if (qs[st] != null) qs[st]++; });
    let onHandValue = null, onHandLots = 0, lastReceived = '';
    refs.lots.forEach(({ lot }) => {
      const rem = parseFloat(lot.qtyRemaining);
      if (rem > 0) onHandLots++;
      // Same value as Materials (_lotValueInDisplayCcy): a lot priced in another currency is converted. It was summed
      // in the display currency only, so a supplier whose lots were all in EUR read "unpriced, no unit cost recorded"
      // (Jun, 8 Dec: "check the Suppliers view columns too"). 0267 (cost hidden) is inside the helper.
      const v = rem > 0 && typeof _lotValueInDisplayCcy === 'function' ? _lotValueInDisplayCcy(lot, ccy) : null;
      if (v != null && isFinite(v)) onHandValue = (onHandValue || 0) + v;
      if (lot.receivedDate && lot.receivedDate > lastReceived) lastReceived = lot.receivedDate;
    });
    const ingredientNames = refs.ingredients.map(i => i.name || i.uid || '').filter(Boolean);
    const lotNumbers = refs.lots.map(({ lot }) => lot.lotNumber || lot.uid || '').filter(Boolean);
    const partNos = refs.sources.map(x => x.src.partNo || '').filter(Boolean);
    return {
      source: 'supplier', id: s.id, uid: s.uid || '', name: s.name || '', kind: s.kind || 'supplier',
      // Free-text + smart-query roll-ups of what this supplier is connected to.
      ingredientNames: ingredientNames.join(', '), lotNumbers: lotNumbers.join(', '), partNos: partNos.join(', '),
      refIngIds: refs.ingredients.map(i => i.id), notes: s.notes || '',
      website: s.website || '', contact: s.contact || '', email: s.email || '', phone: s.phone || '',
      country: s.country || '', address: s.address || '',
      ingredientCount: refs.ingredients.length, lotCount: refs.lots.length, onHandLots,
      onHandValue, valueCcy: ccy, qualified: qs.qualified, trial: qs.trial, disqualified: qs.disqualified,
      lastReceived: lastReceived ? ((typeof flLocalDay === 'function' && flLocalDay(lastReceived)) || lastReceived.slice(0, 10)) : '',
      tracked: true, lowStock: false, supplier: '',
    };
  });
}
// KPI tiles count SUPPLIERS (the unit the tile filters to), never source rows —
// one approved source naming Brenntag as supplier and BASF as manufacturer
// would otherwise count twice and the tile would disagree with its own filter.
function _supStats(rows) {
  return {
    total: rows.length,
    withStock: rows.filter(r => r.onHandLots > 0).length,
    trial: rows.filter(r => r.trial > 0).length,
    disqualified: rows.filter(r => r.disqualified > 0).length,
    unused: rows.filter(r => !r.ingredientCount && !r.lotCount).length,
  };
}
const _SUP_KPIS = (stats) => [
  { label: flMsg('ui.sup.kpi_suppliers', null, "Suppliers"), value: stats.total, tone: 'neutral', clearAll: true },
  // Inventory tabs share one order (Jun, 28 Nov): the count and its split (With stock / Unused, as Tracked / Not
  // tracked), then the alerts.
  { label: flMsg('ui.sup.kpi_with_stock', null, "With stock on hand"), value: stats.withStock, tone: 'neutral', key: 'withStock' },
  { label: flMsg('ui.sup.kpi_unused', null, "Unused"), value: stats.unused, tone: 'neutral', key: 'unused' },
  { label: flMsg('ui.sup.kpi_trial', null, "With trial sources"), value: stats.trial, tone: 'amber', key: 'trial' },
  { label: flMsg('ui.sup.kpi_disqualified', null, "With disqualified sources"), value: stats.disqualified, tone: 'red', key: 'disqualified' },
];
const _SUP_KPI_PRED = {
  withStock: r => r.onHandLots > 0, trial: r => r.trial > 0, disqualified: r => r.disqualified > 0,
  unused: r => !r.ingredientCount && !r.lotCount,
};
function _supKindLabel(k) { return (_SUP_KINDS.find(x => x[0] === k) || _SUP_KINDS[0])[1]; }
function _supKindBadge(k) {
  const map = { supplier: ['var(--dk-blue-bg, #eff6ff)', 'var(--dk-blue-fg, #1d4ed8)', 'var(--dk-blue-line, #bfdbfe)'], manufacturer: ['var(--dk-violet-bg, #f5f3ff)', 'var(--dk-violet-fg, #6d28d9)', 'var(--dk-violet-line, #ddd6fe)'], both: ['var(--dk-green-bg, #f0fdf4)', 'var(--dk-green-fg, #15803d)', 'var(--dk-green-line, #bbf7d0)'] };
  const c = map[k] || map.supplier;
  return `<span style="display:inline-block;font-size:10.5px;font-weight:600;padding:1px 7px;border-radius:10px;background:${c[0]};color:${c[1]};border:1px solid ${c[2]};white-space:nowrap">${esc(_supKindLabel(k))}</span>`;
}
// Zero is a real count — say "0", not a dash (a dash reads as "unknown").
function _supCountCell(n, tone) {
  if (!n) return '<span style="color:var(--text-muted,#94a3b8)">0</span>';
  const col = tone === 'red' ? 'var(--dk-red-fg, #b91c1c)' : tone === 'amber' ? 'var(--dk-amber-fg, #b45309)' : 'var(--text)';
  return `<span style="color:${col};font-weight:${tone ? 600 : 400}">${n}</span>`;
}
function _smartSupView(r) {
  const obj = { id: r.id, uid: r.uid, name: r.name, kind: r.kind, website: r.website, contact: r.contact, email: r.email, country: r.country, address: r.address, notes: r.notes, onHandLots: r.onHandLots, lotsOnHand: r.onHandLots,
    // text roll-ups for `contains`: `ingredient contains niacin`, `lotNumber contains 2204`, `partNo contains AC-`
    ingredient: r.ingredientNames, ingredientNames: r.ingredientNames, lotNumber: r.lotNumbers, lotNumbers: r.lotNumbers, partNo: r.partNos, partNos: r.partNos,
    // booleans for the KPI-style questions
    withStock: r.onHandLots > 0, hasTrial: r.trial > 0, hasDisqualified: r.disqualified > 0, unused: !r.ingredientCount && !r.lotCount, unpriced: r.onHandLots > 0 && r.onHandValue == null,
    ingredients: r.ingredientCount, ingredientCount: r.ingredientCount, lots: r.lotCount, lotCount: r.lotCount,
    value: r.onHandValue, onHandValue: r.onHandValue, qualified: r.qualified, trial: r.trial, disqualified: r.disqualified, lastReceived: r.lastReceived };
  return (typeof _smartProxy === 'function') ? _smartProxy(obj) : obj;
}
function _smartSupVocab() { return ['id', 'uid', 'name', 'kind', 'website', 'contact', 'email', 'country', 'address', 'notes', 'onHandLots', 'lotsOnHand', 'ingredient', 'ingredientNames', 'lotNumber', 'lotNumbers', 'partNo', 'partNos', 'withStock', 'hasTrial', 'hasDisqualified', 'unused', 'unpriced', 'ingredients', 'ingredientCount', 'lots', 'lotCount', 'value', 'onHandValue', 'qualified', 'trial', 'disqualified', 'lastReceived']; }
function _supRowActions(r) {
  if (typeof rowActionKebabHtml !== 'function') return '';
  return rowActionKebabHtml([
    { label: flMsg('ui.dash.att.open', null, "Open"), icon: (typeof ICON !== 'undefined' ? ICON.open : ''), onclick: `navigate('supplier-detail','${r.id}')` },
    { label: flMsg('ui.sup.action_edit', null, "Edit"), icon: (typeof ICON !== 'undefined' ? ICON.edit : ''), onclick: `openSupplierModal('${r.id}')` },
    { label: flMsg('ui.sup.action_report', null, "Report (recall / trace)"), icon: '<img class="print-icon" src="icns-svg/actions/report.svg?v=2a4ccf44a0" alt="">', onclick: `openReportModal('suprecall','${r.id}')` },
    { label: flMsg('ui.sup.action_merge_others', null, "Merge others into this…"), icon: (typeof ICON !== 'undefined' ? ICON.dup : ''), onclick: `openSupplierMergeIntoModal('${r.id}')` },
    { label: flMsg('ui.sup.action_merge_this', null, "Merge this into…"), icon: (typeof ICON !== 'undefined' ? ICON.dup : ''), onclick: `openSupplierMergeThisIntoModal('${r.id}')` },
    { label: flMsg('ui.sup.action_delete', null, "Delete"), icon: (typeof ICON !== 'undefined' ? ICON.trash : ''), danger: true, onclick: `confirmDeleteSupplier('${r.id}')` },
  ]);
}

const SUPPLIERS_CFG = {
  viewId: 'suppliers', tableId: 'sup-table', tbodyId: 'sup-tbody', navTab: 'suppliers',
  title: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.suppliers.ui.object.f94e1d52e7", { defaultValue: "Suppliers" }) : ('Suppliers')), proFeature: 'inventory',
  proBlurb: flMsg('ui.sup.pro_blurb', null, "Keep one record per supplier and manufacturer — which ingredients they’re approved for, the lots you hold from them, and their qualification status."),
  viewInfo: flMsg('ui.sup.view_info', null, "<strong>Suppliers</strong> is the who-you-buy-from side of inventory. Each record is a supplier or manufacturer; the columns roll up the ingredients whose approved sources name it, the lots received from it (with on-hand value at the price you paid), and how many of its sources are qualified, on trial or disqualified. Names typed on an ingredient, a source or a lot are matched to these records automatically (case- and \"Inc./Ltd.\"-insensitive), so this list fills itself in — add a record only for contact details or to pre-register a vendor."),
  rows: _supRows, stats: _supStats, kpis: _SUP_KPIS, kpiPredicate: _SUP_KPI_PRED,
  sortMeta: { stringCols: ['name', 'uid', 'kind', 'country', 'contact', 'website', 'lastReceived'] }, sort(rows) { return _invEngSort(this, rows); },
  colLabels: {},
  facets: [{ label: flMsg('ui.col.kind', null, "Kind"), field: 'kind' }, { label: flMsg('ui.col.country', null, "Country"), field: 'country' }],
  sourceControl: false,
  groupOptions: [{ value: 'none', label: flMsg('ui.common.none', null, "None") }, { value: 'kind', label: flMsg('ui.col.kind', null, "Kind") }, { value: 'country', label: flMsg('ui.col.country', null, "Country") }],
  groupKey: (r, g) => (g === 'kind' ? _supKindLabel(r.kind) : g === 'country' ? (r.country || flMsg('ui.sup.group_no_country', null, "(no country)")) : ''), groupOrder: { kind: [flMsg('ui.col.supplier', null, "Supplier"), flMsg('ui.sup.role_both', null, "Supplier + manufacturer"), flMsg('ui.col.manufacturer', null, "Manufacturer")] },
  smartView: _smartSupView, smartVocab: _smartSupVocab,
  searchHelp: flMsg('ui.sup.help_search', null, "<strong>Search &amp; filter</strong><div style='margin-top:4px'>Free text matches the supplier's name / country / contact — and the <em>ingredients it supplies</em> (with chemical synonyms, so <code>tio2</code> finds a titanium dioxide vendor), lot numbers and part numbers. Or write a query.</div><div style='margin-top:8px'><b>Try:</b></div><div>• ingredient contains niacinamide</div><div>• trial &gt; 0 OR hasDisqualified == true</div><div>• lots &gt;= 2 AND kind == manufacturer</div><div>• unpriced == true</div><div style='margin-top:8px;opacity:.8'>Fields: name, kind, country, contact, ingredients (count), ingredient (names), lots, lotNumber, partNo, value, qualified, trial, disqualified, lastReceived, withStock, hasTrial, hasDisqualified, unused, unpriced. Operators: &gt; &lt; &gt;= &lt;= == != AND OR NOT contains</div>"),
  substringFields: ['name', 'uid', 'kind', 'country', 'website', 'contact', 'email', 'address', 'notes', 'ingredientNames', 'lotNumbers', 'partNos'],
  // Free text also hits the Ingredients list's matcher on each supplied ingredient
  // (CAS, aliases, chemical name, synonym expansion — "tio2" → Titanium Dioxide).
  substringMatch: (r, rawQ) => {
    if (typeof _ingMatchesQuery !== 'function' || !Array.isArray(r.refIngIds) || !r.refIngIds.length) return false;
    return r.refIngIds.some(id => { const ing = (db.ingredients || []).find(i => i.id === id); return ing && _ingMatchesQuery(ing, rawQ); });
  },
  rowClickJs: r => `navigate('supplier-detail','${r.id}')`, rowActions: _supRowActions,
  cardThumb: r => supplierLogoHtml(supplierById(r.id) || { name: r.name }, 44),
  // Cards: lead with the on-hand value at paid cost (or "unpriced" / "no stock"),
  // not the stock-quantity hero the material cards use.
  cardHero: r => (typeof flCostHidden === 'function' && flCostHidden())   // 0267: lots on hand, not their value
    ? { col: 'onHandLots', label: flMsg('ui.col.lots_on_hand', null, "Lots on hand"), html: String(r.onHandLots || 0) }
    : ({
    col: 'onHandValue', label: flMsg('ui.col.onhand_value', null, "On-hand value"),
    html: r.onHandValue != null ? _invMoney(r.onHandValue, r.valueCcy)
        : (r.onHandLots > 0 ? '<span style="font-size:15px;font-style:italic;color:var(--text-muted,#94a3b8)" title="' + flMsg('ui.sup.unpriced_title', null, "Lots on hand but no unit cost recorded") + '">' + flMsg('ui.fg.price_unpriced', null, "unpriced") + '</span>'
                            : '<span style="font-size:15px;color:var(--dk-faint, #cbd5e1)">' + flMsg('ui.fg.price_no_stock', null, "no stock") + '</span>'),
  }),
  bulk: true, bulkBar: `<button class="btn btn-secondary btn-sm" onclick="bulkMergeSuppliers()" title="${flMsg('ui.sup.merge_selected_title', null, "Fold the selected duplicate records into one (pick which to keep)")}">${flMsg('ui.sup.merge_selected', null, "⇲ Merge selected…")}</button>`,
  topbarActions: () => `<button class="btn btn-primary" onclick="openSupplierModal()" title="${flMsg('ui.sup.add_title', null, "Add a supplier or manufacturer")}" aria-label="${flMsg('ui.sup.add_aria', null, "Add Supplier")}">+<span class="ing-add-label"> ${flMsg('ui.col.supplier', null, "Supplier")}</span></button>`,
  emptyText: st => st.search ? flMsg('ui.sup.empty_search', null, "No suppliers match these filters.") : flMsg('ui.sup.empty_none', null, "No suppliers yet. They appear here automatically as you name suppliers on ingredients, approved sources and received lots — or add one now."),
};
if (typeof _INV_CFGS !== 'undefined') _INV_CFGS.suppliers = SUPPLIERS_CFG;
const _supOrigLotCountCell = (typeof _INV_CELL !== 'undefined' && _INV_CELL.lotCount) ? _INV_CELL.lotCount : null;
if (typeof _INV_CELL !== 'undefined') Object.assign(_INV_CELL, {
  kind: (r) => _supKindBadge(r.kind),
  ingredientCount: (r) => _supCountCell(r.ingredientCount),
  onHandValue: (r) => {
    if (r.onHandValue == null && r.onHandLots > 0) {
      // Stock on hand, but none of those lots carry a unit cost (or they're priced
      // in another currency) — that's "unpriced", not "nothing on hand".
      return `<span title="${flMsg('ui.sup.cell_unpriced_title', { n: r.onHandLots }, "{{n}} lot(s) on hand, but no unit cost recorded — set a cost on the lot(s) to value this stock")}" style="font-size:11px;color:var(--text-muted,#94a3b8);font-style:italic">${flMsg('ui.fg.price_unpriced', null, "unpriced")}</span>`;
    }
    if (r.onHandValue == null) return '<span title="' + flMsg('ui.sup.cell_no_stock_title', null, "No lots with remaining quantity from this supplier") + '" style="font-size:11px;color:var(--text-muted,#94a3b8)">' + flMsg('ui.fg.price_no_stock', null, "no stock") + '</span>';
    return (typeof _invMoney === 'function') ? _invMoney(r.onHandValue, r.valueCcy) : r.onHandValue;
  },
  onHandLots: (r) => _supCountCell(r.onHandLots),
  qualified: (r) => _supCountCell(r.qualified),
  trial: (r) => _supCountCell(r.trial, 'amber'),
  disqualified: (r) => _supCountCell(r.disqualified, 'red'),
  lastReceived: (r) => r.lastReceived ? esc(r.lastReceived) : '<span style="color:var(--text-muted,#94a3b8);font-style:italic" title="' + flMsg('ui.sup.cell_never_title', null, "No lot has been received from this supplier") + '">' + flMsg('ui.sup.cell_never', null, "never") + '</span>',
  // Shared cell: only Suppliers rows get the "0" treatment — material views keep their dash.
  lotCount: (r, cfg) => (cfg && cfg.viewId === 'suppliers') ? _supCountCell(r.lotCount) : (_supOrigLotCountCell ? _supOrigLotCountCell(r, cfg) : (r.lotCount || '')),
  country: (r) => (typeof _invMutedCell === 'function') ? _invMutedCell(r.country) : esc(r.country || '—'),
  contact: (r) => (typeof _invMutedCell === 'function') ? _invMutedCell(r.contact) : esc(r.contact || '—'),
});
if (typeof _INV_COL_ALIGN !== 'undefined') Object.assign(_INV_COL_ALIGN, { ingredientCount: 'right', onHandLots: 'right', onHandValue: 'right', qualified: 'right', trial: 'right', disqualified: 'right' });

function renderSuppliers() {
  if (typeof _inventoryFeatureOn !== 'function' || _inventoryFeatureOn()) { try { ensureSupplierEntities(); } catch (e) { console.warn('[suppliers] migrate', e); } }
  renderInvList(SUPPLIERS_CFG);
}

// ---- add / edit modal --------------------------------------------------------
function openSupplierModal(id) {
  if (typeof _inventoryFeatureOn === 'function' && !_inventoryFeatureOn()) { if (typeof proUpsell === 'function') proUpsell('inventory'); return; }
  const s = id ? supplierById(id) : null;
  const seed = s || { name: '', kind: 'supplier' };
  const kindOpts = _SUP_KINDS.map(([k, l]) => `<option value="${k}"${(seed.kind || 'supplier') === k ? ' selected' : ''}>${l}</option>`).join('');
  const _sub = 'font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0';
  showModal(s ? flMsg('ui.sup.modal_edit', null, "Edit Supplier") : flMsg('ui.sup.modal_new', null, "New Supplier"), `
    <div class="form-grid">
      ${uidFieldHtml('SUP', db.suppliers || [], s?.uid, { compact: true })}
      <div class="form-group span-2">
        <label>${flMsg('ui.sup.field_name_required', null, "Name *")}</label>
        <input id="sup-name" value="${esc(seed.name || '')}" placeholder="e.g. Brenntag, DSM, Sigma-Aldrich" oninput="_supNameDupHint(${s ? `'${escJsAttr(s.id)}'` : 'null'})" />
        <div id="sup-name-hint" style="font-size:11.5px;margin-top:3px;min-height:15px"></div>
      </div>
      <div class="form-group">
        <label>${flMsg('ui.col.kind', null, "Kind")}</label>
        <select id="sup-kind">${kindOpts}</select>
      </div>
      <div class="form-group">
        <label>${flMsg('ui.col.country', null, "Country")}</label>
        <input id="sup-country" list="sup-countries" value="${esc(seed.country || '')}" placeholder="e.g. Germany" />
        <datalist id="sup-countries">${_supCountryList().map(c => `<option value="${esc(c)}"></option>`).join('')}</datalist>
      </div>
      <div class="form-group">
        <label>${flMsg('ui.col.contact', null, "Contact")}</label>
        <input id="sup-contact" value="${esc(seed.contact || '')}" placeholder="Account manager, rep…" />
      </div>
      <div class="form-group">
        <label>${flMsg('ui.sup.field_email', null, "Email")}</label>
        <input id="sup-email" type="email" value="${esc(seed.email || '')}" placeholder="name@company.com" />
      </div>
      <div class="form-group">
        <label>${flMsg('ui.sup.field_phone', null, "Phone")}</label>
        <input id="sup-phone" value="${esc(seed.phone || '')}" placeholder="+1 555 010 0100" />
      </div>
      <div class="form-group">
        <label>${flMsg('ui.sup.field_website', null, "Website")}</label>
        <input id="sup-website" value="${esc(seed.website || '')}" placeholder="https://" />
      </div>
      <div class="form-group span-2">
        <label>${flMsg('ui.sup.field_address', null, "Address")} <span style="${_sub}">${flMsg('ui.sup.address_hint', null, "(as printed on the invoice)")}</span></label>
        <textarea id="sup-address" style="min-height:64px;width:100%;font-family:inherit" placeholder="Street&#10;City, State / Province, Postal code">${esc(seed.address || '')}</textarea>
      </div>
      <div class="form-group span-2">
        <label>${flMsg('ui.col.notes', null, "Notes")}</label>
        <textarea id="sup-notes" style="min-height:48px" placeholder="Terms, lead time, quality agreement ref…">${esc(seed.notes || '')}</textarea>
      </div>
    </div>`, () => {
    const name = String(v('sup-name') || '').replace(/\s+/g, ' ').trim();
    if (!name) { flRefuse(flMsg('ui.sup.err_enter_name', null, "Enter a name."), 'sup-name'); return false; }
    const uidVal = (v('modal-uid') || '').trim();
    const uidErr = validateUid(uidVal, s?.id);
    if (uidErr) { flRefuse(uidErr, 'modal-uid'); return false; }
    const emailIn = (v('sup-email') || '').trim();
    if (emailIn && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailIn)) { flRefuse(flMsg('ui.sup.err_email', null, "That email address doesn’t look right."), 'sup-email'); return false; }
    const dup = supplierByName(name);
    if (dup && (!s || dup.id !== s.id)) { flRefuse(flMsg('ui.sup.err_dup', { name: dup.name, uid: dup.uid || flMsg('ui.sup.a_supplier', null, "a supplier") }, '"{{name}}" already exists as {{uid}} — edit that record instead.'), 'sup-name'); return false; }
    const data = { name, kind: v('sup-kind') || 'supplier', website: v('sup-website').trim(), contact: v('sup-contact').trim(), email: v('sup-email').trim(), phone: v('sup-phone').trim(), notes: v('sup-notes'),
      address: String((document.getElementById('sup-address') || {}).value || '').replace(/\r/g, '').trim(), country: v('sup-country').trim() };
    let rec;
    if (s) {
      const renamed = name !== s.name;
      const { name: _n, ...rest } = data;
      rec = updateSupplier(s.id, rest);
      if (renamed) { const r = renameSupplier(s.id, name); rec = r.record || rec; toast(flMsg('ui.sup.renamed_toast', { name, n: r.refs }, 'Renamed to "{{name}}" · {{n}} record(s) updated.')); }
      else toast(flMsg('ui.sup.updated', null, "Supplier updated."));
    }
    else { rec = createSupplier(uidVal ? { ...data, uid: uidVal } : data); toast(flMsg('ui.sup.added', null, "Supplier added.")); }
    if (typeof currentView !== 'undefined' && currentView === 'supplier-detail' && rec) renderSupplierDetail(rec.id);
    else if (typeof currentView !== 'undefined' && currentView === 'suppliers') renderSuppliers();
  });
  // New supplier: start in Name (the ID is already suggested).
  if (!s) document.getElementById('sup-name')?.focus();
}

// Delete guard: a referenced supplier can't be removed (its ingredients, sources
// or lots would dangle). Unreferenced → trash (restorable).
function confirmDeleteSupplier(id) {
  const s = supplierById(id);
  if (!s) return;
  const refs = _supRefs(s);
  const n = refs.ingredients.length + refs.lots.length;
  if (n) {
    // In use (35v): a dialog that names what uses it and offers the one-step way
    // out, instead of a toast saying "reassign those first" with no list.
    const go = (view, rid) => `_closeConfirmAction();navigate('${view}','${escJsAttr(rid)}')`;
    const a = (label, onclick) => `<a href="#" onclick="${onclick};return false" style="color:var(--primary)">${esc(label)}</a>`;
    const ingLines = refs.ingredients.slice(0, 8).map(i => `• ${a(i.name || i.uid || flMsg('ui.col.ingredient', null, "Ingredient"), go('ingredient-detail', i.id))}`);
    if (refs.ingredients.length > 8) ingLines.push('• ' + flMsg('ui.sup.and_more', { n: refs.ingredients.length - 8 }, "…and {{n}} more"));
    const lotLines = refs.lots.slice(0, 8).map(({ lot, ing }) => `• ${a(`${lot.lotNumber || lot.uid}${ing ? ' · ' + (ing.name || ing.uid) : ''}`, ing ? go('ingredient-detail', ing.id) : '')}`);
    if (refs.lots.length > 8) lotLines.push('• ' + flMsg('ui.sup.and_more', { n: refs.lots.length - 8 }, "…and {{n}} more"));
    const parts = [];
    if (ingLines.length) parts.push(flMsg('ui.sup.in_use_ing', { n: refs.ingredients.length }, "<strong>{{n}} ingredient(s)</strong> (as supplier or approved source):") + '\n' + ingLines.join('\n'));
    if (lotLines.length) parts.push(flMsg('ui.sup.in_use_lots', { n: refs.lots.length }, "<strong>{{n}} lot(s)</strong>:") + '\n' + lotLines.join('\n'));
    const hasOthers = (db.suppliers || []).some(x => x && x.id !== id && !x._trashed);
    confirmDataAction({
      title: flMsg('ui.sup.in_use_title', null, "Supplier in use"),
      message: flMsg('ui.sup.in_use_msg_pre', { name: esc(s.name) }, '"{{name}}" can’t be deleted while it’s in use.') + '\n\n' + parts.join('\n\n') + '\n\n' + (hasOthers ? flMsg('ui.sup.in_use_merge_hint', null, "<strong>Merge into another supplier</strong> re-points all of them to the one you pick and moves this one to Trash.") : flMsg('ui.sup.in_use_reassign_hint', null, "Reassign them, then delete it.")),
      confirmLabel: hasOthers ? flMsg('ui.sup.merge_another', null, "Merge into another supplier…") : flMsg('ui.sup.ok_btn', null, "OK"),
      danger: false,
      onConfirm: () => { if (hasOthers && typeof openSupplierMergeThisIntoModal === 'function') setTimeout(() => openSupplierMergeThisIntoModal(id), 0); },
    });
    return;
  }
  // Unused by live records; records in Trash may still name it (35v).
  const tr = _supTrashRefs(s);
  const trN = tr.ingredients + tr.lots;
  const trashNote = trN
    ? ' ' + flMsg('ui.sup.trash_refs', { items: [tr.ingredients ? flMsg('ui.sup.ref_ing', { n: tr.ingredients }, "{{n}} ingredient(s)") : '', tr.lots ? flMsg('ui.sup.ref_lot', { n: tr.lots }, "{{n}} lot(s)") : ''].filter(Boolean).join(' ' + flMsg('ui.fb.win_join_and', null, "and") + ' ') }, "{{items}} in Trash still name it: restored, they will point at this supplier in Trash until you restore it too.")
    : '';
  const doIt = () => { deleteSupplier(id); toast(flMsg('ui.sup.moved_to_trash', null, "Supplier moved to Trash.")); navigate('suppliers'); };
  if (typeof confirmDataAction === 'function') confirmDataAction({ title: flMsg('ui.sup.delete_title', { name: esc(s.name) }, 'Delete "{{name}}"?'), message: flMsg('ui.sup.delete_msg', { live: trN ? flMsg('ui.sup.live_prefix', null, "live") + ' ' : '' }, "It isn’t used by any {{live}}ingredient or lot.") + trashNote + ' ' + flMsg('ui.sup.delete_recover', null, "You can recover this in Trash."), confirmLabel: flMsg('ui.sup.action_delete', null, "Delete"), danger: true, onConfirm: doIt });
  else doIt();
}

// ---- detail tables: sortable via the shared sort engine ----------------------
// Two pseudo-views ('supplier-sources', 'supplier-lots') so thSort headers,
// multi-key shift-click, the per-user persisted sort and the Sort panel all
// behave like the inventory lists. Empties sort last in both directions.
let _supDetailId = null;
if (typeof _SORT_RENDER_MAP !== 'undefined') {
  _SORT_RENDER_MAP['supplier-sources'] = () => { if (_supDetailId) renderSupplierDetail(_supDetailId); };
  _SORT_RENDER_MAP['supplier-lots'] = () => { if (_supDetailId) renderSupplierDetail(_supDetailId); };
}
if (typeof DEFAULT_SORT !== 'undefined') {
  DEFAULT_SORT['supplier-sources'] = { col: 'ingredient', dir: 'asc' };
  DEFAULT_SORT['supplier-lots'] = { col: 'received', dir: 'desc' };
}
const _SUP_SRC_STATUS_RANK = { qualified: 0, trial: 1, disqualified: 2 };
const _SUP_LOT_STATUS_RANK = { active: 0, expiring: 1, expired: 2, depleted: 3 };
function _supSortRows(view, rows, valueOf) {
  const keys = (typeof getSortState === 'function') ? getSortState(view) : [];
  if (!keys.length) return rows;
  const isEmpty = v => v == null || v === '' || (typeof v === 'number' && !isFinite(v));
  return rows.slice().sort((a, b) => {
    for (const { col, dir } of keys) {
      const va = valueOf(a, col), vb = valueOf(b, col);
      const ea = isEmpty(va), eb = isEmpty(vb);
      if (ea !== eb) return ea ? 1 : -1;
      if (ea && eb) continue;
      const c = (typeof va === 'number' && typeof vb === 'number') ? va - vb : String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' });
      if (c) return c * (dir === 'desc' ? -1 : 1);
    }
    return 0;
  });
}
function _supTh(view, col, label, right) { return (typeof thSort === 'function') ? thSort(view, col, label, right ? 'text-align:right' : '') : `<th>${label}</th>`; }

// Cover (logo) changed from the Attachments card → repaint the open supplier
// page so the header logo + hint update in place, keeping the scroll position.
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('fl-cover-changed', (e) => {
    const d = e && e.detail;
    if (!d || d.entityType !== 'supplier' || !_supDetailId || d.entityId !== _supDetailId) return;
    const content = document.getElementById('content');
    const top = content ? content.scrollTop : 0;
    renderSupplierDetail(_supDetailId);
    if (content) requestAnimationFrame(() => { content.scrollTop = top; });
  });
}
function renderSupplierDetail(id) {
  _supDetailId = id;
  const s = supplierById(id);
  if (!s) { navigate('suppliers'); return; }
  if (typeof _inventoryFeatureOn === 'function' && !_inventoryFeatureOn()) { navigate('suppliers'); return; }
  try { ensureSupplierEntities(); } catch (_) {}
  const refs = _supRefs(s);
  document.getElementById('page-title').innerHTML = esc(s.name || flMsg('ui.sup.unnamed', null, "(unnamed supplier)"));
  document.getElementById('topbar-actions').innerHTML = `
    ${typeof openReportModal === 'function' ? `<button class="btn btn-secondary btn-sm" onclick="openReportModal('suprecall','${s.id}')" title="${flMsg('ui.sup.detail_report_title', null, "Recall / trace report (PDF): every lot from this supplier, and the batches, goods, shipments and samples reached.")}"><img class="print-icon" src="icns-svg/actions/report.svg?v=2a4ccf44a0" alt=""> ${flMsg('ui.sup.detail_report', null, "Report")}</button>` : ''}
    <button class="btn btn-secondary btn-sm" data-of="always" onclick="openSupplierMergeIntoModal('${s.id}')" title="${flMsg('ui.sup.detail_merge_into_title', null, "Fold duplicate supplier records into this one — this record survives")}">${(typeof ICON !== 'undefined' && ICON.dup) || ''} ${flMsg('ui.sup.action_merge_others', null, "Merge others into this…")}</button>
    <button class="btn btn-secondary btn-sm" data-of="always" onclick="openSupplierMergeThisIntoModal('${s.id}')" title="${flMsg('ui.sup.detail_merge_this_title', null, "This record is the duplicate — fold it into another supplier, which survives")}">${(typeof ICON !== 'undefined' && ICON.dup) || ''} ${flMsg('ui.sup.action_merge_this', null, "Merge this into…")}</button>
    <!-- Edit is this library page's main action, blue and last like the lab pages' next step (Jun, 19 Oct). -->
    <button class="btn btn-primary btn-sm" title="${flMsg('ui.sup.detail_edit_title', null, "Edit this record")}" onclick="openSupplierModal('${s.id}')">${(typeof ICON !== 'undefined' && ICON.edit) || ''} ${flMsg('ui.sup.action_edit', null, "Edit")}</button>
    <button class="btn btn-danger btn-sm" data-of="always" onclick="confirmDeleteSupplier('${s.id}')"><span class="fl-cross" aria-hidden="true"></span> ${flMsg('ui.sup.action_delete', null, "Delete")}</button>`;
  const field = (label, val, mono) => `<div class="detail-field"><div class="label">${label}</div><div class="value"${mono ? ' style="font-family:monospace"' : ''}>${val}</div></div>`;
  const orDash = v => v ? esc(v) : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
  const site = s.website ? `<a href="${esc(/^https?:\/\//i.test(s.website) ? s.website : 'https://' + s.website)}" target="_blank" rel="noopener" style="color:var(--primary)">${esc(s.website)}</a>` : orDash('');
  const ccy = (typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD';
  const statusBadge = (st) => (typeof _srcStatusBadge === 'function') ? _srcStatusBadge(st) : esc(st || 'qualified');
  const srcItems = refs.sources.map(x => ({ ...x, kind: 'source' }))
    .concat(refs.ingredients.filter(ing => !refs.sources.some(x => x.ing.id === ing.id)).map(ing => ({ ing, src: null, role: 'legacy', kind: 'legacy' })));
  const srcVal = (x, col) => {
    switch (col) {
      case 'ingredient': return x.ing.name || x.ing.uid || '';
      case 'role': return x.role === 'both' ? flMsg('ui.sup.role_both', null, "Supplier + manufacturer") : x.role === 'supplier' || x.role === 'legacy' ? flMsg('ui.col.supplier', null, "Supplier") : flMsg('ui.col.manufacturer', null, "Manufacturer");
      case 'partNo': return x.src ? (x.src.partNo || '') : (x.ing.catalog || '');
      case 'grade': return x.src ? (x.src.grade || '') : (x.ing.grade || '');
      case 'status': return _SUP_SRC_STATUS_RANK[x.src ? (x.src.status || 'qualified') : 'qualified'] ?? 9;
      case 'primary': return x.src ? (x.src.primary ? 0 : 1) : 0;
      default: return '';
    }
  };
  const srcSorted = _supSortRows('supplier-sources', srcItems, srcVal);
  // One row per approved SOURCE, so an ingredient approved from this supplier
  // twice (e.g. after a merge) appears twice — say so, or it reads as two records.
  const srcPerIng = {};
  srcItems.forEach(x => { srcPerIng[x.ing.id] = (srcPerIng[x.ing.id] || 0) + 1; });
  const multiNote = (ing) => srcPerIng[ing.id] > 1 ? ` <span style="font-size:11px;color:var(--text-muted);font-weight:400" title="${flMsg('ui.sup.multi_src_title', { n: srcPerIng[ing.id] }, "This ingredient has {{n}} approved-source rows naming this supplier — one record, several sources. Tidy them on the ingredient's Inventory tab.")}">${flMsg('ui.sup.one_of_sources', { n: srcPerIng[ing.id] }, "· one of {{n}} sources")}</span>` : '';
  // data-row-id: Back from an ingredient flashes the row you left from (router auto-capture, 12-04).
  const srcRowFor = ({ ing, src, role }, i) => `<tr data-row-id="${esc('src-' + (src.id || ing.id + '-' + i))}">
      <td><a style="color:var(--primary);cursor:pointer" onclick="navigate('ingredient-detail',${idParams(ing.id, 'inventory')})">${esc(ing.name || ing.uid)}</a>${multiNote(ing)}</td>
      <td style="color:var(--text-muted);font-size:12px">${role === 'both' ? flMsg('ui.sup.role_both', null, "Supplier + manufacturer") : role === 'supplier' ? flMsg('ui.col.supplier', null, "Supplier") + (src.manufacturer ? ` <span style="color:var(--dk-faint, #94a3b8)">${flMsg('ui.sup.mfr_note', { name: esc(src.manufacturer) }, "(mfr: {{name}})")}</span>` : '') : flMsg('ui.col.manufacturer', null, "Manufacturer") + (src.supplier ? ` <span style="color:var(--dk-faint, #94a3b8)">${flMsg('ui.sup.via_note', { name: esc(src.supplier) }, "(via {{name}})")}</span>` : '')}</td>
      <td style="font-family:monospace;font-size:12px;color:var(--text-muted)">${orDash(src.partNo)}</td>
      <td style="font-size:12px;color:var(--text-muted)">${orDash(src.grade)}</td>
      <td>${statusBadge(src.status)}</td>
      <td>${src.primary ? '<span style="font-size:11px;font-weight:600;color:var(--dk-amber-fg, #b45309)">' + flMsg('ui.sup.primary', null, "★ Primary") + '</span>' : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'}</td>
    </tr>`;
  // Ingredients that only name this supplier in their Supplier field: Qualified · Primary, as the ingredient's own
  // Approved sources shows it (ingSourcesForDisplay, 8 Dec). Was "no approved-source row yet" (dogfood 15 Dec).
  const legacyRowFor = ({ ing }) => `<tr data-row-id="${esc('ing-' + ing.id)}">
      <td><a style="color:var(--primary);cursor:pointer" onclick="navigate('ingredient-detail',${idParams(ing.id, 'inventory')})">${esc(ing.name || ing.uid)}</a></td>
      <td style="color:var(--text-muted);font-size:12px">${flMsg('ui.col.supplier', null, "Supplier")}</td>
      <td style="font-family:monospace;font-size:12px;color:var(--text-muted)">${orDash(ing.catalog)}</td>
      <td style="font-size:12px;color:var(--text-muted)">${orDash(ing.grade)}</td>
      <td>${statusBadge('qualified')}</td>
      <td><span style="font-size:11px;font-weight:600;color:var(--dk-amber-fg, #b45309)">${flMsg('ui.sup.primary', null, "★ Primary")}</span></td>
    </tr>`;
  // Source rows and legacy-field rows interleave in the single sorted order.
  const srcRowsInOrder = srcSorted.map((x, i) => x.kind === 'source' ? srcRowFor(x, i) : legacyRowFor(x)).join('');
  const lotStatusKey = (lot) => { const st = (typeof lotStatus === 'function') ? lotStatus(lot, Date.now()) : {}; return st.depleted ? 'depleted' : st.expired ? 'expired' : st.expiringSoon ? 'expiring' : 'active'; };
  const lotVal = (x, col) => {
    switch (col) {
      case 'ingredient': return x.ing ? (x.ing.name || x.ing.uid || '') : '';
      case 'lotNumber': return x.lot.lotNumber || x.lot.uid || '';
      case 'received': return x.lot.receivedDate || '';
      case 'remaining': { const v = parseFloat(x.lot.qtyRemaining); return isFinite(v) ? v : null; }
      case 'unitCost': { const v = parseFloat(x.lot.unitCost); return isFinite(v) ? v : null; }
      case 'status': return _SUP_LOT_STATUS_RANK[lotStatusKey(x.lot)];
      default: return '';
    }
  };
  const lotsSorted = _supSortRows('supplier-lots', refs.lots, lotVal);
  let onHandValue = 0, anyValue = false;
  const lotRows = lotsSorted.map(({ lot, ing }) => {
    const rem = parseFloat(lot.qtyRemaining), rcv = parseFloat(lot.qtyReceived), cost = parseFloat(lot.unitCost);
    const v = rem > 0 && typeof _lotValueInDisplayCcy === 'function' ? _lotValueInDisplayCcy(lot, ccy) : null;   // as the list (33f); 0267 inside
    if (v != null && isFinite(v)) { onHandValue += v; anyValue = true; }
    const st = (typeof lotStatus === 'function') ? lotStatus(lot, Date.now()) : {};
    const stTxt = st.depleted ? '<span style="color:var(--dk-faint, #94a3b8)">' + flMsg('ui.sup.st_depleted', null, "depleted") + '</span>' : st.expired ? '<span style="color:var(--dk-red-fg, #b91c1c);font-weight:600">' + flMsg('ui.sup.st_expired', null, "expired") + '</span>' : st.expiringSoon ? `<span style="color:var(--dk-amber-fg, #b45309);font-weight:600">${flMsg('ui.sup.st_days_left', { n: st.daysToExpiry }, "{{n}}d left")}</span>` : '<span style="color:var(--dk-green-fg, #15803d)">' + flMsg('ui.sup.st_active', null, "active") + '</span>';
    return `<tr data-row-id="${esc('lot-' + (lot.id || lot.uid || ''))}">
      <td>${ing ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('ingredient-detail',${idParams(ing.id, 'inventory')})">${esc(ing.name || ing.uid)}</a>` : flMissingRefHtml('ingredient', lot.ingredientId, '<span style="color:var(--text-muted)">' + flMsg('ui.sup.deleted_ingredient', null, "(deleted ingredient)") + '</span>')}</td>
      <td style="font-family:monospace;font-size:12px">${esc(lot.lotNumber || lot.uid || '')}</td>
      <td style="font-size:12px;color:var(--text-muted)">${esc(flLocalDay(lot.receivedDate) || '—')}</td>
      <td style="text-align:right;font-variant-numeric:tabular-nums">${isFinite(rem) ? esc((+rem.toFixed(3)).toString()) : '—'}${isFinite(rcv) ? ` <span style="color:var(--dk-faint, #94a3b8)">/ ${esc((+rcv.toFixed(3)).toString())}</span>` : ''} ${esc(lot.unit || '')}</td>
      <td class="fl-cost" style="text-align:right;font-variant-numeric:tabular-nums">${isFinite(cost) ? (typeof formatMoney === 'function' ? esc(formatMoney(cost, lot.unitCostCcy || ccy)) : cost) + '<span style="color:var(--dk-faint, #94a3b8)">/' + esc(lot.unit || '') + '</span>' : '—'}</td>
      <td>${stTxt}</td>
    </tr>`;
  }).join('');
  const emptyRow = (n, msg) => `<tr><td colspan="${n}" style="text-align:center;color:var(--text-muted);padding:14px">${msg}</td></tr>`;
  document.getElementById('content').innerHTML = `
    ${typeof flTalkBarHtml === 'function' ? flTalkBarHtml('supplier', s) : ''}
    <div class="card" style="margin-bottom:16px"><div class="card-body">
      <div style="display:flex;align-items:center;gap:14px;margin-bottom:10px">
        ${supplierLogoHtml(s, 56)}
        <div style="min-width:0">
          <h3 class="ing-section-h" style="margin:0">${flMsg('ui.col.supplier', null, "Supplier")}</h3>
          ${s.coverThumb ? '' : `<div style="font-size:11.5px;color:var(--text-muted);margin-top:2px">${flMsg('ui.sup.no_logo_pre', null, "No logo yet — upload an image under")} <a href="#" onclick="document.getElementById('attach-list-${escJsAttr(s.id)}')?.scrollIntoView({behavior:'smooth',block:'center'});return false" style="color:var(--primary)">${flMsg('ui.sup.no_logo_link', null, "Attachments")}</a> ${flMsg('ui.sup.no_logo_suf', null, "and mark it ☆ Logo.")}</div>`}
        </div>
      </div>
      <div class="detail-grid" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px 20px">
        ${field(flMsg('ui.col.id', null, "ID"), s.uid ? `<code style="font-size:12px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:4px;padding:2px 6px">${esc(s.uid)}</code>` : '—')}
        ${field(flMsg('ui.col.kind', null, "Kind"), _supKindBadge(s.kind))}
        ${field(flMsg('ui.sup.field_website', null, "Website"), site)}
        ${field(flMsg('ui.col.contact', null, "Contact"), orDash(s.contact))}
        ${field(flMsg('ui.sup.field_email', null, "Email"), s.email ? `<a href="mailto:${esc(s.email)}" style="color:var(--primary)">${esc(s.email)}</a>` : orDash(''))}
        ${field(flMsg('ui.sup.field_phone', null, "Phone"), orDash(s.phone))}
        ${field(flMsg('ui.col.country', null, "Country"), orDash(s.country))}
        <div class="detail-field" style="grid-column:1 / -1"><div class="label">${flMsg('ui.sup.field_address', null, "Address")}</div><div class="value" style="white-space:pre-line;line-height:1.5">${s.address ? esc(s.address) : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'}${_supMapsUrl(s) ? ` <a href="${esc(_supMapsUrl(s))}" target="_blank" rel="noopener" title="${flMsg('ui.sup.maps_title', null, "Open this address in Google Maps (new tab)")}" style="display:inline-block;margin-left:8px;font-size:12px;color:var(--primary);white-space:nowrap">${flMsg('ui.sup.maps_link', null, "Open in Maps ↗")}</a>` : ''}</div></div>
        <div class="detail-field" style="grid-column:1 / -1"><div class="label">${flMsg('ui.col.notes', null, "Notes")}</div><div class="value" style="white-space:pre-line;line-height:1.5">${orDash(s.notes)}</div></div>
        ${field(flMsg('ui.sup.field_added', null, "Added"), s.createdAt ? esc(flLocalDay(s.createdAt)) : '—')}
        ${field(flMsg('ui.sup.field_last_updated', null, "Last updated"), s.updatedAt ? esc(flLocalDay(s.updatedAt)) : '—')}
      </div>
    </div></div>
    <div class="card" style="margin-bottom:16px">
      <div class="card-header"><h2>${flMsg('ui.sup.approved_for', { n: refs.ingredients.length }, "Approved for {{n}} ingredient(s)")}</h2></div>
      <div class="card-body" style="padding:0"><div class="table-wrap"><table>
        <thead><tr>${_supTh('supplier-sources', 'ingredient', flMsg('ui.col.ingredient', null, "Ingredient"))}${_supTh('supplier-sources', 'role', flMsg('ui.col.role', null, "Role"))}${_supTh('supplier-sources', 'partNo', flMsg('ui.sup.col_part_no', null, "Part #"))}${_supTh('supplier-sources', 'grade', flMsg('ui.col.grade', null, "Grade"))}${_supTh('supplier-sources', 'status', flMsg('ui.col.status', null, "Status"))}${_supTh('supplier-sources', 'primary', flMsg('ui.sup.col_primary', null, "Primary"))}</tr></thead>
        <tbody>${srcRowsInOrder || emptyRow(6, flMsg('ui.sup.src_none', null, "No ingredient names this supplier yet. Add it as an approved source on an ingredient’s Inventory tab."))}</tbody>
      </table></div></div>
    </div>
    <div class="card">
      <div class="card-header"><h2>${flMsg('ui.sup.lots_received', null, "Lots received")} <span style="font-weight:400;color:var(--text-muted);font-size:13px">· ${refs.lots.length}${anyValue ? ` · ${esc(typeof formatMoney === 'function' ? formatMoney(onHandValue, ccy) : onHandValue.toFixed(2))} ${flMsg('ui.sup.on_hand_at_paid_cost', null, "on hand at paid cost")}` : ''}</span></h2></div>
      <div class="card-body" style="padding:0"><div class="table-wrap"><table>
        <thead><tr>${_supTh('supplier-lots', 'ingredient', flMsg('ui.col.ingredient', null, "Ingredient"))}${_supTh('supplier-lots', 'lotNumber', flMsg('ui.sup.col_lot_no', null, "Lot #"))}${_supTh('supplier-lots', 'received', flMsg('ui.sup.col_received', null, "Received"))}${_supTh('supplier-lots', 'remaining', flMsg('ui.sup.col_remaining_received', null, "Remaining / received"), true)}${_supTh('supplier-lots', 'unitCost', flMsg('ui.sup.col_unit_cost', null, "Unit cost"), true).replace('<th ', '<th class="fl-cost" ')}${_supTh('supplier-lots', 'status', flMsg('ui.col.status', null, "Status"))}</tr></thead>
        <tbody>${lotRows || emptyRow(6, flMsg('ui.sup.empty_lots', null, "No lots received from this supplier yet."))}</tbody>
      </table></div></div>
    </div>
    ${typeof attachSectionHtml === 'function' ? attachSectionHtml('supplier', s.id) : ''}
    ${typeof flHistoryPanelHtml === 'function' ? flHistoryPanelHtml('supplier', s.id, { card: true }) : ''}`;
  // Quality agreements, certificates, audit reports, price lists — the generic
  // record attachments (js/attachments.js): stored on the supplier row, so they
  // sync with it and show up in the Documents library.
  if (typeof attachRenderInto === 'function') {
    requestAnimationFrame(() => { attachRenderInto(`attach-list-${s.id}`, 'supplier', s.id); });
  }
}


// ============================================================
// SUPPLIER-SCOPED RECALL / TRACE (traceability Phase 2c)
// ------------------------------------------------------------
// Start from a SUPPLIER (or manufacturer — _supRefs matches lots via the
// approved source's manufacturer too, since a real recall names the maker):
//   supplier → every lot received from it → the batches / mini-prep samples
//   that consumed those lots → the finished goods, shipments, sub-batches and
//   samples downstream. The output-side mirror of the per-batch fgrecall
//   report, aggregated over one vendor. Rides the report engine
//   (js/report-engine.js): deterministic facts, PDF via the report modal.
// ============================================================
if (typeof registerReportSpec === 'function') registerReportSpec('suprecall', {
  title: flMsg('ui.sup.rpt_title', null, "Supplier Recall / Trace Report"),
  find: id => supplierById(id),
  name: s => s.name || s.uid || flMsg('ui.col.supplier', null, "Supplier"),
  gather: sup => {
    const refs = _supRefs(sup);
    const nowMs = Date.now();
    const moves = db.stockMovements || [];
    const batchMap = new Map();     // batchId → { batch, f, lots:[{lot, ing, qty}], shipments, samples, children }
    const sampleDirect = [];        // mini-prep samples that drew straight from a lot
    const lotRows = refs.lots.map(({ lot, ing }) => {
      const st = (typeof lotStatus === 'function') ? lotStatus(lot, nowMs) : {};
      const src = (ing && typeof resolveLotSource === 'function') ? resolveLotSource(lot, ing) : null;
      const consumers = (typeof consumersOfLot === 'function') ? consumersOfLot(moves, lot.id) : [];
      let consumed = 0, nBatches = 0;
      consumers.forEach(c => {
        if (c.kind === 'disposed') return;          // written off, not consumed
        consumed += c.qty || 0;
        if (c.kind === 'batch' && c.id) {
          nBatches++;
          const b = (db.batches || []).find(x => x.id === c.id) || null;
          if (!batchMap.has(c.id)) {
            const f = b ? ((db.formulations || []).find(x => x.id === b.formulationId) || null) : null;
            const ledger = (b && typeof _batchLedger === 'function') ? _batchLedger(b) : [];
            batchMap.set(c.id, { id: c.id, batch: b, f, lots: [],
              shipments: ledger.filter(e => e.kind === 'shipment'),
              samples: b ? (db.samples || []).filter(sm => sm.batchId === b.id && !sm._trashed && !sm.deletedAt) : [],
              children: b ? (db.batches || []).filter(x => (x.parentBatchId === b.id || (typeof flBlendTook === 'function' && flBlendTook(x, b.id))) && !x._trashed && !x.deletedAt) : [] });
          }
          batchMap.get(c.id).lots.push({ lot, ing, qty: c.qty });
        } else if (c.kind === 'sample' && c.id) {
          sampleDirect.push({ sample: (db.samples || []).find(x => x.id === c.id) || null, id: c.id, lot, ing, qty: c.qty });
        }
      });
      return { lot, ing, src, st, consumed, nBatches, remaining: parseFloat(lot.qtyRemaining), flagged: ['hold', 'quarantine', 'rejected'].includes(lot.status) };
    });
    // A batch made from one of those (a rework, a let-down) carries the same material and may be what shipped (30 Nov
    // complaint drill: HEC-8821 went into BATCH-0187, its rework BATCH-0187-A went to Metro Coatings, and this report
    // said 0 shipments). Any depth, each once.
    for (let q = [...batchMap.values()].map(x => x.batch).filter(Boolean), n = 0; q.length && n < 10; n++) {
      const next = [];
      q.forEach(p => (db.batches || []).filter(x => (x.parentBatchId === p.id || (x.actualComposition || []).some(c => c && c.fromBatchId === p.id && c.formulationId) || (typeof flBlendTook === 'function' && flBlendTook(x, p.id))) && !x._trashed && !x.deletedAt && !batchMap.has(x.id)).forEach(x => {
        const f = (db.formulations || []).find(y => y.id === x.formulationId) || null;
        const ledger = (typeof _batchLedger === 'function') ? _batchLedger(x) : [];
        batchMap.set(x.id, { id: x.id, batch: x, f, lots: [], via: p,
          shipments: ledger.filter(e => e.kind === 'shipment'),
          samples: (db.samples || []).filter(sm => sm.batchId === x.id && !sm._trashed && !sm.deletedAt),
          children: (db.batches || []).filter(y => (y.parentBatchId === x.id || (typeof flBlendTook === 'function' && flBlendTook(y, x.id))) && !y._trashed && !y.deletedAt) });
        next.push(x);
      }));
      q = next;
    }
    const batches = [...batchMap.values()].sort((a, b) => String((b.batch || {}).preparedDate || '').localeCompare(String((a.batch || {}).preparedDate || '')));
    const products = [];
    batches.forEach(x => { if (x.f && !products.some(p => p.id === x.f.id)) products.push(x.f); });
    const shipments = []; batches.forEach(x => x.shipments.forEach(e => shipments.push({ ...e, batch: x.batch })));
    const samples = []; batches.forEach(x => x.samples.forEach(sm => samples.push({ sample: sm, via: x.batch ? (x.batch.uid || x.batch.id) : x.id })));
    const children = []; batches.forEach(x => x.children.forEach(c => children.push({ child: c, via: x.batch ? (x.batch.uid || x.batch.id) : x.id })));
    const onHand = lotRows.filter(r => r.remaining > 0);
    const held = lotRows.filter(r => r.flagged);
    const shippedQty = shipments.reduce((s, e) => s + Math.abs(parseFloat(e.delta) || 0), 0);
    return { sup, refs, lotRows, batches, products, shipments, samples, children, sampleDirect, onHand, held, shippedQty,
      nLots: lotRows.length, nOnHand: onHand.length, nBatches: batches.length, nProducts: products.length, nShip: shipments.length,
      nSamples: samples.length + sampleDirect.length, nHeld: held.length, nSources: refs.sources.length };
  },
  aiContext: f => {
    const s = f.sup;
    return [
      `Report type: Supplier-scoped recall / trace — everything made from material received from one supplier or manufacturer.`,
      `Supplier: ${s.name} (${s.uid || '—'}; ${_supKindLabel(s.kind)}${s.country ? '; ' + s.country : ''}).`,
      `Scope: ${f.nLots} lot(s) received (${f.nOnHand} still on hand), consumed by ${f.nBatches} batch(es) across ${f.nProducts} product(s); ${f.nShip} shipment(s), ${f.nSamples} sample(s), ${f.children.length} sub-batch(es) downstream.`,
      f.nHeld ? `RECALL SIGNAL: ${f.nHeld} lot(s) from this supplier are on hold / blocked — ${f.held.map(r => (r.lot.lotNumber || r.lot.uid)).join(', ')}.` : '',
      f.nSources ? `Approved for ${f.refs.ingredients.length} ingredient(s); source statuses: ${f.refs.sources.map(x => `${x.ing.name}: ${x.src.status || 'qualified'}`).join('; ')}.` : '',
      f.shipments.length ? `Shipment notes: ${f.shipments.map(e => e.note).filter(Boolean).join('; ') || '—'}.` : '',
    ].filter(Boolean).join('\n');
  },
  sections: (f, detail) => {
    const s = f.sup, out = [];
    // Its cells are escaped here (and some carry a pill or a line break), so the table prints them as markup: through
    // plain _rTable they were escaped twice and the Status column printed "<span class="pill bad">ON HOLD</span>" (30 Nov).
    const T = (cols, rows) => _rTable(cols.map(c => Object.assign({ html: true }, c)), rows.map(r => {
      const o = {}; Object.keys(r).forEach(k => { o[k] = r[k] == null || r[k] === '' ? '—' : (typeof r[k] === 'string' ? r[k] : String(r[k])); }); return o; }));
    const fx = [
      [flMsg('ui.col.supplier', null, "Supplier"), s.name + (s.uid ? ' (' + s.uid + ')' : '')],
      [flMsg('ui.col.kind', null, "Kind"), _supKindLabel(s.kind)],
      [flMsg('ui.col.country', null, "Country"), s.country || '—'],
      [flMsg('ui.col.contact', null, "Contact"), [s.contact, s.email, s.phone].filter(Boolean).join(' · ') || '—'],
      [flMsg('ui.sup.rpt_approved_for', null, "Approved for"), f.refs.ingredients.length ? flMsg('ui.sup.rpt_ing_count', { n: f.refs.ingredients.length }, "{{n}} ingredient(s)") : ''],   // _rFacts leaves out what is unset (no "0 ingredients", "Country —")
    ];
    const heldBanner = f.nHeld ? `<div style="border:1px solid var(--dk-red-line, #fca5a5);background:var(--dk-red-bg, #fef2f2);border-radius:8px;padding:11px 13px;margin:0 0 12px;font-size:13px;color:var(--dk-red-fg, #991b1b);line-height:1.5"><strong>${flMsg('ui.sup.rpt_recall_signal', null, "⚠ Recall signal:")}</strong> ${flMsg('ui.sup.rpt_held_banner', { n: f.nHeld, lots: f.held.map(r => _rEsc(r.lot.lotNumber || r.lot.uid)).join(', ') }, "{{n}} lot(s) from this supplier are on hold or blocked: {{lots}}. Every batch below that consumed them is implicated.")}</div>` : '';
    out.push({ title: flMsg('ui.sup.rpt_scope_title', null, "Recall scope"), html:
      `${heldBanner}<div class="kpis">${_rKpi(flMsg('ui.sup.rpt_lots_received', null, "Lots received"), f.nLots)}${_rKpi(flMsg('ui.sup.rpt_lots_on_hand', null, "Lots on hand"), f.nOnHand)}${_rKpi(flMsg('ui.sup.rpt_batches_affected', null, "Batches affected"), f.nBatches)}${_rKpi(flMsg('ui.sup.rpt_kpi_products', null, "Products"), f.nProducts)}${_rKpi(flMsg('ui.page.shipments', null, "Shipments"), f.nShip)}${_rKpi(flMsg('ui.col.samples', null, "Samples"), f.nSamples)}</div>
      ${_rFacts(fx)}
      <p style="font-size:12.5px;color:var(--dk-text-2, #334155);margin-top:8px">${flMsg('ui.sup.rpt_summary_pre', null, "Material from")} <strong>${_rEsc(s.name)}</strong> ${flMsg('ui.sup.rpt_summary_body', { nLots: f.nLots, onHandNote: f.nOnHand ? flMsg('ui.sup.rpt_still_on_hand', { n: f.nOnHand }, "({{n}} still on hand)") : '', nBatches: f.nBatches, nProducts: f.nProducts, nShip: f.nShip, nSamples: f.nSamples }, "was received as {{nLots}} lot(s){{onHandNote}} and consumed by {{nBatches}} batch(es) of {{nProducts}} product(s); {{nShip}} shipment(s) and {{nSamples}} sample(s) sit downstream. Lots are matched by supplier <em>and</em> manufacturer, so a maker's recall reaches lots bought through a distributor.")}</p>` });
    if (detail === 'low') return out;

    // Lots received from this supplier
    const statusLabel = { hold: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.suppliers.ui.object.5f0ec0b237", { defaultValue: "ON HOLD" }) : ('ON HOLD')), quarantine: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.suppliers.ui.object.054c9631f8", { defaultValue: "QUARANTINED" }) : ('QUARANTINED')), rejected: 'REJECTED' };
    const lotTable = f.lotRows.slice().sort((a, b) => String(b.lot.receivedDate || '').localeCompare(String(a.lot.receivedDate || ''))).map(r => ({
      ingredient: _rEsc(r.ing ? (r.ing.name || r.ing.uid) : flMsg('ui.sup.rpt_unknown', null, "(unknown)")),
      lot: _rEsc(r.lot.lotNumber || r.lot.uid || '—'),
      via: _rEsc(r.src ? ((typeof sourceLabel === 'function' ? sourceLabel(r.src) : r.src.supplier) || '—') : (r.lot.supplier || '—')),
      received: _rDate(r.lot.receivedDate),
      remaining: _rAmt(r.remaining) + ' ' + _rEsc(r.lot.unit || ''),
      consumed: _rAmt(r.consumed) + ' ' + _rEsc(r.lot.unit || '') + (r.nBatches ? ` (${r.nBatches} batch${r.nBatches === 1 ? '' : 'es'})` : ''),
      status: r.flagged ? `<span class="pill bad">${statusLabel[r.lot.status] || _rEsc(r.lot.status)}</span>${r.lot.holdReason ? ' <span style="color:var(--dk-red-fg, #991b1b);font-size:11px">' + _rEsc(r.lot.holdReason) + '</span>' : ''}` : (r.lot.status === 'disposed' ? flMsg('ui.sup.st_disposed', null, "Disposed") : r.st.depleted ? flMsg('ui.sup.rpt_depleted', null, "Depleted") : r.st.expired ? flMsg('ui.sup.rpt_expired', null, "Expired") : r.st.expiringSoon ? flMsg('ui.sup.rpt_expires_in', { n: r.st.daysToExpiry }, "Expires in {{n}} d") : flMsg('ui.sup.rpt_active', null, "Active")),
    }));
    out.push({ title: flMsg('ui.sup.rpt_lots_from_title', { n: lotTable.length }, "Lots received from this supplier ({{n}})") + (f.nHeld ? flMsg('ui.sup.rpt_on_hold_suffix', { n: f.nHeld }, ", {{n}} on hold") : ''), html: lotTable.length
      ? T([{ t: flMsg('ui.col.ingredient', null, "Ingredient"), i: 'ingredient' }, { t: flMsg('ui.col.lot', null, "Lot"), i: 'lot', nw: true }, { t: flMsg('ui.col.source', null, "Source"), i: 'via' }, { t: flMsg('ui.sup.col_received', null, "Received"), i: 'received', nw: true }, { t: flMsg('ui.sup.col_remaining', null, "Remaining"), i: 'remaining', num: true }, { t: flMsg('ui.sup.col_consumed', null, "Consumed"), i: 'consumed', num: true }, { t: flMsg('ui.col.status', null, "Status"), i: 'status' }], lotTable)
      : '<p class="muted">' + flMsg('ui.sup.rpt_no_lots', null, "No lots have been received from this supplier.") + '</p>' });

    // Batches that consumed them (the recall list)
    const batchRows = f.batches.map(x => ({
      batch: _rEsc(x.batch ? (x.batch.uid || x.batch.name || x.id) : flMsg('ui.sup.rpt_deleted', { id: x.id }, "{{id}} (deleted)")),
      product: _rEsc(x.f ? x.f.name : '—'),
      prepared: _rDate(x.batch ? x.batch.preparedDate : ''),
      status: _rEsc(x.batch ? (x.batch.status || '—') : '—'),
      lots: x.via ? flMsg('ui.sup.rpt_via_batch', { name: _rEsc(x.via.uid || flMsg('ui.sup.rpt_parent_batch', null, "its parent batch")) }, "via {{name}}") : x.lots.map(l => `${_rEsc(l.lot.lotNumber || l.lot.uid)} · ${_rAmt(l.qty)} ${_rEsc(l.lot.unit || '')}`).join('<br>'),
      downstream: [x.shipments.length ? flMsg('ui.sup.rpt_n_ship', { n: x.shipments.length }, "{{n}} shipment(s)") : '', x.samples.length ? flMsg('ui.sup.rpt_n_samples', { n: x.samples.length }, "{{n}} sample(s)") : '', x.children.length ? flMsg('ui.sup.rpt_n_sub_batches', { n: x.children.length }, "{{n}} sub-batch(es)") : ''].filter(Boolean).join(', ') || '—',
    }));
    out.push({ title: flMsg('ui.sup.rpt_batches_title', { n: batchRows.length }, "Batches made from this supplier's material ({{n}})"), html: batchRows.length
      ? T([{ t: flMsg('ui.col.batch', null, "Batch"), i: 'batch', nw: true }, { t: flMsg('ui.col.product', null, "Product"), i: 'product' }, { t: flMsg('ui.col.prepared', null, "Prepared"), i: 'prepared', nw: true }, { t: flMsg('ui.col.status', null, "Status"), i: 'status', nw: true }, { t: flMsg('ui.sup.rpt_lots_consumed', null, "Lots consumed"), i: 'lots' }, { t: flMsg('ui.sup.rpt_downstream', null, "Downstream"), i: 'downstream' }], batchRows)
      : '<p class="muted">' + flMsg('ui.sup.rpt_none_consumed', null, "None of this supplier's lots have been consumed by a batch yet.") + '</p>' });

    // Finished goods affected
    out.push({ title: flMsg('ui.sup.rpt_fg_title', { n: f.products.length }, "Finished goods affected ({{n}})"), html: f.products.length
      ? T([{ t: flMsg('ui.col.product', null, "Product"), i: 'name' }, { t: flMsg('ui.col.type', null, "Type"), i: 'type' }, { t: flMsg('ui.col.status', null, "Status"), i: 'status' }, { t: flMsg('ui.col.batches', null, "Batches"), i: 'n', num: true }],
        f.products.map(p => ({ name: _rEsc(p.name || '—'), type: _rEsc(p.type || '—'), status: _rEsc(p.status || '—'), n: f.batches.filter(x => x.f && x.f.id === p.id).length })))
      : '<p class="muted">' + flMsg('ui.sup.rpt_no_fg', null, "None — no finished-goods batch has consumed material from this supplier.") + '</p>' });

    // Shipments — the notification list
    const shipRows = f.shipments.slice().sort((a, b) => String(b.ts).localeCompare(String(a.ts))).map(e => ({
      date: _rDate(e.ts), batch: _rEsc(e.batch ? (e.batch.uid || e.batch.id) : '—'),
      qty: _rAmt(Math.abs(parseFloat(e.delta) || 0)) + ' ' + _rEsc(e.unit || (e.batch && e.batch.unit) || ''), note: _rEsc(e.note || '—'),
      client: _rEsc((typeof _rShipClient === 'function' ? _rShipClient(e) : e.customer) || '—'),
    }));
    out.push({ title: flMsg('ui.sup.rpt_shipped_title', { n: shipRows.length }, "Shipped / distributed ({{n}}): who to notify"), html: shipRows.length
      ? T([{ t: flMsg('ui.col.date', null, "Date"), i: 'date' }, { t: flMsg('ui.col.batch', null, "Batch"), i: 'batch' }, { t: flMsg('ui.col.quantity', null, "Quantity"), i: 'qty', num: true }, { t: flMsg('ui.col.client', null, "Client"), i: 'client' }, { t: flMsg('ui.sup.rpt_ref_note', null, "Reference / note"), i: 'note' }], shipRows)
      : '<p class="muted">' + flMsg('ui.sup.rpt_no_ship', null, "No shipments recorded from the affected batches.") + '</p>' });

    if (detail !== 'high') return out;

    // Samples (from affected batches + direct mini-prep draws)
    const sampleRows = f.samples.map(d => ({ uid: _rEsc(d.sample.uid || d.sample.id || ''), name: _rEsc(d.sample.name || '—'), via: _rEsc(flMsg('ui.sup.rpt_from_batch', { name: d.via }, "batch {{name}}")), status: _rEsc(d.sample.status || '—') }))
      .concat(f.sampleDirect.map(d => ({ uid: _rEsc(d.sample ? (d.sample.uid || d.sample.id) : flMsg('ui.sup.rpt_deleted', { id: d.id }, "{{id}} (deleted)")), name: _rEsc(d.sample ? (d.sample.name || '—') : '—'), via: _rEsc(flMsg('ui.sup.rpt_from_lot', { name: d.lot.lotNumber || d.lot.uid }, "lot {{name}}")), status: _rEsc(d.sample ? (d.sample.status || '—') : '—') })));
    if (sampleRows.length) out.push({ title: flMsg('ui.sup.rpt_samples_title', { n: sampleRows.length }, "Samples affected ({{n}})"), html: T([{ t: flMsg('ui.col.sample', null, "Sample"), i: 'uid' }, { t: flMsg('ui.col.name', null, "Name"), i: 'name' }, { t: flMsg('ui.sup.rpt_from_col', null, "From"), i: 'via' }, { t: flMsg('ui.col.status', null, "Status"), i: 'status' }], sampleRows) });
    if (f.children.length) out.push({ title: flMsg('ui.sup.rpt_sub_batches_title', { n: f.children.length }, "Sub-batches derived ({{n}})"), html: T([{ t: flMsg('ui.col.batch', null, "Batch"), i: 'uid' }, { t: flMsg('ui.sup.rpt_from_batch_col', null, "From batch"), i: 'via' }, { t: flMsg('ui.col.prepared', null, "Prepared"), i: 'date' }, { t: flMsg('ui.col.status', null, "Status"), i: 'status' }],
      f.children.map(c => ({ uid: _rEsc(c.child.uid || c.child.id || ''), via: _rEsc(c.via), date: _rDate(c.child.preparedDate), status: _rEsc(c.child.status || '—') }))) });
    // Approved-source standing (context for the decision)
    if (f.refs.sources.length) out.push({ title: flMsg('ui.sup.rpt_source_standing_title', { n: f.refs.sources.length }, "Approved-source standing ({{n}})"), html: T([{ t: flMsg('ui.col.ingredient', null, "Ingredient"), i: 'ing' }, { t: flMsg('ui.col.role', null, "Role"), i: 'role' }, { t: flMsg('ui.sup.col_part_no', null, "Part #"), i: 'part' }, { t: flMsg('ui.col.status', null, "Status"), i: 'status' }, { t: flMsg('ui.sup.col_primary', null, "Primary"), i: 'primary' }],
      f.refs.sources.map(x => ({ ing: _rEsc(x.ing.name || x.ing.uid), role: x.role === 'both' ? flMsg('ui.sup.role_both', null, "Supplier + manufacturer") : x.role === 'supplier' ? flMsg('ui.col.supplier', null, "Supplier") : flMsg('ui.col.manufacturer', null, "Manufacturer"), part: _rEsc(x.src.partNo || '—'), status: _rEsc(String(x.src.status || 'qualified').replace(/^\w/, c => c.toUpperCase())), primary: x.src.primary ? flMsg('ui.sup.yes', null, "Yes") : '—' }))) });
    return out;
  },
});
