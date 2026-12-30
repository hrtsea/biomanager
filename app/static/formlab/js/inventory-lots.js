// ============================================================
// INVENTORY — Tier 3 lot tracking (pure helpers)
// ------------------------------------------------------------
// Pure, side-effect-free helpers for lot-level inventory. Like
// cost.js / inventory.js these are bare top-level declarations
// (no ES module, no build step) so index.html loads them as a
// classic <script> and test/_harness.js can run them in a vm.
//
// A LOT (db.lots[], see js/db.js) is a received batch of one
// ingredient with its own remaining balance:
//   { id, uid, ingredientId, lotNumber, receivedDate, qtyReceived,
//     qtyRemaining, unit, supplier, expiryDate, coaDocId, status,
//     unitCost, location, createdAt, updatedAt }
// status: 'active' | 'hold' | 'disposed' (Pro). Team adds quarantine|released|rejected.
//
// Stock movements (db.stockMovements[]) gain an optional `lotId`
// linking a delta to the lot it drew from / added to. These helpers
// take plain arrays so they stay pure (no `db`, no Date.now) — the
// caller passes the current time in millis where needed.
//
// Tiering: lotOnHand / lotStatus / traceability back this slice's
// Pro features (capture + "which lot did I use"); allocate() (FIFO/
// FEFO) is the Team auto-consume engine, built + tested here so the
// Team slice is a UI/wiring task, not new logic.
// ============================================================

// Round to 6 decimals — matches recordStockMovement / the cost engine
// so per-lot math doesn't accumulate IEEE-754 dust across many movements.
function _lotRound(n) { return +(Number(n).toFixed(6)); }

function _lotNum(v) { const n = parseFloat(v); return isFinite(n) ? n : null; }

// A lot whose material is physically unusable for new consumption.
// Pro never sets these (status is always 'active'); Team's quarantine/
// reject lifecycle does. 'depleted' is derived from qtyRemaining, not status.
function _lotIsUsable(lot) {
  if (!lot) return false;
  // On-hold / quarantined / rejected lots are blocked from auto-consumption
  // (FEFO/FIFO skip them). Existing usage already recorded is unaffected.
  if (lot.status === 'hold' || lot.status === 'quarantine' || lot.status === 'rejected' || lot.status === 'disposed') return false;
  return true;
}

// Sum of remaining quantity across a lot list. Depleted lots contribute 0
// naturally (qtyRemaining ~0); rejected/quarantined lots are excluded — their
// material exists but can't be counted as available on-hand.
function lotOnHand(lots) {
  if (!Array.isArray(lots)) return 0;
  let sum = 0;
  for (const l of lots) {
    if (!_lotIsUsable(l)) continue;
    const r = _lotNum(l.qtyRemaining);
    if (r != null) sum += r;
  }
  return _lotRound(sum);
}

// Derive display state for a single lot at time `nowMs` (millis). Returns
// flags rather than a single string so callers can style independently
// (a lot can be both low and expiring). `daysToExpiry` is null when the lot
// has no expiry date or the time is unknown.
function lotStatus(lot, nowMs, expiringWindowDays) {
  const win = isFinite(expiringWindowDays) ? expiringWindowDays : 30;
  const out = {
    status: (lot && lot.status) || 'active',
    depleted: false,
    expired: false,
    expiringSoon: false,
    daysToExpiry: null,
  };
  if (!lot) return out;
  const rem = _lotNum(lot.qtyRemaining);
  out.depleted = rem != null ? rem <= 0 : false;
  if (lot.expiryDate) {
    const exp = Date.parse(lot.expiryDate);
    if (isFinite(exp) && isFinite(nowMs)) {
      const days = Math.floor((exp - nowMs) / 86400000);
      out.daysToExpiry = days;
      out.expired = days < 0;
      out.expiringSoon = days >= 0 && days <= win;
    }
  }
  return out;
}

function _lotReceivedTime(l) {
  const t = l && l.receivedDate ? Date.parse(l.receivedDate) : NaN;
  return isFinite(t) ? t : Infinity;   // undated lots sort last (consumed last)
}
// Past its expiry date on `today` (the lab's local YYYY-MM-DD). Expiry is a plain calendar day, so the lot is good
// through that day. An expired lot is drawn after every in-date lot (11 Dec); the stock confirmation names it (expiry
// sweep, 7 Dec: a new Team Relay batch took 5.5 kg from ACX-5521 the day after it expired, with no word; Jun: "a
// warning and allowable"); the confirmation lets that one draw skip it instead).
function _lotToday() {
  if (typeof flTodayIso === 'function') return flTodayIso();
  const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
function _lotExpiredOn(l, today) {
  const e = l && l.expiryDate ? String(l.expiryDate).slice(0, 10) : '';
  return !!(e && today && e < today);
}
// A lot with no expiry counts as expiring a year after it came in (dogfood 15 Dec: "last" meant never, so an April
// CaCO3 drum with no date sat while every new drum dated 2028 was drawn ahead of it). No received date either: last.
const _LOT_UNDATED_DAYS = 365;
function _lotExpiryTime(l) {
  const t = l && l.expiryDate ? Date.parse(l.expiryDate) : NaN;
  if (isFinite(t)) return t;
  const r = l && l.receivedDate ? Date.parse(l.receivedDate) : NaN;
  return isFinite(r) ? r + _LOT_UNDATED_DAYS * 864e5 : Infinity;
}

// Order lots for consumption. FIFO = earliest received first; FEFO = earliest
// expiry first (a lot with no expiry counts as received + 1 year; ties fall back to received order). Pure: returns a
// new array, never mutates the input.
// Expired lots go last under either rule (Jun, 11 Dec, dogfooding: FEFO took a Glycerin drum that expired 4 Dec
// ahead of the in-date one, since it expires "first"; "skip expired lots by default"). An expired lot is drawn only
// for what the in-date lots can't cover, and the stock confirmation still names it; "Skip expired lots" leaves it
// out entirely, and picking it in the Lot menu draws it on purpose.
function sortLotsForConsumption(lots, strategy) {
  const arr = (Array.isArray(lots) ? lots : []).slice();
  const today = _lotToday();
  const exp = l => _lotExpiredOn(l, today) ? 1 : 0;
  if (strategy === 'fefo') {
    arr.sort((a, b) => {
      if (exp(a) !== exp(b)) return exp(a) - exp(b);
      const ax = _lotExpiryTime(a), bx = _lotExpiryTime(b);
      if (ax !== bx) return ax - bx;
      return _lotReceivedTime(a) - _lotReceivedTime(b);
    });
  } else {
    arr.sort((a, b) => (exp(a) - exp(b)) || (_lotReceivedTime(a) - _lotReceivedTime(b)));
  }
  return arr;
}

// Allocate `qty` across usable lots by strategy ('fifo'|'fefo'). Returns
// { allocations: [{lotId, draw}], shortfall } — `draw` per lot never exceeds
// its qtyRemaining; `shortfall` > 0 means not enough total stock. Pure: does
// NOT mutate lots (the caller applies the draws as movements).
function allocate(qty, lots, strategy) {
  const need0 = _lotNum(qty);
  const allocations = [];
  if (need0 == null || need0 <= 0) return { allocations, shortfall: 0 };
  const usable = (Array.isArray(lots) ? lots : []).filter(l => {
    if (!_lotIsUsable(l)) return false;
    const r = _lotNum(l.qtyRemaining);
    return r != null && r > 0;
  });
  const ordered = sortLotsForConsumption(usable, strategy === 'fefo' ? 'fefo' : 'fifo');
  let need = need0;
  for (const l of ordered) {
    if (need <= 1e-9) break;
    const avail = _lotNum(l.qtyRemaining);
    const draw = Math.min(avail, need);
    if (draw > 0) {
      allocations.push({ lotId: l.id, draw: _lotRound(draw) });
      need = _lotRound(need - draw);
    }
  }
  return { allocations, shortfall: need > 1e-9 ? _lotRound(need) : 0 };
}

// Decide how a consumption of `qty` (in `unit`) should draw from an ingredient's
// lots under `strategy` ('fefo'|'fifo'|'off'). PURE — the caller applies the
// resulting movements. Returns { use, allocations:[{lotId,draw}], shortfall }:
//   use=false → don't touch lots (strategy 'off', qty non-positive, or no usable
//               same-unit lots) — the caller records a single ingredient-level
//               movement, exactly as before Phase 3.
//   use=true  → `allocations` draw from specific lots by strategy; `shortfall`
//               (>0) is the remainder the lots couldn't cover, which the caller
//               records lot-less so stockOnHand still fully decrements.
// Only lots whose `unit` matches the consumption unit are eligible: allocate()
// does no unit conversion, so a mismatched-unit lot pool is left to the aggregate
// (lot-less) path rather than drawn with wrong-unit arithmetic.
function planLotDraw(qty, unit, lots, strategy) {
  const strat = strategy === 'fifo' ? 'fifo' : (strategy === 'off' ? 'off' : 'fefo');
  const q = _lotNum(qty);
  const none = { use: false, allocations: [], shortfall: 0 };
  if (strat === 'off' || q == null || q <= 0) return none;
  const pool = (Array.isArray(lots) ? lots : []).filter(l => l && l.unit === unit);
  if (lotOnHand(pool) <= 0) return none;
  const { allocations, shortfall } = allocate(q, pool, strat);
  if (!allocations.length) return none;
  return { use: true, allocations, shortfall };
}

// Plan how to RETURN `qty` to lots when a batch/sample edit refunds material
// (scale-down, removed ingredient). PURE — the caller applies the movements.
// Unwinds THIS scope's own lot draws newest-first, capped at each lot's net
// still-consumed amount, so a refund can never push a lot above what this
// batch/sample actually drew from it. `scope` = { batchId } or { sampleId };
// `movements` is the ledger (consumption = negative delta w/ lotId, prior refunds
// = positive). Returns { use, returns:[{lotId,ret}], remainder }:
//   use=false → no lot draws to unwind (nothing scoped) → caller records a single
//               lot-less positive movement (aggregate refund), unchanged behavior.
//   use=true  → per-lot returns; `remainder` (>0) is refund beyond what the lots
//               held, which the caller records lot-less.
function lotRefundPlan(qty, movements, ingredientId, scope) {
  const q0 = _lotNum(qty);
  if (q0 == null || q0 <= 0) return { use: false, returns: [], remainder: 0 };
  const key = scope && scope.batchId ? 'batchId' : (scope && scope.sampleId ? 'sampleId' : null);
  const val = scope && (scope.batchId || scope.sampleId);
  const none = { use: false, returns: [], remainder: q0 };
  if (!key || val == null) return none;
  const per = Object.create(null);   // lotId -> { net still-consumed, lastAt of a draw }
  for (const m of (Array.isArray(movements) ? movements : [])) {
    if (!m || !m.lotId || m[key] !== val || m.ingredientId !== ingredientId) continue;
    const d = _lotNum(m.delta);
    if (d == null) continue;
    const e = per[m.lotId] || (per[m.lotId] = { net: 0, lastAt: '' });
    e.net = _lotRound(e.net - d);   // consumption (neg) raises net; prior refund (pos) lowers it
    if (d < 0) { const at = m.at || ''; if (at > e.lastAt) e.lastAt = at; }
  }
  const lots = Object.keys(per).filter(id => per[id].net > 1e-9)
    .sort((a, b) => (per[b].lastAt || '').localeCompare(per[a].lastAt || ''));  // newest draw refunded first
  let need = q0;
  const returns = [];
  for (const id of lots) {
    if (need <= 1e-9) break;
    const ret = Math.min(need, per[id].net);
    if (ret > 1e-9) { returns.push({ lotId: id, ret: _lotRound(ret) }); need = _lotRound(need - ret); }
  }
  if (!returns.length) return none;
  return { use: true, returns, remainder: need > 1e-9 ? _lotRound(need) : 0 };
}

// Cost value of a lot's remaining stock, in the lot's OWN currency:
// qtyRemaining × unitCost. Returns null when the lot has no unit cost. Pure —
// currency conversion (to a display currency) is the caller's job. Used for the
// lots-card value column and lot-cost stock valuation (Phase 3 Slice 4).
function lotRemainingValue(lot) {
  if (!lot || (typeof flCostHidden === 'function' && flCostHidden())) return null;   // 0267
  const uc = _lotNum(lot.unitCost);
  const rem = _lotNum(lot.qtyRemaining);
  if (uc == null || rem == null || rem < 0) return null;
  return _lotRound(uc * rem);
}

// Backward trace: which lots a batch drew from, with how much of each.
// Reads the movement ledger (consumption = negative delta carrying lotId).
// Returns [{ lotId, qty }] (qty positive = amount consumed from that lot).
function lotsUsedInBatch(movements, batchId) {
  const map = Object.create(null);
  for (const m of (Array.isArray(movements) ? movements : [])) {
    if (!m || !m.lotId || m.batchId !== batchId) continue;
    const d = _lotNum(m.delta);
    if (d == null || d >= 0) continue;        // consumption only
    map[m.lotId] = _lotRound((map[m.lotId] || 0) + (-d));
  }
  return Object.keys(map).map(lotId => ({ lotId, qty: map[lotId] }));
}

// Forward trace: who consumed a given lot. Returns
// [{ kind: 'batch'|'sample'|'other'|'disposed', id, qty }] aggregated per consumer.
// A disposal is not consumption: it gets its own 'disposed' kind (netted
// against a Restore's 'dispose-reverse', so a restored lot shows none) and
// callers leave it out of "drawn / consumed" totals.
function consumersOfLot(movements, lotId) {
  const map = Object.create(null);
  for (const m of (Array.isArray(movements) ? movements : [])) {
    if (!m || m.lotId !== lotId) continue;
    const d = _lotNum(m.delta);
    if (d == null) continue;
    if (m.reason === 'dispose-reverse' && d > 0) { map['disposed '] = _lotRound((map['disposed '] || 0) - d); continue; }
    // Material that went back from a batch (its deletion's refund, a smaller batch) is netted against that batch, so a
    // deleted batch drew nothing (recall sim, 27 Nov: the trace counted 14 batches, 7 of them deleted and refunded).
    if (d > 0 && m.batchId && /^batch-/.test(String(m.reason || ''))) { const k = 'batch ' + m.batchId; map[k] = _lotRound((map[k] || 0) - d); continue; }
    if (d >= 0) continue;                     // consumption only
    const key = m.reason === 'dispose' ? 'disposed '
              : m.reason === 'restricted-use' ? 'restricted '   // SM1: a restricted project's use, rolled up (0159)
              : m.batchId ? ('batch ' + m.batchId)
              : m.sampleId ? ('sample ' + m.sampleId)
              : 'other ';
    map[key] = _lotRound((map[key] || 0) + (-d));
  }
  return Object.keys(map).filter(k => map[k] > 1e-9).map(k => {
    const i = k.indexOf(' ');
    return { kind: k.slice(0, i), id: k.slice(i + 1) || null, qty: map[k] };
  });
}

// Apply a signed delta to a lot's qtyRemaining, clamped at 0 and rounded.
// Pure: returns the new remaining; the caller writes it back + persists.
function lotApplyDelta(qtyRemaining, delta) {
  const cur = _lotNum(qtyRemaining) || 0;
  const d = _lotNum(delta) || 0;
  return _lotRound(Math.max(0, cur + d));
}

// Lots still in stock that have no Certificate of Analysis. A lot is covered
// when its coaDocId points at a document that still exists on the ingredient,
// or (unlinked) when the ingredient holds a CoA stamped with the same lot #.
// In stock = remaining > 0 and not rejected (held lots still count: they are
// on the shelf and a QC review will want the CoA).
// The lot's linked CoA when that document is in Trash (the ingredient's
// _trashedFiles), else null (36g). A CoA in Trash is not a certificate on file,
// so the lot still counts as missing one, but says why and offers Restore.
function lotTrashedCoa(lot, ing) {
  if (!lot || !lot.coaDocId || !ing) return null;
  return (ing._trashedFiles || []).find(f => f && f.id === lot.coaDocId) || null;
}
function lotsMissingCoa(lots, ingredients) {
  const byId = new Map((ingredients || []).map(i => [i.id, i]));
  const norm = v => String(v == null ? '' : v).trim().toLowerCase();
  const out = [];
  for (const l of (lots || [])) {
    if (!l || l.status === 'rejected') continue;
    const rem = _lotNum(l.qtyRemaining);
    if (rem == null || rem <= 0) continue;
    const ing = byId.get(l.ingredientId);
    const coas = ((ing && ing.documents) || []).filter(d => d && d.docType === 'COA');
    if (l.coaDocId && coas.some(d => d.id === l.coaDocId)) continue;
    const num = norm(l.lotNumber);
    if (num && coas.some(d => norm(d.lotNumber) === num)) continue;
    out.push({ lot: l, ing: ing || null, hasCoaDocs: coas.length > 0, coaInTrash: lotTrashedCoa(l, ing) });
  }
  return out;
}

// Browser global (classic script) — mirror inventory.js. In the Node test
// vm there's no window, so guard it.
if (typeof window !== 'undefined') {
  window.lotOnHand = lotOnHand;
  window.lotTrashedCoa = lotTrashedCoa;
  window.lotStatus = lotStatus;
  window.allocate = allocate;
  window.planLotDraw = planLotDraw;
  window.lotRefundPlan = lotRefundPlan;
  window.lotRemainingValue = lotRemainingValue;
  window.sortLotsForConsumption = sortLotsForConsumption;
  window.lotsUsedInBatch = lotsUsedInBatch;
  window.consumersOfLot = consumersOfLot;
  window.lotApplyDelta = lotApplyDelta;
  window.lotsMissingCoa = lotsMissingCoa;
}
