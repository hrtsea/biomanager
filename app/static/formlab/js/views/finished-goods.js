var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// FINISHED GOODS — the product-out side of inventory, as its own path under the
// Inventory section (nav stays "Inventory"; a section tab switches views). Just a
// CONFIG for the shared inventory engine (js/views/inventory-engine.js): the same
// table/cards/sort/smart-search/funnel machinery, product-focused columns + KPIs.
// Rows come from _invProductRows() (one per produced formulation). Read-only/
// computed — value + shelf-life expiry are v2 (columns present, populate null).
// ============================================================

function _fgStats(rows) {
  const valued = rows.filter(r => r.value != null);
  return {
    total: rows.length,
    inStock: rows.filter(r => !r.outOfStock).length,
    outOfStock: rows.filter(r => r.outOfStock).length,
    totalValue: valued.reduce((s, r) => s + r.value, 0),
    valuedCount: valued.length,
    valuedActual: valued.filter(r => r.valueBasis === 'actual').length,
    valuedEstimate: valued.filter(r => r.valueBasis === 'estimate').length,
    valuedMixed: valued.filter(r => r.valueBasis === 'mixed').length,
    valueCcy: rows.length && rows[0].valueCcy ? rows[0].valueCcy : ((typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD'),
    batches: rows.reduce((s, r) => s + (r.batchCount || 0), 0),
    expiring: rows.filter(r => r.daysToExpiry != null && r.daysToExpiry >= 0 && r.daysToExpiry <= _INV_EXPIRING_DAYS).length,
    expired: rows.filter(r => r.daysToExpiry != null && r.daysToExpiry < 0).length,
    hold: rows.filter(r => r.heldQty > 0).length,   // products with a batch on hold that still has stock (28 Nov)
  };
}

function _smartFgView(r) {
  const obj = {
    id: r.id || '', uid: r.uid || '', name: r.name || '', type: r.type || '', family: r.family || '',
    onHand: r.onHand, stockUnit: r.stockUnit || '', batchCount: r.batchCount,
    latestBatch: r.latestBatch || '', value: r.value, outOfStock: !!r.outOfStock, onHold: r.heldQty || 0,
    project: r.project || '', projectName: r.project || '', location: r.location || '',
    stock: r.onHand, batches: r.batchCount,   // aliases: the columns read "On Hand" / "Batches"
  };
  return (typeof _smartProxy === 'function') ? _smartProxy(obj) : obj;
}
function _smartFgVocab() { return ['id', 'uid', 'name', 'type', 'family', 'project', 'projectName', 'location', 'onHand', 'stock', 'stockUnit', 'batchCount', 'batches', 'latestBatch', 'value', 'outOfStock', 'onHold']; }

function _fgRowActions(r) {
  if (typeof rowActionKebabHtml !== 'function') return '';
  return rowActionKebabHtml([
    { label: flMsg('ui.fg.open_formula', null, "Open formula"), icon: (typeof ICON !== 'undefined' ? ICON.open : ''), onclick: `navigate('formulation-detail',${fdParams(r.id,'stock')})` },
    { label: flMsg('ui.fg.new_batch', null, "New batch"), icon: (typeof ICON !== 'undefined' ? ICON.add : ''), onclick: `navigate('formulation-detail','${r.id}')` },
    { label: flMsg('ui.fg.move_stock', null, "Move stock…"), icon: (typeof ICON !== 'undefined' ? ICON.edit : ''), onclick: `fgMoveProductStock('${r.id}')` },
  ]);
}
function _fgGroupKey(r, g) {
  if (g === 'status') return r.outOfStock ? 'Out of stock' : _invAllHeld(r) ? 'On hold' : (r.daysToExpiry != null && r.daysToExpiry <= _INV_EXPIRING_DAYS ? 'Expiring / expired' : 'In stock');
  if (g === 'type') return r.type || '(no type)';
  if (g === 'family') return r.family || '(no family)';
  if (g === 'project') return r.project || '(no project)';
  if (g === 'location') return r.location || '(no location)';
  return '';
}

const FG_CFG = {
  viewId: 'finished-goods', tableId: 'fg-table', tbodyId: 'fg-tbody', navTab: 'finished-goods',
  title: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.finished-goods.ui.object.a08c19eba6", { defaultValue: "Finished Goods" }) : ('Finished Goods')), proFeature: 'inventory',
  proBlurb: "See every product you've made as stock — on-hand across batches, in / out of stock, value at actual batch cost, and shelf-life expiry.",
  viewInfo: `<strong>Finished Goods</strong> is the product-out side of inventory: every formulation you've produced, with on-hand = the remaining quantity across its batches (each batch is a lot). Produce a <strong>batch</strong> to add stock; sample pulls draw it down. A dot beside <strong>Value</strong> marks its basis: filled = actual consumed-lot cost (COGS), hollow = recipe estimate, half = a mix across batches.`,
  rows: _invProductRows, stats: _fgStats,
  // KPI order mirrors Overview/Materials (Jun, 28 Nov): the count and its split, what is running short, what is
  // ageing, what is blocked, then Total value last. (In stock / Out of stock stand in for Low stock / Runout.)
  kpis: (stats, st) => [
    { label: flMsg('ui.fg.title', null, "Finished goods"), value: stats.total, tone: 'neutral', clearAll: true },
    { label: flMsg('ui.fg.in_stock', null, "In stock"), value: stats.inStock, tone: 'green', key: 'inStock' },
    { label: flMsg('ui.fg.out_of_stock', null, "Out of stock"), value: stats.outOfStock, tone: 'red', key: 'outOfStock' },
    { label: flMsg('ui.fg.expiring', null, "Expiring ≤30d"), value: stats.expiring, tone: 'amber', key: 'expiring' },
    { label: flMsg('ui.fg.expired', null, "Expired"), value: stats.expired, tone: 'red', key: 'expired' },
    { label: flMsg('ui.inv.on_hold', null, "On hold"), value: stats.hold, tone: 'amber', key: 'hold' },
    ...((typeof flCostHidden === 'function' && flCostHidden()) ? [] : [{ label: flMsg('ui.fg.total_value', null, "Total value"), value: stats.valuedCount ? _invValueKpiHtml(stats) : '—', tone: 'neutral' }]),
  ],
  kpiPredicate: {
    inStock: r => !r.outOfStock, outOfStock: r => r.outOfStock,
    expiring: r => r.daysToExpiry != null && r.daysToExpiry >= 0 && r.daysToExpiry <= _INV_EXPIRING_DAYS,
    expired: r => r.daysToExpiry != null && r.daysToExpiry < 0,
    hold: r => r.heldQty > 0,
  },
  // Out of stock, then all on hold, then in stock; within each, by weight (raw numbers mixed units: 47 candles beside 3.98 t).
  sortMeta: { statusCmp: (a, b, num) => {
    const rank = r => (r.outOfStock ? 0 : _invAllHeld(r) ? 1 : 2), kg = r => (r.onHand != null && r.kgPerUnit != null ? r.onHand * r.kgPerUnit : null);
    return (rank(a) - rank(b)) || (num(kg(a)) - num(kg(b)));
  } },
  sort(rows) { return _invEngSort(this, rows); },
  colLabels: { name: flMsg('ui.col.product', null, "Product") },
  facets: [{ label: flMsg('ui.col.project', null, "Project"), field: 'project' }, { label: flMsg('ui.col.location', null, "Location"), field: 'location' }, { label: flMsg('ui.col.type', null, "Type"), field: 'type' }, { label: flMsg('ui.col.family', null, "Family"), field: 'family' }],
  groupOptions: [{ value: 'none', label: flMsg('ui.common.none', null, "None") }, { value: 'project', label: flMsg('ui.col.project', null, "Project") }, { value: 'location', label: flMsg('ui.col.location', null, "Location") }, { value: 'status', label: flMsg('ui.col.status', null, "Status") }, { value: 'type', label: flMsg('ui.col.type', null, "Type") }, { value: 'family', label: flMsg('ui.col.family', null, "Family") }],
  groupKey: _fgGroupKey, groupOrder: { status: ['Out of stock', 'On hold', 'Expiring / expired', 'In stock'] },
  smartView: _smartFgView, smartVocab: _smartFgVocab, substringFields: ['name', 'type', 'family', 'uid', 'project', 'location'],
  searchHelp: "<strong>Search &amp; filter</strong><div style='margin-top:4px'>Filter across product / type / family / id, or write a query.</div><div style='margin-top:8px'><b>Try:</b></div><div>• stock &lt; 100</div><div>• outOfStock == true</div><div>• type == 'Emulsion' AND batches &gt; 1</div><div style='margin-top:8px;opacity:.8'>Fields: name, uid, type, family, project, stock, batches, latestBatch, value, outOfStock. Operators: &gt; &lt; &gt;= &lt;= == != AND OR NOT contains</div>",
  rowClickJs: r => `navigate('formulation-detail',${fdParams(r.id,'stock')})`, rowActions: _fgRowActions,
  bulk: true, bulkBar: `<button class="btn btn-secondary btn-sm" onclick="bulkMoveFinishedGoods()" title="Move every batch with stock on hand for the selected products to a new location (recorded in each batch's ledger)">⇲ Move selected…</button>`,
  emptyText: st => st.search ? flMsg('ui.fg.empty_search', null, "No finished goods match this search.") : flMsg('ui.fg.empty_none', null, "No finished goods yet. Produce a <strong>batch</strong> of a formulation and it shows up here as stock."),
};

if (typeof _INV_CFGS !== 'undefined') _INV_CFGS['finished-goods'] = FG_CFG;
function renderFinishedGoods() { renderInvList(FG_CFG); }
