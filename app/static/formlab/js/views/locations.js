var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// LOCATIONS — Inventory › Locations (Jun, 9 Dec: "should we add Storage/Location tab to Inventory view so things can
// be located and roundtrip?" → "go").
// Three records carry a place: a lot (lot.location), a finished batch (batch.location, moved with a ledger 'move'
// entry) and a sample (sample.storageLocation). Until now nothing gathered them: "what is in Fridge #2?" meant
// Finished goods, every ingredient's lots and the Samples list, one by one.
//   · The list: one row per location with its lots, batches, samples and value (inventory engine, like Shipments),
//     plus a "No location" row for stock nobody placed.
//   · A location's page: everything there; tick and Move, Rename / merge, Print label.
//   · Move: lots now move too (lot.locationLog keeps from → to, who, when); batches keep their ledger 'move' entry;
//     samples change their storage field.
//   · Labels: payload LOC:<name>; a scan (wedge or the QR's #scan link) opens the location's page (js/barcode.js).
// Only what is physically there counts: lots with some left (not disposed), batches with stock left, samples not
// discarded.
// ============================================================

const FL_LOC_NONE = '';                       // the "No location" bucket's key
const FL_LOC_SCAN_PREFIX = 'LOC:';

function flLocNorm(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
function _locNoneLabel() { return flMsg('ui.loc.no_location', null, "No location"); }
function flLocLabel(name) { return name ? name : _locNoneLabel(); }

function _locLive(x) { return !!x && !x._trashed && !x.deletedAt; }

// Everything that sits somewhere, one item each.
function flLocItems() {
  const out = [];
  const ccy = typeof getDisplayCurrency === 'function' ? getDisplayCurrency() : 'USD';
  const ingById = {};
  (db.ingredients || []).forEach(i => { if (i) ingById[i.id] = i; });
  (db.lots || []).forEach(l => {
    if (!_locLive(l) || l.status === 'disposed') return;
    const rem = parseFloat(l.qtyRemaining);
    if (!(rem > 1e-9)) return;
    const ing = ingById[l.ingredientId] || {};
    out.push({
      kind: 'lot', id: l.id, uid: l.lotNumber || l.uid || '', name: ing.name || ing.uid || '', loc: flLocNorm(l.location),
      qty: rem, unit: l.unit || ing.stockUnit || '', expiry: l.expiryDate ? String(l.expiryDate).slice(0, 10) : '',
      held: l.status === 'hold' || l.status === 'quarantine',
      value: typeof _lotValueInDisplayCcy === 'function' ? _lotValueInDisplayCcy(l, ccy) : null,
      ingredientId: l.ingredientId,
    });
  });
  (db.batches || []).forEach(b => {
    if (!_locLive(b) || (typeof flBatchHoldsStock === 'function' && !flBatchHoldsStock(b))) return;
    let s = null;
    try { s = typeof _batchStockSummary === 'function' ? _batchStockSummary(b) : null; } catch (_) { s = null; }
    if (!s || !(s.remaining > 1e-9)) return;
    let value = null;
    try { const v = typeof _batchStockValue === 'function' ? _batchStockValue(b, s) : null; value = v && isFinite(v.remainingValue) ? v.remainingValue : null; } catch (_) {}
    if (typeof flCostHidden === 'function' && flCostHidden()) value = null;
    out.push({
      kind: 'batch', id: b.id, uid: b.uid || '', name: (s.f && s.f.name) || b.name || '', loc: flLocNorm(b.location),
      qty: s.remaining, unit: s.unit || b.unit || '', expiry: s.bestBy || '',
      held: typeof flBatchOnHold === 'function' ? !!flBatchOnHold(b) : false, value,
    });
  });
  (db.samples || []).forEach(x => {
    if (!_locLive(x) || x.status === 'Discarded') return;
    const q = parseFloat(x.quantity);
    out.push({
      kind: 'sample', id: x.id, uid: x.uid || '', name: x.name || '', loc: flLocNorm(x.storageLocation),
      qty: isFinite(q) ? q : null, unit: x.unit || '', expiry: '', held: false, value: null,
    });
  });
  return out;
}

// One row per location for the list. A sample with no place is not counted in "No location": a sample's storage is
// optional and most never have one; unplaced lots and batches are what someone has to go and find.
function _locRows() {
  const by = new Map();
  const ccy = typeof getDisplayCurrency === 'function' ? getDisplayCurrency() : 'USD';
  const today = flTodayIso();
  flLocItems().forEach(it => {
    if (!it.loc && it.kind === 'sample') return;
    let r = by.get(it.loc);
    if (!r) {
      // The engine writes id into data-row-id unescaped: a name with a quote would break the row, so it's encoded.
      r = { id: 'loc-' + (it.loc ? encodeURIComponent(it.loc).replace(/'/g, '%27') : 'none'), locKey: it.loc, uid: '', name: flLocLabel(it.loc), none: !it.loc,
        lotCount: 0, batchCount: 0, sampleCount: 0, itemCount: 0, value: null, valueCcy: ccy,
        nearestExpiry: null, daysToExpiry: null, heldCount: 0,
        tracked: true, lowStock: false, supplier: '' };
      by.set(it.loc, r);
    }
    r[it.kind + 'Count']++; r.itemCount++;
    if (it.held) r.heldCount++;
    if (it.value != null && isFinite(it.value)) r.value = +((r.value || 0) + it.value).toFixed(2);
    if (it.expiry && (!r.nearestExpiry || it.expiry < r.nearestExpiry)) r.nearestExpiry = it.expiry;
  });
  return [...by.values()].map(r => {
    if (r.nearestExpiry) r.daysToExpiry = Math.round((Date.parse(r.nearestExpiry + 'T12:00:00') - Date.parse(today + 'T12:00:00')) / 86400000);
    r.expired = r.daysToExpiry != null && r.daysToExpiry < 0;
    return r;
  }).sort((a, b) => (a.none - b.none) || a.name.localeCompare(b.name));
}

function _locStats(rows) {
  const placed = rows.filter(r => !r.none);
  const none = rows.find(r => r.none);
  return {
    total: placed.length,
    items: placed.reduce((s, r) => s + r.itemCount, 0),
    unplaced: none ? none.itemCount : 0,
    expired: rows.filter(r => r.expired).length,
    held: rows.filter(r => r.heldCount).length,
  };
}

function _smartLocView(r) {
  const obj = { name: r.name, location: r.name, lots: r.lotCount, batches: r.batchCount, samples: r.sampleCount,
    items: r.itemCount, value: r.value, expiry: r.nearestExpiry, expired: !!r.expired, held: r.heldCount, none: !!r.none };
  return (typeof _smartProxy === 'function') ? _smartProxy(obj) : obj;
}
function _smartLocVocab() { return ['name', 'location', 'lots', 'batches', 'samples', 'items', 'value', 'expiry', 'expired', 'held', 'none']; }

function _locOpenJs(r) { return `navigate('location-detail',${_locParamJs(r.locKey)})`; }
// The page's parameter is the location's name; '' is No location.
function _locParamJs(name) { return `'${escJsAttr(name || '')}'`; }
function flLocLinkHtml(name, opts) {
  const n = flLocNorm(name);
  if (!n) return (opts && opts.dash) ? '<span style="color:var(--dk-dim, #cbd5e1)">—</span>' : '';
  return `<a onclick="event.stopPropagation();navigate('location-detail',${_locParamJs(n)})" style="color:var(--primary);cursor:pointer">${esc(n)}</a>`;
}

function _locCanMove() { return !(Array.isArray(window.flMyCaps) && !window.flMyCaps.includes('inventory.move')); }

function _locRowActions(r) {
  if (typeof rowActionKebabHtml !== 'function') return '';
  const I = (typeof ICON !== 'undefined') ? ICON : {};
  const can = _locCanMove();
  return rowActionKebabHtml([
    { label: flMsg('ui.dash.att.open', null, "Open"), icon: I.open || '', onclick: _locOpenJs(r) },
    ...(can ? [{ label: flMsg('ui.loc.move_everything', null, "Move everything…"), icon: I.edit || '', onclick: `openLocationMoveModal(${_locParamJs(r.locKey)})` }] : []),
    ...(can && !r.none ? [{ label: flMsg('ui.loc.rename_merge', null, "Rename or merge…"), icon: I.edit || '', onclick: `openLocationRenameModal(${_locParamJs(r.locKey)})` }] : []),
    ...(!r.none ? [{ label: flMsg('ui.loc.print_label', null, "Print label"), icon: I.print || '', onclick: `flPrintLocationLabels([${_locParamJs(r.locKey)}])` }] : []),
  ]);
}

const LOC_CFG = {
  viewId: 'locations', tableId: 'loc-table', tbodyId: 'loc-tbody', navTab: 'locations',
  title: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.locations.ui.object.e85bf075f5", { defaultValue: "Locations" }) : ('Locations')), proFeature: 'inventory',
  proBlurb: flMsg('ui.loc.pro_blurb', null, "See what is stored where: every lot, batch and sample by location. Move stock, rename a place, print a label to scan."),
  viewInfo: flMsg('ui.loc.view_info', null, "<strong>Locations</strong> lists every place stock is kept: the lots, batches and samples in each, and what they are worth. A row opens the location, where you can move things, rename it, or print a label; scanning the label opens it again. <strong>No location</strong> holds the lots and batches nobody has placed yet."),
  rows: _locRows, stats: _locStats,
  kpis: (stats) => [
    { label: flMsg('ui.page.locations', null, "Locations"), value: stats.total, tone: 'neutral', clearAll: true },
    { label: flMsg('ui.loc.not_placed', null, "Not placed"), value: stats.unplaced, tone: 'amber', key: 'none' },
    { label: flMsg('ui.loc.with_expired', null, "With expired stock"), value: stats.expired, tone: 'red', key: 'expired' },
    { label: flMsg('ui.loc.with_hold', null, "With stock on hold"), value: stats.held, tone: 'amber', key: 'held' },
  ],
  kpiPredicate: { none: r => r.none, expired: r => r.expired, held: r => r.heldCount > 0 },
  sortMeta: { stringCols: ['name', 'nearestExpiry'] },
  sort(rows) { return _invEngSort(this, rows); },
  colLabels: { name: flMsg('ui.col.location', null, "Location"), lotCount: flMsg('ui.col.lots', null, "Lots"), batchCount: flMsg('ui.col.batches', null, "Batches"), sampleCount: flMsg('ui.col.samples', null, "Samples"), itemCount: flMsg('ui.col.items', null, "Items"), value: flMsg('ui.col.value', null, "Value"), nearestExpiry: flMsg('ui.col.nearest_expiry', null, "Nearest Expiry") },
  facets: [],
  sourceControl: false,
  groupOptions: [{ value: 'none', label: flMsg('ui.common.none', null, "None") }],
  groupKey: () => '',
  smartView: _smartLocView, smartVocab: _smartLocVocab,
  substringFields: ['name'],
  searchHelp: flMsg('ui.loc.help_search', null, "<strong>Search &amp; filter</strong><div style='margin-top:4px'>Free text matches the location's name. Or write a query.</div><div style='margin-top:8px'><b>Try:</b></div><div>• lots &gt; 0 AND batches == 0</div><div>• expired == true</div><div style='margin-top:8px;opacity:.8'>Fields: name, lots, batches, samples, items, value, expiry, expired, held, none. Operators: &gt; &lt; &gt;= &lt;= == != AND OR NOT contains</div>"),
  rowClickJs: r => _locOpenJs(r), rowActions: _locRowActions,
  rowBadge: r => r.none ? ' <span style="font-size:11px;font-weight:400;color:var(--text-muted,#64748b)">' + flMsg('ui.loc.lots_batches', null, "(lots and batches)") + '</span>' : '',
  cardHero: r => ({ col: 'itemCount', label: flMsg('ui.col.items', null, "Items"), html: `<span>${r.itemCount}</span>` }),
  emptyText: st => st.search ? flMsg('ui.loc.empty_search', null, "No locations match these filters.") : flMsg('ui.loc.empty_none', null, "No stock yet. Receive a lot or make a batch, give it a location, and it shows up here."),
};

if (typeof _INV_CFGS !== 'undefined') _INV_CFGS.locations = LOC_CFG;
if (typeof _INV_COL_ALIGN !== 'undefined') Object.assign(_INV_COL_ALIGN, { sampleCount: 'right', itemCount: 'right' });
if (typeof _INV_CELL !== 'undefined') Object.assign(_INV_CELL, {
  sampleCount: (r) => r.sampleCount ? `<span style="color:var(--text-muted,#64748b)">${r.sampleCount}</span>` : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>',
  itemCount: (r) => `<span style="font-variant-numeric:tabular-nums">${r.itemCount}</span>`,
});
function renderLocations() { renderInvList(LOC_CFG); }

// ---- A location's page -------------------------------------------------------
let _locDetailName = null;
// The page's search text and type filter (Jun, 9 Dec): kept while you stay on one location, cleared on another.
let _locDetailQ = '', _locDetailKind = '';
const _LOC_KIND_LABEL = { lot: flMsg('ui.col.lot', null, "Lot"), batch: flMsg('ui.col.batch', null, "Batch"), sample: flMsg('ui.col.sample', null, "Sample") };
const _LOC_KIND_ORDER = { lot: 0, batch: 1, sample: 2 };

function _locItemOpenJs(it) {
  if (it.kind === 'lot') return `_locOpenLot('${escJsAttr(it.id)}')`;
  if (it.kind === 'batch') return `_openBatchStock('${escJsAttr(it.id)}')`;
  return `navigate('sample-detail','${escJsAttr(it.id)}')`;
}
function _locOpenLot(lotId) {
  const l = typeof getLot === 'function' ? getLot(lotId) : (db.lots || []).find(x => x.id === lotId);
  if (!l) return;
  if (typeof _bcFlagLotFlash === 'function') _bcFlagLotFlash(l.id, l.ingredientId);
  navigate('ingredient-detail', l.ingredientId);
}
function _locQtyHtml(it) {
  if (it.qty == null) return '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
  return typeof _invQtyScaled === 'function' ? _invQtyScaled(it.qty, it.unit) : esc(String(+it.qty.toFixed(3)) + ' ' + (it.unit || ''));
}
function _locItemsAt(name) {
  const key = flLocNorm(name);
  return flLocItems().filter(it => it.loc === key && (key || it.kind !== 'sample'))
    .sort((a, b) => (_LOC_KIND_ORDER[a.kind] - _LOC_KIND_ORDER[b.kind]) || String(a.name).localeCompare(String(b.name)) || String(a.uid).localeCompare(String(b.uid)));
}

function renderLocationDetail(name) {
  if (typeof _inventoryFeatureOn === 'function' && !_inventoryFeatureOn()) { navigate('locations'); return; }
  const key = flLocNorm(name);
  if (_locDetailName !== key) { _locDetailQ = ''; _locDetailKind = ''; }
  _locDetailName = key;
  // The table sorts and resizes like the app's other tables (Jun, 9 Dec): thSort headers, widths kept.
  const _kg = it => { if (it.qty == null) return null; const k = typeof quantityToKg === 'function' ? quantityToKg(+it.qty, it.unit || '') : null; return k == null ? +it.qty : k; };
  const _raw = _locItemsAt(key);
  const items = typeof sortData === 'function' ? sortData(_raw, 'locItems', (it, col) =>
    col === 'kind' ? _LOC_KIND_ORDER[it.kind] : col === 'uid' ? it.uid || '' : col === 'name' ? it.name || ''
      : col === 'qty' ? _kg(it) : col === 'expiry' ? it.expiry || '' : col === 'value' ? it.value : '') : _raw;
  const can = _locCanMove();
  document.getElementById('page-title').innerHTML = esc(flLocLabel(key));
  document.getElementById('topbar-actions').innerHTML = `
    ${key ? `<button class="btn btn-secondary btn-sm" onclick="flPrintLocationLabels([${_locParamJs(key)}])">${(typeof ICON !== 'undefined' && ICON.print) || ''} ${flMsg('ui.loc.print_label', null, "Print label")}</button>` : ''}
    ${can && key ? `<button class="btn btn-secondary btn-sm" onclick="openLocationRenameModal(${_locParamJs(key)})">${flMsg('ui.loc.rename_merge', null, "Rename or merge…")}</button>` : ''}
    ${can && items.length ? `<button class="btn btn-primary btn-sm" onclick="openLocationMoveModal(${_locParamJs(key)})">${flMsg('ui.loc.move_everything', null, "Move everything…")}</button>` : ''}`;
  const ccy = typeof getDisplayCurrency === 'function' ? getDisplayCurrency() : 'USD';
  const today = typeof flTodayIso === 'function' ? flTodayIso() : '';
  const counts = { lot: 0, batch: 0, sample: 0 };
  let value = null;
  items.forEach(it => { counts[it.kind]++; if (it.value != null && isFinite(it.value)) value = (value || 0) + it.value; });
  const summary = [counts.lot && (counts.lot === 1 ? flMsg('ui.loc.summary_lot_one', { n: counts.lot }, `${counts.lot} lot`) : flMsg('ui.loc.summary_lot_many', { n: counts.lot }, `${counts.lot} lots`)), counts.batch && (counts.batch === 1 ? flMsg('ui.loc.summary_batch_one', { n: counts.batch }, `${counts.batch} batch`) : flMsg('ui.loc.summary_batch_many', { n: counts.batch }, `${counts.batch} batches`)), counts.sample && (counts.sample === 1 ? flMsg('ui.loc.summary_sample_one', { n: counts.sample }, `${counts.sample} sample`) : flMsg('ui.loc.summary_sample_many', { n: counts.sample }, `${counts.sample} samples`))].filter(Boolean).join(' · ');
  const th = (col, t, right) => typeof thSort === 'function' ? thSort('locItems', col, t, right ? 'text-align:right;' : '') : `<th data-col="${col}"${right ? ' style="text-align:right"' : ''}>${t}</th>`;
  const rows = items.map(it => {
    const exp = it.expiry ? `<span style="${today && it.expiry < today ? 'color:var(--dk-red-fg, #b91c1c);font-weight:600' : ''}">${esc(it.expiry)}</span>` : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
    const _q = [_LOC_KIND_LABEL[it.kind], it.uid, it.name].join(' ').toLowerCase();
    return `<tr data-row-id="${esc('loc-' + it.kind + '-' + it.id)}" data-return-flash data-q="${esc(_q)}" data-kind="${it.kind}"${today && it.expiry && it.expiry < today ? ' data-expired="1"' : ''}${it.held ? ' data-held="1"' : ''} style="cursor:pointer" onclick="${_locItemOpenJs(it)}">
      ${can ? `<td data-col="chk" style="width:26px" onclick="event.stopPropagation()"><input type="checkbox" class="loc-chk" data-kind="${it.kind}" data-id="${esc(it.id)}" onchange="_locChkSync()" style="width:14px;height:14px;accent-color:var(--primary);cursor:pointer" aria-label="${esc(flMsg('ui.loc.select_item', { item: it.uid || it.name }, 'Select ' + (it.uid || it.name)))}" /></td>` : ''}
      <td data-col="kind" style="color:var(--text-muted)">${_LOC_KIND_LABEL[it.kind]}</td>
      <td data-col="uid"><span style="font-family:monospace;font-size:12px">${esc(it.uid || '—')}</span>${it.held ? ' <span style="font-size:10.5px;font-weight:600;padding:1px 7px;border-radius:10px;background:var(--dk-amber-bg, #fef3c7);color:var(--dk-amber-fg, #92400e)">' + flMsg('ui.inv.on_hold', null, "On hold") + '</span>' : ''}</td>
      <td data-col="name"><a style="color:var(--primary);font-weight:600">${esc(it.name || '—')}</a></td>
      <td data-col="qty" style="text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums">${_locQtyHtml(it)}</td>
      <td data-col="expiry" style="white-space:nowrap">${exp}</td>
      <td data-col="value" class="fl-cost" style="text-align:right;white-space:nowrap">${typeof _invMoney === 'function' ? _invMoney(it.value, ccy) : (it.value != null ? esc(String(it.value)) : '—')}</td>
    </tr>`;
  }).join('');
  const empty = key
    ? flMsg('ui.loc.empty_here', null, "Nothing is stored here now. Lots, batches and samples moved here show up on this page.")
    : flMsg('ui.loc.empty_unplaced', null, "Every lot and batch with stock has a location.");
  document.getElementById('content').innerHTML = `
    <div class="breadcrumb">
      <a onclick="navigate('locations')">${flMsg('ui.page.locations', null, "Locations")}</a>
      <span class="sep">›</span>
      <span>${esc(flLocLabel(key))}</span>
    </div>
    <div class="card" style="margin-bottom:12px"><div class="card-body" style="display:flex;gap:24px;flex-wrap:wrap;align-items:baseline;font-size:13px">
      <div><span style="color:var(--text-muted)">${flMsg('ui.loc.stored_here', null, "Stored here:")}</span> <strong>${summary || flMsg('ui.loc.nothing', null, "nothing")}</strong></div>
      ${value != null ? `<div class="fl-cost"><span style="color:var(--text-muted)">${flMsg('ui.loc.value_label', null, "Value:")}</span> <strong>${typeof _invMoney === 'function' ? _invMoney(value, ccy) : esc(String(value))}</strong></div>` : ''}
      ${!key ? '<div style="color:var(--text-muted)">' + flMsg('ui.loc.unplaced_hint', null, "Lots and batches with stock that have no location yet. Tick them and Move to place them.") + '</div>' : ''}
    </div></div>
    <div class="card" style="padding:0;overflow:hidden">
      ${items.length > 1 ? _locToolbarHtml(items, today) : ''}
      ${can && items.length ? `<div id="loc-sel-bar" style="display:none;align-items:center;gap:10px;padding:8px 12px;border-bottom:1px solid var(--border);background:var(--dk-subtle, #f8fafc);font-size:13px"><span id="loc-sel-n"></span><button class="btn btn-primary btn-sm" onclick="openLocationMoveModal(${_locParamJs(key)}, _locChecked())">${flMsg('ui.loc.move_selected', null, "Move selected…")}</button></div>` : ''}
      ${items.length ? `<div class="table-wrap"><table id="loc-items-table" class="resizable-cols" data-no-freeze>
        <thead><tr>
          ${can ? `<th data-col="chk" style="width:26px"><input type="checkbox" id="loc-chk-all" onchange="_locChkAll(this.checked)" aria-label="${flMsg('ui.loc.select_all', null, "Select all")}" style="width:14px;height:14px;accent-color:var(--primary);cursor:pointer" /></th>` : ''}
          ${th('kind', flMsg('ui.col.type', null, "Type"))}${th('uid', flMsg('ui.col.id', null, "ID"))}${th('name', flMsg('ui.col.name', null, "Name"))}${th('qty', flMsg('ui.col.quantity', null, "Quantity"), true)}${th('expiry', flMsg('ui.col.expiry', null, "Expiry"))}${th('value', flMsg('ui.col.value', null, "Value"), true).replace('<th ', '<th class="fl-cost" ')}
        </tr></thead><tbody>${rows}</tbody></table></div>`
      : `<div style="padding:28px;text-align:center;color:var(--text-muted);font-size:13px">${empty}</div>`}
      ${items.length ? '<div id="loc-no-match" style="display:none;padding:22px;text-align:center;color:var(--text-muted);font-size:13px">' + flMsg('ui.loc.nothing_match', null, "Nothing here matches.") + '</div>' : ''}
    </div>`;
  if (items.length) _locApplyFilter();
  if (items.length && typeof applyColConfig === 'function') requestAnimationFrame(() => applyColConfig('loc-items-table', 'locItems'));
}
function _locToolbarHtml(items, today) {
  const n = p => items.filter(p).length;
  const opts = [['', flMsg('ui.common.all', null, "All"), items.length], ['lot', flMsg('ui.col.lots', null, "Lots"), n(i => i.kind === 'lot')], ['batch', flMsg('ui.col.batches', null, "Batches"), n(i => i.kind === 'batch')], ['sample', flMsg('ui.col.samples', null, "Samples"), n(i => i.kind === 'sample')],
    ['expired', flMsg('ui.loc.expired', null, "Expired"), n(i => today && i.expiry && i.expiry < today)], ['held', flMsg('ui.inv.on_hold', null, "On hold"), n(i => i.held)]].filter(o => o[0] === '' || o[2] > 0);
  if (_locDetailKind && !opts.some(o => o[0] === _locDetailKind)) _locDetailKind = '';
  const seg = ([v, label, c]) => `<button type="button" class="fl-seg${_locDetailKind === v ? ' on' : ''}" data-v="${v}" onclick="_locSetKind('${v}')">${label} ${c}</button>`;
  return `<div id="loc-tools" class="ing-toolbar" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:8px 12px;border-bottom:1px solid var(--border)">
    <span class="ing-search-wrap" style="flex:0 1 320px"><input id="loc-items-search" type="text" placeholder="${flMsg('ui.loc.search_placeholder', null, "Search")}" value="${esc(_locDetailQ)}" oninput="_locDetailQ=this.value;_locApplyFilter()" aria-label="${flMsg('ui.loc.search_aria', null, "Search what is stored here")}" /><button type="button" class="ing-search-clear" onclick="_locDetailQ='';document.getElementById('loc-items-search').value='';_locApplyFilter()" aria-label="${flMsg('ui.ing.clear_search', null, "Clear search")}">✕</button></span>
    ${opts.length > 2 ? `<span class="fl-seg-group sm" role="group" aria-label="${flMsg('ui.loc.show', null, "Show")}">${opts.map(seg).join('')}</span>` : ''}
  </div>`;
}
function _locSetKind(v) {
  _locDetailKind = v || '';
  document.querySelectorAll('#loc-tools .fl-seg').forEach(b => b.classList.toggle('on', b.dataset.v === _locDetailKind));
  _locApplyFilter();
}
// Hides rows that don't match (no redraw, so the search box keeps focus); a hidden row is unticked.
function _locApplyFilter() {
  const words = String(_locDetailQ || '').toLowerCase().split(/\s+/).filter(Boolean), k = _locDetailKind;
  let shown = 0;
  document.querySelectorAll('#loc-items-table tbody tr').forEach(tr => {
    const ok = words.every(w => (tr.dataset.q || '').includes(w))
      && (!k || (k === 'expired' ? tr.dataset.expired === '1' : k === 'held' ? tr.dataset.held === '1' : tr.dataset.kind === k));
    tr.style.display = ok ? '' : 'none';
    if (ok) shown++; else { const c = tr.querySelector('.loc-chk'); if (c) c.checked = false; }
  });
  const t = document.getElementById('loc-items-table'), nm = document.getElementById('loc-no-match');
  if (t) t.style.display = shown ? '' : 'none';
  if (nm) nm.style.display = shown ? 'none' : '';
  if (typeof _locChkSync === 'function' && document.getElementById('loc-sel-bar')) _locChkSync();
}
function _locChecked() {
  return [...document.querySelectorAll('.loc-chk:checked')].map(c => ({ kind: c.dataset.kind, id: c.dataset.id }));
}
function _locChkSync() {
  const all = document.querySelectorAll('#loc-items-table tbody tr:not([style*="display: none"]) .loc-chk'), n = _locChecked().length;
  const bar = document.getElementById('loc-sel-bar'), lbl = document.getElementById('loc-sel-n'), head = document.getElementById('loc-chk-all');
  if (bar) bar.style.display = n ? 'flex' : 'none';
  if (lbl) lbl.textContent = flMsg('ui.loc.n_selected', { n }, `${n} selected`);
  if (head) { head.checked = n > 0 && n === all.length; head.indeterminate = n > 0 && n < all.length; }
}
function _locChkAll(on) { document.querySelectorAll('#loc-items-table tbody tr:not([style*="display: none"]) .loc-chk').forEach(c => { c.checked = !!on; }); _locChkSync(); }

// ---- Move --------------------------------------------------------------------
// Moves items (default: everything at `from`) to a new place. Lots keep a log on the lot; batches a ledger 'move'
// entry, as the batch's own Move does; samples change their storage field (the audit trail records it).
function flLocMoveItems(items, to, opts) {
  const dest = flLocNorm(to);
  const o = opts || {};
  const date = o.date || flTodayIso();
  const note = String(o.note || '').trim();
  const by = (typeof flMyName === 'function' && flMyName()) || '';
  let moved = 0;
  (items || []).forEach(({ kind, id }) => {
    if (kind === 'lot') {
      const l = typeof getLot === 'function' ? getLot(id) : (db.lots || []).find(x => x.id === id);
      if (!l) return;
      const from = flLocNorm(l.location);
      if (from === dest) return;
      const log = (Array.isArray(l.locationLog) ? l.locationLog : []).concat([{ ts: date, from, to: dest, by, ...(note ? { note } : {}) }]).slice(-50);
      if (typeof updateLot === 'function') updateLot(id, { location: dest || null, locationLog: log }, { summary: `Moved lot "${l.lotNumber || l.uid}" from ${flLocLabel(from)} to ${flLocLabel(dest)}${note ? ' · ' + note : ''}` });
      moved++;
    } else if (kind === 'batch') {
      const b = typeof getBatch === 'function' ? getBatch(id) : (db.batches || []).find(x => x.id === id);
      if (!b) return;
      const from = flLocNorm(b.location);
      if (from === dest) return;
      // One trail entry, the movement's ("Moved A → B"), which also saves and syncs: not an extra "Updated batch".
      b.location = dest; b.updatedAt = typeof now === 'function' ? now() : new Date().toISOString();
      if (typeof _batchRecordMovement === 'function') _batchRecordMovement(b.id, { kind: 'move', delta: null, unit: b.unit || '', ts: date, note, from, to: dest });
      moved++;
    } else if (kind === 'sample') {
      const s = (db.samples || []).find(x => x && x.id === id);
      if (!s || flLocNorm(s.storageLocation) === dest) return;
      if (typeof updateSample === 'function') updateSample(id, { storageLocation: dest }, { summary: `Moved sample "${s.uid}" from ${flLocLabel(flLocNorm(s.storageLocation))} to ${flLocLabel(dest)}${note ? ' · ' + note : ''}` });
      moved++;
    }
  });
  return moved;
}

function openLocationMoveModal(from, picked) {
  const key = flLocNorm(from);
  const items = (Array.isArray(picked) && picked.length) ? picked : _locItemsAt(key).map(it => ({ kind: it.kind, id: it.id }));
  if (!items.length) { if (typeof toast === 'function') toast(flMsg('ui.loc.nothing_to_move', null, "Nothing to move.")); return; }
  if (typeof showModal !== 'function') return;
  const n = items.length;
  const today = typeof flTodayIso === 'function' ? flTodayIso() : '';
  const list = typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('locmv-list', 'batches.location lots.location samples.storageLocation') : '';
  showModal(n === 1 ? flMsg('ui.loc.move_title_one', { n }, `Move ${n} item`) : flMsg('ui.loc.move_title_many', { n }, `Move ${n} items`), `
    <div style="font-size:12.5px;color:var(--text-muted);margin:0 0 12px">${flMsg('ui.loc.from_label', null, "From")} <strong>${esc(flLocLabel(key))}</strong></div>
    <div style="margin-bottom:12px">
      <label style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">${flMsg('ui.loc.to_label', null, "To")}</label>
      <input id="locmv-to" list="locmv-list" autocomplete="off" placeholder="${flMsg('ui.loc.dest_placeholder', null, "e.g. Fridge #2")}" style="width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:14px" />${list}
    </div>
    <div style="display:flex;gap:12px;flex-wrap:wrap">
      <div style="margin-bottom:12px">
        <label style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">${flMsg('ui.col.date', null, "Date")}</label>
        <input id="locmv-date" type="date" value="${today}" style="padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:14px" />
      </div>
      <div style="flex:1;min-width:200px;margin-bottom:12px">
        <label style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">${flMsg('ui.loc.note_label', null, "Note")} <span style="font-weight:400;color:var(--text-muted,#64748b)">${flMsg('ui.loc.optional', null, "(optional)")}</span></label>
        <input id="locmv-note" placeholder="${flMsg('ui.loc.note_placeholder', null, "Reason, transfer ref…")}" style="width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:14px" />
      </div>
    </div>`, () => {
    const to = flLocNorm((document.getElementById('locmv-to') || {}).value);
    if (!to) { typeof flRefuse === 'function' ? flRefuse('Enter where it goes.', 'locmv-to') : toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.locations.message.toast.34c8a2beed", { defaultValue: "Enter where it goes." }) : ('Enter where it goes.'))); return false; }
    const moved = flLocMoveItems(items, to, { date: (document.getElementById('locmv-date') || {}).value, note: (document.getElementById('locmv-note') || {}).value });
    if (typeof toast === 'function') toast(moved ? (moved === 1 ? flMsg('ui.loc.moved_one', { n: moved, to }, `✓ Moved ${moved} item to ${to}.`) : flMsg('ui.loc.moved_many', { n: moved, to }, `✓ Moved ${moved} items to ${to}.`)) : flMsg('ui.loc.already_at', { to }, `Already at ${to}. Nothing moved.`));
    _locRerender(to);
  }, false, null, flMsg('ui.loc.move', null, "Move"));
  setTimeout(() => { const i = document.getElementById('locmv-to'); if (i) i.focus(); }, 30);
}
// After a change: the list redraws; a location page follows its stock if it emptied (rename) or stays.
function _locRerender(dest) {
  if (typeof currentView === 'undefined') return;
  if (currentView === 'locations' && typeof renderLocations === 'function') renderLocations();
  else if (currentView === 'location-detail') {
    const here = _locDetailName;
    if (here && !_locItemsAt(here).length && dest != null && here !== flLocNorm(dest)) navigate('location-detail', flLocNorm(dest));
    else renderLocationDetail(here);
  }
}

// ---- Rename / merge ------------------------------------------------------------
// Renames a place on every record that names it, stock or not (an empty lot keeps its last place too). Not a move:
// nothing changed shelves, so batches get no ledger row and lots no log entry. Typing an existing name merges.
function flLocRename(from, to) {
  const a = flLocNorm(from), b = flLocNorm(to);
  if (!a || !b || a === b) return 0;
  let n = 0;
  (db.lots || []).forEach(l => { if (_locLive(l) && flLocNorm(l.location) === a && typeof updateLot === 'function') { updateLot(l.id, { location: b }, { summary: `Renamed location of lot "${l.lotNumber || l.uid}": ${a} → ${b}` }); n++; } });
  (db.batches || []).forEach(x => { if (_locLive(x) && flLocNorm(x.location) === a && typeof updateBatch === 'function') { updateBatch(x.id, { location: b }, { summary: `Renamed location of batch "${x.uid}": ${a} → ${b}` }); n++; } });
  (db.samples || []).forEach(s => { if (_locLive(s) && flLocNorm(s.storageLocation) === a && typeof updateSample === 'function') { updateSample(s.id, { storageLocation: b }, { summary: `Renamed location of sample "${s.uid}": ${a} → ${b}` }); n++; } });
  return n;
}
function _locKnownNames() {
  const set = new Set();
  (db.lots || []).forEach(l => { if (_locLive(l) && flLocNorm(l.location)) set.add(flLocNorm(l.location)); });
  (db.batches || []).forEach(x => { if (_locLive(x) && flLocNorm(x.location)) set.add(flLocNorm(x.location)); });
  (db.samples || []).forEach(s => { if (_locLive(s) && flLocNorm(s.storageLocation)) set.add(flLocNorm(s.storageLocation)); });
  return set;
}
function openLocationRenameModal(from) {
  const key = flLocNorm(from);
  if (!key || typeof showModal !== 'function') return;
  const list = typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('locrn-list', 'batches.location lots.location samples.storageLocation') : '';
  showModal(flMsg('ui.loc.rename_title', { name: esc(key) }, 'Rename ' + esc(key)), `
    <div style="margin-bottom:6px">
      <label style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">${flMsg('ui.loc.new_name', null, "New name")}</label>
      <input id="locrn-to" list="locrn-list" autocomplete="off" value="${esc(key)}" oninput="_locRenameHint(${_locParamJs(key)})" style="width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:14px" />${list}
    </div>
    <div id="locrn-hint" style="font-size:12px;color:var(--text-muted,#64748b);min-height:16px">${flMsg('ui.loc.rename_hint', null, "Every lot, batch and sample here takes the new name.")}</div>`, () => {
    const to = flLocNorm((document.getElementById('locrn-to') || {}).value);
    if (!to) { typeof flRefuse === 'function' ? flRefuse('Enter a name.', 'locrn-to') : toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.locations.message.toast.acebebd7b6", { defaultValue: "Enter a name." }) : ('Enter a name.'))); return false; }
    if (to === key) return;
    const merge = _locKnownNames().has(to);
    const n = flLocRename(key, to);
    if (typeof toast === 'function') toast((merge ? flMsg('ui.loc.toast_merged', { name: to }, '✓ Merged into ' + to) : flMsg('ui.loc.toast_renamed', { name: to }, '✓ Renamed to ' + to)) + ' (' + (n === 1 ? flMsg('ui.loc.records_one', { n }, `${n} record`) : flMsg('ui.loc.records_many', { n }, `${n} records`)) + ').');
    if (typeof currentView !== 'undefined' && currentView === 'location-detail') navigate('location-detail', to);
    else _locRerender(to);
  }, false, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.locations.dialog.modal.3bfd356690", { defaultValue: "Rename" }) : ('Rename')));
  setTimeout(() => { const i = document.getElementById('locrn-to'); if (i) { i.focus(); i.select(); } }, 30);
}
function _locRenameHint(from) {
  const to = flLocNorm((document.getElementById('locrn-to') || {}).value);
  const h = document.getElementById('locrn-hint'); if (!h) return;
  h.textContent = (to && to !== flLocNorm(from) && _locKnownNames().has(to))
    ? flMsg('ui.loc.exists_merge', { name: to }, `${to} already exists: the two become one.`) : flMsg('ui.loc.rename_hint', null, "Every lot, batch and sample here takes the new name.");
}

// ---- Labels ------------------------------------------------------------------
function flLocScanPayload(name) { return FL_LOC_SCAN_PREFIX + flLocNorm(name); }
function flLocFromScan(raw) {
  const t = String(raw || '').trim();
  return t.toUpperCase().startsWith(FL_LOC_SCAN_PREFIX) ? flLocNorm(t.slice(FL_LOC_SCAN_PREFIX.length)) : null;
}
function flPrintLocationLabels(names) {
  const list = (names || []).map(flLocNorm).filter(Boolean);
  if (!list.length) return;
  if (typeof openLabelPrintModal === 'function') openLabelPrintModal('location', list);
  else if (typeof printBarcodeLabels === 'function') printBarcodeLabels('location', list);
}
