var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// SHIPMENTS — every shipment in the workspace, one row each (Jun, 8 Dec: "should we add a shipments tab view to
// Inventory or Projects?" → Inventory, "Yes, build it"). A shipment is finished goods leaving stock: a batch's ledger
// entry of kind 'shipment' (js/views/batch-stock.js). Until now they were seen one batch at a time (its Stock tab)
// or per client (the client's page). A config for the shared inventory engine (js/views/inventory-engine.js), like
// Finished goods: table / cards / sort / smart search / facets / KPIs. Read-only apart from Edit PO; a row opens its
// batch on the Stock tab.
// ============================================================

const _SHIP_RECENT_DAYS = 30;

// Same look as On hand on the other lists: auto-scaled to a readable unit (8,823.2 g → 8.82 kg), unit small and muted.
function _shipQtyHtml(r) {
  if (r.shipQty == null || !isFinite(r.shipQty)) return '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
  return typeof _invQtyScaled === 'function' ? _invQtyScaled(r.shipQty, r.shipUnit) : esc(r.shipQtyText);
}
function _shipQtyText(q, unit) {
  if (q == null || !isFinite(q)) return '—';
  const a = Math.abs(q);
  const s = a >= 100 ? a.toLocaleString(undefined, { maximumFractionDigits: 1 }) : a.toLocaleString(undefined, { maximumFractionDigits: 3 });
  return unit ? s + ' ' + unit : s;
}

// One row per shipment, newest first by default. Kept small: what went, to whom, when, on what paper.
function _shipRows() {
  const out = [];
  const today = flTodayIso();
  const recentFrom = (() => { const d = new Date(today + 'T12:00:00'); d.setDate(d.getDate() - _SHIP_RECENT_DAYS); return d.toISOString().slice(0, 10); })();
  (db.batches || []).forEach(b => {
    const led = Array.isArray(b.stockLedger) ? b.stockLedger : [];
    if (!led.some(e => e && e.kind === 'shipment')) return;
    const f = typeof flBatchFormula === 'function' ? flBatchFormula(b) : (db.formulations || []).find(x => x.id === b.formulationId);
    const projectId = b.projectId || (f && f.projectId) || '';
    const proj = projectId ? (db.projects || []).find(p => p.id === projectId) : null;
    led.forEach(e => {
      if (!e || e.kind !== 'shipment') return;
      const cl = e.clientId && typeof clientById === 'function' ? clientById(e.clientId) : null;
      const coa = e.coaId && typeof flBatchCoaById === 'function' ? flBatchCoaById(b, e.coaId) : null;
      const po = typeof flShipmentPo === 'function' ? flShipmentPo(e) : String(e.note || '');
      const qcOpen = (Array.isArray(e.qcOpen) && e.qcOpen.length > 0) || /(^|\s·\s)Shipped with QC open/.test(String(e.note || ''));
      const qty = e.delta != null && isFinite(parseFloat(e.delta)) ? Math.abs(parseFloat(e.delta)) : null;
      const unit = e.unit || b.unit || '';
      out.push({
        id: b.id + ':' + e.id, batchId: b.id, entryId: e.id, tracked: true, lowStock: false, supplier: '',
        uid: b.uid || '', name: (f && f.name) || b.name || b.uid || '',
        shipDate: e.ts || '', shipTo: cl ? cl.name : (e.customer || ''), clientId: cl ? cl.id : '',
        shipQty: qty, shipUnit: unit, shipQtyText: _shipQtyText(qty, unit),
        // Sort basis, as on the other inventory lists: 1,250 kg outranks 8,823 g; a count unit with no mass sorts last.
        kgPerUnit: typeof quantityToKg === 'function' ? quantityToKg(1, unit, f) : null,
        po, coaLabel: coa ? 'CoA ' + (coa.n || '') + (coa.voidedAt ? ' ' + flMsg('ui.ship.coa_void', null, "(void)") : '') : '', hasCoa: !!coa, coaVoid: !!(coa && coa.voidedAt),
        qcOpen: qcOpen || null, noLots: !!e.noLots,   // null, not false: a card leaves out an empty QC line
        project: proj ? proj.name : '', projectId,
        recent: !!(e.ts && e.ts >= recentFrom),
        month: (e.ts || '').slice(0, 7),
      });
    });
  });
  return out.sort((a, b) => String(b.shipDate).localeCompare(String(a.shipDate)));
}

function _shipStats(rows) {
  return {
    total: rows.length,
    recent: rows.filter(r => r.recent).length,
    qcOpen: rows.filter(r => r.qcOpen).length,
    noCoa: rows.filter(r => !r.hasCoa).length,
    noPo: rows.filter(r => !r.po).length,
    clients: new Set(rows.map(r => r.shipTo).filter(Boolean)).size,
  };
}

function _smartShipView(r) {
  const obj = {
    id: r.id, uid: r.uid, batch: r.uid, name: r.name, product: r.name, formula: r.name,
    date: r.shipDate, client: r.shipTo, customer: r.shipTo, to: r.shipTo,
    qty: r.shipQty, quantity: r.shipQty, unit: r.shipUnit, po: r.po, reference: r.po,
    coa: r.coaLabel, hasCoa: r.hasCoa, qcOpen: !!r.qcOpen, noLots: r.noLots, project: r.project, month: r.month,
  };
  return (typeof _smartProxy === 'function') ? _smartProxy(obj) : obj;
}
function _smartShipVocab() { return ['id', 'uid', 'batch', 'name', 'product', 'formula', 'date', 'client', 'customer', 'to', 'qty', 'quantity', 'unit', 'po', 'reference', 'coa', 'hasCoa', 'qcOpen', 'noLots', 'project', 'month']; }

function _shipOpenJs(r) { return `_openBatchStock('${escJsAttr(r.batchId)}')`; }
function _shipRowActions(r) {
  if (typeof rowActionKebabHtml !== 'function') return '';
  const I = (typeof ICON !== 'undefined') ? ICON : {};
  const canPo = !(Array.isArray(window.flMyCaps) && !window.flMyCaps.includes('inventory.move'));
  return rowActionKebabHtml([
    { label: flMsg('ui.ship.open_batch', null, "Open batch"), icon: I.open || '', onclick: _shipOpenJs(r) },
    ...(r.clientId ? [{ label: flMsg('ui.ship.open_client', null, "Open client"), icon: I.open || '', onclick: `navigate('client-detail','${escJsAttr(r.clientId)}')` }] : []),
    ...(canPo && typeof flShipmentSetPoUI === 'function' ? [{ label: r.po ? flMsg('ui.ship.edit_po', null, "Edit PO") : flMsg('ui.ship.add_po', null, "Add PO"), icon: I.edit || '', onclick: `flShipmentSetPoUI('${escJsAttr(r.batchId)}','${escJsAttr(r.entryId)}')` }] : []),
  ]);
}
function _shipGroupKey(r, g) {
  if (g === 'shipTo') return r.shipTo || flMsg('ui.ship.group_no_client', null, "(no client)");
  if (g === 'name') return r.name || flMsg('ui.ship.group_no_product', null, "(no product)");
  if (g === 'month') return r.month || flMsg('ui.ship.group_no_date', null, "(no date)");
  if (g === 'project') return r.project || flMsg('ui.fg.group_no_project', null, "(no project)");
  return '';
}

const SHIP_CFG = {
  viewId: 'shipments', tableId: 'ship-table', tbodyId: 'ship-tbody', navTab: 'shipments',
  title: flMsg('ui.page.shipments', null, 'Shipments'), proFeature: 'inventory',
  proBlurb: flMsg('ui.ship.pro_blurb', null, "See every shipment in one list: what went to whom and when, on which PO and certificate, and which went out with QC open."),
  viewInfo: flMsg('ui.ship.view_info', null, "<strong>Shipments</strong> lists every shipment in the workspace, newest first: the batch, product, client, quantity, PO, the CoA it went with, and whether it went out with QC open. Record a shipment on a batch's <strong>Stock</strong> tab; a row here opens it. <strong>Add PO</strong> / <strong>Edit PO</strong> in a row's menu sets its PO after the fact."),
  rows: _shipRows, stats: _shipStats,
  kpis: (stats) => [
    { label: flMsg('ui.ship.kpi_shipments', null, "Shipments"), value: stats.total, tone: 'neutral', clearAll: true },
    { label: flMsg('ui.ship.kpi_recent', { n: _SHIP_RECENT_DAYS }, `Last ${_SHIP_RECENT_DAYS} days`), value: stats.recent, tone: 'green', key: 'recent' },
    { label: flMsg('ui.ship.qc_open', null, "QC open"), value: stats.qcOpen, tone: 'amber', key: 'qcOpen' },
    { label: flMsg('ui.ship.no_coa', null, "No CoA"), value: stats.noCoa, tone: 'amber', key: 'noCoa' },
    { label: flMsg('ui.ship.no_po', null, "No PO"), value: stats.noPo, tone: 'neutral', key: 'noPo' },
  ],
  kpiPredicate: { recent: r => r.recent, qcOpen: r => r.qcOpen, noCoa: r => !r.hasCoa, noPo: r => !r.po },
  sortMeta: { stringCols: ['uid', 'name', 'shipDate', 'shipTo', 'po', 'coaLabel', 'project'], qtyCols: ['shipQty'] },
  sort(rows) { return _invEngSort(this, rows); },
  colLabels: { uid: flMsg('ui.col.batch', null, "Batch"), name: flMsg('ui.col.product', null, "Product"), shipDate: flMsg('ui.col.date', null, "Date"), shipTo: flMsg('ui.col.client', null, "Client"), shipQty: flMsg('ui.col.quantity', null, "Quantity"), po: flMsg('ui.ship.col_po_ref', null, "PO / Reference"), coaLabel: flMsg('ui.ship.col_coa', null, "CoA"), qcOpen: flMsg('ui.ship.col_qc', null, "QC"), project: flMsg('ui.col.project', null, "Project") },
  facets: [{ label: flMsg('ui.col.client', null, "Client"), field: 'shipTo' }, { label: flMsg('ui.col.product', null, "Product"), field: 'name' }, { label: flMsg('ui.col.project', null, "Project"), field: 'project' }],
  sourceControl: false,
  groupOptions: [{ value: 'none', label: flMsg('ui.common.none', null, "None") }, { value: 'shipTo', label: flMsg('ui.col.client', null, "Client") }, { value: 'name', label: flMsg('ui.col.product', null, "Product") }, { value: 'month', label: flMsg('ui.ship.group_month', null, "Month") }, { value: 'project', label: flMsg('ui.col.project', null, "Project") }],
  groupKey: _shipGroupKey,
  smartView: _smartShipView, smartVocab: _smartShipVocab,
  substringFields: ['uid', 'name', 'shipTo', 'po', 'coaLabel', 'project', 'shipDate'],
  searchHelp: flMsg('ui.ship.help_search', null, "<strong>Search &amp; filter</strong><div style='margin-top:4px'>Free text matches the batch, product, client, PO, CoA, project and date. Or write a query.</div><div style='margin-top:8px'><b>Try:</b></div><div>• po contains '7731'</div><div>• qcOpen == true</div><div>• client == 'Lakeside Grocers' AND month == '2026-12'</div><div style='margin-top:8px;opacity:.8'>Fields: batch, product, date, month, client, qty, unit, po, coa, hasCoa, qcOpen, noLots, project. Operators: &gt; &lt; &gt;= &lt;= == != AND OR NOT contains</div>"),
  rowClickJs: r => _shipOpenJs(r), rowActions: _shipRowActions,
  cardHero: r => ({ col: 'shipQty', label: flMsg('ui.ship.shipped', null, "Shipped"), html: _shipQtyHtml(r) }),
  emptyText: st => st.search ? flMsg('ui.ship.empty_search', null, "No shipments match this search.") : flMsg('ui.ship.empty_none', null, "No shipments yet. Record one on a batch’s <strong>Stock</strong> tab (Record shipment) and it shows up here."),
};

if (typeof _INV_CFGS !== 'undefined') _INV_CFGS.shipments = SHIP_CFG;
if (typeof _INV_COL_ALIGN !== 'undefined') _INV_COL_ALIGN.shipQty = 'right';
if (typeof _INV_CELL !== 'undefined') Object.assign(_INV_CELL, {
  shipDate: (r) => esc(r.shipDate || '—'),
  shipTo: (r) => r.clientId ? `<a onclick="event.stopPropagation();navigate('client-detail','${escJsAttr(r.clientId)}')" style="color:var(--primary);cursor:pointer">${esc(r.shipTo)}</a>` : esc(r.shipTo || '—'),
  shipQty: (r) => `<span style="white-space:nowrap;font-variant-numeric:tabular-nums">${_shipQtyHtml(r)}</span>`,
  // A PO is often a free-text note ("Shipped to Metro Coatings, PO 2120"): one line, cut at 260 px, full text on hover.
  po: (r) => r.po ? `<span style="display:inline-block;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:bottom" title="${esc(r.po)}">${esc(r.po)}</span>` : '<span style="color:var(--text-muted,#94a3b8)">—</span>',
  coaLabel: (r) => r.coaLabel ? `<span style="white-space:nowrap${r.coaVoid ? ';color:var(--text-muted,#94a3b8)' : ''}">${esc(r.coaLabel)}</span>` : '<span style="color:var(--text-muted,#94a3b8)">' + flMsg('ui.ship.no_coa', null, "No CoA") + '</span>',
  qcOpen: (r) => r.qcOpen ? '<span style="display:inline-block;font-size:10.5px;font-weight:600;padding:1px 7px;border-radius:10px;background:var(--dk-amber-bg, #fef3c7);color:var(--dk-amber-fg, #92400e);white-space:nowrap">' + flMsg('ui.ship.qc_open', null, "QC open") + '</span>' : '',
});
function renderShipments() { renderInvList(SHIP_CFG); }
