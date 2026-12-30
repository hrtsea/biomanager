var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// js/views/clients.js — Projects › Clients (Team Phase 1, build 3).
// ------------------------------------------------------------
// docs/team/CLIENTS_DESIGN.md (Jun: CL1 every tier, CL4 under Projects, CL5 a
// leftover typed name tidies itself). The list runs on the shared list engine
// (js/views/inventory-engine.js, like Suppliers) with its own section tabs.
// Matching, linking, rename and merge are js/clients.js; the record CRUD is
// js/db.js. Column keys are client-specific (cliKind, projectCount…) because
// the engine's cell formatters are shared across its views.
// ============================================================

const _CLI_KINDS = [['client', flMsg('ui.cli.kind_client', null, "Client")], ['internal', flMsg('ui.cli.kind_internal', null, "Internal team")]];
function _cliKindLabel(k) { return (_CLI_KINDS.find(x => x[0] === k) || _CLI_KINDS[0])[1]; }
function _cliKindBadge(k) {
  const c = k === 'internal' ? [(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.clients.ui.var.60f2776857", { defaultValue: "var(--dk-raised, #f1f5f9)" }) : ('var(--dk-raised, #f1f5f9)')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.clients.ui.var.2351ca2373", { defaultValue: "var(--dk-text-3, #475569)" }) : ('var(--dk-text-3, #475569)')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.clients.ui.var.5da046df91", { defaultValue: "var(--dk-line, #cbd5e1)" }) : ('var(--dk-line, #cbd5e1)'))] : [(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.clients.ui.var.01d527184c", { defaultValue: "var(--dk-blue-bg, #eff6ff)" }) : ('var(--dk-blue-bg, #eff6ff)')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.clients.ui.var.86961772d6", { defaultValue: "var(--dk-blue-fg, #1d4ed8)" }) : ('var(--dk-blue-fg, #1d4ed8)')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.clients.ui.var.c7644c7e9e", { defaultValue: "var(--dk-blue-line, #bfdbfe)" }) : ('var(--dk-blue-line, #bfdbfe)'))];
  return `<span style="display:inline-block;font-size:10.5px;font-weight:600;padding:1px 7px;border-radius:10px;background:${c[0]};color:${c[1]};border:1px solid ${c[2]};white-space:nowrap">${esc(_cliKindLabel(k))}</span>`;
}

// Projects › tabs: the paths of the Projects section (one nav item). Team adds Requests (2b; Jun, 27 Oct: a tab here,
// not another button in the Projects top bar).
function _projSectionTabsHtml(active) {
  const tabs = [['projects', flMsg('ui.page.projects', null, "Projects")], ['clients', flMsg('ui.page.clients', null, "Clients")]];
  if (typeof flTalkTeam === 'function' && flTalkTeam()) tabs.push(['requests', flMsg('ui.cli.tab_requests', null, "Requests")]);
  if (typeof flTalkOn === 'function' && flTalkOn()) tabs.push(['discussions', flMsg('ui.cli.tab_discussions', null, "Discussions")]);   // Pro shared workspaces too (2B-6)
  return `<div class="inv-section-tabs" role="tablist" aria-label="${flMsg('ui.cli.section_aria', null, "Projects section")}">
    ${tabs.map(([v, l]) => { const n = v === 'discussions' && typeof flDiscNewCount === 'function' ? flDiscNewCount() : 0;   // the quiet "new" count (13 Nov)
      return `<button class="inv-section-tab${active === v ? ' on' : ''}" role="tab" aria-selected="${active === v}" onclick="navigate('${v}')">${l}${n ? `<span class="fl-disc-tabn" title="${flMsg('ui.cli.tab_new', { n: '' + n }, `${n} new since you last looked`)}">${n}</span>` : ''}</button>`; }).join('')}
  </div>`;
}

const _CLI_ACTIVE = new Set(['Active', 'On Hold', 'Draft']);
// Shipments per client, one pass over the batches: linked ones by clientId, unlinked ones by name or alias (as
// clientShipments counts them). "Unused" means no project and no shipment (dogfooding 7 Dec: Lakeside Grocers, with a
// shipment, counted as unused).
// Also the last day each client was shipped to (Jun, 8 Dec: "check the Clients view columns too": the list counted
// shipments but never showed them, so a client you ship to every week read as 0 projects and nothing else).
function _cliShipCounts(live) {
  const byId = new Map(), byKey = new Map(), last = new Map();
  byId.last = last;
  live.forEach(c => { byId.set(c.id, 0); [clientKey(c.name), ...(c.aliases || [])].filter(Boolean).forEach(k => { if (!byKey.has(k)) byKey.set(k, c.id); }); });
  (db.batches || []).forEach(b => { if (b && !b._trashed && Array.isArray(b.stockLedger)) b.stockLedger.forEach(e => {
    if (!e || e.kind !== 'shipment') return;
    const id = e.clientId ? (byId.has(e.clientId) ? e.clientId : null) : byKey.get(clientKey(e.customer));
    if (!id) return;
    byId.set(id, byId.get(id) + 1);
    const day = e.ts ? (flLocalDay(e.ts) || '') : '';
    if (day > (last.get(id) || '')) last.set(id, day);
  }); });
  return byId;
}
function _cliRows() {
  const live = _clientsLive(), ships = _cliShipCounts(live);
  return live.map(c => {
    const projs = clientRefs(c.id);
    // Spellings the projects show that differ from the client's own name ("Also written as").
    const other = [...new Set(projs.map(p => String(p.customer || '').replace(/\s+/g, ' ').trim()).filter(t => t && t !== c.name))];
    return {
      id: c.id, uid: c.uid, name: c.name, cliKind: c.kind || 'client', code: c.code || '', contact: c.contact || '', email: c.email || '',
      phone: c.phone || '', notes: c.notes || '',
      projectCount: projs.length, shipmentCount: ships.get(c.id) || 0, lastShipped: ships.last.get(c.id) || '', activeProjects: projs.filter(p => _CLI_ACTIVE.has(p.status || 'Active')).length,
      projectNames: projs.map(p => p.name || p.uid).join(' · '), spellings: other.join(', '), spellingCount: other.length,
      tracked: true, lowStock: false, supplier: '',
    };
  });
}
function _cliStats(rows) {
  return {
    total: rows.length,
    internal: rows.filter(r => r.cliKind === 'internal').length,
    spellings: rows.filter(r => r.spellingCount > 0).length,
    unused: rows.filter(r => !r.projectCount && !r.shipmentCount).length,
  };
}
const _CLI_KPIS = (st) => [
  { label: flMsg('ui.page.clients', null, "Clients"), value: st.total, tone: 'neutral', clearAll: true },
  { label: flMsg('ui.cli.kpi_internal', null, "Internal teams"), value: st.internal, tone: 'neutral', key: 'internal' },
  { label: flMsg('ui.cli.kpi_spellings', null, "Written differently"), value: st.spellings, tone: 'amber', key: 'spellings' },
  { label: flMsg('ui.cli.kpi_unused', null, "Unused"), value: st.unused, tone: 'neutral', key: 'unused' },
];
const _CLI_KPI_PRED = { internal: r => r.cliKind === 'internal', spellings: r => r.spellingCount > 0, unused: r => !r.projectCount && !r.shipmentCount };

function _cliCount(n) { return n ? String(n) : '<span style="color:var(--text-muted,#94a3b8)">0</span>'; }
function _smartCliView(r) {
  const obj = { id: r.id, uid: r.uid, name: r.name, kind: r.cliKind, internal: r.cliKind === 'internal', code: r.code, contact: r.contact, email: r.email, phone: r.phone, notes: r.notes,
    projects: r.projectCount, projectCount: r.projectCount, shipments: r.shipmentCount, lastShipped: r.lastShipped, active: r.activeProjects, project: r.projectNames, spellings: r.spellings, unused: !r.projectCount && !r.shipmentCount };
  return (typeof _smartProxy === 'function') ? _smartProxy(obj) : obj;
}
function _smartCliVocab() { return ['id', 'uid', 'name', 'kind', 'internal', 'code', 'contact', 'email', 'phone', 'notes', 'projects', 'projectCount', 'shipments', 'lastShipped', 'active', 'project', 'spellings', 'unused']; }

function _cliRowActions(r) {
  if (typeof rowActionKebabHtml !== 'function') return '';
  const I = (typeof ICON !== 'undefined') ? ICON : {};
  return rowActionKebabHtml([
    { label: flMsg('ui.cli.act_open', null, "Open"), icon: I.open || '', onclick: `navigate('client-detail','${r.id}')` },
    { label: flMsg('ui.cli.act_edit', null, "Edit"), icon: I.edit || '', onclick: `openClientModal('${r.id}')` },
    { label: flMsg('ui.cli.act_projects', null, "Show its projects"), icon: I.open || '', onclick: `showClientProjects('${r.id}')` },
    ...(r.spellingCount ? [{ label: flMsg('ui.cli.act_use_spelling', { name: r.name }, `Use “${r.name}” on all its projects`), icon: I.edit || '', onclick: `useClientSpelling('${r.id}')` }] : []),
    { label: r.cliKind === 'internal' ? flMsg('ui.cli.act_mark_client', null, "Mark as a client") : flMsg('ui.cli.act_mark_internal', null, "Mark as an internal team"), icon: I.edit || '', onclick: `toggleClientInternal('${r.id}')` },
    { label: flMsg('ui.cli.act_merge_others', null, "Merge others into this…"), icon: I.dup || '', onclick: `openClientMergeIntoModal('${r.id}')` },
    { label: flMsg('ui.cli.act_merge_this', null, "Merge this into…"), icon: I.dup || '', onclick: `openClientMergeThisIntoModal('${r.id}')` },
    { label: flMsg('ui.cli.act_delete', null, "Delete"), icon: I.trash || '', danger: true, onclick: `confirmDeleteClient('${r.id}')` },
  ]);
}

const CLIENTS_CFG = {
  viewId: 'clients', tableId: 'cli-table', tbodyId: 'cli-tbody', navTab: 'clients',
  title: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.clients.ui.object.56ffb782d3", { defaultValue: "Clients" }) : ('Clients')), sectionTabs: () => _projSectionTabsHtml('clients'),
  viewInfo: flMsg('ui.cli.view_info', null, `<strong>Clients</strong> are who your projects are for. Each project's Client is matched to a client record: names that differ only in capitals, spacing, punctuation or a trailing "Inc." / "LLC" are the same client, so this list fills itself in from your projects. Near names (a typo, "Acme" vs "Acme Labs") are never joined by themselves: merge them here. Mark a team inside your company (R&amp;D, Marketing) as <em>Internal</em>.`),
  rows: _cliRows, stats: _cliStats, kpis: _CLI_KPIS, kpiPredicate: _CLI_KPI_PRED,
  sortMeta: { stringCols: ['name', 'uid', 'cliKind', 'code', 'contact', 'email', 'spellings', 'lastShipped'] }, sort(rows) { return _invEngSort(this, rows); },
  colLabels: { thumb: flMsg('ui.cli.col_logo', null, "Logo"), cliKind: flMsg('ui.col.kind', null, "Kind"), projectCount: flMsg('ui.page.projects', null, "Projects"), activeProjects: flMsg('ui.cli.col_active_projects', null, "Active Projects"), shipmentCount: flMsg('ui.cli.col_shipments', null, "Shipments"), lastShipped: flMsg('ui.cli.col_last_shipped', null, "Last Shipped"), spellings: flMsg('ui.cli.col_spellings', null, "Also Written As"), code: flMsg('ui.cli.col_code', null, "Code"), contact: flMsg('ui.col.contact', null, "Contact"), email: flMsg('ui.cli.col_email', null, "Email") },
  facets: [{ label: flMsg('ui.col.kind', null, "Kind"), field: 'cliKind' }],
  sourceControl: false,
  groupOptions: [{ value: 'none', label: flMsg('ui.common.none', null, "None") }, { value: 'cliKind', label: flMsg('ui.col.kind', null, "Kind") }],
  groupKey: (r, g) => (g === 'cliKind' ? _cliKindLabel(r.cliKind) : ''), groupOrder: { cliKind: [flMsg('ui.cli.kind_client', null, "Client"), flMsg('ui.cli.kind_internal', null, "Internal team")] },
  smartView: _smartCliView, smartVocab: _smartCliVocab,
  searchHelp: flMsg('ui.cli.search_help', null, "<strong>Search &amp; filter</strong><div style='margin-top:4px'>Free text matches the client's name, code, contact and the names of its projects. Or write a query.</div><div style='margin-top:8px'><b>Try:</b></div><div>• projects &gt;= 3</div><div>• internal == true</div><div>• unused == true</div><div style='margin-top:8px;opacity:.8'>Fields: name, kind, internal, code, contact, email, projects, shipments, lastShipped, active, project (names), spellings, unused. Operators: &gt; &lt; &gt;= &lt;= == != AND OR NOT contains</div>"),
  substringFields: ['name', 'uid', 'code', 'contact', 'email', 'phone', 'notes', 'projectNames', 'spellings'],
  rowClickJs: r => `navigate('client-detail','${r.id}')`, rowActions: _cliRowActions,
  cardHero: r => ({ col: 'projectCount', label: flMsg('ui.page.projects', null, "Projects"), html: `<span>${r.projectCount}</span>` }),
  cardThumb: r => clientLogoHtml(clientById(r.id) || { name: r.name }, 44),
  bulk: true, bulkBar: `<button class="btn btn-secondary btn-sm" onclick="bulkMergeClients()" title="${flMsg('ui.cli.bulk_title', null, "Fold the selected duplicates into one (pick which to keep)")}">⇲ ${flMsg('ui.cli.bulk_merge', null, "Merge selected…")}</button>`,
  topbarActions: () => `<button class="btn btn-primary" onclick="openClientModal()" title="${flMsg('ui.cli.add_title', null, "Add a client")}" aria-label="${flMsg('ui.cli.add_aria', null, "Add Client")}">+<span class="ing-add-label"> ${flMsg('ui.col.client', null, "Client")}</span></button>`,
  emptyText: st => st.search ? flMsg('ui.cli.empty_search', null, "No clients match these filters.") : flMsg('ui.cli.empty_none', null, "No clients yet. They appear here as you fill in Client on your projects, or add one now."),
};
CLIENTS_CFG.afterRender = () => _cliShippedStrip();
if (typeof _INV_CFGS !== 'undefined') _INV_CFGS.clients = CLIENTS_CFG;
if (typeof _INV_CELL !== 'undefined') Object.assign(_INV_CELL, {
  cliKind: (r) => _cliKindBadge(r.cliKind),
  projectCount: (r) => _cliCount(r.projectCount),
  activeProjects: (r) => _cliCount(r.activeProjects),
  shipmentCount: (r) => _cliCount(r.shipmentCount),
  lastShipped: (r) => r.lastShipped ? `<span style="white-space:nowrap">${esc(r.lastShipped)}</span>` : '<span style="color:var(--text-muted,#94a3b8)">—</span>',
  spellings: (r) => r.spellings ? `<span style="color:var(--dk-amber-fg, #b45309)" title="${flMsg('ui.cli.spellings_tip', { name: r.name }, `Projects show these spellings; “Use ${esc(r.name)} on all its projects” in the row menu tidies them`)}">${esc(r.spellings)}</span>` : '<span style="color:var(--text-muted,#94a3b8)">—</span>',
});
if (typeof _INV_COL_ALIGN !== 'undefined') Object.assign(_INV_COL_ALIGN, { projectCount: 'right', activeProjects: 'right', shipmentCount: 'right' });

function renderClients() {
  try { ensureClientEntities(); } catch (e) { console.warn('[clients] link', e); }
  renderInvList(CLIENTS_CFG);
}

// "Shipped to, not a client yet" above the list: one click adds the client and links its shipments (Jun, 7 Dec).
function _cliShippedStrip() {
  const host = document.getElementById('content');
  if (!host || typeof shipmentNamesWithoutClient !== 'function' || !_clientsCanWrite()) return;
  const old = document.getElementById('cli-shipped-strip'); if (old) old.remove();
  const names = shipmentNamesWithoutClient();
  if (!names.length) return;
  const chips = names.slice(0, 8).map(x => `<button type="button" class="btn btn-secondary btn-sm" data-name="${esc(x.name)}" onclick="_cliAddFromShipment(this.dataset.name)" title="${x.n === 1 ? flMsg('ui.cli.strip_tip_one', { name: x.name }, `Add ${esc(x.name)} as a client and link its shipment`) : flMsg('ui.cli.strip_tip_many', { name: x.name, n: '' + x.n }, `Add ${esc(x.name)} as a client and link its ${x.n} shipments`)}">＋ <span translate="no">${esc(x.name)}</span> <span style="color:var(--text-muted)">· ${x.n}</span></button>`).join(' ');
  const more = names.length > 8 ? ` <span style="color:var(--text-muted)">${flMsg('ui.cli.strip_more', { n: '' + (names.length - 8) }, `and ${names.length - 8} more`)}</span>` : '';
  // Inside the list card, under the stat cards (dogfooding 7 Dec: above them it sat flush against the page edges).
  const html = `<div id="cli-shipped-strip" style="margin:12px 16px 4px;padding:9px 12px;border:1px solid var(--border);border-radius:10px;background:var(--dk-surface, #fff);font-size:12.5px;line-height:1.6">
      <span style="font-weight:600">${flMsg('ui.cli.strip_title', null, "Shipped to, not a client yet:")}</span> ${chips}${more}
      <div style="font-size:11.5px;color:var(--text-muted)">${flMsg('ui.cli.strip_hint', null, "Recorded by someone who can't add clients. Adding one links its shipments.")}</div></div>`;
  const anchor = host.querySelector('.list-card > .card-header');
  if (anchor) anchor.insertAdjacentHTML('beforebegin', html); else host.insertAdjacentHTML('afterbegin', html);
}
function _cliAddFromShipment(name) {
  const c = typeof clientEntityFor === 'function' ? clientEntityFor(name, 'shipment name') : null;
  if (!c) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.clients.message.toast.c5683fc647", { defaultValue: "Could not add that client." }) : ('Could not add that client.'))); return; }
  const n = linkShipmentsToClients(c.id);
  if (typeof toast === 'function') toast(n ? flMsg('ui.cli.added_client_linked', { name: c.name, n: '' + n }, `✓ Added client ${c.name}, ${n} shipment${n === 1 ? '' : 's'} linked.`) : flMsg('ui.cli.added_client', { name: c.name }, `✓ Added client ${c.name}.`));
  renderClients();
}

// ---- add / edit ----------------------------------------------------------------
function _cliNameDupHint(selfId) {
  const inp = document.getElementById('cli-name'), out = document.getElementById('cli-name-hint');
  if (!inp || !out) return;
  const nm = String(inp.value || '').replace(/\s+/g, ' ').trim();
  const self = selfId ? clientById(selfId) : null;
  if (!nm || (self && clientKey(self.name) === clientKey(nm))) { out.innerHTML = ''; return; }
  const open = r => `<a href="#" onclick="event.preventDefault();closeModal();openClientModal('${escJsAttr(r.id)}')" style="font-weight:600">${esc(r.name)}</a>${r.uid ? ` <span style="color:var(--text-muted)">(${esc(r.uid)})</span>` : ''}`;
  const dup = clientByName(nm);
  if (dup && dup.id !== selfId) { out.innerHTML = `<span style="color:var(--danger)">✕ ${flMsg('ui.cli.dup_exists', { name: open(dup) }, `${open(dup)} is already a client.`)} ${selfId ? flMsg('ui.cli.dup_merge', null, "Merge the two instead.") : flMsg('ui.cli.dup_open', null, "Open it instead.")}</span>`; return; }
  const near = clientNearMatches(nm, { excludeId: selfId });
  out.innerHTML = near.length ? `<span style="color:var(--dk-amber-fg, #b45309)">${flMsg('ui.cli.similar', { names: near.map(open).join(', ') }, `⚠ Similar to ${near.map(open).join(' and ')}. If it's the same client, open that one instead.`)}</span>` : '';
}

function openClientModal(id) {
  const c = id ? clientById(id) : null;
  const seed = c || { name: '', kind: 'client' };
  const kindOpts = _CLI_KINDS.map(([k, l]) => `<option value="${k}"${(seed.kind || 'client') === k ? ' selected' : ''}>${l}</option>`).join('');
  const nProj = c ? clientRefs(c.id).length : 0;
  showModal(c ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.clients.dialog.modal.55467c53e0", { defaultValue: "Edit Client" }) : ('Edit Client')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.clients.dialog.modal.9cccbbc32d", { defaultValue: "New Client" }) : ('New Client')), `
    <div class="form-grid">
      ${uidFieldHtml('CLI', db.clients || [], c?.uid, { compact: true })}
      <div class="form-group span-2">
        <label>${flMsg('ui.cli.field_name', null, "Name *")}</label>
        <input id="cli-name" value="${esc(seed.name || '')}" placeholder="${flMsg('ui.cli.ph_name', null, "e.g. Acme Coatings")}" oninput="_cliNameDupHint(${c ? `'${escJsAttr(c.id)}'` : 'null'})" />
        <div id="cli-name-hint" style="font-size:11.5px;margin-top:3px;min-height:15px">${c && nProj ? `<span style="color:var(--text-muted)">${flMsg('ui.cli.rename_hint', { n: '' + nProj }, `Renaming updates the Customer on its ${nProj} project${nProj === 1 ? '' : 's'}; the old name still finds this client.`)}</span>` : ''}</div>
      </div>
      <div class="form-group">
        <label>${flMsg('ui.col.kind', null, "Kind")}</label>
        <select id="cli-kind">${kindOpts}</select>
      </div>
      <div class="form-group">
        <label>${flMsg('ui.cli.col_code', null, "Code")}</label>
        <input id="cli-code" value="${esc(seed.code || '')}" placeholder="${flMsg('ui.cli.ph_code', null, "Short code, e.g. ACM")}" />
      </div>
      <div class="form-group">
        <label>${flMsg('ui.col.contact', null, "Contact")}</label>
        <input id="cli-contact" value="${esc(seed.contact || '')}" placeholder="${flMsg('ui.cli.ph_contact', null, "Who you work with there")}" />
      </div>
      <div class="form-group">
        <label>${flMsg('ui.cli.col_email', null, "Email")}</label>
        <input id="cli-email" type="email" value="${esc(seed.email || '')}" placeholder="name@company.com" onblur="_cliEmailHint()" oninput="_cliEmailHint(true)" />
        <div id="cli-email-hint" style="font-size:11.5px;margin-top:3px"></div>
      </div>
      <div class="form-group">
        <label>${flMsg('ui.cli.field_phone', null, "Phone")}</label>
        <input id="cli-phone" type="tel" value="${esc(seed.phone || '')}" placeholder="(555) 010-0100 or +44 20 7946 0000" onblur="this.value = flTidyPhone(this.value)" />
      </div>
      <div class="form-group span-2">
        <label>${flMsg('ui.col.notes', null, "Notes")}</label>
        <textarea id="cli-notes" style="min-height:48px" placeholder="${flMsg('ui.cli.ph_notes', null, "Agreements, NDA reference, preferences…")}">${esc(seed.notes || '')}</textarea>
      </div>
    </div>`, () => {
    const name = String(v('cli-name') || '').replace(/\s+/g, ' ').trim();
    if (!name) { flRefuse(flMsg('ui.cli.err_name', null, "Enter a name."), 'cli-name'); return false; }
    const uid = v('modal-uid').trim();
    const uidErr = validateUid(uid, c?.id);
    if (uidErr) { flRefuse(uidErr, 'modal-uid'); return false; }
    const other = clientByName(name);
    if (other && other.id !== c?.id) { flRefuse(flMsg('ui.cli.err_dup', { name: other.name }, `"${other.name}" is already a client.`), 'cli-name'); return false; }
    const fields = { uid, kind: v('cli-kind') || 'client', code: v('cli-code').trim(), contact: v('cli-contact').trim(), email: v('cli-email').trim(), phone: flTidyPhone(v('cli-phone')), notes: v('cli-notes') };
    if (c) {
      if (name !== c.name) { const r = renameClient(c.id, name); if (!r.ok) { flRefuse(r.error, 'cli-name'); return false; } }
      updateClientRecord(c.id, fields);
      toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.clients.message.toast.425558827f", { defaultValue: "Client saved." }) : ('Client saved.')));
    } else {
      const nc = createClientRecord({ ...fields, name });
      // Shipments already recorded to this name join it (Jun, 7 Dec).
      const ln = nc && typeof linkShipmentsToClients === 'function' ? linkShipmentsToClients(nc.id) : 0;
      toast(ln ? flMsg('ui.cli.toast_added_linked', { name, n: '' + ln }, `Client added. ${ln} shipment${ln === 1 ? '' : 's'} to “${name}” now linked to it.`) : flMsg('ui.cli.toast_added', null, "Client added."));
    }
    if (typeof currentView !== 'undefined' && currentView === 'clients') renderClients();
    else if (c && typeof currentView !== 'undefined' && currentView === 'client-detail') renderClientDetail(c.id);
  });
  if (!c) document.getElementById('cli-name')?.focus();
}

// ---- row actions ---------------------------------------------------------------
// Projects list filtered to this client's projects (the Customer facet).
function showClientProjects(id) {
  const c = clientById(id);
  if (!c) return;
  const names = new Set(clientRefs(id).map(p => String(p.customer || '').trim()).filter(Boolean));
  if (typeof _projFilters !== 'undefined' && _projFilters.customer) { Object.values(_projFilters).forEach(s => s.clear && s.clear()); names.forEach(n => _projFilters.customer.add(n)); }
  navigate('projects');
}
function useClientSpelling(id) {
  const c = clientById(id);
  if (!c) return;
  const n = linkProjectsToClients(clientRefs(id).filter(p => p.customer !== c.name).map(p => ({ id: p.id, clientId: id, customer: c.name })), false);
  toast(flMsg('ui.cli.toast_spelling', { name: c.name, n: '' + n }, `“${c.name}” now on ${n} project${n === 1 ? '' : 's'}.`));
  if (typeof currentView !== 'undefined' && currentView === 'client-detail') renderClientDetail(id); else renderClients();
}
function toggleClientInternal(id) {
  const c = clientById(id);
  if (!c) return;
  updateClientRecord(id, { kind: c.kind === 'internal' ? 'client' : 'internal' });
  if (typeof currentView !== 'undefined' && currentView === 'client-detail') renderClientDetail(id); else renderClients();
}

// ---- phone / email ---------------------------------------------------------------
// Tidy a phone number when the field is left: North American numbers (10 digits, or 11 starting
// with 1 / +1) read "(555) 010-0100" / "+1 (555) 010-0100"; anything else keeps its digits and
// grouping, with spacing and separators tidied. An extension ("x12", "ext. 12") stays at the end.
// Text that isn't a number (letters other than the extension) is left exactly as typed.
function flTidyPhone(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  const m = /^(.*?)(?:\s*(?:ext\.?|extension|x)\s*(\d{1,6}))?$/i.exec(s);
  const main = m[1].trim(), ext = m[2] ? ' x' + m[2] : '';
  if (/[a-z]/i.test(main) || !/\d/.test(main)) return s.replace(/\s+/g, ' ');
  const plus = main.startsWith('+'), d = main.replace(/\D/g, '');
  const na = (x) => `(${x.slice(0, 3)}) ${x.slice(3, 6)}-${x.slice(6)}`;
  if (!plus && d.length === 10) return na(d) + ext;
  if ((plus || d.length === 11) && d.length === 11 && d[0] === '1') return '+1 ' + na(d.slice(1)) + ext;
  // International / other: keep the person's grouping, one space between groups.
  const tidy = main.replace(/[^\d+]+/g, ' ').replace(/\s+/g, ' ').replace(/^\+\s+/, '+').trim();
  return tidy + ext;
}
function _cliEmailHint(typing) {
  const el = document.getElementById('cli-email'), out = document.getElementById('cli-email-hint');
  if (!el || !out) return;
  const v = el.value.trim();
  if (typing || !v || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) { out.innerHTML = ''; return; }
  out.innerHTML = `<span style="color:var(--dk-amber-fg, #b45309)">${flMsg('ui.cli.err_email', null, "⚠ That doesn’t look like an email address.")}</span>`;
}

// ---- the client page ---------------------------------------------------------------
// Who the client is, how to reach them, their projects, notes and files (NDAs, agreements,
// specs they sent; the generic record attachments, also in the Documents library).
function renderClientDetail(id) {
  const c = clientById(id);
  if (!c) { navigate('clients'); return; }
  // Both tables sort and resize like the app's other tables (Jun, 30 Nov): thSort headers, widths kept per table.
  const _sd = (list, view, fn) => typeof sortData === 'function' ? sortData(list, view, fn) : list;
  const projs = _sd(clientRefs(id).slice().sort((a, b) => String(b.startDate || b.createdAt || '').localeCompare(String(a.startDate || a.createdAt || ''))), 'cliProjects', (p, col) =>
    col === 'uid' ? p.uid || '' : col === 'name' ? p.name || '' : col === 'status' ? p.status || 'Active' : col === 'lead' ? p.lead || '' : col === 'startDate' ? p.startDate || '' : '');
  const _th = (view, col, label, st) => typeof thSort === 'function' ? thSort(view, col, label, st) : `<th data-col="${col}"${st ? ` style="${st}"` : ''}>${label}</th>`;
  const I = (typeof ICON !== 'undefined') ? ICON : {};
  document.getElementById('page-title').innerHTML = esc(c.name || flMsg('ui.cli.unnamed', null, "(unnamed client)"));
  document.getElementById('topbar-actions').innerHTML = `
    <button class="btn btn-secondary btn-sm" onclick="openClientModal('${c.id}')">${I.edit || ''} ${flMsg('ui.cli.act_edit', null, "Edit")}</button>
    <button class="btn btn-secondary btn-sm" data-of="always" onclick="toggleClientInternal('${c.id}')">${c.kind === 'internal' ? flMsg('ui.cli.act_mark_client', null, "Mark as a client") : flMsg('ui.cli.act_mark_internal', null, "Mark as an internal team")}</button>
    <button class="btn btn-secondary btn-sm" data-of="always" onclick="openClientMergeIntoModal('${c.id}')">${I.dup || ''} ${flMsg('ui.cli.act_merge_others', null, "Merge others into this…")}</button>
    <button class="btn btn-secondary btn-sm" data-of="always" onclick="openClientMergeThisIntoModal('${c.id}')">${I.dup || ''} ${flMsg('ui.cli.act_merge_this', null, "Merge this into…")}</button>
    <button class="btn btn-danger btn-sm" data-of="always" onclick="confirmDeleteClient('${c.id}')"><span class="fl-cross" aria-hidden="true"></span> ${flMsg('ui.cli.act_delete', null, "Delete")}</button>
    <button class="btn btn-primary" onclick="newProjectForClient('${c.id}')">+<span class="ing-add-label"> ${flMsg('ui.cli.btn_add_project', null, "Project")}</span></button>`;
  const field = (label, val, wide) => `<div class="detail-field"${wide ? ' style="grid-column:1 / -1"' : ''}><div class="label">${label}</div><div class="value"${wide ? ' style="white-space:pre-line;line-height:1.5"' : ''}>${val}</div></div>`;
  const orDash = v => v ? esc(v) : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
  const tel = String(c.phone || '').replace(/[^\d+]/g, '');
  const sp = projs.map(p => String(p.customer || '').trim()).filter(t => t && t !== c.name);
  // data-row-id: Back from the project or batch flashes the row you left from (router auto-capture, 27l).
  const rows = projs.map(p => `<tr class="cli-proj-row" data-row-id="${esc(String(p.id))}" onclick="navigate('project-detail','${escJsAttr(p.id)}')" style="cursor:pointer">
      <td data-col="uid"><code style="font-size:12px">${esc(p.uid || '')}</code></td>
      <td data-col="name"><a style="color:var(--primary);font-weight:600">${esc(p.name || p.uid)}</a>${flProjLockHtml(p)}${p.customer && p.customer !== c.name ? ` <span style="font-size:11px;color:var(--dk-amber-fg, #b45309)" title="${flMsg('ui.cli.as_spelling', { name: p.customer }, `This project shows the client as “${esc(p.customer)}”`)}">${flMsg('ui.cli.as_label', { name: p.customer }, `as “${esc(p.customer)}”`)}</span>` : ''}</td>
      <td data-col="status">${esc(p.status || 'Active')}</td><td data-col="lead">${orDash(p.lead)}</td><td data-col="startDate">${orDash(p.startDate)}</td></tr>`).join('');
  // Shipments recorded to this client (22a): only shown once there is one.
  const _fname = b => { const f = typeof flBatchFormula === 'function' ? flBatchFormula(b) : null; return (f && f.name) || b.name || b.uid || ''; };
  const _po = e => typeof flShipmentPo === 'function' ? flShipmentPo(e) : String(e.note || '');
  // The certificate each shipment went with (27s): the saved copy opens as issued; one from before shows its date.
  // Quantity as on Inventory › Shipments (33d): scaled to a readable unit, sorted by weight; a count unit sorts last.
  const _shipQ = (b, e) => Math.abs(parseFloat(e.delta) || 0), _shipU = (b, e) => e.unit || b.unit || '';
  const _cliShipKg = (b, e) => { const k = typeof quantityToKg === 'function' ? quantityToKg(_shipQ(b, e), _shipU(b, e), typeof flBatchFormula === 'function' ? flBatchFormula(b) : null) : null; return k == null ? null : k; };
  const _coaOf = (b, e) => e.coaId && typeof flBatchCoaById === 'function' ? flBatchCoaById(b, e.coaId) : null;
  const _coaCell = (b, e) => { const c = _coaOf(b, e);
    if (c) return `<a class="fl-coa-link" style="color:var(--primary);cursor:pointer" onclick="event.stopPropagation();flBatchCoaReprint('${escJsAttr(b.id)}','${escJsAttr(c.id)}')" translate="no">CoA ${esc(String(c.n || ''))}</a> <span style="color:var(--text-muted);font-size:12px">${esc(c.issuedOn || '')}${c.voidedAt ? flMsg('ui.cli.coa_void', null, " (void)") : ''}${Array.isArray(e.coaReplaced) && e.coaReplaced.length ? flMsg('ui.cli.coa_replaced', { names: esc(e.coaReplaced.map(p => 'CoA ' + ((flBatchCoaById(b, p.id) || {}).n || '?')).join(', ')) }, ' (replaced ' + esc(e.coaReplaced.map(p => 'CoA ' + ((flBatchCoaById(b, p.id) || {}).n || '?')).join(', ')) + ')') : ''}</span>`;
    return e.coaAt ? `<span style="color:var(--text-muted)">${esc(flLocalDay(e.coaAt))}</span>` : ('coaAt' in e ? '<span style="color:var(--text-muted)">None</span>' : orDash('')); };
  const ships = _sd(typeof clientShipments === 'function' ? clientShipments(id) : [], 'cliShipments', ({ b, e }, col) =>
    col === 'uid' ? b.uid || '' : col === 'formula' ? _fname(b) : col === 'date' ? String(e.ts || '') : col === 'qty' ? _cliShipKg(b, e) : col === 'ref' ? _po(e) : col === 'coa' ? ((_coaOf(b, e) || {}).issuedAt || e.coaAt || '') : '');
  // One batch can ship twice to this client: the row id names the shipment, not just the batch.
  const shipRows = ships.map(({ b, e }) => `<tr class="cli-proj-row" data-row-id="${esc('ship-' + b.id + '-' + (e.id || e.ts || ''))}" onclick="_openBatchStock('${escJsAttr(b.id)}')" style="cursor:pointer">
      <td data-col="uid"><code style="font-size:12px" translate="no">${esc(b.uid || '')}</code></td>
      <td data-col="formula"><a style="color:var(--primary);font-weight:600">${esc(_fname(b))}</a></td>
      <td data-col="date" style="white-space:nowrap">${orDash(e.ts ? flLocalDay(e.ts) : '')}</td>
      <td data-col="qty" style="text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap">${typeof _invQtyScaled === 'function' ? _invQtyScaled(_shipQ(b, e), _shipU(b, e)) : esc(String(+_shipQ(b, e).toFixed(3)) + ' ' + _shipU(b, e))}</td>
      <td data-col="ref">${orDash(_po(e))}${Array.isArray(e.qcOpen) && e.qcOpen.length ? ` <span class="badge" data-tip="${esc(e.qcReason ? flMsg('ui.cli.shipped_qc_reason', { reason: e.qcReason }, `Shipped with QC open: ${e.qcReason}`) : flMsg('ui.cli.shipped_qc_open', null, "Shipped with QC open"))}" style="font-size:10px;background:var(--dk-amber-bg2, #fef3c7);color:var(--dk-amber-fg, #92400e);border:1px solid var(--dk-amber-line, #fcd34d)">${flMsg('ui.cli.qc_open_badge', null, "QC open")}</span>` : ''}</td>
      <td data-col="coa" style="white-space:nowrap">${_coaCell(b, e)}</td></tr>`).join('');
  const shipCard = ships.length ? `
    <div class="card" style="margin-bottom:16px">
      <div class="card-header"><h2>${flMsg('ui.page.shipments', null, "Shipments")} <span style="font-weight:400;color:var(--text-muted);font-size:13px">· ${ships.length}</span></h2></div>
      <div class="card-body" style="padding:0"><div class="table-wrap"><table id="cli-ship-table" class="resizable-cols" data-no-freeze>
        <thead><tr>${_th('cliShipments', 'uid', flMsg('ui.col.batch', null, "Batch"))}${_th('cliShipments', 'formula', flMsg('ui.col.product', null, "Product"))}${_th('cliShipments', 'date', flMsg('ui.col.date', null, "Date"))}${_th('cliShipments', 'qty', flMsg('ui.col.quantity', null, "Quantity"), 'text-align:right;')}${_th('cliShipments', 'ref', flMsg('ui.cli.col_ref', null, "PO / reference"))}${_th('cliShipments', 'coa', 'CoA')}</tr></thead>
        <tbody>${shipRows}</tbody>
      </table></div></div>
    </div>` : '';
  // A record page, not the list: a breadcrumb back to it like every other record page (the list's
  // tabs here made it look like the Clients list, and sat on the first card's border, Jun 7 Oct).
  document.getElementById('content').innerHTML = `
    <div class="breadcrumb">
      <a onclick="navigate('projects')">${flMsg('ui.page.projects', null, "Projects")}</a><span class="sep">›</span>
      <a onclick="navigate('clients')">${flMsg('ui.page.clients', null, "Clients")}</a><span class="sep">›</span>
      <span>${esc(c.name || flMsg('ui.cli.unnamed', null, "(unnamed client)"))}</span>
    </div>
    <div class="card" style="margin-bottom:16px"><div class="card-body">
      <div style="display:flex;align-items:center;gap:14px;margin-bottom:12px">
        ${clientLogoHtml(c, 56)}
        <div style="min-width:0;display:flex;flex-direction:column;gap:4px">
          <div style="display:flex;align-items:center;gap:10px">${_cliKindBadge(c.kind)}${c.code ? `<span style="font-family:monospace;font-size:12px;color:var(--text-muted)">${esc(c.code)}</span>` : ''}</div>
          ${c.coverThumb ? '' : `<div style="font-size:11.5px;color:var(--text-muted)">${flMsg('ui.cli.no_logo_pre', null, "No logo yet: upload an image under")} <a href="#" onclick="document.getElementById('attach-list-${escJsAttr(c.id)}')?.scrollIntoView({behavior:'smooth',block:'center'});return false" style="color:var(--primary)">${flMsg('ui.cli.attachments', null, "Attachments")}</a> ${flMsg('ui.cli.no_logo_suf', null, "(the first one becomes the logo).")}</div>`}
        </div>
      </div>
      <div class="detail-grid" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px 20px">
        ${field(flMsg('ui.col.id', null, "ID"), c.uid ? `<code style="font-size:12px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:4px;padding:2px 6px">${esc(c.uid)}</code>` : '—')}
        ${field(flMsg('ui.col.contact', null, "Contact"), orDash(c.contact))}
        ${field(flMsg('ui.cli.col_email', null, "Email"), c.email ? `<a href="mailto:${esc(c.email)}" style="color:var(--primary)">${esc(c.email)}</a>` : orDash(''))}
        ${field(flMsg('ui.cli.field_phone', null, "Phone"), c.phone ? `<a href="tel:${esc(tel)}" style="color:var(--primary)">${esc(c.phone)}</a>` : orDash(''))}
        ${field(flMsg('ui.col.notes', null, "Notes"), orDash(c.notes), true)}
        ${(c.aliases || []).length ? field(flMsg('ui.cli.field_also_known', null, "Also known as"), flMsg('ui.cli.alias_hint', { n: '' + (c.aliases || []).length }, `${esc((c.aliases || []).length)} other spelling${c.aliases.length === 1 ? '' : 's'} find this client (from merges and renames)`)) : ''}
        ${field(flMsg('ui.cli.field_added', null, "Added"), c.createdAt ? esc(flLocalDay(c.createdAt)) : '—')}
      </div>
    </div></div>
    <div class="card" style="margin-bottom:16px">
      <div class="card-header"><h2>${flMsg('ui.page.projects', null, "Projects")} <span style="font-weight:400;color:var(--text-muted);font-size:13px">· ${projs.length}</span></h2>
        ${sp.length ? `<button class="btn btn-secondary btn-sm" onclick="useClientSpelling('${c.id}')" title="${flMsg('ui.cli.use_spelling_title', null, "Some projects show another spelling of this client")}">${flMsg('ui.cli.use_spelling_all', { name: c.name }, `Use “${esc(c.name)}” on all`)}</button>` : ''}</div>
      <div class="card-body" style="padding:0"><div class="table-wrap"><table id="cli-proj-table" class="resizable-cols" data-no-freeze>
        <thead><tr>${_th('cliProjects', 'uid', flMsg('ui.col.id', null, "ID"))}${_th('cliProjects', 'name', flMsg('ui.col.name', null, "Name"))}${_th('cliProjects', 'status', flMsg('ui.col.status', null, "Status"))}${_th('cliProjects', 'lead', flMsg('ui.col.lead', null, "Lead"))}${_th('cliProjects', 'startDate', flMsg('ui.cli.col_start', null, "Start"))}</tr></thead>
        <tbody>${rows || `<tr><td colspan="5" style="color:var(--text-muted);padding:14px">${flMsg('ui.cli.no_projects', { link: `<a href="#" onclick="newProjectForClient('${c.id}');return false" style="color:var(--primary)">${flMsg('ui.cli.start_one', null, "Start one")}</a>` }, `No projects for this client yet. <a href="#" onclick="newProjectForClient('${c.id}');return false" style="color:var(--primary)">Start one</a>.`)}</td></tr>`}</tbody>
      </table></div></div>
    </div>
    ${shipCard}
    ${typeof attachSectionHtml === 'function' ? attachSectionHtml('client', c.id) : ''}
    ${typeof flHistoryPanelHtml === 'function' ? flHistoryPanelHtml('client', c.id, { card: true }) : ''}`;
  if (typeof attachRenderInto === 'function') requestAnimationFrame(() => { attachRenderInto(`attach-list-${c.id}`, 'client', c.id); });
  if (typeof applyColConfig === 'function') requestAnimationFrame(() => { applyColConfig('cli-proj-table', 'cliProjects'); applyColConfig('cli-ship-table', 'cliShipments'); });
}
// Logo set or cleared from the Attachments card → repaint the open client page in place.
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('fl-cover-changed', (e) => {
    const d = e && e.detail;
    if (!d || d.entityType !== 'client' || typeof currentView === 'undefined' || currentView !== 'client-detail' || !clientById(d.entityId)) return;
    const content = document.getElementById('content'), top = content ? content.scrollTop : 0;
    renderClientDetail(d.entityId);
    if (content) requestAnimationFrame(() => { content.scrollTop = top; });
  });
}
// New project with this client already in the Client field.
function newProjectForClient(id) {
  const c = clientById(id);
  if (!c || typeof openProjectModal !== 'function') return;
  openProjectModal(null);
  const el = document.getElementById('pm-customer');
  if (el) { el.value = c.name; if (typeof _pmCustomerHint === 'function') _pmCustomerHint(); }
}

// ---- merge ---------------------------------------------------------------------
const _cliPickRow = (c, input) => `<label style="display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:6px;cursor:pointer">${input}<span style="font-family:monospace;font-size:11px;color:var(--text-muted)">${esc(c.uid || '')}</span><span style="flex:1">${esc(c.name)}</span><span style="font-size:11px;color:var(--text-muted)">${flMsg('ui.cli.n_projects', { n: '' + clientRefs(c.id).length }, `${clientRefs(c.id).length} project${clientRefs(c.id).length === 1 ? '' : 's'}`)}</label>`;
const _cliFilterBox = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.clients.ui.var.473431660e", { defaultValue: "<input id=\"cli-merge-filter\" placeholder=\"{{p0}}\" style=\"width:100%;margin-bottom:6px\" oninput=\"(function(q){document.querySelectorAll('#cli-merge-list label').forEach(l=>{l.style.display=l.textContent.toLowerCase().includes(q)?'':'none'})})(this.value.toLowerCase())\" />", p0: flMsg('ui.cli.ph_filter', null, "Filter…") }) : (`<input id="cli-merge-filter" placeholder="${flMsg('ui.cli.ph_filter', null, "Filter…")}" style="width:100%;margin-bottom:6px" oninput="(function(q){document.querySelectorAll('#cli-merge-list label').forEach(l=>{l.style.display=l.textContent.toLowerCase().includes(q)?'':'none'})})(this.value.toLowerCase())" />`));
function _cliMergeDone(res, landOn) {
  toast(flMsg('ui.cli.merge_done', { n: '' + res.merged, keeper: res.keeper.name, refs: '' + res.refs }, `Merged ${res.merged} client${res.merged === 1 ? '' : 's'} into “${res.keeper.name}” · ${res.refs} project${res.refs === 1 ? '' : 's'} moved.`));
  if (typeof bulkClearAll === 'function') bulkClearAll('cli-tbody');
  if (typeof currentView !== 'undefined' && currentView === 'client-detail') navigate('client-detail', res.keeper.id, true);
  else renderClients();
}
function openClientMergeModal(ids) {
  const recs = (ids || []).map(clientById).filter(Boolean);
  if (recs.length < 2) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.clients.message.toast.216da194c5", { defaultValue: "Select at least two clients to merge." }) : ('Select at least two clients to merge.'))); return; }
  const ranked = recs.map(c => ({ c, n: clientRefs(c.id).length })).sort((a, b) => b.n - a.n);
  showModal(flMsg('ui.cli.merge_title', null, "Merge clients"), `
    <div style="font-size:12.5px;color:var(--text-muted);line-height:1.5;margin-bottom:10px">${flMsg('ui.cli.merge_help', null, "Choose the client to <strong>keep</strong>. The others' projects move to it and show its name; typing their names later still finds it. Blank contact details are filled from the others, which then move to Trash.")}</div>
    <div style="display:flex;flex-direction:column;gap:6px">${ranked.map(({ c }, i) => _cliPickRow(c, `<input type="radio" name="cli-merge-keep" value="${esc(c.id)}" ${i === 0 ? 'checked' : ''} style="width:15px;height:15px;flex:0 0 auto" />`)).join('')}</div>`, () => {
    const keep = (document.querySelector('input[name="cli-merge-keep"]:checked') || {}).value;
    if (!keep) { flRefuse(flMsg('ui.cli.err_pick_keep', null, "Pick the client to keep.")); return false; }
    _cliMergeDone(mergeClients(keep, recs.map(c => c.id).filter(x => x !== keep)));
  }, false, null, flMsg('ui.cli.merge_btn', null, "Merge"));
}
function bulkMergeClients() {
  const ids = (typeof getBulkSelected === 'function') ? getBulkSelected('cli-tbody') : [];
  if (ids.length < 2) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.clients.message.toast.216da194c5", { defaultValue: "Select at least two clients to merge." }) : ('Select at least two clients to merge.'))); return; }
  openClientMergeModal(ids);
}
function openClientMergeIntoModal(keepId) {
  const keep = clientById(keepId);
  if (!keep) return;
  const others = _clientsLive().filter(c => c.id !== keepId).sort((a, b) => a.name.localeCompare(b.name));
  if (!others.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.clients.message.toast.c8d892dfd1", { defaultValue: "No other clients to merge." }) : ('No other clients to merge.'))); return; }
  showModal(flMsg('ui.cli.merge_into', { name: esc(keep.name) }, `Merge into “${esc(keep.name)}”`), `
    <div style="font-size:12.5px;color:var(--text-muted);line-height:1.5;margin-bottom:8px">${flMsg('ui.cli.merge_into_help', { name: esc(keep.name) }, `Tick the duplicates to fold into <strong>${esc(keep.name)}</strong>. Their projects move here; they then move to Trash.`)}</div>
    ${_cliFilterBox}<div id="cli-merge-list" style="max-height:300px;overflow:auto;border:1px solid var(--border);border-radius:8px;padding:4px">${others.map(c => _cliPickRow(c, `<input type="checkbox" class="cli-merge-src" value="${esc(c.id)}" style="width:14px;height:14px;flex:0 0 auto" />`)).join('')}</div>`, () => {
    const ids = [...document.querySelectorAll('.cli-merge-src:checked')].map(x => x.value);
    if (!ids.length) { flRefuse(flMsg('ui.cli.err_tick_one', null, "Tick at least one client.")); return false; }
    _cliMergeDone(mergeClients(keepId, ids));
  }, false, null, flMsg('ui.cli.merge_btn', null, "Merge"));
}
function openClientMergeThisIntoModal(srcId) {
  const src = clientById(srcId);
  if (!src) return;
  const others = _clientsLive().filter(c => c.id !== srcId).sort((a, b) => a.name.localeCompare(b.name));
  if (!others.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.clients.message.toast.63d8369026", { defaultValue: "No other client to merge into." }) : ('No other client to merge into.'))); return; }
  const n = clientRefs(srcId).length;
  showModal(flMsg('ui.cli.merge_this_into', { name: esc(src.name) }, `Merge “${esc(src.name)}” into…`), `
    <div style="font-size:12.5px;color:var(--text-muted);line-height:1.5;margin-bottom:8px">${flMsg('ui.cli.merge_this_into_help', { name: esc(src.name), n: '' + n }, `Pick the client that stays. <strong>${esc(src.name)}</strong>'s ${n} project${n === 1 ? '' : 's'} move to it; this one then moves to Trash.`)}</div>
    ${_cliFilterBox}<div id="cli-merge-list" style="max-height:300px;overflow:auto;border:1px solid var(--border);border-radius:8px;padding:4px">${others.map(c => _cliPickRow(c, `<input type="radio" name="cli-merge-target" value="${esc(c.id)}" style="width:14px;height:14px;flex:0 0 auto" />`)).join('')}</div>`, () => {
    const pick = document.querySelector('input[name="cli-merge-target"]:checked');
    if (!pick) { flRefuse(flMsg('ui.cli.err_pick_target', null, "Pick the client to merge into.")); return false; }
    _cliMergeDone(mergeClients(pick.value, [srcId]));
  }, false, null, flMsg('ui.cli.merge_btn', null, "Merge"));
}

// ---- delete ----------------------------------------------------------------------
// Refused while a project uses it, with the way out (merge); otherwise to Trash.
function confirmDeleteClient(id) {
  const c = clientById(id);
  if (!c) return;
  const refs = clientRefs(id);
  const nShip = typeof clientShipments === 'function' ? clientShipments(id).length : 0;
  if (!refs.length && nShip) {
    const hasOthers = _clientsLive().some(x => x.id !== id);
    confirmDataAction({
      title: flMsg('ui.cli.in_use_title', null, "Client in use"),
      message: (nShip === 1 ? flMsg('ui.cli.in_use_ship_one', { name: esc(c.name) }, `“${esc(c.name)}” can’t be deleted: 1 shipment was recorded to it.`) : flMsg('ui.cli.in_use_ship_many', { name: esc(c.name), n: '' + nShip }, `“${esc(c.name)}” can’t be deleted: ${nShip} shipments were recorded to it.`)) + (hasOthers ? flMsg('ui.cli.in_use_merge_hint', null, '\n\n<strong>Merge into another client</strong> moves them to the one you pick.') : ''),
      confirmLabel: hasOthers ? flMsg('ui.cli.merge_other', null, "Merge into another client…") : flMsg('ui.cli.ok', null, "OK"), danger: false,
      onConfirm: () => { if (hasOthers) setTimeout(() => openClientMergeThisIntoModal(id), 0); },
    });
    return;
  }
  if (refs.length) {
    const lines = refs.slice(0, 8).map(p => `• <a href="#" onclick="_closeConfirmAction();navigate('project-detail','${escJsAttr(p.id)}');return false" style="color:var(--primary)">${esc(p.name || p.uid)}</a>`);
    if (refs.length > 8) lines.push(flMsg('ui.cli.and_more', { n: '' + (refs.length - 8) }, `• …and ${refs.length - 8} more`));
    const hasOthers = _clientsLive().some(x => x.id !== id);
    confirmDataAction({
      title: flMsg('ui.cli.in_use_title', null, "Client in use"),
      message: flMsg('ui.cli.in_use_proj', { name: esc(c.name), n: '' + refs.length }, `“${esc(c.name)}” can’t be deleted while ${refs.length} project${refs.length === 1 ? '' : 's'} use${refs.length === 1 ? 's' : ''} it:`) + `\n${lines.join('\n')}\n\n` + (hasOthers ? flMsg('ui.cli.in_use_proj_merge', null, "<strong>Merge into another client</strong> moves them to the one you pick and puts this one in Trash.") : flMsg('ui.cli.in_use_proj_change', null, "Change their Customer first.")),
      confirmLabel: hasOthers ? flMsg('ui.cli.merge_other', null, "Merge into another client…") : flMsg('ui.cli.ok', null, "OK"), danger: false,
      onConfirm: () => { if (hasOthers) setTimeout(() => openClientMergeThisIntoModal(id), 0); },
    });
    return;
  }
  const doIt = () => { deleteClientRecord(id); toast(flMsg('ui.cli.toast_trash', null, "Client moved to Trash.")); navigate('clients'); };
  confirmDataAction({ title: flMsg('ui.cli.confirm_delete_title', { name: esc(c.name) }, `Delete “${esc(c.name)}”?`), message: flMsg('ui.cli.confirm_delete_msg', null, "No project uses it. You can recover this in Trash."), confirmLabel: flMsg('ui.cli.act_delete', null, "Delete"), danger: true, onConfirm: doIt });
}
