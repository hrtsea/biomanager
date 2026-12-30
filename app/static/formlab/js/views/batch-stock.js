var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// BATCH STOCK — the batch as a finished-goods lot (Production Inventory, Slice 1).
// A batch has a produced quantity that draws down over time: sample pulls, derived
// sub-batches, and now a batch-native drawdown LEDGER (shipments / manual
// adjustments) stored on the batch record itself (`b.stockLedger`), so it syncs
// with the batch — no new synced entity. Remaining = produced − samples − child
// draws + Σ(ledger deltas), the number the Finished-Goods roll-up shows on-hand.
// See docs/PRODUCTION_INVENTORY_PLAN.md. Whole subsystem is Pro (teaser-lock Free).
// ============================================================

// Which batch-detail tab is showing; renderBatchDetail restores it after a
// re-render so recording a movement doesn't bounce back to Overview.
let _activeBatchTab = 'overview';

function _fmtQ(n) { if (n == null || !isFinite(n)) return '—'; return String(+(+n).toFixed(3)); }

// ---- Smart unit for the Stock tab -----------------------------------------
// Every quantity on the tab (Remaining, the breakdown, the movement deltas) shows
// in ONE shared display unit and cycles together on click, so 2490 g reads as
// 2.49 kg and switching the Remaining unit switches the whole tab. Reuses the
// inventory roll-up's auto-scale + convert helpers (_invOhBestUnit / _invOhConvert /
// _invOhUnitList / _invNum) and its per-id preference map (_INV_OH_UNIT), keyed
// 'bstk-<batchId>' so the choice survives an in-place re-render.
// Same treatment as an ingredient's Inventory tab (25h, Jun: "similar treatment to Batches stock
// view?"): the unit choice is remembered per batch on this device (it was lost on reload), a
// "Show in" menu sets it, and the click cycle skips mg / µL unless the batch is that small.
const _BSTK_UNIT_KEY = 'formlab_bstk_unit';
function _bstkPrefMap() { try { return JSON.parse(localStorage.getItem(_BSTK_UNIT_KEY) || '{}') || {}; } catch (_) { return {}; } }
function _bstkPref(bid) {
  const key = 'bstk-' + bid;
  if (typeof _INV_OH_UNIT !== 'undefined' && _INV_OH_UNIT[key]) return _INV_OH_UNIT[key];
  return _bstkPrefMap()[bid] || null;
}
function _bstkSetPref(bid, unit) {
  const key = 'bstk-' + bid;
  if (typeof _INV_OH_UNIT !== 'undefined') { if (unit) _INV_OH_UNIT[key] = unit; else delete _INV_OH_UNIT[key]; }
  const m = _bstkPrefMap();
  if (unit) m[bid] = unit; else delete m[bid];
  try { localStorage.setItem(_BSTK_UNIT_KEY, JSON.stringify(m)); } catch (_) {}
}
function _bstkUnits(baseUnit) {
  const all = (typeof _invOhUnitList === 'function') ? _invOhUnitList(baseUnit) : [];
  return all.filter(u => !['mg', 'µL', 'uL'].includes(u) || u === baseUnit);
}
function _bstkShowIn(bid, unit) {
  _bstkSetPref(bid, unit || null);
  if (typeof renderBatchDetail === 'function') renderBatchDetail(bid);
}
function _bstkUnit(bid, baseUnit, scaleValue) {
  const pref = _bstkPref(bid);
  if (pref && typeof _invOhConvert === 'function' && _invOhConvert(1, baseUnit, pref) != null) return pref;
  return (typeof _invOhBestUnit === 'function') ? _invOhBestUnit(scaleValue, baseUnit) : baseUnit;
}
// A quantity rendered in dispUnit. Clickable (cycles the whole tab's unit) when the
// base unit has a convertible ladder; otherwise a plain formatted value.
function _bstkQty(bid, raw, baseUnit, dispUnit) {
  if (raw == null || !isFinite(raw)) return (typeof _invNum === 'function') ? _invNum(null, '') : '—';
  const dv = (dispUnit === baseUnit || typeof _invOhConvert !== 'function') ? raw : _invOhConvert(raw, baseUnit, dispUnit);
  const canTip = (typeof _invOhUnitList === 'function') && _invOhUnitList(baseUnit).length > 1;
  const shown = (typeof _invNum === 'function') ? _invNum(dv == null ? raw : dv, dispUnit, canTip ? { noTitle: true } : null) : (_fmtQ(dv == null ? raw : dv) + ' ' + esc(dispUnit));
  const canCycle = (typeof _invOhUnitList === 'function') && _invOhUnitList(baseUnit).length > 1;
  if (!canCycle) return shown;
  return `<span class="inv-oh" data-rid="bstk-${bid}" data-oh="${raw}" data-unit="${esc(baseUnit)}" onclick="event.stopPropagation();_bstkCycleUnit('${bid}')" title="${esc((typeof _invOhTitle === 'function') ? _invOhTitle(dv == null ? raw : dv, dispUnit) : flMsg('ui.bstk.click_unit', null, "click to change unit"))}" style="cursor:pointer;border-bottom:1px dotted var(--text-muted,#94a3b8)">${shown}</span>`;
}
// Cycle every quantity on the tab to the next unit in the ladder, together. Each
// span converts its OWN stored value (data-oh); the scale "home" is the largest
// value so returning to it clears the preference (back to auto-scale).
function _bstkCycleUnit(bid) {
  const key = 'bstk-' + bid;
  const sel = '.inv-oh[data-rid="' + (window.CSS && CSS.escape ? CSS.escape(key) : key) + '"]';
  const spans = document.querySelectorAll(sel);
  if (!spans.length) return;
  const base = spans[0].dataset.unit;
  const list = _bstkUnits(base);
  if (list.length < 2) return;
  let anchor = 0;
  spans.forEach(s => { const v = Math.abs(parseFloat(s.dataset.oh)); if (isFinite(v) && v > anchor) anchor = v; });
  const best = _invOhBestUnit(anchor, base);
  const cur = _bstkPref(bid) || best;
  const next = list[(Math.max(0, list.indexOf(cur)) + 1) % list.length];
  _bstkSetPref(bid, next === best ? null : next);
  const pick = document.getElementById('bstk-showin-' + bid);
  if (pick) pick.value = next;
  spans.forEach(s => {
    const raw = parseFloat(s.dataset.oh);
    const cv = _invOhConvert(raw, base, next);
    s.innerHTML = _invNum(cv, next, { noTitle: true });
    if (typeof _invOhTitle === 'function') s.title = _invOhTitle(cv == null ? raw : cv, next);
  });
}

// Movements table sort state, per batch: { col: 'date'|'type'|'qty', dir: 1|-1 }.
const _bstkMoveSort = {};

function _batchLedger(b) { return (b && Array.isArray(b.stockLedger)) ? b.stockLedger : []; }

// One ledger entry's delta expressed in `unit` (via the formula's density for
// mass↔volume). Returns null when it can't be converted (excluded from sums).
function _batchLedgerDelta(entry, unit, formula) {
  const d = parseFloat(entry.delta);
  if (!isFinite(d)) return null;
  const from = (entry.unit || unit || '').trim();
  if (!from || from === unit) return d;
  if (typeof convertQuantity === 'function') {
    const c = convertQuantity(d, from, unit, formula);
    return (c != null && isFinite(c)) ? c : null;
  }
  return null;
}

// Net signed effect of the manual ledger (shipments + adjustments) in `unit`.
// Negative = net drawn down. Used by the Stock tab AND the FG roll-up on-hand.
function _batchLedgerNet(b, unit, formula) {
  let net = 0;
  _batchLedger(b).forEach(e => { const v = _batchLedgerDelta(e, unit, formula); if (v != null) net += v; });
  return net;
}

// The single source of truth for a batch's stock numbers.
// Which batches hold finished goods (Jun, 2026-10-18: "if a batch has an expiration date and it
// expires, it stays in needs attention forever"). A Planned batch isn't made yet, and a Failed or
// Cancelled one never made usable product: they hold none, so they never count as stock, expire in
// Needs Attention, or add value. Any other status (In Progress, Completed, a custom one, none) does.
const _BATCH_NO_STOCK_RX = /^(planned|failed|cancell?ed)$/i;
function flBatchHoldsStock(b) { return !!b && !_BATCH_NO_STOCK_RX.test(String(b.status || '').trim()); }
// A remainder smaller than the stock tab shows or takes (3 decimals of the batch unit) is empty (Jun,
// 2026-10-19: BATCH-QCS-0004 read "0 kg" but its formula still had 0.3 mg in stock and "expiring in
// 11 d" in Needs Attention). A sample drawn as 256.5546889… g and a shipment of the rounded 19 743.445 g
// left 0.000311 g. Below what anyone can see or record, so it counts as none.
const _BATCH_STOCK_EPS = 0.0005;
function flBatchSnapRemaining(v) { return (v != null && isFinite(v) && v > 0 && v < _BATCH_STOCK_EPS) ? 0 : v; }

// Blends draw on their parents (35i, Jun 10 Dec: "count and warn"). A blend batch or sample lists its parents in
// sourceBlend with the amount it took; that amount leaves the parent like a sample pull or a sub-batch does. Before,
// BATCH-0188 (500 g, 250 g sampled) still showed 250 g on hand after all of it went into BATCH-0228.
// Index: parent id → [{ blend, blendKind, amount, unit }], built once per draw (flPassMemo), else scanned.
function flBlendDrawsOf(parentKind, parentId) {
  const build = () => {
    const m = new Map();
    for (const [coll, bk] of [['batches', 'batch'], ['samples', 'sample']]) {
      (db[coll] || []).forEach(e => {
        if (!e || !Array.isArray(e.sourceBlend)) return;
        e.sourceBlend.forEach(r => {
          const k = r && (r.batchId ? 'batch:' + r.batchId : r.sampleId ? 'sample:' + r.sampleId : null);
          if (!k) return;
          let a = m.get(k); if (!a) m.set(k, a = []);
          a.push({ blend: e, blendKind: bk, amount: parseFloat(r.amount), unit: (r.unit || '').trim() });
        });
      });
    }
    // An intermediate taken from its own batch (dogfood 17 Dec: the paint's 11.6 kg of mill base named no batch, so a
    // recall stopped at the paint): an as-prepared sub-formula row's fromBatchId draws that amount, like a blend does.
    (db.batches || []).forEach(e => {
      if (!e || e._trashed || e.deletedAt || !Array.isArray(e.actualComposition)) return;
      e.actualComposition.forEach(c => {
        if (!c || !c.fromBatchId || !c.formulationId) return;
        const q = flIntermediateQty(e, c); if (!q) return;
        const k = 'batch:' + c.fromBatchId;
        let a = m.get(k); if (!a) m.set(k, a = []);
        a.push({ blend: e, blendKind: 'batch', amount: q.amount, unit: q.unit, via: 'intermediate' });
      });
    });
    return m;
  };
  const m = (typeof flPassMemo === 'function') ? flPassMemo('blendDraws', build) : build();
  return m.get(parentKind + ':' + parentId) || [];
}
// What an as-prepared row takes, in an amount and unit: as written, or a % of the batch's own amount.
function flIntermediateQty(b, c) {
  const a = parseFloat(c && c.amount); if (!(a > 0)) return null;
  const u = String((c && c.unit) || '').trim();
  if (!u || /%$/.test(u)) {
    const be = (typeof effectiveBatchAmount === 'function') ? effectiveBatchAmount(b) : { amount: parseFloat(b && b.targetQuantity) };
    return be && be.amount > 0 ? { amount: +(a / 100 * be.amount).toFixed(6), unit: (b.unit || '').trim() } : null;
  }
  return { amount: a, unit: u };
}
// The batches a batch took intermediates from: [{ row, idx, src }] (src null when that batch is gone).
function flIntermediateSourcesOf(b) {
  return ((b && b.actualComposition) || []).map((row, idx) => ({ row, idx })).filter(x => x.row && x.row.fromBatchId && x.row.formulationId)
    .map(x => ({ ...x, src: (db.batches || []).find(y => y && y.id === x.row.fromBatchId && !y._trashed && !y.deletedAt) || null }));
}
// The batches a blend (batch or sample) was mixed from: [{ batch, amount, unit, sample }], a blended sample standing for
// the batch it was pulled from, or for its own blend (round 14: the recall reports followed sub-batches and intermediates
// but not blends, so BATCH-0257 read "made from 0 raw-material lots").
function flBlendParentsOf(rec, _depth) {
  const out = [], d = _depth || 0;
  if (!rec || d > 10) return out;
  (Array.isArray(rec.sourceBlend) ? rec.sourceBlend : []).forEach(r => {
    if (!r) return;
    const amount = parseFloat(r.amount), unit = r.unit || '';
    if (r.batchId) { const b = (db.batches || []).find(x => x && x.id === r.batchId && !x._trashed && !x.deletedAt); out.push({ batch: b || null, batchId: r.batchId, amount, unit, sample: null }); return; }
    const s = r.sampleId ? (db.samples || []).find(x => x && x.id === r.sampleId) : null;
    if (!s) return;
    const b = s.batchId ? (db.batches || []).find(x => x && x.id === s.batchId && !x._trashed && !x.deletedAt) : null;
    if (b) out.push({ batch: b, batchId: b.id, amount, unit, sample: s });
    else flBlendParentsOf(s, d + 1).forEach(p => out.push({ ...p, amount: NaN, unit: '', sample: s }));   // its share of that sample isn't this blend's
  });
  return out;
}
// Did this blend take material from that batch?
function flBlendTook(rec, batchId) { return !!(rec && Array.isArray(rec.sourceBlend) && rec.sourceBlend.length) && flBlendParentsOf(rec).some(p => p.batchId === batchId); }
// The formula a blend keeps: the one every parent was made to (round 14: 18 kg + 2 kg of one paint lost its formula,
// cost, and QC panel). Parents of different formulas make something new: ''. The version is the largest share's.
function flBlendFormulaOf(rows) {
  let fid = null, best = null, top = -1;
  for (const r of rows || []) {
    if (!r || !(r.batchId || r.sampleId)) continue;
    let e = r.batchId ? (db.batches || []).find(x => x && x.id === r.batchId) : (db.samples || []).find(x => x && x.id === r.sampleId);
    if (e && !r.batchId && e.batchId) e = (db.batches || []).find(x => x && x.id === e.batchId) || e;
    const id = e && e.formulationId;
    if (!id || (fid && id !== fid)) return null;
    fid = id;
    const q = parseFloat(r.amount), kg = typeof massToKg === 'function' && massToKg(r.unit) != null ? q * massToKg(r.unit) : q;
    if (kg > top) { top = kg; best = e; }
  }
  if (!fid || !(db.formulations || []).some(f => f && f.id === fid && !f._trashed)) return null;
  const out = { formulationId: fid };
  if (best && best.formulaVersionId) { out.formulaVersionId = best.formulaVersionId; out.formulaVersionNumber = best.formulaVersionNumber; }
  return out;
}
// Batches on hold whose material is in this one, through a parent, a blend, or an intermediate, up the chain.
function flBatchHeldSources(b) {
  const out = [], seen = new Set([b && b.id]);
  const walk = (x, n) => {
    if (!x || n > 10) return;
    const parent = x.parentBatchId ? (db.batches || []).find(y => y && y.id === x.parentBatchId && !y._trashed) : null;
    const ups = [{ batch: parent }, ...flBlendParentsOf(x), ...flIntermediateSourcesOf(x).map(s => ({ batch: s.src }))];
    ups.forEach(u => {
      if (!u.batch || seen.has(u.batch.id)) return;
      seen.add(u.batch.id);
      if (flBatchOnHold(u.batch)) out.push({ batch: u.batch, into: x, amount: u.amount, unit: u.unit || '' });
      walk(u.batch, n + 1);
    });
  };
  walk(b, 0);
  return out;
}
function flBatchHeldSourcesText(b) {
  return flBatchHeldSources(b).map(h => `${h.amount > 0 ? flMsg('ui.bstk.held_of', { p0: +(+h.amount).toFixed(3), p1: h.unit }, +(+h.amount).toFixed(3) + ' ' + h.unit + ' of ') : ''}${h.batch.uid || flMsg('ui.stk.a_batch', null, 'a batch')}${h.batch.fgHold.reason ? ' (' + String(h.batch.fgHold.reason).trim().replace(/[.\s]+$/, '') + ')' : ''}`).join('; ');
}
// A parent on hold (dogfooding 10 Dec, Jun: "warn like the over-draw is fine"): BATCH-0223 was on hold for a customer
// complaint when a rework blend took 1 kg of it. A hold blocks shipments; a blend or sub-batch drawing on it only warns.
function flBatchOnHoldNote(b) {
  const h = b && b.fgHold;
  if (!h || !h.at || h.releasedAt) return '';
  const why = String(h.reason || '').trim().replace(/[.\s]+$/, '');
  return flMsg('ui.bstk.hold_note', { p0: b.uid || flMsg('ui.bstk.this_batch', null, 'This batch'), p1: why ? ': ' + why : '' }, `${b.uid || 'This batch'} is on hold${why ? ': ' + why : ''}. Check with QA before using it.`);
}
// Draws you can't see (0278, Jun 10 Dec: "Server rollup"): a blend or sub-batch in a restricted project you aren't on
// that drew on this batch or sample. The server sums them into rollup rows in stock movements (data.fgBatchId /
// fgSampleId, the amount, unit and kind; no record, person or project), shown only to people who can't see that
// project, so everyone's stock comes out the same. Index: 'batch:id' | 'sample:id' → [{ amount, unit, unitMass, draw }].
function flHiddenDrawsOf(parentKind, parentId) {
  const build = () => {
    const m = new Map();
    ((typeof db !== 'undefined' && db && db.stockMovements) || []).forEach(x => {
      if (!x || !x.rollup || !(x.fgBatchId || x.fgSampleId)) return;
      const k = x.fgBatchId ? 'batch:' + x.fgBatchId : 'sample:' + x.fgSampleId;
      let a = m.get(k); if (!a) m.set(k, a = []);
      a.push({ amount: -(parseFloat(x.delta) || 0), unit: (x.unit || '').trim(), unitMass: x.unitMass, draw: x.draw || 'blend' });
    });
    return m;
  };
  const m = (typeof flPassMemo === 'function') ? flPassMemo('hiddenDraws', build) : build();
  return m.get(parentKind + ':' + parentId) || [];
}
function flHiddenDrawnFromBatch(b, f) {
  let drawn = 0, unconvertible = 0;
  const unit = (b && b.unit || '').trim();
  flHiddenDrawsOf('batch', b && b.id).forEach(d => {
    if (!(d.amount > 0)) return;
    const c = (typeof flQtyToBatchUnit === 'function') ? flQtyToBatchUnit(d.amount, d.unit, b, f, d.unitMass) : (d.unit === unit ? d.amount : null);
    if (c == null || !isFinite(c)) unconvertible++; else drawn += c;
  });
  return { drawn, unconvertible };
}
// What blends took from a batch, in the batch's unit. exceptBlendId leaves one blend out (the one being edited).
function flBlendDrawnFromBatch(b, f, exceptBlendId) {
  let drawn = 0, unconvertible = 0;
  const unit = (b && b.unit || '').trim();
  flBlendDrawsOf('batch', b && b.id).forEach(d => {
    if (exceptBlendId && d.blend.id === exceptBlendId) return;
    if (!(d.amount > 0)) return;
    const c = (typeof flQtyToBatchUnit === 'function') ? flQtyToBatchUnit(d.amount, d.unit, b, f) : (d.unit === unit ? d.amount : null);
    if (c == null || !isFinite(c)) unconvertible++; else drawn += c;
  });
  return { drawn, unconvertible };
}

function _batchStockSummary(b) {
  const f = (typeof flBatchFormula === 'function' ? flBatchFormula(b) : db.formulations.find(x => x.id === b.formulationId));
  const be = (typeof effectiveBatchAmount === 'function') ? effectiveBatchAmount(b) : { amount: parseFloat(b.targetQuantity), isActual: false };
  const unit = (b.unit || '').trim();
  const sb = (typeof _computeSampleBudget === 'function') ? _computeSampleBudget(b.id, null, null) : null;
  const cb = (typeof _computeBatchBudget === 'function') ? _computeBatchBudget(b.id, null, null) : null;
  const samplesDrawn = (sb && isFinite(sb.consumed)) ? sb.consumed : 0;
  const childDrawn = (cb && isFinite(cb.consumed)) ? cb.consumed : 0;
  const blendDrawn = flBlendDrawnFromBatch(b, f).drawn;
  const hiddenDrawn = flHiddenDrawnFromBatch(b, f).drawn;   // 0278: restricted work you can't see
  // Split the ledger for display: shipments (always out) vs adjustments (signed).
  // Returns from samples are their own line (dogfood 6 Dec: "+2 candle adjusted" for two candles a sample gave back).
  let shipped = 0, adjusted = 0, returned = 0;
  _batchLedger(b).forEach(e => {
    const v = _batchLedgerDelta(e, unit, f); if (v == null) return;
    if (e.kind === 'shipment') shipped += -v; else if (e.kind === 'return') returned += v; else adjusted += v;
  });
  const produced = be.amount;
  const holds = flBatchHoldsStock(b);
  const raw = (produced != null && isFinite(produced)) ? produced - samplesDrawn - childDrawn - blendDrawn - hiddenDrawn + (adjusted + returned - shipped) : null;
  const remaining = raw != null
    ? (holds ? flBatchSnapRemaining(Math.max(0, raw)) : 0)
    : null;
  // Dogfooding 10 Dec (scenario 4): BATCH-0223 read 0 left while its movements ran to −0.13 kg (a blend took 1 kg of the
  // 0.87 left). Remaining stays floored at 0; overdrawn says by how much the records take more than was made.
  const overdrawn = (holds && raw != null && raw < -_BATCH_STOCK_EPS) ? -raw : 0;
  const bestBy = (typeof batchBestByISO === 'function') ? batchBestByISO(b, f) : ((typeof shelfLifeExpiryISO === 'function') ? shelfLifeExpiryISO(f, b.preparedDate) : null);
  // Past its best-by with stock left: the one-click write-off offers itself (openBatchWriteOffModal).
  const expiredLeft = !!(holds && bestBy && bestBy < flTodayIso() && remaining > 1e-9);
  return { f, unit, produced, isActual: be.isActual, samplesDrawn, childDrawn, blendDrawn, hiddenDrawn, shipped, adjusted, returned, remaining, overdrawn, bestBy, holds, expiredLeft };
}

// The unified drawdown history: the produced receipt, every sample pull and
// derived sub-batch (read-only, from their own records), and the manual ledger
// entries (shipments / adjustments — the only editable ones). Sorted oldest-first.
// A shipment's PO / reference: its note without the "Shipped with QC open" line the ledger appends (22i). Used by the
// CoA and the client's Shipments list (3 Dec: the client page showed the QC line as the PO).
function flShipmentPo(e) {
  return String((e && e.note) || '').replace(/(^|\s·\s)Shipped with QC open[:.][\s\S]*$/, '').trim();
}
function _batchStockMovements(b) {
  const f = (typeof flBatchFormula === 'function' ? flBatchFormula(b) : db.formulations.find(x => x.id === b.formulationId));
  const unit = (b.unit || '').trim();
  const conv = (val, from, um) => {
    const v = parseFloat(val); if (!isFinite(v)) return null;
    if (!from || from === unit) return v;
    if (typeof flQtyToBatchUnit === 'function') return flQtyToBatchUnit(v, from, b, f, um);
    return (typeof convertQuantity === 'function') ? (function () { const c = convertQuantity(v, from, unit, f); return (c != null && isFinite(c)) ? c : null; })() : null;
  };
  const rows = [];
  // A sample or sub-batch with no prepared date sits on the day it was recorded (3 Dec: an undated 3-candle pull
  // sorted before "Produced" and the balance read −3 piece).
  const _day = x => x.preparedDate || (x.createdAt && typeof flLocalDay === 'function' ? flLocalDay(x.createdAt) : '') || '';
  // When it was recorded, if that was on its day: orders it among the day's timed rows (11 Dec: a rework sub-batch made
  // at 9:58 sorted before the 9:17 shipments and Balance read −6.05 kg).
  const _atOn = x => (x.createdAt && typeof flLocalDay === 'function' && flLocalDay(x.createdAt) === _day(x)) ? x.createdAt : null;
  const be = (typeof effectiveBatchAmount === 'function') ? effectiveBatchAmount(b) : { amount: parseFloat(b.targetQuantity), isActual: false };
  if (be.amount != null && isFinite(be.amount)) {
    rows.push({ ts: b.preparedDate, kind: 'produced', label: be.isActual ? flMsg('ui.bstk.mv_prod_actual', null, 'Produced (actual yield)') : (b.status || 'Planned') === 'Planned' ? flMsg('ui.bstk.mv_planned_target', null, 'Planned (target)') : flMsg('ui.bstk.mv_prod_target', null, 'Produced (target)'), delta: be.amount, unit, editable: false });
  }
  (db.samples || []).filter(s => s.batchId === b.id && s.quantity != null && s.quantity !== '').forEach(s => {
    const d = conv(s.quantity, s.unit, s.unitMass);
    rows.push({ ts: _day(s), at: _atOn(s), kind: 'sample', label: flMsg('ui.bstk.mv_sample', { p0: s.uid || '' }, `Sample ${s.uid || ''}`), link: ['sample-detail', s.id], delta: d == null ? null : -d, raw: s.quantity + ' ' + (s.unit || ''), editable: false });
  });
  (db.batches || []).filter(x => x.parentBatchId === b.id && x.targetQuantity != null && x.targetQuantity !== '').forEach(x => {
    const xe = (typeof flSubBatchDraw === 'function') ? flSubBatchDraw(x) : (typeof effectiveBatchAmount === 'function') ? effectiveBatchAmount(x) : { amount: parseFloat(x.targetQuantity) };
    const d = conv(xe.amount, x.unit, x.unitMass);
    rows.push({ ts: _day(x), at: _atOn(x), kind: 'child', label: flMsg('ui.bstk.mv_subbatch', { p0: x.uid || '' }, `Sub-batch ${x.uid || ''}`), link: ['batch-detail', x.id], delta: d == null ? null : -d, raw: _fmtQ(xe.amount) + ' ' + (x.unit || ''), editable: false });
  });
  flBlendDrawsOf('batch', b.id).forEach(dr => {   // 35i: blends draw on their parents
    const x = dr.blend, d = dr.amount > 0 ? conv(dr.amount, dr.unit) : null;
    rows.push({ ts: _day(x), at: _atOn(x), kind: dr.via === 'intermediate' ? 'used' : 'blend', label: (dr.via === 'intermediate' ? flMsg('ui.bstk.mv_into', { p0: x.uid || '' }, `Into ${x.uid || ''}`) : flMsg('ui.bstk.mv_into_blend', { p0: x.uid || '' }, `Into blend ${x.uid || ''}`)), link: [dr.blendKind === 'sample' ? 'sample-detail' : 'batch-detail', x.id], delta: d == null ? null : -d, raw: _fmtQ(dr.amount) + ' ' + (dr.unit || ''), editable: false });
  });
  flHiddenDrawsOf('batch', b.id).forEach(dr => {   // 0278: restricted work you can't see; no record, no date
    const d = dr.amount > 0 ? conv(dr.amount, dr.unit, dr.unitMass) : null;
    rows.push({ ts: null, kind: 'hidden', label: flMsg('ui.bstk.mv_restricted_label', null, 'Restricted work'), lock: true, delta: d == null ? null : -d, raw: _fmtQ(dr.amount) + ' ' + (dr.unit || ''),
      note: dr.draw === 'sub-batch' ? flMsg('ui.bstk.mv_restricted_sub', null, 'A sub-batch in a restricted project you aren\u2019t on') : flMsg('ui.bstk.mv_restricted_blend', null, 'A blend in a restricted project you aren\u2019t on'), editable: false });
  });
  _batchLedger(b).forEach(e => {
    const rawD = parseFloat(e.delta);
    const d = conv(rawD, e.unit);   // normalise to the batch unit like the others
    const toCl = e.kind === 'shipment' && e.customer ? (typeof clientById === 'function' && clientById(e.clientId)) : null;
    const _retS = e.kind === 'return' && e.sampleId ? (db.samples || []).find(x => x && x.id === e.sampleId) : null;
    rows.push({ ts: e.ts, at: (e.at && typeof flLocalDay === 'function' && flLocalDay(e.at) === e.ts) ? e.at : null, kind: e.kind, label: e.kind === 'move' ? flMsg('ui.bstk.mv_move', { p0: e.from ? flMsg('ui.bstk.mv_move_from', { p1: e.from }, ' from ' + e.from) : '', p1: e.to || '—' }, `Moved${e.from ? ' from ' + e.from : ''} → ${e.to || '—'}`) : e.kind === 'shipment' ? (e.customer ? flMsg('ui.bstk.mv_to', { p0: toCl ? toCl.name : e.customer }, 'To ' + (toCl ? toCl.name : e.customer)) : flMsg('ui.bstk.mv_shipment', null, 'Shipment')) : e.kind === 'return' ? (_retS ? flMsg('ui.bstk.mv_return_sample', { p0: _retS.uid || '' }, 'Returned from Sample ' + (_retS.uid || '')) : flMsg('ui.bstk.mv_return', null, 'Returned from a sample')) : e.kind === 'rework' ? (e.afterTestId ? flMsg('ui.test.rework_addition', null, 'Rework addition') : flMsg('ui.bstk.mv_batch_adj', null, 'Batch adjustment')) : flMsg('ui.bstk.mv_adjustment', null, 'Adjustment'), ...(toCl ? { link: ['client-detail', toCl.id] } : _retS ? { link: ['sample-detail', _retS.id] } : {}), delta: d == null ? null : d, raw: e.kind === 'return' && e.sampleQty != null ? `${_fmtQ(e.sampleQty)} ${e.sampleUnit || ''}`.trim() : (isFinite(rawD) ? _fmtQ(rawD) : '?') + ' ' + (e.unit || unit), note: [e.note || '', ..._bstkShipFacts(e, b)].filter(Boolean).join(' · '), ...(e.coaId && flBatchCoaById(b, e.coaId) ? { coa: flBatchCoaById(b, e.coaId), coaReplaced: _shipCoaReplacedLabel(b, e), canResend: _shipCoaResendable(b, e) } : {}), ...(_shipPoEditable(e) ? { poEdit: flShipmentPo(e) ? flMsg('ui.ship.edit_po', null, 'Edit PO') : flMsg('ui.ship.add_po', null, 'Add PO') } : {}), id: e.id, editable: true });
  });
  // By local day, then by time within it: a dated row (day only) goes where it was recorded, production first, an
  // untimed row first after production. Restricted work has no date: last, so Balance runs from production.
  const _isDay = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const _dk = r => r.kind === 'hidden' ? '\uffff' : !r.ts ? '' : _isDay(r.ts) ? r.ts : (typeof flLocalDay === 'function' ? flLocalDay(r.ts) : '') || '';
  const _ms = r => r.kind === 'produced' ? -2 : r.at ? (Date.parse(r.at) || -1) : _isDay(r.ts) ? -1 : (Date.parse(r.ts) || -1);
  rows.sort((a, b2) => { const da = _dk(a), db2 = _dk(b2); return da < db2 ? -1 : da > db2 ? 1 : (_ms(a) - _ms(b2)); });
  return rows;
}

// ---- Stock tab content -----------------------------------------------------
function batchStockTabHtml(b, f) {
  // Whole inventory subsystem is Pro — Free sees a teaser-lock, same as the
  // Materials / Finished-Goods lists.
  if (typeof hasFeature === 'function' && !hasFeature('inventory')) {
    return `<div class="card"><div class="card-body" style="text-align:center;padding:28px 24px">
      <div style="font-size:26px;line-height:1"><span class="fl-pro" aria-hidden="true"></span></div>
      <div style="margin-top:10px;font-weight:700;font-size:16px;color:var(--dk-blue-fg, #2563eb)">${flMsg('ui.bstk.pro_title', null, "Stock is a Pro feature")}</div>
      <div style="margin:10px auto 16px;max-width:400px;font-size:13px;color:var(--text-muted,#64748b);line-height:1.55">${flMsg('ui.bstk.pro_desc', null, "Track each batch as a finished-goods lot: produced quantity, what's left after samples and sub-batches, shipments and adjustments, and best-by.")}</div>
      <button class="btn btn-primary" onclick="proUpsell('inventory')">${flMsg('ui.bstk.pro_upsell', null, "✦ What's in Pro?")}</button>
    </div></div>`;
  }

  const s = _batchStockSummary(b);
  const base = s.unit;
  // One shared display unit for the whole tab, scaled off the largest number so a
  // 2490 g remaining reads as 2.49 kg; every quantity below cycles together.
  const disp = _bstkUnit(b.id, base, Math.max(Math.abs(s.produced || 0), Math.abs(s.remaining || 0)));
  const remStr = s.remaining == null ? '<span style="color:var(--dk-dim, #cbd5e1)">—</span>' : _bstkQty(b.id, s.remaining, base, disp);
  // One row per stat (49s): label · value line (with its one action) · sub-line.
  const bestBy = (s.bestBy ? `<span>${(typeof shelfLifeBadgeHtml === 'function' ? shelfLifeBadgeHtml(s.bestBy) : esc(s.bestBy)) + batchBestByTagHtml(b, s.f)}</span>` : '<span style="color:var(--dk-dim, #cbd5e1);font-weight:400">—</span>')
    + `<button class="btn btn-secondary btn-sm btn-mini" style="padding:2px 8px;font-size:11px;font-weight:500" onclick="openBatchBestByModal('${b.id}')" title="${flMsg('ui.bstk.adjust_bestby_tip', null, "Extend or shorten this batch's best-by, with a reason")}">${flMsg('ui.bstk.adjust_btn', null, "Adjust")}</button>`;
  const bestBySub = s.bestBy ? batchLotsWarnHtml(b, s.bestBy) : '';
  // Value = remaining stock at COGS. Actual consumed-lot cost when the batch drew
  // priced lots (Slice 3b), else the recipe estimate (Slice 3). unitCostSub carries
  // the produced total + a basis marker.
  const val = _batchStockValue(b, s);
  const valStr = (val.remainingValue != null && typeof _invMoney === 'function') ? _invMoney(val.remainingValue, val.ccy) : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
  const basisMark = val.remainingValue == null ? ''
    : (val.basis === 'actual'
      ? ` · <span style="color:var(--dk-green-fg, #15803d);font-weight:600" title="${flMsg('ui.bstk.actual_cost_tip', { p0: val.complete ? '' : flMsg('ui.bstk.some_list_cost', null, '(some draws fell back to list cost)') }, 'Actual cost of the raw-material lots this batch consumed' + (val.complete ? '' : ' (some draws fell back to list cost)'))}">${flMsg('ui.pt.actual', null, 'actual')}${val.complete ? '' : '*'}</span>`
      : val.basis === 'parent' ? ` · <span style="color:var(--text-muted,#94a3b8)">from ${esc(val.parentUid || 'its parent')}</span>`
      : ` · <span style="color:var(--text-muted,#94a3b8)" title="${flMsg('ui.bstk.est_tip', null, "Recipe estimate — formula cost per kg × quantity")}">${flMsg('ui.bstk.est_label', null, "est.")}</span>`);
  const unitCostSub = (val.producedValue != null && typeof _invMoney === 'function')
    ? `<div style="font-size:11px;color:var(--text-muted,#94a3b8);margin-top:3px">${flMsg('ui.bstk.of_produced', { p0: _invMoney(val.producedValue, val.ccy).replace(/<[^>]+>/g, '') }, 'of ' + _invMoney(val.producedValue, val.ccy).replace(/<[^>]+>/g, '') + ' produced')}${basisMark}</div>` : '';

  // Breakdown: produced − samples − sub-batches − shipped ± adjusted.
  const chip = (label, val, sign) => {
    if (val == null || val === 0 || !isFinite(val)) return '';
    const col = sign < 0 ? 'var(--dk-red-fg, #991b1b)' : (sign > 0 ? 'var(--dk-green-fg, #15803d)' : 'var(--text)');
    const pfx = sign < 0 ? '− ' : (sign > 0 ? '+ ' : '');
    return `<span style="color:${col}">${pfx}${_bstkQty(b.id, Math.abs(val), base, disp)} ${esc(label)}</span>`;
  };
  const parts = [
    `<span>${_bstkQty(b.id, s.produced, base, disp)} ${(!s.isActual && (b.status || 'Planned') === 'Planned') ? flMsg('ui.stk.wait_planned', null, 'planned') : flMsg('ui.bstk.part_produced', null, 'produced')}${s.isActual ? '' : flMsg('ui.bstk.part_target', null, ' <span style="font-size:11px;color:var(--text-muted)">(target)</span>')}</span>`,
    chip(flMsg('ui.bstk.part_samples', null, 'samples'), s.samplesDrawn, -1),
    chip(flMsg('ui.bstk.part_subbatches', null, 'sub-batches'), s.childDrawn, -1),
    chip(flMsg('ui.bstk.part_blends', null, 'blends'), s.blendDrawn, -1),
    chip(flMsg('ui.stk.restricted_work', null, 'restricted work'), s.hiddenDrawn, -1),
    chip(flMsg('ui.bstk.part_shipped', null, 'shipped'), s.shipped, -1),
    chip(flMsg('ui.bstk.part_returned', null, 'returned'), s.returned, 1),
    chip(flMsg('ui.bstk.part_adjusted', null, 'adjusted'), s.adjusted, s.adjusted < 0 ? -1 : 1),
  ].filter(Boolean).join(' &nbsp;·&nbsp; ');

  return `
    ${typeof flBatchShortNoteHtml === 'function' ? flBatchShortNoteHtml(b) : ''}
    <div class="card" style="margin-bottom:16px"><div class="card-body">
      <div style="display:flex;gap:28px;flex-wrap:wrap;align-items:flex-start">
        <div>
          <div style="font-size:10px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted,#94a3b8)">${flMsg('ui.rpt.col_remaining', null, 'Remaining')}</div>
          <div style="font-size:30px;font-weight:700;line-height:34px;height:34px;margin-top:2px">${remStr}</div>
          ${s.holds ? '' : `<div style="font-size:11px;color:var(--text-muted,#64748b);margin-top:3px">${flMsg('ui.bstk.not_stock', { p0: esc(b.status || '') }, 'Not stock: the batch is ' + esc(b.status || ''))}</div>`}
          ${s.overdrawn > 0 ? `<div class="bstk-overdrawn" style="font-size:11.5px;color:var(--dk-red-fg, #991b1b);margin-top:3px;max-width:260px;line-height:1.4">${flMsg('ui.bstk.overdrawn_pre', { p0: _bstkQty(b.id, s.overdrawn, base, disp) }, 'Over-drawn by ' + _bstkQty(b.id, s.overdrawn, base, disp))}: ${flMsg('ui.bstk.overdrawn_mid', null, 'the records take more than was made. Correct an amount or')} <a class="bstk-overdrawn-fix" style="color:inherit;text-decoration:underline;cursor:pointer" onclick="openBatchAdjustModal('${escJsAttr(b.id)}', { qty: ${+s.overdrawn.toFixed(6)}, dir: 1, note: ${flMsg('ui.bstk.count_correction', { p0: escJsAttr(_fmtQ(s.overdrawn)), p1: escJsAttr(base) }, 'Count correction: the records took ' + escJsAttr(_fmtQ(s.overdrawn)) + ' ' + escJsAttr(base) + ' more than was made')} })">${flMsg('ui.bstk.adjust_stock_link', null, 'adjust stock')}</a>.` : ''}
        </div>
        <div>
          <div style="font-size:10px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted,#94a3b8)">${flMsg('ui.col.best_by', null, 'Best by')}</div>
          <div class="bstk-val" style="height:34px;margin-top:2px;display:flex;align-items:center;gap:8px;white-space:nowrap">${bestBy}</div>${bestBySub}
        </div>
        <div class="fl-cost" title="${flMsg('ui.bstk.value_tip', null, "Remaining stock at COGS — actual consumed-lot cost where available, else the recipe estimate")}">
          <div style="font-size:10px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted,#94a3b8)">${flMsg('ui.col.value', null, "Value")}</div>
          <div class="bstk-val" style="height:34px;margin-top:2px;display:flex;align-items:center;gap:8px;font-size:17px;font-weight:700;white-space:nowrap">${valStr}</div>${unitCostSub}
        </div>
        <div title="${flMsg('ui.bstk.location_tip', null, "Where this batch's finished stock is stored. Move records the change in the stock ledger.")}">
          <div style="font-size:10px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted,#94a3b8)">${flMsg('ui.col.location', null, 'Location')}</div>
          <div class="bstk-val" style="height:34px;margin-top:2px;display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600;white-space:nowrap">${b.location ? (typeof flLocLinkHtml === 'function' ? flLocLinkHtml(b.location) : esc(b.location)) : '<span style="color:var(--dk-dim, #cbd5e1);font-weight:400">—</span>'}
            ${/* 42a: nothing left, nothing to move (BATCH-0029 went to "Trash" empty and never showed in Locations). */''}
            ${s.holds && s.remaining === 0
              ? `<button class="btn btn-secondary btn-sm btn-mini" style="padding:2px 8px;font-size:11px;font-weight:500" disabled title="${flMsg('ui.bstk.nothing_move', null, "Nothing left to move.")}">${flMsg('ui.loc.move', null, 'Move')}</button>`
              : `<button class="btn btn-secondary btn-sm btn-mini" style="padding:2px 8px;font-size:11px;font-weight:500" onclick="openBatchMoveLocationModal('${b.id}')">${flMsg('ui.loc.move', null, 'Move')}</button>`}</div>
        </div>
        ${/* Jun, 21 Nov ("make this row look nice and clear"): the four figures left, the actions right on the same
             centre line in three groups; the display-only unit picker moved down beside the breakdown it changes. */''}
        <div class="bstk-actions" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-left:auto;align-self:center">
          ${/* Jun, 21 Nov: in the order they are used. What leaves stock, then corrections, then the hold, then the report. */''}
          <button class="btn btn-secondary btn-sm" onclick="openBatchShipModal('${b.id}')" title="${flMsg('ui.bstk.ship_tip', null, "Record finished goods leaving stock (shipped or consumed)")}">${flMsg('ui.bstk.record_shipment', null, "Record shipment")}</button>
          <button class="btn btn-secondary btn-sm" onclick="openBatchAdjustModal('${b.id}')" title="${flMsg('ui.bstk.adjust_tip', null, "Manually correct the on-hand quantity (stocktake, loss, found stock)")}">${flMsg('ui.bstk.adjust_stock', null, "Adjust stock")}</button>
          ${s.expiredLeft ? `<button class="btn btn-danger btn-sm" onclick="openBatchWriteOffModal('${b.id}')" title="${flMsg('ui.bstk.writeoff_expired_tip', { p0: esc(s.bestBy) }, "Past its best-by date (" + esc(s.bestBy) + "): write off what's left in one step")}">${flMsg('ui.bstk.writeoff_expired', null, "Write off expired")}</button>` : ''}
          <span aria-hidden="true" style="width:1px;height:20px;background:var(--border)"></span>
          ${flBatchOnHold(b)
            ? `<button class="btn btn-secondary btn-sm" onclick="flBatchReleaseUI('${b.id}')" title="${flMsg('ui.bstk.release_tip', null, "Release this batch: shipments can be recorded again")}">${flMsg('ui.stk.release_btn', null, 'Release')}</button>`
            : `<button class="btn btn-secondary btn-sm" onclick="flBatchHoldUI('${b.id}')" title="${flMsg('ui.bstk.hold_tip', null, "Put this batch on hold: no shipment can be recorded until it is released")}">${flMsg('ui.audit.field.hold', null, "Hold")}</button>`}
          <span aria-hidden="true" style="width:1px;height:20px;background:var(--border)"></span>
          ${typeof openReportModal === 'function' ? `<button class="btn btn-secondary btn-sm" onclick="openReportModal('fgrecall','${b.id}')" title="${flMsg('ui.bstk.trace_tip', null, "Recall / trace report (PDF) — where this batch's product went (shipments, samples, sub-batches) + the raw lots it was made from")}"><img class="svg-icon" src="icns-svg/actions/report.svg?v=2a4ccf44a0" alt=""> ${flMsg('ui.bstk.trace', null, "Trace")}</button>` : ''}
          <button class="btn btn-secondary btn-sm" id="bstk-coa-btn" onclick="flBatchCoaUI('${b.id}')" data-tip="${flMsg('ui.bstk.coa_tip', null, "Certificate of Analysis for the customer: the latest result per parameter against its spec. No recipe.")}" data-tip-keep>${flMsg('ui.ship.col_coa', null, 'CoA')}</button>
        </div>
      </div>
      <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border);font-size:12.5px;color:var(--text-muted,#64748b);display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;justify-content:space-between">
        <div>${parts}</div>
        ${_bstkUnits(base).length > 1 ? `<label class="ing-inv-unit" title="${flMsg('ui.bstk.show_in_tip', { p0: esc(base) }, 'Show every quantity on this tab in this unit (display only; the batch is kept in ' + esc(base) + ')')}">${flMsg('ui.stk.show_in', null, 'Show in')}
          <select id="bstk-showin-${b.id}" onchange="_bstkShowIn('${b.id}', this.value)">${_bstkUnits(base).map(u => `<option value="${esc(u)}"${u === disp ? ' selected' : ''}>${esc(u)}${u === base ? flMsg('ui.bstk.batch_unit_paren', null, ' (batch unit)') : ''}</option>`).join('')}</select></label>` : ''}
      </div>
    </div></div>

    <div class="card"><div class="card-body">
      <h2 style="margin:0 0 10px;font-size:15px">${flMsg('ui.stk.movements_title', null, 'Stock movements')} <span style="color:var(--text-muted,#64748b);font-weight:400">(${_batchStockMovements(b).length})</span></h2>
      <div id="bstk-moves-${b.id}">${batchStockMovesHtml(b)}</div>
    </div></div>

    ${flBatchCoasHtml(b)}

    ${typeof batchLotsUsedHtml === 'function' ? batchLotsUsedHtml(b.id) : ''}

    ${_batchHoldHistoryHtml(b)}

    ${typeof _batchCostCardHtml === 'function' ? `<div style="margin-top:16px">${_batchCostCardHtml(b)}</div>` : ''}`;
}

// Certificates issued for this batch (27s): each as it was issued, with the shipments it went with. None: no card.
function flBatchCoasHtml(b) {
  const list = (b && Array.isArray(b.coas) ? b.coas : []).filter(c => c && c.id).slice().sort((x, y) => String(y.issuedAt || '').localeCompare(String(x.issuedAt || '')));
  if (!list.length) return '';
  const ships = (Array.isArray(b.stockLedger) ? b.stockLedger : []).filter(e => e && e.kind === 'shipment' && e.coaId);
  // A shipment sent a corrected CoA still went out with the voided one: it stays listed there, "replaced by CoA n".
  const shipsOf = c => ships.filter(e => e.coaId === c.id || (Array.isArray(e.coaReplaced) && e.coaReplaced.some(p => p && p.id === c.id)));
  const verdict = c => c.conforms === false ? '<span class="badge badge-red">' + flMsg('ui.bstk.verdict_no', null, "Does not conform") + '</span>' : c.untested ? '<span class="badge badge-red">' + flMsg('ui.bstk.verdict_untested', null, "Not tested: override") + '</span>'
    : c.conforms === true ? '<span class="badge badge-green">' + flMsg('ui.frg.word_conforms', null, "Conforms") + '</span>' : '<span class="badge">' + flMsg('ui.bstk.verdict_reported', null, "Reported") + '</span>';
  const td = 'padding:6px 10px;vertical-align:top';
  // Void, never delete (27y): for those who may issue one. A voided one stays, marked, with who, when and why.
  const mayVoid = !(Array.isArray(window.flMyCaps) && !window.flMyCaps.includes('coa.issue'));
  const voidLine = c => `<div style="font-size:11.5px;color:var(--text-muted);margin-top:2px">${flMsg('ui.bstk.voided_line', { p0: esc(flLocalDay(c.voidedAt)), p1: c.voidedBy ? flMsg('ui.bstk.by_who', { p2: esc(c.voidedBy) }, ' by ' + esc(c.voidedBy)) : '', p2: esc(c.voidReason || '') }, 'Voided ' + esc(flLocalDay(c.voidedAt)) + (c.voidedBy ? ' by ' + esc(c.voidedBy) : '') + ': ' + esc(c.voidReason || ''))}</div>`;
  return `<div class="card" id="bstk-coas-${esc(b.id)}" style="margin-top:16px"><div class="card-body">
      <h2 style="margin:0 0 4px;font-size:15px">${flMsg('ui.bstk.coas_title', null, "Certificates of Analysis")} <span style="color:var(--text-muted,#64748b);font-weight:400">(${list.length})</span></h2>
      <p style="margin:0 0 10px;font-size:12.5px;color:var(--text-muted,#64748b)">${flMsg('ui.bstk.coas_note', null, "Each as issued. Opening one shows the same document, whatever changed since.")}</p>
      <div class="table-wrap"><table class="data-table" data-std="batchCoas" style="width:100%"><thead><tr><th>${flMsg('ui.frg.certificate', null, "Certificate")}</th><th>${flMsg('ui.bstk.col_issued', null, "Issued")}</th><th>${flMsg('ui.bstk.col_customer', null, "Customer")}</th><th>${flMsg('ui.cli.col_ref', null, 'PO / reference')}</th><th>${flMsg('ui.rpt.col_result', null, 'Result')}</th><th>${flMsg('ui.bstk.col_shipped_with', null, "Shipped with")}</th>${mayVoid ? `<th></th>` : ''}</tr></thead><tbody>
      ${list.map(c => { const sh = shipsOf(c);
        return `<tr data-row-id="${esc('coa-' + c.id)}"${c.voidedAt ? ' class="fl-coa-void"' : ''}><td style="${td};white-space:nowrap"><a style="color:var(--primary);cursor:pointer;font-weight:600${c.voidedAt ? ';text-decoration:line-through' : ''}" onclick="flBatchCoaReprint('${escJsAttr(b.id)}','${escJsAttr(c.id)}')" translate="no">CoA ${esc(String(c.n || ''))}</a></td>
          <td style="${td};white-space:nowrap">${esc(c.issuedOn || '')}${c.issuedBy ? `<div style="font-size:11.5px;color:var(--text-muted)">${esc(c.issuedBy)}</div>` : ''}</td>
          <td style="${td}">${c.clientId && typeof clientById === 'function' && clientById(c.clientId) ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('client-detail','${escJsAttr(c.clientId)}')">${esc(c.customer)}</a>` : esc(c.customer || '—')}</td>
          <td style="${td}">${esc(c.po || '—')}</td>
          <td style="${td}">${c.voidedAt ? '<span class="badge badge-red">' + flMsg('ui.bstk.void_label', null, "Void") + '</span>' + voidLine(c) : verdict(c)}${c.override ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:2px">${flMsg('ui.bstk.override_label', { p0: esc(c.override) }, 'Override: ' + esc(c.override))}</div>` : ''}${c.upTo ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:2px">${flMsg('ui.bstk.results_up_to', { p0: esc(c.upTo) }, 'Results up to ' + esc(c.upTo))}</div>` : ''}</td>
          <td style="${td}">${sh.length ? sh.map(e => `${esc(e.ts || '')} · ${esc(_fmtQ(Math.abs(parseFloat(e.delta) || 0)))} ${esc(e.unit || b.unit || '')}${e.customer ? flMsg('ui.bstk.to_who', { p0: esc(e.customer) }, ' to ' + esc(e.customer)) : ''}${e.coaId !== c.id ? flMsg('ui.bstk.replaced_by_coa', { p0: esc(String((flBatchCoaById(b, e.coaId) || {}).n || '?')) }, ', replaced by CoA ' + esc(String((flBatchCoaById(b, e.coaId) || {}).n || '?'))) : ''}`).join('<br>') : '<span style="color:var(--text-muted)">—</span>'}</td>${mayVoid ? `<td style="${td};text-align:right">${c.voidedAt ? '' : `<button class="btn btn-secondary btn-sm" onclick="flBatchCoaVoidUI('${escJsAttr(b.id)}','${escJsAttr(c.id)}')">${flMsg('ui.bstk.void_label', null, "Void")}</button>`}</td>` : ''}</tr>`; }).join('')}
      </tbody></table></div>
    </div></div>`;
}

// The movements table, rendered on its own so a sort re-renders just this block
// (no full-page re-render, so scroll position holds). Deltas share the tab's
// display unit + cycle with it.
function batchStockMovesHtml(b) {
  const base = (b.unit || '').trim();
  const be = (typeof effectiveBatchAmount === 'function') ? effectiveBatchAmount(b) : { amount: parseFloat(b.targetQuantity) };
  const disp = _bstkUnit(b.id, base, Math.abs(be.amount || 0));
  const moves = _batchStockMovements(b);
  const sort = _bstkMoveSort[b.id] || { col: 'date', dir: 1 };
  const kindOrder = { produced: 0, sample: 1, return: 1.5, child: 2, blend: 2.5, used: 2.6, hidden: 2.7, shipment: 3, adjustment: 4 };
  const _d = mv => mv.kind === 'hidden' ? Infinity : (Date.parse(mv.ts) || 0);   // 0278: restricted work has no date; it goes last
  const cmp = (a, c) => {
    let r = 0;
    if (sort.col === 'type') r = (kindOrder[a.kind] ?? 9) - (kindOrder[c.kind] ?? 9);
    else if (sort.col === 'qty') r = ((a.delta == null ? -Infinity : a.delta)) - ((c.delta == null ? -Infinity : c.delta));
    else r = (_d(a) - _d(c)) || 0;
    if (r === 0) r = (_d(a) - _d(c)) || 0;   // stable tiebreak by date
    return r * sort.dir;
  };
  const sorted = moves.slice().sort(cmp);
  // Remaining right after each movement (25h), in date order whatever the table's sort.
  const balance = new Map();
  { let run = 0;
    moves.slice().sort((a, c) => (_d(a) - _d(c)) || 0).forEach(mv => {
      if (mv.delta != null && isFinite(mv.delta)) run += mv.delta;
      balance.set(mv, +run.toFixed(6));
    }); }
  const kindBadge = k => {
    const m = { rework: ['var(--dk-amber-fg, #92400e)', 'var(--dk-amber-bg, #fffbeb)', flMsg('ui.bstk.badge_rework', null, 'Rework')], 'rework-adj': ['var(--dk-amber-fg, #92400e)', 'var(--dk-amber-bg, #fffbeb)', flMsg('ui.rpt.col_adjusted', null, 'Adjusted')], move: ['var(--dk-teal-fg, #0f766e)', 'var(--dk-teal-bg, #f0fdfa)', flMsg('ui.rpt.col_move', null, 'Move')], return: ['var(--dk-violet-fg, #7c3aed)', 'var(--dk-violet-bg, #f5f3ff)', flMsg('ui.rv.label_returned', null, 'Returned')], produced: ['var(--dk-green-fg, #15803d)', 'var(--dk-green-bg, #f0fdf4)', flMsg('ui.rpt.col_produced', null, 'Produced')], planned: ['var(--dk-text-3, #475569)', 'var(--dk-raised, #f1f5f9)', flMsg('ui.cost.col_planned', null, 'Planned')], sample: ['var(--dk-violet-fg, #7c3aed)', 'var(--dk-violet-bg, #f5f3ff)', flMsg('ui.col.sample', null, 'Sample')], child: ['var(--dk-sky-fg, #0369a1)', 'var(--dk-sky-bg, #f0f9ff)', flMsg('ui.rpt.sub_batch', null, 'Sub-batch')], blend: ['var(--dk-sky-fg, #0369a1)', 'var(--dk-sky-bg, #f0f9ff)', flMsg('ui.rpt.col_blend', null, 'Blend')], used: ['var(--dk-sky-fg, #0369a1)', 'var(--dk-sky-bg, #f0f9ff)', flMsg('ui.bstk.badge_used_in', null, 'Used in')], hidden: ['var(--dk-text-3, #475569)', 'var(--dk-raised, #f1f5f9)', flMsg('ui.proj.restricted', null, 'Restricted')], shipment: ['var(--dk-amber-fg, #b45309)', 'var(--dk-amber-bg, #fffbeb)', flMsg('ui.bstk.mv_shipment', null, 'Shipment')], adjustment: ['var(--dk-text-3, #475569)', 'var(--dk-raised, #f1f5f9)', flMsg('ui.bstk.mv_adjustment', null, 'Adjustment')] };
    const [fg, bg, lbl] = m[k] || ['var(--dk-text-3, #475569)', 'var(--dk-raised, #f1f5f9)', k];
    return `<span style="display:inline-block;padding:1px 8px;border-radius:10px;background:${bg};color:${fg};font-size:11px;font-weight:600">${lbl}</span>`;
  };
  const arrow = col => sort.col === col && typeof sortIndicatorHtml === 'function' ? sortIndicatorHtml(sort.dir > 0 ? 'asc' : 'desc') : '';
  const th = (col, label, align) => `<th style="padding:6px 10px;${align ? 'text-align:' + align + ';' : ''}cursor:pointer;user-select:none;white-space:nowrap" onclick="_bstkSortClick('${b.id}','${col}')" title="${flMsg('ui.bstk.sort_by', { p0: label.toLowerCase() }, 'Sort by ' + label.toLowerCase())}">${label}${arrow(col)}</th>`;
  // A Planned batch holds no stock (dogfood 17 Dec, D3: Remaining 0 kg above, "Produced + 20 kg, balance 20 kg" here):
  // its target row reads Planned, in grey, and no row runs a balance.
  const _planned = (b.status || 'Planned') === 'Planned';
  const rows = sorted.length ? sorted.map(mv => {
    const d = mv.delta;
    const _tgt = _planned && mv.kind === 'produced';
    const deltaStr = _tgt && d != null
      ? `<span style="color:var(--text-muted,#64748b)">${_bstkQty(b.id, Math.abs(d), base, disp)}</span>`
      : mv.kind === 'move'
      ? '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'
      : d == null
      ? `<span title="${flMsg('ui.bstk.unit_conv_err', { p0: esc(base) }, "Unit can't be converted to " + esc(base))}" style="color:var(--dk-faint, #94a3b8)">${esc(mv.raw || '—')}</span>`
      : `<span style="color:${d < 0 ? 'var(--dk-red-fg, #991b1b)' : (d > 0 ? 'var(--dk-green-fg, #15803d)' : 'var(--text)')};font-weight:600">${d > 0 ? '+ ' : (d < 0 ? '− ' : '')}${_bstkQty(b.id, Math.abs(d), base, disp)}</span>`;
    const label = mv.link ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('${mv.link[0]}','${mv.link[1]}')">${esc(mv.label)}</a>` : mv.lock && typeof flLockHtml === 'function' ? `<span style="color:var(--text-muted)">${flLockHtml(mv.note || '', true)}${esc(mv.label)}</span>` : esc(mv.label);
    // A movement that opens a record (a shipment's client) carries a row id: Back flashes it (27l).
    return `<tr${mv.link ? ` data-row-id="${esc('mv-' + (mv.id || mv.ts || ''))}"` : ''}>
      <td style="padding:6px 10px;white-space:nowrap">${mv.ts ? esc(mv.ts) : '—'}</td>
      <td style="padding:6px 10px;">${kindBadge(_tgt ? 'planned' : mv.kind === 'rework' && !mv.afterTestId ? 'rework-adj' : mv.kind)}</td>
      <td style="padding:6px 10px;min-width:150px">${label}</td>
      <td style="padding:6px 10px;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap">${deltaStr}</td>
      <td style="padding:6px 10px;text-align:right;font-variant-numeric:tabular-nums;color:var(--text-muted,#64748b)">${balance.has(mv) && !_planned ? _bstkQty(b.id, balance.get(mv), base, disp) : '—'}</td>
      <td style="padding:6px 10px;color:var(--text-muted,#64748b);max-width:420px;font-size:12px;line-height:1.45">${esc(mv.note || '')}${mv.coa ? `${mv.note ? ' · ' : ''}<a class="fl-coa-link" style="color:var(--primary);cursor:pointer" onclick="flBatchCoaReprint('${escJsAttr(b.id)}','${escJsAttr(mv.coa.id)}')" translate="no">CoA ${esc(String(mv.coa.n || ''))}</a> <span style="white-space:nowrap">${esc(mv.coa.issuedOn || '')}${mv.coa.voidedAt ? flMsg('ui.cli.coa_void', null, ' (void)') : ''}</span>${mv.coaReplaced ? ` <span style="white-space:nowrap">${flMsg('ui.bstk.replaced_paren', { p0: esc(mv.coaReplaced) }, '(replaced ' + esc(mv.coaReplaced) + ')')}</span>` : ''}${mv.coa.voidedAt && mv.canResend ? ` · <a class="fl-coa-resend" style="color:var(--primary);cursor:pointer;white-space:nowrap" onclick="flShipmentResendCoaUI('${escJsAttr(b.id)}','${escJsAttr(mv.id)}')">${flMsg('ui.bstk.send_corrected_coa', null, 'Send corrected CoA')}</a>` : ''}` : ''}${mv.poEdit ? `${mv.note || mv.coa ? ' · ' : ''}<a class="fl-ship-po" style="color:var(--primary);cursor:pointer;white-space:nowrap" onclick="flShipmentSetPoUI('${escJsAttr(b.id)}','${escJsAttr(mv.id)}')">${mv.poEdit}</a>` : ''}</td>
      <td style="padding:6px 10px;text-align:right;white-space:nowrap">${mv.editable ? `<button class="btn btn-danger btn-sm btn-icon" title="${flMsg('ui.bstk.remove_movement', null, 'Remove movement')}" onclick="deleteBatchMovement('${b.id}','${mv.id}')"><span class="fl-cross" aria-hidden="true"></span></button>` : ''}</td>
    </tr>`;
  }).join('') : `<tr class="empty-row"><td colspan="7" style="padding:20px;text-align:center;color:var(--text-muted,#64748b)">${flMsg('ui.bstk.no_movements', null, 'No stock movements yet.')}</td></tr>`;
  return `<div class="table-wrap">
    <table class="bstk-mov-table" style="width:100%;border-collapse:collapse;font-size:13px">
      <thead><tr style="color:var(--text-muted,#64748b);font-size:10.5px;text-transform:uppercase;letter-spacing:.04em;text-align:left">
        ${th('date', flMsg('ui.col.date', null, 'Date'))}${th('type', flMsg('ui.col.type', null, 'Type'))}<th style="padding:6px 10px">${flMsg('ui.rpt.col_reference', null, 'Reference')}</th>${th('qty', flMsg('ui.col.quantity', null, 'Quantity'), 'right')}<th style="padding:6px 10px;text-align:right" title="${flMsg('ui.bstk.balance_tip', null, 'Remaining right after this movement')}">${flMsg('ui.bstk.col_balance', null, 'Balance')}</th><th style="padding:6px 10px">${flMsg('ui.loc.note_label', null, 'Note')}</th><th style="padding:6px 10px"></th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

// Sort a movements column: same column toggles direction; a new column starts
// descending (newest / biggest first) except Date which starts ascending
// (chronological). Re-renders just the table block.
function _bstkSortClick(bid, col) {
  const cur = _bstkMoveSort[bid] || { col: 'date', dir: 1 };
  if (cur.col === col) cur.dir = -cur.dir;
  else { cur.col = col; cur.dir = (col === 'date') ? 1 : -1; }
  _bstkMoveSort[bid] = cur;
  const cont = document.getElementById('bstk-moves-' + bid);
  const b = (typeof getBatch === 'function') ? getBatch(bid) : (db.batches || []).find(x => x.id === bid);
  if (cont && b) cont.innerHTML = batchStockMovesHtml(b);
}

// ---- Record / adjust / delete ---------------------------------------------
// Write off what's left of an expired batch in one click (Jun, 2026-10-18): an adjustment for the whole
// remainder, noted "Expired", so the batch leaves Needs Attention and the reason stays in its stock
// history (the movement can be deleted there to undo it). The ingredient-lot twin: openDisposeExpiredModal.
function openBatchWriteOffModal(batchId) {
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  if (!b) return;
  const s = _batchStockSummary(b);
  if (!s.expiredLeft) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.268fc43d01", { defaultValue: "Nothing to write off: this batch has no expired stock left." }) : ('Nothing to write off: this batch has no expired stock left.'))); return; }
  const qty = +(+s.remaining).toFixed(6), u = s.unit || '';
  const go = () => {
    _batchRecordMovement(b.id, { kind: 'adjustment', delta: -qty, unit: u, ts: flTodayIso(), note: flMsg('ui.bstk.writeoff_note', { p0: s.bestBy }, `Expired (best by ${s.bestBy}), written off`) });
    if (typeof toast === 'function') toast(flMsg('ui.bstk.writeoff_done', { p0: _fmtQ(qty), p1: u, p2: b.uid || flMsg('ui.stk.the_batch', null, 'the batch') }, `✓ Wrote off ${_fmtQ(qty)} ${u} of ${b.uid || 'the batch'}. It's in the batch's stock movements.`));
    if (typeof currentView !== 'undefined' && currentView === 'batch-detail') { _activeBatchTab = 'stock'; renderBatchDetail(b.id); }
    else if (typeof reRender === 'function') reRender();
  };
  if (typeof confirmDataAction !== 'function') { go(); return; }
  confirmDataAction({
    title: flMsg('ui.bstk.writeoff_title', null, 'Write off expired stock'),
    message: flMsg('ui.bstk.writeoff_msg', { p0: _fmtQ(qty), p1: u, p2: esc(b.uid || flMsg('ui.bstk.this_batch', null, 'This batch')), p3: esc(String(s.bestBy)) }, `Write off the ${_fmtQ(qty)} ${u} left of ${esc(b.uid || 'this batch')}, past its best-by date (${esc(String(s.bestBy))})? It's recorded as a stock adjustment noted "Expired"; deleting that movement puts the stock back.`),
    confirmLabel: flMsg('ui.stk.writeoff_btn', null, 'Write off'), danger: true, onConfirm: go,
  });
}

// Adjust best-by (49p): the batch's own date over the formula's shelf life,
// with a reason and an optional retest report. Kept on the batch as
// bestByAdjust and written to its History; Reset goes back to the shelf life.
const _BESTBY_REASONS = ['Retested', 'Storage', 'Ingredient lot', 'Quality issue', 'Other'];
function openBatchBestByModal(batchId) {
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  if (!b || typeof showModal !== 'function') return;
  const f = (db.formulations || []).find(x => x.id === b.formulationId);
  const def = batchBestByDefaultISO(b, f), cur = batchBestByISO(b, f), adj = batchBestByAdjusted(b) ? b.bestByAdjust : null;
  const reason = adj && _BESTBY_REASONS.includes(adj.reason) ? adj.reason : 'Retested';
  // Retest candidates: reports on this batch's samples, newest first.
  const sids = new Set((db.samples || []).filter(x => x.batchId === b.id && !x._trashed).map(x => x.id));
  const tests = (db.testResults || []).filter(t => t && !t._trashed && (sids.has(t.sampleId) || t.batchId === b.id))
    .sort(flNewestTest);
  const lbl = 'display:block;font-size:12px;font-weight:600;margin-bottom:4px';
  const inp = 'padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:14px';
  const body = `
    <div style="font-size:12px;color:var(--text-muted,#64748b);margin:0 0 12px">${def ? flMsg('ui.bstk.from_shelf_life', { p0: esc(def) }, 'From shelf life: <strong>' + esc(def) + '</strong>') : flMsg('ui.bstk.no_shelf_life', null, 'No shelf life on the formula.')}${adj ? flMsg('ui.bstk.now_date', { p0: esc(cur) }, ' · now <strong>' + esc(cur) + '</strong>') : ''}</div>
    <div style="margin-bottom:12px">
      <label style="${lbl}">${flMsg('ui.bstk.new_bestby', null, 'New best-by')}${typeof flDateQuickHtml === 'function' ? flDateQuickHtml('bbb-date', { add: [[3, 'm'], [6, 'm'], [1, 'y']] }) : ''}</label>
      <input id="bbb-date" type="date" value="${esc(cur || flTodayIso())}" style="${inp}" oninput="_bbbLotsRefresh('${b.id}')" />
      <div id="bbb-lots">${batchLotsWarnHtml(b, cur || flTodayIso())}</div>
    </div>
    <div style="margin-bottom:12px">
      <label style="${lbl}">${flMsg('ui.cost.modal_reason', null, 'Reason')}</label>
      <input type="hidden" id="bbb-reason" value="${esc(reason)}">
      <span class="asm-toggle-group stock-mode-seg" role="group" aria-label="${flMsg('ui.cost.modal_reason', null, 'Reason')}">${_BESTBY_REASONS.map(r => `<button type="button" class="asm-toggle${r === reason ? ' on' : ''}" data-v="${esc(r)}" aria-pressed="${r === reason}" onclick="flSegPick(this, 'bbb-reason')">${esc(r)}</button>`).join('')}</span>
    </div>
    ${tests.length ? `<div style="margin-bottom:12px">
      <label style="${lbl}">${flMsg('ui.bstk.retest_report', null, 'Retest report')} <span style="font-weight:400;color:var(--text-muted)">${flMsg('ui.cost.modal_optional', null, '(optional)')}</span></label>
      <select id="bbb-test" style="${inp};max-width:100%"><option value="">—</option>${tests.slice(0, 50).map(t => `<option value="${esc(t.id)}"${adj && adj.testId === t.id ? ' selected' : ''}>${esc(t.uid || '')}${t.testDate ? ' · ' + esc(String(t.testDate).slice(0, 10)) : ''}${t.name ? ' · ' + esc(t.name) : ''}</option>`).join('')}</select>
    </div>` : ''}
    <div>
      <label style="${lbl}">${flMsg('ui.loc.note_label', null, 'Note')} <span style="font-weight:400;color:var(--text-muted)">${flMsg('ui.cost.modal_optional', null, '(optional)')}</span></label>
      <input id="bbb-note" type="text" maxlength="200" value="${esc(adj && adj.note || '')}" placeholder="${flMsg('ui.bstk.bbb_note_ph', null, 'e.g. pH and viscosity still in spec')}" style="width:100%;${inp};box-sizing:border-box" />
    </div>
    ${adj ? `<div style="margin-top:14px"><button type="button" class="btn btn-secondary btn-sm" onclick="resetBatchBestBy('${b.id}')" title="${flMsg('ui.bstk.reset_bestby_tip', null, 'Remove the adjusted date and go back to the shelf life')}">${def ? flMsg('ui.bstk.reset_to', { p0: esc(def) }, 'Reset to ' + esc(def)) : flMsg('ui.bstk.remove_date', null, 'Remove the date')}</button></div>` : ''}`;
  showModal(flMsg('ui.bstk.adjust_bestby_title', null, 'Adjust best-by'), body, () => {
    const date = ((document.getElementById('bbb-date') || {}).value || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { typeof flRefuse === 'function' ? flRefuse(flMsg('ui.bstk.pick_date', null, 'Pick a date.'), 'bbb-date') : toast(flMsg('ui.bstk.pick_date', null, 'Pick a date.')); return false; }
    const why = (document.getElementById('bbb-reason') || {}).value || 'Other';
    const testId = (document.getElementById('bbb-test') || {}).value || null;
    const note = ((document.getElementById('bbb-note') || {}).value || '').trim();
    setBatchBestBy(b.id, { date, reason: why, testId, note });
  }, false, null, flMsg('ui.docs.save', null, 'Save'));
}

function setBatchBestBy(batchId, a) {
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  if (!b || !a || !/^\d{4}-\d{2}-\d{2}$/.test(String(a.date || ''))) return null;
  const was = batchBestByISO(b), def = batchBestByDefaultISO(b);
  const by = (typeof _currentActor === 'function') ? _currentActor() : null;
  b.bestByAdjust = { date: a.date, reason: a.reason || 'Other', testId: a.testId || null, note: a.note || '', by: by || null, at: (typeof now === 'function') ? now() : new Date().toISOString() };
  b.updatedAt = b.bestByAdjust.at;
  const word = !def || a.date === def ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.ui.var.4b5df73896", { defaultValue: "set to" }) : ('set to')) : (a.date > def ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.ui.var.4ad7807920", { defaultValue: "extended to" }) : ('extended to')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.ui.var.da2171efe5", { defaultValue: "shortened to" }) : ('shortened to')));
  if (typeof _audit === 'function') _audit('update', 'batch', b.id, `Best-by of "${b.uid || 'batch'}" ${word} ${a.date}${was && was !== a.date ? ' (was ' + was + ')' : ''}: ${b.bestByAdjust.reason}${a.note ? ' · ' + a.note : ''}`, ['bestByAdjust']);
  if (typeof saveDB === 'function') saveDB();
  if (typeof _proHook === 'function') _proHook('batch', 'update', b);
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.700a314201", { defaultValue: "✓ Best-by {{p0}} {{p1}}.", p0: word, p1: a.date }) : (`✓ Best-by ${word} ${a.date}.`)));
  _bestByRedraw(b.id);
  return b;
}

function resetBatchBestBy(batchId) {
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  if (!b || !batchBestByAdjusted(b)) return;
  const was = b.bestByAdjust.date;
  delete b.bestByAdjust;
  b.updatedAt = (typeof now === 'function') ? now() : new Date().toISOString();
  const def = batchBestByDefaultISO(b);
  if (typeof _audit === 'function') _audit('update', 'batch', b.id, `Best-by of "${b.uid || 'batch'}" reset to ${def || 'none'} (was ${was})`, ['bestByAdjust']);
  if (typeof saveDB === 'function') saveDB();
  if (typeof _proHook === 'function') _proHook('batch', 'update', b);
  if (typeof closeModal === 'function') closeModal();
  if (typeof toast === 'function') toast(def ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.26e1d903ab", { defaultValue: "✓ Best-by back to {{p0}}.", p0: def }) : (`✓ Best-by back to ${def}.`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.1de562c857", { defaultValue: "✓ Best-by removed." }) : ('✓ Best-by removed.')));
  _bestByRedraw(b.id);
}

function _bestByRedraw(batchId) {
  if (typeof currentView !== 'undefined' && currentView === 'batch-detail' && typeof renderBatchDetail === 'function') { _activeBatchTab = 'stock'; renderBatchDetail(batchId); }
  else if (typeof reRender === 'function') reRender();
}

// Lots this batch drew from that expire before a date, earliest first (49r):
// a best-by past an ingredient lot's expiry gets a warning line. Net draws only
// (a draw put back doesn't count), lots in Trash and lots with no or a broken
// expiry are left out, and an expiry on the best-by day itself is no warning.
function _bbRealDay(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return '';
  const [y, m, d] = s.split('-').map(Number), t = new Date(Date.UTC(y, m - 1, d));
  return (t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d) ? s : '';
}
// Net lot draws per batch, { batchId: { lotId: net delta } }, built once per
// pass: the Batches list asks for every row, so the ledger is walked once and
// the index is dropped on the next tick (an edit is never read stale).
let _bbLotNetIdx = null;
function _bbLotNet() {
  if (_bbLotNetIdx) return _bbLotNetIdx;
  const idx = Object.create(null);
  for (const m of ((typeof db !== 'undefined' && db && db.stockMovements) || [])) {
    if (!m || !m.lotId || !m.batchId) continue;
    const d = parseFloat(m.delta);
    if (!isFinite(d)) continue;
    const row = idx[m.batchId] || (idx[m.batchId] = Object.create(null));
    row[m.lotId] = (row[m.lotId] || 0) + d;
  }
  _bbLotNetIdx = idx;
  setTimeout(() => { _bbLotNetIdx = null; }, 0);
  return idx;
}
function batchLotsExpiringBefore(b, iso) {
  const best = _bbRealDay(iso);
  if (!b || !best) return [];
  const day = v => (typeof flLocalDay === 'function') ? flLocalDay(v) : String(v || '').slice(0, 10);
  const net = _bbLotNet()[b.id] || {};
  return Object.keys(net).filter(id => net[id] < -1e-9)
    .map(id => (db.lots || []).find(l => l.id === id)).filter(l => l && !l._trashed && !l.deletedAt)
    .map(lot => ({ lot, exp: _bbRealDay(day(lot.expiryDate)) })).filter(x => x.exp && x.exp < best)
    .sort((x, y) => x.exp.localeCompare(y.exp));
}
// Nothing left (Jun, 11 Dec: "when stock is virtually 0, should we still show Lot expiring warning?"): no stock can go
// bad, but what shipped carries this best-by, so the line stays, muted and without ⚠, and the list drops its mark.
// Only worked out when a lot does expire early (rare), so the Batches list stays fast.
function _bbNothingLeft(b) {
  if (typeof _batchStockSummary !== 'function') return null;
  let s = null; try { s = _batchStockSummary(b); } catch (_) { return null; }
  return (s && s.remaining === 0) ? s : null;
}
function batchLotsWarnHtml(b, iso) {
  const early = batchLotsExpiringBefore(b, iso);
  if (!early.length) return '';
  const gone = _bbNothingLeft(b);
  const name = l => l.lotNumber || l.uid || 'lot';
  const ingOf = l => { const i = (db.ingredients || []).find(x => x.id === l.ingredientId); return i ? (i.name || i.uid || '') : ''; };
  const tip = [flMsg('ui.bstk.tip_before', { p0: iso }, `Before this batch's best-by (${iso}):`)].concat(early.map(x => `${ingOf(x.lot) ? ingOf(x.lot) + ' · ' : ''}${name(x.lot)}${flMsg('ui.bstk.tip_expires', { p0: x.exp }, ': expires ' + x.exp)}`)).join('\n');
  const first = early[0];
  const text = early.length === 1 ? flMsg('ui.bstk.lot_expires', { p0: esc(name(first.lot)), p1: esc(first.exp) }, `Lot ${esc(name(first.lot))} expires ${esc(first.exp)}`)
    : flMsg('ui.bstk.lots_expire', { p0: early.length, p1: esc(first.exp) }, `${early.length} lots expire sooner, from ${esc(first.exp)}`);
  if (gone) {
    const lots = early.length === 1 ? flMsg('ui.bstk.lot_exp_one', { p0: esc(name(first.lot)), p1: esc(first.exp) }, `lot ${esc(name(first.lot))}\u2019s expiry (${esc(first.exp)})`) : flMsg('ui.bstk.lot_exp_many', { p0: early.length, p1: esc(first.exp) }, `${early.length} lots\u2019 expiry (from ${esc(first.exp)})`);
    const t = gone.shipped > 0 ? flMsg('ui.bstk.shipped_after_lot', { p0: lots }, `Shipped with a best-by after ${lots}`) : flMsg('ui.bstk.none_after_lot', { p0: lots }, `Nothing left; best-by is after ${lots}`);
    return `<div class="fl-bestby-lots fl-bestby-lots-gone" data-tip="${esc(tip)}" style="margin-top:3px;font-size:11px;color:var(--text-muted);cursor:help">${t}</div>`;
  }
  return `<div class="fl-bestby-lots" data-tip="${esc(tip)}" style="margin-top:3px;font-size:11px;font-weight:500;color:var(--dk-amber-fg, #b45309);cursor:help">⚠ ${text}</div>`;
}
// The Batches list's Best by cell (49t): a ⚠ after the date, same check, lots on hover.
function batchLotsWarnMarkHtml(b, iso) {
  const early = batchLotsExpiringBefore(b, iso);
  if (!early.length) return '';
  if (_bbNothingLeft(b)) return '';   // nothing left: no ⚠ in the list (11 Dec)
  const tip = (batchLotsWarnHtml(b, iso).match(/data-tip="([^"]*)"/) || [])[1] || '';
  return ` <span class="fl-bestby-lots-mark" data-tip="${tip}" aria-label="${early.length === 1 ? flMsg('ui.bstk.aria_lot_one', null, 'A lot expires') : flMsg('ui.bstk.aria_lot_many', { p0: early.length }, early.length + ' lots expire')} ${flMsg('ui.bstk.aria_before', null, 'before this best-by')}" style="color:var(--dk-amber-fg, #b45309);font-weight:600;cursor:help">⚠</span>`;
}
function _bbbLotsRefresh(batchId) {
  const box = document.getElementById('bbb-lots'), el = document.getElementById('bbb-date');
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  if (box && el && b) box.innerHTML = batchLotsWarnHtml(b, el.value);
}

// Rework and adjustments (DF-1215b L4, Jun 15 Dec "Everything"; then "Library + custom" steps and "Adjust batch" on a
// passing batch): material added to a made batch and/or process steps, each carrying { id, at, why, afterTestId? }
// on its actualComposition row (.rework) and its stepsOverride steps (.rework). afterTestId = it answered a failed
// report (a "rework addition"); without one it is an "adjustment".
function _flReworkRecs(b) {
  const out = new Map();
  [b && b.actualComposition, b && b.stepsOverride].forEach(list => (Array.isArray(list) ? list : []).forEach(x => {
    const r = x && x.rework;
    if (r && r.at) out.set(r.id || r.at, r);
  }));
  return [...out.values()].sort((x, y) => String(x.at).localeCompare(String(y.at)));
}
function flBatchReworkAt(b) {
  const r = _flReworkRecs(b);
  return r.length ? r[r.length - 1].at : null;
}
// What to call the latest one: 'rework addition' (it answered a failed report) or 'adjustment'.
function flBatchReworkWord(b) {
  const r = _flReworkRecs(b);
  return r.length && !r[r.length - 1].afterTestId ? 'adjustment' : 'rework addition';
}
// A report measured before the batch's latest rework addition: dated earlier, or the same day and entered earlier.
function flTestBeforeRework(t, b) {
  const at = flBatchReworkAt(b);
  if (!t || !at) return false;
  const day = typeof flLocalDay === 'function' ? flLocalDay(at) : String(at).slice(0, 10);
  const td = String(t.testDate || '').slice(0, 10);
  if (td && td < day) return true;
  if (td && td > day) return false;
  return !!(t.createdAt && String(t.createdAt) < String(at));
}
function _flTestBatch(t) {
  const s = t && (db.samples || []).find(x => x && x.id === t.sampleId);
  return s && s.batchId ? (db.batches || []).find(x => x && x.id === s.batchId) : null;
}
// What QC still owes before a batch ships, on Team (customer drill, 29 Nov: Dan shipped 10 kg of a rework whose QC
// was missing six required values and unapproved; the CoA refused, the shipment didn't). The CoA's own reading of the
// batch: no results, a required parameter with none, out of spec, results nobody approved. Said in the shipment
// dialog, which needs "Ship it anyway" to go on. Pro and Free (no reviews, often no panels) are unchanged.
function flBatchShipQcOpen(b) {
  if (!b || !Array.isArray(window.flMyCaps) || typeof flBatchCoaData !== 'function') return [];
  let d; try { d = flBatchCoaData(b); } catch (_) { return []; }
  const out = (d.blockers || []).filter(x => !/is on hold|a certificate is for a batch that was made/.test(x));
  if (d.untested) out.push(d.untested);
  if (d.nonconforming) out.push(d.nonconforming);
  (d.warnings || []).filter(x => /^Not approved yet:/.test(x)).forEach(x => out.push(x.replace(/ The certificate would rest on results nobody has approved\./, ' Nobody has approved these results.')));
  // Readings in doubt, as the CoA says (dogfooding 30 Nov).
  (d.warnings || []).filter(x => /^In doubt:/.test(x)).forEach(x => out.push(x.replace(/ before certifying it\./, ' before shipping on it.')));
  (d.warnings || []).filter(x => /^Measured before the (rework addition|adjustment)/.test(x)).forEach(x => out.push(x));   // L4
  (d.warnings || []).filter(x => /^Made with a batch on hold:/.test(x)).forEach(x => out.push(x.replace(/ before certifying it\./, ' before shipping it.')));
  return out;
}
// What a shipment row adds to its note: its CoA and the lots gap. Shipments from before 2 Dec carry neither.
function _bstkShipFacts(e, b) {
  if (!e || e.kind !== 'shipment' || !('coaAt' in e)) return [];
  const day = (ts) => (typeof flLocalDay === 'function' ? flLocalDay(ts) : String(ts || '').slice(0, 10));
  const saved = e.coaId && b && flBatchCoaById(b, e.coaId);   // shown as a link instead (27s)
  return [saved ? '' : e.coaAt ? flMsg('ui.bstk.coa_day', { p0: day(e.coaAt) }, 'CoA ' + day(e.coaAt)) : flMsg('ui.ship.no_coa', null, 'No CoA'), e.noLots ? flMsg('ui.bstk.no_lots', null, 'No lots recorded') : ''];
}
function _coaAsLast(c) { return c ? { at: c.issuedAt || '', by: c.issuedBy || '', customer: c.customer || '', po: c.po || '', reason: c.override || '', id: c.id, n: c.n } : null; }
// The batch's latest CoA, from the workspace trail (a CoA is a printout, not a record: its trail row is what says it
// went out). 2 Dec, Jun: "link the shipment to its CoA". { at, by, customer, po } or null.
function flBatchLastCoa(b) {
  if (!b) return null;
  // A saved certificate (27s) is the record; the trail answers for ones issued before.
  const all = (Array.isArray(b.coas) ? b.coas : []).filter(c => c && c.issuedAt);
  const saved = all.filter(c => !c.voidedAt);   // a voided one is never the latest (27y)
  if (saved.length) { const c = saved.reduce((x, y) => (String(y.issuedAt) > String(x.issuedAt) ? y : x)); return _coaAsLast(c); }
  if (all.length) return null;   // all voided: none, not an older printout from the trail
  const rows = (db.auditLog || []).filter(e => e && e.entityType === 'batch' && e.entityId === b.id && e.action === 'export'
    && ((e.extra && e.extra.coa) || /Certificate of Analysis generated/.test(e.summary || '')));
  if (!rows.length) return null;
  const e = rows.reduce((a, x) => (String(x.ts || '') > String(a.ts || '') ? x : a));
  const c = (e.extra && e.extra.coa) || {};
  return { at: e.ts || '', by: e.actorName || e.actor || '', customer: c.customer || '', po: c.po || '', reason: c.reason || '' };
}
// No ingredient lots recorded for the batch: a recall trace stops at the batch (2 Dec, Jun: "warn when shipping a
// batch with no lots recorded"). A note, never a refusal.
function flBatchNoLots(b) {
  if (!b || typeof lotsUsedInBatch !== 'function') return false;
  // A rework or let-down draws its lots through its parent (trace report, 29 Nov): any lot up the chain counts.
  try {
    for (let x = b, n = 0; x && n < 10; n++) {
      if (lotsUsedInBatch(db.stockMovements || [], x.id).length) return false;
      x = x.parentBatchId ? (db.batches || []).find(y => y && y.id === x.parentBatchId) : null;
    }
    return true;
  } catch (_) { return false; }
}
function openBatchShipModal(batchId) {
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  if (flBatchOnHold(b)) {
    // Jun, 21 Nov: the button shakes when it can't act, like a refused form.
    const btn = document.querySelector('.bstk-actions button[onclick^="openBatchShipModal"]');
    if (btn) { btn.classList.remove('fl-shake'); void btn.offsetWidth; btn.classList.add('fl-shake'); setTimeout(() => btn.classList.remove('fl-shake'), 450); }
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.fe75725c8a", { defaultValue: "{{p0}} is on hold ({{p1}}). Release it before recording a shipment.", p0: b.uid || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.fe3b34cea4", { defaultValue: "This batch" }) : ('This batch')), p1: b.fgHold.reason || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.b7ec073f25", { defaultValue: "no reason given" }) : ('no reason given')) }) : (`${b.uid || 'This batch'} is on hold (${b.fgHold.reason || 'no reason given'}). Release it before recording a shipment.`)), 'info', { duration: 8000 }); return; }
  _openBatchMoveModal(batchId, 'shipment');
}

// ── Finished-batch hold (complaint sim, 21 Nov) ────────────────────────────────────────────────────────────────
// Olu took a complaint on a batch with 27.8 kg still on the shelf and could only write "do not ship" in a note.
// A hold is a reason and a time on the batch (b.fgHold); while it stands, Record shipment refuses. Whoever records
// batches may hold and release one, and so may QA (lot.release, migration 0260). The page banner (flBatchAlertsHtml) says so on every tab.
// Every hold this batch had, oldest first, with its release (28 Nov: a release stays on the batch, earlier ones in
// fgHold.log). Nothing when it was never held.
function _batchHoldHistoryHtml(b) {
  const h = b && b.fgHold;
  if (!h || !h.at) return '';
  const all = [...(Array.isArray(h.log) ? h.log : []), h].filter(x => x && x.at);
  const day = v => esc((typeof flLocalDay === 'function' && flLocalDay(v)) || String(v || '').slice(0, 10));
  const dim = '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
  const td = (v, more) => `<td style="padding:6px 10px;font-size:12.5px;vertical-align:top${more || ''}">${v}</td>`;
  const rows = all.map(x => `<tr>${td(day(x.at), ';white-space:nowrap')}${td(x.by ? esc(x.by) : dim)}${td(esc(x.reason || ''))}${
    x.releasedAt ? td(day(x.releasedAt), ';white-space:nowrap') + td(x.releasedBy ? esc(x.releasedBy) : dim) + td(x.releaseNote ? esc(String(x.releaseNote).replace(/^Released from hold: ?/, '')) : dim)
      : td('<span class="fl-bw-tag fl-hold-tag">On hold</span>', ';white-space:nowrap') + td(dim) + td(dim)}</tr>`).join('');
  const th = t => `<th style="text-align:left;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted);font-weight:600">${t}</th>`;
  return `<div class="card" id="batch-holds-${esc(b.id)}" style="margin-top:16px">
    <div class="card-header"><h2 style="display:flex;align-items:center;gap:8px">Holds <span style="font-size:12px;color:var(--text-muted);font-weight:400">${all.length}</span></h2></div>
    <div class="card-body" style="padding:0"><table style="width:100%;border-collapse:collapse">
      <thead><tr style="background:var(--dk-subtle, #f8fafc);border-bottom:1px solid var(--border)">${th('Held')}${th('By')}${th('Reason')}${th('Released')}${th('By')}${th('Note')}</tr></thead>
      <tbody>${rows}</tbody></table></div></div>`;
}
function flBatchOnHold(b) { return !!(b && b.fgHold && b.fgHold.at && !b.fgHold.releasedAt); }
// The amber tag beside a held batch's status in the Batches list (table and cards), so a hold shows before the batch is opened.
// A made batch changed since (DF-1215b L4, Jun 15 Dec: "if a batch is reworked, should we show that in card view?"):
// "Reworked" when the latest change answered a failed report, else "Adjusted"; the tip says when and why.
function flBatchReworkTagHtml(b) {
  const r = b ? _flReworkRecs(b) : [];
  if (!r.length) return '';
  const last = r[r.length - 1];
  const tip = `${last.why ? last.why + ' · ' : ''}${flLocalDay(last.at)}${r.length > 1 ? ` · ${r.length} changes` : ''}`;
  return ` <span class="fl-bw-tag fl-rework-tag" data-tip="${esc(tip)}">${last.afterTestId ? 'Reworked' : 'Adjusted'}</span>`;
}
function flBatchHoldTagHtml(b) {
  if (!flBatchOnHold(b)) return '';
  const tip = (b.fgHold.reason ? b.fgHold.reason + ' · ' : '') + flMsg('ui.stk.since_label', null, 'since ') + (flLocalDay(b.fgHold.at) || '');
  return ` <span class="fl-bw-tag fl-hold-tag" data-tip="${esc(tip)}">${flMsg('ui.rpt.col_on_hold', null, 'On hold')}</span>`;
}
// The same answer without the refusal toast, for whether to show a Release link.
function _batchHoldMayQuiet() {
  if (typeof document !== 'undefined' && document.body && document.body.classList && document.body.classList.contains('fv-viewer')) return false;
  const w = typeof window !== 'undefined' ? window : {}, g = w.FL_ROLE_GATE, caps = w.flMyCaps;
  return !(g && Array.isArray(caps) && g.missing(caps, ['batch.record|lot.release']));
}
// Instruments this batch was made on that then failed or were found out of tolerance, their review still open
// (eqCalBatchDoubts). Pro, like the calibration log it reads.
function flBatchMadeDoubts(b) {
  if (typeof eqCalBatchDoubts !== 'function' || (typeof eqCalOn === 'function' && !eqCalOn())) return [];
  try { return eqCalBatchDoubts(db.equipment, b, typeof flTodayIso === 'function' ? flTodayIso() : undefined); } catch (_) { return []; }
}
function _batchHoldMay() {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return false;
  // 0260: batch.record or lot.release (QA). The data gate on setBatchHold refuses anyone else when they save.
  const g = window.FL_ROLE_GATE, caps = window.flMyCaps;
  if (g && Array.isArray(caps) && g.missing(caps, ['batch.record|lot.release'])) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.db38b901fc", { defaultValue: "Your role can’t hold or release batches. Ask QA or a lab manager." }) : ('Your role can’t hold or release batches. Ask QA or a lab manager.')), 'info', { duration: 8000 });
    return false;
  }
  return true;
}
function _batchHoldSave(b, hold, why) {
  if (!setBatchHold(b.id, hold, why)) return false;   // refused by the role gate (it says why)
  _activeBatchTab = 'stock';
  if (typeof renderBatchDetail === 'function' && currentView === 'batch-detail') renderBatchDetail(b.id);
}
// The hold's opening reason when a lot this batch drew from is on hold or was disposed out of spec (recall sim, 27 Nov:
// the batch page named the recall in red and the reason box started empty). '' otherwise.
function _batchHoldWhy(b) {
  let used = []; try { used = (typeof lotsUsedInBatch === 'function') ? lotsUsedInBatch(db.stockMovements || [], b.id) : []; } catch (_) {}
  const flagged = used.map(u => (db.lots || []).find(l => l && l.id === u.lotId)).filter(l => l && (l.status === 'hold' || (l.status === 'disposed' && /spec|contaminat|recall/i.test(l.disposeReason || ''))));
  if (!flagged.length) { const d = typeof flBatchMadeDoubts === 'function' ? flBatchMadeDoubts(b)[0] : null; return d ? `Made on ${d.short}` : ''; }
  return flMsg('ui.stk.made_with_pre', null, 'Made with ') + flagged.map(l => flMsg('ui.bstk.hold_why_lot', { p0: l.lotNumber || l.uid }, `lot ${l.lotNumber || l.uid}`) + (l.status === 'hold' ? (l.holdReason ? flMsg('ui.bstk.hold_why_reason', { p1: l.holdReason }, ` (on hold: ${l.holdReason})`) : flMsg('ui.stk.on_hold_paren', null, ' (on hold)')) : flMsg('ui.bstk.hold_why_disposed', { p1: String(l.disposeReason || '').toLowerCase() }, ` (disposed: ${String(l.disposeReason || '').toLowerCase()})`))).join('; ');
}
function flBatchHoldUI(batchId) {
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  if (!b || typeof showModal !== 'function' || !_batchHoldMay()) return;
  const s = _batchStockSummary(b);
  showModal(flMsg('ui.stk.put_on_hold', null, 'Put on hold'),
    `<p style="margin:0 0 10px;font-size:12.5px;color:var(--text-muted,#64748b);line-height:1.5">${flMsg('ui.bstk.hold_body_pre', { p0: esc(b.uid || flMsg('ui.bstk.this_batch', null, 'This batch')) }, 'No shipment of <strong translate="no">' + esc(b.uid || 'this batch') + '</strong> can be recorded until it is released')}${s.remaining != null ? flMsg('ui.bstk.hold_on_hand', { p0: _fmtQ(s.remaining), p1: esc(b.unit || '') }, ` (${_fmtQ(s.remaining)} ${esc(b.unit || '')} on hand)`) : ''}. ${flMsg('ui.bstk.hold_body_tail', null, 'What has already shipped is unaffected: run Trace to see where it went.')}</p>
     <label for="batch-hold-reason" style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">${flMsg('ui.cost.modal_reason', null, 'Reason')}</label>
     <input id="batch-hold-reason" type="text" maxlength="200" value="${esc(_batchHoldWhy(b).slice(0, 200))}" placeholder="${flMsg('ui.bstk.hold_reason_ph', null, 'e.g. Customer complaint, retest pending')}" style="width:100%;height:38px;padding:0 12px;border:1px solid var(--border);border-radius:10px;font-size:14px;box-sizing:border-box" />`,
    () => {
      const reason = ((document.getElementById('batch-hold-reason') || {}).value || '').replace(/\s+/g, ' ').trim();
      if (!reason) { typeof flRefuse === 'function' ? flRefuse(flMsg('ui.bstk.hold_reason_err', null, 'Give a reason for the hold.'), 'batch-hold-reason') : toast(flMsg('ui.bstk.hold_reason_err', null, 'Give a reason for the hold.')); return false; }
      if (_batchHoldSave(b, { reason, at: (typeof now === 'function') ? now() : new Date().toISOString(), by: (typeof flMyName === 'function' && flMyName()) || '' }, `Put on hold: ${reason}`) === false) return;
      if (typeof toast === 'function') toast(flMsg('ui.bstk.hold_done', null, '✓ Batch on hold. No shipment can be recorded until it is released.'));
    }, false, null, flMsg('ui.stk.put_on_hold_btn', null, 'Put on hold'));
  document.getElementById('batch-hold-reason')?.focus();
}
// What the QC says, in the release dialog (Jun, 30 Nov: "Yes, both"; lot release already shows its QC report): a retest
// made since the hold, the latest results against spec, and what is missing, in doubt or not approved. The same evidence
// the CoA reads (flBatchCoaData). Release stays one click.
function _batchReleaseQcNote(b) {
  let d; try { d = flBatchCoaData(b); } catch (_) { return ''; }
  if (!d || !d.rows.length) return '';
  const link = t => `<a onclick="closeModal();navigate('test-detail','${escJsAttr(t.id)}')" style="cursor:pointer;color:inherit;text-decoration:underline" translate="no">${esc(t.uid || 'report')}</a>`;
  const since = flBatchOnHold(b) ? String(b.fgHold.at || '') : '';   // the dialog is for a held batch
  const sids = new Set((db.samples || []).filter(x => x && x.batchId === b.id).map(x => x.id));
  const verdict = t => { const v = typeof _testRollupStatus === 'function' ? _testRollupStatus(t.measurements, t.templateId, t) : ''; return v === 'pass' ? flMsg('ui.test.within_spec', null, 'within spec') : v === 'fail' ? flMsg('ui.test.out_of_spec_plain', null, 'out of spec') : v === 'incomplete' || v === 'untested' ? flMsg('ui.bstk.qc_incomplete', null, 'incomplete') : ''; };
  const appr = t => typeof flReviewOn === 'function' && flReviewOn() ? (t.review && t.review.state === 'approved' ? flMsg('ui.bstk.qc_approved', null, 'approved') : flMsg('ui.rpt.status_not_approved', null, 'not approved')) : '';
  const retests = (db.testResults || []).filter(t => t && !t._trashed && sids.has(t.sampleId) && t.retestOf && String(t.createdAt || '') >= since);
  const bits = [];
  if (retests.length) bits.push(flMsg('ui.bstk.retested_since_hold', { p0: retests.map(t => link(t) + ` (${[appr(t), verdict(t)].filter(Boolean).join(', ')})`).join(', ') }, `Retested since the hold in ${retests.map(t => link(t) + ` (${[appr(t), verdict(t)].filter(Boolean).join(', ')})`).join(', ')}.`));
  const bad = d.rows.filter(r => r.status === 'fail'), ok = d.rows.filter(r => r.status === 'pass');
  bits.push(bad.length ? flMsg('ui.bstk.out_of_spec_latest', { p0: bad.map(r => esc(r.name)).join(', ') }, `<strong>Out of spec</strong> on the latest result: ${bad.map(r => esc(r.name)).join(', ')}.`) : ok.length ? flMsg('ui.bstk.latest_results', { p0: ok.length, p1: flMsg('ui.test.within_spec', null, 'within spec'), p2: d.rows.length > ok.length ? flMsg('ui.bstk.latest_reported', { p3: d.rows.length - ok.length }, `, ${d.rows.length - ok.length} reported`) : '' }, `Latest results: ${ok.length} within spec${d.rows.length > ok.length ? `, ${d.rows.length - ok.length} reported` : ''}.`) : '');
  if (d.untested) bits.push(esc(d.untested));
  (d.warnings || []).filter(x => /^(In doubt|Not approved yet|Made with a batch on hold):/.test(x)).forEach(x => bits.push(esc(x.replace(/ The certificate would rest on results nobody has approved\./, '').replace(/ before certifying it\./, '.'))));
  const clean = !bad.length && !d.untested && !(d.warnings || []).some(x => /^(In doubt|Not approved yet|Made with a batch on hold):/.test(x));
  return `<div id="batch-release-qc" style="margin:0 0 10px;padding:8px 10px;border-radius:10px;font-size:12.5px;line-height:1.55;${clean
    ? 'background:var(--dk-green-bg2, #dcfce7);border:1px solid var(--dk-green-line, #bbf7d0);color:var(--dk-green-fg, #15803d)'
    : 'background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);color:var(--dk-amber-fg, #92400e)'}">${bits.filter(Boolean).map(x => `<div>${x}</div>`).join('')}</div>`;
}
function flBatchReleaseUI(batchId) {
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  if (!b || !flBatchOnHold(b) || typeof showModal !== 'function' || !_batchHoldMay()) return;
  // The QC box says what is in doubt and what held batch it was made with; the alert above it said both again (28 Dec).
  const qc = _batchReleaseQcNote(b), skip = [['doubt', 'In doubt:'], ['heldsource', 'Made with a batch on hold:']].filter(x => qc.includes(x[1])).map(x => x[0]);
  showModal(flMsg('ui.bstk.release_title', null, 'Release batch from hold'),
    `<div style="margin:0 0 10px;padding:8px 10px;border:1px solid var(--border);border-radius:10px;font-size:12.5px;line-height:1.6">${flMsg('ui.bstk.release_since', { p0: esc(b.uid || flMsg('ui.bstk.this_batch', null, 'This batch')), p1: esc(flLocalDay(b.fgHold.at) || ''), p2: b.fgHold.by ? flMsg('ui.bstk.release_by', { p3: esc(b.fgHold.by) }, ' (' + esc(b.fgHold.by) + ')') : '' }, '<strong translate="no">' + esc(b.uid || 'This batch') + '</strong> has been on hold since ' + esc(flLocalDay(b.fgHold.at) || '') + (b.fgHold.by ? ' (' + esc(b.fgHold.by) + ')' : ''))}.<br><span style="color:var(--text-muted)">${flMsg('ui.cost.reason', null, 'Reason:')}</span> ${esc(b.fgHold.reason || flMsg('ui.rpt.no_reason', null, 'no reason given'))}</div>
     ${flBatchAlertsHtml(b, { skipHold: true, skip })}
     ${qc}
     <label for="batch-release-note" style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">${flMsg('ui.audit.field.release_note', null, 'Release note')} <span style="font-weight:400;color:var(--text-muted)">${flMsg('ui.stk.kept_in_audit', null, '(kept in the audit trail)')}</span></label>
     <input id="batch-release-note" type="text" maxlength="200" placeholder="${flMsg('ui.bstk.release_ph', null, 'e.g. Retest passed')}" style="width:100%;height:38px;padding:0 12px;border:1px solid var(--border);border-radius:10px;font-size:14px;box-sizing:border-box" />`,
    () => {
      const note = ((document.getElementById('batch-release-note') || {}).value || '').replace(/\s+/g, ' ').trim();
      if (_batchHoldSave(b, null, `Released from hold${note ? ': ' + note : ''}`) === false) return;
      if (typeof toast === 'function') toast(flMsg('ui.bstk.release_done', null, '✓ Batch released. Shipments can be recorded again.'));
    }, false, null, flMsg('ui.stk.release_btn', null, 'Release'));
  document.getElementById('batch-release-note')?.focus();
}
// Lots this batch drew after their expiry date (Jun, 11 Dec, dogfooding: Dan's BATCH-0230 took 1 kg of a Glycerin drum
// that expired 4 Dec; the confirmation named it, then nothing did: not the batch, its Lots used, the ship dialog, the
// CoA or the trace). [{ lot, ing, exp, day }] per lot, day = its first draw after expiry. A lot is good through its
// expiry day.
// A batch made from another (a rework, a sub-batch, a blend) carries its parents' (dogfooding 11 Dec: rework
// BATCH-0230-A of BATCH-0230 said nothing of GLY-2412); those name the batch that drew it in `via`.
function flBatchExpiredDraws(b) {
  if (!b) return [];
  const out = [], seen = new Set(), done = new Set();
  const walk = (x, via, depth) => {
    if (!x || done.has(x.id) || depth > 10) return;
    done.add(x.id);
    (db.stockMovements || []).forEach(m => {
      if (!m || m.batchId !== x.id || !m.lotId || !((parseFloat(m.delta) || 0) < 0) || seen.has(m.lotId)) return;
      const lot = (db.lots || []).find(l => l && l.id === m.lotId);
      const exp = lot && lot.expiryDate ? flLocalDay(lot.expiryDate) : '';
      const day = flLocalDay(m.at || m.createdAt) || '';
      if (!exp || !day || !(exp < day)) return;
      seen.add(m.lotId);
      out.push({ lot, ing: (db.ingredients || []).find(i => i && i.id === lot.ingredientId) || null, exp, day, ...(via ? { via } : {}) });
    });
    const ups = [x.parentBatchId, ...((Array.isArray(x.sourceBlend) ? x.sourceBlend : []).map(r => r && r.batchId))].filter(Boolean);
    ups.forEach(pid => { const p = (db.batches || []).find(y => y && y.id === pid && !y._trashed); if (p) walk(p, p, depth + 1); });
  };
  walk(b, null, 0);
  return out;
}
function flBatchExpiredDrawsText(b) {
  return flBatchExpiredDraws(b).map(x => `${x.ing ? x.ing.name + ' ' : ''}${flMsg('ui.bstk.expired_lot', { p0: x.lot.lotNumber || x.lot.uid, p1: x.exp, p2: x.day, p3: x.via ? flMsg('ui.bstk.expired_in', { p4: x.via.uid || flMsg('ui.sup.rpt_parent_batch', null, 'its parent batch') }, ' (in ' + (x.via.uid || 'its parent batch') + ')') : '' }, 'lot ' + (x.lot.lotNumber || x.lot.uid) + ' expired ' + x.exp + ', drawn ' + x.day + (x.via ? ' (in ' + (x.via.uid || 'its parent batch') + ')' : ''))}`).join('; ');
}
// What someone opening this batch must not miss: it is on hold; a lot it drew from is on hold or was disposed out of
// spec; it was made with a lot past its expiry; its latest test report is out of spec (and how much has already shipped).
function flBatchAlerts(b) {
  const out = [];
  if (!b) return out;
  if (flBatchOnHold(b)) out.push({ k: 'hold', bad: true, html: `${flMsg('ui.bstk.alert_hold', { p0: esc(flLocalDay(b.fgHold.at) || ''), p1: b.fgHold.by ? flMsg('ui.bstk.release_by', { p3: esc(b.fgHold.by) }, ' (' + esc(b.fgHold.by) + ')') : '', p2: esc(String(b.fgHold.reason || flMsg('ui.rpt.no_reason', null, 'no reason given')).trim().replace(/[.\s]+$/, '')) }, '<strong>On hold</strong> since ' + esc(flLocalDay(b.fgHold.at) || '') + (b.fgHold.by ? ' (' + esc(b.fgHold.by) + ')' : '') + ': ' + esc(String(b.fgHold.reason || 'no reason given').trim().replace(/[.\s]+$/, '')) + '. No shipment can be recorded.')}${_batchHoldMayQuiet() ? ` <a onclick="flBatchReleaseUI('${escJsAttr(b.id)}')" style="cursor:pointer;color:inherit;text-decoration:underline;font-weight:600;white-space:nowrap">${flMsg('ui.bstk.hold_release_link', null, "Release…")}</a>` : ''}` });
  // Weighed or made on an instrument that then failed (24 Dec: a batch from a failed balance said nothing here, in Release or on the CoA).
  const _made = typeof flBatchMadeDoubts === 'function' ? flBatchMadeDoubts(b) : [];
  if (_made.length) out.push({ k: 'madeon', bad: false, html: `<strong>Made on an instrument in doubt:</strong> ${_made.map(d => `<a onclick="${document.getElementById('batch-release-note') ? 'closeModal();' : ''}navigate('equipment-detail','${escJsAttr(d.eqId)}')" style="cursor:pointer;color:inherit;text-decoration:underline" translate="no">${esc(d.name)}</a>${esc(d.short.slice(d.name.length))}`).join('; ')}. Stands until the instrument's review is closed.` });
  let used = []; try { used = (typeof lotsUsedInBatch === 'function') ? lotsUsedInBatch(db.stockMovements || [], b.id) : []; } catch (_) {}
  // A lot held only for its date (the hold dialog's "Expired <date>") is no recall for a batch made before then
  // (dogfooding 7 Dec: BATCH-0016 read "Recall signal" for ACX-5521's expiry hold).
  const expiryOnly = l => /^Expired \d{4}-\d{2}-\d{2}\b/.test(String(l.holdReason || '')) && !!l.expiryDate
    && (db.stockMovements || []).filter(m => m && m.batchId === b.id && m.lotId === l.id && (parseFloat(m.delta) || 0) < 0)
      .every(m => { const day = flLocalDay(m.at); return !!day && day <= flLocalDay(l.expiryDate); });
  const flagged = used.map(u => (db.lots || []).find(l => l && l.id === u.lotId)).filter(l => l && ((l.status === 'hold' && !expiryOnly(l)) || (l.status === 'disposed' && /spec|contaminat|recall/i.test(l.disposeReason || ''))));
  if (flagged.length) out.push({ k: 'lots', bad: true, html: `${flMsg('ui.bstk.alert_recall_pre', null, '<strong>Recall signal:</strong> this batch drew from')} ${flagged.map(l => {
    const ing = (db.ingredients || []).find(i => i.id === l.ingredientId);
    return flMsg('ui.bstk.alert_recall_lot', { p0: esc(l.lotNumber || l.uid), p1: ing ? flMsg('ui.bstk.of_ing', { p2: esc(ing.name) }, ' of ' + esc(ing.name)) : '', p2: l.status === 'hold' ? flMsg('ui.bstk.now_hold', { p3: l.holdReason ? flMsg('ui.bstk.hold_paren', { p4: esc(l.holdReason) }, ' (' + esc(l.holdReason) + ')') : '' }, 'now on hold' + (l.holdReason ? ' (' + esc(l.holdReason) + ')' : '')) : flMsg('ui.bstk.disposed_reason', { p3: esc(String(l.disposeReason || '').toLowerCase()) }, 'disposed ' + esc(String(l.disposeReason || '').toLowerCase())) }, `lot <span translate="no">${esc(l.lotNumber || l.uid)}</span>${ing ? ' of ' + esc(ing.name) : ''}, ${l.status === 'hold' ? 'now on hold' + (l.holdReason ? ' (' + esc(l.holdReason) + ')' : '') : 'disposed ' + esc(String(l.disposeReason || '').toLowerCase())}`);
  }).join('; ')}.` });
  const _heldSrc = typeof flBatchHeldSourcesText === 'function' ? flBatchHeldSourcesText(b) : '';
  if (_heldSrc) out.push({ k: 'heldsource', bad: false, html: flMsg('ui.bstk.alert_heldsrc', { p0: esc(_heldSrc) }, '<strong>Made with a batch on hold:</strong> <span translate="no">' + esc(_heldSrc) + '</span>.') });
  const expd = typeof flBatchExpiredDraws === 'function' ? flBatchExpiredDraws(b) : [];
  if (expd.length) out.push({ k: 'expired', bad: false, html: flMsg('ui.bstk.alert_expired_pre', null, '<strong>Made with an expired lot:</strong>') + ' ' + expd.map(x => {
    const link = x.via ? `<a onclick="navigate('batch-detail','${escJsAttr(x.via.id)}')" style="cursor:pointer;color:inherit;text-decoration:underline" translate="no">${esc(x.via.uid || flMsg('ui.sup.rpt_parent_batch', null, 'its parent batch'))}</a>` : '';
    return (x.ing ? esc(x.ing.name) + ' ' : '') + flMsg('ui.bstk.expired_lot', { p0: '<span translate="no">' + esc(x.lot.lotNumber || x.lot.uid) + '</span>', p1: esc(x.exp), p2: esc(x.day), p3: link ? flMsg('ui.bstk.expired_in_link', { p4: link }, ' (in ' + link + ')') : '' }, 'lot <span translate="no">' + esc(x.lot.lotNumber || x.lot.uid) + '</span> expired ' + esc(x.exp) + ', drawn ' + esc(x.day) + (link ? ' (in ' + link + ')' : ''));
  }).join('; ') + '.' });
  // Latest readings now in doubt (dogfooding 11 Dec: BATCH-SC-0018, held for bench 3, was retested on bench 2; bench 2
  // then failed, and the banner still named only the old hold). The CoA's own rows, so the two say the same.
  // flBatchCoaData asks flBatchAlerts for recall lots: inside that call, skip this part.
  let coaRows = [];
  if (!flBatchAlerts._inCoa) { flBatchAlerts._inCoa = true; try { coaRows = (typeof flBatchCoaData === 'function' && (db.testResults || []).length) ? ((flBatchCoaData(b) || {}).rows || []) : []; } catch (_) {} finally { flBatchAlerts._inCoa = false; } }
  const doubt = coaRows.filter(r => r && r.doubt);
  if (doubt.length) out.push({ k: 'doubt', bad: false, html: flMsg('ui.bstk.alert_doubt', { p0: doubt.map(r => `${esc(r.name)} (<span translate="no">${esc(r.testUid || flMsg('ui.rpt.kind_report', null, 'a report'))}</span>): ${esc(r.doubt.short || r.doubt.why || '')}`).join('; ') }, '<strong>In doubt:</strong> ' + doubt.map(r => `${esc(r.name)} (<span translate="no">${esc(r.testUid || 'a report')}</span>): ${esc(r.doubt.short || r.doubt.why || '')}`).join('; ') + '. Retest on a calibrated instrument.') });
  const sids = new Set((db.samples || []).filter(s => s && s.batchId === b.id).map(s => s.id));
  // Release reports only; a stability pull that fails gets its own, quieter line (STAB-VS-RELEASE-1211).
  const _stab = t => typeof flIsStabilityTest === 'function' && flIsStabilityTest(t);
  const _byNewest = (x, y) => String(y.testDate || y.createdAt || '').localeCompare(String(x.testDate || x.createdAt || '')) || String(y.createdAt || '').localeCompare(String(x.createdAt || ''));
  // The batch's first test counts as release even on a chamber sample, as on the CoA (COA-T0-1214).
  const _mine = (db.testResults || []).filter(t => t && !t._trashed && !t.deletedAt && sids.has(t.sampleId));
  const _rel = new Set(typeof flBatchReleaseTests === 'function' ? flBatchReleaseTests(b, _mine) : _mine.filter(t => !_stab(t)));
  const stabLast = _mine.filter(t => !_rel.has(t)).sort(_byNewest)[0];
  const ts = _mine.filter(t => _rel.has(t)).sort((x, y) => String(y.testDate || y.createdAt || '').localeCompare(String(x.testDate || x.createdAt || '')) || String(y.createdAt || '').localeCompare(String(x.createdAt || '')));
  const last = ts[0];
  if (last && typeof _testRollupStatus === 'function' && _testRollupStatus(last.measurements, last.templateId, last) === 'fail') {
    const shipped = _batchLedger(b).filter(e => e && e.kind === 'shipment').reduce((n, e) => n + Math.abs(parseFloat(e.delta) || 0), 0);
    const to = shipped > 0 ? _bstkShippedTo(b) : '';
    const _pre = flTestBeforeRework(last, b);   // L4: reworked since; the retest answers now
    out.push({ k: 'test', bad: shipped > 0, html: flMsg('ui.bstk.alert_test_pre', { p0: `<a onclick="navigate('test-detail','${escJsAttr(last.id)}')" style="cursor:pointer;color:inherit;text-decoration:underline" translate="no">${esc(last.uid || flMsg('ui.test.report_fallback', null, 'report'))}</a>`, p1: _pre ? flMsg('ui.bstk.taken_before', { p2: flBatchReworkWord(b) }, ', taken before the ' + flBatchReworkWord(b)) : '', p2: shipped > 0 ? flMsg('ui.bstk.alert_shipped', { p3: _bstkCountPhrase(shipped, b.unit), p4: to ? flMsg('ui.bstk.to_who', { p0: to }, ' to ' + to) : '' }, ', and ' + _bstkCountPhrase(shipped, b.unit) + ' shipped' + (to ? ' to ' + to : '')) : '' }, '<strong>Latest test report is out of spec</strong> (<a onclick="navigate(\'test-detail\',\'' + escJsAttr(last.id) + '\')" style="cursor:pointer;color:inherit;text-decoration:underline" translate="no">' + esc(last.uid || 'report') + '</a>)' + (_pre ? ', taken before the ' + flBatchReworkWord(b) : '') + (shipped > 0 ? ', and ' + _bstkCountPhrase(shipped, b.unit) + ' shipped' + (to ? ' to ' + to : '') : '') + '.') + _bstkQcNextHtml(b, last) });
  }
  if (stabLast && typeof _testRollupStatus === 'function' && _testRollupStatus(stabLast.measurements, stabLast.templateId, stabLast) === 'fail') {
    const smp = (db.samples || []).find(x => x && x.id === stabLast.sampleId);
    const cond = (typeof flStorageCondOf === 'function' && flStorageCondOf(smp)) || '';
    out.push({ k: 'stability', bad: false, html: flMsg('ui.bstk.alert_stability', { p0: cond ? flMsg('ui.bstk.at_cond', { p1: esc(cond) }, ' at ' + esc(cond)) : '', p1: `<a onclick="navigate('test-detail','${escJsAttr(stabLast.id)}')" style="cursor:pointer;color:inherit;text-decoration:underline" translate="no">${esc(stabLast.uid || flMsg('ui.test.report_fallback', null, 'report'))}</a>` }, '<strong>Stability pull out of spec</strong>' + (cond ? ' at ' + esc(cond) : '') + ' (<a onclick="navigate(\'test-detail\',\'' + escJsAttr(stabLast.id) + '\')" style="cursor:pointer;color:inherit;text-decoration:underline" translate="no">' + esc(stabLast.uid || 'report') + '</a>). Release QC is unchanged.') });
  }
  return out;
}
// The next step on an out-of-spec batch (DF-1215b L5, Jun: a nudge, not an automatic hold): retest the report, rework
// it, blend it off, or put it on hold. A held batch keeps the first three (round 14: holding it hid every next step just
// when one was needed). Links only where this person can do them.
function _bstkQcNextHtml(b, t) {
  if (!b || !t) return '';
  const held = typeof flBatchOnHold === 'function' && flBatchOnHold(b);
  const a = (on, label) => `<a onclick="${on}" style="cursor:pointer;color:inherit;text-decoration:underline;font-weight:600">${label}</a>`;
  const caps = (typeof window !== 'undefined' && Array.isArray(window.flMyCaps)) ? window.flMyCaps : null;
  const links = [];
  // Reworked since this report: the retest is the next step, and another addition waits for its answer (DF-1216 T6).
  // A further one stays in the ⋯ menu as Adjust batch.
  const _rw = typeof flTestBeforeRework === 'function' && flTestBeforeRework(t, b);
  if (typeof duplicateTestResultUI === 'function' && (!caps || caps.includes('result.enter'))) links.push(a(`duplicateTestResultUI('${escJsAttr(t.id)}',{retest:true})`, _rw ? flMsg('ui.bstk.retest_after', { p0: flBatchReworkWord(b) }, 'Retest after the ' + flBatchReworkWord(b)) : flMsg('ui.test.retest', null, 'Retest')));
  if (_rw) return links.length ? ' ' + links[0] : '';
  // L4: a rework addition writes the batch and draws stock, so it needs both (Jun: "make sure RBAC is considered").
  if (typeof openBatchAddMaterialModal === 'function' && !(typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked())
    && (!caps || (caps.includes('batch.record') && caps.includes('inventory.move')))) links.push(a(`openBatchAddMaterialModal('${escJsAttr(b.id)}',{rework:true,afterTestId:'${escJsAttr(t.id)}'})`, flMsg('ui.bstk.add_rework', null, 'Add rework addition')));
  const left = typeof _batchStockSummary === 'function' ? (_batchStockSummary(b) || {}).remaining : null;
  if (typeof openBlendBatchesModal === 'function' && left > 0 && !(typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked())
    && (!caps || caps.includes('batch.record'))) links.push(a(`openBlendBatchesModal('${escJsAttr(b.id)}')`, flMsg('ui.bstk.blend_off', null, 'Blend it off')));
  const holdOk = !held && !(typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked())
    && !(caps && window.FL_ROLE_GATE && window.FL_ROLE_GATE.missing(caps, ['batch.record|lot.release']));
  if (holdOk) links.push(a(`flBatchHoldUI('${escJsAttr(b.id)}')`, flMsg('ui.stk.put_on_hold_btn', null, 'Put on hold')));
  return links.length ? ' ' + links.join(' · ') : '';
}
// Who it shipped to, for the out-of-spec line (dogfooding 7 Dec: the banner said 9.7 kg had shipped but not that it went
// to Lakeside Grocers, the customer who complained). A linked client by its current name, else the name as typed; the
// first three, then "and N more". Escaped HTML; '' when no shipment names anyone.
function _bstkShippedTo(b) {
  const names = [];
  _batchLedger(b).filter(e => e && e.kind === 'shipment').forEach(e => {
    const c = e.clientId ? (db.clients || []).find(x => x && x.id === e.clientId && !x._trashed) : null;
    const n = String((c && c.name) || e.customer || '').trim();
    if (n && !names.includes(n)) names.push(n);
  });
  if (!names.length) return '';
  const shown = names.slice(0, 3).map(n => `<span translate="no">${esc(n)}</span>`);
  return names.length > 3 ? flMsg('ui.bstk.and_more', { p0: shown.join(', '), p1: names.length - 3 }, `${shown.join(', ')} and ${names.length - 3} more`) : shown.length > 1 ? flMsg('ui.bstk.and_last', { p0: shown.slice(0, -1).join(', '), p1: shown[shown.length - 1] }, `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`) : shown[0];
}
// "12 pieces of this batch have shipped", "1 piece … has", "500 g … has" (27p, dogfooding 4 Dec: the banner read
// "12 piece of this batch has shipped"). Count units take a plural and "have"; mass and volume stay as written.
function _bstkCountPhrase(n, unit) {
  const u = String(unit || '').trim();
  const count = !!u && /^[a-z]+$/i.test(u) && u.toLowerCase() !== 'each' && !(typeof isMassUnit === 'function' && isMassUnit(u)) && !(typeof isVolUnit === 'function' && isVolUnit(u));
  const many = count && +n !== 1 && !/s$/i.test(u);
  const noun = many ? (/(ch|sh|x)$/i.test(u) ? u + 'es' : u + 's') : u;
  const q = `${_fmtQ(n)}${noun ? ' ' + esc(noun) : ''}`;
  return (many || (count && /s$/i.test(u) && +n !== 1)) ? flMsg('ui.bstk.count_have', { p0: q }, `${q} of this batch have`) : flMsg('ui.bstk.count_has', { p0: q }, `${q} of this batch has`);
}
function flBatchAlertsHtml(b, opts) {
  const list = flBatchAlerts(b).filter(a => !(opts && ((opts.skipHold && a.k === 'hold') || (opts.skip || []).includes(a.k))));
  if (!list.length) return '';
  const bad = list.some(a => a.bad);
  return `<div class="fl-batch-alerts" style="margin:0 0 12px;padding:9px 12px;border-radius:10px;font-size:12.5px;line-height:1.6;${bad
    ? 'background:var(--dk-red-bg2, #fee2e2);border:1px solid var(--dk-red-line, #fecaca);color:var(--dk-red-fg, #991b1b)'
    : 'background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);color:var(--dk-amber-fg, #92400e)'}">${list.map(a => `<div>${a.html}</div>`).join('')}</div>`;
}
// ── Certificate of Analysis for a finished batch (lubricant film, 22 Nov) ──────────────────────────────────────
// The only CoA in the app was a received lot's supplier PDF; a batch going out had the internal batch report, which
// prints the recipe and counts a failed first test beside its passing retest. This is the customer's page: product,
// batch, quantity, and ONE result per parameter, the latest recorded, against its spec. A retest supersedes the
// reading before it; superseded readings do not appear. It states only what the reports record.
//   → { rows, tests, blockers, warnings, conforms }   blockers: why no certificate can be made now.
function _coaNum(v) { const n = parseFloat(String(v == null ? '' : v).trim()); return isFinite(n) && /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(String(v).trim()) ? n : NaN; }
function _coaSpecText(crit, type, unit, m) {
  if (!crit) return '';
  const u = unit ? ' ' + unit : '';
  if (type === 'categorical') return crit.requiredValue ? String(crit.requiredValue).split('|').map(x => x.trim()).filter(Boolean).join(' or ') : '';
  if (type === 'ordinal') {
    const raw = (m && m.specRaw) || (typeof _formatSpec === 'function' ? _formatSpec(crit, 'ordinal') : '');
    return String(raw || '').replace(/^>=\s*/, '≥ ').replace(/^=\s*/, '');
  }
  const pre = (type === 'distribution' && crit.stat) ? crit.stat + ' ' : '';
  if (crit.target != null) return `${pre}${crit.target}${u}`;
  if (crit.min != null && crit.max != null) return crit.min === crit.max ? `${pre}${crit.min}${u}` : `${pre}${crit.min} to ${crit.max}${u}`;
  if (crit.min != null) return `${pre}≥ ${crit.min}${u}`;
  if (crit.max != null) return `${pre}≤ ${crit.max}${u}`;
  return '';
}
//   opts.upTo ('YYYY-MM-DD'): results as of that day. A batch on a stability study keeps gaining reports; its
//   certificate reports the release results, so later reports are left out, and the certificate says up to when.
function flBatchCoaData(b, opts) {
  const out = { rows: [], tests: [], blockers: [], warnings: [], nonconforming: '', untested: '', notTested: [], conforms: null, dates: [], later: [], upTo: '' };
  if (!b) { out.blockers.push(flMsg('ui.bstk.batch_not_found', null, 'Batch not found.')); return out; }
  const gone = r => !r || r._trashed || r.deletedAt;
  const sIds = new Set((db.samples || []).filter(s => !gone(s) && s.batchId === b.id).map(s => s.id));
  const when = t => String(t.testDate || t.createdAt || '');
  // Oldest first: each later report replaces the parameters it measured again.
  // Release reports only: a stability pull is not the batch's certificate (STAB-VS-RELEASE-1211), but the batch's first
  // test, within a few days of being made, is its release test even on a chamber sample (COA-T0-1214).
  const mineAll = (db.testResults || []).filter(t => !gone(t) && sIds.has(t.sampleId));
  const all = (typeof flBatchReleaseTests === 'function' ? flBatchReleaseTests(b, mineAll) : mineAll.filter(t => !(typeof flIsStabilityTest === 'function' && flIsStabilityTest(t))))
    .sort((x, y) => when(x).localeCompare(when(y)) || String(x.createdAt || '').localeCompare(String(y.createdAt || '')));
  const day = t => t.testDate ? String(t.testDate).slice(0, 10) : flLocalDay(t.createdAt);   // a report with no test date: its local day
  out.dates = [...new Set(all.map(day).filter(Boolean))];   // oldest first
  const upTo = (opts && opts.upTo && out.dates.includes(opts.upTo) && opts.upTo !== out.dates[out.dates.length - 1]) ? opts.upTo : '';
  const tests = upTo ? all.filter(t => day(t) <= upTo) : all;
  out.later = upTo ? all.filter(t => day(t) > upTo) : [];
  out.upTo = upTo;
  const type = m => (typeof _measType === 'function') ? _measType(m) : 'scalar';
  const text = (m, tid) => String((typeof _measResultText === 'function') ? _measResultText(m, tid) : (m.value == null ? '' : m.value)).trim();
  const byKey = new Map();
  tests.forEach(t => {
    const mine = new Map();
    (t.measurements || []).forEach(m => {
      if (!m || !text(m, t.templateId)) return;   // an empty row is not a result
      const cond = (typeof _condSummary === 'function') ? (_condSummary(m) || '') : '';
      const key = (m.parameterId || String(m.parameter || '').trim().toLowerCase()) + '|' + cond;
      if (key === '|') return;
      (mine.get(key) || mine.set(key, []).get(key)).push({ m, cond });
    });
    mine.forEach((list, key) => byKey.set(key, { t, list }));   // Map keeps the first-seen order
  });
  byKey.forEach(({ t, list }) => {
    const m = list[list.length - 1].m, ty = type(m);
    const lib = (m.parameterId && typeof _trMethodById === 'function') ? _trMethodById(m.parameterId) : null;
    const spec = (typeof _resolveSpec === 'function') ? _resolveSpec(m, t.templateId) : { spec: m.acceptanceCriteria || null, source: 'override' };
    const verdicts = list.map(x => (typeof _evalPassFail === 'function') ? _evalPassFail(x.m, t.templateId) : 'no-criteria');
    const status = verdicts.includes('fail') ? 'fail' : verdicts.includes('pass') && verdicts.every(v => v === 'pass') ? 'pass' : verdicts.includes('untested') ? 'untested' : 'none';
    let value = text(m, t.templateId), note = '';
    if (ty === 'scalar' && list.length > 1) {
      // Repeat readings in the one report: their mean, to the finest decimals recorded.
      const raws = list.map(x => String(x.m.value == null ? '' : x.m.value).trim()), nums = raws.map(_coaNum);
      if (nums.every(n => !isNaN(n))) {
        const dp = Math.min(6, Math.max(...raws.map(r => (r.split('.')[1] || '').replace(/e.*$/i, '').length)));
        value = (nums.reduce((a, n) => a + n, 0) / nums.length).toFixed(dp); note = flMsg('ui.bstk.mean_of', { p0: nums.length }, `mean of ${nums.length}`);
      }
    }
    const unit = String(m.unit || (lib && lib.defaultUnit) || '').trim();
    out.rows.push({
      name: String(m.parameter || (lib && lib.name) || '').trim() || 'Parameter', cond: list[list.length - 1].cond,
      method: String(m.method || (lib && lib.defaultMethod) || '').trim(), unit, value, note, status,
      spec: spec.source === 'result' ? '' : _coaSpecText(spec.spec, ty, unit, m),
      testUid: t.uid || '', testDate: String(t.testDate || '').slice(0, 10), test: t,
      // In doubt (dogfooding 30 Nov: a viscosity taken on an out-of-service viscometer read "Conforms" on the CoA).
      doubt: (() => { if (typeof flReadingDoubt !== 'function') return null; for (const x of list) { try { const dd = flReadingDoubt(x.m, t); if (dd) return dd; } catch (_) {} } return null; })(),
    });
  });
  const used = new Set(out.rows.map(r => r.test));
  out.tests = tests.filter(t => used.has(t));   // oldest first
  // A parameter a panel requires and no report measured. The formula's release panel, when it names one, is the one
  // whose required results the certificate needs (Jun, 30 Nov: one report on the wrong panel blocked the CoA for good);
  // otherwise every panel the batch's reports used, as before.
  const missing = [];
  const _f = (db.formulations || []).find(x => x && x.id === b.formulationId);
  const _rp = _f && _f.releasePanelId && typeof _trTemplateById === 'function' ? _trTemplateById(_f.releasePanelId) : null;
  out.releasePanel = _rp ? (_rp.name || _rp.uid || '') : '';
  (_rp ? [_rp.id] : [...new Set(tests.map(t => t.templateId).filter(Boolean))]).forEach(tid => {
    const tm = (typeof _trTemplateById === 'function') ? _trTemplateById(tid) : null;
    ((tm && tm.parameters) || []).forEach(pp => {
      if (!pp || !pp.required) return;
      const nm = String(pp.parameter || pp.name || '').trim();
      const hit = [...byKey.keys()].some(k => { const id = k.split('|')[0]; return (pp.parameterId && id === pp.parameterId) || (nm && id === nm.toLowerCase()); })
        || out.rows.some(r => nm && r.name.toLowerCase() === nm.toLowerCase());
      if (!hit && nm && !missing.includes(nm)) missing.push(nm);
    });
  });
  const uidOf = String(b.uid || 'This batch');
  if (!flBatchHoldsStock(b)) out.blockers.push(`${uidOf} is ${String(b.status || 'Planned')}: a certificate is for a batch that was made.`);
  if (flBatchOnHold(b)) out.blockers.push(`${uidOf} is on hold (${b.fgHold.reason || 'no reason given'}). Release it first.`);
  // Only stability pulls on record: say so, not "no test results" (COA-T0-1214).
  const pulls = mineAll.filter(t => !all.includes(t));
  if (!out.rows.length) out.blockers.push(pulls.length
    ? `${uidOf}'s ${pulls.length === 1 ? 'only report is a stability pull' : pulls.length + ' reports are stability pulls'} (${pulls.slice(0, 3).map(t => t.uid || 'a report').join(', ')}${pulls.length > 3 ? ', …' : ''}), first tested more than ${typeof FL_RELEASE_T0_DAYS !== "undefined" ? FL_RELEASE_T0_DAYS : 7} days after it was made. Record a release test on a sample with no storage condition.`
    : `${uidOf} has no test results yet. Record a test report on a sample of this batch first.`);
  const bad = out.rows.filter(r => r.status === 'fail');
  // Jun, 22 Nov ("non-conforming batch should get CoA too, warn but can override"): not a refusal. The dialog asks for
  // a ticked override and a reason; the certificate then says "Does not conform" on the row and in its closing line.
  if (bad.length) out.nonconforming = `Out of spec on the latest result: ${bad.map(r => `${r.name} ${r.value}${r.unit ? ' ' + r.unit : ''}${r.spec ? ' (spec ' + r.spec + ')' : ''}${r.testUid ? ', ' + r.testUid : ''}`).join('; ')}. A passing retest would supersede it.`;
  // Not a refusal either (Jun, 30 Nov: "i just don't want to make CoA too restricted that users don't know how to
  // respond"): the same tick and reason as out of spec; the certificate lists them as "Not tested".
  out.notTested = missing.slice();
  if (missing.length) out.untested = `No result for ${missing.length === 1 ? 'a required parameter' : 'required parameters'}${out.releasePanel ? ` of the release panel ${out.releasePanel}` : ''}: ${missing.join(', ')}.`;
  if (/^in progress$/i.test(String(b.status || '').trim())) out.warnings.push(`${uidOf} is still In Progress.`);
  if (typeof flReviewOn === 'function' && flReviewOn()) {
    const open = out.tests.filter(t => !(t.review && t.review.state === 'approved'));
    if (open.length) out.warnings.push(`Not approved yet: ${open.map(t => t.uid || 'a report').join(', ')}. The certificate would rest on results nobody has approved.`);
  }
  // L4: a reading from before the latest rework addition was taken on different material.
  const preRw = typeof flTestBeforeRework === 'function' ? out.rows.filter(r => r.test && flTestBeforeRework(r.test, b)) : [];
  if (preRw.length) out.warnings.push(`Measured before the ${flBatchReworkWord(b)} on ${typeof flLocalDay === 'function' ? flLocalDay(flBatchReworkAt(b)) : String(flBatchReworkAt(b)).slice(0, 10)}: ${preRw.map(r => `${r.name} (${r.testUid || 'a report'})`).join(', ')}. Retest after it before certifying.`);
  const doubtful = out.rows.filter(r => r.doubt);
  if (doubtful.length) out.warnings.push(`In doubt: ${doubtful.map(r => `${r.name} (${r.testUid || 'a report'}): ${r.doubt.short || r.doubt.why}`).join('; ')}. Its instrument failed calibration or was out of service: retest on a calibrated instrument before certifying it.`);
  const madeOn = typeof flBatchMadeDoubts === 'function' ? flBatchMadeDoubts(b) : [];
  if (madeOn.length) out.warnings.push(`Made on an instrument in doubt: ${madeOn.map(d => d.short).join('; ')}. Its review is still open.`);
  if (out.later.length) out.warnings.push(`Left out, recorded after ${upTo}: ${out.later.map(t => t.uid || 'a report').join(', ')}. The certificate says its results are as of ${upTo}.`);
  const _expTxt = typeof flBatchExpiredDrawsText === 'function' ? flBatchExpiredDrawsText(b) : '';
  if (_expTxt) out.warnings.push(`Made with an expired lot: ${_expTxt}.`);
  const _heldSrc = typeof flBatchHeldSourcesText === 'function' ? flBatchHeldSourcesText(b) : '';
  if (_heldSrc) out.warnings.push(`Made with a batch on hold: ${_heldSrc}. Check with QA before certifying it.`);
  if (flBatchAlerts(b).some(a => a.k === 'lots')) out.warnings.push('This batch drew from a raw-material lot that is now on hold or was disposed out of spec (see the banner on the batch).');
  const judged = out.rows.filter(r => r.status === 'pass' || r.status === 'fail');
  out.conforms = !judged.length ? null : !bad.length;
  return out;
}
function flBatchCoaMay() {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return false;
  // Team: the ability made for it, coa.issue (0118; lab managers, QA reviewers and the owner since 0174). A technician
  // who made the batch does not certify it.
  const caps = window.flMyCaps;
  if (Array.isArray(caps) && !caps.includes('coa.issue')) {
    if (typeof toast === 'function') toast((typeof window !== 'undefined' && window.FL_ROLE_GATE) ? window.FL_ROLE_GATE.message(caps, 'coa.issue') : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.278f530a36", { defaultValue: "Your role can’t issue a Certificate of Analysis. Ask a lab manager, a QA reviewer, or the workspace owner." }) : ('Your role can’t issue a Certificate of Analysis. Ask a lab manager, a QA reviewer, or the workspace owner.')), 'info', { duration: 8000 });
    return false;
  }
  return true;
}
function _coaRowsPreviewHtml(d) {
  // Jun, 22 Nov ("make this view pretty, banded row, spacing"): a filled header that stays put, banded rows, the
  // conditions on their own muted line, a verdict chip, and nothing wrapping mid-value.
  const th = 'padding:8px 14px;font-size:10.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--text-muted);background:var(--dk-subtle, var(--surface-subtle));border-bottom:1px solid var(--border);position:sticky;top:0;text-align:left;white-space:nowrap';
  // Header fill and bands: --surface-subtle is the dialog's own color in dark mode, so both vanished there (30 Nov).
  // --dk-subtle is set only in dark; light keeps --surface-subtle.
  const td = 'padding:9px 14px;vertical-align:middle';
  const chip = r => r.status === 'pass' ? '<span class="fl-coa-chip" style="display:inline-block;font-size:10.5px;font-weight:600;padding:1px 8px;border-radius:9999px;white-space:nowrap;background:var(--dk-green-bg2, #dcfce7);color:var(--dk-green-fg, #166534)">' + flMsg('ui.frg.word_conforms', null, 'Conforms') + '</span>'
    : r.status === 'fail' ? '<span class="fl-coa-chip" style="display:inline-block;font-size:10.5px;font-weight:600;padding:1px 8px;border-radius:9999px;white-space:nowrap;background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #991b1b)">' + flMsg('ui.test.out_of_spec_label', null, 'Out of spec') + '</span>'
    : '<span class="fl-coa-chip" style="font-size:11px;color:var(--text-muted);white-space:nowrap">' + flMsg('ui.bstk.verdict_reported', null, 'Reported') + '</span>';
  return `<div class="fl-coa-rows" style="max-height:264px;overflow:auto;border:1px solid var(--border);border-radius:12px;margin:0 0 16px"><table style="width:100%;border-collapse:collapse;font-size:13px;line-height:1.35">
    <thead><tr><th style="${th}">${flMsg('ui.col.parameter', null, 'Parameter')}</th><th style="${th}">${flMsg('ui.bstk.coa_col_spec', null, 'Specification')}</th><th style="${th};text-align:right">${flMsg('ui.bstk.coa_col_latest', null, 'Latest result')}</th><th style="${th}">${flMsg('ui.bstk.coa_col_conformity', null, 'Conformity')}</th><th style="${th}">${flMsg('ui.frg.col_from', null, 'From')}</th></tr></thead>
    <tbody>${d.rows.map((r, i) => `<tr style="${i ? 'border-top:1px solid var(--border);' : ''}${i % 2 ? 'background:var(--dk-subtle, var(--surface-subtle))' : ''}">
      <td style="${td}"><div style="font-weight:600">${esc(r.name)}</div>${r.cond ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:1px">${esc(r.cond)}</div>` : ''}</td>
      <td style="${td};white-space:nowrap">${esc(r.spec || '—')}</td>
      <td style="${td};text-align:right;font-variant-numeric:tabular-nums;${/^[-+]?[\d.]+$/.test(r.value) ? 'white-space:nowrap;' : ''}${r.status === 'fail' ? 'color:var(--dk-red-fg, #b91c1c)' : ''}"><strong>${esc(r.value)}</strong>${r.unit ? ' <span style="color:var(--text-muted)">' + esc(r.unit) + '</span>' : ''}${r.note ? `<div style="font-size:11px;color:var(--text-muted)">${esc(r.note)}</div>` : ''}</td>
      <td style="${td}">${chip(r)}${r.doubt && typeof flDoubtPillHtml === 'function' ? flDoubtPillHtml(r.doubt) : ''}</td>
      <td style="${td};white-space:nowrap"><span translate="no">${esc(r.testUid)}</span>${r.testDate ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:1px">${esc(r.testDate)}</div>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
}
function _coaDynHtml(b, d) {
  const box = (list, red) => list.length ? `<div class="fl-coa-${red ? 'blockers' : 'warnings'}" style="margin:0 0 14px;padding:10px 14px;border-radius:12px;font-size:12.5px;line-height:1.55;display:flex;flex-direction:column;gap:6px;${red
    ? 'background:var(--dk-red-bg2, #fee2e2);border:1px solid var(--dk-red-line, #fecaca);color:var(--dk-red-fg, #991b1b)'
    : 'background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);color:var(--dk-amber-fg, #92400e)'}">${list.map(x => `<div>${esc(x)}</div>`).join('')}</div>` : '';
  const needs = [d.untested, d.nonconforming].filter(Boolean);
  const says = [d.nonconforming ? flMsg('ui.bstk.coa_says_no', null, '“Does not conform”') : '', d.untested ? flMsg('ui.bstk.coa_says_untested', { p0: d.notTested.length === 1 ? flMsg('ui.test.what_it', null, 'it') : flMsg('ui.test.them', null, 'them') }, '“Not tested” for ' + (d.notTested.length === 1 ? 'it' : 'them')) : ''].filter(Boolean).join(' and ');
  const over = needs.length && !d.blockers.length ? `<div class="fl-coa-override" style="margin:0 0 14px;padding:10px 14px 12px;border-radius:12px;font-size:12.5px;line-height:1.6;background:var(--dk-red-bg2, #fee2e2);border:1px solid var(--dk-red-line, #fecaca);color:var(--dk-red-fg, #991b1b)">
      ${needs.map(x => `<div>${esc(x)}</div>`).join('')}
      <label style="display:flex;align-items:center;gap:8px;margin:8px 0 6px;font-weight:600;text-transform:none;letter-spacing:normal;cursor:pointer"><input type="checkbox" id="coa-override" style="width:16px;height:16px;flex:none" /> ${flMsg('ui.bstk.coa_override', { p0: says }, 'Issue it anyway. The certificate will say ' + says + '.')}</label>
      <input id="coa-override-reason" type="text" maxlength="200" placeholder="${flMsg('ui.bstk.override_ph', null, 'Reason, e.g. Customer accepted under concession C-112')}" aria-label="${flMsg('ui.bstk.override_aria', null, 'Reason for issuing a certificate that does not conform')}" style="width:100%;height:36px;padding:0 10px;border:1px solid var(--dk-red-line, #fecaca);border-radius:8px;font-size:13.5px;box-sizing:border-box" />
    </div>` : '';
  const stop = d.blockers.concat(d.blockers.length ? needs : []);
  return `${stop.length ? `<p style="margin:0 0 8px;font-size:12.5px;font-weight:600">${flMsg('ui.bstk.coa_blocked', { p0: esc(b.uid || flMsg('ui.bstk.this_batch', null, 'This batch')) }, 'No certificate can be issued for <span translate="no">' + esc(b.uid || 'this batch') + '</span> yet.')}</p>` : ''}${box(stop, true)}${over}${box(d.warnings, false)}${d.rows.length ? _coaRowsPreviewHtml(d) : ''}`;
}
function _coaUpTo() { const el = document.getElementById('coa-upto'); return el ? el.value : ''; }
function _coaRefresh(batchId) {
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  const host = document.getElementById('coa-dyn');
  if (b && host) { const d = flBatchCoaData(b, { upTo: _coaUpTo() }); host.innerHTML = _coaDynHtml(b, d); _coaIssueBtnSync(d); }
}
// While nothing can be issued (no results yet), Issue certificate is greyed with the reason (dogfood 5 Dec: it looked
// pressable under "No certificate can be issued").
function _coaIssueBtnSync(d) {
  const m = [...document.querySelectorAll('.modal')].pop(), btn = m && m.querySelector('.modal-footer .btn-primary, .btn-primary');
  if (!btn) return;
  const why = d && d.blockers && d.blockers[0];
  btn.disabled = !!why;
  if (why) btn.setAttribute('data-tip', why); else btn.removeAttribute('data-tip');
}
// The CoA's batch quantity: what was made plus any rework or adjustment added to it (DF-1216 T7: a 10 kg batch with
// 30 g of rework read 10 kg).
function _flCoaQty(b, s) {
  if (!s || s.produced == null || !isFinite(s.produced)) return '';
  let add = 0;
  _batchLedger(b).forEach(e => { if (e && e.kind === 'rework') { const v = _batchLedgerDelta(e, s.unit, s.f); if (v != null && v > 0) add += v; } });
  return `${_fmtQ(s.produced + add)} ${b.unit || ''}`.trim();
}
function flBatchCoaUI(batchId) {
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  if (!b || typeof showModal !== 'function' || !flBatchCoaMay()) return;
  if (typeof flExportAllowed === 'function' && !flExportAllowed('single', 'a certificate of analysis', { records: [b], format: 'Certificate of Analysis', previewOnly: true })) return;
  const d = flBatchCoaData(b);
  const f = (typeof flBatchFormula === 'function') ? flBatchFormula(b) : (db.formulations || []).find(x => x.id === b.formulationId);
  const inp = 'width:100%;height:40px;padding:0 12px;border:1px solid var(--border);border-radius:10px;font-size:14px;box-sizing:border-box';
  const lab = 'display:block;font-size:12px;font-weight:600;margin:0 0 5px;text-transform:none;letter-spacing:normal';
  const last = d.dates[d.dates.length - 1];
  // Customer: who the batch last shipped to (22a), still editable.
  const lastShip = (Array.isArray(b.stockLedger) ? b.stockLedger : []).filter(e => e && e.kind === 'shipment' && e.customer).sort((x, y) => String(y.ts || '').localeCompare(String(x.ts || '')))[0];
  const shipCust = lastShip ? ((typeof clientById === 'function' && clientById(lastShip.clientId)) || {}).name || lastShip.customer : '';
  // Not shipped yet: the client the formula's project is for (30 Nov client drill: BATCH-0024 for Harbor Paints opened
  // with Customer empty). A shipment, when there is one, still wins.
  const projCust = (() => { if (shipCust) return ''; const fm = (db.formulations || []).find(x => x.id === b.formulationId); const pj = fm && (db.projects || []).find(p => p.id === fm.projectId);
    return pj ? (((typeof clientById === 'function' && clientById(pj.clientId)) || {}).name || pj.client || '') : ''; })();
  // and its PO / reference, without the "Shipped with QC open" line the ledger adds (22i).
  const shipPo = lastShip ? flShipmentPo(lastShip).slice(0, 80) : '';
  // Customer: the Clients list on click, as on a shipment's Client field (Jun, 4 Dec). It stays free text: the
  // certificate prints the name, and issuing one never makes a client (27m).
  const coaCombo = typeof flComboHtml === 'function' && typeof flComboSet === 'function' && typeof clientSuggestions === 'function';
  showModal(flMsg('ui.docs.type_coa', null, 'Certificate of Analysis'),
    `<p style="margin:0 0 16px;font-size:13px;color:var(--text-muted);line-height:1.55">${flMsg('ui.bstk.coa_intro_pre', null, 'For the customer of')} <strong translate="no" style="color:var(--text)">${esc(b.uid || flMsg('ui.bstk.this_batch', null, 'This batch'))}</strong>${flMsg('ui.bstk.coa_intro_suf', null, ': the latest result per parameter against its spec. No recipe, no ingredients, no earlier readings a retest replaced.')}</p>
     ${d.dates.length > 1 ? `<div style="display:flex;align-items:center;gap:10px;margin:0 0 12px"><label for="coa-upto" style="${lab};margin:0;white-space:nowrap">${flMsg('ui.bstk.coa_results_up_to', null, 'Results up to')}</label>
     <select id="coa-upto" onchange="_coaRefresh('${escJsAttr(b.id)}')" style="${inp};width:auto;min-width:210px;height:36px">${d.dates.slice().reverse().map(x => `<option value="${esc(x)}">${esc(x)}${x === last ? flMsg('ui.bstk.coa_latest_suf', null, ' (latest)') : ''}</option>`).join('')}</select></div>` : ''}
     <div id="coa-dyn">${_coaDynHtml(b, d)}</div>
     <label for="coa-product" style="${lab}">${flMsg('ui.bstk.coa_product_label', null, 'Product name')}</label>
     <input id="coa-product" type="text" maxlength="120" value="${esc((f && f.name) || b.name || '')}" style="${inp};margin-bottom:14px" />
     <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px">
       <div><label for="coa-customer" style="${lab}">${flMsg('ui.bstk.coa_customer_label', null, 'Customer')} <span style="font-weight:400;color:var(--text-muted)">${flMsg('ui.cost.modal_optional', null, '(optional)')}</span></label>${coaCombo ? flComboHtml('coa-customer', { value: shipCust || projCust, placeholder: flMsg('ui.bstk.customer_ph', null, 'e.g. Northfield Gear Works'), attrs: `maxlength="120" style="${inp};padding-right:30px"` }) : `<input id="coa-customer" type="text" maxlength="120" value="${esc(shipCust || projCust)}" placeholder="${flMsg('ui.bstk.customer_ph', null, 'e.g. Northfield Gear Works')}" style="${inp}" />`}</div>
       <div><label for="coa-po" style="${lab}">${flMsg('ui.cli.col_ref', null, 'PO / reference')} <span style="font-weight:400;color:var(--text-muted)">${flMsg('ui.cost.modal_optional', null, '(optional)')}</span></label><input id="coa-po" type="text" maxlength="80" value="${esc(shipPo)}" placeholder="${flMsg('ui.bstk.coa_po_ph', null, 'e.g. PO 48213')}" style="${inp}" /></div>
     </div>`,
    () => {
      const v = id => ((document.getElementById(id) || {}).value || '').replace(/\s+/g, ' ').trim();
      const upTo = _coaUpTo(), now = flBatchCoaData(b, { upTo });
      if (now.blockers.length) { typeof flRefuse === 'function' ? flRefuse(now.blockers[0]) : toast(now.blockers[0]); return false; }
      let override = '';
      if (now.nonconforming || now.untested) {
        if (!(document.getElementById('coa-override') || {}).checked) { typeof flRefuse === 'function' ? flRefuse(now.nonconforming ? flMsg('ui.bstk.coa_no_conform_tick', null, 'This batch does not conform. Tick “Issue it anyway” to print a certificate that says so.') : flMsg('ui.bstk.coa_missing_tick', null, 'A required result is missing. Tick “Issue it anyway” to print a certificate that lists it as Not tested.'), 'coa-override') : toast(flMsg('ui.bstk.coa_tick_first', null, 'Tick “Issue it anyway” first.')); return false; }
        override = v('coa-override-reason');
        if (!override) { typeof flRefuse === 'function' ? flRefuse(flMsg('ui.bstk.coa_give_reason', null, 'Give the reason for issuing it.'), 'coa-override-reason') : toast(flMsg('ui.bstk.coa_give_reason_short', null, 'Give the reason.')); return false; }
      }
      const product = v('coa-product');
      if (!product) { typeof flRefuse === 'function' ? flRefuse(flMsg('ui.bstk.coa_give_product', null, 'Give the product name the customer knows.'), 'coa-product') : toast(flMsg('ui.bstk.coa_give_product_short', null, 'Give the product name.')); return false; }
      flBatchCoaOpen(b.id, { product, customer: v('coa-customer'), po: v('coa-po'), upTo, override });
    }, true, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.dialog.modal.81174b03df", { defaultValue: "Issue certificate" }) : ('Issue certificate')));
  // Five short columns and three fields: 1000px left wide gaps (Jun, 30 Nov). Narrower, nothing wraps more.
  const _m = [...document.querySelectorAll('.modal')].pop(); if (_m) _m.classList.add('fl-coa-modal');
  _coaIssueBtnSync(d);
  if (coaCombo) {
    const opts = clientSuggestions().map(x => ({ value: x.name, sub: x.client ? (x.client.kind === 'internal' ? flMsg('ui.cli.kind_internal', null, 'Internal team') : x.client.uid) : flMsg('ui.bstk.on_project_not_client', null, 'On a project, not a client yet') }));
    flComboSet('coa-customer', { options: opts, footer: opts.length ? flMsg('ui.bstk.clients_any_name', null, 'Your clients. Any name prints as typed.') : null });
  }
}
// The certificate document. Its own page: nothing from the batch report (composition, pass rates, next steps).
function flBatchCoaHtml(b, d, o) {
  o = o || {};
  const E = (typeof _rEsc === 'function') ? _rEsc : esc;
  const s = _batchStockSummary(b);
  const made = String(b.preparedDate || '').slice(0, 10);
  // A saved certificate (27s) prints the facts as they were when it was issued.
  const F0 = o.facts || { batch: b.uid || '', quantity: _flCoaQty(b, s), made, bestBy: s.bestBy || '' };
  const facts = [[flMsg('ui.col.batch', null, 'Batch'), F0.batch || ''], [flMsg('ui.col.quantity', null, 'Quantity'), F0.quantity || ''],
    [flMsg('ui.bstk.coa_manufactured', null, 'Manufactured'), F0.made || ''], [flMsg('ui.col.best_by', null, 'Best by'), F0.bestBy || ''], [flMsg('ui.bstk.coa_customer_label', null, 'Customer'), o.customer || ''], [flMsg('ui.cli.col_ref', null, 'PO / reference'), o.po || '']].filter(x => x[1]);
  const anyMethod = d.rows.some(r => r.method);
  const verdict = r => r.status === 'pass' ? '<span class="pill ok">' + flMsg('ui.frg.word_conforms', null, 'Conforms') + '</span>' : r.status === 'fail' ? '<span class="pill bad">' + flMsg('ui.bstk.verdict_no', null, 'Does not conform') + '</span>' : '<span class="muted" style="font-style:normal">' + flMsg('ui.bstk.verdict_reported', null, 'Reported') + '</span>';
  const nt = Array.isArray(d.notTested) ? d.notTested : [];
  const line = (d.conforms === true ? flMsg('ui.bstk.coa_line_ok', null, 'The results above conform to the specifications listed') + (d.rows.some(r => r.status !== 'pass') ? flMsg('ui.bstk.coa_line_inf', null, ' (results with no specification are reported for information)') : '') + '.'
    : d.conforms === false ? flMsg('ui.bstk.coa_line_bad', null, 'One or more results above do not conform to the specifications listed.')
    : flMsg('ui.bstk.coa_line_plain', null, 'Results are reported as recorded. No specification is set for these parameters.'))
    + (nt.length ? flMsg('ui.bstk.coa_line_nt', { p0: nt.join(', ') }, ' Not tested: ' + nt.join(', ') + '.') : '');
  const by = o.issuedBy != null ? o.issuedBy : ((typeof flMyName === 'function' && flMyName()) || '');
  const on = o.issuedOn || ((typeof flTodayIso === 'function') ? flTodayIso() : '');
  const src = d.tests.map(t => t.uid).filter(Boolean);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${E((b.uid || flMsg('ui.col.batch', null, 'Batch')) + ' — ' + flMsg('ui.docs.type_coa', null, 'Certificate of Analysis'))}</title><style>${typeof _REPORT_CSS === 'string' ? _REPORT_CSS : ''}${typeof flPrintPageCss === 'function' ? flPrintPageCss() : ''}
      /* Jun, 22 Nov ("make this view pretty, banded row, spacing"); 30 Nov ("borders, rounded corners, spacing, make sure
         it looks professional"): one radius and one line color for every box; the facts fill their rows, no empty cell. */
      body{--coa-r:8px;--coa-line:var(--dk-line-soft, #e2e8f0)}
      body:not(.rpt-round){--coa-r:2px;--coa-line:#999}
      .rpt-head{margin-bottom:28px}
      .rpt-kicker{margin:22px 0 0;font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--dk-muted, #64748b)}
      .rpt-kicker + .rpt-title{margin-top:6px}
      .rpt-meta{margin-top:4px;font-size:12.5px;color:var(--dk-muted, #475569)}
      .coa-facts{display:flex;flex-wrap:wrap;gap:1px;margin:0 0 24px;border:1px solid var(--coa-line);border-radius:var(--coa-r);overflow:hidden;background:var(--coa-line);break-inside:avoid}
      .coa-facts div{flex:1 0 calc((100% - (var(--cols) - 1) * 1px) / var(--cols));padding:9px 14px;background:var(--dk-subtle, #f8fafc)}
      .coa-facts dt{font-size:10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--dk-muted, #64748b);margin:0 0 4px}
      .coa-facts dd{margin:0;font-size:13.5px;font-weight:600;color:var(--dk-text, #0f172a);overflow-wrap:anywhere}
      h2{margin:0 0 10px}
      table.coa-results{margin:0;border:1px solid var(--coa-line);border-radius:var(--coa-r);border-collapse:separate;border-spacing:0;overflow:hidden;font-size:12.5px;break-inside:auto}
      .coa-results th,body.rpt-round .coa-results th{padding:10px 14px;border-radius:0;border-bottom:1px solid var(--coa-line);background:var(--dk-subtle, #f3f4f6);font-size:10.5px;letter-spacing:.02em}
      .coa-results td{padding:11px 14px;vertical-align:middle;border-bottom:1px solid var(--dk-line-soft, #eef2f7)}
      .coa-results tr{break-inside:avoid}
      .coa-results tbody tr:last-child td{border-bottom:none}
      .coa-results tbody tr:nth-child(even){background:var(--dk-subtle, #fafbfc)}
      .coa-results .p{font-weight:600}.coa-results .c{font-size:11px;color:var(--dk-muted, #64748b);margin-top:2px;white-space:normal}
      .coa-results .u{color:var(--dk-muted, #64748b)}.coa-results .nw{white-space:nowrap}
      .coa-results .pill{padding:2px 9px;border-radius:var(--coa-r)}
      body.rpt-round .coa-results .pill{border-radius:999px}
      body.rpt-round .coa-results .pill.ok{background:var(--dk-green-bg2, #dcfce7);color:var(--dk-green-fg, #166534)}
      body.rpt-round .coa-results .pill.bad{background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #991b1b)}
      .coa-line{margin:16px 0 0;padding:12px 16px;border-radius:var(--coa-r);font-size:13.5px;font-weight:600;border:1px solid var(--coa-line);background:var(--dk-subtle, #f8fafc);break-inside:avoid}
      .coa-line.ok{border-color:var(--dk-green-line, #bbf7d0);background:var(--dk-green-bg, #f0fdf4);color:var(--dk-green-fg, #166534)}
      .coa-line.no{border-color:var(--dk-red-line, #fecaca);background:var(--dk-red-bg, #fef2f2);color:var(--dk-red-fg, #991b1b)}
      /* Sign-off (Jun, 3 Dec): a blank line with room to sign by hand, the printed name and role under it, the date as
         plain text (it is printed, nobody writes on it). The result line, any override and the sign-off stay together
         so a signature never lands on a page apart from the verdict it signs. */
      .coa-close{break-inside:avoid;page-break-inside:avoid}   /* the footer is in the group too (26o): it sat alone on page 2 */
      .coa-ovr{margin:10px 0 0;font-size:12px;color:var(--dk-text, #0f172a)}.coa-ovr strong{font-weight:600}
      .coa-sign{display:flex;align-items:flex-end;gap:48px;margin-top:20px;font-size:12px;color:var(--dk-muted, #64748b)}
      .coa-sig{min-width:240px}.coa-sig-space{height:34px;border-bottom:1px solid #94a3b8;margin-bottom:6px}
      .coa-sign strong{display:block;font-size:13.5px;color:var(--dk-text, #0f172a);margin-bottom:2px}
      .rpt-foot{margin-top:20px}   /* tighter facts, sign-off and footer (22l): with Customer + PO the footer alone spilled to a page 2 */
    </style></head><body>
    ${o.voided ? `<div class="coa-void" style="margin:0 0 14px;padding:10px 14px;border:2px solid #dc2626;border-radius:10px;color:var(--dk-red-fg, #b91c1c);font-weight:600">${flMsg('ui.bstk.void_banner', { p0: E(flLocalDay(o.voided.at)), p1: o.voided.by ? flMsg('ui.bstk.void_by', { p0: E(o.voided.by) }, ' by ' + E(o.voided.by)) : '', p2: E(o.voided.reason) }, 'VOID · This certificate was voided ' + E(flLocalDay(o.voided.at)) + (o.voided.by ? ' by ' + E(o.voided.by) : '') + ': ' + E(o.voided.reason))}</div>` : ''}
    <div class="rpt-head">
      ${typeof flReportLetterheadHtml === 'function' ? flReportLetterheadHtml() : ''}
      <div class="rpt-kicker">${flMsg('ui.docs.type_coa', null, 'Certificate of Analysis')}</div>
      <div class="rpt-title">${E(o.product || b.uid || flMsg('ui.col.batch', null, 'Batch'))}</div>
      <div class="rpt-meta" translate="no">${flMsg('ui.col.batch', null, 'Batch')} ${E(F0.batch || b.uid || '')} · ${flMsg('ui.bstk.col_issued', null, 'Issued')} ${E(on)}${o.n ? ` · ${flMsg('ui.frg.certificate', null, 'Certificate')} ${E(String(o.n))}` : ''}</div>
    </div>
    <dl class="coa-facts" style="--cols:${facts.length <= 4 ? facts.length : 3}">${facts.map(x => `<div><dt>${E(x[0])}</dt><dd${x[0] === flMsg('ui.col.batch', null, 'Batch') ? ' translate="no"' : ''}>${E(x[1])}</dd></div>`).join('')}</dl>
    <h2>${flMsg('ui.col.results', null, 'Results')}</h2>
    <table class="coa-results"><thead><tr><th>${flMsg('ui.col.parameter', null, 'Parameter')}</th>${anyMethod ? '<th>' + flMsg('ui.test.col_method', null, 'Method') + '</th>' : ''}<th>${flMsg('ui.bstk.coa_col_spec', null, 'Specification')}</th><th class="num">${flMsg('ui.rpt.col_result', null, 'Result')}</th><th>${flMsg('ui.ta.tested', null, 'Tested')}</th><th>${flMsg('ui.bstk.coa_col_conformity', null, 'Conformity')}</th></tr></thead>
      <tbody>${d.rows.map(r => `<tr><td><div class="p">${E(r.name)}</div>${r.cond ? `<div class="c">${E(r.cond)}</div>` : ''}</td>${anyMethod ? `<td>${E(r.method || '—')}</td>` : ''}<td class="nw">${E(r.spec || '—')}</td>
        <td class="num nw"><strong>${E(r.value)}</strong>${r.unit ? ' <span class="u">' + E(r.unit) + '</span>' : ''}${r.note ? `<div class="c">${E(r.note)}</div>` : ''}</td><td class="nw">${E(r.testDate || '—')}</td><td class="nw">${verdict(r)}</td></tr>`).join('')}${nt.map(n => `<tr><td><div class="p">${E(n)}</div></td>${anyMethod ? '<td>—</td>' : ''}<td class="nw">—</td><td class="num nw">—</td><td class="nw">—</td><td class="nw"><span class="pill bad">${flMsg('ui.bstk.coa_not_tested', null, 'Not tested')}</span></td></tr>`).join('')}</tbody></table>
    <div class="coa-close rpt-keep">
    <div class="coa-line${d.conforms === true && !nt.length ? ' ok' : (d.conforms === false || nt.length) ? ' no' : ''}">${E(line)}</div>
    ${(d.nonconforming || d.untested) && o.override ? `<p class="coa-ovr"><strong>${flMsg('ui.bstk.coa_issued_by_override', null, 'Issued by override:')}</strong> ${E(o.override)}</p>` : ''}
    <div class="coa-sign"><div class="coa-sig"><div class="coa-sig-space"></div><strong>${E(by || ' ')}</strong>${flMsg('ui.bstk.coa_signed_by', null, 'Issued by')}</div><div class="coa-date"><strong>${E(on)}</strong>${flMsg('ui.bstk.coa_date_issued', null, 'Date issued')}</div></div>
    <div class="rpt-foot">${flMsg('ui.bstk.coa_foot_pre', null, 'This certificate reports the results recorded for this batch on the dates shown; each is the latest recorded for its parameter')}${d.upTo ? flMsg('ui.bstk.coa_foot_asof', { p0: E(d.upTo) }, ' as of ' + E(d.upTo)) : ''}.${src.length ? flMsg(src.length === 1 ? 'ui.bstk.coa_foot_src_one' : 'ui.bstk.coa_foot_src_many', { p0: E(src.join(', ')) }, ' Source test report' + (src.length === 1 ? '' : 's') + ': ' + E(src.join(', ')) + '.') : ''}${flMsg('ui.bstk.coa_foot_end', null, ' It makes no statement beyond those results.')}</div>
    </div>
  </body></html>`;
}
function flBatchCoaOpen(batchId, o) {
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  if (!b || typeof _reportShow !== 'function') return null;
  const d = flBatchCoaData(b, { upTo: o && o.upTo });
  if (d.blockers.length) { if (typeof toast === 'function') toast(d.blockers[0], 'info', { duration: 8000 }); return null; }
  if ((d.nonconforming || d.untested) && !(o && o.override)) { if (typeof toast === 'function') toast(d.nonconforming ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.d05ae7d4c5", { defaultValue: "This batch does not conform: a certificate needs the override and its reason." }) : ('This batch does not conform: a certificate needs the override and its reason.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.4041dcc3f4", { defaultValue: "A required result is missing: a certificate needs the override and its reason." }) : ('A required result is missing: a certificate needs the override and its reason.')), 'info', { duration: 8000 }); return null; }
  const name = `${b.uid || flMsg('ui.col.batch', null, 'Batch')} ${flMsg('ui.docs.type_coa', null, 'Certificate of Analysis')}`;
  // Its Print is one record's print ('single', 27u): a member on "images and single-record prints" may print it. A
  // restricted project's wall still applies (29 Nov): Print / Save as PDF only for the owner and lab managers.
  // Saved as issued (27s, Jun 4 Dec: "make CoA part of shipment record"): what prints is the saved copy, and a reprint
  // shows the same document however the results or specs change later.
  const snap = _coaSnapshot(b, d, o || {});
  const saved = typeof addBatchCoa === 'function' ? addBatchCoa(b.id, snap) : null;
  if (!saved) return null;   // refused (role) or not saved: nothing printed that isn't on record
  const idoc = _reportShow(name, flBatchCoaHtml(b, _coaDataOf(snap), _coaOptsOf(snap)), { rec: b, type: 'batch', title: flMsg('ui.docs.type_coa', null, 'Certificate of Analysis'), kind: 'single' });
  // The trail says a certificate went out, and to whom.
  // sync-exempt: no record changes here. The saveDB keeps the trail row on this device; _audit sends it to the
  // workspace trail itself (onAudit).
  try { if (typeof _audit === 'function') { _audit('export', 'batch', b.id, flMsg('ui.bstk.coa_audit_gen', { p0: b.uid || flMsg('ui.col.batch', null, 'Batch'), p1: snap.n, p2: o && o.customer ? flMsg('ui.bstk.coa_audit_for', { p0: o.customer }, ' for ' + o.customer) : '', p3: o && o.po ? flMsg('ui.bstk.coa_audit_po', { p0: o.po }, ' (' + o.po + ')') : '', p4: d.upTo ? flMsg('ui.bstk.coa_audit_upto', { p0: d.upTo }, ', results up to ' + d.upTo) : '', p5: d.nonconforming ? flMsg('ui.bstk.coa_audit_nc', { p0: o.override }, '. Does not conform, issued by override: ' + o.override) : d.untested ? flMsg('ui.bstk.coa_audit_nt', { p0: d.notTested.join(', '), p1: o.override }, '. Not tested: ' + d.notTested.join(', ') + '; issued by override: ' + o.override) : '' }, (b.uid || 'Batch') + ': Certificate of Analysis ' + snap.n + (o && o.customer ? ' for ' + o.customer : '') + (o && o.po ? ' (' + o.po + ')' : '') + (d.upTo ? ', results up to ' + d.upTo : '') + (d.nonconforming ? '. Does not conform, issued by override: ' + o.override : d.untested ? '. Not tested: ' + d.notTested.join(', ') + '; issued by override: ' + o.override : '')), { coa: { id: snap.id, n: snap.n, customer: (o && o.customer) || '', po: (o && o.po) || '', upTo: d.upTo || '', override: !!(d.nonconforming || d.untested), reason: (d.nonconforming || d.untested) && o && o.override ? String(o.override) : '' } }); if (typeof saveDB === 'function') saveDB(); } } catch (_) {}
  // The batch page under the preview shows the new trail row (dogfooding 3 Dec: its History said (1) until revisited).
  try { if (typeof renderBatchDetail === 'function' && typeof currentView !== 'undefined' && currentView === 'batch-detail') renderBatchDetail(b.id); } catch (_) {}
  return idoc;
}
// The saved certificate (27s): everything the document prints, as it was issued. Rows keep what the certificate shows,
// with a reading's doubt as its short text; the source reports by number.
function _coaSnapshot(b, d, o) {
  const s = _batchStockSummary(b);
  const prev = Array.isArray(b.coas) ? b.coas : [];
  const cl = o.customer && typeof clientSuggestions === 'function' ? (clientSuggestions().find(x => x.client && String(x.name).toLowerCase() === String(o.customer).toLowerCase()) || {}).client : null;
  return {
    id: (typeof uid === 'function') ? uid() : ('coa-' + Date.now()),
    n: prev.reduce((m, c) => Math.max(m, +c.n || 0), 0) + 1,
    issuedAt: (typeof now === 'function') ? now() : new Date().toISOString(),
    issuedOn: flTodayIso(),
    issuedBy: (typeof flMyName === 'function' && flMyName()) || '',
    product: o.product || '', customer: o.customer || '', ...(cl && cl.id ? { clientId: cl.id } : {}), po: o.po || '',
    upTo: d.upTo || '', override: (d.nonconforming || d.untested) && o.override ? String(o.override) : '',
    conforms: d.conforms, nonconforming: d.nonconforming || '', untested: d.untested || '', notTested: (d.notTested || []).slice(),
    rows: d.rows.map(r => ({ name: r.name, cond: r.cond || '', method: r.method || '', spec: r.spec || '', value: r.value, unit: r.unit || '', note: r.note || '',
      status: r.status || '', testUid: r.testUid || '', testDate: r.testDate || '', ...(r.doubt ? { doubt: String(r.doubt.short || r.doubt.why || flMsg('ui.bstk.in_doubt', null, 'in doubt')) } : {}) })),
    sources: d.tests.map(t => t.uid).filter(Boolean),
    facts: { batch: b.uid || '', quantity: _flCoaQty(b, s), made: String(b.preparedDate || '').slice(0, 10), bestBy: s.bestBy || '' },
  };
}
function _coaDataOf(c) {
  return { rows: c.rows || [], notTested: c.notTested || [], conforms: c.conforms, nonconforming: c.nonconforming || '', untested: c.untested || '',
    upTo: c.upTo || '', tests: (c.sources || []).map(u => ({ uid: u })) };
}
function _coaOptsOf(c) {
  return { product: c.product, customer: c.customer, po: c.po, override: c.override, issuedBy: c.issuedBy || '', issuedOn: c.issuedOn, facts: c.facts, n: c.n,
    ...(c.voidedAt ? { voided: { at: c.voidedAt, by: c.voidedBy || '', reason: c.voidReason || '' } } : {}) };
}
function flBatchCoaById(b, coaId) { return (b && Array.isArray(b.coas) ? b.coas : []).find(c => c && c.id === coaId) || null; }
// Open a saved certificate as it was issued. Its Print is one record's print, like the one that issued it.
function flBatchCoaReprint(batchId, coaId) {
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  const c = flBatchCoaById(b, coaId);
  if (!b || !c || typeof _reportShow !== 'function') { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.57ee12c3e3", { defaultValue: "That certificate is not on this batch." }) : ('That certificate is not on this batch.'))); return null; }
  if (typeof flExportAllowed === 'function' && !flExportAllowed('single', 'a certificate of analysis', { records: [b], format: 'Certificate of Analysis', previewOnly: true })) return null;
  const idoc = _reportShow(`${b.uid || flMsg('ui.col.batch', null, 'Batch')} ${flMsg('ui.docs.type_coa', null, 'Certificate of Analysis')} ${c.n || ''}`.trim(), flBatchCoaHtml(b, _coaDataOf(c), _coaOptsOf(c)), { rec: b, type: 'batch', title: flMsg('ui.docs.type_coa', null, 'Certificate of Analysis'), kind: 'single' });
  // sync-exempt: no record changes here; the trail row says the saved copy was opened.
  try { if (typeof _audit === 'function') { _audit('export', 'batch', b.id, flMsg('ui.bstk.coa_audit_open', { p0: b.uid || flMsg('ui.col.batch', null, 'Batch'), p1: c.n || '', p2: c.issuedOn || '', p3: c.customer ? flMsg('ui.bstk.coa_audit_for', { p0: c.customer }, ' for ' + c.customer) : '', p4: c.voidedAt ? flMsg('ui.bstk.coa_audit_void', null, ', void') : '' }, (b.uid || 'Batch') + ': Certificate of Analysis ' + (c.n || '') + ' opened (issued ' + (c.issuedOn || '') + (c.customer ? ' for ' + c.customer : '') + (c.voidedAt ? ', void' : '') + ')'), { coaCopy: { id: c.id, n: c.n } }); if (typeof saveDB === 'function') saveDB(); } } catch (_) {}
  return idoc;
}
// Void a saved certificate (27y, Jun 4 Dec: "Yes, build void"): a reason, then it stays on the batch, marked void.
function flBatchCoaVoidUI(batchId, coaId) {
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  const c = flBatchCoaById(b, coaId);
  if (!b || !c || c.voidedAt || typeof showModal !== 'function' || !flBatchCoaMay()) return;
  const sh = (Array.isArray(b.stockLedger) ? b.stockLedger : []).filter(e => e && e.kind === 'shipment' && e.coaId === c.id).length;
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.dialog.modal.140963d22c", { defaultValue: "Void CoA {{p0}}", p0: c.n || '' }) : (`Void CoA ${c.n || ''}`)),
    `<p style="margin:0 0 10px;font-size:12.5px;color:var(--text-muted,#64748b);line-height:1.5">${flMsg('ui.bstk.coa_void_body', { p0: esc(String(c.n || '')), p1: c.customer ? flMsg('ui.bstk.coa_audit_for', { p0: esc(c.customer) }, ' for ' + esc(c.customer)) : '', p2: esc(b.uid || flMsg('ui.bstk.this_batch', null, 'This batch')), p3: sh ? flMsg(sh === 1 ? 'ui.bstk.coa_void_shipment' : 'ui.bstk.coa_void_shipments', { p0: sh }, sh === 1 ? ' The shipment that went with it keeps the link.' : ' The ' + sh + ' shipments that went with it keep the link.') : '' }, 'CoA ' + esc(String(c.n || '')) + (c.customer ? ' for ' + esc(c.customer) : '') + ' stays on <strong translate="no">' + esc(b.uid || 'this batch') + '</strong>, marked void, and is no longer offered for a shipment. Its number is not reused.' + (sh ? (sh === 1 ? ' The shipment that went with it keeps the link.' : ' The ' + sh + ' shipments that went with it keep the link.') : ''))}</p>
     <label for="coa-void-reason" style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">${flMsg('ui.cost.modal_reason', null, 'Reason')}</label>
     <input id="coa-void-reason" type="text" maxlength="500" placeholder="${flMsg('ui.bstk.void_reason_ph', null, 'e.g. Wrong PO, issued by mistake')}" style="width:100%;height:38px;padding:0 12px;border:1px solid var(--border);border-radius:10px;font-size:14px;box-sizing:border-box" />`,
    () => {
      const reason = ((document.getElementById('coa-void-reason') || {}).value || '').replace(/\s+/g, ' ').trim();
      if (!reason) { typeof flRefuse === 'function' ? flRefuse('Give a reason to void it.', 'coa-void-reason') : toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.2c3656870e", { defaultValue: "Give a reason to void it." }) : ('Give a reason to void it.'))); return false; }
      if (!voidBatchCoa(b.id, c.id, reason)) return false;
      if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.40a32d868a", { defaultValue: "CoA {{p0}} voided.", p0: c.n || '' }) : (`CoA ${c.n || ''} voided.`)));
      try { if (typeof renderBatchDetail === 'function' && typeof currentView !== 'undefined' && currentView === 'batch-detail') renderBatchDetail(b.id); } catch (_) {}
    }, false, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.dialog.modal.858bb4e73e", { defaultValue: "Void" }) : ('Void')));
  document.getElementById('coa-void-reason')?.focus();
}
// Send a corrected CoA for a shipment whose certificate was voided (Jun, 5 Dec, dogfooding: CoA 1 had the wrong PO;
// "Send corrected CoA"). The shipment links the new one and takes its PO; the one it replaced stays on the row and in
// the trail. Those who record shipments (inventory.move, as Record shipment; the server asks batch.record).
function _shipCoaReplacedLabel(b, e) {
  const prev = Array.isArray(e && e.coaReplaced) ? e.coaReplaced : [];
  return prev.map(p => 'CoA ' + ((flBatchCoaById(b, p.id) || {}).n || '?')).join(', ');
}
function _shipCoaResendable(b, e) {
  if (!e || e.kind !== 'shipment' || !e.coaId) return false;
  const c = flBatchCoaById(b, e.coaId);
  if (!c || !c.voidedAt) return false;
  if (Array.isArray(window.flMyCaps) && !window.flMyCaps.includes('inventory.move')) return false;   // as Record shipment
  return (Array.isArray(b.coas) ? b.coas : []).some(x => x && x.id && !x.voidedAt);
}
function flShipmentResendCoa(batchId, entryId, coaId) {
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  const e = b && Array.isArray(b.stockLedger) ? b.stockLedger.find(x => x && x.id === entryId) : null;
  const c = flBatchCoaById(b, coaId), was = e && flBatchCoaById(b, e.coaId);
  if (!e || e.kind !== 'shipment' || !c || c.voidedAt || c.id === e.coaId) return null;
  const by = (typeof flMyName === 'function' && flMyName()) || '';
  const at = (typeof now === 'function') ? now() : new Date().toISOString();
  e.coaReplaced = (Array.isArray(e.coaReplaced) ? e.coaReplaced : []).concat(e.coaId ? [{ id: e.coaId, at, by }] : []);
  e.coaId = c.id; e.coaAt = c.issuedAt || null;
  if (c.customer) e.coaCustomer = c.customer; else delete e.coaCustomer;
  if (c.po) e.coaPo = c.po; else delete e.coaPo;
  // The PO the shipment shows follows the corrected certificate; the QC note after it stays.
  const po = flShipmentPo(e), note = String(e.note || '');
  if (c.po && c.po !== po) {
    e.poWas = po || '';
    e.note = po && note.startsWith(po) ? c.po + note.slice(po.length) : c.po + (note ? ' · ' + note : '');
  }
  b.updatedAt = at;
  const why = flMsg('ui.bstk.ship_resend_why', { p0: e.ts || '', p1: e.customer ? flMsg('ui.bstk.to_who', { p0: e.customer }, ' to ' + e.customer) : '', p2: c.n || '', p3: c.po ? flMsg('ui.bstk.coa_audit_po', { p0: c.po }, ' (' + c.po + ')') : '', p4: (was && was.n) || '?' }, 'Shipment ' + (e.ts || '') + (e.customer ? ' to ' + e.customer : '') + ': sent CoA ' + (c.n || '') + (c.po ? ' (' + c.po + ')' : '') + ', replacing CoA ' + ((was && was.n) || '?') + ' (void)');
  try { if (window.__pro && typeof window.__pro.setReason === 'function') window.__pro.setReason('batch', b.id, why); } catch (_) {}
  if (typeof _audit === 'function') _audit('update', 'batch', b.id, `${b.uid || 'Batch'}: ${why}`, ['stockLedger']);
  if (typeof saveDB === 'function') saveDB();
  if (typeof _proHook === 'function') _proHook('batch', 'update', b);
  return e;
}
function flShipmentResendCoaUI(batchId, entryId) {
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  const e = b && Array.isArray(b.stockLedger) ? b.stockLedger.find(x => x && x.id === entryId) : null;
  if (!e || !_shipCoaResendable(b, e) || typeof showModal !== 'function') return;
  const was = flBatchCoaById(b, e.coaId);
  const ok = (b.coas || []).filter(x => x && x.id && !x.voidedAt).slice().sort((x, y) => String(y.issuedAt || '').localeCompare(String(x.issuedAt || '')));
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.dialog.modal.da8eb7aeba", { defaultValue: "Send corrected CoA" }) : ('Send corrected CoA')),
    `<p style="margin:0 0 10px;font-size:12.5px;color:var(--text-muted,#64748b);line-height:1.5">${flMsg('ui.bstk.ship_resend_body', { p0: esc(e.ts || ''), p1: e.customer ? flMsg('ui.bstk.to_who', { p0: esc(e.customer) }, ' to ' + esc(e.customer)) : '', p2: esc(String((was && was.n) || '')) }, 'The shipment of ' + esc(e.ts || '') + (e.customer ? ' to ' + esc(e.customer) : '') + ' went with CoA ' + esc(String((was && was.n) || '')) + ', now void. It will link the one you pick and take its PO; CoA ' + esc(String((was && was.n) || '')) + ' stays on the row as replaced.')}</p>
     <label for="ship-coa-resend" style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">${flMsg('ui.bstk.corrected_cert', null, 'Corrected certificate')}</label>
     <select id="ship-coa-resend" style="width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:13.5px">${ok.map(c => `<option value="${esc(c.id)}">${esc(flCoaLabel(c))}${c.po ? ' · ' + esc(c.po) : ''}</option>`).join('')}</select>`,
    () => {
      const id = (document.getElementById('ship-coa-resend') || {}).value;
      const r = flShipmentResendCoa(b.id, e.id, id);
      if (!r) return false;
      if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.92d59ca476", { defaultValue: "Shipment now goes with CoA {{p0}}.", p0: (flBatchCoaById(b, id) || {}).n || '' }) : (`Shipment now goes with CoA ${(flBatchCoaById(b, id) || {}).n || ''}.`)));
      _activeBatchTab = 'stock';
      try { if (typeof renderBatchDetail === 'function') renderBatchDetail(b.id); } catch (_) {}
    }, false, null, flMsg('ui.test.send', null, 'Send'));
}
// Add or correct a shipment's PO / reference after it was recorded (Jun, 8 Dec: "is there a way to add PO to shipment
// record after it is created?" → "yes, build it"). Only the PO part of the note changes: the date, quantity, CoA and the
// "Shipped with QC open" line stay. The PO it had stays on the entry (poWas, as Send corrected CoA), the trail says
// from what to what, and an issued CoA keeps the PO it was printed with. Those who record shipments (inventory.move).
function _shipPoEditable(e) {
  if (!e || e.kind !== 'shipment') return false;
  if (Array.isArray(window.flMyCaps) && !window.flMyCaps.includes('inventory.move')) return false;   // as Record shipment
  return true;
}
function flShipmentSetPo(batchId, entryId, po) {
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  const e = b && Array.isArray(b.stockLedger) ? b.stockLedger.find(x => x && x.id === entryId) : null;
  if (!_shipPoEditable(e)) return null;
  const next = String(po || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const was = flShipmentPo(e), note = String(e.note || '');
  if (next === was) return e;
  const rest = (was && note.startsWith(was) ? note.slice(was.length) : was ? '' : note).replace(/^\s*·\s*/, '');
  e.note = [next, rest].filter(Boolean).join(' · ');
  e.poWas = was;
  const at = (typeof now === 'function') ? now() : new Date().toISOString();
  b.updatedAt = at;
  const why = flMsg('ui.bstk.ship_po_why', { p0: e.ts || '', p1: e.customer ? flMsg('ui.bstk.to_who', { p0: e.customer }, ' to ' + e.customer) : '', p2: was ? '"' + was + '"' : flMsg('ui.common.none', null, 'None'), p3: next ? '"' + next + '"' : flMsg('ui.common.none', null, 'None') }, 'Shipment ' + (e.ts || '') + (e.customer ? ' to ' + e.customer : '') + ': PO ' + (was ? '"' + was + '"' : '(none)') + ' → ' + (next ? '"' + next + '"' : '(none)'));
  try { if (window.__pro && typeof window.__pro.setReason === 'function') window.__pro.setReason('batch', b.id, why); } catch (_) {}
  if (typeof _audit === 'function') _audit('update', 'batch', b.id, `${b.uid || 'Batch'}: ${why}`, ['stockLedger']);
  if (typeof saveDB === 'function') saveDB();
  if (typeof _proHook === 'function') _proHook('batch', 'update', b);
  return e;
}
function flShipmentSetPoUI(batchId, entryId) {
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  const e = b && Array.isArray(b.stockLedger) ? b.stockLedger.find(x => x && x.id === entryId) : null;
  if (!_shipPoEditable(e) || typeof showModal !== 'function') return;
  const was = flShipmentPo(e), c = e.coaId ? flBatchCoaById(b, e.coaId) : null;
  const coaNote = c && !c.voidedAt ? `<p style="margin:10px 0 0;font-size:12px;color:var(--text-muted,#64748b);line-height:1.5">${flMsg('ui.bstk.ship_po_coa_note', { p0: esc(String(c.n || '')), p1: c.po ? flMsg('ui.bstk.coa_audit_po', { p0: esc(c.po) }, ' (' + esc(c.po) + ')') : '' }, 'CoA ' + esc(String(c.n || '')) + ' keeps the PO it was issued with' + (c.po ? ' (' + esc(c.po) + ')' : '') + '. To send one with the new PO, issue a new CoA, void the old one, then use Send corrected CoA.')}</p>` : '';
  showModal(was ? flMsg('ui.ship.edit_po', null, 'Edit PO') : flMsg('ui.ship.add_po', null, 'Add PO'),
    `<p style="margin:0 0 10px;font-size:12.5px;color:var(--text-muted,#64748b);line-height:1.5">${flMsg('ui.bstk.ship_po_body', { p0: esc(e.ts || ''), p1: e.customer ? flMsg('ui.bstk.to_who', { p0: esc(e.customer) }, ' to ' + esc(e.customer)) : '' }, 'Shipment of ' + esc(e.ts || '') + (e.customer ? ' to ' + esc(e.customer) : '') + '. The date, quantity and certificate stay as recorded.')}</p>
     <label for="ship-po-edit" style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">${flMsg('ui.cli.col_ref', null, 'PO / reference')}</label>
     <input id="ship-po-edit" type="text" maxlength="200" value="${esc(was)}" placeholder="${flMsg('ui.bstk.ship_po_ph', null, 'e.g. PO 1042, by courier')}" onkeydown="if(event.key==='Enter'&&!event.isComposing){event.preventDefault();submitModal();}" style="width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:14px;box-sizing:border-box" />${coaNote}`,
    () => {
      const v = (document.getElementById('ship-po-edit') || {}).value || '';
      const r = flShipmentSetPo(b.id, e.id, v);
      if (!r) return false;
      if (typeof toast === 'function') toast(flShipmentPo(r) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.ea022ace55", { defaultValue: "PO saved: {{p0}}", p0: flShipmentPo(r) }) : (`PO saved: ${flShipmentPo(r)}`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.f62290a8cc", { defaultValue: "PO removed." }) : ('PO removed.')));
      // From Inventory › Shipments the list redraws; from the batch, its Stock tab.
      if (typeof currentView !== 'undefined' && currentView === 'shipments' && typeof renderShipments === 'function') { renderShipments(); return; }
      _activeBatchTab = 'stock';
      try { if (typeof renderBatchDetail === 'function') renderBatchDetail(b.id); } catch (_) {}
    }, false, null, flMsg('ui.docs.save', null, 'Save'));
  setTimeout(() => { const i = document.getElementById('ship-po-edit'); if (i) { i.focus(); i.select(); } }, 50);
}
// "CoA 2 · 4 Dec · Kim Phung" — a short name for a saved certificate.
function flCoaLabel(c) {
  if (!c) return '';
  return `CoA ${c.n || ''} · ${c.issuedOn || (typeof flLocalDay === 'function' ? flLocalDay(c.issuedAt) : '')}${c.customer ? ' · ' + c.customer : ''}${c.conforms === false || c.untested ? flMsg('ui.bstk.coa_override_suf', null, ' · override') : ''}${c.voidedAt ? flMsg('ui.bstk.coa_void_suf', null, ' · void') : ''}`.replace(/\s+/g, ' ').trim();
}
// prefill (10 Dec, Jun: "yes add both"): the over-draw note opens it ready to balance the books: an increase of the
// amount over-drawn, with a note to edit. Saving is still the person's call.
function openBatchAdjustModal(batchId, prefill) {
  _openBatchMoveModal(batchId, 'adjustment');
  if (!prefill) return;
  setTimeout(() => {
    const q = document.getElementById('bmv-qty'); if (q && prefill.qty != null) q.value = String(prefill.qty);
    if (prefill.dir > 0) { const up = document.querySelector('.stock-mode-seg .asm-toggle[data-v="1"]'); if (up) up.click(); }
    const n = document.getElementById('bmv-note'); if (n && prefill.note) { n.value = prefill.note; n.focus(); n.select(); }
    if (typeof _bmvCheckOver === 'function') _bmvCheckOver();
  }, 0);
}

function _openBatchMoveModal(batchId, kind) {
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  if (!b || typeof showModal !== 'function') return;
  const isShip = kind === 'shipment';
  const s = _batchStockSummary(b);
  const u = esc(b.unit || '');
  const today = flTodayIso();
  const remLine = s.remaining == null ? '' : `<div style="font-size:12px;color:var(--text-muted,#64748b);margin:0 0 12px">${flMsg('ui.bstk.on_hand_now', null, 'On hand now:')} <strong>${_fmtQ(s.remaining)} ${u}</strong></div>`;
  // Shipping the whole lot is the common case: one click fills what is on hand.
  const allBtn = (isShip && s.remaining != null && s.remaining > 0)
    ? `<button type="button" class="btn btn-secondary btn-sm" id="bmv-all" onclick="_bmvUseAll(${+s.remaining})" title="${flMsg('ui.bstk.ship_all_tip', null, 'Ship everything on hand')}">${flMsg('ui.common.all', null, 'All')} (${_fmtQ(s.remaining)} ${u})</button>`
    : '';
  const dirField = isShip ? '' : `
    <div style="margin-bottom:12px">
      <label style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">${flMsg('ui.bstk.direction', null, 'Direction')}</label>
      <input type="hidden" id="bmv-dir" value="-1">
      <span class="asm-toggle-group stock-mode-seg" role="group" aria-label="${flMsg('ui.bstk.direction', null, 'Direction')}">
        <button type="button" class="asm-toggle on" data-v="-1" aria-pressed="true" onclick="flSegPick(this, 'bmv-dir'); _bmvCheckOver()" data-tip="${flMsg('ui.bstk.decrease_tip', null, 'A loss, or a correction down')}">${flMsg('ui.bstk.decrease_btn', null, '− Decrease')}</button>
        <button type="button" class="asm-toggle" data-v="1" aria-pressed="false" onclick="flSegPick(this, 'bmv-dir'); _bmvCheckOver()" data-tip="${flMsg('ui.bstk.increase_tip', null, 'Stock found, or a correction up')}">${flMsg('ui.bstk.increase_btn', null, '+ Increase')}</button>
      </span>
    </div>`;
  // Replacement-lot sim (21 Nov): a batch still In Progress offered "All (200 kg)" with no word that it isn't finished.
  const st = b.status || 'Planned';
  // Samples drawn from this batch already stay back as retains (Jun, 7 Dec): shipping the rest is then no warning.
  // A jar kept under a storage condition is on stability, not a retain (dogfood 17 Dec, round 9: "SAMP-0024, SAMP-0249,
  // SAMP-0250 stays back as a retain", two of them stability jars).
  const _rs = isShip ? flBatchRetainSamples(b.id) : [];
  const _retains = _rs.filter(x => !x.storageCondition).map(x => x.uid || x.name).filter(Boolean);
  const _stabJars = _rs.filter(x => x.storageCondition).map(x => x.uid || x.name).filter(Boolean);
  const qcOpen = isShip ? flBatchShipQcOpen(b) : [];
  const coa = isShip ? flBatchLastCoa(b) : null, noLots = isShip && flBatchNoLots(b);
  const savedCoas = isShip ? (Array.isArray(b.coas) ? b.coas : []).filter(c => c && c.id && !c.voidedAt).slice().sort((x, y) => String(y.issuedAt || '').localeCompare(String(x.issuedAt || ''))) : [];
  const _day = (ts) => (typeof flLocalDay === 'function' ? flLocalDay(ts) : String(ts || '').slice(0, 10));
  const shipFacts = !isShip ? '' : `<div id="bmv-facts" style="margin:0 0 12px;font-size:12.5px;line-height:1.5;color:var(--text-muted,#64748b)">
      <div id="bmv-coa">${savedCoas.length ? `<label for="bmv-coa-pick" style="display:block;font-size:12px;font-weight:600;color:var(--text);margin-bottom:4px">${flMsg('ui.bstk.cert_sent_with', null, 'Certificate sent with it')}</label>
        <select id="bmv-coa-pick" style="width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:13.5px">${savedCoas.map(c => `<option value="${esc(c.id)}"${coa && coa.id === c.id ? ' selected' : ''}>${esc(flCoaLabel(c))}</option>`).join('')}<option value="">${flMsg('ui.common.none', null, 'None')}</option></select>`
        : coa ? flMsg('ui.bstk.coa_issued_with', { p0: esc(_day(coa.at)), p1: coa.customer ? flMsg('ui.bstk.coa_audit_for', { p0: esc(coa.customer) }, ' for ' + esc(coa.customer)) : '', p2: coa.po ? flMsg('ui.bstk.coa_audit_po', { p0: esc(coa.po) }, ' (' + esc(coa.po) + ')') : '' }, 'CoA: issued ' + esc(_day(coa.at)) + (coa.customer ? ' for ' + esc(coa.customer) : '') + (coa.po ? ' (' + esc(coa.po) + ')' : '') + '. Recorded with the shipment.') : flMsg('ui.bstk.coa_none_yet', null, 'No CoA issued for this batch yet. Issue one from <strong>CoA</strong> if the customer needs it.')}</div>
      ${(() => { const t = typeof flBatchExpiredDrawsText === 'function' ? flBatchExpiredDrawsText(b) : ''; return t ? `<div id="bmv-expired" style="margin-top:6px;padding:7px 10px;border-radius:10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);color:var(--dk-amber-fg, #92400e)">${flMsg('ui.bstk.made_expired_lot', { p0: esc(t) }, 'Made with an expired lot: ' + esc(t) + '.')}</div>` : ''; })()}
      ${noLots ? `<div id="bmv-nolots" style="margin-top:6px;padding:7px 10px;border-radius:10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);color:var(--dk-amber-fg, #92400e)">${flMsg('ui.bstk.no_lots_recall', { p0: esc(b.uid || flMsg('ui.bstk.this_batch', null, 'This batch')) }, 'No ingredient lots are recorded for ' + esc(b.uid || 'this batch') + ', so a recall trace stops at the batch.')}</div>` : ''}
    </div>`;
  const qcNote = qcOpen.length
    ? `<div id="bmv-qc" style="margin:0 0 12px;padding:8px 10px;border-radius:10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);color:var(--dk-amber-fg, #92400e);font-size:12.5px;line-height:1.5"><strong>${flMsg('ui.bstk.qc_not_done', { p0: esc(b.uid || flMsg('ui.bstk.this_batch', null, 'This batch')) }, "QC isn't done for " + esc(b.uid || 'this batch') + '.')}</strong>
        <ul style="margin:4px 0 0;padding-left:18px">${qcOpen.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
        <label style="display:flex;align-items:center;gap:7px;margin-top:6px;cursor:pointer"><input type="checkbox" id="bmv-qc-ok" style="width:15px;height:15px;accent-color:var(--primary)" /> ${flMsg('ui.bstk.ship_anyway', null, 'Ship it anyway (recorded with the shipment)')}</label>
        <input id="bmv-qc-reason" type="text" maxlength="200" value="${esc((coa && coa.reason) || '')}" placeholder="${flMsg('ui.bstk.override_ph', null, 'Reason, e.g. Customer accepted under concession C-112')}" aria-label="${flMsg('ui.bstk.qc_open_aria', null, 'Reason for shipping with QC open')}" style="width:100%;height:34px;margin-top:6px;padding:0 10px;border:1px solid var(--dk-amber-line, #fcd34d);border-radius:8px;font-size:13.5px;box-sizing:border-box;background:var(--surface, #fff);color:var(--text)" /></div>`
    : '';
  const earlyNote = (isShip && st !== 'Completed')
    ? `<div id="bmv-early" style="margin:0 0 12px;padding:8px 10px;border-radius:10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);color:var(--dk-amber-fg, #92400e);font-size:12.5px;line-height:1.5"><strong>${flMsg('ui.bstk.not_completed_pre', { p0: esc(st) }, 'This batch is ' + esc(st) + ', not Completed.')}</strong> ${flMsg('ui.bstk.not_completed_tail', null, 'The quantity on hand is its target, not what was made.')}
        <label style="display:flex;align-items:center;gap:7px;margin-top:6px;cursor:pointer"><input type="checkbox" id="bmv-early-ok" style="width:15px;height:15px;accent-color:var(--primary)" /> ${flMsg('ui.bstk.ship_from_anyway', null, 'Ship from it anyway')}</label></div>`
    : '';
  // Who it went to (22a): the Clients list, as on a project's Client field; a new name becomes a client on save.
  const useCombo = isShip && typeof flComboHtml === 'function' && typeof clientSuggestions === 'function';
  const clientField = !isShip ? '' : `
    <div style="margin-bottom:12px">
      <label style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">${flMsg('ui.col.client', null, 'Client')} <span style="font-weight:400;color:var(--text-muted)">${flMsg('ui.cost.modal_optional', null, '(optional)')}</span></label>
      ${useCombo ? flComboHtml('bmv-client', { value: (coa && coa.customer) || '', placeholder: flMsg('ui.bstk.who_received', null, 'Who received it') }) : `<input id="bmv-client" type="text" maxlength="120" value="${esc((coa && coa.customer) || '')}" placeholder="${flMsg('ui.bstk.who_received', null, 'Who received it')}" style="width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:14px;box-sizing:border-box" />`}
      <div id="bmv-client-hint" style="font-size:12px;color:var(--text-muted);margin-top:4px;min-height:1em"></div>
    </div>`;
  const body = `
    ${remLine}
    ${qcNote}
    ${shipFacts}
    ${earlyNote}
    <div style="display:flex;gap:12px;flex-wrap:wrap">
      <div style="margin-bottom:12px">
        <label style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">${flMsg('ui.col.quantity', null, 'Quantity')}</label>
        <div style="display:flex;align-items:center;gap:6px">
          <input id="bmv-qty" type="number" min="0" step="any" placeholder="0" data-onhand="${s.remaining == null ? '' : +s.remaining}" data-unit="${u}" data-retains="${esc(_retains.join(', '))}" data-stab="${esc(_stabJars.join(', '))}" oninput="_bmvCheckOver()" style="width:130px;padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:14px" />
          <span style="font-size:13px;color:var(--text-muted,#64748b)">${u}</span>
          ${allBtn}
        </div>
        <div id="bmv-over" class="fl-yield-over-note" style="display:none"></div>
      </div>
      <div style="margin-bottom:12px">
        <label style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">${flMsg('ui.col.date', null, 'Date')}</label>
        <input id="bmv-date" type="date" value="${today}" style="padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:14px" />
      </div>
    </div>
    ${dirField}
    ${clientField}
    <div>
      <label style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">${isShip ? flMsg('ui.cli.col_ref', null, 'PO / reference') + ' <span style="font-weight:400;color:var(--text-muted)">' + flMsg('ui.cost.modal_optional', null, '(optional)') + '</span>' : flMsg('ui.loc.note_label', null, 'Note') + ' <span style="font-weight:400;color:var(--text-muted)">' + flMsg('ui.bstk.reason_paren', null, '(reason)') + '</span>'}</label>
      <input id="bmv-note" type="text" maxlength="200" value="${esc((isShip && coa && coa.po) || '')}" placeholder="${isShip ? flMsg('ui.bstk.ship_po_ph', null, 'e.g. PO 1042, by courier') : flMsg('ui.bstk.stocktake_ph', null, 'e.g. Stocktake correction')}" style="width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:14px;box-sizing:border-box" />
    </div>`;
  showModal(isShip ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.dialog.modal.639fe03ec7", { defaultValue: "Record shipment" }) : ('Record shipment')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.dialog.modal.f96ac78fd0", { defaultValue: "Adjust stock" }) : ('Adjust stock')), body, () => {
    const qty = parseFloat((document.getElementById('bmv-qty') || {}).value);
    if (!isFinite(qty) || qty <= 0) { typeof flRefuse === 'function' ? flRefuse('Enter a quantity greater than 0.', 'bmv-qty') : toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.58a26b2421", { defaultValue: "Enter a quantity greater than 0." }) : ('Enter a quantity greater than 0.'))); return false; }
    const early = document.getElementById('bmv-early-ok');
    if (early && !early.checked) { typeof flRefuse === 'function' ? flRefuse(flMsg('ui.bstk.early_refuse', null, 'This batch is not Completed. Tick "Ship from it anyway" to record the shipment.'), 'bmv-early-ok') : toast(flMsg('ui.bstk.early_toast', null, 'This batch is not Completed.')); return false; }
    const qcOk = document.getElementById('bmv-qc-ok');
    if (qcOk && !qcOk.checked) { typeof flRefuse === 'function' ? flRefuse(flMsg('ui.bstk.qc_refuse', null, 'QC isn\u2019t done for this batch. Tick "Ship it anyway" to record the shipment.'), 'bmv-qc-ok') : toast(flMsg('ui.bstk.qc_toast', null, 'QC isn\u2019t done for this batch.')); return false; }
    // A reason, as the CoA override asks (Jun, 1 Dec: "Yes, fix both"; an auditor saw that QC was open, not why it shipped).
    const qcWhy = qcOk ? ((document.getElementById('bmv-qc-reason') || {}).value || '').replace(/\s+/g, ' ').trim() : '';
    if (qcOk && !qcWhy) { typeof flRefuse === 'function' ? flRefuse('Give the reason for shipping with QC open.', 'bmv-qc-reason') : toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.fd51a91412", { defaultValue: "Give the reason for shipping with QC open." }) : ('Give the reason for shipping with QC open.'))); return false; }
    const date = (document.getElementById('bmv-date') || {}).value || today;
    const cTyped = isShip ? ((document.getElementById('bmv-client') || {}).value || '').replace(/\s+/g, ' ').trim() : '';
    const cRec = cTyped && typeof clientEntityFor === 'function' ? clientEntityFor(cTyped, 'shipment') : null;
    const who = cTyped ? { customer: cRec ? cRec.name : cTyped, ...(cRec ? { clientId: cRec.id } : {}) } : {};
    const typed = ((document.getElementById('bmv-note') || {}).value || '').trim();
    // Shipped with QC open: the shipment says so, in its note and on the ledger row (the trail keeps both).
    const note = qcOpen.length ? (typed ? typed + ' · ' : '') + flMsg('ui.bstk.shipped_qc_open_note', { p0: qcWhy, p1: qcOpen.join(' ') }, 'Shipped with QC open. Reason: ' + qcWhy + '. Open: ' + qcOpen.join(' ')) : typed;
    const dir = isShip ? -1 : (parseInt((document.getElementById('bmv-dir') || {}).value, 10) || -1);
    // Taking out what's on hand as shown (the All button, or typed): record the exact remainder, not the
    // 3-decimal figure on screen, so nothing is left behind (19 743.445 g shipped of 19 743.4453… g).
    const exactAll = dir < 0 && s.remaining != null && isFinite(s.remaining) && s.remaining > 0 && Math.abs(Math.abs(qty) - s.remaining) <= _BATCH_STOCK_EPS;
    const delta = exactAll ? -s.remaining : dir * Math.abs(qty);
    _batchRecordMovement(batchId, { delta, unit: b.unit || '', kind, note, ts: date, ...who, ...(qcOpen.length ? { qcOpen: qcOpen.slice(), qcReason: qcWhy } : {}), ...(isShip ? { coa: _bmvPickedCoa(b, coa), noLots } : {}) });
    // Earlier shipments typed to this name (before it was a client) join it too (Jun, 7 Dec).
    if (cRec && typeof linkShipmentsToClients === 'function') linkShipmentsToClients(cRec.id);
    if (typeof toast === 'function') toast(isShip ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.445f89f0b8", { defaultValue: "✓ Shipment recorded." }) : ('✓ Shipment recorded.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.8f16f824e7", { defaultValue: "✓ Stock adjusted." }) : ('✓ Stock adjusted.')));
    _activeBatchTab = 'stock';
    if (typeof renderBatchDetail === 'function') renderBatchDetail(batchId);
  }, false, null, isShip ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.dialog.modal.639fe03ec7", { defaultValue: "Record shipment" }) : ('Record shipment')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.dialog.modal.28b0077cf2", { defaultValue: "Apply adjustment" }) : ('Apply adjustment')));
  if (useCombo) {
    const canAdd = typeof _clientsCanWrite !== 'function' || _clientsCanWrite();   // a Technician's new name is kept as typed
    const opts = clientSuggestions().map(s => ({ value: s.name, sub: s.client ? (s.client.kind === 'internal' ? flMsg('ui.cli.kind_internal', null, 'Internal team') : s.client.uid) : canAdd ? flMsg('ui.proj.not_client_yet', null, 'Not a client yet: saving adds it') : flMsg('ui.bstk.not_client', null, 'Not a client yet') }));
    const hint = () => { const out = document.getElementById('bmv-client-hint'); if (out && typeof clientNameHintHtml === 'function') out.innerHTML = clientNameHintHtml((document.getElementById('bmv-client') || {}).value, 'bmv-client'); };
    flComboSet('bmv-client', { options: opts, onInput: hint, onPick: hint, footer: opts.length ? (canAdd ? flMsg('ui.proj.clients_footer', null, 'Your clients. A new name becomes a new client when you save.') : flMsg('ui.bstk.clients_typed', null, 'Your clients. A new name is saved as typed.')) : null });
  }
}

// Samples drawn from a batch that still exist (not trashed, not Discarded): what stays back when all the stock ships.
function flBatchRetainSamples(batchId) {
  return (db.samples || []).filter(x => x && batchId && x.batchId === batchId && !x._trashed && !x.deletedAt && x.status !== 'Discarded');
}
// Under the Batch on a sample's page, once the batch has shipped (dogfooding 7 Dec: SAMP-0014, the retain of a fully
// shipped BATCH-0016, said neither, and a complaint starts from the retain). '' before any shipment or for a discarded
// sample.
function flSampleRetainNoteHtml(s, b) {
  if (!s || !b || s.status === 'Discarded' || typeof _batchStockSummary !== 'function') return '';
  const sum = _batchStockSummary(b);
  if (!(sum.shipped > 0.0005)) return '';
  const unit = sum.unit || b.unit || '';
  const q = `${_fmtQ(sum.shipped)}${unit ? ' ' + esc(typeof flUnitN === 'function' ? flUnitN(+sum.shipped, unit) : unit) : ''}`;
  const to = _bstkShippedTo(b);
  const all = sum.remaining != null && sum.remaining <= 0.0005;
  return `<div class="fl-retain-note" style="font-size:11.5px;color:var(--text-muted);margin-top:3px;line-height:1.45">${all
    ? flMsg('ui.bstk.retain_fully_shipped', { p0: q, p1: to ? flMsg('ui.bstk.to_who', { p0: to }, ' to ' + to) : '' }, 'Retain: the batch has fully shipped (' + q + (to ? ' to ' + to : '') + ')')
    : flMsg('ui.bstk.batch_shipped', { p0: q, p1: to ? flMsg('ui.bstk.to_who', { p0: to }, ' to ' + to) : '' }, 'The batch has shipped ' + q + (to ? ' to ' + to : ''))}</div>`;
}

// Warn (not block) when a shipment or a decrease takes out more than is on
// hand: stock would go below zero. Still allowed, e.g. a shipment logged late.
function _bmvCheckOver() {
  const el = document.getElementById('bmv-qty'), note = document.getElementById('bmv-over');
  if (!el || !note) return;
  const onHand = el.dataset.onhand === '' ? NaN : +el.dataset.onhand;
  const qty = parseFloat(el.value);
  const dirEl = document.getElementById('bmv-dir');
  const out = !dirEl || (parseInt(dirEl.value, 10) || -1) < 0;
  // The on-hand shows 3 decimals; the exact figure may differ in the 4th (14.619 typed of 14.61896…). Within that
  // rounding it is "all", as saving treats it (exactAll, _BATCH_STOCK_EPS): no "more than on hand" (Jun, 11 Dec).
  const over = out && isFinite(onHand) && isFinite(qty) && qty > 0 && qty > onHand + _BATCH_STOCK_EPS;
  const unit = el.dataset.unit ? ' ' + el.dataset.unit : '';
  // Shipping all of it leaves no retain to retest when a complaint comes back (dogfooding 3 Dec: Harbor Home's soft
  // candles, and the whole batch had gone). A note, never a refusal.
  const all = !dirEl && !over && isFinite(onHand) && onHand > 0 && isFinite(qty) && qty >= onHand - _BATCH_STOCK_EPS;
  // A sample already drawn from the batch is that retain: say so plainly instead of warning (Jun, 7 Dec).
  const kept = all ? String(el.dataset.retains || '').trim() : '';
  const onStab = all ? String(el.dataset.stab || '').trim() : '';
  const _many = t => t.includes(',');
  note.textContent = over
    ? flMsg('ui.bstk.more_than_hand', { p0: _fmtQ(Math.max(0, onHand)), p1: unit, p2: _fmtQ(onHand - qty) }, 'More than on hand (' + _fmtQ(Math.max(0, onHand)) + unit + '): stock would go to ' + _fmtQ(onHand - qty) + unit + '.')
    : all ? ((kept ? flMsg('ui.bstk.ships_all_kept', { p0: kept, p1: flMsg(_many(kept) ? 'ui.bstk.stay_retains' : 'ui.bstk.stay_retain', null, _many(kept) ? 'stay back as retains' : 'stays back as a retain') }, 'This ships all of the stock. ' + kept + ' ' + (_many(kept) ? 'stay back as retains' : 'stays back as a retain') + '.') : flMsg('ui.bstk.ships_all_no_retain', null, 'This ships all of it: nothing stays back as a retain if a complaint comes in.'))
      + (onStab ? flMsg(_many(onStab) ? 'ui.bstk.on_stab_many' : 'ui.bstk.on_stab_one', { p0: onStab }, ' ' + onStab + ' ' + (_many(onStab) ? 'stay' : 'stays') + ' on stability.') : '')) : '';
  note.className = (all && kept) ? '' : 'fl-yield-over-note';
  note.style.cssText = (all && kept) ? 'margin-top:6px;font-size:12px;color:var(--text-muted)' : '';
  note.style.display = (over || all) ? '' : 'none';
}

function _bmvUseAll(qty) {
  const el = document.getElementById('bmv-qty');
  if (!el) return;
  el.value = _fmtQ(qty);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  const note = document.getElementById('bmv-note');
  if (note) note.focus();
}

// The certificate the shipment went with: the one picked, None, or (no saved ones) the trail's latest.
function _bmvPickedCoa(b, fallback) {
  const el = document.getElementById('bmv-coa-pick');
  if (!el) return fallback;
  return el.value ? _coaAsLast(flBatchCoaById(b, el.value)) : null;
}
function _batchRecordMovement(batchId, mv) {
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  if (!b) return;
  if (!Array.isArray(b.stockLedger)) b.stockLedger = [];
  b.stockLedger.push({
    id: (typeof uid === 'function') ? uid() : ('mv-' + Date.now()),
    ts: mv.ts || flTodayIso(),
    at: new Date().toISOString(),   // when it was recorded: orders it among the day's samples and sub-batches (11 Dec)
    delta: mv.delta, unit: mv.unit || (b.unit || ''), kind: mv.kind, note: mv.note || '',
    ...(mv.kind === 'move' ? { from: mv.from || '', to: mv.to || '' } : {}),
    ...(mv.kind === 'rework' && mv.afterTestId ? { afterTestId: mv.afterTestId } : {}),   // the failed report it answered (L4)
    ...(mv.kind === 'return' && mv.sampleId ? { sampleId: mv.sampleId, sampleQty: mv.sampleQty, sampleUnit: mv.sampleUnit || '' } : {}),   // a sample piece put back (29i), as counted on the sample
    ...(Array.isArray(mv.qcOpen) && mv.qcOpen.length ? { qcOpen: mv.qcOpen, ...(mv.qcReason ? { qcReason: mv.qcReason } : {}) } : {}),   // shipped with QC open (29 Nov), and why (1 Dec)
    ...(mv.kind === 'shipment' && mv.customer ? { customer: mv.customer, ...(mv.clientId ? { clientId: mv.clientId } : {}) } : {}),   // who received it (22a)
    // The CoA it went with, or none; and no lots recorded (2 Dec).
    ...(mv.kind === 'shipment' && mv.coa && mv.coa.id ? { coaId: mv.coa.id } : {}),   // the saved certificate (27s)
    ...(mv.kind === 'shipment' ? { coaAt: (mv.coa && mv.coa.at) || null, ...(mv.coa && mv.coa.customer ? { coaCustomer: mv.coa.customer } : {}), ...(mv.coa && mv.coa.po ? { coaPo: mv.coa.po } : {}), ...(mv.noLots ? { noLots: true } : {}) } : {}),
  });
  // The trail says what moved (complaint sim: History read "Stock ledger" for a 40 kg shipment to a customer).
  const _q = `${+Math.abs(parseFloat(mv.delta) || 0).toFixed(4)} ${mv.unit || b.unit || ''}`.trim();
  const _ns = mv.note ? flMsg('ui.bstk.note_suffix', { p0: mv.note }, ' · ' + mv.note) : '';
  const _why = mv.kind === 'shipment' ? flMsg('ui.bstk.why_shipment', { p0: _q, p1: mv.customer ? flMsg('ui.bstk.to_who', { p0: mv.customer }, ' to ' + mv.customer) : '', p2: _ns }, 'Shipment: ' + _q + (mv.customer ? ' to ' + mv.customer : '') + (mv.note ? ' · ' + mv.note : ''))
    : mv.kind === 'move' ? flMsg('ui.bstk.why_moved', { p0: mv.from || '—', p1: mv.to || '—', p2: _ns }, 'Moved ' + (mv.from || '—') + ' → ' + (mv.to || '—') + (mv.note ? ' · ' + mv.note : ''))
    : mv.kind === 'rework' ? flMsg('ui.bstk.why_rework', { p0: mv.afterTestId ? flMsg('ui.test.rework_addition', null, 'Rework addition') : flMsg('ui.bstk.mv_batch_adj', null, 'Batch adjustment'), p1: _q, p2: _ns }, (mv.afterTestId ? 'Rework addition' : 'Batch adjustment') + ': +' + _q + (mv.note ? ' · ' + mv.note : ''))
    : mv.kind === 'return' ? flMsg('ui.bstk.why_return', { p0: mv.sampleUid || flMsg('ui.stk.a_sample', null, 'a sample'), p1: mv.sampleQty != null ? `${mv.sampleQty} ${mv.sampleUnit || ''}`.trim() : _q, p2: _ns }, 'Returned to stock from ' + (mv.sampleUid || 'a sample') + ': +' + (mv.sampleQty != null ? `${mv.sampleQty} ${mv.sampleUnit || ''}`.trim() : _q) + (mv.note ? ' · ' + mv.note : ''))
    : flMsg('ui.bstk.why_stock_adj', { p0: (parseFloat(mv.delta) || 0) < 0 ? '−' : '+', p1: _q, p2: _ns }, 'Stock adjusted: ' + ((parseFloat(mv.delta) || 0) < 0 ? '−' : '+') + _q + (mv.note ? ' · ' + mv.note : ''));
  try { if (window.__pro && typeof window.__pro.setReason === 'function') window.__pro.setReason('batch', b.id, _why); } catch (_) {}
  if (typeof _audit === 'function') _audit('update', 'batch', b.id, `${b.uid || flMsg('ui.col.batch', null, 'Batch')}: ${_why}`);
  if (typeof saveDB === 'function') saveDB();
  if (typeof _proHook === 'function') _proHook('batch', 'update', b);   // sync: embedded on the batch record
}

function deleteBatchMovement(batchId, movId) {
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  if (!b || !Array.isArray(b.stockLedger)) return;
  const doDelete = () => {
    b.stockLedger = b.stockLedger.filter(e => e.id !== movId);
    if (typeof saveDB === 'function') saveDB();
    if (typeof _proHook === 'function') _proHook('batch', 'update', b);
    _activeBatchTab = 'stock';
    if (typeof renderBatchDetail === 'function') renderBatchDetail(batchId);
  };
  if (typeof confirmDataAction === 'function') {
    confirmDataAction({ title: flMsg('ui.bstk.delete_mv_title', null, 'Delete this stock movement?'), message: flMsg('ui.bak.delete_msg', null, "This can't be undone."), confirmLabel: flMsg('ui.bak.delete_permanently', null, 'Delete permanently'), danger: true, onConfirm: doDelete });
  } else { doDelete(); }
}

// Tab switch on the batch detail. An unknown name (old state) falls back to Overview.
const BATCH_DETAIL_TABS = ['overview', 'composition', 'steps', 'params', 'stock', 'documents', 'history'];
function batchTabClick(tab) {
  _activeBatchTab = BATCH_DETAIL_TABS.includes(tab) ? tab : 'overview';
  document.querySelectorAll('#batch-tabs .tab').forEach(el => el.classList.toggle('active', el.dataset.tab === _activeBatchTab));
  BATCH_DETAIL_TABS.forEach(t => {
    const el = document.getElementById('tab-batch-' + t);
    if (el) el.style.display = t === _activeBatchTab ? '' : 'none';
  });
  if (typeof flRecordTabOpened === 'function') flRecordTabOpened('tab-batch-' + _activeBatchTab);
  if (typeof flRecordPageRedrawn === 'function') setTimeout(flRecordPageRedrawn, 0);
}

// Open a batch straight to its Stock tab (from the formula Stock lots table).
// Pre-seed the tab + last-id so renderBatchDetail's "different batch → Overview"
// reset doesn't override the requested tab.
function _openBatchStock(id) {
  _activeBatchTab = 'stock';
  if (typeof _lastBatchDetailId !== 'undefined') _lastBatchDetailId = id;
  if (typeof navigate === 'function') navigate('batch-detail', id);
}

// ============================================================
// FORMULA STOCK — the produced-stock view: a formula's stock aggregated across all
// its batches (each batch = a lot). The output-side mirror of the ingredient
// Inventory tab (many lots of one material) and the middle level of the hierarchy
//   Finished-Goods roll-up → Formula "Stock" → Batch "Stock" tab.
// Read-only aggregation over _invProductRows (totals) + _batchStockSummary (rows).
// ============================================================
// kg of an INGREDIENT quantity (its own density for volume units). Ingredient-side
// mirror of quantityToKg, which takes a formula. Null for count/undensitied units.
function _ingQtyKg(qty, unit, ing) {
  const q = Math.abs(parseFloat(qty));
  if (!isFinite(q) || q <= 0) return null;
  const u = unit || '';
  if (typeof isMassUnit === 'function' && isMassUnit(u)) { const f = (typeof massToKg === 'function') ? massToKg(u) : null; return f != null ? q * f : null; }
  if (typeof isVolUnit === 'function' && isVolUnit(u)) {
    const L = (typeof volToL === 'function') ? volToL(u) : null; if (L == null) return null;
    const dens = (typeof _densityToKgPerL === 'function') ? _densityToKgPerL(ing && ing.density, ing && ing.densityUnit) : null;
    if (dens == null || !isFinite(dens)) return null;
    return q * L * dens;
  }
  // Wicks counted in pieces, by the ingredient's weight per piece (2 Dec).
  if (typeof flIsPieceUnit === 'function' && flIsPieceUnit(u)) { const pk = flPieceMassKg(ing && ing.unitMass); return pk != null ? q * pk : null; }
  return null;
}

// Cost of drawing `qty` (in `qtyUnit`) of an ingredient from a specific LOT, at the
// lot's unitCost, in displayCcy. Same-unit is a direct multiply; otherwise a kg
// basis via the ingredient's density. Null when the lot has no price / can't convert.
function _drawCostAtLot(lot, qty, qtyUnit, ing, displayCcy) {
  if (typeof flCostHidden === 'function' && flCostHidden()) return null;   // 0267
  const uc = lot ? parseFloat(lot.unitCost) : NaN;
  const absQ = Math.abs(parseFloat(qty));
  if (!lot || !isFinite(uc) || !isFinite(absQ)) return null;
  let v = null;
  if ((lot.unit || '') === qtyUnit) v = absQ * uc;
  else { const qKg = _ingQtyKg(absQ, qtyUnit, ing), kgPerLotUnit = _ingQtyKg(1, lot.unit || '', ing); if (qKg != null && kgPerLotUnit != null && kgPerLotUnit > 0) v = qKg * (uc / kgPerLotUnit); }
  if (v == null) return null;
  const from = lot.unitCostCcy || 'USD';
  return (from === displayCcy || typeof convertCurrencySync !== 'function') ? v : convertCurrencySync(v, from, displayCcy);
}
// Cost of the same draw at the ingredient's LIST price (fallback when unlotted).
function _drawCostAtList(ing, qty, qtyUnit, displayCcy) {
  if (!ing || !ing.cost) return null;
  const absQ = Math.abs(parseFloat(qty)); if (!isFinite(absQ)) return null;
  const perKgOwn = (typeof costPerKgInOwnCurrency === 'function') ? costPerKgInOwnCurrency(ing.cost, ing.density, ing.densityUnit, ing.unitMass) : null;
  const qKg = _ingQtyKg(absQ, qtyUnit, ing);
  let v = null;
  if (perKgOwn != null && qKg != null) v = qKg * perKgOwn;
  else if (ing.cost.value != null && (ing.cost.unit || 'kg') === qtyUnit) v = absQ * parseFloat(ing.cost.value);
  if (v == null) return null;
  const from = ing.cost.currency || 'USD';
  return (from === displayCcy || typeof convertCurrencySync !== 'function') ? v : convertCurrencySync(v, from, displayCcy);
}

// ACTUAL COGS (Slice 3b): value what the batch actually consumed, from its
// stock-movement ledger (reason 'batch'), at the specific lots it drew (via
// _drawCostAtLot), falling back to the ingredient's list cost (_drawCostAtList) when
// a draw isn't lot-linked or the lot has no price. Blended so it's as-actual-as the
// data allows; `hasLotCost` says whether any real lot price fed in (i.e. it beats a
// pure recipe estimate). Returns null when the batch has no recorded consumption →
// caller uses the recipe estimate. Signs follow the ledger, so a refund/reverse
// (positive delta) nets back out.
function _batchActualCOGS(b, displayCcy) {
  const ccy = displayCcy || ((typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD');
  const moves = (typeof db !== 'undefined' && Array.isArray(db.stockMovements)) ? db.stockMovements.filter(m => m.batchId === b.id) : [];
  if (!moves.length) return null;
  let cogs = 0, lotCost = 0, hasLotCost = false, anyValued = false, anyUnvalued = false;
  moves.forEach(m => {
    const consumed = -parseFloat(m.delta);              // + consumed, − refunded
    if (!isFinite(consumed) || consumed === 0) return;
    const sign = consumed < 0 ? -1 : 1, absQ = Math.abs(consumed);
    const ing = (db.ingredients || []).find(i => i.id === m.ingredientId);
    const mUnit = m.unit || (ing && ing.stockUnit) || '';
    let val = null, fromLot = false;                    // cost of |consumed| in display ccy
    if (m.lotId) {
      val = _drawCostAtLot((db.lots || []).find(l => l.id === m.lotId), absQ, mUnit, ing, ccy);
      if (val != null) { hasLotCost = true; fromLot = true; }
    }
    if (val == null) val = _drawCostAtList(ing, absQ, mUnit, ccy);
    if (val != null && isFinite(val)) { cogs += sign * val; if (fromLot) lotCost += sign * val; anyValued = true; } else anyUnvalued = true;
  });
  if (!anyValued) return null;
  return { cogs: +cogs.toFixed(2), lotCost: +lotCost.toFixed(2), hasLotCost, complete: !anyUnvalued, movements: moves.length };
}

// Value / COGS of a batch as a finished-goods lot. Prefers ACTUAL consumed-lot COGS
// (Slice 3b) when the batch drew priced lots; otherwise the recipe estimate (Slice
// 3): formula cost-per-kg × the batch quantity in kg — the SAME path the FG roll-up
// value and the batch "Cost" field use, so recipe-basis values tie out everywhere.
// producedValue = COGS of the whole batch; remainingValue = what's still on the
// shelf; unitCost = COGS per unit; basis = 'actual' | 'recipe'.
function _batchStockValue(b, summary) {
  const f = (typeof flBatchFormula === 'function') ? flBatchFormula(b)
    : (db.formulations || []).find(x => x.id === b.formulationId);
  const ccy = (typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD';
  const out = { ccy, perKg: null, producedValue: null, remainingValue: null, unitCost: null, basis: 'recipe', complete: true };
  const frac = (summary.produced != null && isFinite(summary.produced) && summary.produced > 0 && summary.remaining != null)
    ? Math.max(0, summary.remaining) / summary.produced : null;

  // Actual COGS first — it beats the recipe estimate when real lot prices fed in.
  const actual = _batchActualCOGS(b, ccy);
  // A derived batch: the parent's cost per kg for what it drew, plus anything it drew from lots itself (29 Nov).
  const der = (b && (b.parentBatchId || (Array.isArray(b.sourceBlend) && b.sourceBlend.length)) && typeof flDerivedBatchCost === 'function') ? flDerivedBatchCost(b, ccy) : null;
  if (der && der.total != null) {
    const own = (actual && actual.cogs != null && actual.hasLotCost) ? actual.cogs : 0;
    out.basis = 'parent'; out.parentUid = der.parent.uid || ''; out.perKg = der.perKg;
    out.producedValue = +(der.total + own).toFixed(2);
    out.remainingValue = frac != null ? +(out.producedValue * frac).toFixed(2) : null;
    out.unitCost = (summary.produced > 0) ? out.producedValue / summary.produced : null;
    return out;
  }
  if (actual && actual.cogs != null && actual.hasLotCost) {
    out.basis = 'actual';
    out.complete = actual.complete;
    out.producedValue = actual.cogs;
    out.remainingValue = frac != null ? +(actual.cogs * frac).toFixed(2) : null;
    out.unitCost = (summary.produced > 0) ? actual.cogs / summary.produced : null;
    return out;
  }

  // Recipe estimate fallback.
  if (!f) return out;
  // One cost per formula per draw: every batch of a formula used to recompute it.
  const cost = (typeof computeFormulationCost !== 'function') ? null
    : (typeof flPassMemo === 'function') ? flPassMemo('fcost:' + f.id + ':' + ccy, () => computeFormulationCost(f, ccy))
    : computeFormulationCost(f, ccy);
  const perKg = (cost && cost.perKg != null && isFinite(cost.perKg)) ? cost.perKg : null;
  if (perKg == null) return out;
  out.perKg = perKg;
  const umk = (typeof _batchUnitMassKg === 'function') ? _batchUnitMassKg(b) : null;
  // What went in is the target, whatever came out: 2 kg of dough that baked to 1.76 kg still cost 2 kg (round 14), as
  // the batch's Cost field says.
  const _tq = parseFloat(b.targetQuantity), madeFrom = summary.isActual && _tq > 0 ? _tq : summary.produced;
  const prodKg = (typeof quantityToKg === 'function') ? quantityToKg(madeFrom, b.unit, f, umk) : null;
  // Parts counted per piece (a wick per candle) on top of the per-kg cost, as the batch Cost field adds them (3 Dec:
  // BATCH-0214's Stock tab said $38 produced while its Cost read $40.93).
  const _isCount = umk != null && !(typeof MASS_TO_KG !== 'undefined' && b.unit in MASS_TO_KG) && !(typeof VOL_TO_L !== 'undefined' && b.unit in VOL_TO_L);
  const counted = (kg, qty) => (cost.countedPerPiece > 0 && kg > 0 && typeof flProductUnits === 'function')
    ? cost.countedPerPiece * (flProductUnits(f, kg, _isCount ? qty : null) || 0) : 0;
  if (prodKg != null && isFinite(prodKg)) out.producedValue = +(perKg * prodKg + counted(prodKg, madeFrom)).toFixed(2);
  if (out.producedValue != null && frac != null) out.remainingValue = +(out.producedValue * frac).toFixed(2);
  if (out.producedValue != null && summary.produced && isFinite(summary.produced) && summary.produced > 0) {
    out.unitCost = out.producedValue / summary.produced;
  }
  return out;
}

// Lots sort state, per formula: { col: 'batch'|'prepared'|'produced'|'remaining'|'value'|'bestby'|'status', dir: 1|-1 }.
const _fstkSort = {};

function formulaStockTabHtml(f) {
  if (typeof hasFeature === 'function' && !hasFeature('inventory')) {
    return `<div class="card"><div class="card-body" style="text-align:center;padding:28px 24px">
      <div style="font-size:26px;line-height:1"><span class="fl-pro" aria-hidden="true"></span></div>
      <div style="margin-top:10px;font-weight:700;font-size:16px;color:var(--dk-blue-fg, #2563eb)">${flMsg('ui.bstk.pro_title', null, 'Stock is a Pro feature')}</div>
      <div style="margin:10px auto 16px;max-width:400px;font-size:13px;color:var(--text-muted,#64748b);line-height:1.55">${flMsg('ui.bstk.pro_stock_desc', null, "See this formula's stock across its batches: on hand, what's left in each lot, best-by, and value.")}</div>
      <button class="btn btn-primary" onclick="proUpsell('inventory')">${flMsg('ui.bstk.pro_upsell', null, "✦ What's in Pro?")}</button>
    </div></div>`;
  }

  // Aggregate row for this formula from the shared roll-up (dominant-mass unit,
  // value, nearest expiry — the same numbers Finished Goods shows).
  const agg = (typeof _invProductRows === 'function') ? _invProductRows().find(r => r.id === f.id) : null;
  const nBatches = (db.batches || []).filter(b => b && !b._trashed && !b.deletedAt && b.formulationId === f.id && (function () { const s = _batchStockSummary(b); return s.produced != null && isFinite(s.produced); })()).length;

  if (!nBatches) {
    return `<div class="card"><div class="card-body" style="text-align:center;padding:32px 24px;color:var(--text-muted,#64748b)">
      ${flMsg('ui.bstk.no_produced_stock', null, 'No produced stock yet. Produce a <strong>batch</strong> of this formula and it shows up here as a lot.')}
    </div></div>`;
  }

  const onHand = agg ? agg.onHand : null;
  const onHandStr = (onHand == null) ? '—' : (typeof _invOnHandInner === 'function'
    ? _invOnHandInner({ id: 'fstk-' + f.id, onHand, stockUnit: agg ? agg.stockUnit : '', tracked: true })
    : `${_fmtQ(onHand)} ${esc(agg ? agg.stockUnit : '')}`);
  const valueStr = (agg && agg.value != null && typeof _invMoney === 'function') ? _invMoney(agg.value, agg.valueCcy) : '—';
  const expStr = (agg && agg.nearestExpiry) ? (typeof shelfLifeBadgeHtml === 'function' ? shelfLifeBadgeHtml(agg.nearestExpiry) : esc(agg.nearestExpiry)) : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
  const kpi = (label, val, title, cls) => `<div${cls ? ` class="${cls}"` : ''}${title ? ` title="${esc(title)}"` : ''}><div style="font-size:10px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted,#94a3b8)">${label}</div><div style="font-size:20px;font-weight:700;line-height:1.15;margin-top:3px">${val}</div></div>`;

  return `
    <div class="card" style="margin-bottom:16px"><div class="card-body">
      <div style="display:flex;gap:32px;flex-wrap:wrap;align-items:flex-end">
        ${kpi(flMsg('ui.stk.on_hand', null, 'On hand'), onHandStr + (agg && typeof _invHeldHtml === 'function' ? _invHeldHtml(agg) : ''))}
        ${kpi(flMsg('ui.col.batches', null, 'Batches'), nBatches)}
        ${kpi(flMsg('ui.col.value', null, 'Value'), valueStr, flMsg('ui.bstk.fstk_value_tip', null, 'Remaining stock valued at the recipe cost per kg'), 'fl-cost')}
        ${kpi(flMsg('ui.bstk.fstk_nearest_expiry', null, 'Nearest expiry'), expStr)}
      </div>
    </div></div>

    <div class="card"><div class="card-body">
      <h2 style="margin:0 0 4px;font-size:15px">${flMsg('ui.bstk.fstk_lots_title', null, 'Lots')} <span style="color:var(--text-muted,#64748b);font-weight:400">(${nBatches})</span></h2>
      <div style="font-size:12px;color:var(--text-muted,#64748b);margin-bottom:10px">${flMsg('ui.bstk.fstk_lots_desc', null, 'Each batch is a finished-goods lot. Open one to record shipments or adjust its stock.')}</div>
      <div id="fstk-lots-${f.id}">${formulaStockLotsHtml(f)}</div>
    </div></div>`;
}

// The sortable Lots table, rendered on its own so a sort re-renders just this block.
function formulaStockLotsHtml(f) {
  const data = (db.batches || []).filter(b => b && !b._trashed && !b.deletedAt && b.formulationId === f.id)
    .map(b => {
      const s = _batchStockSummary(b);
      const umk = (typeof _batchUnitMassKg === 'function') ? _batchUnitMassKg(b) : null;
      return {
        b, s,
        val: _batchStockValue(b, s),
        prodKg: (typeof quantityToKg === 'function') ? quantityToKg(s.produced, b.unit, f, umk) : null,
        remKg: (typeof quantityToKg === 'function') ? quantityToKg(s.remaining, b.unit, f, umk) : null,
        bestByMs: s.bestBy ? Date.parse(s.bestBy) : null,
        prepMs: Date.parse(b.preparedDate) || 0,
      };
    })
    .filter(x => x.s.produced != null && isFinite(x.s.produced));

  const sort = _fstkSort[f.id] || { col: 'prepared', dir: -1 };
  const numOr = v => (v == null || !isFinite(v)) ? -Infinity : v;
  const cmp = (a, c) => {
    let r = 0;
    switch (sort.col) {
      case 'batch': r = String(a.b.uid || '').localeCompare(String(c.b.uid || '')); break;
      case 'produced': r = numOr(a.prodKg != null ? a.prodKg : a.s.produced) - numOr(c.prodKg != null ? c.prodKg : c.s.produced); break;
      case 'remaining': r = numOr(a.remKg != null ? a.remKg : a.s.remaining) - numOr(c.remKg != null ? c.remKg : c.s.remaining); break;
      case 'value': r = numOr(a.val.remainingValue) - numOr(c.val.remainingValue); break;
      case 'bestby': r = numOr(a.bestByMs) - numOr(c.bestByMs); break;
      case 'status': r = String(a.b.status || '').localeCompare(String(c.b.status || '')); break;
      case 'location': r = String(a.b.location || '').localeCompare(String(c.b.location || '')); break;
      default: r = a.prepMs - c.prepMs;
    }
    if (r === 0) r = a.prepMs - c.prepMs;
    return r * sort.dir;
  };
  data.sort(cmp);

  const arrow = col => sort.col === col && typeof sortIndicatorHtml === 'function' ? sortIndicatorHtml(sort.dir > 0 ? 'asc' : 'desc') : '';
  const th = (col, label, align) => `<th style="padding:6px 10px;${align ? 'text-align:' + align + ';' : ''}cursor:pointer;user-select:none;white-space:nowrap" onclick="_fstkSortClick('${f.id}','${col}')" title="${flMsg('ui.bstk.sort_by', { p0: label.toLowerCase() }, 'Sort by ' + label.toLowerCase())}">${label}${arrow(col)}</th>`;

  const rows = data.map(({ b, s, val }) => {
    const rem = (s.remaining == null) ? '<span style="color:var(--dk-dim, #cbd5e1)">—</span>' : (typeof _invQtyScaled === 'function' ? _invQtyScaled(s.remaining, b.unit || '') : `${_fmtQ(s.remaining)} ${esc(b.unit || '')}`);
    const prod = (typeof _invQtyScaled === 'function' ? _invQtyScaled(s.produced, b.unit || '') : `${_fmtQ(s.produced)} ${esc(b.unit || '')}`);
    const best = s.bestBy ? (typeof shelfLifeBadgeHtml === 'function' ? shelfLifeBadgeHtml(s.bestBy) : esc(s.bestBy)) + batchBestByTagHtml(b, f) : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
    const status = (typeof batchStatusBadge === 'function') ? batchStatusBadge(b.status) : esc(b.status || '');
    const valTitle = (val.basis === 'actual' ? flMsg('ui.bstk.fstk_actual_cogs', null, 'Actual consumed-lot COGS') : val.basis === 'parent' ? flMsg('ui.bstk.fstk_parent_cogs', { p0: val.parentUid || flMsg('ui.cost.the_parent_batch', null, 'the parent batch') }, 'COGS from ' + (val.parentUid || 'the parent batch')) : flMsg('ui.bstk.fstk_recipe_cogs', null, 'Recipe-estimated COGS'))
      + (val.producedValue != null ? flMsg('ui.bstk.fstk_batch_total', { p0: _invMoney(val.producedValue, val.ccy).replace(/<[^>]+>/g, '') }, ' · batch total ' + _invMoney(val.producedValue, val.ccy).replace(/<[^>]+>/g, '')) : '')
      + (val.basis === 'actual' && !val.complete ? flMsg('ui.bstk.some_list_cost', null, '(some draws at list cost)') : '');
    const actMark = (val.remainingValue != null && val.basis === 'actual') ? ` <span style="color:var(--dk-green-fg, #15803d);font-size:10px" title="${flMsg('ui.bstk.fstk_actual_cost_tip', null, 'Actual consumed-lot cost')}">●</span>` : '';
    const valStr = (val.remainingValue != null && typeof _invMoney === 'function')
      ? `<span title="${esc(valTitle)}">${_invMoney(val.remainingValue, val.ccy)}${actMark}</span>`
      : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
    const out = s.remaining != null && s.remaining <= 0;
    return `<tr style="${out ? 'opacity:.6' : ''}">
      <td style="padding:7px 10px;white-space:nowrap"><a style="color:var(--primary);cursor:pointer;font-family:monospace;font-size:12px" onclick="_openBatchStock('${b.id}')" title="${flMsg('ui.bstk.fstk_open_stock', null, "Open this batch's Stock tab")}">${esc(b.uid || '—')}</a></td>
      <td style="padding:7px 10px;white-space:nowrap">${b.preparedDate ? esc(b.preparedDate) : '—'}</td>
      <td style="padding:7px 10px;text-align:right;font-variant-numeric:tabular-nums">${prod}</td>
      <td style="padding:7px 10px;text-align:right;font-variant-numeric:tabular-nums;font-weight:600">${rem}</td>
      <td class="fl-cost" style="padding:7px 10px;text-align:right;font-variant-numeric:tabular-nums">${valStr}</td>
      <td style="padding:7px 10px;white-space:nowrap">${best}${s.expiredLeft ? ` <button class="btn btn-danger btn-sm btn-mini" style="padding:1px 7px;font-size:11px;margin-left:4px" onclick="event.stopPropagation();openBatchWriteOffModal('${b.id}')" title="${flMsg('ui.bstk.fstk_writeoff_tip', null, "Write off what's left of this expired batch")}">${flMsg('ui.stk.writeoff_btn', null, 'Write off')}</button>` : ''}</td>
      <td style="padding:7px 10px;white-space:nowrap">${status}${flBatchHoldTagHtml(b)}</td>
      <td style="padding:7px 10px;font-size:12px">${b.location ? esc(b.location) : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'}</td>
    </tr>`;
  }).join('');

  return `<div class="table-wrap">
    <table class="fstk-lots-table" style="width:100%;border-collapse:collapse;font-size:13px">
      <thead><tr style="color:var(--text-muted,#64748b);font-size:10.5px;text-transform:uppercase;letter-spacing:.04em;text-align:left">
        ${th('batch', flMsg('ui.col.batch', null, 'Batch'))}${th('prepared', flMsg('ui.col.prepared', null, 'Prepared'))}${th('produced', flMsg('ui.rpt.col_produced', null, 'Produced'), 'right')}${th('remaining', flMsg('ui.rpt.col_remaining', null, 'Remaining'), 'right')}${th('value', flMsg('ui.col.value', null, 'Value'), 'right').replace('<th ', '<th class="fl-cost" ')}${th('bestby', flMsg('ui.col.best_by', null, 'Best by'))}${th('status', flMsg('ui.col.status', null, 'Status'))}${th('location', flMsg('ui.col.location', null, 'Location'))}
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

function _fstkSortClick(fid, col) {
  const cur = _fstkSort[fid] || { col: 'prepared', dir: -1 };
  if (cur.col === col) cur.dir = -cur.dir;
  else { cur.col = col; cur.dir = (col === 'batch' || col === 'status') ? 1 : -1; }
  _fstkSort[fid] = cur;
  const cont = document.getElementById('fstk-lots-' + fid);
  const f = (typeof getFormulation === 'function') ? getFormulation(fid) : (db.formulations || []).find(x => x.id === fid);
  if (cont && f) cont.innerHTML = formulaStockLotsHtml(f);
}


// ============================================================
// MOVE (relocate finished stock). A location change is an operations action —
// it shouldn't need the full batch edit form, and it should leave a trace. The
// modal sets batch.location and appends a `move` ledger entry (delta: null, so
// stock math ignores it) carrying from → to, which the Stock-movements table
// and the recall report show. Multi-batch mode backs the Finished Goods bulk
// "Move selected…" (every batch with stock remaining for the chosen products).
// ============================================================
function _batchKnownLocations() {
  const set = new Set();
  (db.batches || []).forEach(b => { if (b && b.location && !b._trashed) set.add(String(b.location).trim()); });
  (db.lots || []).forEach(l => { if (l && l.location && !l._trashed) set.add(String(l.location).trim()); });
  return [...set].filter(Boolean).sort((a, b) => a.localeCompare(b));
}
function openBatchMoveLocationModal(batchIds) {
  const ids = Array.isArray(batchIds) ? batchIds : [batchIds];
  const batches = ids.map(id => (typeof getBatch === 'function') ? getBatch(id) : (db.batches || []).find(x => x.id === id)).filter(Boolean);
  if (!batches.length || typeof showModal !== 'function') return;
  const multi = batches.length > 1;
  // 42a: a batch with nothing left isn't anywhere any more; Locations leaves it out, so a move would vanish.
  if (!multi) {
    let s0 = null; try { s0 = _batchStockSummary(batches[0]); } catch (_) {}
    if (s0 && s0.holds && s0.remaining === 0) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.24860213e1", { defaultValue: "{{p0}} has nothing left to move.", p0: batches[0].uid || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.fe3b34cea4", { defaultValue: "This batch" }) : ('This batch')) }) : (`${batches[0].uid || 'This batch'} has nothing left to move.`))); return; }
  }
  const cur = multi ? null : (batches[0].location || '');
  const locs = _batchKnownLocations();
  const today = flTodayIso();
  const list = multi
    ? `<div style="max-height:150px;overflow:auto;border:1px solid var(--border);border-radius:6px;padding:6px 10px;margin-bottom:12px;font-size:12px;line-height:1.6">${batches.map(b => `<div><strong>${esc(b.uid || b.id)}</strong> <span style="color:var(--text-muted,#64748b)">${esc(((db.formulations || []).find(f => f.id === b.formulationId) || {}).name || '')} ${flMsg('ui.bstk.loc_now', { p0: esc(b.location || '—') }, ' · now ' + esc(b.location || '—'))}</span></div>`).join('')}</div>`
    : `<div style="font-size:12px;color:var(--text-muted,#64748b);margin:0 0 12px">${flMsg('ui.bstk.loc_now_at', null, 'Now at:')} <strong>${cur ? esc(cur) : '—'}</strong></div>`;
  showModal(multi ? flMsg('ui.bstk.move_batches', { p0: batches.length }, 'Move ' + batches.length + ' batches') : flMsg('ui.bstk.move_batch', { p0: esc(batches[0].uid || flMsg('ui.stk.a_batch', null, 'a batch')) }, 'Move ' + esc(batches[0].uid || 'batch')), `
    ${list}
    <div style="margin-bottom:12px">
      <label style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">${flMsg('ui.bstk.new_location', null, 'New location')}</label>
      <input id="bmv-loc" list="bmv-loc-list" value="" placeholder="${flMsg('ui.bstk.loc_ph', null, 'e.g. Warehouse A · Shelf 3')}" style="width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:14px" />
      <datalist id="bmv-loc-list">${locs.map(l => `<option value="${esc(l)}"></option>`).join('')}</datalist>
      <div style="font-size:11px;color:var(--text-muted,#64748b);margin-top:4px">${flMsg('ui.bstk.loc_suggest', null, 'Existing locations are suggested so spellings stay consistent for grouping and filters.')}</div>
    </div>
    <div style="display:flex;gap:12px;flex-wrap:wrap">
      <div style="margin-bottom:12px">
        <label style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">${flMsg('ui.col.date', null, 'Date')}</label>
        <input id="bmv-loc-date" type="date" value="${today}" style="padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:14px" />
      </div>
      <div style="flex:1;min-width:200px;margin-bottom:12px">
        <label style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">${flMsg('ui.loc.note_label', null, 'Note')} <span style="font-weight:400;color:var(--text-muted,#64748b)">${flMsg('ui.cost.modal_optional', null, '(optional)')}</span></label>
        <input id="bmv-loc-note" placeholder="${flMsg('ui.loc.note_placeholder', null, 'Reason, transfer ref…')}" style="width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:10px;font-size:14px" />
      </div>
    </div>`, () => {
    const to = String((document.getElementById('bmv-loc') || {}).value || '').replace(/\s+/g, ' ').trim();
    if (!to) { typeof flRefuse === 'function' ? flRefuse('Enter the new location.', 'bmv-loc') : toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.32cfa54a4e", { defaultValue: "Enter the new location." }) : ('Enter the new location.'))); return false; }
    const date = (document.getElementById('bmv-loc-date') || {}).value || today;
    const note = String((document.getElementById('bmv-loc-note') || {}).value || '').trim();
    let moved = 0;
    batches.forEach(b => {
      const from = (b.location || '').trim();
      if (from === to) return;
      // One trail entry (the movement's "Moved A → B", which saves and syncs), not a second "Updated batch".
      b.location = to; b.updatedAt = typeof now === 'function' ? now() : new Date().toISOString();
      _batchRecordMovement(b.id, { kind: 'move', delta: null, unit: b.unit || '', ts: date, note, from, to });
      moved++;
    });
    if (typeof toast === 'function') toast(moved ? flMsg(moved === 1 && !multi ? 'ui.bstk.moved_one' : 'ui.bstk.moved_many', { p0: moved === 1 && !multi ? (batches[0].uid || flMsg('ui.stk.a_batch', null, 'a batch')) : moved + (moved === 1 ? ' batch' : ' batches'), p1: to }, '✓ Moved ' + (moved === 1 && !multi ? (batches[0].uid || 'batch') : moved + ' batch' + (moved === 1 ? '' : 'es')) + ' to ' + to + '.') : flMsg('ui.bstk.already_at', { p0: to }, 'Already at ' + to + ' — nothing to move.'));
    if (typeof bulkClearAll === 'function') { try { bulkClearAll('fg-tbody'); } catch (_) {} }
    if (typeof currentView !== 'undefined' && currentView === 'batch-detail' && !multi) { _activeBatchTab = 'stock'; if (typeof renderBatchDetail === 'function') renderBatchDetail(batches[0].id); }
    else if (typeof currentView !== 'undefined' && currentView === 'finished-goods' && typeof renderFinishedGoods === 'function') renderFinishedGoods();
  }, false, null, flMsg('ui.loc.move', null, 'Move'));
}
// Finished Goods: move every batch with stock remaining for the selected products.
function _fgBatchesWithStock(formulationIds) {
  const want = new Set(formulationIds || []);
  return (db.batches || []).filter(b => b && !b._trashed && !b.deletedAt && want.has(b.formulationId)).filter(b => {
    try { const s = _batchStockSummary(b); return s && s.remaining != null && s.remaining > 0; } catch (_) { return false; }
  }).map(b => b.id);
}
function bulkMoveFinishedGoods() {
  const ids = (typeof getBulkSelected === 'function') ? getBulkSelected('fg-tbody') : [];
  if (!ids.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.1358f52b17", { defaultValue: "Select at least one product." }) : ('Select at least one product.'))); return; }
  const batchIds = _fgBatchesWithStock(ids);
  if (!batchIds.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.ae8d80200a", { defaultValue: "The selected products have no batches with stock on hand." }) : ('The selected products have no batches with stock on hand.'))); return; }
  openBatchMoveLocationModal(batchIds);
}
function fgMoveProductStock(formulationId) {
  const batchIds = _fgBatchesWithStock([formulationId]);
  if (!batchIds.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.844d68fe3b", { defaultValue: "No batches with stock on hand for this product." }) : ('No batches with stock on hand for this product.'))); return; }
  openBatchMoveLocationModal(batchIds);
}

// ---- Return a sample to batch stock (29i) -----------------------------------
// Jun, 5 Dec: a piece sample (a candle weighed, looked at and put back) came out of the batch's stock for good. Not a
// "don't deduct" switch: the sample still takes its quantity, and putting it back is its own +row in the batch's stock
// history, with a reason and a link to the sample. Removing that row undoes it.
// In the sample's own unit (1 piece); the ledger row holds the batch unit (384 g) so stock adds it up.
function flSampleReturned(s) {
  const b = s && s.batchId ? (db.batches || []).find(x => x && x.id === s.batchId) : null;
  return b ? _batchLedger(b).filter(e => e && e.kind === 'return' && e.sampleId === s.id)
    .reduce((a, e) => a + (parseFloat(e.sampleQty != null ? e.sampleQty : e.delta) || 0), 0) : 0;
}
// A sample quantity in the batch's unit, as its draw counts (null: the draw never came out of stock either).
function _sampleQtyInBatchUnit(s, b, q) {
  if ((s.unit || '') === (b.unit || '') || !s.unit) return q;
  const f = typeof flBatchFormula === 'function' ? flBatchFormula(b) : null;
  const v = typeof flQtyToBatchUnit === 'function' ? flQtyToBatchUnit(q, s.unit, b, f, s.unitMass) : null;
  return (v != null && isFinite(v)) ? v : null;
}
function flSampleReturnable(s) {
  if (!s || !s.batchId || s.quantity == null || s.quantity === '') return 0;
  // Pieces only: a whole candle can go back on the shelf; a 50 g aliquot poured out doesn't go back into the drum.
  if (!(typeof flIsPieceUnit === 'function' && flIsPieceUnit(s.unit))) return 0;
  const b = (db.batches || []).find(x => x && x.id === s.batchId);
  if (!b || (typeof flBatchHoldsStock === 'function' && !flBatchHoldsStock(b))) return 0;
  if (typeof hasFeature === 'function' && !hasFeature('inventory')) return 0;
  if (Array.isArray(window.flMyCaps) && !window.flMyCaps.includes('inventory.move')) return 0;   // as Record shipment
  if (_sampleQtyInBatchUnit(s, b, 1) == null) return 0;
  const left = (parseFloat(s.quantity) || 0) - flSampleReturned(s);
  return left > 1e-9 ? +left.toFixed(6) : 0;
}
// A refused field shakes, with the dialog, and takes focus; the toast says what is allowed.
function _srtRefuse(id, msg) {
  const f = document.getElementById(id), dlg = document.querySelector('#modal-backdrop .modal');
  [f, dlg].forEach(el => { if (!el) return; if (el === dlg) el.classList.add('fl-shaken'); el.classList.remove('fl-shake'); void el.offsetWidth; el.classList.add('fl-shake'); setTimeout(() => el.classList.remove('fl-shake'), 450); });
  if (f) { f.focus(); if (f.select) f.select(); }
  if (typeof toast === 'function') toast(msg, 'error');
}
function openSampleReturnModal(sampleId) {
  const s = (db.samples || []).find(x => x && x.id === sampleId);
  const max = flSampleReturnable(s);
  if (!max) return;
  const b = (db.batches || []).find(x => x && x.id === s.batchId);
  const u = s.unit || b.unit || '';
  showModal(flMsg('ui.bstk.return_to_stock', null, 'Return to batch stock'), `
    <div style="font-size:13px;color:var(--text-muted);margin-bottom:12px">${flMsg('ui.bstk.return_body', { p0: esc(b.uid || flMsg('ui.stk.a_batch', null, 'a batch')) }, "Put back what this sample did not use up. It goes back into " + esc(b.uid || 'the batch') + "'s stock, with a row in its stock history.")}</div>
    <div class="form-group"><label for="srt-qty">${flMsg('ui.bstk.qty_returned', null, 'Quantity returned')}</label>
      <div style="display:flex;gap:8px;align-items:center"><input id="srt-qty" type="number" step="1" min="1" max="${max}" value="${max}" style="width:96px;flex:0 0 auto"><span translate="no">${esc(u)}</span></div>
      <div style="font-size:11.5px;color:var(--text-muted);margin-top:4px">${max > 1 ? flMsg('ui.bstk.one_to', { p0: max }, '1 to ' + max) : '1'} ${esc(typeof flUnitN === 'function' ? flUnitN(max, u) : u)}</div></div>
    <div class="form-group"><label for="srt-why">${flMsg('ui.cost.modal_reason', null, 'Reason')}</label><input id="srt-why" type="text" maxlength="200" placeholder="${flMsg('ui.bstk.return_why_ph', null, 'e.g. inspected only, undamaged')}" style="width:100%"></div>
    <div class="form-group"><label for="srt-date">${flMsg('ui.col.date', null, 'Date')}</label><input id="srt-date" type="date" value="${flTodayIso()}" style="width:160px;min-width:0"></div>
  `, () => {
    const q = parseFloat(document.getElementById('srt-qty').value), why = document.getElementById('srt-why').value.trim();
    // Whole pieces, 1 to what is left (Jun, 5 Dec: "0 isn't allowed but toast says 0-7"; "shake if number not allowed").
    if (!(q >= 1) || q > max + 1e-9 || Math.abs(q - Math.round(q)) > 1e-9) { _srtRefuse('srt-qty', flMsg('ui.bstk.whole_1_to', { p0: max + ' ' + (typeof flUnitN === 'function' ? flUnitN(max, u) : u) }, 'Enter a whole number from 1 to ' + max + ' ' + (typeof flUnitN === 'function' ? flUnitN(max, u) : u) + '.')); return false; }
    if (!why) { _srtRefuse('srt-why', (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.ui.call.be9e072efb", { defaultValue: "Say why it went back, for the stock history." }) : ('Say why it went back, for the stock history.'))); return false; }
    const qb = _sampleQtyInBatchUnit(s, b, q);
    if (qb == null) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.50573e0f60", { defaultValue: "{{p0}} can't be counted in {{p1}}.", p0: u, p1: b.unit || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.message.toast.1f43622ad3", { defaultValue: "the batch unit" }) : ('the batch unit')) }) : (`${u} can't be counted in ${b.unit || 'the batch unit'}.`)), 'error'); return false; }
    _batchRecordMovement(b.id, { kind: 'return', delta: +qb.toFixed(6), unit: b.unit || u, note: why, ts: document.getElementById('srt-date').value || flTodayIso(), sampleId: s.id, sampleUid: s.uid, sampleQty: q, sampleUnit: u });
    toast(flMsg('ui.bstk.back_in_stock', { p0: q + ' ' + u, p1: b.uid || flMsg('ui.col.batch', null, 'Batch') }, q + ' ' + u + ' back in ' + (b.uid || 'batch') + ' stock'));
    if (typeof renderSampleDetail === 'function') renderSampleDetail(s.id);
  }, 'narrow', null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.batch-stock.dialog.modal.66e4b6e65f", { defaultValue: "Return to stock" }) : ('Return to stock')));
}
