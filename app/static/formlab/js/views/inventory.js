var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// INVENTORY DATA + CONFIGS. The rendering lives in the shared engine
// (js/views/inventory-engine.js, `renderInvList(cfg)`). This file owns:
//   • the data builders (ingredient rows, product rows, the roll-up, stats),
//   • the Overview + Materials view CONFIGS (which rows / columns / KPIs /
//     facets each shows), and
//   • Overview's actions (reorder list, stocktake, bulk set-reorder).
// Finished Goods has its own config in js/views/finished-goods.js.
// The whole subsystem is Pro (2026-09-02) → Free gets a teaser-lock.
// See docs/INVENTORY_PRO_GATING_PLAN.md.
// ============================================================

const _INV_EXPIRING_DAYS = 30;
const _INV_RUNOUT_DAYS = 14;
const _INV_BURN_WINDOW_DAYS = 90;

// Only these reasons are material actually USED. Corrections, absolute sets and
// lot-delete write-offs also lower stock but say nothing about draw-down rate —
// counting them let one bad write-off (the 1e291 lb lot, 2026-09-20) forecast a
// 0-day runout for 90 days that no balance repair could clear. Reversals and
// refunds are listed too so they NET against the draw they undo.
const _INV_USAGE_REASONS = new Set([
  'batch', 'batch-adjust', 'batch-reverse', 'batch-restore',
  'batch-add', 'batch-add-reverse', 'batch-add-restore',
  'sample', 'sample-reverse', 'sample-restore',
  'consume',
  'restricted-use',   // SM1 (0159): a restricted project's use, rolled up for people outside it
]);

// Net usage per ingredient over a trailing window: Map id → { qty, n }, where n
// counts the draw-downs behind it. Feeds "days of stock" (burn-rate).
function _invConsumptionByIngredient(windowDays) {
  const since = Date.now() - (windowDays || _INV_BURN_WINDOW_DAYS) * 86400000;
  const usage = new Map();
  (db.stockMovements || []).forEach(m => {
    if (!m || !m.ingredientId || !_INV_USAGE_REASONS.has(m.reason)) return;
    const d = Number(m.delta);
    if (!isFinite(d) || d === 0) return;
    const t = Date.parse(m.at);
    if (!isFinite(t) || t < since) return;
    const u = usage.get(m.ingredientId) || { qty: 0, n: 0 };
    u.qty -= d;
    if (d < 0) u.n++;
    usage.set(m.ingredientId, u);
  });
  return usage;
}

// On-hand → kg (mass units directly; volume via the ingredient's density).
function _invQtyToKg(qty, unit, ing) {
  if (unit && typeof MASS_TO_KG !== 'undefined' && (unit in MASS_TO_KG)) return qty * MASS_TO_KG[unit];
  const VOL_TO_L = { mL: 0.001, ml: 0.001, L: 1, l: 1, 'µL': 1e-6, uL: 1e-6 };
  if (unit && (unit in VOL_TO_L)) {
    const kgPerL = (typeof _densityToKgPerL === 'function') ? _densityToKgPerL(ing.density, ing.densityUnit) : null;
    if (kgPerL) return qty * VOL_TO_L[unit] * kgPerL;
  }
  // Wicks stocked in pieces, by the ingredient's weight per piece (2 Dec).
  if (typeof flIsPieceUnit === 'function' && flIsPieceUnit(unit)) { const pk = flPieceMassKg(ing && ing.unitMass); if (pk != null) return qty * pk; }
  return null;
}

// Value of one ingredient's on-hand stock, in the workspace DISPLAY currency.
function _invStockValue(ing, onHand, stockUnit, displayCcy) {
  if (onHand == null || !isFinite(onHand) || onHand <= 0) return null;
  if (!ing.cost || ing.cost.value == null || ing.cost.value === '') return null;
  const perKgOwn = (typeof costPerKgInOwnCurrency === 'function') ? costPerKgInOwnCurrency(ing.cost, ing.density, ing.densityUnit, ing.unitMass) : null;
  if (perKgOwn == null) return null;
  const perKgDisp = (typeof convertCurrencySync === 'function') ? convertCurrencySync(perKgOwn, ing.cost.currency || 'USD', displayCcy) : null;
  if (perKgDisp == null) return null;
  const kg = _invQtyToKg(onHand, stockUnit, ing);
  if (kg == null) return null;
  return perKgDisp * kg;
}

// On-hand value from ACTUAL lot costs: Σ (lot remaining × lot unit cost), each
// converted to the display currency. Returns null when no lot carries a unit
// cost. Preferred over the generic per-kg estimate when an ingredient's lots are
// all costed and account for its on-hand (Phase 3 Slice 4 — real, paid cost).
function _invLotStockValue(lots, displayCcy) {
  if (!Array.isArray(lots) || !lots.length) return null;
  let total = 0, any = false;
  for (const l of lots) {
    const v = (typeof _lotValueInDisplayCcy === 'function') ? _lotValueInDisplayCcy(l, displayCcy) : null;
    if (v == null) continue;
    total += v; any = true;
  }
  return any ? total : null;
}

// ---- Source: ingredients (raw materials) ----------------------------------
function _invIngredientRows() {
  const displayCcy = (typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD';
  const nowMs = Date.now();
  const lotsByIng = new Map();
  (db.lots || []).forEach(l => {
    if (!l || l._trashed || l.deletedAt || !l.ingredientId || l.status === 'disposed') return;
    if (!lotsByIng.has(l.ingredientId)) lotsByIng.set(l.ingredientId, []);
    lotsByIng.get(l.ingredientId).push(l);
  });
  const consumedByIng = _invConsumptionByIngredient(_INV_BURN_WINDOW_DAYS);
  // Every lot's number and id, disposed ones too, so the search finds a lot by its number (recall sim, 27 Nov:
  // "BIT-9912" found nothing; the supplier's notice names the lot, not the ingredient).
  const lotNosByIng = new Map();
  (db.lots || []).forEach(l => {
    if (!l || l._trashed || l.deletedAt || !l.ingredientId) return;
    lotNosByIng.set(l.ingredientId, ((lotNosByIng.get(l.ingredientId) || '') + ' ' + [l.lotNumber, l.uid].filter(Boolean).join(' ')).trim());
  });
  return (db.ingredients || []).filter(i => i && !i._trashed && !i.deletedAt).map(i => {
    const lots = lotsByIng.get(i.id) || [];
    const onHand = (i.stockOnHand != null && i.stockOnHand !== '') ? Number(i.stockOnHand) : null;
    const reorder = (i.reorderThreshold != null && i.reorderThreshold !== '') ? Number(i.reorderThreshold) : null;
    const lotBalance = lots.reduce((s, l) => s + (isFinite(Number(l.qtyRemaining)) ? Number(l.qtyRemaining) : 0), 0);
    const heldQty = lots.filter(l => l.status === 'hold').reduce((s, l) => s + Math.max(0, Number(l.qtyRemaining) || 0), 0);
    // Only lots that still hold material can expire ON you: an empty lot's date
    // kept the ingredient flagged Expired forever (and no disposal cleared it).
    const expiries = lots.filter(l => (parseFloat(l.qtyRemaining) || 0) > 0).map(l => Date.parse(l.expiryDate)).filter(isFinite);
    const nearestMs = expiries.length ? Math.min(...expiries) : null;
    const lowStock = _isLowStock(i);   // the shared rule (js/inventory.js): 0 or below on hand, or at / below Reorder at
    const usage = consumedByIng.get(i.id);
    const perDay = usage && usage.qty > 0 ? usage.qty / _INV_BURN_WINDOW_DAYS : 0;
    const usageCount = usage ? usage.n : 0;
    const daysOfStock = (perDay > 0 && onHand != null && onHand > 0) ? Math.floor(onHand / perDay) : null;
    // Value at ACTUAL lot cost when every lot is costed and the lots account for
    // on-hand (exact, what you paid); otherwise the generic per-kg cost estimate.
    const _allLotsCosted = lots.length > 0 && lots.every(l => l.unitCost != null && isFinite(parseFloat(l.unitCost)));
    const _lotsCoverOnHand = onHand != null && Math.abs(lotBalance - onHand) < 1e-4;
    const _useLotActual = _allLotsCosted && _lotsCoverOnHand;
    // Some lots priced (dogfooding 11 Dec: Glycerin's GLY-2412 cost $1.50, L1002 had no price, so all of it was valued
    // at the new $1.80 and disposing the $36 drum took $43 off): the priced lots at what they cost, the rest of on-hand
    // at the current cost. 'mixed'.
    const _priced = lots.filter(l => l.unitCost != null && l.unitCost !== '' && isFinite(parseFloat(l.unitCost)) && (!l.unit || !i.stockUnit || l.unit === i.stockUnit));
    const _pricedQty = _priced.reduce((s2, l) => s2 + Math.max(0, Number(l.qtyRemaining) || 0), 0);
    const _usePart = !_useLotActual && _priced.length > 0 && onHand != null && onHand > 0 && _pricedQty <= onHand + 1e-4;
    let value, valueBasis;
    if (_useLotActual) { value = _invLotStockValue(lots, displayCcy); valueBasis = 'actual'; }
    else if (_usePart) {
      const own = _invLotStockValue(_priced, displayCcy);
      const restQty = Math.max(0, +(onHand - _pricedQty).toFixed(6));
      const rest = restQty > 0 ? _invStockValue(i, restQty, i.stockUnit, displayCcy) : 0;
      value = (own != null && rest != null) ? +(own + rest).toFixed(2) : _invStockValue(i, onHand, i.stockUnit, displayCcy);
      valueBasis = (own != null && rest != null) ? (restQty > 0 ? 'mixed' : 'actual') : 'estimate';
    } else { value = _invStockValue(i, onHand, i.stockUnit, displayCcy); valueBasis = 'estimate'; }
    // Basis marker: 'actual' when the value came from priced lots covering on-hand, 'mixed' when priced lots cover
    // part of it, else 'estimate' (the ingredient's current list cost). Null when unvalued.
    if (value == null) valueBasis = null;
    return {
      source: 'ingredient', id: i.id, uid: i.uid || '', name: i.name || '', family: i.family || '', lotNos: lotNosByIng.get(i.id) || '',
      supplier: i.supplier || '', onHand, stockUnit: i.stockUnit || '', reorder, perDay, usageCount, daysOfStock,
      value, valueCcy: displayCcy, valueBasis, valuePartial: false,
      lotCount: lots.length, lotBalance: lots.length ? +lotBalance.toFixed(4) : null,
      nearestExpiry: nearestMs != null ? new Date(nearestMs).toISOString().slice(0, 10) : null,
      daysToExpiry: nearestMs != null ? Math.floor((nearestMs - nowMs) / 86400000) : null,
      // kg per 1 stock unit — lets the engine sort quantity columns on a common
      // basis instead of the raw number (so 145 kg outranks 3630 g). Null for
      // count units, which have no mass equivalent.
      kgPerUnit: _invQtyToKg(1, i.stockUnit, i),
      tracked: onHand != null || lots.length > 0, lowStock, heldQty: +heldQty.toFixed(6),
    };
  }).map(_invNoValueForViewer);
}
// 0267: a Viewer the owner hides cost from gets rows with no value (so no column, no total, no dashboard figure).
function _invNoValueForViewer(r) {
  if (r && (typeof flCostHidden === 'function' && flCostHidden())) { r.value = null; r.valueBasis = null; r.valuePartial = false; }
  return r;
}

// ---- Source: finished goods (products) -------------------------------------
// A produced batch is stock of the formulation it makes — the batch is the lot.
// On-hand = Σ over its batches of the batch REMAINING (produced amount − sample
// pulls, from _computeSampleBudget). Read-only/computed; value + expiry are v2.
function _invProductRows() {
  if (typeof db === 'undefined' || !Array.isArray(db.batches)) return [];
  const byFormula = new Map();
  db.batches.forEach(b => {
    if (!b || b._trashed || b.deletedAt || !b.formulationId) return;
    // Planned / Failed / Cancelled batches hold no finished goods (flBatchHoldsStock, batch-stock.js).
    if (typeof flBatchHoldsStock === 'function' && !flBatchHoldsStock(b)) return;
    const budget = (typeof _computeSampleBudget === 'function') ? _computeSampleBudget(b.id, null, null) : null;
    if (!budget || budget.batchQty == null || !isFinite(budget.batchQty)) return;
    // On-hand must also subtract material drawn by CHILD (derived) sub-batches,
    // else a parent batch that spawned sub-batches over-counts — its material is
    // counted here AND again in each child's own product row. _computeBatchBudget
    // sums child-batch draws in the batch's own unit (same batchQty basis as the
    // sample budget), so remaining = batchQty − samples − child draws.
    let childConsumed = 0;
    if (typeof _computeBatchBudget === 'function') {
      const cb = _computeBatchBudget(b.id, null, null);
      if (cb && isFinite(cb.consumed)) childConsumed = cb.consumed;
    }
    // Finished-goods drawdown ledger (shipments / adjustments), batch-native, in
    // the batch's unit — the same basis as the sample + child draws above.
    let ledgerNet = 0;
    if (typeof _batchLedgerNet === 'function') {
      const _f = (typeof getFormulation === 'function') ? getFormulation(b.formulationId) : db.formulations.find(x => x.id === b.formulationId);
      const ln = _batchLedgerNet(b, budget.batchUnit || (b.unit || ''), _f);
      if (isFinite(ln)) ledgerNet = ln;
    }
    if (!byFormula.has(b.formulationId)) byFormula.set(b.formulationId, []);
    const _rem = Math.max(0, budget.remaining - childConsumed + ledgerNet);
    byFormula.get(b.formulationId).push({ batch: b, produced: budget.batchQty, remaining: (typeof flBatchSnapRemaining === 'function') ? flBatchSnapRemaining(_rem) : _rem, unit: budget.batchUnit || (b.unit || '') });
  });
  const displayCcy = (typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD';
  const rows = [];
  byFormula.forEach((batches, fid) => {
    const f0 = (typeof getFormulation === 'function') ? getFormulation(fid) : (db.formulations || []).find(x => x.id === fid);
    const f = (f0 && !f0._trashed && !f0.deletedAt) ? f0 : null;
    if (!f) return;
    // Roll-up display unit = the one whose batches hold the most total quantity
    // (converted to a common kg basis), NOT the most-common-by-count unit — so a
    // 300 kg batch wins over three gram-scale lab batches and the total reads in
    // kg. Count / non-convertible units fall back to their raw remaining as weight.
    const unitWeight = {};
    batches.forEach(x => {
      if (!x.unit) return;
      const kg = (typeof quantityToKg === 'function') ? quantityToKg(x.remaining, x.unit, f) : null;
      unitWeight[x.unit] = (unitWeight[x.unit] || 0) + ((kg != null && isFinite(kg)) ? kg : (parseFloat(x.remaining) || 0));
    });
    const stockUnit = Object.keys(unitWeight).sort((a, b) => unitWeight[b] - unitWeight[a])[0] || '';
    let onHand = 0;
    batches.forEach(x => {
      let q = x.remaining;
      if (x.unit && stockUnit && x.unit !== stockUnit && typeof convertQuantity === 'function') {
        const c = convertQuantity(x.remaining, x.unit, stockUnit, f);
        if (c != null && isFinite(c)) q = c;
      }
      onHand += q;
    });
    onHand = +onHand.toFixed(4);
    // Batches on hold (fgHold) with stock left: counted in on hand, but nothing can ship until released (28 Nov:
    // the On hold tile counted held lots only, never a held batch).
    let heldQty = 0, heldBatches = 0;
    batches.forEach(x => {
      if (!(x.remaining > 0) || typeof flBatchOnHold !== 'function' || !flBatchOnHold(x.batch)) return;
      let q = x.remaining;
      if (x.unit && stockUnit && x.unit !== stockUnit && typeof convertQuantity === 'function') {
        const c = convertQuantity(x.remaining, x.unit, stockUnit, f);
        if (c != null && isFinite(c)) q = c;
      }
      heldQty += q; heldBatches++;
    });
    const dates = batches.map(x => Date.parse(x.batch.preparedDate)).filter(isFinite);
    const latestMs = dates.length ? Math.max(...dates) : null;
    // Value: per-batch value summed — ACTUAL consumed-lot COGS where the batch drew
    // priced lots (Slice 3b), else the recipe estimate (formula cost/kg × remaining
    // kg). Sharing _batchStockValue keeps this roll-up, the formula Stock tab and
    // each batch's Value in agreement. Null when nothing can be priced.
    let value = null, valueBasis = null, valuePartial = false;
    if (typeof _batchStockValue === 'function') {
      let vSum = 0, anyVal = false, sawActual = false, sawEstimate = false, sawPartial = false;
      batches.forEach(x => {
        const v = _batchStockValue(x.batch, { produced: x.produced, remaining: x.remaining });
        if (!v || v.remainingValue == null || !isFinite(v.remainingValue)) return;
        vSum += v.remainingValue; anyVal = true;
        // Only in-stock batches drive the row's basis marker (a depleted batch
        // contributes 0 and shouldn't colour the badge).
        if (!(x.remaining > 0)) return;
        if (v.basis === 'actual') { sawActual = true; if (v.complete === false) sawPartial = true; }
        else sawEstimate = true;
      });
      if (anyVal) {
        value = +vSum.toFixed(2);
        valueBasis = (sawActual && sawEstimate) ? 'mixed' : (sawActual ? 'actual' : (sawEstimate ? 'estimate' : null));
        valuePartial = valueBasis === 'actual' && sawPartial;   // partial only meaningful for pure-actual
      }
    }
    // v2 expiry: each batch expires at its prepared date + the formula's shelf
    // life, or at its own adjusted best-by (49p); the nearest across batches with
    // stock left drives the row's expiry (and the Expiring KPI).
    let nearestExpMs = null;
    batches.forEach(x => {
      if (!(x.remaining > 0)) return;
      // cost.js's rule (UTC month arithmetic): adding months in local time landed a day early across a DST change
      const iso = batchBestByISO(x.batch, f);
      const em = iso ? Date.parse(iso) : NaN;
      if (!isFinite(em)) return;
      if (nearestExpMs == null || em < nearestExpMs) nearestExpMs = em;
    });
    const nearestExpiry = nearestExpMs != null ? new Date(nearestExpMs).toISOString().slice(0, 10) : null;
    const daysToExpiry = nearestExpMs != null ? Math.floor((nearestExpMs - Date.now()) / 86400000) : null;
    const _proj = (db.projects || []).find(p => p.id === f.projectId);
    // Storage location(s) of the in-stock batches — a single place, or "Multiple".
    const _locs = [...new Set(batches.filter(x => x.remaining > 0).map(x => (x.batch.location || '').trim()).filter(Boolean))];
    const location = _locs.length === 0 ? '' : (_locs.length === 1 ? _locs[0] : 'Multiple');
    rows.push({
      source: 'product', id: fid, uid: f.uid || '', name: (f.name || '—') + (f.version ? ' v' + f.version : ''),
      family: 'Finished good', type: f.type || '', supplier: '', onHand, stockUnit, reorder: null,
      project: _proj ? (_proj.name || '') : '', projectId: _proj ? _proj.id : '', location, locations: _locs,
      perDay: 0, daysOfStock: null, value, valueCcy: displayCcy, valueBasis, valuePartial,
      lotCount: batches.length, lotBalance: onHand, batchCount: batches.length,
      latestBatch: latestMs != null ? new Date(latestMs).toISOString().slice(0, 10) : null,
      nearestExpiry, daysToExpiry, expiry: nearestExpiry,
      kgPerUnit: (typeof quantityToKg === 'function') ? quantityToKg(1, stockUnit, f) : null,
      tracked: true, lowStock: false, outOfStock: onHand <= 0, heldQty: +heldQty.toFixed(6), heldBatches,
    });
  });
  return rows.map(_invNoValueForViewer);
}

function _inventoryRollup() { return [].concat(_invIngredientRows(), _invProductRows()); }

// Portfolio stats over a tracked row set — feeds the KPI tiles. `total` drives the title.
function _invStats(rows) {
  const valued = rows.filter(r => r.value != null);
  return {
    total: rows.length,
    totalValue: valued.reduce((s, r) => s + r.value, 0),
    valueCcy: rows.length && rows[0].valueCcy ? rows[0].valueCcy : ((typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD'),
    valuedCount: valued.length,
    valuedActual: valued.filter(r => r.valueBasis === 'actual').length,
    valuedEstimate: valued.filter(r => r.valueBasis === 'estimate').length,
    valuedMixed: valued.filter(r => r.valueBasis === 'mixed').length,
    low: rows.filter(r => r.lowStock).length,
    runout: rows.filter(r => r.daysOfStock != null && r.daysOfStock <= _INV_RUNOUT_DAYS).length,
    expiring: rows.filter(r => r.daysToExpiry != null && r.daysToExpiry >= 0 && r.daysToExpiry <= _INV_EXPIRING_DAYS).length,
    expired: rows.filter(r => r.daysToExpiry != null && r.daysToExpiry < 0).length,
    hold: rows.filter(r => r.heldQty > 0).length,   // ingredients with a held lot, products with a held batch, that still have stock
    expiredLots: (typeof _lotsExpiredWithStock === 'function') ? _lotsExpiredWithStock().length : 0,
  };
}

// Open a row's subject: a product row opens the formulation; an ingredient the
// ingredient's Inventory tab.
// The row-return hint (Back → scroll-to + yellow flash) is auto-captured only for
// onclick handlers that literally contain "navigate(" — but inventory rows go
// through this wrapper, so we set the hint explicitly via navigateWithReturn. The
// selector matches by data-row-id in whichever view is live (table <tr> or card),
// so the flash works in both.
function _invRowReturnSel(id) {
  return `[data-row-id="${(window.CSS && CSS.escape) ? CSS.escape(id) : id}"]`;
}
function _invOpenIngredient(id) {
  if (typeof navigateWithReturn === 'function') navigateWithReturn('ingredient-detail', id, _invRowReturnSel(id));
  else navigate('ingredient-detail', id);
  if (typeof ingTabClick === 'function') { try { ingTabClick('inventory'); } catch (_) {} }
}
function _invOpenRow(id, source) {
  if (source === 'product') {
    if (typeof navigateWithReturn === 'function') navigateWithReturn('formulation-detail', { id, tab: 'stock' }, _invRowReturnSel(id));
    else navigate('formulation-detail', { id, tab: 'stock' });
    return;
  }
  _invOpenIngredient(id);
}
function _invSourceBadge() { return `<span class="badge badge-blue" style="font-size:9px;vertical-align:1px">Finished good</span>`; }

// Per-row quick actions. Ingredients: Adjust / Receive / Open. Products: Open formula.
function _invRowActions(r) {
  if (typeof rowActionKebabHtml !== 'function') return '';
  if (r.source === 'product') {
    return rowActionKebabHtml([{ label: 'Open formula', icon: (typeof ICON !== 'undefined' ? ICON.open : ''), onclick: `navigate('formulation-detail',${fdParams(r.id,'stock')})` }]);
  }
  const items = [{ label: 'Adjust stock', icon: (typeof ICON !== 'undefined' ? ICON.edit : ''), onclick: `openAdjustStockModal('${r.id}')` }];
  if (typeof _lotsFeatureOn === 'function' && _lotsFeatureOn()) items.push({ label: 'Receive lot', icon: (typeof ICON !== 'undefined' ? ICON.upload : ''), onclick: `openReceiveLotModal('${r.id}')` });
  items.push({ label: 'Open ingredient', icon: (typeof ICON !== 'undefined' ? ICON.open : ''), onclick: `_invOpenIngredient('${r.id}')` });
  return rowActionKebabHtml(items);
}

// ---- smart search fields (shared by Overview + Materials) -------------------
function _smartInvRowView(r) {
  const obj = {
    source: r.source || '', id: r.id || '', uid: r.uid || '', name: r.name || '',
    family: r.family || '', supplier: r.supplier || '', stockUnit: r.stockUnit || '',
    onHand: r.onHand, reorder: r.reorder, daysOfStock: r.daysOfStock, value: r.value,
    lotCount: r.lotCount, lotBalance: r.lotBalance, daysToExpiry: r.daysToExpiry,
    tracked: !!r.tracked, lowStock: !!r.lowStock, onHold: r.heldQty || 0,
    lots: r.lotCount, stock: r.onHand,   // aliases: the columns read "Lots" / "On Hand"
  };
  return (typeof _smartProxy === 'function') ? _smartProxy(obj) : obj;
}
function _smartInvVocab() {
  return ['source', 'id', 'uid', 'name', 'family', 'supplier', 'stockUnit', 'onHand', 'stock', 'reorder', 'daysOfStock', 'value', 'lotCount', 'lots', 'lotBalance', 'daysToExpiry', 'tracked', 'lowStock', 'onHold'];
}
const _INV_SEARCH_HELP = "<strong>Search &amp; filter</strong><div style='margin-top:4px'>Filter across name / uid / family / supplier / lot number, or write a query.</div><div style='margin-top:8px'><b>Try:</b></div><div>• stock &lt; 100</div><div>• supplier == 'BASF' AND lowStock == true</div><div>• daysToExpiry &lt;= 30</div><div style='margin-top:8px;opacity:.8'>Fields: name, uid, family, supplier, stock, reorder, value, daysOfStock, lots, lotBalance, daysToExpiry, lowStock. Operators: &gt; &lt; &gt;= &lt;= == != AND OR NOT contains</div>";

const _INV_KPI_PRED = {
  low: r => r.lowStock,
  runout: r => r.daysOfStock != null && r.daysOfStock <= _INV_RUNOUT_DAYS,
  // Expiring = within the window but NOT yet expired; Expired is its own tile.
  expiring: r => r.daysToExpiry != null && r.daysToExpiry >= 0 && r.daysToExpiry <= _INV_EXPIRING_DAYS,
  expired: r => r.daysToExpiry != null && r.daysToExpiry < 0,
  // On hold (Jun, 19 Nov: "is there a quick way to view all lots on hold?"): ingredients with a held lot and
  // finished goods with a held batch, stock left in either (28 Nov).
  hold: r => r.heldQty > 0,
};
// Default order of Overview and Materials: low stock first, then least on hand. "Least" by weight (onHand × kgPerUnit):
// raw numbers mixed units, so 991 g sorted above 155 kg and 452 pieces above both (Jun, 8 Dec: "check the Overview
// view columns too"). No mass (a count unit, a volume with no density) after the weighed ones, by raw count.
function _invStatusCmp(a, b, num) {
  if (a.lowStock !== b.lowStock) return a.lowStock ? -1 : 1;
  const kg = r => (r.onHand != null && isFinite(r.onHand) && r.kgPerUnit != null && isFinite(r.kgPerUnit) ? r.onHand * r.kgPerUnit : null);
  const ka = kg(a), kb = kg(b);
  if ((ka == null) !== (kb == null)) return ka == null ? 1 : -1;
  return (ka != null ? ka - kb : 0) || (num(a.onHand) - num(b.onHand));
}
function _invMatGroupKey(r, g) {
  if (g === 'status') return r.lowStock ? 'Low stock' : (r.daysToExpiry != null && r.daysToExpiry <= _INV_EXPIRING_DAYS ? 'Expiring / expired' : 'OK');
  if (g === 'family') return r.family || '(no family)';
  if (g === 'supplier') return r.supplier || '(no supplier)';
  if (g === 'source') return r.source === 'product' ? 'Finished goods' : 'Materials';
  return '';
}
const _INV_KPIS = (stats, st) => [
  { label: flMsg('ui.inv.tracked', null, "Tracked"), value: stats.total, tone: 'neutral', clearAll: true },
  // Ingredients with no stock movement yet — click to list them and start
  // tracking from the row (Adjust stock / Receive lot). Exclusive with the others.
  // Beside Tracked (Jun, 20 Nov): the two are one count split in two, and it sat at the far end.
  { label: flMsg('ui.inv.not_tracked', null, "Not tracked"), value: stats.untracked, tone: 'neutral', key: 'untracked' },
  { label: flMsg('ui.inv.low_stock', null, "Low stock"), value: stats.low, tone: 'red', key: 'low' },
  { label: flMsg('ui.inv.runout', null, "Runout ≤14d"), value: stats.runout, tone: 'amber', key: 'runout' },
  { label: flMsg('ui.inv.expiring', null, "Expiring ≤30d"), value: stats.expiring, tone: 'amber', key: 'expiring' },
  { label: flMsg('ui.inv.expired', null, "Expired"), value: stats.expired, tone: 'red', key: 'expired' },
  { label: flMsg('ui.inv.on_hold', null, "On hold"), value: stats.hold, tone: 'amber', key: 'hold' },
  // Last (Jun, 20 Nov): the one tile that is a figure, not a filter. It sat third, between two counts and the alerts.
  // The order now reads: what is tracked, what is running short, what is ageing, what is blocked, what it is worth.
  ...((typeof flCostHidden === 'function' && flCostHidden()) ? [] : [{ label: flMsg('ui.inv.total_value', null, "Total value"), value: stats.valuedCount ? _invValueKpiHtml(stats) : '—', tone: 'neutral' }]),
];

// ---- Overview config (all sources) -----------------------------------------
const OVERVIEW_CFG = {
  viewId: 'inventory', tableId: 'inv-table', tbodyId: 'inv-tbody', navTab: 'inventory',
  title: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory.ui.object.b1159ef6dd", { defaultValue: "Inventory" }) : ('Inventory')), proFeature: 'inventory',
  proBlurb: "Track stock levels and reorder points, receive and trace lots, take stock out as you make batches, and see what's low or expiring.",
  viewInfo: `<strong>Inventory</strong> rolls up stock across the workspace — raw materials and finished goods together, low-stock first. Set stock levels and receive lots on each ingredient's <strong>Inventory</strong> tab; produce a batch to add finished-goods stock. The KPI tiles double as filters, and rows open the item. A dot beside <strong>Value</strong> marks its basis: filled = actual paid cost, hollow = estimated (list / recipe cost), half = a mix.`,
  rows: _inventoryRollup, stats: _invStats,
  kpis: _INV_KPIS, kpiPredicate: _INV_KPI_PRED,
  sortMeta: { statusCmp: _invStatusCmp }, sort(rows) { return _invEngSort(this, rows); },
  colLabels: { name: flMsg('ui.col.item', null, "Item") },
  facets: [{ label: flMsg('ui.col.family', null, "Family"), field: 'family' }, { label: flMsg('ui.col.supplier', null, "Supplier"), field: 'supplier' }, { label: flMsg('ui.col.source', null, "Source"), field: 'source' }],
  sourceControl: true, sourceOptions: [{ value: 'all', label: flMsg('ui.common.all', null, "All") }, { value: 'ingredient', label: flMsg('ui.page.materials', null, "Materials") }, { value: 'product', label: flMsg('ui.fg.title', null, "Finished goods") }],
  groupOptions: [{ value: 'none', label: flMsg('ui.common.none', null, "None") }, { value: 'source', label: flMsg('ui.col.source', null, "Source") }, { value: 'status', label: flMsg('ui.col.status', null, "Status") }, { value: 'family', label: flMsg('ui.col.family', null, "Family") }, { value: 'supplier', label: flMsg('ui.col.supplier', null, "Supplier") }],
  groupKey: _invMatGroupKey, groupOrder: { source: ['Materials', 'Finished goods'], status: ['Low stock', 'Expiring / expired', 'OK'] },
  smartView: _smartInvRowView, smartVocab: _smartInvVocab, searchHelp: _INV_SEARCH_HELP, substringFields: ['name', 'family', 'uid', 'supplier', 'lotNos'],
  rowClickJs: r => `_invOpenRow('${r.id}','${r.source}')`, rowActions: _invRowActions,
  rowBadge: r => r.source === 'product' ? ' ' + _invSourceBadge() : '',
  bulk: true, bulkBar: `<button class="btn btn-secondary btn-sm" onclick="bulkSetInvReorder()" title="${flMsg('ui.inv.set_reorder_title', null, "Set the reorder threshold on the selected ingredients")}">${flMsg('ui.inv.set_reorder', null, "⇲ Set reorder at…")}</button>`,
  topbarActions: stats => `
    <button class="btn btn-secondary" onclick="openInvReorderList()" title="${flMsg('ui.inv.reorder_list_title', null, "Build a purchase list from low-stock items, grouped by supplier")}"><img class="svg-icon" src="icns-svg/actions/report.svg?v=2a4ccf44a0" alt=""> ${flMsg('ui.inv.reorder_list', null, "Reorder list")}${stats.low ? ` <span class="ing-filter-badge">${stats.low}</span>` : ''}</button>
    ${stats.expiredLots ? `<button class="btn btn-secondary" onclick="openDisposeExpiredModal()" title="${flMsg('ui.inv.dispose_title', null, "Write off expired lots that still hold material (kept on record, reason Expired)")}">${flMsg('ui.inv.dispose_expired', null, "Dispose expired")} <span class="ing-filter-badge">${stats.expiredLots}</span></button>` : ''}`,
  // Stocktake is how counts come IN, so it sits under Data ▾ › Import beside Export (Jun, 27 Oct).
  importTitle: 'Bring a physical count in (Stocktake), or take the current view out (CSV, Excel, PDF)',
  importItems: `<button onclick="_closeAllCardKebabs();openInvStocktakeModal()" title="${flMsg('ui.inv.stocktake_title', null, "Reconcile on-hand quantities against a physical count (paste or CSV)")}"><img class="svg-icon" src="icns-svg/actions/import.svg?v=6ecba9920d" alt=""> ${flMsg('ui.inv.stocktake', null, "Stocktake (counts)…")}</button>`,
  emptyText: st => st.kpi.has('untracked') ? (st.search ? flMsg('ui.inv.empty_untracked_search', null, "No untracked ingredients match this search.") : flMsg('ui.inv.empty_all_tracked', null, "Every ingredient is tracked.")) : st.search ? flMsg('ui.inv.empty_no_match', null, "No inventory matches these filters.") : flMsg('ui.inv.empty_none', null, "No inventory tracked yet. Click <strong>Not tracked</strong> above to see your ingredients and start tracking from the row — or open an ingredient's <strong>Inventory</strong> tab."),
};

// ---- Materials config (ingredients only) -----------------------------------
const MATERIALS_CFG = Object.assign({}, OVERVIEW_CFG, {
  viewId: 'materials', tableId: 'mat-table', tbodyId: 'mat-tbody', navTab: 'materials',
  title: flMsg('ui.page.materials', null, 'Materials'),
  proBlurb: "Track stock levels and reorder points for every raw material, receive and trace lots, and see what's low or expiring.",
  viewInfo: `<strong>Materials</strong> is the raw-material side of inventory — every ingredient's on-hand, reorder status, lot balances and nearest expiry, low-stock first. A dot beside <strong>Value</strong> marks its basis: filled = actual paid cost (from priced lots), hollow = estimated (the ingredient's list cost).`,
  rows: _invIngredientRows,
  colLabels: {},
  facets: [{ label: flMsg('ui.col.family', null, "Family"), field: 'family' }, { label: flMsg('ui.col.supplier', null, "Supplier"), field: 'supplier' }],
  sourceControl: false,
  groupOptions: [{ value: 'none', label: flMsg('ui.common.none', null, "None") }, { value: 'status', label: flMsg('ui.col.status', null, "Status") }, { value: 'family', label: flMsg('ui.col.family', null, "Family") }, { value: 'supplier', label: flMsg('ui.col.supplier', null, "Supplier") }],
  groupOrder: { status: ['Low stock', 'Expiring / expired', 'OK'] },
  emptyText: st => st.kpi.has('untracked') ? (st.search ? flMsg('ui.inv.empty_untracked_search', null, "No untracked ingredients match this search.") : flMsg('ui.inv.empty_all_tracked', null, "Every ingredient is tracked.")) : st.search ? flMsg('ui.inv.empty_mat_search', null, "No materials match these filters.") : flMsg('ui.inv.empty_mat_none', null, "No materials tracked yet. Click <strong>Not tracked</strong> above to see your ingredients and start tracking from the row — or open an ingredient's <strong>Inventory</strong> tab."),
});

const _INV_CFGS = { inventory: OVERVIEW_CFG, materials: MATERIALS_CFG };
function renderInventory() { renderInvList(OVERVIEW_CFG); }
function renderMaterials() { renderInvList(MATERIALS_CFG); }

// ============================================================
// Overview actions — bulk set-reorder, reorder list, stocktake.
// ============================================================

// Bulk action: set the reorder threshold on the selected ingredients.
function bulkSetInvReorder() {
  const ids = (typeof getBulkSelected === 'function') ? getBulkSelected('inv-tbody') : [];
  if (!ids.length) return;
  if (typeof showModal !== 'function') return;
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory.dialog.modal.1dfd9e0342", { defaultValue: "Set reorder threshold" }) : ('Set reorder threshold')),
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory.dialog.modal.341e5691d5", { defaultValue: "<p style=\"margin:0 0 10px;color:var(--text-muted,#64748b);font-size:13px;line-height:1.5\">Apply a reorder threshold to the <strong>{{p0}}</strong> selected ingredient{{p1}}. An item at or below it flags as low stock. Uses each ingredient's own stock unit.</p> <input id=\"bulk-inv-reorder\" type=\"number\" min=\"0\" step=\"any\" placeholder=\"e.g. 500\" style=\"width:150px;padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:14px\" />", p0: ids.length, p1: ids.length === 1 ? '' : 's' }) : (`<p style="margin:0 0 10px;color:var(--text-muted,#64748b);font-size:13px;line-height:1.5">Apply a reorder threshold to the <strong>${ids.length}</strong> selected ingredient${ids.length === 1 ? '' : 's'}. An item at or below it flags as low stock. Uses each ingredient's own stock unit.</p>
     <input id="bulk-inv-reorder" type="number" min="0" step="any" placeholder="e.g. 500" style="width:150px;padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:14px" />`)),
    () => {
      const v = parseFloat((document.getElementById('bulk-inv-reorder') || {}).value);
      if (!isFinite(v) || v < 0) { typeof flRefuse === 'function' ? flRefuse('Enter a valid number (0 or more).', 'bulk-inv-reorder') : toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory.message.toast.33cdfa8e19", { defaultValue: "Enter a valid number (0 or more)." }) : ('Enter a valid number (0 or more).'))); return false; }
      let n = 0;
      ids.forEach(id => { if (typeof updateIngredient === 'function') { updateIngredient(id, { reorderThreshold: v }); n++; } });
      if (typeof bulkClearAll === 'function') bulkClearAll('inv-tbody');
      if (typeof toast === 'function') toast(flMsg('ui.inv.reorder_set_on', { p0: n }, "Reorder threshold set on {{p0}} ingredients."));
      renderInventory();
    }, false, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory.dialog.modal.f1cee58533", { defaultValue: "Apply" }) : ('Apply')));
}

// ---- Reorder list ----------------------------------------------------------
function _invReorderData() {
  const rows = _inventoryRollup().filter(r => r.tracked && r.lowStock);
  const bySupplier = new Map();
  rows.forEach(r => {
    const key = r.supplier || '(no supplier)';
    if (!bySupplier.has(key)) bySupplier.set(key, []);
    const shortBy = (r.onHand != null && r.reorder != null && r.reorder > r.onHand) ? +(r.reorder - r.onHand).toFixed(4) : null;
    bySupplier.get(key).push({ uid: r.uid, name: r.name, onHand: r.onHand, stockUnit: r.stockUnit, reorder: r.reorder, shortBy });
  });
  const suppliers = [...bySupplier.keys()].sort((a, b) => a.localeCompare(b));
  suppliers.forEach(s => bySupplier.get(s).sort((a, b) => (a.name || '').localeCompare(b.name || '')));
  return { suppliers, bySupplier, count: rows.length };
}
// Supplier-entity details for a reorder-list section (Phase 2a): country + address
// so the list reads as a purchase list per vendor. Empty strings when unknown.
function _invReorderSupplierInfo(name) {
  const s = (typeof supplierByName === 'function') ? supplierByName(name) : null;
  return { country: (s && s.country) || '', address: (s && s.address) || '', contact: (s && s.contact) || '', email: (s && s.email) || '' };
}
function _invReorderNum(v, u) { if (v == null || !isFinite(v)) return ''; return (+(+v).toFixed(3)) + (u ? ' ' + u : ''); }
function openInvReorderList() {
  if (typeof showModal !== 'function') return;
  const { suppliers, bySupplier, count } = _invReorderData();
  if (!count) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory.message.toast.cded303393", { defaultValue: "Nothing is at or below its reorder point — no reorder needed." }) : ('Nothing is at or below its reorder point — no reorder needed.'))); return; }
  const sections = suppliers.map(s => {
    const items = bySupplier.get(s);
    const rowsHtml = items.map(it => `<tr>
      <td style="padding:5px 10px;border-bottom:1px solid var(--border)"><span style="font-family:monospace;font-size:11px;color:var(--text-muted,#64748b)">${esc(it.uid || '—')}</span></td>
      <td style="padding:5px 10px;border-bottom:1px solid var(--border);font-weight:600">${esc(it.name || '—')}</td>
      <td style="padding:5px 10px;border-bottom:1px solid var(--border);text-align:right">${esc(_invReorderNum(it.onHand, it.stockUnit)) || '—'}</td>
      <td style="padding:5px 10px;border-bottom:1px solid var(--border);text-align:right;color:var(--text-muted,#64748b)">${esc(_invReorderNum(it.reorder, it.stockUnit)) || '—'}</td>
      <td style="padding:5px 10px;border-bottom:1px solid var(--border);text-align:right;font-weight:600;color:var(--dk-red-fg, #991b1b)">${it.shortBy != null ? esc(_invReorderNum(it.shortBy, it.stockUnit)) : '—'}</td>
    </tr>`).join('');
    const info = _invReorderSupplierInfo(s);
    return `<div style="margin-top:14px">
      <div style="font-weight:700;font-size:13px;margin-bottom:4px">${esc(s)}${info.country ? ` <span style="color:var(--text-muted,#64748b);font-weight:400">· ${esc(info.country)}</span>` : ''} <span style="color:var(--text-muted,#64748b);font-weight:400">· ${items.length} item${items.length === 1 ? '' : 's'}</span></div>
      ${(info.contact || info.email) ? `<div style="font-size:11.5px;color:var(--text-muted,#64748b);margin:-2px 0 4px">${esc([info.contact, info.email].filter(Boolean).join(' · '))}</div>` : ''}
      <table style="width:100%;border-collapse:collapse;font-size:12.5px;table-layout:fixed">
        <colgroup><col style="width:80px"><col><col style="width:92px"><col style="width:92px"><col style="width:92px"></colgroup>
        <thead><tr style="color:var(--text-muted,#64748b);font-size:10.5px;text-transform:uppercase;letter-spacing:.04em">
          <th style="padding:3px 10px;text-align:left;font-weight:600">ID</th>
          <th style="padding:3px 10px;text-align:left;font-weight:600">Ingredient</th>
          <th style="padding:3px 10px;text-align:right;font-weight:600">On hand</th>
          <th style="padding:3px 10px;text-align:right;font-weight:600">Reorder at</th>
          <th style="padding:3px 10px;text-align:right;font-weight:600">Short by</th>
        </tr></thead><tbody>${rowsHtml}</tbody>
      </table>
    </div>`;
  }).join('');
  const body = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
      <p style="margin:0;color:var(--text-muted,#64748b);font-size:13px;line-height:1.5;max-width:60ch">${count} item${count === 1 ? '' : 's'} at or below reorder, across ${suppliers.length} supplier${suppliers.length === 1 ? '' : 's'}. <strong>Short by</strong> is the minimum to bring each back above its reorder point.</p>
      <div style="display:flex;gap:8px;flex-shrink:0">
        <button class="btn btn-secondary btn-sm" onclick="_invReorderPrint()" title="Open a printable purchase list (with a blank Order-qty column)"><img class="svg-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> Print</button>
        <button class="btn btn-secondary btn-sm" onclick="_invReorderCsv()" title="Download the reorder list as CSV"><img class="svg-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> CSV</button>
      </div>
    </div>
    <div style="max-height:52vh;overflow:auto;margin-top:6px">${sections}</div>`;
  showModal(flMsg('ui.inv.reorder_list', null, "Reorder list"), body, null, true, null, flMsg('ui.common.close', null, "Close"));
}
function _invReorderCsv() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a CSV of the reorder list')) return;   // what members can take out (0114)
  const { suppliers, bySupplier } = _invReorderData();
  const cell = (typeof csvCell === 'function') ? csvCell : s => `"${String(s).replace(/"/g, '""')}"`;
  const rows = [['Supplier', 'Country', 'ID', 'Ingredient', 'On hand', 'Unit', 'Reorder at', 'Short by']];
  suppliers.forEach(s => { const info = _invReorderSupplierInfo(s); bySupplier.get(s).forEach(it => {
    rows.push([s, info.country, it.uid || '', it.name || '', it.onHand != null ? it.onHand : '', it.stockUnit || '', it.reorder != null ? it.reorder : '', it.shortBy != null ? it.shortBy : '']);
  }); });
  const csv = rows.map(r => r.map(cell).join(',')).join('\r\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = 'reorder-list.csv';
  document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory.message.toast.7d437ea563", { defaultValue: "Reorder list exported." }) : ('Reorder list exported.')));
}
function _invReorderPrint() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a print of the reorder list')) return;   // what members can take out (0114)
  const { suppliers, bySupplier, count } = _invReorderData();
  const e = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const sections = suppliers.map(s => {
    const items = bySupplier.get(s);
    const tr = items.map(it => `<tr><td>${e(it.uid)}</td><td>${e(it.name)}</td><td class="r">${e(_invReorderNum(it.onHand, it.stockUnit))}</td><td class="r">${e(_invReorderNum(it.reorder, it.stockUnit))}</td><td class="r">${it.shortBy != null ? e(_invReorderNum(it.shortBy, it.stockUnit)) : ''}</td><td class="q"></td></tr>`).join('');
    const info = _invReorderSupplierInfo(s);
    return `<h2>${e(s)} <span>${info.country ? '· ' + e(info.country) + ' ' : ''}· ${items.length} item${items.length === 1 ? '' : 's'}</span></h2>
      ${info.address ? `<div style="font-size:11px;color:var(--dk-muted, #64748b);white-space:pre-line;margin:-4px 0 6px">${e(info.address)}${(info.contact || info.email) ? ' · ' + e([info.contact, info.email].filter(Boolean).join(' · ')) : ''}</div>` : ((info.contact || info.email) ? `<div style="font-size:11px;color:var(--dk-muted, #64748b);margin:-4px 0 6px">${e([info.contact, info.email].filter(Boolean).join(' · '))}</div>` : '')}
      <table><thead><tr><th>ID</th><th>Ingredient</th><th class="r">On hand</th><th class="r">Reorder at</th><th class="r">Short by</th><th class="q">Order qty</th></tr></thead><tbody>${tr}</tbody></table>`;
  }).join('');
  const win = flOpenPrintWindow('width=1000,height=700');
  if (!win) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory.message.toast.d880b371fb", { defaultValue: "Couldn’t open the print view. Try again." }) : ('Couldn\u2019t open the print view. Try again.'))); return; }
  win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Reorder list</title><style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:11px;color:var(--dk-text, #1e293b);padding:24px}
    h1{font-size:16px;font-weight:700} .meta{font-size:10px;color:var(--dk-muted, #64748b);margin-bottom:14px}
    h2{font-size:12px;margin:16px 0 4px} h2 span{color:var(--dk-muted, #64748b);font-weight:400}
    table{width:100%;border-collapse:collapse;margin-bottom:8px}
    th{background:var(--dk-raised, #f1f5f9);padding:5px 9px;text-align:left;font-size:9.5px;text-transform:uppercase;letter-spacing:.04em;border:1px solid var(--dk-line, #cbd5e1);font-weight:600}
    td{padding:5px 9px;border:1px solid var(--dk-line-soft, #e2e8f0)} .r{text-align:right} .q{width:90px;background:#fffef5}
    @media print{body{padding:12px}}
  </style></head><body>
    <h1>Reorder list</h1>
    <div class="meta">Generated ${e(new Date().toLocaleString())} · ${count} item${count === 1 ? '' : 's'} · ${suppliers.length} supplier${suppliers.length === 1 ? '' : 's'}</div>
    ${sections}
    <script>setTimeout(()=>window.print(),400)<\/script>
  </body></html>`);
  win.document.close();
  if (typeof flPreparePrintWindow === "function") flPreparePrintWindow(win);
}

// ---- Stocktake import ------------------------------------------------------
function _invStocktakeParseLine(line) {
  if (line.indexOf('\t') >= 0) return line.split('\t').map(s => s.trim());
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out.map(s => s.trim());
}
function _invStocktakeParse(text) {
  const ings = (db.ingredients || []).filter(i => i && !i._trashed && !i.deletedAt);
  const byUid = new Map(), byName = new Map();
  ings.forEach(i => {
    if (i.uid) byUid.set(String(i.uid).toLowerCase(), i);
    const n = (i.name || '').toLowerCase().trim();
    if (n) byName.set(n, byName.has(n) ? null : i);
  });
  const rows = [];
  (text || '').split(/\r?\n/).forEach((line, idx) => {
    if (!line.trim()) return;
    const cells = _invStocktakeParseLine(line);
    const key = (cells[0] || '').trim();
    const qtyRaw = (cells[1] || '').trim();
    const unit = (cells[2] || '').trim();
    if (!key) return;
    if (idx === 0 && qtyRaw && isNaN(parseFloat(qtyRaw)) && /qty|count|quantity|on.?hand|amount|stock/i.test(qtyRaw)) return;
    let ing = byUid.get(key.toLowerCase());
    let status = '';
    if (!ing) { const nm = byName.get(key.toLowerCase()); if (nm === null) status = 'ambiguous'; else if (nm) ing = nm; }
    const qty = parseFloat(qtyRaw);
    let current = null, delta = null, useUnit = unit;
    if (!ing) { if (status !== 'ambiguous') status = 'unmatched'; }
    else {
      current = (ing.stockOnHand != null && ing.stockOnHand !== '') ? Number(ing.stockOnHand) : null;
      useUnit = ing.stockUnit || unit || '';
      if (!isFinite(qty) || qty < 0) status = 'bad-qty';
      else if (unit && ing.stockUnit && unit !== ing.stockUnit) status = 'unit-mismatch';
      else { delta = qty - (current || 0); status = (delta === 0) ? 'no-change' : 'ok'; }
    }
    // The count's lot (Jun, 11 Dec, stocktake day: Leo counted SLES 2 kg short and only on-hand moved; its one lot
    // L1005 kept 47.52 kg, so "lots hold more than on hand" grew). One lot holding this stock in the counted unit: the
    // count is that lot, and it is set too. Several: on-hand only, and the preview says so.
    const lotsWith = ing ? (db.lots || []).filter(l => l && l.ingredientId === ing.id && !l._trashed && !l.deletedAt && l.status !== 'disposed'
      && (parseFloat(l.qtyRemaining) || 0) > 0) : [];
    const lot = (lotsWith.length === 1 && (!lotsWith[0].unit || lotsWith[0].unit === useUnit)) ? lotsWith[0] : null;
    rows.push({ key, qtyRaw, qty, unit, ingId: ing ? ing.id : null, name: ing ? ing.name : key, uid: ing ? ing.uid : '', current, delta, useUnit, status,
      lotId: lot ? lot.id : null, lotLabel: lot ? (lot.lotNumber || lot.uid || 'its lot') : '', nLots: lotsWith.length });
  });
  return rows;
}
const _INV_STK_STATUS = {
  ok: { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory.ui.object.fb8bcce0f8", { defaultValue: "Update" }) : ('Update')), color: 'var(--dk-sky-fg, #0369a1)', bg: 'var(--dk-blue-bg, #eff6ff)' },
  'no-change': { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory.ui.object.57a420e25f", { defaultValue: "No change" }) : ('No change')), color: 'var(--dk-muted, #64748b)', bg: 'transparent' },
  unmatched: { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory.ui.object.4ea809f908", { defaultValue: "No match" }) : ('No match')), color: 'var(--dk-amber-fg, #b45309)', bg: 'var(--dk-amber-bg, #fffbeb)' },
  ambiguous: { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory.ui.object.3692d125a6", { defaultValue: "Ambiguous name" }) : ('Ambiguous name')), color: 'var(--dk-amber-fg, #b45309)', bg: 'var(--dk-amber-bg, #fffbeb)' },
  'bad-qty': { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory.ui.object.bd4b3101a2", { defaultValue: "Bad quantity" }) : ('Bad quantity')), color: 'var(--dk-red-fg, #991b1b)', bg: 'var(--dk-red-bg, #fef2f2)' },
  'unit-mismatch': { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory.ui.object.e7f063fca0", { defaultValue: "Unit mismatch" }) : ('Unit mismatch')), color: 'var(--dk-red-fg, #991b1b)', bg: 'var(--dk-red-bg, #fef2f2)' },
};
function _invStocktakePreview() {
  const rows = _invStocktakeParse((document.getElementById('stk-input') || {}).value || '');
  const box = document.getElementById('stk-preview');
  if (!box) return;
  if (!rows.length) { box.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory.html.template.c798fc1608", { defaultValue: "<div style=\"color:var(--text-muted,#64748b);font-size:13px;padding:8px 0\">Nothing to preview yet — paste some rows above.</div>" }) : (`<div style="color:var(--text-muted,#64748b);font-size:13px;padding:8px 0">Nothing to preview yet — paste some rows above.</div>`)); return; }
  const count = k => rows.filter(r => r.status === k).length;
  const nOk = count('ok'), nIssue = rows.length - nOk - count('no-change');
  const chip = (n, label, color) => n ? `<span style="font-size:11.5px;font-weight:600;color:${color};margin-right:12px">${n} ${label}</span>` : '';
  const bodyRows = rows.map(r => {
    const s = _INV_STK_STATUS[r.status] || _INV_STK_STATUS.unmatched;
    const deltaTxt = (r.status === 'ok') ? `${r.delta > 0 ? '+' : ''}${(+r.delta.toFixed(3))} ${esc(r.useUnit)}` : '—';
    return `<tr style="background:${s.bg}">
      <td style="padding:4px 10px;border-bottom:1px solid var(--border)">${r.uid ? `<span style="font-family:monospace;font-size:11px;color:var(--text-muted,#64748b)">${esc(r.uid)}</span> ` : ''}${esc(r.name)}</td>
      <td style="padding:4px 10px;border-bottom:1px solid var(--border);text-align:right;color:var(--text-muted,#64748b)">${r.current != null ? esc(String(+(+r.current).toFixed(3))) + ' ' + esc(r.useUnit) : '—'}</td>
      <td style="padding:4px 10px;border-bottom:1px solid var(--border);text-align:right;font-weight:600">${r.qtyRaw ? esc(r.qtyRaw) : '—'}</td>
      <td style="padding:4px 10px;border-bottom:1px solid var(--border);text-align:right;color:${r.delta > 0 ? 'var(--dk-green-fg, #16a34a)' : r.delta < 0 ? 'var(--dk-red-fg, #dc2626)' : 'var(--text-muted,#64748b)'}">${deltaTxt}</td>
      <td style="padding:4px 10px;border-bottom:1px solid var(--border)"><span style="font-size:11px;font-weight:600;color:${s.color}">${s.label}</span>${r.status === 'ok'
        ? (r.lotId ? `<span class="stk-lot" style="font-size:11px;color:var(--text-muted,#64748b)"> · lot <span translate="no">${esc(r.lotLabel)}</span> set too</span>`
          : r.nLots > 1 ? `<span class="stk-lot" style="font-size:11px;color:var(--dk-amber-fg, #b45309)"> · on-hand only: ${r.nLots} lots, adjust them on the ingredient</span>` : '') : ''}</td>
    </tr>`;
  }).join('');
  box.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory.html.template.d2153cac35", { defaultValue: "<div style=\"margin:2px 0 6px\">{{p0}}{{p1}}{{p2}}</div> <div style=\"max-height:34vh;overflow:auto;border:1px solid var(--border);border-radius:6px\"> <table style=\"width:100%;border-collapse:collapse;font-size:12.5px\"> <thead><tr style=\"color:var(--text-muted,#64748b);font-size:10.5px;text-transform:uppercase;letter-spacing:.04em\"> <th style=\"padding:4px 10px;text-align:left;font-weight:600;position:sticky;top:0;background:var(--surface,#fff)\">Ingredient</th> <th style=\"padding:4px 10px;text-align:right;font-weight:600;position:sticky;top:0;background:var(--surface,#fff)\">On hand</th> <th style=\"padding:4px 10px;text-align:right;font-weight:600;position:sticky;top:0;background:var(--surface,#fff)\">Counted</th> <th style=\"padding:4px 10px;text-align:right;font-weight:600;position:sticky;top:0;background:var(--surface,#fff)\">Δ</th> <th style=\"padding:4px 10px;text-align:left;font-weight:600;position:sticky;top:0;background:var(--surface,#fff)\">Status</th> </tr></thead><tbody>{{p3}}</tbody> </table> </div>", p0: chip(nOk, 'to update', '#0369a1'), p1: chip(count('no-change'), 'unchanged', '#64748b'), p2: chip(nIssue, 'need review', '#b45309'), p3: bodyRows }) : (`
    <div style="margin:2px 0 6px">${chip(nOk, 'to update', '#0369a1')}${chip(count('no-change'), 'unchanged', '#64748b')}${chip(nIssue, 'need review', '#b45309')}</div>
    <div style="max-height:34vh;overflow:auto;border:1px solid var(--border);border-radius:6px">
      <table style="width:100%;border-collapse:collapse;font-size:12.5px">
        <thead><tr style="color:var(--text-muted,#64748b);font-size:10.5px;text-transform:uppercase;letter-spacing:.04em">
          <th style="padding:4px 10px;text-align:left;font-weight:600;position:sticky;top:0;background:var(--surface,#fff)">Ingredient</th>
          <th style="padding:4px 10px;text-align:right;font-weight:600;position:sticky;top:0;background:var(--surface,#fff)">On hand</th>
          <th style="padding:4px 10px;text-align:right;font-weight:600;position:sticky;top:0;background:var(--surface,#fff)">Counted</th>
          <th style="padding:4px 10px;text-align:right;font-weight:600;position:sticky;top:0;background:var(--surface,#fff)">Δ</th>
          <th style="padding:4px 10px;text-align:left;font-weight:600;position:sticky;top:0;background:var(--surface,#fff)">Status</th>
        </tr></thead><tbody>${bodyRows}</tbody>
      </table>
    </div>`));
}
function _invStocktakeApply() {
  const rows = _invStocktakeParse((document.getElementById('stk-input') || {}).value || '');
  const ok = rows.filter(r => r.status === 'ok');
  if (!ok.length) { typeof flRefuse === 'function' ? flRefuse('No changes to apply — check the preview (only clean matches with a new quantity are applied).', 'stk-input') : toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory.message.toast.137d39f554", { defaultValue: "No changes to apply — check the preview (only clean matches with a new quantity are applied)." }) : ('No changes to apply — check the preview (only clean matches with a new quantity are applied).'))); return false; }
  const stamp = flTodayIso();
  let n = 0;
  ok.forEach(r => {
    const done = r.lotId && typeof recordStockMovement === 'function'
      ? recordStockMovement({ ingredientId: r.ingId, delta: +(r.qty - (r.current || 0)).toFixed(6), unit: r.useUnit, reason: 'set', setTo: r.qty,
          lotId: r.lotId, lotSetTo: r.qty, note: 'Stocktake ' + stamp })
      : (typeof setStockOnHand === 'function' ? setStockOnHand(r.ingId, r.qty, r.useUnit, 'Stocktake ' + stamp) : null);
    if (done != null) n++;
  });
  if (typeof toast === 'function') toast(flMsg('ui.inv.stocktake_applied', { p0: n }, "Stocktake applied — on-hand updated on {{p0}} ingredients."));
  renderInventory();
  return true;
}
function openInvStocktakeModal() {
  if (typeof showModal !== 'function') return;
  if (typeof hasFeature === 'function' && !hasFeature('inventory')) { if (typeof proUpsell === 'function') proUpsell('inventory'); return; }
  const body = `
    <p style="margin:0 0 8px;color:var(--text-muted,#64748b);font-size:13px;line-height:1.5">
      Paste one row per line: <strong>ingredient</strong> (ID like <code>ING-001</code>, or the exact name), the <strong>counted quantity</strong>, and an optional unit — comma- or tab-separated (paste straight from a spreadsheet). Each clean match sets that ingredient's on-hand to the counted value (a “set” stock movement); unmatched or unclear rows are flagged, not applied.
    </p>
    <textarea id="stk-input" spellcheck="false" oninput="_invStocktakePreview()" placeholder="ING-001, 145, kg&#10;Cane Sugar (sucrose), 200&#10;ING-014, 6" style="width:100%;height:110px;box-sizing:border-box;font-family:ui-monospace,Menlo,monospace;font-size:12.5px;padding:8px 10px;border:1px solid var(--border);border-radius:10px;resize:vertical"></textarea>
    <div id="stk-preview" style="margin-top:10px"></div>`;
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory.dialog.modal.85906a2c0e", { defaultValue: "Stocktake import" }) : ('Stocktake import')), body, () => _invStocktakeApply(), true, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory.dialog.modal.c4764f41d9", { defaultValue: "Apply counts" }) : ('Apply counts')));
}
