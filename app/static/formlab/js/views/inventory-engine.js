// ============================================================
// INVENTORY LIST ENGINE — one config-driven renderer shared by every
// inventory-family view. The views differ ONLY in their config (which rows,
// which columns, which KPIs, which filter facets, which group options); the
// engine owns everything else: section tabs, KPI tiles, toolbar, funnel filter,
// smart-search, sort, group-by, table + cards, sticky group headers, freeze.
//
//   renderInvList(cfg)  ← renderInventory / renderMaterials / renderFinishedGoods
//
// A cfg is a plain object (see OVERVIEW/MATERIALS in inventory.js and FG in
// finished-goods.js). Per-view UI state (search, group, mode, facets, KPI
// toggles, source) lives in _INV_ST keyed by cfg.viewId.
// ============================================================

const _INV_ST = {};
function _invState(cfg) {
  const id = cfg.viewId;
  if (!_INV_ST[id]) {
    _INV_ST[id] = {
      search: '',
      group: (() => { try { return localStorage.getItem('formlab_' + id + '_group') || 'none'; } catch (_) { return 'none'; } })(),
      mode: (() => { try { return localStorage.getItem('formlab_' + id + '_mode') || 'table'; } catch (_) { return 'table'; } })(),
      source: (() => { try { return localStorage.getItem('formlab_' + id + '_source') || 'all'; } catch (_) { return 'all'; } })(),
      facets: {},      // field -> Set
      kpi: new Set(),  // active KPI-tile filter keys
    };
  }
  return _INV_ST[id];
}
function _invFacet(st, field) { if (!st.facets[field]) st.facets[field] = new Set(); return st.facets[field]; }
// A labelled <select> that bakes the viewId into its onchange (lsGroupFieldHtml
// only takes a bare function name, which can't carry the viewId).
function _invEngSelectHtml(options, current, onchangeJs, labelPrefix) {
  return `<select data-fl-form-dd="asis" onchange="${onchangeJs}" style="width:auto;padding:4px 8px;border:1px solid var(--border);border-radius:6px;font-size:12px;flex-shrink:0" title="${esc((labelPrefix || '').trim() || 'Select')}">
    ${options.map(o => `<option value="${esc(o.value)}"${o.value === current ? ' selected' : ''}>${esc((labelPrefix || '') + o.label)}</option>`).join('')}
  </select>`;
}
function _invCfgFor(viewId) { return (typeof _INV_CFGS !== 'undefined' && _INV_CFGS[viewId]) || null; }

// Pro per-user view-pref sync (group / mode / source). After a cloud pull mirrors
// the formlab_<viewId>_{group,mode,source} values into localStorage,
// applyViewPrefsFromCloud() calls every registered rehydrator. Re-read them into
// _INV_ST (which otherwise caches the first-seen values) and repaint the active
// inventory view — list-shell only re-navigates its own _VIEW_PREF_VIEWS, which
// excludes the inventory family, so we repaint here. Non-active views are left to
// pick up the new localStorage values lazily on their next _invState() build.
function _invRehydrateViewPrefs() {
  const ls = k => { try { return localStorage.getItem(k); } catch (_) { return null; } };
  ['inventory', 'materials', 'finished-goods', 'suppliers', 'clients', 'shipments'].forEach(id => {
    const st = _INV_ST[id];
    if (!st) return;   // not built yet → next _invState() reads fresh localStorage
    st.group  = ls('formlab_' + id + '_group')  || 'none';
    st.mode   = ls('formlab_' + id + '_mode')   || 'table';
    st.source = ls('formlab_' + id + '_source') || 'all';
  });
  try {
    const cfg = (typeof currentView !== 'undefined') ? _invCfgFor(currentView) : null;
    if (cfg) renderInvList(cfg);
  } catch (_) {}
}
try { if (typeof registerViewPrefRehydrator === 'function') registerViewPrefRehydrator(_invRehydrateViewPrefs); } catch (_) {}

// Section tabs shared by every inventory-family view (same "Inventory" nav item
// via _NAV_PARENT; each a different path/experience).
// A view of another section (Projects › Clients) brings its own tabs (cfg.sectionTabs).
function _invEngTabsHtml(cfg) { return cfg && typeof cfg.sectionTabs === 'function' ? cfg.sectionTabs() : _invSectionTabsHtml(cfg && cfg.navTab); }
function _invSectionTabsHtml(active) {
  const tabs = [['inventory', 'Overview'], ['materials', 'Materials'], ['finished-goods', 'Finished goods'], ['shipments', 'Shipments'], ['locations', 'Locations'], ['suppliers', 'Suppliers']];
  return `<div class="inv-section-tabs" role="tablist" aria-label="Inventory section">
    ${tabs.map(([v, l]) => `<button class="inv-section-tab${active === v ? ' on' : ''}" role="tab" aria-selected="${active === v}" onclick="navigate('${v}')">${l}</button>`).join('')}
  </div>`;
}

// ---- shared cell formatters ------------------------------------------------
// Quantity decimals scale with magnitude, so every figure keeps ~4 useful
// digits instead of always printing 3 decimals: 199.727 kg read as grams on a
// 200 kg drum, and the ragged tails made the column hard to scan. Small
// amounts keep their precision (0.055 kg stays 0.055). The exact value (the
// old 3-decimal rendering) rides a title so it's one hover away; the ingredient
// page's lot ledger and movement rows print exactly, untouched.
function _invQtyDecimals(v) {
  const a = Math.abs(+v);
  return a >= 100 ? 1 : a >= 10 ? 2 : 3;
}
// Exact-but-tidy string: what the display used to show (3 dp, no trailing zeros).
function _invQtyExact(v) { return (+(+v).toFixed(3)).toString(); }
function _invNum(v, unit, opts) {
  if (v == null || !isFinite(v)) return '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
  const shown = (+(+v).toFixed(_invQtyDecimals(v))).toString();
  const exact = _invQtyExact(v);
  const unitHtml = unit ? ' <span translate="no" style="color:var(--text-muted,#64748b);font-size:11px">' + esc(typeof flUnitN === 'function' ? flUnitN(+shown, unit) : unit) + '</span>' : '';   // 24 jars (6 Dec)
  // Thousands grouped (99,800 tablets, not 99800: Jun, 8 Dec, "check the Finished goods view columns too"). Counted
  // units never scale down the way kg → t does, so they reach five and six digits.
  const disp = Math.abs(+shown) >= 1000 ? (+shown).toLocaleString(undefined, { maximumFractionDigits: 6 }) : shown;
  // Only annotate when rounding actually hid digits, and never when the caller
  // owns the tooltip (the unit-cycle span puts the exact value in its own).
  if (shown === exact || (opts && opts.noTitle)) return esc(disp) + unitHtml;
  return `<span title="${esc(exact + (unit ? ' ' + unit : ''))}">${esc(disp)}</span>${unitHtml}`;
}
// Valuation money: WHOLE currency units. Inventory value is an estimate (the
// basis dot beside it says actual / list-price / mixed), so cents claim a
// precision it doesn't have, and a column of integers scans faster. Unit
// prices and lot costs go through formatMoney (2 dp) — not this. Anything
// above zero that would round to zero shows "< $1" rather than "$0".
function _invWholeMoney(n, cur) {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur, minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(n);
  } catch (_) {
    const sym = (typeof COST_CURRENCIES !== 'undefined' && (COST_CURRENCIES.find(c => c.code === cur) || {}).symbol) || (cur + ' ');
    return sym + Math.round(n).toLocaleString();
  }
}
function _invMoney(v, ccy) {
  if (v == null || !isFinite(v)) return '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
  const n = +v, cur = ccy || 'USD';
  if (n > 0 && n < 0.5) return esc('< ' + _invWholeMoney(1, cur));
  return esc(_invWholeMoney(Math.round(n), cur));
}

// Valuation-basis marker for the Value column: a small dot saying whether a
// row's value is ACTUAL (the lot prices you paid / real consumed-lot COGS) or
// ESTIMATED (ingredient list cost / recipe cost), or a MIX across a product's
// batches. Hover explains. Empty when the row has no basis (no value).
function _invBasisDotStyle(basis, partial) {
  if (basis === 'actual') return partial ? 'background:#b45309' : 'background:#64748b';
  if (basis === 'mixed') return 'background:linear-gradient(90deg,#64748b 50%,transparent 50%);border:1px solid #64748b';
  return 'background:transparent;border:1.5px solid #94a3b8';   // estimate
}
function _invBasisTitle(basis, partial) {
  if (basis === 'actual') return partial
    ? 'Actual cost (partial): from the lot prices you paid, but some consumed lots had no price'
    : 'Actual cost: from the lot prices you paid';
  if (basis === 'mixed') return 'Mixed: part at the prices you paid (lots, batches), the rest estimated';
  return 'Estimated: ingredient list cost or recipe cost, no priced lots covering on hand';
}
function _invBasisGlyph(basis, partial) {
  if (!basis) return '';
  return `<span title="${esc(_invBasisTitle(basis, partial))}" style="display:inline-block;width:7px;height:7px;border-radius:50%;margin-left:6px;vertical-align:middle;${_invBasisDotStyle(basis, partial)}"></span>`;
}

// Total-value KPI: money, plus a compact basis breakdown whenever anything is
// estimated or mixed (a fully-actual total stays clean — that's the trusted case).
function _invValueKpiHtml(stats) {
  const money = _invMoney(stats.totalValue, stats.valueCcy);
  const a = stats.valuedActual || 0, e = stats.valuedEstimate || 0, m = stats.valuedMixed || 0;
  if (a > 0 && e === 0 && m === 0) return money;   // all actual → no clutter
  if (!(a + e + m)) return money;
  const dot = (basis) => `<span style="display:inline-block;width:6px;height:6px;border-radius:50%;vertical-align:middle;margin-right:2px;${_invBasisDotStyle(basis, false)}"></span>`;
  const parts = [];
  if (a) parts.push(dot('actual') + a);
  if (m) parts.push(dot('mixed') + m);
  if (e) parts.push(dot('estimate') + e);
  const title = `${a} actual, ${m} mixed, ${e} estimated (of ${stats.valuedCount} valued)`;
  return money + ` <span title="${esc(title)}" style="font-size:11px;font-weight:600;color:var(--text-muted,#94a3b8);white-space:nowrap">${parts.join('&nbsp;')}</span>`;
}
function _invExpiryCell(r) {
  if (r.nearestExpiry == null) return '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
  const d = r.daysToExpiry;
  let style = 'color:var(--text)', note = '';
  if (d != null && d < 0) { style = 'background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #991b1b);padding:1px 7px;border-radius:10px;font-weight:600'; note = ' · expired'; }
  else if (d != null && d <= 30) { style = 'background:var(--dk-amber-bg2, #fef3c7);color:var(--dk-amber-fg, #b45309);padding:1px 7px;border-radius:10px;font-weight:600'; note = ` · ${d}d`; }
  else if (d != null && d <= 90) { style = 'color:var(--dk-amber-fg, #b45309)'; note = ` · ${d}d`; }
  return `<span style="${style}">${esc(r.nearestExpiry)}${note}</span>`;
}
function _invDaysCell(r) {
  if (r.daysToExpiry == null) return '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
  const d = r.daysToExpiry;
  const col = d < 0 ? 'var(--dk-red-fg, #991b1b)' : d <= 30 ? 'var(--dk-amber-fg, #b45309)' : 'var(--text-muted,#64748b)';
  return `<span style="color:${col}">${d < 0 ? `${-d}d ago` : `${d}d`}</span>`;
}
// Human unit for a day count. The ROW keeps the number (sort + smart search
// read r.daysOfStock), only the text changes: days to 90, months to ~2 years,
// years to 10, then "> 10 y" — the rate is a 90-day draw-down, so a
// 219-year projection is not a forecast, it means "not being consumed".
function _invDaysText(d) {
  if (d == null || !isFinite(d)) return '';
  if (d < 0) return `${-d} d ago`;
  if (d <= 90) return `~${d} d`;
  if (d < 730) return `~${Math.round(d / 30.44)} mo`;
  if (d < 3650) { const y = d / 365.25; return `~${y < 10 ? (Math.round(y * 10) / 10).toFixed(1).replace(/\.0$/, '') : Math.round(y)} y`; }
  return '> 10 y';
}
function _invDaysOfStockCell(r) {
  if (r.daysOfStock == null) return '<span style="color:var(--dk-dim, #cbd5e1)" title="No batch, sample or manual consume logged in the last ' + _INV_BURN_WINDOW_DAYS + ' days">—</span>';
  const d = r.daysOfStock;
  const col = d <= _INV_RUNOUT_DAYS ? 'var(--dk-red-fg, #991b1b)' : d <= 30 ? 'var(--dk-amber-fg, #b45309)' : 'var(--text)';
  const wt = d <= _INV_RUNOUT_DAYS ? '600' : '400';
  const runoutDate = d < 3650 ? flTodayIso(new Date(Date.now() + d * 86400000)) : null;
  const rate = +(+r.perDay).toPrecision(2);
  const n = r.usageCount || 0;
  const tip = `${d.toLocaleString()} days at the recent draw-down (${rate} ${esc(r.stockUnit)}/day over ${_INV_BURN_WINDOW_DAYS}d, from ${n} draw-down${n === 1 ? '' : 's'})` + (runoutDate ? `, runs out ~${runoutDate}` : '') + '. Corrections and write-offs not counted.';
  return `<span style="color:${col};font-weight:${wt};white-space:nowrap" title="${tip}">${_invDaysText(d)}</span>`;
}
// All of it on hold = nothing can ship or be used: "On hold", not a green In stock (Jun, 8 Dec: "check the Finished
// goods view columns too"; 47 candles, all on hold, read In stock).
function _invAllHeld(r) { return !!(r && !r.outOfStock && r.heldQty > 0 && r.onHand != null && r.heldQty >= Number(r.onHand) - 1e-9); }
function _invStatusCell(r) {
  if (_invAllHeld(r)) return `<span style="background:var(--dk-amber-bg2, #fef3c7);color:var(--dk-amber-fg, #92400e);padding:1px 8px;border-radius:10px;font-weight:600;font-size:11px;white-space:nowrap">On hold</span>`;
  return r.outOfStock
    ? `<span style="background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #991b1b);padding:1px 8px;border-radius:10px;font-weight:600;font-size:11px">Out of stock</span>`
    : `<span style="background:var(--dk-green-bg2, #dcfce7);color:var(--dk-green-fg, #166534);padding:1px 8px;border-radius:10px;font-weight:600;font-size:11px">In stock</span>`;
}
// Click-to-convert on-hand: clicking the value cycles it through the compatible
// units in its dimension (mass g↔kg↔lb…, volume mL↔L…). Display-only — the stored
// value is untouched; the chosen unit is remembered per row in _INV_OH_UNIT.
const _INV_OH_UNIT = {};
const _INV_OH_MASS = ['mg', 'g', 'kg', 'oz', 'lb'];
const _INV_OH_VOL = ['mL', 'L', 'µL', 'gal'];
function _invOhDim(u) {
  if (typeof MASS_TO_KG !== 'undefined' && u in MASS_TO_KG) return 'mass';
  if (typeof VOL_TO_L !== 'undefined' && u in VOL_TO_L) return 'vol';
  return null;
}
function _invOhUnitList(u) {
  const d = _invOhDim(u);
  if (d === 'mass') return _INV_OH_MASS.filter(x => x in MASS_TO_KG);
  if (d === 'vol') return _INV_OH_VOL.filter(x => x in VOL_TO_L);
  return [];
}
function _invOhConvert(v, from, to) {
  if (v == null || !isFinite(v)) return null;
  if (from === to) return v;
  const d = _invOhDim(from);
  if (!d || d !== _invOhDim(to)) return null;
  return d === 'mass' ? v * MASS_TO_KG[from] / MASS_TO_KG[to] : v * VOL_TO_L[from] / VOL_TO_L[to];
}
// Ascending display ladders, kept WITHIN a measurement system so auto-scaling a
// metric stock unit stays metric (900000 g → 900 kg, never lb) and imperial stays
// imperial. Count / unknown units have no ladder → shown as-is.
const _INV_OH_METRIC_MASS = ['mg', 'g', 'kg', 't'];
const _INV_OH_IMPERIAL_MASS = ['oz', 'lb'];
const _INV_OH_METRIC_VOL = ['µL', 'uL', 'mL', 'L'];
const _INV_OH_IMPERIAL_VOL = ['gal'];
// The most readable unit for a value: the largest ladder unit where |value| ≥ 1
// (so 900000 g → 900 kg, 0.5 kg → 500 g). Returns stockUnit when it can't scale.
function _invOhBestUnit(v, stockUnit) {
  if (v == null || !isFinite(v) || v === 0) return stockUnit;
  const dim = _invOhDim(stockUnit);
  if (!dim) return stockUnit;
  const inList = (arr) => arr.filter(x => (dim === 'mass' ? (x in MASS_TO_KG) : (x in VOL_TO_L)));
  let ladder;
  if (dim === 'mass') ladder = _INV_OH_IMPERIAL_MASS.includes(stockUnit) ? inList(_INV_OH_IMPERIAL_MASS) : inList(_INV_OH_METRIC_MASS);
  else ladder = _INV_OH_IMPERIAL_VOL.includes(stockUnit) ? inList(_INV_OH_IMPERIAL_VOL) : inList(_INV_OH_METRIC_VOL);
  if (!ladder.length || ladder.indexOf(stockUnit) < 0) return stockUnit;
  let best = ladder[0];
  for (const u of ladder) {
    const cv = _invOhConvert(v, stockUnit, u);
    if (cv != null && Math.abs(cv) >= 1) best = u;   // climb while the value stays ≥ 1
  }
  return best;
}
// Format a stored quantity in its most readable unit (display-only; the stored
// value + smart-search/sort are untouched). Used by On Hand / Reorder / Lot balance.
function _invQtyScaled(v, stockUnit) {
  const u = _invOhBestUnit(v, stockUnit);
  const cv = u === stockUnit ? v : _invOhConvert(v, stockUnit, u);
  return _invNum(cv == null ? v : cv, u);
}
function _invOnHandInner(r) {
  if (!r.tracked && r.source !== 'product') return '<span style="font-size:11px;color:var(--text-muted,#94a3b8);font-style:italic" title="No stock movement yet — Adjust stock or Receive lot to start tracking">not tracked</span>';
  // Default display auto-scales to the most readable unit (900000 g → 900 kg); a
  // per-row click preference overrides it. Click still cycles all units.
  const best = _invOhBestUnit(r.onHand, r.stockUnit);
  const pref = _INV_OH_UNIT[r.id];
  const dispUnit = (pref && _invOhConvert(r.onHand, r.stockUnit, pref) != null) ? pref : best;
  const dispVal = dispUnit === r.stockUnit ? r.onHand : _invOhConvert(r.onHand, r.stockUnit, dispUnit);
  const canCycle = _invOhUnitList(r.stockUnit).length > 1 && r.onHand != null;
  if (!canCycle) return _invNum(dispVal == null ? r.onHand : dispVal, dispUnit);
  return `<span class="inv-oh" data-rid="${esc(r.id)}" data-oh="${r.onHand}" data-unit="${esc(r.stockUnit)}" onclick="event.stopPropagation();_invCycleOnHand('${r.id}')" title="${esc(_invOhTitle(dispVal == null ? r.onHand : dispVal, dispUnit))}" style="cursor:pointer;border-bottom:1px dotted var(--text-muted,#94a3b8)">${_invNum(dispVal, dispUnit)}</span>`;
}
function _invCycleOnHand(rid) {
  const span = document.querySelector('.inv-oh[data-rid="' + (window.CSS && CSS.escape ? CSS.escape(rid) : rid) + '"]');
  if (!span) return;
  const raw = parseFloat(span.dataset.oh), base = span.dataset.unit;
  const list = _invOhUnitList(base);
  if (list.length < 2) return;
  // Start the cycle from what's currently shown: the per-row pref, else the
  // auto-scaled default. Returning to that default clears the pref.
  const best = _invOhBestUnit(raw, base);
  const cur = _INV_OH_UNIT[rid] || best;
  const next = list[(list.indexOf(cur) + 1) % list.length];
  if (next === best) delete _INV_OH_UNIT[rid]; else _INV_OH_UNIT[rid] = next;
  document.querySelectorAll('.inv-oh[data-rid="' + (window.CSS && CSS.escape ? CSS.escape(rid) : rid) + '"]').forEach(s => {
    const cv = _invOhConvert(raw, base, next);
    s.innerHTML = _invNum(cv, next, { noTitle: true });
    s.title = _invOhTitle(cv == null ? raw : cv, next);
  });
}
// Tooltip for a unit-cycle quantity: the exact amount plus the click hint, so
// the rounded display never hides the real number.
function _invOhTitle(v, unit) {
  const exact = (v == null || !isFinite(v)) ? '' : _invQtyExact(v) + (unit ? ' ' + unit : '');
  return (exact ? exact + ' · ' : '') + 'click to change unit';
}
// Below zero reads as a red warning in every view (Jun, 2026-10-18), whatever the row's own low-stock
// rule says: more was used than recorded as received.
const _INV_BELOW_ZERO_TIP = 'Below zero: more was used than recorded as received. Check the stock history, or adjust the stock.';
function _invBelowZero(v) { return v != null && v !== '' && isFinite(Number(v)) && Number(v) < 0; }
function _invOnHandCell(r) {
  const inner = _invOnHandInner(r);
  const neg = _invBelowZero(r.onHand);
  return ((r.lowStock || neg)
    ? `<span style="background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #991b1b);padding:2px 7px;border-radius:10px;font-weight:600;font-size:12px"${neg ? ` title="${_INV_BELOW_ZERO_TIP}"` : ''}>⚠ ${inner}</span>`
    : inner) + _invHeldHtml(r);
}
// On hand counts lots on hold (inventory sim, 18 Nov: 198 kg and ~6 months read as fine while every usable kg was
// held for QC). The cell says how much of it is held; the low-stock rule is unchanged.
function _invHeldHtml(r) {
  if (!(r && r.heldQty > 0)) return '';
  const all = r.onHand != null && r.heldQty >= Number(r.onHand) - 1e-9;
  return `<div class="inv-held" style="margin-top:4px;font-size:11px;font-weight:500;color:var(--dk-amber-fg, #b45309);white-space:nowrap" title="${r.source === 'product' ? 'Batches on hold are counted in on hand but can\'t ship until released' : 'Lots on hold are counted in on hand but can\'t be used until released'}">${all ? 'all ' : ''}${_invQtyScaled(r.heldQty, r.stockUnit)} on hold</div>`;
}
function _invLotBalanceHtml(r) {
  const q = _invQtyScaled(r.lotBalance, r.stockUnit);
  return _invBelowZero(r.lotBalance) ? `<span style="color:var(--dk-red-fg, #991b1b);font-weight:600" title="${_INV_BELOW_ZERO_TIP}">⚠ ${q}</span>` : q;
}
function _invMutedCell(v) { return `<span style="color:var(--text-muted,#64748b)">${esc(v || '—')}</span>`; }

// Column → cell renderer. Any column not listed falls back to a plain value.
// Right-aligned numerics are listed in _INV_COL_ALIGN.
const _INV_COL_ALIGN = { onHand: 'right', reorder: 'right', value: 'right', daysOfStock: 'right', lotBalance: 'right', lotCount: 'right', batchCount: 'right' };
const _INV_CELL = {
  uid: (r, cfg) => `<a onclick="event.stopPropagation();${cfg.rowClickJs(r)}" style="font-family:monospace;font-size:12px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:2px 7px;color:var(--primary);text-decoration:none;white-space:nowrap;cursor:pointer">${esc(r.uid || '—')}</a>${_invRowLock(r, cfg, 'id')}`,
  name: (r, cfg) => `${_invRowLock(r, cfg, 'name')}<a onclick="event.stopPropagation();${cfg.rowClickJs(r)}" style="color:var(--primary);font-weight:600;cursor:pointer">${esc(r.name || '—')}</a>${cfg.rowBadge ? cfg.rowBadge(r) : ''}`,
  family: (r) => _invMutedCell(r.family),
  supplier: (r) => (typeof supplierLogoMarkHtml === 'function' ? supplierLogoMarkHtml(r.supplier) : '') + _invMutedCell(r.supplier),
  type: (r) => _invMutedCell(r.type),
  onHand: (r) => _invOnHandCell(r),
  reorder: (r) => `<span style="color:var(--text-muted,#64748b)">${(r.reorder != null && r.reorder !== '') ? _invQtyScaled(r.reorder, r.stockUnit) : _invNum(r.reorder, r.stockUnit)}</span>`,
  value: (r) => _invMoney(r.value, r.valueCcy) + _invBasisGlyph(r.valueBasis, r.valuePartial),
  daysOfStock: (r) => _invDaysOfStockCell(r),
  lotBalance: (r) => r.lotCount ? _invLotBalanceHtml(r) : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>',
  lotCount: (r) => r.lotCount ? `<span style="color:var(--text-muted,#64748b)">${r.lotCount}</span>` : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>',
  nearestExpiry: (r) => _invExpiryCell(r),
  daysToExpiry: (r) => _invDaysCell(r),
  batchCount: (r) => r.batchCount ? `<span style="color:var(--text-muted,#64748b)">${r.batchCount}</span>` : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>',
  latestBatch: (r) => r.latestBatch ? esc(r.latestBatch) : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>',
  expiry: (r) => r.expiry ? _invExpiryCell({ nearestExpiry: r.expiry, daysToExpiry: r.daysToExpiry }) : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>',
  status: (r) => _invStatusCell(r),
  // Finished goods: the restricted lock after a restricted project's name (Jun, 19 Oct).
  project: (r) => r.project ? esc(r.project) + (typeof flProjLockHtml === 'function' ? flProjLockHtml(r.projectId) : '') : '—',
};

// ---- filtering / sorting ---------------------------------------------------
function _invEngRows(cfg) {
  const st = _invState(cfg);
  // The "Not tracked" KPI (key 'untracked') inverts the base filter: show ONLY the
  // ingredients that have never had a stock movement, so a lab onboarding
  // inventory can see what's left and start tracking from the row.
  const wantUntracked = st.kpi.has('untracked');
  const base = cfg.rows().filter(r => {
    if (wantUntracked ? r.tracked : !r.tracked) return false;
    if (cfg.sourceControl && st.source !== 'all' && r.source !== st.source) return false;
    for (const f of (cfg.facets || [])) {
      const set = st.facets[f.field];
      if (set && set.size && !set.has((r[f.field] || '').trim())) return false;
    }
    for (const key of st.kpi) { const p = cfg.kpiPredicate && cfg.kpiPredicate[key]; if (p && !p(r)) return false; }
    return true;
  });
  const rawQ = (st.search || '').trim();
  let rows = base;
  const statusId = cfg.viewId + '-search-status';
  if (rawQ) {
    const smart = (typeof runSmartFilter === 'function' && cfg.smartView)
      ? runSmartFilter(rawQ, base, cfg.smartView, cfg.smartVocab) : { filtered: base, isSmart: false };
    if (typeof _renderSmartStatusInto === 'function') _renderSmartStatusInto(statusId, smart);
    if (smart.isSmart) rows = smart.filtered;
    else {
      const q = rawQ.toLowerCase();
      const fields = cfg.substringFields || ['name', 'uid'];
      rows = base.filter(r => {
        if (fields.map(f => r[f] || '').join(' ').toLowerCase().includes(q)) return true;
        // View-specific free-text matcher (Suppliers: the ingredients it supplies,
        // with the Ingredients list's synonym expansion).
        if (typeof cfg.substringMatch === 'function' && cfg.substringMatch(r, rawQ, q)) return true;
        // Ingredient rows: also run the Ingredients-list matcher, which searches
        // the full haystack (CAS, aliases, chemical name…) AND expands chemical
        // synonyms — so "tio2" finds Titanium Dioxide here just like it does in
        // the Ingredients search. Product (formula) rows don't need chem synonyms.
        if (r.source !== 'product' && typeof _ingMatchesQuery === 'function') {
          const ing = (db.ingredients || []).find(i => i.id === r.id);
          if (ing && (_ingMatchesQuery(ing, rawQ) || (typeof _safetyHaystack === 'function' && _safetyHaystack(ing).includes(q)))) return true;
        }
        return false;
      });
    }
  } else if (typeof _renderSmartStatusInto === 'function') _renderSmartStatusInto(statusId, { isSmart: false });
  return cfg.sort ? cfg.sort(rows) : rows;
}

// Shared multi-column sorter (thSort headers + Sort panel, keyed by cfg.viewId).
// cfg.sortMeta.statusCmp handles the synthetic 'status' column per view.
function _invEngSort(cfg, rows) {
  const keys = (typeof getSortState === 'function') ? getSortState(cfg.viewId) : [];
  if (!keys.length) return rows;
  const meta = cfg.sortMeta || {};
  const stringCols = new Set(meta.stringCols || ['name', 'uid', 'family', 'supplier', 'type', 'latestBatch', 'project', 'location']);
  // Quantity columns sort on a common basis (kg via r.kgPerUnit) so units are
  // comparable — 145 kg outranks 3630 g. Count units (no kgPerUnit) fall back to
  // the raw number, sorting among themselves.
  const qtyCols = new Set(meta.qtyCols || ['onHand', 'reorder', 'lotBalance']);
  const num = v => (v == null || !isFinite(v)) ? Infinity : v;
  const str = v => String(v == null ? '' : v);
  const val = (r, col) => {
    // 'expiry' is the Finished-Goods column name for the same nearest-expiry date;
    // sort all three by daysToExpiry (numeric, soonest-first) not the raw date string.
    if (col === 'nearestExpiry' || col === 'daysToExpiry' || col === 'expiry') return r.daysToExpiry;
    // Quantity cols compare in kg; a non-convertible unit (count) yields null so
    // those rows band together at the end (nulls-last) rather than interleaving
    // their raw counts with real kg values.
    if (qtyCols.has(col)) return (r[col] != null && isFinite(r[col]) && r.kgPerUnit != null && isFinite(r.kgPerUnit)) ? r[col] * r.kgPerUnit : null;
    return r[col];
  };
  // Empties (null / non-finite numbers / blank strings) sort LAST in BOTH
  // directions — the spreadsheet convention — so a "—" cell never floats to the
  // top of a descending sort as if it were the largest value. A real 0 (a count
  // of zero lots) is data, not an empty, and sorts numerically.
  const emptyNum = v => v == null || v === '' || !isFinite(v);
  const emptyStr = v => v == null || String(v).trim() === '';
  return rows.slice().sort((a, b) => {
    for (const { col, dir } of keys) {
      const s = dir === 'desc' ? -1 : 1;
      let c = 0;
      if (col === 'status' && meta.statusCmp) c = meta.statusCmp(a, b, num);
      else if (stringCols.has(col)) {
        const va = val(a, col), vb = val(b, col);
        const ea = emptyStr(va), eb = emptyStr(vb);
        if (ea !== eb) return ea ? 1 : -1;            // empty after non-empty, regardless of dir
        c = str(va).localeCompare(str(vb));
      } else {
        const va = val(a, col), vb = val(b, col);
        const ea = emptyNum(va), eb = emptyNum(vb);
        if (ea !== eb) return ea ? 1 : -1;
        c = num(va) - num(vb);
      }
      if (c) return c * s;
    }
    return 0;
  });
}

// ---- KPI tiles -------------------------------------------------------------
function _invKpiTile(label, value, tone, onclick, active) {
  // Each tone carries its own ACTIVE border (`bd`): the coloured tones derive it
  // from the hex foreground, but the neutral tone's foreground is a CSS variable,
  // and "var(--text)66" is not a colour — a filterable neutral tile (Suppliers'
  // "With stock on hand") lost its border and showed no highlight when selected.
  const tones = {
    neutral: { fg: 'var(--text)', bg: 'var(--dk-blue-bg, #eff6ff)', bd: 'var(--primary,#2563eb)' },
    red:     { fg: 'var(--dk-red-fg, #dc2626)', bg: 'var(--dk-red-bg, #fef2f2)', bd: '#dc262666' },
    amber:   { fg: 'var(--dk-amber-fg, #b45309)', bg: 'var(--dk-amber-bg, #fffbeb)', bd: '#b4530966' },
    green:   { fg: 'var(--dk-green-fg, #16a34a)', bg: 'var(--dk-green-bg, #f0fdf4)', bd: '#16a34a66' },
  };
  const t = tones[tone] || tones.neutral;
  return `<button type="button" onclick="${onclick || ''}" title="${esc(label)}${onclick ? ' — click to filter' : ''}"
    style="flex:1;min-width:96px;text-align:left;background:${active ? t.bg : 'var(--surface,#fff)'};border:1px solid ${active ? t.bd : 'var(--border)'};box-shadow:${active ? 'inset 0 0 0 1px ' + t.bd : 'none'};border-radius:10px;padding:9px 12px;cursor:${onclick ? 'pointer' : 'default'}">
    <div style="font-size:19px;font-weight:700;line-height:1.1;color:${value ? t.fg : 'var(--text-muted,#94a3b8)'}">${value}</div>
    <div style="font-size:10.5px;font-weight:600;letter-spacing:.03em;text-transform:uppercase;color:var(--text-muted,#94a3b8);margin-top:2px">${esc(label)}</div>
  </button>`;
}
function _invEngKpiHtml(cfg, stats) {
  const st = _invState(cfg);
  const kpis = cfg.kpis(stats, st);
  const tiles = kpis.map(k => {
    const onclick = k.key ? `_invEngToggleKpi('${cfg.viewId}','${k.key}')` : (k.clearAll ? `_invEngClearFilters('${cfg.viewId}')` : '');
    return _invKpiTile(k.label, k.value, k.tone, onclick, k.key ? st.kpi.has(k.key) : false);
  }).join('');
  const row = `<div style="display:flex;gap:8px;flex-wrap:wrap;padding-top:6px">${tiles}</div>`;
  if (typeof flKpiFoldHtml !== 'function') return `<div style="flex:0 0 auto;padding:14px var(--fl-pad, 24px) 8px">${row}</div>`;
  // Folds under "Overview" (37u); open while a tile filters the list.
  // Summary numbers as text: Total value's tile carries basis dots after the
  // amount, which a one-line summary doesn't need.
  const plain = v => (typeof v === 'string') ? v.split(' <span')[0].replace(/<[^>]+>/g, '').trim() : v;
  const items = kpis.map(k => ({ label: k.label, n: plain(k.value), tone: k.tone }));
  return `<div style="flex:0 0 auto;padding:10px var(--fl-pad, 24px) 6px">${flKpiFoldHtml('inv-' + cfg.viewId, row, items, { forceOpen: st.kpi.size > 0 })}</div>`;
}

// ---- rows / cards ----------------------------------------------------------
// Keys that exist only on the cards (they share ONE config with the table, so
// the picker lists them; the table simply never renders them).
const _INV_CARDS_ONLY = new Set(['thumb']);
function _invEngTableCols(cfg) { return ((typeof COL_DEFS !== 'undefined' && COL_DEFS[cfg.viewId]) || []).filter(c => !_INV_CARDS_ONLY.has(c)); }
// Card thumbnail: the ingredient's cover (structure / photo / residue strip /
// placeholder) via the shared renderer, static so the card's own click wins.
// Finished-goods rows get a same-size formula glyph so the grid stays aligned.
function _invEngThumbHtml(r, cfg) {
  const box = (inner) => `<div style="position:absolute;top:10px;right:10px;width:44px;height:44px;display:flex;align-items:center;justify-content:center">${inner}</div>`;
  if (cfg && typeof cfg.cardThumb === 'function') { const h = cfg.cardThumb(r); if (h) return box(h); }
  if (r.source === 'ingredient' && typeof ingredientCoverHtml === 'function') {
    const ing = (db.ingredients || []).find(i => i.id === r.id);
    if (ing) return box(ingredientCoverHtml(ing, 44, { static: true }));
  }
  return box(`<img src="icns-svg/menu-bar/formulas.svg?v=43baf9c27f" alt="" style="width:26px;height:26px;opacity:.35">`);
}
function _invEngRowHtml(r, cfg) {
  const cols = _invEngTableCols(cfg);
  const cells = cols.map(col => {
    if (col === 'actions') return `<td data-col="actions" style="white-space:nowrap;text-align:right">${cfg.rowActions ? cfg.rowActions(r) : ''}</td>`;
    const fn = _INV_CELL[col] || ((rr) => esc(rr[col] != null && rr[col] !== '' ? String(rr[col]) : '—'));
    const align = _INV_COL_ALIGN[col];
    // Right-aligned = a number column: tabular digits so decimals and thousands line up down the column (Jun, 8 Dec:
    // "check the Materials view columns too"; Shipments' Quantity had them, its neighbors didn't).
    return `<td data-col="${col}"${align ? ` style="text-align:${align}${align === 'right' ? ';font-variant-numeric:tabular-nums' : ''}"` : ''}>${fn(r, cfg)}</td>`;
  }).join('');
  return `<tr data-row-id="${r.id}" style="cursor:pointer" onclick="${cfg.rowClickJs(r)}">${cfg.bulk && typeof bulkCheckboxTd === 'function' ? bulkCheckboxTd(r.id, cfg.tbodyId, false, true) : ''}${cells}</tr>`;
}
function _invEngGroupKeys(rows, cfg, st) {
  const groups = new Map();
  rows.forEach(r => { const k = cfg.groupKey(r, st.group); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); });
  let keys = [...groups.keys()];
  const order = cfg.groupOrder && cfg.groupOrder[st.group];
  if (order) keys.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  else keys.sort((a, b) => a.localeCompare(b));
  return { groups, keys };
}
function _invEngGroupedRowsHtml(rows, cfg, st) {
  const { groups, keys } = _invEngGroupKeys(rows, cfg, st);
  const ccy = (rows[0] && rows[0].valueCcy) || 'USD';
  const totalCols = _invEngTableCols(cfg).length + (cfg.bulk ? 1 : 0);
  return keys.map(k => {
    const grp = groups.get(k);
    const val = grp.reduce((s, r) => s + (r.value || 0), 0);
    const hasVal = grp.some(r => r.value != null);
    const bar = 'background:var(--bg-soft);font-weight:700;font-size:12px;border-top:1px solid var(--border)';
    const inner = `${esc(k)} <span style="color:var(--text-muted,#64748b);font-weight:400">· ${grp.length} item${grp.length === 1 ? '' : 's'}${hasVal ? ' · ' + _invMoney(val, ccy).replace(/<[^>]+>/g, '') : ''}</span>`;
    // A LABEL cell + a FILL cell (both sticky-top so the header freezes under the
    // thead; the label also sticky-left so it stays readable as the table scrolls
    // sideways). The label spans the first few data columns rather than one: a
    // sticky cell pins only when it's narrower than the row, but a single narrow
    // cell can't hold the name without overflowing — and an overflowing label bleeds
    // the previous group's header through the next during the sticky-top handoff
    // (all groups share one tbody, so the headers overlap; the opaque incoming one
    // masks the rest only if nothing spills past its cells). Spanning ~4 columns
    // makes the cell wide enough to hold the name IN FLOW (no overflow → clean
    // masking) while still leaving slack to pin, and distributes its width so the ID
    // column isn't forced wide the way a colspan-1 label forced it. position/left/
    // top come from the .inv-group-label / .inv-group-fill CSS rules.
    const dataCols = _invEngTableCols(cfg).length;
    const labelSpan = Math.max(1, Math.min(dataCols - 1, 4));
    const fillSpan = totalCols - labelSpan - (cfg.bulk ? 1 : 0);
    const labelCell = `<td class="inv-group-label" colspan="${labelSpan}" style="${bar};padding:6px 12px;white-space:nowrap">${inner}</td>`;
    const fillCell = `<td class="inv-group-fill" colspan="${fillSpan}" style="${bar};padding:6px 0"></td>`;
    const header = cfg.bulk
      ? `<tr class="inv-group-row"><td class="bulk-check-col" style="${bar}"></td>${labelCell}${fillCell}</tr>`
      : `<tr class="inv-group-row">${labelCell}${fillCell}</tr>`;
    return header + grp.map(r => _invEngRowHtml(r, cfg)).join('');
  }).join('');
}
// An empty list under a tile or facet filter says so (dogfooding 8 Dec: Low stock cleared and Materials read "No
// materials tracked yet" with 86 tracked). The views' own texts only knew about search; 'untracked' keeps its own.
function _invEngEmptyText(cfg, st) {
  const kpis = [...st.kpi].filter(k => k !== 'untracked');
  const facets = Object.values(st.facets || {}).some(s => s && s.size);
  if (!st.search && (kpis.length || facets)) {
    return `Nothing matches these filters. <a href="#" onclick="_invEngClearFilters('${cfg.viewId}');return false">Clear filters</a>`;
  }
  return cfg.emptyText(st);
}
function _invEngRowsHtml(rows, cfg) {
  const st = _invState(cfg);
  const totalCols = _invEngTableCols(cfg).length + (cfg.bulk ? 1 : 0);
  if (!rows.length) return `<tr class="empty-row"><td colspan="${totalCols}" style="text-align:center;color:var(--text-muted,#64748b);padding:30px 16px">${_invEngEmptyText(cfg, st)}</td></tr>`;
  return (st.group && st.group !== 'none') ? _invEngGroupedRowsHtml(rows, cfg, st) : rows.map(r => _invEngRowHtml(r, cfg)).join('');
}
// Finished goods: the restricted lock moves to the product's name when the Project column / card field is hidden.
function _invNameLock(r, cfg, lead) {
  return r && r.projectId && typeof flNameLockHtml === 'function' ? flNameLockHtml(r.projectId, _invEngColShown(cfg, 'project'), lead) : '';
}
// Finished goods table: the project column, else after the ID chip, else before the name (flRowLockSpot).
function _invRowLock(r, cfg, at) {
  if (!r || !r.projectId || typeof flNameLockHtml !== 'function') return '';
  const spot = !_invEngColShown(cfg, 'project') ? (_invEngColShown(cfg, 'uid') ? 'id' : 'name') : 'project';
  return flNameLockHtml(r.projectId, spot !== at, at === 'name');
}
// Card meta follows the same column config as the table ("Card fields").
function _invEngColShown(cfg, col) {
  try {
    if (typeof flColHidden === 'function') return !flColHidden(cfg.viewId).has(col);   // 0267: money columns too
    const c = (typeof getColConfig === 'function') ? getColConfig(cfg.viewId) : null; return !(c && c.hidden && c.hidden.includes(col));
  }
  catch (_) { return true; }
}
const _INV_CARD_META_LABEL = { family: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory-engine.ui.object.377f1b89a0", { defaultValue: "Family" }) : ('Family')), supplier: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory-engine.ui.object.4434174935", { defaultValue: "Supplier" }) : ('Supplier')), type: 'Type', reorder: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory-engine.ui.object.6e6d208876", { defaultValue: "Reorder at" }) : ('Reorder at')), value: 'Value', daysOfStock: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory-engine.ui.object.6c69d1c104", { defaultValue: "Days of stock" }) : ('Days of stock')), nearestExpiry: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory-engine.ui.object.596144913d", { defaultValue: "Nearest expiry" }) : ('Nearest expiry')), batchCount: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory-engine.ui.object.55a4f1ec16", { defaultValue: "Batches" }) : ('Batches')), latestBatch: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory-engine.ui.object.8b78f7afe8", { defaultValue: "Last made" }) : ('Last made')), status: 'Status', expiry: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory-engine.ui.object.2c85b57a6f", { defaultValue: "Expiry" }) : ('Expiry')) };
function _invEngCardHtml(r, cfg) {
  // Card hero: the big number under the name. Stock views show on-hand quantity;
  // a view whose rows have no quantity (Suppliers) supplies cfg.cardHero(r) →
  // { html, label, col } — `col` names the column it stands in for, so the meta
  // list below doesn't repeat it.
  const hero = (typeof cfg.cardHero === 'function') ? cfg.cardHero(r) : null;
  const ohInner = hero ? hero.html : _invOnHandInner(r);
  const onHandBig = ((!hero && (r.lowStock || _invBelowZero(r.onHand))) ? `<span style="color:var(--dk-red-fg, #991b1b)"${_invBelowZero(r.onHand) ? ` title="${_INV_BELOW_ZERO_TIP}"` : ''}>⚠ ${ohInner}</span>` : ohInner) + (hero ? '' : _invHeldHtml(r));
  const heroLabel = hero ? hero.label : 'On hand';
  const heroCol = hero ? (hero.col || '') : 'onHand';
  const cols = (COL_DEFS[cfg.viewId] || []).filter(c => !['uid', 'name', 'actions', heroCol].includes(c) && !_INV_CARDS_ONLY.has(c));
  const metaRows = [];
  cols.forEach(col => {
    if (!_invEngColShown(cfg, col)) return;
    // Material rows fold Lots + Lot balance into one "N · qty" line. Rows without a
    // lot balance (Suppliers: a bare lot count) fall through to the plain cell —
    // otherwise they rendered as "1 · —".
    if ((col === 'lotBalance' || col === 'lotCount') && r.lotBalance != null) {
      if (r.lotCount && !metaRows.some(m => m[0] === 'Lots')) metaRows.push(['Lots', `${r.lotCount} · ${_invLotBalanceHtml(r)}`]);
      return;
    }
    if (col === 'lotBalance') return;
    const val = r[col];
    if (val == null || val === '') return;
    // A view's own column names first (Clients: Kind, Active), as its table headers use.
    const label = (cfg && cfg.colLabels && cfg.colLabels[col]) || _INV_CARD_META_LABEL[col] || (COL_LABELS && COL_LABELS[col]) || col;
    const cell = _INV_CELL[col] ? _INV_CELL[col](r, cfg) : esc(String(val));
    metaRows.push([label, cell]);
  });
  const meta = metaRows.map(([k, v]) => `<div style="display:flex;justify-content:space-between;gap:8px;font-size:12px;margin-top:4px"><span style="color:var(--text-muted,#64748b)">${k}</span><span style="text-align:right">${v}</span></div>`).join('');
  const subLine = [_invEngColShown(cfg, 'uid') ? esc(r.uid || '') : '', _invEngColShown(cfg, 'supplier') && r.supplier ? esc(r.supplier) : ''].filter(Boolean).join(' · ');
  // No kebab on cards (Jun, 2026-09-14: it made the grid look busy). The row
  // actions stay on the table rows and on the item's own page, which the card
  // click opens. The thumbnail takes the top-right corner instead.
  const thumb = _invEngColShown(cfg, 'thumb') && (COL_DEFS[cfg.viewId] || []).includes('thumb') ? _invEngThumbHtml(r, cfg) : '';
  return `<div class="ing-card" data-row-id="${r.id}" onclick="${cfg.rowClickJs(r)}">
    ${thumb}
    <div class="ing-card-body" style="padding:12px">
      <div style="min-width:0${thumb ? ';padding-right:54px;min-height:44px' : ''}">
        <div style="font-weight:600;font-size:14px;line-height:1.25;word-break:break-word">${esc(r.name || '—')}${_invNameLock(r, cfg)}${cfg.rowBadge ? cfg.rowBadge(r) : ''}</div>
        ${subLine ? `<div style="font-family:monospace;font-size:11px;color:var(--text-muted,#64748b);margin-top:3px">${subLine}</div>` : ''}
      </div>
      <div style="font-size:22px;font-weight:700;margin-top:8px;line-height:1.1">${onHandBig}</div>
      <div style="font-size:10px;color:var(--text-muted,#94a3b8);text-transform:uppercase;letter-spacing:.04em;margin-top:1px">${esc(heroLabel)}</div>
      ${meta ? `<div style="margin-top:8px;border-top:1px solid var(--border);padding-top:6px">${meta}</div>` : ''}
    </div>
  </div>`;
}
function _invEngCardsHtml(rows, cfg) {
  const st = _invState(cfg);
  if (!rows.length) return `<div style="padding:40px 16px;text-align:center;color:var(--text-muted,#64748b)">${_invEngEmptyText(cfg, st)}</div>`;
  if (st.group && st.group !== 'none') {
    const { groups, keys } = _invEngGroupKeys(rows, cfg, st);
    const ccy = (rows[0] && rows[0].valueCcy) || 'USD';
    return keys.map(k => {
      const grp = groups.get(k);
      const val = grp.reduce((s, r) => s + (r.value || 0), 0);
      const hasVal = grp.some(r => r.value != null);
      return `<div style="padding:12px 14px 0;font-weight:700;font-size:13px">${esc(k)} <span style="color:var(--text-muted,#64748b);font-weight:400">· ${grp.length} item${grp.length === 1 ? '' : 's'}${hasVal ? ' · ' + _invMoney(val, ccy).replace(/<[^>]+>/g, '') : ''}</span></div>
      <div class="ing-card-grid" style="padding-top:8px">${grp.map(r => _invEngCardHtml(r, cfg)).join('')}</div>`;
    }).join('');
  }
  return `<div class="ing-card-grid">${rows.map(r => _invEngCardHtml(r, cfg)).join('')}</div>`;
}

// Group headers freeze just below the sticky thead (--inv-group-top = measured
// thead height) and their label pins LEFT at the first data column, i.e. after the
// bulk checkbox column (--inv-group-left; 0 when there's no bulk column).
function _invEngSyncGroupTop(cfg) {
  const region = document.getElementById(cfg.tableId + '-region');
  const thead = document.querySelector('#' + cfg.tableId + ' thead');
  if (!region || !thead) return;
  region.style.setProperty('--inv-group-top', Math.max(0, thead.offsetHeight - 2) + 'px');
  const cb = document.querySelector('#' + cfg.tableId + ' thead th.bulk-check-col');
  region.style.setProperty('--inv-group-left', (cb ? cb.offsetWidth : 0) + 'px');
}

// ---- funnel filter (generic, cfg.facets) -----------------------------------
function _invEngFacetBase(cfg) {
  const st = _invState(cfg);
  return cfg.rows().filter(r => r.tracked && !(cfg.sourceControl && st.source !== 'all' && r.source !== st.source));
}
function _invEngActiveFilterCount(cfg) {
  const st = _invState(cfg);
  return (cfg.facets || []).reduce((n, f) => n + (st.facets[f.field] ? st.facets[f.field].size : 0), 0);
}
function toggleInvEngFilter(viewId) {
  const cfg = _invCfgFor(viewId); if (!cfg) return;
  const ov = viewId + '-filter-overlay';
  if (document.getElementById(ov)) { flCloseFilterModal(ov, () => _invEngFilterBadge(viewId)); return; }
  flOpenFilterModal(ov, viewId + '-filter-body', 'Filter', _invEngFilterBodyHtml(cfg), () => _invEngFilterBadge(viewId));
  _invEngFilterBadge(viewId, true);
}
function _invEngFilterBadge(viewId, open) {
  const cfg = _invCfgFor(viewId); if (!cfg) return;
  const btn = document.getElementById(viewId + '-filter-toggle');
  if (btn && typeof _applyFilterToggleVisualState === 'function') _applyFilterToggleVisualState(btn, !!open, _invEngActiveFilterCount(cfg), true);
}
function _invEngRefreshFilterUI(cfg) {
  const body = document.getElementById(cfg.viewId + '-filter-body');
  if (body) body.innerHTML = _invEngFilterBodyHtml(cfg);
  _invEngFilterBadge(cfg.viewId, !!document.getElementById(cfg.viewId + '-filter-overlay'));
}
function _invEngFilterBodyHtml(cfg) {
  const st = _invState(cfg);
  const base = _invEngFacetBase(cfg);
  const groups = (cfg.facets || []).map(f => {
    const set = _invFacet(st, f.field);
    const counts = new Map();
    base.forEach(r => { const v = (r[f.field] || '').trim(); if (v) counts.set(v, (counts.get(v) || 0) + 1); });
    const keys = [...counts.keys()].sort((a, b) => a.localeCompare(b));
    const chips = keys.length ? keys.map(k => {
      const safe = escJsAttr(k);
      return `<button class="ing-filter-chip${set.has(k) ? ' on' : ''}" onclick="_invEngToggleFacet('${cfg.viewId}','${f.field}','${safe}')">${esc(`${k} (${counts.get(k)})`)}</button>`;
    }).join('') : `<span style="color:var(--dk-faint, #94a3b8);font-size:12px;font-style:italic">none</span>`;
    return `<div class="ing-filter-group"><span class="ing-filter-label">${esc(f.label)}</span><div class="ing-filter-chips">${chips}</div></div>`;
  }).join('');
  return `<div class="ing-filter-row">${groups}
    <div class="ing-filter-group" style="margin-left:auto"><button class="btn btn-secondary btn-sm" onclick="_invEngClearFacets('${cfg.viewId}')">× Clear all</button></div>
  </div>`;
}
function _invEngToggleFacet(viewId, field, val) {
  const cfg = _invCfgFor(viewId); if (!cfg) return;
  const set = _invFacet(_invState(cfg), field);
  if (set.has(val)) set.delete(val); else set.add(val);
  renderInvList(cfg); _invEngRefreshFilterUI(cfg);
}
function _invEngClearFacets(viewId) {
  const cfg = _invCfgFor(viewId); if (!cfg) return;
  const st = _invState(cfg); Object.values(st.facets).forEach(s => s.clear());
  renderInvList(cfg); _invEngRefreshFilterUI(cfg);
}
function _invEngClearFilters(viewId) {
  const cfg = _invCfgFor(viewId); if (!cfg) return;
  const st = _invState(cfg); st.kpi.clear(); st.search = ''; Object.values(st.facets).forEach(s => s.clear());
  renderInvList(cfg); _invEngRefreshFilterUI(cfg);
}

// ---- toolbar control setters -----------------------------------------------
// group / mode / source persist via saveViewPref (not raw localStorage) so Pro
// syncs them per-user across devices — same mechanism as the library views. In
// Free mode saveViewPref is just a localStorage write (no __pro hook), so
// behavior is unchanged. See _invRehydrateViewPrefs for the pull-side repaint.
function _invSaveViewPref(key, val) { if (typeof saveViewPref === 'function') saveViewPref(key, val); else { try { localStorage.setItem(key, val); } catch (_) {} } }
function setInvEngGroup(viewId, field) { const cfg = _invCfgFor(viewId); if (!cfg) return; const st = _invState(cfg); st.group = field || 'none'; _invSaveViewPref('formlab_' + viewId + '_group', st.group); renderInvList(cfg); }
function setInvEngMode(viewId, m) { const cfg = _invCfgFor(viewId); if (!cfg) return; const st = _invState(cfg); st.mode = (m === 'cards') ? 'cards' : 'table'; _invSaveViewPref('formlab_' + viewId + '_mode', st.mode); renderInvList(cfg); }
function setInvEngSource(viewId, v) { const cfg = _invCfgFor(viewId); if (!cfg) return; const st = _invState(cfg); st.source = ['ingredient', 'product'].includes(v) ? v : 'all'; _invSaveViewPref('formlab_' + viewId + '_source', st.source); renderInvList(cfg); }
function _invEngToggleKpi(viewId, key) {
  const cfg = _invCfgFor(viewId); if (!cfg) return; const st = _invState(cfg);
  if (st.kpi.has(key)) st.kpi.delete(key);
  else { if (key === 'untracked') st.kpi.clear(); else st.kpi.delete('untracked'); st.kpi.add(key); }   // untracked is exclusive
  renderInvList(cfg);
}
function _invEngOnSearch(viewId, v) {
  const cfg = _invCfgFor(viewId); if (!cfg) return;
  const st = _invState(cfg); st.search = v || '';
  const rows = _invEngRows(cfg);
  const tb = document.getElementById(cfg.tbodyId);
  const cr = document.getElementById(cfg.viewId + '-cards-region');
  if (tb) {
    tb.innerHTML = _invEngRowsHtml(rows, cfg);
    if (typeof applyColConfig === 'function') applyColConfig(cfg.tableId, cfg.viewId);
    if (typeof flStripeRows === 'function') flStripeRows('#' + cfg.tableId + ' tbody');
    if (cfg.bulk && typeof _bulkUpdateBar === 'function') _bulkUpdateBar(cfg.tbodyId);
    _invEngSyncGroupTop(cfg);
  } else if (cr) cr.innerHTML = _invEngCardsHtml(rows, cfg);
  const titleEl = document.getElementById('page-title');
  if (titleEl) { const stats = _invEngStats(cfg); titleEl.textContent = _invEngTitle(cfg, rows.length, stats); }
}
// cfg.stats() sees TRACKED rows only (every KPI is about stock); the untracked
// count rides alongside so the "Not tracked" tile can show it.
function _invEngStats(cfg) {
  const all = cfg.rows();
  const stats = cfg.stats(all.filter(r => r.tracked));
  stats.untracked = all.filter(r => !r.tracked && r.source !== 'product').length;
  return stats;
}
function _invEngTitle(cfg, shown, stats) {
  const st = _invState(cfg);
  if (st.kpi.has('untracked')) return `${cfg.title} (${shown} not tracked${st.search || _invEngActiveFilterCount(cfg) ? ' · filtered' : ''})`;
  const filtering = st.search || st.kpi.size || _invEngActiveFilterCount(cfg) || (cfg.sourceControl && st.source !== 'all');
  return filtering ? `${cfg.title} (${shown} of ${stats.total})` : `${cfg.title} (${stats.total})`;
}

// ---- the render ------------------------------------------------------------
function renderInvList(cfg) {
  const st = _invState(cfg);
  // The open filter row lives in the card this redraws: it is put back afterwards (20 Nov, the filter is inline now).
  const _keepOv = document.getElementById(cfg.viewId + '-filter-overlay');
  const titleEl = document.getElementById('page-title');
  if (cfg.viewInfo) _viewInfoHtml = cfg.viewInfo;

  if (typeof hasFeature === 'function' && cfg.proFeature && !hasFeature(cfg.proFeature)) {
    if (titleEl) titleEl.textContent = cfg.title;
    document.getElementById('topbar-actions').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory-engine.html.template.41d4c21689", { defaultValue: "<button class=\"btn btn-info-subtle\" onclick=\"showInfoPopover(this)\" title=\"About {{p0}}\" aria-label=\"About\"><span class=\"fl-info\" aria-hidden=\"true\"></span><span class=\"topbar-of-label\">&nbsp;About</span></button>", p0: esc(cfg.title) }) : (`<button class="btn btn-info-subtle" onclick="showInfoPopover(this)" title="About ${esc(cfg.title)}" aria-label="About"><span class="fl-info" aria-hidden="true"></span><span class="topbar-of-label">&nbsp;About</span></button>`));
    document.getElementById('content').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory-engine.html.template.52b88cda0b", { defaultValue: "{{p0}} <div class=\"card\" style=\"max-width:520px;margin:48px auto\"><div class=\"card-body\" style=\"text-align:center;padding:28px 24px\"> <div style=\"font-size:26px;line-height:1\"><span class=\"fl-pro\" aria-hidden=\"true\"></span></div> <div style=\"margin-top:10px;font-weight:700;font-size:16px;color:var(--dk-blue-fg, #2563eb)\">{{p1}} is a Pro feature</div> <div style=\"margin:10px auto 16px;max-width:380px;font-size:13px;color:var(--text-muted,#64748b);line-height:1.55\">{{p2}}</div> <button class=\"btn btn-primary\" onclick=\"proUpsell('{{p3}}')\">✦ What's in Pro?</button> </div></div>", p0: _invEngTabsHtml(cfg), p1: esc(cfg.title), p2: cfg.proBlurb || '', p3: cfg.proFeature }) : (`
      ${_invEngTabsHtml(cfg)}
      <div class="card" style="max-width:520px;margin:48px auto"><div class="card-body" style="text-align:center;padding:28px 24px">
        <div style="font-size:26px;line-height:1"><span class="fl-pro" aria-hidden="true"></span></div>
        <div style="margin-top:10px;font-weight:700;font-size:16px;color:var(--dk-blue-fg, #2563eb)">${esc(cfg.title)} is a Pro feature</div>
        <div style="margin:10px auto 16px;max-width:380px;font-size:13px;color:var(--text-muted,#64748b);line-height:1.55">${cfg.proBlurb || ''}</div>
        <button class="btn btn-primary" onclick="proUpsell('${cfg.proFeature}')">✦ What's in Pro?</button>
      </div></div>`));
    return;
  }

  const rows = _invEngRows(cfg);
  const stats = _invEngStats(cfg);
  if (titleEl) titleEl.textContent = _invEngTitle(cfg, rows.length, stats);

  document.getElementById('topbar-actions').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory-engine.html.template.024568532d", { defaultValue: "<button class=\"btn btn-info-subtle\" onclick=\"showInfoPopover(this)\" title=\"About {{p0}}\" aria-label=\"About\"><span class=\"fl-info\" aria-hidden=\"true\"></span><span class=\"topbar-of-label\">&nbsp;About</span></button> {{p1}} {{p2}}", p0: esc(cfg.title), p1: cfg.topbarActions ? cfg.topbarActions(stats) : '', p2: typeof lsExportMenuHtml === 'function' ? lsExportMenuHtml({ tableId: cfg.tableId, csvFilename: cfg.viewId, pdfOnclick: `printTable('${cfg.tableId}','${cfg.title}')`, btnClass: 'btn btn-secondary', importItems: cfg.importItems || '', importTitle: cfg.importTitle }) : '' }) : (`
    <button class="btn btn-info-subtle" onclick="showInfoPopover(this)" title="About ${esc(cfg.title)}" aria-label="About"><span class="fl-info" aria-hidden="true"></span><span class="topbar-of-label">&nbsp;About</span></button>
    ${cfg.topbarActions ? cfg.topbarActions(stats) : ''}
    ${typeof lsExportMenuHtml === 'function' ? lsExportMenuHtml({ tableId: cfg.tableId, csvFilename: cfg.viewId, pdfOnclick: `printTable('${cfg.tableId}','${cfg.title}')`, btnClass: 'btn btn-secondary', importItems: cfg.importItems || '', importTitle: cfg.importTitle }) : ''}`));

  const isCards = st.mode === 'cards';
  const fieldsBtn = `<span class="ing-cols-btn">${typeof colsBtn === 'function' ? colsBtn(cfg.viewId, isCards ? 'Card fields' : 'Columns', true) : ''}</span>`;
  const cols = _invEngTableCols(cfg);
  const thHtml = cols.map(col => {
    if (col === 'actions') return `<th data-col="actions" style="text-align:right">Actions</th>`;
    const label = (cfg.colLabels && cfg.colLabels[col]) || (COL_LABELS && COL_LABELS[col]) || col;
    return thSort(cfg.viewId, col, label, _INV_COL_ALIGN[col] === 'right' ? 'text-align:right' : '');
  }).join('\n              ');
  const bulkBar = (cfg.bulk && typeof _bulkBarHtml === 'function') ? `<div id="${cfg.viewId}-bulk-bar-wrap">${_bulkBarHtml(cfg.tbodyId, null, cfg.bulkBar || '')}</div>` : '';
  const tableRegion = `${bulkBar}
      <div id="${cfg.tableId}-region">
        <div class="table-wrap">
          <table id="${cfg.tableId}" class="inv-list-table">
            <thead><tr>${cfg.bulk && typeof bulkCheckboxTh === 'function' ? bulkCheckboxTh(cfg.tbodyId) : ''}
              ${thHtml}
            </tr></thead>
            <tbody id="${cfg.tbodyId}">${_invEngRowsHtml(rows, cfg)}</tbody>
          </table>
        </div>
      </div>`;
  const cardsRegion = `<div id="${cfg.viewId}-cards-region" style="flex:1 1 auto;overflow:auto;min-height:0">${_invEngCardsHtml(rows, cfg)}</div>`;

  const sourceControlHtml = cfg.sourceControl
    ? `<span class="ing-group-ctl">${_invEngSelectHtml(cfg.sourceOptions, st.source, `setInvEngSource('${cfg.viewId}',this.value)`, 'Source: ')}</span>` : '';
  // A list with nothing to group by (Locations: each row is already the group) shows no Group menu.
  const groupControlHtml = (cfg.groupOptions || []).length > 1 ? `<span class="ing-group-ctl">${_invEngSelectHtml(cfg.groupOptions, st.group, `setInvEngGroup('${cfg.viewId}',this.value)`, 'Group: ')}</span>` : '';
  const viewToggleHtml = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.inventory-engine.ui.var.bb1605b3f6", { defaultValue: "<div class=\"view-toggle\" role=\"group\" aria-label=\"View mode\"> <button class=\"view-toggle-btn{{p0}}\" onclick=\"setInvEngMode('{{p1}}','table')\">Table</button> <button class=\"view-toggle-btn{{p2}}\" onclick=\"setInvEngMode('{{p3}}','cards')\">Cards</button> </div>", p0: st.mode === 'table' ? ' on' : '', p1: cfg.viewId, p2: st.mode === 'cards' ? ' on' : '', p3: cfg.viewId }) : (`<div class="view-toggle" role="group" aria-label="View mode">
    <button class="view-toggle-btn${st.mode === 'table' ? ' on' : ''}" onclick="setInvEngMode('${cfg.viewId}','table')">Table</button>
    <button class="view-toggle-btn${st.mode === 'cards' ? ' on' : ''}" onclick="setInvEngMode('${cfg.viewId}','cards')">Cards</button>
  </div>`));
  const funnelHtml = (cfg.facets && cfg.facets.length) ? `<button id="${cfg.viewId}-filter-toggle" class="btn btn-secondary btn-sm ing-filter-btn" onclick="toggleInvEngFilter('${cfg.viewId}')" title="Filter" aria-label="Filter">${typeof ICON !== 'undefined' ? ICON.funnel : ''}${_invEngActiveFilterCount(cfg) ? ` <span class="ing-filter-badge">${_invEngActiveFilterCount(cfg)}</span>` : ''}</button>` : '';
  const searchInfo = cfg.searchHelp ? `<button type="button" class="ing-search-info" aria-label="Search and filter help" data-help="${cfg.searchHelp}" onmouseenter="_ingSearchInfoEnter(this)" onmouseleave="_ingSearchInfoHide()" onclick="_ingSearchInfoToggle(this)"><span class="fl-info" aria-hidden="true" style="width:15px;height:15px"></span></button>` : '';

  document.getElementById('content').innerHTML = `
    ${_invEngTabsHtml(cfg)}
    <div class="card list-card">
      ${_invEngKpiHtml(cfg, stats)}
      <div class="card-header">
        <div class="ing-toolbar" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;flex:1">
          <span class="ing-search-wrap"><input id="${cfg.viewId}-search" type="text" placeholder="Search & filter" oninput="_invEngOnSearch('${cfg.viewId}',this.value)" title="Free-text, or a smart query." /><button type="button" class="ing-search-clear" onclick="_invEngOnSearch('${cfg.viewId}','');document.getElementById('${cfg.viewId}-search').value=''" title="Clear search" aria-label="Clear search">✕</button>${searchInfo}</span>
          ${funnelHtml}
          ${sourceControlHtml}
          ${groupControlHtml}
          ${viewToggleHtml}
          ${typeof lsListToolbarHtml === 'function' ? lsListToolbarHtml({ view: cfg.viewId, tableId: cfg.tableId, csvFilename: cfg.viewId, pdfOnclick: `printTable('${cfg.tableId}','${cfg.title}')`, fieldsBtn, exportMenu: false, compact: true }) : fieldsBtn}
        </div>
      </div>
      <div id="${cfg.viewId}-search-status" style="display:none;padding:0 24px 6px;flex:0 0 auto"></div>
      ${isCards ? cardsRegion : tableRegion}
    </div>`;
  const si = document.getElementById(cfg.viewId + '-search');
  if (si && st.search) si.value = st.search;
  if (_keepOv && !_keepOv.isConnected && typeof flFilterRemount === 'function') flFilterRemount(_keepOv);
  if (!isCards) requestAnimationFrame(() => {
    if (typeof applyColConfig === 'function') applyColConfig(cfg.tableId, cfg.viewId);
    if (typeof flStripeRows === 'function') flStripeRows('#' + cfg.tableId + ' tbody');
    if (cfg.bulk && typeof _bulkUpdateBar === 'function') _bulkUpdateBar(cfg.tbodyId);
    _invEngSyncGroupTop(cfg);
  });
  // A view's own extra above the list (Clients: "Shipped to, not a client yet", 7 Dec); runs on every re-render.
  if (typeof cfg.afterRender === 'function') { try { cfg.afterRender(); } catch (e) { console.warn('[inv] afterRender', e); } }
}
