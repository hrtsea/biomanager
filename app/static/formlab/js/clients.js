var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// js/clients.js — client records from the names typed on projects.
// ------------------------------------------------------------
// Team Phase 1 (docs/team/CLIENTS_DESIGN.md; Jun 2026-10-07: CL1 every tier,
// CL2 exact names join / near names only suggested). The Suppliers pattern:
//   - project.customer stays the name every screen, filter, report, AI and MCP
//     reads; project.clientId points at the record.
//   - Names equal after tidying (case, spacing, punctuation, a trailing Inc /
//     LLC / GmbH…: flNameKey) are one client. Near names are only suggested.
//   - A client made from a name gets an id derived from that name, so two
//     devices that both see "Acme" create the same record; any duplicate that
//     still appears (a re-created name, an offline race) is folded into the
//     oldest the next time the links are checked.
//   - Linking existing projects never changes the text they show; only an
//     explicit rename or merge rewrites it (and the project form uses the
//     client's spelling, saying so in its hint).
// Record CRUD lives in js/db.js (createClientRecord …); this file is the
// matching, the linking and merge / rename. Shared matching: js/name-match.js.
// ============================================================

function clientKey(name) { return flNameKey(name); }
function _clientsLive() { return (db.clients || []).filter(c => c && !c._trashed && !c.deletedAt); }
function clientById(id) { return id ? ((db.clients || []).find(c => c && c.id === id) || null) : null; }
// The live client a typed name means: same key, or a key it was known by (an old name after a
// rename, a merged duplicate's name).
function clientByName(name) {
  const k = clientKey(name);
  if (!k) return null;
  return _clientsLive().find(c => clientKey(c.name) === k) || _clientsLive().find(c => (c.aliases || []).includes(k)) || null;
}
function clientNearMatches(name, opts) {
  opts = opts || {};
  return flNearNames(name, _clientsLive(), { same: clientKey, excludeId: opts.excludeId, limit: opts.limit });
}

// 'cl-' + 64 bits of FNV-1a over the name key: the same on every device.
function clientIdForName(name) {
  const k = clientKey(name);
  if (!k) return null;
  const fnv = (seed) => { let h = seed >>> 0; for (const ch of k) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; } return h.toString(36).padStart(7, '0'); };
  return 'cl-' + fnv(2166136261) + fnv(84696351);
}

// A read-only member (Pro Viewer) never creates or links: the write gate would refuse every call
// with a toast, and the server would too.
function _clientsCanWrite() {
  try {
    const u = (typeof window !== 'undefined' && window.__pro && typeof window.__pro.getCurrentUser === 'function') ? window.__pro.getCurrentUser() : null;
    if (u && u.role === 'viewer') return false;
    // A Team role that can't create clients (a Technician, 4 Dec: a shipment to a new name said "can't edit projects"
    // beside "Shipment recorded"): the name is kept as typed, with no client and no refusal.
    const g = typeof window !== 'undefined' ? window.FL_ROLE_GATE : null, caps = typeof window !== 'undefined' ? window.flMyCaps : null;
    if (g && Array.isArray(caps) && g.missing(caps, g.forData('createClientRecord'))) return false;
    return true;
  } catch (_) { return true; }
}

// Find-or-create the client a name means. Returns null for a blank name, or when this person
// can't write. A real db write when it creates (saveDB + _proHook).
function clientEntityFor(name, via) {
  const nm = String(name == null ? '' : name).replace(/\s+/g, ' ').trim();
  if (!nm) return null;
  const hit = clientByName(nm);
  if (hit) return hit;
  if (!_clientsCanWrite() || typeof createClientRecord !== 'function') return null;
  // A client in Trash with this name comes back rather than being made twice (the equipment rule,
  // 35w). Only an unused client can be deleted, so nothing else is linked to it.
  const k = clientKey(nm);
  const tr = (db.trash || []).find(t => t && t.type === 'client' && t.item && (clientKey(t.item.name) === k || (t.item.aliases || []).includes(k)));
  if (tr && typeof restoreFromTrash === 'function' && restoreFromTrash(tr.trashId)) { const r = clientById(tr.item.id); if (r) return r; }
  let id = clientIdForName(nm);
  // The derived id is in use by a client renamed away from this name, or one in Trash: a fresh
  // id then (two such records are folded together by the next ensureClientEntities).
  const inUse = (db.clients || []).some(c => c && c.id === id) || (db.trash || []).some(t => t && t.type === 'client' && t.item && t.item.id === id);
  return createClientRecord({ ...(id && !inUse ? { id } : {}), name: nm, _via: via || 'lookup' });
}

// Idempotent: fold duplicate clients (same key) into the oldest, then link every project that
// names a customer but has no client yet. Writes only what's missing, so a repeat is a no-op.
// Runs when the Projects list opens and when a project is saved; never on app start.
function ensureClientEntities() {
  if (typeof db === 'undefined' || !db || !_clientsCanWrite()) return 0;
  if (!Array.isArray(db.clients)) db.clients = [];
  let writes = 0;
  const groups = new Map();
  _clientsLive().forEach(c => { const k = clientKey(c.name); if (k) (groups.get(k) || groups.set(k, []).get(k)).push(c); });
  groups.forEach(list => {
    if (list.length < 2) return;
    list.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.uid || '').localeCompare(String(b.uid || '')));
    writes += 1 + mergeClients(list[0].id, list.slice(1).map(c => c.id), { system: true }).refs;
  });
  // Oldest project first, so every device picks the same spelling for a new client.
  const todo = (db.projects || []).filter(p => p && !p._trashed && !p.deletedAt && !p.clientId && String(p.customer || '').trim())
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.id).localeCompare(String(b.id)));
  const links = [], had = new Set((db.clients || []).map(c => c.id));
  todo.forEach(p => { const c = clientEntityFor(p.customer, 'existing project'); if (c) links.push({ id: p.id, clientId: c.id }); });
  writes += (db.clients || []).filter(c => !had.has(c.id)).length;
  if (links.length && typeof linkProjectsToClients === 'function') writes += linkProjectsToClients(links, true);
  writes += linkShipmentsToClients();
  return writes;
}

// Shipments recorded to a name with no client yet (a Technician can't create clients, or the client was added
// later from the Clients page; Jun, 7 Dec): link each to the client whose name or old name it matches. Idempotent;
// the name recorded on the shipment stays as it was. Returns how many were linked.
function linkShipmentsToClients(onlyId) {
  if (typeof db === 'undefined' || !db || !_clientsCanWrite()) return 0;
  const byKey = new Map();
  _clientsLive().filter(c => !onlyId || c.id === onlyId).forEach(c => [clientKey(c.name), ...(c.aliases || [])].forEach(k => { if (k && !byKey.has(k)) byKey.set(k, c.id); }));
  if (!byKey.size) return 0;
  let n = 0;
  (db.batches || []).forEach(b => {
    if (!b || b._trashed || !Array.isArray(b.stockLedger)) return;
    let hit = false;
    b.stockLedger.forEach(e => {
      if (!e || e.kind !== 'shipment' || e.clientId || !String(e.customer || '').trim()) return;
      const id = byKey.get(clientKey(e.customer));
      if (id) { e.clientId = id; hit = true; n++; }
    });
    if (hit) { if (typeof saveDB === 'function') saveDB(); if (typeof _proHook === 'function') _proHook('batch', 'update', b); }
  });
  return n;
}

// Names shipped to that aren't a client (yet): [{ name, n }] most shipments first. Typed by someone who can't add
// clients (a Technician), so the Clients page offers each as a one-click "Add as client" (Jun, 7 Dec).
function shipmentNamesWithoutClient() {
  const m = new Map();
  (db.batches || []).forEach(b => {
    if (!b || b._trashed || !Array.isArray(b.stockLedger)) return;
    b.stockLedger.forEach(e => {
      const nm = String(e && e.kind === 'shipment' && !e.clientId ? e.customer || '' : '').replace(/\s+/g, ' ').trim();
      if (!nm || clientByName(nm)) return;
      const k = clientKey(nm), cur = m.get(k);
      if (cur) cur.n++; else m.set(k, { name: nm, n: 1 });
    });
  });
  return [...m.values()].sort((x, y) => y.n - x.n || x.name.localeCompare(y.name));
}

// Projects that use a client: linked by id, or (not linked yet) naming it.
function clientRefs(id) {
  const c = clientById(id);
  if (!c) return [];
  const keys = new Set([clientKey(c.name), ...(c.aliases || [])]);
  return (db.projects || []).filter(p => p && !p._trashed && (p.clientId === id || (!p.clientId && keys.has(clientKey(p.customer)))));
}

// Shipments recorded to a client (Record shipment's Client field, 22a): { b, e } newest first. Linked by id, or
// (not linked yet, 7 Dec) recorded under its name or an old name; a shipment from before the field has just its note.
function clientShipments(id) {
  if (!id) return [];
  const c = clientById(id), keys = c ? new Set([clientKey(c.name), ...(c.aliases || [])].filter(Boolean)) : new Set();
  const out = [];
  (db.batches || []).forEach(b => { if (b && !b._trashed && Array.isArray(b.stockLedger)) b.stockLedger.forEach(e => { if (e && e.kind === 'shipment' && (e.clientId === id || (!e.clientId && keys.has(clientKey(e.customer))))) out.push({ b, e }); }); });
  return out.sort((x, y) => String(y.e.ts || '').localeCompare(String(x.e.ts || '')));
}

// Rename: the old name is remembered (typing it still finds this client) and every project's
// customer text follows. Refused when another client already has the new name.
function renameClient(id, newName) {
  const c = clientById(id), nm = String(newName == null ? '' : newName).replace(/\s+/g, ' ').trim();
  if (!c || !nm) return { ok: false, error: flMsg('ui.cli.err_rename_needs_name', null, "A client needs a name.") };
  const other = clientByName(nm);
  if (other && other.id !== id) return { ok: false, error: flMsg('ui.cli.err_rename_duplicate', { p0: other.name }, '"{{p0}}" is already a client. Merge the two instead.') };
  const oldKey = clientKey(c.name), refs = clientRefs(id);
  const aliases = [...new Set([...(c.aliases || []), oldKey])].filter(k => k && k !== clientKey(nm));
  updateClientRecord(id, { name: nm, aliases });
  const n = linkProjectsToClients(refs.map(p => ({ id: p.id, clientId: id, customer: nm })), false);
  return { ok: true, refs: n };
}

// Merge: the kept client takes the others' projects (customer text rewritten to its name), their
// names as aliases, and any contact field it has blank; the others go to Trash. opts.system: the
// automatic fold of a same-name duplicate (ensureClientEntities): projects are re-linked but keep
// the text they show, and it isn't a person's edit.
function mergeClients(keepId, mergeIds, opts) {
  const system = !!(opts && opts.system);
  const keep = clientById(keepId);
  const others = (mergeIds || []).filter(x => x && x !== keepId).map(clientById).filter(Boolean);
  if (!keep || !others.length) return { ok: false, refs: 0, merged: 0, keeper: keep };
  const links = [];
  others.forEach(o => clientRefs(o.id).forEach(p => links.push({ id: p.id, clientId: keep.id, ...(system ? {} : { customer: keep.name }) })));
  const patch = { aliases: [...new Set([...(keep.aliases || []), ...others.flatMap(o => [clientKey(o.name), ...(o.aliases || [])])])].filter(k => k && k !== clientKey(keep.name)) };
  // Files (NDA, agreements) move to the kept client, as supplier merges do.
  const files = others.flatMap(o => o.fileAttachments || []);
  if (files.length) patch.fileAttachments = [...(keep.fileAttachments || []), ...files];
  // No logo yet: take the first merged client's (its image moved with the files).
  const withLogo = !keep.coverThumb && others.find(o => o.coverThumb);
  if (withLogo) { patch.coverThumb = withLogo.coverThumb; patch.coverAttId = withLogo.coverAttId; }
  ['code', 'contact', 'email', 'phone'].forEach(f => { if (!String(keep[f] || '').trim()) { const v = others.map(o => o[f]).find(x => String(x || '').trim()); if (v) patch[f] = v; } });
  updateClientRecord(keep.id, patch);
  const n = linkProjectsToClients(links, system);
  // Shipments follow to the kept client (the name they were recorded under stays on them).
  const gone = new Set(others.map(o => o.id));
  (db.batches || []).forEach(b => {
    let hit = false;
    (Array.isArray(b && b.stockLedger) ? b.stockLedger : []).forEach(e => { if (e && e.kind === 'shipment' && gone.has(e.clientId)) { e.clientId = keep.id; hit = true; } });
    if (hit && typeof _proHook === 'function') _proHook('batch', 'update', b);
  });
  others.forEach(o => deleteClientRecord(o.id));
  return { ok: true, refs: n, merged: others.length, keeper: clientById(keep.id) };
}

// CL5 (Jun, 7 Oct): a client a project's Client field no longer names goes to Trash by itself when it
// was only ever a typed name: no projects left (in Trash either), nothing added to it (code,
// contact, notes, files, internal flag) and never renamed or merged into. Restorable from Trash.
function clientTidyIfUnused(id) {
  const c = clientById(id);
  if (!c || !_clientsCanWrite() || clientRefs(id).length || clientShipments(id).length) return false;
  if ((c.kind && c.kind !== 'client') || (c.aliases || []).length || (c.fileAttachments || []).length) return false;
  if (['code', 'contact', 'email', 'phone', 'notes'].some(f => String(c[f] || '').trim())) return false;
  if ((db.trash || []).some(t => t && t.type === 'project' && t.item && t.item.clientId === id)) return false;
  deleteClientRecord(id);
  return true;
}

// A client's logo (its cover image) or a monogram: the same chip suppliers use (js/views/suppliers.js).
function clientLogoHtml(c, size, opts) { return typeof supplierLogoHtml === 'function' ? supplierLogoHtml(c, size, opts) : ''; }
// A project's Client, linked to the client page (a real logo as a small mark). A client in Trash
// says so and offers it back; a name no client matches stays text.
function clientLinkHtml(name, id) {
  const nm = String(name == null ? '' : name).trim();
  if (!nm) return '';
  const rec = (id && clientById(id)) || clientByName(nm);
  const tr = !rec && id && typeof flTrashEntryFor === 'function' ? flTrashEntryFor('client', id) : null;
  if (tr) return `${esc(nm)} <span style="color:var(--text-muted)">${flMsg('ui.cli.link_in_trash', null, "(in Trash)")}</span>` + (typeof _flCanRestore === 'function' && _flCanRestore()
    ? ` · <a href="#" style="color:var(--primary)" onclick="event.stopPropagation();flRestoreRef('${escJsAttr(tr.trashId)}');return false">${flMsg('ui.cli.link_restore', null, "Restore")}</a>` : '');
  if (!rec) return esc(nm);
  const mark = rec.coverThumb ? `<span style="display:inline-flex;vertical-align:-3px;margin-right:5px">${clientLogoHtml(rec, 16, { logoOnly: true, radius: 3 })}</span>` : '';
  return `<a href="#" onclick="event.stopPropagation();navigate('client-detail','${escJsAttr(rec.id)}');return false" title="${flMsg('ui.cli.link_open_title', { p0: esc(rec.name), p1: esc(rec.uid || 'client') }, "Open {{p0}} ({{p1}}) — Projects › Clients")}" style="color:var(--primary);text-decoration:none">${mark}${esc(nm)}</a>`;
}

// Names for the Customer field: every client (internal ones marked), then names typed on
// projects that no client matches yet. A–Z.
function clientSuggestions() {
  const live = _clientsLive();
  const seen = new Set(live.flatMap(c => [clientKey(c.name), ...(c.aliases || [])]));
  const loose = [...new Set((db.projects || []).map(p => String(p && p.customer || '').replace(/\s+/g, ' ').trim()).filter(Boolean))]
    .filter(n => !seen.has(clientKey(n)) && (seen.add(clientKey(n)), true));
  return [...live.map(c => ({ name: c.name, client: c })), ...loose.map(n => ({ name: n, client: null }))]
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}

// The one-line hint under the Customer field: ✓ an existing client (and the spelling saving will
// use), ⚠ "Did you mean" (click to use it), or ＋ a new client on save.
function clientNameHintHtml(name, inputId) {
  const nm = String(name == null ? '' : name).replace(/\s+/g, ' ').trim();
  if (!nm) return '';
  const rec = clientByName(nm);
  if (rec) {
    const bits = [rec.uid, rec.kind === 'internal' ? flMsg('ui.cli.hint_internal', null, "internal") : ''].filter(Boolean).map(esc).join(' · ');
    const same = rec.name.replace(/\s+/g, ' ').trim() === nm;
    return `<span style="color:var(--dk-green-fg, #15803d)">${flMsg('ui.cli.hint_client_prefix', null, "✓ Client")} <strong>${esc(rec.name)}</strong>${bits ? ' (' + bits + ')' : ''}</span>${same ? '' : ` <span>${flMsg('ui.cli.hint_will_save_as', { p0: esc(rec.name) }, "· will save as “{{p0}}”")}</span>`}`;
  }
  const near = clientNearMatches(nm);
  if (near.length) {
    const links = near.map(r => `<a href="#" data-name="${esc(r.name)}" onclick="event.preventDefault();flUseName('${escJsAttr(inputId)}', this.dataset.name)" style="font-weight:600">${esc(r.name)}</a>${r.uid ? ` <span style="color:var(--text-muted)">(${esc(r.uid)})</span>` : ''}`).join(flMsg('ui.cli.hint_or', null, " or "));
    return `<span style="color:var(--dk-amber-fg, #b45309)">${flMsg('ui.cli.hint_did_you_mean_pre', null, "⚠ Did you mean")} ${links}${_clientsCanWrite() ? flMsg('ui.cli.hint_otherwise_add', null, "? Otherwise saving adds a new client.") : flMsg('ui.cli.hint_otherwise_typed', null, "? Otherwise it is saved as typed.")}</span>`;
  }
  // Who can make it one (dogfooding 7 Dec: Tara's shipment to Lakeside Grocers stayed a name until Dan, on Clients,
  // used "Shipped to, not a client yet").
  return _clientsCanWrite() ? `<span>${flMsg('ui.cli.hint_new_on_save', null, "＋ New client, added on save")}</span>` : `<span>${flMsg('ui.cli.hint_not_a_client', null, "Not a client yet: saved as typed. Someone who manages clients can add it from Clients.")}</span>`;
}
