// ============================================================
// ASSEMBLER — DOE design generator (extracted from assembler.js)
// ------------------------------------------------------------
// Builds classical DOE designs (full factorial, central composite,
// Box-Behnken, Latin hypercube) and creates Formulation records
// with the prescribed factor levels. New formulations appear in
// the matrix immediately and can be linked to batches/samples/tests
// downstream.
//
// Triggered from the DOE Matrix toolbar's "⚗ Generate runs" CTA.
//
// Depends on (all globals loaded earlier or in assembler.js):
//   db, createFormulation         — js/db.js
//   showModal                     — js/modals.js
//   esc, saveDB, uid              — js/utils.js / js/db.js
//   renderDoeMatrix               — js/views/assembler.js
//
// Loaded AFTER js/views/assembler.js since it calls renderDoeMatrix
// on submit. Safe either way because nothing here runs at load time.
// ============================================================

// Human labels for the design types. Kept in one place because the project
// description, the saved design record and the report all need the same words.
const _ASM_DOE_LABELS = {
  full: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.object.299f8d94f1", { defaultValue: "Full-factorial" }) : ('Full-factorial')), pb: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.object.c607272d9a", { defaultValue: "Plackett-Burman" }) : ('Plackett-Burman')), ccd: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.object.35daf008e8", { defaultValue: "Central Composite" }) : ('Central Composite')),
  bbd: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.object.1c641da152", { defaultValue: "Box-Behnken" }) : ('Box-Behnken')), lhs: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.object.c6b6efd402", { defaultValue: "Latin Hypercube" }) : ('Latin Hypercube')), simplex: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.object.d109d24824", { defaultValue: "Simplex-Lattice" }) : ('Simplex-Lattice')),
  dopt: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.object.320e9e8bd3", { defaultValue: "D-optimal" }) : ('D-optimal')),
};
function _asmDoeLabel(t) { return _ASM_DOE_LABELS[t] || String(t || '').toUpperCase(); }

let _asmDoeGen = {
  basis: '',                   // how runs are written: '' = by the base's chemistry, 'wt' | 'parts' | 'oils'
  designType: 'full',          // 'full' | 'ccd' | 'bbd' | 'lhs' | 'pb' | 'simplex'
  factors: [],                 // [{ id, low, high, unit }]
  levels: 2,                   // full factorial: evenly spaced levels per factor, low and high included
  replicates: 1,
  centerPoints: 3,
  alpha: 1.682,                // CCD axial distance (rotatable for k=3)
  ccdInscribed: false,         // CCD: axial points AT low/high (cube shrinks inside) instead of beyond them
  nRuns: 12,                   // LHS only
  seed: 1,                     // LHS PRNG seed
  runOrder: 'random',          // 'random' = runs numbered in a shuffled order to make them in | 'design' = the design's own order
  simplexDegree: 3,            // Simplex-Lattice mixture degree (m)
  doptRuns: 12,                // D-optimal run budget
  doptModel: 'quadratic-int',  // model the D-optimal design is optimised FOR
  doptAugmentFrom: '',         // project id whose existing runs are held fixed ('' = design from scratch)
  spaceX: 0, spaceY: 1,        // which factor pair the design-space plot shows (indices into named factors)
  maxRuns: 0,                  // 0 = no cap; >0 = warn + offer LHS@N when exceeded
  projectId: '',
  namePrefix: 'DOE-',
  suggestScope: '',            // project id to scope "Suggest factors" to ('' = whole library)
  // Mixture mode: one factor is designated as the "balance" — its
  // value is auto-computed per row as 100 − sum(others) so every
  // generated composition sums to exactly 100%. Rows where the balance
  // would fall outside [0, 100] are dropped (with a warning).
  mixtureMode: false,
  balanceFactorId: '',
  // Base formula (2026-10-10): every ingredient you don't vary stays at its amount in
  // this formula, and baseBalanceId (one of its rows, not a factor) fills each run to
  // 100%. Without a base, a run holds only the factors.
  baseFormulaId: '',
  baseBalanceId: '',
  formPickMode: 'base',        // the "Start from a formula" picker: 'base' (hold it) | 'factors' (import every row)
  // Linear constraints on the factor space, evaluated BEFORE runs are kept —
  // see _asmDoeFeasible. Each is  Σ(coef · factor) OP rhs.
  //   [{ id, terms: [{ id: <factorId>, coef: <number> }], op: '<='|'>='|'==', rhs, label }]
  // The per-factor low/high stay as they are; together they define a box, and
  // these carve the real region out of it. One representation covers component
  // sums ("surfactant + cosurfactant ≤ 20"), ratios (written as a linear form)
  // and the mixture total ("Σ = 100"), so there is a single feasibility path
  // instead of a special case per idea.
  constraints: [],
  // Response to optimize — optional, used for AI context and design advice.
  // responseId = db.parameters id, '__other__' for free-text, or ''.
  responseId: '',
  responseText: '',
};

// ---- Constraint evaluation (pure; no DOM, no _asmDoeGen access) -------------
// Kept free of shared state so it can be unit-tested and reused by the D-optimal
// generator later, which has to test feasibility inside a hot loop.

// Σ(coef · value) for one constraint at a point. `point` is {factorId: value}.
// A factor the point doesn't carry contributes 0 — deliberate, so a constraint
// referencing a factor that was since removed degrades to ignoring it rather
// than throwing mid-generation.
function _asmDoeConstraintLHS(c, point) {
  let sum = 0;
  for (const t of (c && c.terms) || []) {
    const v = point ? +point[t.id] : 0;
    sum += (+t.coef || 0) * (Number.isFinite(v) ? v : 0);
  }
  return sum;
}

// Absolute tolerance. Values here are percentages / physical amounts, and the
// arithmetic that produces them (100 − Σothers) accumulates float error, so an
// exact '==' would reject rows that are correct to fifteen digits. 1e-6 is far
// below anything a balance can weigh and far above float noise.
const _ASM_CONSTRAINT_TOL = 1e-6;

function _asmDoeConstraintOk(c, point, tol) {
  if (!c || !Array.isArray(c.terms) || !c.terms.length) return true;   // vacuous
  const eps = (tol == null) ? _ASM_CONSTRAINT_TOL : tol;
  const lhs = _asmDoeConstraintLHS(c, point);
  const rhs = +c.rhs || 0;
  if (c.op === '>=') return lhs >= rhs - eps;
  if (c.op === '==') return Math.abs(lhs - rhs) <= eps;
  return lhs <= rhs + eps;                                             // '<=' default
}

// Feasibility of a whole point. Returns every failing constraint rather than
// short-circuiting: the UI needs to say WHICH rule is impossible, and "your
// region is empty" without naming the culprit is the unhelpful version.
function _asmDoeFeasible(point, constraints, tol) {
  const failed = [];
  for (const c of constraints || []) {
    if (!_asmDoeConstraintOk(c, point, tol)) {
      failed.push({ constraint: c, lhs: _asmDoeConstraintLHS(c, point), rhs: +c.rhs || 0 });
    }
  }
  return { ok: failed.length === 0, failed };
}

// The constraint set the generator should actually enforce: what the user typed,
// PLUS whatever the current mode implies.
//
// Mixture mode is the interesting one. It sets the balance factor to
// 100 − Σ(controlled) per row, so the total is satisfied by construction and is
// not the real restriction. What actually restricts the space is that the
// balance must land in [0, 100] — i.e. Σ(controlled) ≤ 100. That single
// inequality is precisely the rule the current code enforces by GENERATING rows
// and then throwing away the ones that violate it. Stating it up front is what
// lets us refuse (or design within) the region instead of mutilating a design
// after the fact.
//
// Derived entries are tagged `derived: true` so the UI can show them read-only —
// they belong to the balance picker, and editing them there would desync the two.
// Σ(controlled) ≥ 0 is deliberately NOT emitted: amounts are non-negative and
// each factor's own low/high already covers it, so it would be noise.
function _asmDoeEffectiveConstraints(A) {
  const st = A || _asmDoeGen;
  const out = (st.constraints || []).slice();
  if (st.mixtureMode && st.balanceFactorId) {
    const controlled = (st.factors || []).filter(f => f.id && f.id !== st.balanceFactorId);
    if (controlled.length) {
      out.push({
        id: '__balance__',
        derived: true,
        terms: controlled.map(f => ({ id: f.id, coef: 1 })),
        op: '<=',
        rhs: 100,
        label: 'balance factor stays within 0–100%',
      });
    }
  }
  // Base formula with a balance: the factors may take at most what the held rows leave,
  // or the balance would go negative. Same derived-rule path, so D-optimal designs
  // inside it and the plot shades it.
  const base = (typeof _asmDoeBaseInfo === 'function') ? _asmDoeBaseInfo(st) : null;
  if (base && base.balId && !base.error) {
    // By oil weight only the oils share the balance's room; the lye and water sit on top of it.
    const facs = (st.factors || []).filter(f => f.id && (!base.oils || base.oils.ids.has(f.id)));
    // A q.s. balance gives up room for what is weighed, not for the active in it (dogfood 28 Dec: 14% SLES at 70% and
    // 25% betaine at 30% are 39% active but 103% of the batch as weighed; every run read feasible and none could be made).
    const gross = _asmDoeGrossUp(base), w = facs.map(f => gross(f.id));
    const held = base.fixedRows.reduce((a, r) => a + (parseFloat(r.amount) || 0) * gross(base.idOf(r)), 0);
    if (facs.length) {
      out.push({
        id: '__base_balance__',
        derived: true,
        terms: facs.map((f, i) => ({ id: f.id, coef: w[i] })),
        op: '<=',
        rhs: +(base.oils ? base.oils.total - base.oils.held : 100 - held - (base.followId ? base.follow.baseAmount * gross(base.followId) : 0)).toFixed(6),
        label: `${base.balName} (base balance) stays at 0% or more`,
        ...(w.some(x => x !== 1) ? { asWeighed: true } : {}),
      });
    }
  }
  return out;
}

// How much of a row is weighed per % of active: 1 / purity, when the base's balance is its q.s. row (the row a batch
// shrinks to make room, as applyQsBalance does). 1 for everything else, so a base without purity reads as it always did.
function _asmDoeGrossUp(base) {
  const bal = (base.rows || []).find(r => base.idOf(r) === base.balId);
  if (base.oils || !bal || bal.role !== 'Balance (q.s.)' || typeof effectivePurity !== 'function') return () => 1;
  return id => {
    const ing = (db.ingredients || []).find(x => x && x.id === id), p = ing ? effectivePurity(ing) : null;
    return p > 0 && p < 100 ? +(100 / p).toFixed(6) : 1;
  };
}

// ---- Ranges, base formula, naming, design checks (2026-10-10) ---------------

// A percent unit ('%', 'wt%', 'wt-%', '' = the default).
function _asmDoeIsPctUnit(u) {
  const x = String(u == null ? '%' : u).trim().toLowerCase();
  return x === '' || x === '%' || x.startsWith('wt');
}
// Round an observed min–max to as few decimals as keep it honest: a trace 0.004–0.02
// must not become 0.00–0.02 (an "absent" low the data never showed), and the two ends
// must stay apart.
function _asmDoeNiceRange(min, max) {
  for (const d of [2, 3, 4]) {
    const lo = +(+min).toFixed(d), hi = +(+max).toFixed(d);
    if ((min <= 0 || lo > 0) && hi > lo) return [lo, hi];
  }
  return [+(+min).toFixed(4), +(+max).toFixed(4)];
}
// The range a factor starts with when its ingredient is picked: its amount in the
// base formula halved to doubled, at most 10 points either way (_asmDoeBaseSpan), else what your formulas show
// (observed min–max), else a narrow 0.5–5%. Never 0–100%, which makes some runs all of one ingredient. src says which.
// A screening span around a base amount (DF-1216 round 6: ±20% gave TMP 3.4–5.1 and GMS 1.6–2.4, too narrow for an
// effect to show over run-to-run noise; the chemists typed 3–6 and 1–4). Screening halves and doubles a minor (a
// catalyst, a thickener, a crosslinker act on a log scale), and a major moves at most 10 points (water 70 → 60–80,
// not 35–100), so the balance keeps room.
function _asmDoeBaseSpan(amt) {
  const a = +amt || 0;
  return [Math.max(0, a * 0.5, a - 10), Math.min(100, a * 2, a + 10)];
}
// The only carrier of one side of a reactive pair in the base (the amine hardener of an epoxy, the lye of a soap) sets
// the index by itself: halving and doubling it gave IPDA 12–39 phr, an index of ~50 to ~158 (dogfood 17 Dec, round 9).
// Its span is the index's working band instead: ±10% (index 90–110), ±4% for a lye (superfat about 1–9% around 5%).
function _asmDoeRxSpan(baseFid, id, amt) {
  if (typeof flRxPairsFor !== 'function' || typeof flRxIngMeq !== 'function') return null;
  const f = (db.formulations || []).find(x => x.id === baseFid);
  const comp = ((f && f.composition) || []).filter(c => c && c.ingredientId && parseFloat(c.amount) > 0);
  const ingOf = cid => (db.ingredients || []).find(i => i.id === cid);
  const me = ingOf(id);
  if (!me || !comp.some(c => c.ingredientId === id)) return null;
  let found = null;
  for (const { pair } of flRxPairsFor(f.composition)) {
    for (const side of [pair.num, pair.den]) {
      const has = c => { const m = flRxIngMeq(ingOf(c.ingredientId) || {}); return side.some(g => (m[g] || 0) > 0); };
      const carriers = comp.filter(has);
      if (carriers.length === 1 && carriers[0].ingredientId === id) found = pair.soap ? 0.04 : 0.10;
    }
  }
  return found == null ? null : [amt * (1 - found), amt * (1 + found)];
}
// A starting range in round numbers of the unit it is typed in (125–395 g, not 125–395.8), kept as its %.
function _asmDoeRoundRange(lo, hi, k) {
  const r = v => { const x = v * k; if (!(x > 0)) return v; const st = 5 * Math.pow(10, Math.floor(Math.log10(x)) - 2); return Math.round(x / st) * st / k; };
  const a = r(lo), b = r(hi);
  return b > a ? [a, b] : [lo, hi];
}
function _asmDoeDefaultRange(id, A) {
  const st = A || _asmDoeGen;
  const base = _asmDoeBaseInfo(st);
  const inBase = base && !base.error ? base.rows.find(r => (r.ingredientId || r.formulationId) === id) : null;
  if (inBase) {
    const amt = parseFloat(inBase.amount) || 0;
    const rx = amt > 0 ? _asmDoeRxSpan(st.baseFormulaId, id, amt) : null;
    if (rx) { const [a, b] = _asmDoeNiceRange(rx[0], rx[1]); return { low: a, high: b, src: 'index' }; }
    if (amt > 0) {
      const [lo, hi] = _asmDoeBaseSpan(amt);
      const us = typeof _asmDoeBaseUnitScale === 'function' ? _asmDoeBaseUnitScale(st, base, id) : null;
      const [a, b] = us ? _asmDoeRoundRange(lo, hi, us.k) : _asmDoeNiceRange(lo, hi);
      return { low: a, high: b, src: 'base' };
    }
  }
  const obs = _asmDoeGenObservedRange(id);
  if (obs && obs.max > obs.min) {
    const [a, b] = _asmDoeNiceRange(obs.min, obs.max);
    return { low: a, high: b, src: 'observed' };
  }
  if (obs && obs.max > 0) {   // used, but always at one level: ±20% around it
    const [a, b] = _asmDoeNiceRange(Math.max(0, obs.max * 0.8), Math.min(100, obs.max * 1.2));
    return { low: a, high: b, src: 'observed' };
  }
  return { low: 0.5, high: 5, src: 'default' };
}
// The base formula as the generator needs it, or null when none is set. `error` names
// what stops it being used (missing, not in %, …); everything else is derived from it.
const _ASM_DOE_MASS_TO_G = { mg: 0.001, g: 1, kg: 1000, lb: 453.59237, oz: 28.3495 };
const _ASM_DOE_VOL_TO_ML = { ul: 0.001, 'µl': 0.001, ml: 1, cl: 10, dl: 100, l: 1000, cc: 1, 'cm3': 1, 'fl oz': 29.5735, floz: 29.5735, gal: 3785.41, qt: 946.353, pt: 473.176, cup: 236.588 };
const _ASM_DOE_COUNT_UNITS = new Set(['piece', 'pieces', 'pc', 'pcs', 'ea', 'each', 'unit', 'units', 'count', 'ct']);
function _asmDoeBaseInfo(A) {
  const st = A || _asmDoeGen;
  if (!st.baseFormulaId) return null;
  const f = (db.formulations || []).find(x => x.id === st.baseFormulaId);
  if (!f) return { error: 'The base formula no longer exists — pick another or remove it.', rows: [], fixedSum: 0 };
  let rows = (f.composition || []).filter(c => c && (c.ingredientId || c.formulationId));
  const idOf = (r) => r.ingredientId || r.formulationId;
  // A base written by weight (an 8 oz candle in grams) is read as wt% of its weighed rows, so it can be a base at all
  // (dogfooding 3 Dec: refused, and its balance list read "wax 204.1%"). Since 26z the same holds for any amount the
  // app can weigh (Jun, 3 Dec: "Piece Blend Formula can't be used as base"): mL through the ingredient's density, a
  // piece through its weight per piece. A counted part marked "Not mixed in" (a wick) carries into every run as it
  // is, in a % base too. Anything else is named.
  const unitKey = r => String(r.unit == null ? '' : r.unit).trim().toLowerCase();
  const ingOf = r => r.ingredientId ? (db.ingredients || []).find(i => i.id === r.ingredientId) : null;
  const isCount = r => _ASM_DOE_COUNT_UNITS.has(unitKey(r)) || (typeof flIsPieceUnit === 'function' && !!(r.ingredientId || r.formulationId) && flIsPieceUnit(r.unit));
  // A sub-formula in pieces (2 candles in a gift set) weighs one piece of it: its fill, or its recipe by weight (28u).
  // It's mixed contents, never carried: with no weight for a piece it is named, not read as a wick.
  const subOf = r => (r.formulationId && !r.ingredientId) ? (db.formulations || []).find(x => x.id === r.formulationId) : null;
  const pieceG = r => {
    if (subOf(r)) { const g = typeof flOnePieceGrams === 'function' ? flOnePieceGrams(subOf(r)) : null; return g > 0 ? g : null; }
    const um = (ingOf(r) || {}).unitMass, k = um && _ASM_DOE_MASS_TO_G[String(um.unit || '').trim().toLowerCase()], v = um ? parseFloat(um.value) : NaN; return k && isFinite(v) && v > 0 ? v * k : null;
  };
  // Only a part marked Not mixed in carries (28u): a mixed-in piece with no weight per piece (2 eggs) is named, as the
  // matrix leaves that formula blank, not carried with the rest read as 100%. In any unit, as the matrix (28w): a wick
  // written "0.5 g" carries too, as pieces by its weight per piece, so every run stays wt% plus counted parts. All rows
  // marked (a kit) carries none.
  const isMarked = r => !subOf(r) && !!(ingOf(r) || {}).notMixedIn;
  const allMarked = rows.length > 0 && rows.every(isMarked);
  const isCarry = r => !allMarked && isMarked(r);
  // Grams of a row, or { why } when it can't be weighed.
  const gramsOf = r => {
    const amt = parseFloat(r.amount), u = unitKey(r), nm = _asmDoeEntityName(idOf(r));
    if (!isFinite(amt) || amt < 0) return { why: `${nm}: no usable amount` };
    if (_ASM_DOE_MASS_TO_G[u] != null) return amt * _ASM_DOE_MASS_TO_G[u];
    if (_ASM_DOE_VOL_TO_ML[u] != null) {
      const ing = ingOf(r), sub = r.formulationId ? (db.formulations || []).find(x => x.id === r.formulationId) : null;
      const d = ing ? (typeof _densityToKgPerL === 'function' ? _densityToKgPerL(ing.density, ing.densityUnit) : null)
        : (sub && typeof _rolledUpDensity === 'function' ? _rolledUpDensity(sub) : null);   // kg/L = g/mL
      return d > 0 ? amt * _ASM_DOE_VOL_TO_ML[u] * d : { why: `${nm}: ${r.unit} with no density` };
    }
    if (isCount(r)) { const g = pieceG(r); return g != null ? amt * g : { why: `${nm}: ${r.unit} with no weight per piece` }; }
    return { why: `${nm}: ${r.unit || 'no unit'} can't be weighed` };
  };
  let converted = null, convertWhy = null;
  const carryWhy = [];
  const carryRows = rows.filter(isCarry).map(r => {
    if (isCount(r)) return r;
    const g = gramsOf(r), per = pieceG(r), nm = _asmDoeEntityName(idOf(r));
    if (typeof g !== 'number') { carryWhy.push(g.why); return r; }
    if (per == null) { carryWhy.push(`${nm}: ${r.amount} ${r.unit} not mixed in, with no weight per piece: write it in pieces`); return r; }
    const n = g / per;
    return { ...r, amount: typeof flPieceCount === 'function' ? flPieceCount(n) : +n.toFixed(3), unit: 'piece' };
  });
  const mixRows = rows.filter(r => !isCarry(r));
  const pctRows = mixRows.filter(r => _asmDoeIsPctUnit(r.unit));
  if (pctRows.length === mixRows.length) {
    if (carryRows.length && pctRows.length) { rows = pctRows; converted = { totalG: null, unit: '%', carry: carryRows }; }
  } else if (!pctRows.length) {
    const gs = mixRows.map(gramsOf), bad = gs.filter(g => typeof g !== 'number');
    const totalG = bad.length ? 0 : gs.reduce((x, y) => x + y, 0);
    if (bad.length) convertWhy = bad.map(g => g.why).join('; ');
    else if (totalG > 0) {
      // Each row's own unit and its grams per unit (mL through density), so the runs can go back as written (Jun 16 Dec).
      const rowUnits = {};
      mixRows.forEach((r, i) => { const a = parseFloat(r.amount); if (a > 0 && gs[i] > 0) rowUnits[idOf(r)] = { unit: String(r.unit || '').trim(), gPer: gs[i] / a }; });
      converted = { totalG, unit: unitKey(mixRows[0]), carry: carryRows, rowUnits };
      rows = mixRows.map((r, i) => ({ ...r, unit: 'wt%', amount: +((gs[i] / totalG) * 100).toFixed(6) }));
    }
  } else convertWhy = `it mixes % rows with amounts (${[...new Set(mixRows.filter(r => !_asmDoeIsPctUnit(r.unit)).map(r => r.unit))].join(', ')}): write it all in % or all by amount`;
  const nonPct = rows.filter(r => !_asmDoeIsPctUnit(r.unit));
  const factorIds = new Set((st.factors || []).filter(x => x.id).map(x => x.id));
  const balId = (st.baseBalanceId && rows.some(r => idOf(r) === st.baseBalanceId) && !factorIds.has(st.baseBalanceId)) ? st.baseBalanceId : '';
  // The reacting partner follows (DF-1215b E1/S1): a held hardener stayed at 13.6% while the resin swung 39–68%, and a
  // held lye at 9.6% gave superfat 1.6–8.2%. On by default: the partner row is worked out per run to keep the base's index.
  const follow = (nonPct.length || typeof _asmDoeBaseFollowOf !== 'function') ? null : _asmDoeBaseFollowOf(rows, idOf, factorIds, balId);
  if (follow) {
    follow.on = st.baseFollow !== false;
    follow.levels = _asmDoeFollowLevels(follow, st.followAt);
    // The room it takes at its highest level (the balance's limit): about in proportion to the index.
    const top = follow.num ? Math.max(...follow.levels) / follow.target : follow.target / Math.min(...follow.levels);
    if (follow.on && Number.isFinite(top) && top > 0) follow.baseAmount *= top;
    follow.target = follow.levels[0];
  }
  const followId = follow && follow.on ? follow.id : '';
  const fixedRows = rows.filter(r => !factorIds.has(idOf(r)) && idOf(r) !== balId && idOf(r) !== followId);
  const fixedSum = fixedRows.reduce((a, r) => a + (parseFloat(r.amount) || 0), 0);
  const out = { f, rows, idOf, factorIds, balId, balName: balId ? _asmDoeEntityName(balId) : '', follow, followId, fixedRows, fixedSum, name: f.name || f.uid || 'base', converted, carry: converted ? converted.carry : [] };
  if (!rows.length) out.error = `"${out.name}" has no composition rows to hold.`;
  else if (carryWhy.length) out.error = `"${out.name}" can't be a base: ${esc(carryWhy.join('; '))}. Fix that on the formula, or import its rows as factors instead.`;
  else if (nonPct.length) out.error = `"${out.name}" can't be a base: ${esc(convertWhy || `${nonPct.length} row${nonPct.length === 1 ? '' : 's'} not in %`)}. Fix that on the formula, or import its rows as factors instead.`;
  // A soap written by oil weight with an oil as the balance (dogfood 25 Dec: coconut typed as 150 g ran at 148.6–149.7,
  // and the shea and water held fixed moved too, so each read as a driver of hardness): the oils add up to their
  // weight, every other row keeps its amount, and the lye moves only the total.
  if (!out.error && balId && typeof _asmDoeBasisOf === 'function') {
    const bs = _asmDoeBasisOf(st, out), ids = new Set(bs.refIds || []);
    if (bs.kind === 'oils' && ids.has(balId)) {
      const amt = r => parseFloat(r.amount) || 0, oils = rows.filter(r => ids.has(idOf(r)));
      out.oils = { ids, total: oils.reduce((a, r) => a + amt(r), 0), held: oils.filter(r => fixedRows.includes(r)).reduce((a, r) => a + amt(r), 0) };
    }
  }
  return out;
}
// What the base's balance row takes in one run: what the oils leave of their weight (soap), else what is left of 100%.
function _asmDoeBalAmount(base, row, factors, followAmt) {
  const sum = (factors || []).reduce((a, f) => a + (base.oils && !base.oils.ids.has(f.id) ? 0 : (Number(row[f.id]) || 0)), 0);
  return base.oils ? base.oils.total - base.oils.held - sum : 100 - base.fixedSum - sum - (followAmt || 0);
}
// How the runs are written (DF-1215b E2/S3, Jun 15 Dec: "adjust DOE basis based on formula type and make sure user
// knows can pick"). The design works in wt% of the mix; a run is then written as
//   wt      wt% of the formula (the default, and anything without a reacting pair);
//   parts   parts per 100 of one row: a 2K system's resin at 100, hardener and additions in parts (phr), written as grams
//           of a 100 g resin batch, so totals are free to move with the additions;
//   oils    grams, with the oils at the base's oil weight (1000 g when the base is in %): how soapmakers write a soap.
// Auto picks by the base's chemistry; the Base box says what it picked and lets you change it.
// The amount a formula written by weight was in (DF-1216b, Jun: "if the formula is specified in units, should we provide
// an option to do it in % or formula units?" → yes): its unit and total, so the runs can be written back in it. From the
// base, or with no base from the formula whose rows were imported as factors. A unit that isn't a mass reads as grams.
function _asmDoeAmountOf(A, b) {
  const st = A || _asmDoeGen;
  let totalG = null, unit = '';
  if (b && !b.error && b.converted && b.converted.totalG > 0) { totalG = b.converted.totalG; unit = b.converted.unit; }
  else if (!b && !st.baseFormulaId && st.importAmt && st.importAmt.totalG > 0) { totalG = st.importAmt.totalG; unit = st.importAmt.unit; }
  if (!(totalG > 0)) return null;
  const u0 = String(unit || '').trim().toLowerCase(), u = _ASM_DOE_MASS_TO_G[u0] ? u0 : 'g';
  return { unit: u, total: +(totalG / _ASM_DOE_MASS_TO_G[u]).toPrecision(6) };
}
// What a basis's numbers are: parts, grams (a soap's oils) or the formula's own unit.
function _asmDoeBasisUnit(bs) {
  return !bs || bs.kind === 'wt' ? '%' : bs.kind === 'parts' ? 'parts' : bs.kind === 'amount' ? bs.unitLabel : bs.kind === 'rows' ? 'each row\u2019s unit' : 'g';
}
function _asmDoeRowUnitsOf(A, b) {
  const st = A || _asmDoeGen;
  if (b && !b.error && b.converted && b.converted.rowUnits) return b.converted.rowUnits;
  if (!b && !st.baseFormulaId && st.importAmt && st.importAmt.rowUnits) return st.importAmt.rowUnits;
  return null;
}
function _asmDoeBasisChoices(b, A) {
  const out = [{ kind: 'wt', label: 'wt% of the formula' }];
  // Written by amount: the runs can go back in its unit at its size, the default unless its chemistry picks below.
  const own = _asmDoeAmountOf(A, b);
  if (own) out.push({ kind: 'amount', target: own.total, dfltTarget: own.total, unitLabel: own.unit, label: 'weight, at a run size' });
  // Rows in more than one unit, or by volume (kg and mL): each run row back in the unit the formula writes it in.
  const ru = own ? _asmDoeRowUnitsOf(A, b) : null;
  const ruMixed = ru && (new Set(Object.values(ru).map(x => x.unit.toLowerCase())).size > 1 || Object.values(ru).some(x => _ASM_DOE_MASS_TO_G[x.unit.toLowerCase()] == null));
  if (ruMixed) out.push({ kind: 'rows', target: own.total, dfltTarget: own.total, unitLabel: own.unit, rowUnits: ru, label: 'each row in its own unit (kg, mL…)' });
  const dflt = ruMixed ? 'rows' : own ? 'amount' : 'wt';
  if (!b || !b.rows || !b.rows.length || typeof flRxPairsFor !== 'function' || typeof flRxRowEq !== 'function') return { out, auto: dflt };
  let pair = null;
  try { const found = flRxPairsFor(b.rows); pair = found.length ? found[0].pair : null; } catch (_) {}
  if (!pair) return { out, auto: dflt, why: '' };
  let eq = new Map();
  try { eq = flRxRowEq(b.rows, new Set([...pair.num, ...pair.den])); } catch (_) {}
  const den = new Set(pair.den), amt = r => parseFloat(r.amount) || 0;
  const onDen = b.rows.map((r, i) => ((eq.get(i) || []).some(x => den.has(x.group)) ? r : null)).filter(Boolean);
  if (pair.soap) {
    const oilIds = onDen.map(b.idOf), oilPct = onDen.reduce((t, r) => t + amt(r), 0);
    if (oilIds.length && oilPct > 0) {
      const g = b.converted && b.converted.totalG ? +(b.converted.totalG * oilPct / 100).toFixed(1) : 1000;
      out.push({ kind: 'oils', refIds: oilIds, target: g, dfltTarget: g, unitLabel: 'g', label: 'grams, by oil weight' });
      return { out, auto: 'oils', why: 'a soap' };
    }
    return { out, auto: dflt, why: '' };
  }
  const ref = onDen.slice().sort((x, y) => amt(y) - amt(x))[0];
  if (ref && amt(ref) > 0) {
    const nm = _asmDoeEntityName(b.idOf(ref));
    out.push({ kind: 'parts', refIds: [b.idOf(ref)], target: 100, label: `parts per 100 ${nm}` });
    // Neutralizing an acid in a waterborne mix is still written in wt%; a 2K pair is written in parts.
    return { out, auto: pair.key === 'amine:cooh' ? dflt : 'parts', why: pair.key === 'amine:cooh' ? '' : `a 2K ${pair.label.toLowerCase().includes('epoxy') ? 'epoxy' : 'system'}` };
  }
  return { out, auto: dflt, why: '' };
}
function _asmDoeBasisOf(A, b) {
  const st = A || _asmDoeGen;
  const ch = _asmDoeBasisChoices(b, st);
  const want = st.basis || ch.auto;
  let pick = ch.out.find(o => o.kind === want) || ch.out[0];
  // A run size you set (Jun 16 Dec: "written to scale up to xxx gram"): the whole run (amount) or its oils (soap).
  // A kg formula can run on the bench in g: the unit you pick, its default size converted.
  const _bu = String(st.basisUnit || '').toLowerCase();
  if ((pick.kind === 'amount' || pick.kind === 'rows') && _bu && _ASM_DOE_MASS_TO_G[_bu] && _bu !== pick.unitLabel) {
    const f = _ASM_DOE_MASS_TO_G[pick.unitLabel] / _ASM_DOE_MASS_TO_G[_bu];
    pick = { ...pick, unitLabel: _bu, target: +(pick.target * f).toPrecision(9), dfltTarget: +(pick.dfltTarget * f).toPrecision(9) };
  }
  const sz = parseFloat(st.basisSize);
  if ((pick.kind === 'amount' || pick.kind === 'rows' || pick.kind === 'oils') && sz > 0) pick = { ...pick, target: sz };
  // Rows by weight follow the run size's unit (500 g runs read 405 g, not 0.41 kg); rows by volume go to mL when the
  // size is in g, so a bench run is weighed and dispensed in bench units (Jun 16 Dec).
  if (pick.kind === 'rows' && pick.rowUnits && pick.unitLabel !== ((ch.out.find(o => o.kind === 'rows') || {}).unitLabel)) {
    const su = pick.unitLabel, small = (_ASM_DOE_MASS_TO_G[su] || 1) < 1000, ru = {};
    Object.entries(pick.rowUnits).forEach(([id, x]) => {
      const u = x.unit.toLowerCase();
      if (_ASM_DOE_MASS_TO_G[u] != null) ru[id] = { unit: su, gPer: _ASM_DOE_MASS_TO_G[su] };
      else if (small && _ASM_DOE_VOL_TO_ML[u] != null && u !== 'ml') ru[id] = { unit: 'mL', gPer: x.gPer / _ASM_DOE_VOL_TO_ML[u] };
      else ru[id] = x;
    });
    pick = { ...pick, rowUnits: ru };
  }
  return { ...pick, auto: !st.basis || st.basis === ch.auto, autoKind: ch.auto, why: ch.why || '', choices: ch.out };
}
// Grams as weighed: 2 decimals from 10 up (150, not 150.001), 3 below.
function _asmDoeWeighed(v) { return +v.toFixed(Math.abs(v) >= 10 ? 2 : 3); }
// A run's composition in the chosen basis: its % rows scaled so the reference rows reach the target, in grams.
// Counted rows (a wick) and anything not in % are left as they are; nothing to scale against → unchanged.
function _asmDoeToBasis(comp, basis) {
  if (!basis || basis.kind === 'wt' || !Array.isArray(comp)) return comp;
  // In the formula's own unit at its size: every % row times total ÷ 100, so typed amounts come out exactly.
  // Each row in its own unit: grams of the run (size in g ÷ 100 × %), then ÷ that row's grams per unit (DF-1216c).
  if (basis.kind === 'rows') {
    const gk = basis.target * (_ASM_DOE_MASS_TO_G[String(basis.unitLabel || 'g').toLowerCase()] || 1) / 100, ru = basis.rowUnits || {};
    return comp.map(c => {
      if (!_asmDoeIsPctUnit(c.unit)) return c;
      const g = (parseFloat(c.amount) || 0) * gk, u = ru[c.ingredientId || c.formulationId];
      return u && u.gPer > 0 ? { ...c, amount: +(g / u.gPer).toFixed(4), unit: u.unit } : { ...c, amount: +g.toFixed(4), unit: 'g' };
    });
  }
  if (basis.kind === 'amount') {
    const ka = basis.target / 100;
    return comp.map(c => _asmDoeIsPctUnit(c.unit) ? { ...c, amount: +((parseFloat(c.amount) || 0) * ka).toFixed(4), unit: basis.unitLabel } : c);
  }
  const ids = new Set(basis.refIds || []), idOf = c => c.ingredientId || c.formulationId;
  const pct = c => _asmDoeIsPctUnit(c.unit);
  const refSum = comp.filter(c => pct(c) && ids.has(idOf(c))).reduce((t, c) => t + (parseFloat(c.amount) || 0), 0);
  if (!(refSum > 0)) return comp;
  const k = basis.target / refSum;
  return comp.map(c => pct(c) ? { ...c, amount: _asmDoeWeighed((parseFloat(c.amount) || 0) * k), unit: 'g' } : c);
}
// The scale that writes one run (a map id → wt%) in the chosen basis: target ÷ the run's reference rows (varied, balance
// or held from the base). null when the basis is wt% or nothing to scale against. The unit says what the numbers are.
function _asmDoeBasisScale(basis, base, r, fid) {
  if (basis && basis.kind === 'rows') {
    const gk = basis.target * (_ASM_DOE_MASS_TO_G[String(basis.unitLabel || 'g').toLowerCase()] || 1) / 100, u = fid && (basis.rowUnits || {})[fid];
    return u && u.gPer > 0 ? { k: gk / u.gPer, unit: u.unit } : { k: gk, unit: 'g' };   // no row: grams (the Total too)
  }
  if (basis && basis.kind === 'amount') return { k: basis.target / 100, unit: basis.unitLabel };   // one scale, no reference row
  if (!basis || basis.kind === 'wt' || !base || base.error) return null;
  const ids = new Set(basis.refIds || []);
  let ref = 0;
  ids.forEach(id => {
    const v = r && Number.isFinite(Number(r[id])) ? Number(r[id]) : null;
    if (v != null) { ref += v; return; }
    const row = (base.rows || []).find(x => base.idOf(x) === id);
    if (row && _asmDoeIsPctUnit(row.unit)) ref += parseFloat(row.amount) || 0;
  });
  if (!(ref > 0)) return null;
  return { k: basis.target / ref, unit: basis.kind === 'parts' ? 'parts' : 'g' };   // 'amount' returned above
}
// The scale at the base itself (DF-1216 "starts in weights, writes in the same units"): what 1% of the mix is in the
// runs' unit when nothing has moved. Ranges typed in grams or parts are turned into % with it, and shown back with it,
// so a 400 g oil typed as 360–440 g is the same number both ways. null under wt%.
function _asmDoeBaseUnitScale(A, b, fid) {
  if (b && b.error) return null;
  if (!b && !(A || _asmDoeGen).importAmt) return null;
  const bs = _asmDoeBasisOf(A, b);
  if (bs.kind === 'wt') return null;
  const sc = _asmDoeBasisScale(bs, b, null, fid);
  return sc && sc.k > 0 ? { k: sc.k, unit: sc.unit, target: bs.target, kind: bs.kind } : null;
}
// What a factor is actually WRITTEN as across the runs, in the basis unit: each run rescales to its reference (oils at
// 1000 g), so a varied oil with nothing to balance it lands away from its typed range (DF-1216: "About 360–440 g" over
// runs at 371–427 g). From the previewed runs when there are some, else from the corners of the factor box.
// A gram or parts amount as typed back: 1 decimal from 100 up or when it is that close, else 2 (439.99 reads 440).
function _asmDoeUnitShow(v) {
  const one = +v.toFixed(1);   // 89.99 from a % range reads 90, as it was weighed
  return Math.abs(v) >= 100 || (Math.abs(v - one) < 0.015 && Math.abs(v - one) < 5e-4 * Math.abs(v)) ? one : +v.toFixed(2);   // 14.29 is not 14.3
}
function _asmDoeWrittenRange(A, b, fid) {
  const bs = _asmDoeBasisOf(A, b);
  if (bs.kind === 'wt' || !fid) return null;
  let runs = (A._lastRuns || []).filter(r => r && Number.isFinite(Number(r[fid])));
  if (!runs.length) {
    const facs = (A.factors || []).filter(f => f.id && f.id !== b.balId && Number.isFinite(+f.low) && Number.isFinite(+f.high) && f.low !== '' && f.high !== '');
    if (!facs.some(f => f.id === fid) || facs.length > 10) return null;
    const followRow = b.followId ? b.rows.find(r => b.idOf(r) === b.followId) : null;
    const followAmt = followRow ? (parseFloat(followRow.amount) || 0) : 0;
    runs = [];
    for (let m = 0; m < (1 << facs.length); m++) {
      const r = {};
      facs.forEach((f, j) => { r[f.id] = (m >> j) & 1 ? +f.high : +f.low; });
      if (b.followId) r[b.followId] = followAmt;
      if (b.balId) r[b.balId] = _asmDoeBalAmount(b, r, facs, followAmt);
      runs.push(r);
    }
  }
  let lo = Infinity, hi = -Infinity;
  runs.forEach(r => { const sc = _asmDoeBasisScale(bs, b, r, fid); if (!sc) return; const v = Number(r[fid]) * sc.k; if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } });
  return Number.isFinite(lo) ? { lo, hi, unit: bs.kind === 'rows' ? (_asmDoeBasisScale(bs, b, null, fid) || {}).unit : _asmDoeBasisUnit(bs) } : null;
}
// A balance the base picked is picked again when the factors change (DF-1216: a soap imported with every row as a
// factor had no oil left to balance; trimmed to two oils it still said "none", so the oils floated off 1000 g).
function _asmDoeGenRepickBalance() {
  const A = _asmDoeGen;
  if (A && A.baseFormulaId && A.baseBalanceAuto) A.baseBalanceId = _asmDoeBaseDefaultBalance(A);
}
// Every row of a formula written by amount as a factor (DF-1216b): the runs can be written in its unit at its size.
// "kg, mL, and L": the units a formula's rows are written in, when they mix.
function _asmDoeRowUnitList(bs) {
  const r = ((bs.choices || []).find(o => o.kind === 'rows') || {}).rowUnits;
  if (!r) return '';
  const us = [...new Set(Object.values(r).map(x => x.unit))];
  return us.length < 3 ? us.join(' and ') : `${us.slice(0, -1).join(', ')}, and ${us[us.length - 1]}`;
}
function _asmDoeGenImportBasisHtml() {
  const A = _asmDoeGen, bs = _asmDoeBasisOf(A, null);
  if (!bs || bs.choices.length < 2) return '';
  const opts = bs.choices.map(o => `<option value="${esc(o.kind)}"${o.kind === bs.kind ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
  return `<div class="asm-doegen-import-basis" style="margin-top:8px;padding:7px 10px;border:1px solid var(--border);border-radius:10px;font-size:11.5px;color:var(--dk-text-2, #334155);display:flex;align-items:center;gap:8px;flex-wrap:wrap">
      <span class="asm-doegen-base-bal asm-doegen-basis"><span class="asm-doegen-lbl">Runs written as</span>
        <select data-fl-form-dd="asis" class="asm-toolbar-select" onchange="_asmDoeGenSetBasis(this.value)">${opts}</select>${_asmDoeGenSizeHtml(bs)}</span>
      <span style="flex-basis:100%;color:var(--dk-muted, #64748b)">${esc(A.importAmt.name || 'The formula')} is written in ${esc(_asmDoeRowUnitList(bs) || _asmDoeBasisUnit(bs.choices.find(o => o.kind === 'amount')))}. ${bs.kind === 'amount' ? `Ranges are typed in ${esc(bs.unitLabel)}, or % on a row.` : bs.kind === 'rows' ? 'Ranges are typed in each row\u2019s unit, or % on a row.' : 'Ranges and runs are in wt%.'}</span>
    </div>`;
}
// "Picked for a soap. Ranges are typed in grams, or % on a row." One sentence pair, said once.
function _asmDoeBasisNote(bs) {
  return [bs.kind === bs.autoKind ? (bs.why ? `Picked for ${esc(bs.why)}.` : '') : 'Your pick.',
    bs.kind !== 'wt' ? `Ranges are typed in ${bs.kind === 'oils' ? 'grams' : esc(_asmDoeBasisUnit(bs))}, or % on a row.` : ''].filter(Boolean).join(' ');
}
// "at [500] g": the run size, beside the pick; blank or the default goes back to the formula's own size.
function _asmDoeGenSizeHtml(bs) {
  if (!bs || (bs.kind !== 'amount' && bs.kind !== 'rows' && bs.kind !== 'oils')) return '';
  const u = esc(bs.unitLabel || 'g'), mine = Math.abs(bs.target - bs.dfltTarget) > 1e-9;
  return `<span class="asm-doegen-size">${bs.kind === 'oils' ? 'oils at' : 'at'}
      <input type="number" min="0" step="any" value="${esc(String(+(+bs.target).toPrecision(6)))}" aria-label="${bs.kind === 'oils' ? 'Oil weight per run' : 'Run size'}" onchange="_asmDoeGenSetBasisSize(this.value)"> ${bs.kind === 'amount' || bs.kind === 'rows' ? _asmDoeGenSizeUnitHtml(bs) : u}${mine ? ` <button type="button" class="asm-doegen-size-reset" onclick="_asmDoeGenSetBasisSize('')">${bs.kind === 'oils' ? 'formula' : 'formula size'}: ${esc(String(bs.dfltTarget))} ${u}</button>` : ''}</span>`;
}
function _asmDoeGenSizeUnitHtml(bs) {
  const us = ['g', 'kg'];
  const own = ((bs.choices || []).find(o => o.kind === 'amount') || {}).unitLabel;   // rows share it
  if (own && !us.includes(own)) us.push(own);
  if (!us.includes(bs.unitLabel)) us.push(bs.unitLabel);
  return `<select data-fl-form-dd="asis" class="asm-toolbar-select asm-doegen-size-unit" aria-label="Run size unit" onchange="_asmDoeGenSetBasisUnit(this.value)">${us.map(x => `<option value="${esc(x)}"${x === bs.unitLabel ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>`;
}
// Switching g ⇄ kg keeps the size you set, converted.
function _asmDoeGenSetBasisUnit(v) {
  const A = _asmDoeGen, was = _asmDoeBasisOf(A, A.baseFormulaId ? _asmDoeBaseInfo(A) : null);
  const sz = parseFloat(A.basisSize);
  A.basisUnit = v || '';
  if (sz > 0 && _ASM_DOE_MASS_TO_G[was.unitLabel] && _ASM_DOE_MASS_TO_G[v]) A.basisSize = +(sz * _ASM_DOE_MASS_TO_G[was.unitLabel] / _ASM_DOE_MASS_TO_G[v]).toPrecision(9);
  _asmDoeGenAfterBaseChange();
}
function _asmDoeGenSetBasisSize(v) {
  const n = parseFloat(v);
  _asmDoeGen.basisSize = n > 0 ? n : '';
  _asmDoeGenAfterBaseChange();
}
function _asmDoeGenBasisHtml(b) {
  const bs = _asmDoeBasisOf(_asmDoeGen, b);
  if (bs.choices.length < 2 && bs.kind === 'wt') return '';
  const opts = bs.choices.map(o => `<option value="${esc(o.kind)}"${o.kind === bs.kind ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
  // The balance is a reference row (PPG at 100 parts, an oil in a soap) while a factor is not: each run rescales to the
  // reference, so the written amounts drift from the typed ranges (DF-1216 P1). Say so; oils balancing oils don't drift.
  const refs = new Set(bs.refIds || []);
  const drift = bs.kind !== 'wt' && !b.oils && b.balId && refs.has(b.balId) && (_asmDoeGen.factors || []).some(x => x.id && !refs.has(x.id));
  const note = b.converted ? '' : _asmDoeBasisNote(bs);   // a base written by amount says it on its one row below (Jun 16 Dec)
  const driftTxt = drift ? `With ${esc(b.balName)} as the balance, the ${bs.kind === 'parts' ? 'parts' : 'grams'} drift from these ranges: pick ${bs.kind === 'parts' ? 'none or the solvent' : 'another balance'} to keep them.` : '';
  return `<span class="asm-doegen-base-bal asm-doegen-basis"><span class="asm-doegen-lbl">Runs written as</span>
        <select data-fl-form-dd="asis" class="asm-toolbar-select" onchange="_asmDoeGenSetBasis(this.value)">${opts}</select>${_asmDoeGenSizeHtml(bs)}</span>
      ${note ? `<span style="color:var(--dk-muted, #64748b)">${note}</span>` : ''}${driftTxt ? `<span class="asm-doegen-basis-drift" style="color:var(--dk-amber-fg, #b45309)">${driftTxt}</span>` : ''}`;
}
function _asmDoeGenSetBasis(v) {
  _asmDoeGen.basis = v || '';
  _asmDoeGen.basisSize = ''; _asmDoeGen.basisUnit = '';   // each pick starts at the formula's own size and unit
  // A balance the base picked follows the basis (parts: not the reference row); one you picked stays.
  if (_asmDoeGen.baseBalanceAuto) _asmDoeGen.baseBalanceId = _asmDoeBaseDefaultBalance(_asmDoeGen);
  _asmDoeGenAfterBaseChange();
}

// The base row that follows the varied rows to hold the base's index: the one held row on the reacting pair's lye /
// hardener / isocyanate side (num), else the one on the other side. null when nothing reacts, the moving rows (factors
// and balance) carry none of the pair's groups, or two held rows could follow (no guessing which).
function _asmDoeBaseFollowOf(rows, idOf, factorIds, balId) {
  if (typeof flRxPairsFor !== 'function' || typeof flRxRowEq !== 'function') return null;
  try {
    const found = flRxPairsFor(rows);
    if (!found.length || found[0].index == null) return null;
    const { pair, index } = found[0];
    const num = new Set(pair.num), den = new Set(pair.den);
    const eq = flRxRowEq(rows, new Set([...num, ...den]));
    const side = (i, s) => (eq.get(i) || []).some(x => s.has(x.group));
    const moving = (r) => factorIds.has(idOf(r)) || idOf(r) === balId;
    if (!rows.some((r, i) => moving(r) && eq.has(i))) return null;
    const held = (s) => rows.map((r, i) => (!moving(r) && side(i, s) ? i : -1)).filter(i => i >= 0);
    const n = held(num), d = held(den);
    const i = n.length === 1 ? n[0] : (!n.length && d.length === 1 ? d[0] : -1);
    if (i < 0) return null;
    const id = idOf(rows[i]);
    return { id, name: _asmDoeEntityName(id), pair, num: n.length === 1, target: index, baseIndex: index, baseAmount: parseFloat(rows[i].amount) || 0 };
  } catch (e) { return null; }
}
// The index the partner holds (DF-1222: degree of neutralization could not be a factor, and varying the polymer and
// the base each on its own ran from 13 to 115%). One value sets it for every run; several ("40, 60, 80") make every
// run once at each. As typed: %, an index, or a soap's superfat. Nothing usable = the base formula's own.
function _asmDoeFollowLevels(fo, text) {
  const out = [];
  String(text == null ? '' : text).split(/[,;\s]+/).forEach(t => {
    const v = parseFloat(t);
    const x = fo.pair.soap ? 100 - v : v;
    if (Number.isFinite(x) && x > 0 && x <= 1000 && !out.includes(x) && out.length < 8) out.push(x);
  });
  return out.length ? out : [fo.baseIndex];
}
function _asmDoeFollowCount(A) {
  const b = _asmDoeBaseInfo(A || _asmDoeGen);
  return b && !b.error && b.followId && b.follow.levels ? b.follow.levels.length : 1;
}
// Several levels of the index with nothing else varied (dogfood 25 Dec: a superfat trial at 3, 6, and 9% still asked
// for a factor) is a design by itself: one run at each. Full factorial only.
function _asmDoeFollowAlone(A) {
  const st = A || _asmDoeGen;
  return st.designType === 'full' && !(st.factors || []).some(f => f.id) && _asmDoeFollowCount(st) > 1;
}
function _asmDoeFollowShown(fo, x) {
  const v = typeof flRxShown === 'function' ? flRxShown(fo.pair, x) : x;
  return typeof flRxFmtIndex === 'function' ? flRxFmtIndex(v) : String(+(+v).toFixed(1));
}
function _asmDoeGenSetFollowAt(v) {
  _asmDoeGen.followAt = String(v || '').trim();
  _asmDoeGenAfterBaseChange();
}
// Both sides of the reaction varied, each on its own: the index swings with them. Say how far, and offer to set the
// index instead (the base-side factor goes back to following).
function _asmDoeRxBoth(b, A) {
  if (!b || b.error || b.follow || typeof flRxPairsFor !== 'function') return null;
  try {
    const st = A || _asmDoeGen, found = flRxPairsFor(b.rows);
    if (!found.length || found[0].index == null) return null;
    const pair = found[0].pair, eq = flRxRowEq(b.rows, new Set([...pair.num, ...pair.den]));
    const facs = (st.factors || []).filter(f => f.id && f.low !== '' && f.high !== '' && Number.isFinite(+f.low) && Number.isFinite(+f.high));
    const on = s => facs.filter(f => b.rows.some((r, i) => b.idOf(r) === f.id && (eq.get(i) || []).some(x => s.includes(x.group))));
    const n = on(pair.num), d = on(pair.den), both = [...new Set([...n, ...d])];
    if (n.length !== 1 || !d.length || both.length > 8) return null;
    let lo = Infinity, hi = -Infinity;
    for (let m = 0; m < (1 << both.length); m++) {
      const at = new Map(both.map((f, j) => [f.id, (m >> j) & 1 ? +f.high : +f.low]));
      const v = flRxEval(pair, _flRxRows(b.rows.map(r => (at.has(b.idOf(r)) ? { ...r, amount: at.get(b.idOf(r)) } : r)))).index;
      if (v != null && Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    }
    if (!(hi > lo * 1.1)) return null;
    return { pair, lo, hi, id: n[0].id, name: _asmDoeEntityName(n[0].id) };
  } catch (e) { return null; }
}
function _asmDoeGenRxInstead(id) {
  const A = _asmDoeGen;
  A.factors = (A.factors || []).filter(f => f.id !== id);
  if (!A.factors.length) A.factors = [{ id: '', low: 0, high: 100, unit: '%' }];
  A.baseFollow = true;
  _asmDoeGenAfterBaseChange();
}
function _asmDoeGenRxNoteHtml(b) {
  const x = _asmDoeRxBoth(b);
  const wrap = h => `<div class="asm-doegen-rxnote" style="flex-basis:100%;font-size:11.5px;color:var(--dk-amber-fg, #92400e)">${h}</div>`;
  if (x) {
    const v = [_asmDoeFollowShown(x, x.lo), _asmDoeFollowShown(x, x.hi)], u = x.pair.unit || (x.pair.soap ? '%' : '');
    if (x.pair.soap) v.reverse();
    return wrap(`${esc(x.pair.label)} ranges from ${esc(v[0])}${u} to ${esc(v[1])}${u} with both varied. <button type="button" class="btn btn-secondary btn-sm" onclick="_asmDoeGenRxInstead('${escJsAttr(x.id)}')">Set it instead</button>`);
  }
  // A polymer or a base with no acid or amine value: nothing follows, so say why.
  if (!b.follow && b.factorIds.size && typeof flRxMissingGroups === 'function' && typeof _flRxMissGroupsHtml === 'function') {
    const h = _flRxMissGroupsHtml(flRxMissingGroups(b.rows));
    if (h) return wrap(h);
  }
  return '';
}
// The follower's amount for one run: a bisection on its amount (the balance, when set, gives way as it grows), through
// the same rows the formula page reads. null when no amount reaches the base's index.
function _asmDoeFollowAmount(base, row, factors) {
  const fo = base && base.follow;
  if (!fo || !fo.on || typeof flRxEval !== 'function' || typeof _flRxRows !== 'function') return null;
  const ids = new Set(factors.map(f => f.id));
  const room = base.balId ? (base.oils ? base.oils.total : _asmDoeBalAmount(base, row, factors, 0)) : 100;
  const oilBal = base.oils ? _asmDoeBalAmount(base, row, factors, 0) : null;   // the oils don't give way to the lye
  const compAt = (a) => {
    const comp = base.rows.map(r => {
      const id = base.idOf(r), o = { ...r, unit: 'wt%' };
      if (ids.has(id)) o.amount = Number(row[id]);
      else if (id === fo.id) o.amount = a;
      else if (id === base.balId) o.amount = oilBal != null ? oilBal : room - a;
      return o;
    });
    const inBase = new Set(base.rows.map(base.idOf));
    factors.forEach(f => { if (!inBase.has(f.id)) comp.push({ ingredientId: f.id, amount: Number(row[f.id]), unit: 'wt%' }); });
    return comp;
  };
  const want = Number.isFinite(row._rx) ? row._rx : fo.target;
  const g = (a) => { const v = flRxEval(fo.pair, _flRxRows(compAt(a))).index; return v == null ? NaN : v - want; };
  const run = () => {
    let lo = 0, hi = Math.max(0, room), glo = g(lo), ghi = g(hi);
    if (!Number.isFinite(glo)) { lo = 1e-6; glo = g(lo); }
    if (!(Number.isFinite(glo) && Number.isFinite(ghi)) || glo * ghi > 0) return null;
    for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2, gm = g(mid); if (!Number.isFinite(gm)) break; if (gm * glo > 0) { lo = mid; glo = gm; } else hi = mid; }
    return +((lo + hi) / 2).toFixed(base.oils ? 6 : 3);
  };
  try { return typeof _tpWithSubMemo === 'function' ? _tpWithSubMemo(run) : run(); } catch (e) { return null; }
}
// "the Amine H : epoxy index at 99.7", "superfat at 5%".
function _asmDoeFollowWhat(fo) {
  if (!fo) return '';
  const v = typeof flRxShown === 'function' ? flRxShown(fo.pair, fo.target) : fo.target;
  const t = typeof flRxFmtIndex === 'function' ? flRxFmtIndex(v) : String(+(+v).toFixed(1));
  if (fo.levels && fo.levels.length > 1) return `${fo.pair.soap ? 'superfat' : fo.pair.label} at ${fo.levels.map(x => _asmDoeFollowShown(fo, x)).join(', ')}${fo.pair.unit || (fo.pair.soap ? '%' : '')}`;
  return fo.pair.soap ? `superfat at ${t}%` : `the ${/ index\b/i.test(fo.pair.label) ? fo.pair.label : fo.pair.label + ' index'} at ${t}${fo.pair.unit || ''}`;
}
function _asmDoeGenFollowHtml(b) {
  const fo = b && b.follow;
  if (!fo) return '';
  return `<label class="asm-doegen-follow" style="flex-basis:100%;display:flex;align-items:center;justify-content:flex-start;gap:6px;margin:0;cursor:pointer;font-size:11.5px;font-weight:400;color:inherit;text-align:left">
      <input type="checkbox" style="width:auto;margin:0;flex:none"${fo.on ? ' checked' : ''} onchange="_asmDoeGenSetFollow(this.checked)">
      <span><strong>${esc(fo.name)}</strong> follows, keeping ${esc(fo.pair.label)}${fo.on ? ' at' : ` at ${esc(_asmDoeFollowShown(fo, fo.baseIndex))}${esc(fo.pair.unit || (fo.pair.soap ? '%' : ''))} in every run`}</span></label>
    ${fo.on ? `<div class="asm-doegen-follow-at" style="flex-basis:100%;display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:0 0 0 20px;font-size:11.5px">
      <input type="text" inputmode="decimal" aria-label="${esc(fo.pair.label)} to hold" value="${esc(fo.levels.map(x => _asmDoeFollowShown(fo, x)).join(', '))}" onchange="_asmDoeGenSetFollowAt(this.value)" style="width:110px;font-size:12px;text-transform:none;letter-spacing:0"> ${esc(fo.pair.unit || (fo.pair.soap ? '%' : ''))}
      <span style="color:var(--dk-muted, #64748b)">${fo.levels.length > 1 ? `Every run is made at each of ${fo.levels.length}.` : `To test several, type ${fo.pair.soap ? '3, 5, 8' : fo.pair.unit ? '40, 60, 80' : '90, 100, 110'}.`}</span></div>` : ''}`;
}
function _asmDoeGenSetFollow(on) {
  _asmDoeGen.baseFollow = !!on;
  _asmDoeGenAfterBaseChange();
}
// A choice crossed with the design (dogfooding 3 Dec: "wick as a DOE factor"). A held base row (a wick, a fragrance)
// can be swapped for other ingredients of the same function: every run is made once per choice, so a 6-run design on
// three wicks makes 18. Not a number to vary, so it adds no factor: the runs differ only in which ingredient that row
// names, and the matrix reads it as that ingredient's column.
function _asmDoeSwapCands(b) {
  if (!b || b.error || !b.f) return [];
  const inBase = new Set(b.rows.map(b.idOf).concat((b.carry || []).map(b.idOf)));
  const fnOf = (i) => String((i && i.function) || '').trim().toLowerCase();
  return b.fixedRows.concat(b.carry || []).map(r => {
    const id = b.idOf(r);
    const ing = r.ingredientId ? (db.ingredients || []).find(x => x.id === id) : null;
    const fn = fnOf(ing);
    if (!fn) return null;
    const alts = (db.ingredients || []).filter(x => x && x.id !== id && !inBase.has(x.id) && !x._trashed && !x.deletedAt && fnOf(x) === fn)
      .sort((x, y) => String(x.name || '').localeCompare(String(y.name || ''), undefined, { numeric: true })).slice(0, 8).map(x => x.id);
    return alts.length ? { rowId: id, alts } : null;
  }).filter(Boolean);
}
// The choice in effect: the base row and every ingredient a run may name there, its own first. null when none is picked.
function _asmDoeSwapInfo(A, b) {
  const st = A || _asmDoeGen;
  const sw = st.swap;
  if (!sw || !sw.rowId || !Array.isArray(sw.ids) || !sw.ids.length) return null;
  const c = _asmDoeSwapCands(b === undefined ? _asmDoeBaseInfo(st) : b).find(x => x.rowId === sw.rowId);
  if (!c) return null;
  const picked = sw.ids.filter(id => c.alts.includes(id));
  return picked.length ? { rowId: sw.rowId, ids: [sw.rowId, ...picked] } : null;
}
// "3 wicks": the row's function, else "choices".
function _asmDoeSwapNoun(A) {
  const sw = _asmDoeSwapInfo(A);
  const ing = sw ? (db.ingredients || []).find(x => x.id === sw.rowId) : null;
  const fn = String((ing && ing.function) || '').trim().toLowerCase();
  return fn && !/\s/.test(fn) ? (fn.endsWith('s') ? fn : fn + 's') : 'choices';
}
function _asmDoeSwapCount(A) { const s = _asmDoeSwapInfo(A); return s ? s.ids.length : 1; }
function _asmDoeGenToggleSwap(rowId, altId) {
  const A = _asmDoeGen;
  const cur = (A.swap && A.swap.rowId === rowId) ? A.swap.ids.slice() : [];   // one row at a time
  const i = cur.indexOf(altId);
  if (i >= 0) cur.splice(i, 1); else cur.push(altId);
  A.swap = cur.length ? { rowId, ids: cur } : null;
  A._lastPreview = null; A._lastRuns = null;
  _asmDoeGenAfterBaseChange();
}
// The balance to fill each run with: water when the recipe has a real amount of it (at least half the largest), or a
// binder at 32.8% takes the swing from water at 31.4%. Otherwise the largest. cands: [{ id, a }].
function _asmDoePickBalance(cands) {
  const largest = (cands || []).reduce((m, c) => (!m || c.a > m.a ? c : m), null);
  if (!largest) return null;
  const water = cands.filter(c => _ASM_DOE_WATER_NAME.test(_asmDoeEntityName(c.id)) && c.a >= largest.a / 2).sort((x, y) => y.a - x.a)[0];
  return water || largest;
}
// How many factors set the run count. A balance is derived, not varied, so it adds no runs ("64 formulas", then 32 on
// Preview). A D-optimal count is yours and a simplex blends them all, so those keep them all.
function _asmDoeRunFactorCount(A, factors) {
  const all = factors.length;
  if (!A.mixtureMode || !A.balanceFactorId || A.designType === 'dopt' || A.designType === 'simplex') return all;
  return factors.filter(f => f.id !== A.balanceFactorId).length;
}
// The best balance in a base: its water, or its largest row that isn't being varied (_asmDoePickBalance).
function _asmDoeBaseDefaultBalance(A) {
  const st = A || _asmDoeGen;
  const f = (db.formulations || []).find(x => x.id === st.baseFormulaId);
  if (!f) return '';
  const factorIds = new Set((st.factors || []).filter(x => x.id).map(x => x.id));
  const cands = [];
  // The base as wt% (grams, mL and pieces converted, a wick carried aside: 26z), so 350 g of apple outranks 100 mL of
  // acid by weight, not by the raw number.
  const info = _asmDoeBaseInfo(st), rows = info && !info.error ? info.rows : (f.composition || []);
  // A soap's water and lye are set by the lye (concentration, superfat), not left over (DF-1215b S5: the balance
  // defaulted to the lye water): its largest oil balances. The row that follows the index is never the default either.
  let soapSkip = null;
  try {
    const pr = typeof flRxPairsFor === 'function' ? flRxPairsFor(rows) : [];
    if (pr.length && pr[0].pair.soap && typeof flRxRowEq === 'function') {
      const eq = flRxRowEq(rows, new Set(['base'])), ingOf = id => (db.ingredients || []).find(i => i.id === id);
      soapSkip = new Set(rows.filter((r, i) => eq.has(i) || ((ingOf(r.ingredientId) || {}).cas === '7732-18-5') || _ASM_DOE_WATER_NAME.test(_asmDoeEntityName(r.ingredientId || r.formulationId))).map(r => r.ingredientId || r.formulationId));
    }
  } catch (_) {}
  // Written in parts (a 2K system, DF-1216 P1): the reference row (PPG at 100 parts) can't balance, or every run rescales
  // and the parts drift from the typed ranges (TMP 3–6% gave 5.7–19.6 parts against "About 8–12"). The solvent or
  // q.s. row balances when there is one; else none, so totals move with the additions as parts do.
  let partsSkip = null;
  try {
    const bs = info && !info.error ? _asmDoeBasisOf(st, info) : null;
    if (bs && bs.kind === 'parts') {
      partsSkip = new Set(bs.refIds || []);
      const fid = info.follow ? info.follow.id : '';
      const solv = rows.filter(r => {
        const id = r && (r.ingredientId || r.formulationId);
        if (!id || factorIds.has(id) || partsSkip.has(id) || id === fid || !_asmDoeIsPctUnit(r.unit)) return false;
        return _asmDoeIsSolventRow(r);
      }).map(r => ({ id: r.ingredientId || r.formulationId, a: parseFloat(r.amount) || 0 })).sort((x, y) => y.a - x.a)[0];
      return solv ? solv.id : '';
    }
  } catch (_) {}
  rows.forEach(r => {
    const id = r && (r.ingredientId || r.formulationId);
    if (!id || factorIds.has(id) || (soapSkip && soapSkip.has(id))) return;
    cands.push({ id, a: parseFloat(r.amount) || 0 });
  });
  const best = _asmDoePickBalance(cands);
  return best ? best.id : '';
}
// A row that is there to fill: marked q.s., water, or an ingredient whose function leads with "Solvent" (butyl acetate,
// xylene). Glycerin's "Humectant / solvent" and a coalescent don't count: they are there for what they do.
function _asmDoeIsSolventRow(r) {
  if (!r) return false;
  if (/^balance|q\.?s\.?|^solvent/i.test(String(r.role || '').trim())) return true;
  const id = r.ingredientId || r.formulationId;
  if (_ASM_DOE_WATER_NAME.test(_asmDoeEntityName(id))) return true;
  const ing = r.ingredientId ? (db.ingredients || []).find(i => i.id === r.ingredientId) : null;
  if (!ing) return false;
  if (ing.cas === '7732-18-5') return true;
  const lead = String(ing.function || '').split(/[\/,;(|]/)[0].trim();
  return /\bsolvent\b/i.test(lead);
}
// Run names continue from the highest number already used with this prefix, so a
// second design doesn't make a second DOE-001. A run named for its choice ("DOE-025 · Cotton wick W-8", 26v) counts too.
function _asmDoeNameStart(prefix) {
  const re = new RegExp('^' + String(prefix || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\d+)(?: · .*)?$');
  let max = 0;
  (db.formulations || []).forEach(f => { const m = re.exec(String(f.name || '')); if (m) max = Math.max(max, parseInt(m[1], 10) || 0); });
  return max + 1;
}
function _asmDoeRunName(prefix, start, i, total) {
  const pad = Math.max(3, String(start + Math.max(1, total) - 1).length);
  return `${prefix}${String(start + i).padStart(pad, '0')}`;
}
// Central composite: where the axial points land. Outside low/high by α (the classic,
// "circumscribed" placement) they can pass 0 or, for a percentage, 100 — impossible
// amounts. Returns the factors that would, with the value they'd reach.
function _asmDoeCcdOverflow(factors, alpha, inscribed) {
  if (inscribed) return [];
  const a = Math.max(1, +alpha || 1);
  const out = [];
  (factors || []).forEach(f => {
    const lo = +f.low, hi = +f.high;
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return;
    const c = (lo + hi) / 2, h = Math.abs(hi - lo) / 2;
    const min = c - a * h, max = c + a * h;
    if (min < -1e-9) out.push({ id: f.id, value: min, limit: 0 });
    else if (_asmDoeIsPctUnit(f.unit) && max > 100 + 1e-9) out.push({ id: f.id, value: max, limit: 100 });
  });
  return out;
}
// Simplex-Lattice inside component ranges: the lattice spans the region above the lows
// (each component = its low + a share of what the lows leave, "L-pseudocomponents").
// That region is only a simplex when every high reaches low + (100 − Σ lows); a high
// below that cuts the triangle and the lattice's corner runs fall outside it.
function _asmDoeSimplexShortfall(factors) {
  const lows = factors.map(f => Math.max(0, +f.low || 0));
  const R = 100 - lows.reduce((a, b) => a + b, 0);
  if (R <= 1e-9) return { R, short: [] };
  const short = [];
  factors.forEach((f, i) => { const need = lows[i] + R; if (+f.high < need - 1e-6) short.push({ id: f.id, high: +f.high, need }); });
  return { R, short };
}
// Problems with the design as configured, beyond the mixture checks: errors stop
// Generate, warnings only show above the plot. { level, lead, msg, step }.
// What stops this design being built at all, whatever the rules allow. "Feasible" and the run count are estimates that
// don't know about these: a Simplex-Lattice on a base read "Feasible, Will create 10, Strong" under "can't be built" (Jun, 6 Nov).
function _asmDoeBlockingIssues(A) {
  const st = A || _asmDoeGen;
  const out = [];
  try {
    const feas = _asmDoeMixtureFeasibilityIssue(st);
    if (feas && feas.level === 'error') out.push({ ...feas, lead: 'This design can’t be built' });
    _asmDoeDesignIssues(st).forEach(x => { if (x.level === 'error') out.push(x); });
  } catch (_) {}
  return out;
}
// The Preview button while something blocks the design: it still answers a click, with the reason.
function _asmDoePreviewBtnAttrs() {
  const b = _asmDoeBlockingIssues(_asmDoeGen)[0];
  return b ? `style="background:var(--bg-soft);border:1px solid var(--border);color:var(--text-muted);font-weight:600" data-doe-blocked="1" data-tip="${esc(`Can’t preview yet: ${b.lead}`)}"`
    : `style="background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #93c5fd);color:var(--dk-blue-fg, #1d4ed8);font-weight:600" data-tip="Plot the runs without creating anything"`;
}

// The page's Generate button says the same (Jun: green under "Can't be built yet"). A click still answers, with the reason.
function _asmDoeGenerateBtnClass() {
  return 'btn btn-doe-cta btn-doe-cta-alt asm-doegen-generate' + (_asmDoeBlockingIssues(_asmDoeGen).length ? ' asm-doe-gen-blocked' : '');
}
function _asmDoeGenerateBtnTip() {
  const b = _asmDoeBlockingIssues(_asmDoeGen)[0];
  return b ? `Can’t generate yet: ${b.lead}` : 'Create the formulas and open them in Analyze';
}

function _asmDoeDesignIssues(A) {
  const st = A || _asmDoeGen;
  const out = [];
  const facs = (st.factors || []).filter(f => f.id && Number.isFinite(parseFloat(f.low)) && Number.isFinite(parseFloat(f.high)))
    .map(f => ({ ...f, low: +f.low, high: +f.high }));
  const nameOf = (id) => _asmDoeEntityName(id);
  // Low = high: Generate refused it, but the card still read "Adequate".
  const flat = facs.filter(f => f.low === f.high && !(st.mixtureMode && f.id === st.balanceFactorId));
  if (flat.length) out.push({ level: 'error', lead: 'Nothing varies', step: 2, msg: `${flat.slice(0, 3).map(f => esc(nameOf(f.id))).join(', ')}${flat.length > 3 ? ` and ${flat.length - 3} more` : ''}: low and high are the same. Widen the range.` });
  const base = _asmDoeBaseInfo(st);
  if (base && base.error) out.push({ level: 'error', lead: 'Base formula', msg: base.error, step: 2 });
  if (base && !base.error) {
    if (st.designType === 'simplex' || (st.designType === 'dopt' && _asmDoeIsMixtureModel(st.doptModel))) {
      out.push({ level: 'error', lead: 'Base formula', step: 1, msg: `${st.designType === 'simplex' ? 'Simplex-Lattice' : 'A mixture (Scheffé) model'} designs a whole blend from its own components, so it can't sit on a base formula. Pick another design type, or remove the base.` });
    }
    const nonPctF = facs.filter(f => !_asmDoeIsPctUnit(f.unit));
    if (nonPctF.length) out.push({ level: 'error', lead: 'Base formula', step: 2, msg: `With a base formula the factors are in % too — "${nameOf(nonPctF[0].id)}" is in ${esc(String(nonPctF[0].unit))}.` });
    if (base.fixedSum > 100 + 1e-6) out.push({ level: 'error', lead: 'Base formula', step: 2, msg: `The rows held from "${esc(base.name)}" already add up to ${base.fixedSum.toFixed(2)}% — over 100%, so nothing is left for the factors.` });
    // Written in grams or parts, the total is meant to move (DF-1216: "won't total 100%" was noise on a soap in grams).
    // Grams on the oils still need the oils held at their weight, or each run rescales and the grams drift: say that.
    const _nbBs = !base.balId && facs.length ? _asmDoeBasisOf(st, base) : null;
    if (_nbBs && _nbBs.kind === 'oils') {
      const refs = new Set(_nbBs.refIds || []);
      if (facs.some(f => refs.has(f.id))) out.push({ level: 'warn', lead: 'No balance', step: 2, msg: `Nothing keeps the oils at ${_nbBs.target} g, so each run is rescaled to it and the oil grams move off your ranges. Pick an oil to balance.` });
    } else if (_nbBs && _nbBs.kind === 'wt') {
      const lo = base.fixedSum + facs.reduce((a, f) => a + f.low, 0), hi = base.fixedSum + facs.reduce((a, f) => a + f.high, 0);
      out.push({ level: 'warn', lead: 'No balance', step: 2, msg: `Without a balance the runs won't total 100% — they'll range ${lo.toFixed(1)}–${hi.toFixed(1)}%. Pick the base row (usually water) that absorbs the difference.` });
    }
  }
  if (st.designType === 'ccd') {
    const ctl = (st.mixtureMode && st.balanceFactorId) ? facs.filter(f => f.id !== st.balanceFactorId) : facs;
    const over = _asmDoeCcdOverflow(ctl, st.alpha, st.ccdInscribed);
    if (over.length) {
      const list = over.slice(0, 3).map(o => `${nameOf(o.id)} to ${Math.abs(o.value) < 0.01 ? +o.value.toPrecision(2) : o.value.toFixed(2)}${o.limit === 100 ? '%' : ''}`).join(', ');
      out.push({ level: 'error', lead: 'Axial points out of range', step: 3, msg: `A central composite puts its axial points α = ${(+st.alpha || 1).toFixed(3)} × beyond each low/high, which takes ${list}${over.length > 3 ? ` and ${over.length - 3} more` : ''} — an amount can't go below 0${over.some(o => o.limit === 100) ? ' or past 100%' : ''}. In step 3 set Axial points to "Inside low–high", or α to 1 (face-centered), or narrow those ranges.` });
    }
  }
  if (st.designType === 'simplex' && facs.length >= 2) {
    const { R, short } = _asmDoeSimplexShortfall(facs);
    if (R <= 1e-9) out.push({ level: 'error', lead: 'No room for a blend', step: 2, msg: 'The component lows already add up to 100%, so every run would be the same blend. Lower some lows.' });
    else if (short.length) {
      const list = short.slice(0, 3).map(x => `${nameOf(x.id)} stops at ${x.high} but needs ${+x.need.toFixed(3)}`).join('; ');
      out.push({ level: 'error', lead: 'Ranges cut the blend triangle', step: 2, msg: `Simplex-Lattice spreads its runs over the blends above your lows, so each component must be allowed up to its low + ${+R.toFixed(3)}% (what the lows leave): ${list}. Raise those highs, or use D-optimal${(typeof hasFeature === 'function' && hasFeature('doe.generator.advanced')) ? '' : ' (Pro)'} with Mixture mode on, which designs inside any ranges.` });
    }
  }
  // 0–100% on a factor: some runs have none of it and some are nothing but it.
  const full = facs.filter(f => _asmDoeIsPctUnit(f.unit) && f.low <= 0 && f.high >= 100 && !(st.mixtureMode && f.id === st.balanceFactorId));
  if (full.length && st.designType !== 'simplex' && !(st.designType === 'dopt' && _asmDoeIsMixtureModel(st.doptModel))) {
    out.push({ level: 'warn', lead: 'Range of 0–100%', step: 2, msg: `${full.slice(0, 3).map(f => `"${nameOf(f.id)}"`).join(', ')} ${full.length === 1 ? 'is' : 'are'} set to 0–100%, so some runs would have none of it and some would be all of it. Set the range you'd actually use.` });
  }
  // No base, no mixture, in %: each run holds only the factors.
  if (!base && !_asmDoeIsMixtureDesign(st) && !(st.designType === 'dopt' && _asmDoeIsMixtureModel(st.doptModel)) && facs.length && facs.every(f => _asmDoeIsPctUnit(f.unit))) {
    const lo = facs.reduce((a, f) => a + f.low, 0), hi = facs.reduce((a, f) => a + f.high, 0);
    // Every row of a formula written by amount, written back in its unit (DF-1216b): each run is the whole recipe, and
    // its total moves with the factors as it would on the bench. Mixture mode holds it at the formula's size.
    const _ib = st.importAmt ? _asmDoeBasisOf(st, null) : null;
    if (_ib && (_ib.kind === 'amount' || _ib.kind === 'rows')) {
      const k = _ib.target / 100, r1 = v => +(v * k).toPrecision(4);
      out.push({ level: 'info', lead: 'Totals move', step: 2, msg: `Each run is the whole recipe${_ib.kind === 'rows' ? ' by weight' : ` in ${_ib.unitLabel}`}, totalling ${r1(lo)}–${r1(hi)} ${_ib.unitLabel}. Turn on Mixture mode to hold every run at ${_ib.target} ${_ib.unitLabel}.` });   // the renderer escapes msg
    } else out.push({ level: 'warn', lead: 'Partial formulas', step: 2, msg: `Each run will hold only these ${facs.length} ingredient${facs.length === 1 ? '' : 's'}, totalling ${lo.toFixed(1)}–${hi.toFixed(1)}%. Pick a base formula above to hold the rest of the recipe, or turn on Mixture mode.` });
  }
  return out;
}

// A long plain sum read short (Jun, 22 Oct: "this looks so crowded"): "Water + Glycerin + … (9 names) ≤ 81" became
// a paragraph, twice. Four or more terms, all ×1: "All 9 factors together ≤ 81" when they are every factor, else
// "9 factors together ≤ 81". Anything else, and every short rule, reads as _asmDoeConstraintLabel. The full form
// goes in the tooltip.
function _asmDoeConstraintShort(c, nameOf, nFactors) {
  const t = (c && c.terms) || [];
  if (t.length < 4 || c.ratioGroup || t.some(x => (+x.coef || 0) !== 1)) return _asmDoeConstraintLabel(c, nameOf);
  const op = c.op === '>=' ? '≥' : c.op === '==' ? '=' : '≤';
  return `${nFactors && t.length === nFactors ? 'All ' : ''}${t.length} factors together ${op} ${+(+c.rhs || 0).toFixed(6)}`;
}

// Human-readable form, e.g. "Water + Glycerin ≤ 40". Used by the constraint
// list, the feasibility read-out and the refusal message, so they can never
// describe the same rule three different ways.
function _asmDoeConstraintLabel(c, nameOf) {
  const name = nameOf || ((id) => _asmDoeEntityName(id));
  // Ratio rows read as ratios. The editor deliberately never shows the −3
  // coefficient, so no message derived from the same row should either.
  if (c && c.ratioGroup && c.ratioRole && (c.terms || []).length === 2) {
    const bound = -(+c.terms[1].coef || 0);
    const rel = c.ratioRole === 'lo' ? 'at least' : 'at most';
    return `${name(c.terms[0].id)} : ${name(c.terms[1].id)} ${rel} ${+bound.toFixed(6)}:1`;
  }
  const parts = ((c && c.terms) || []).map((t, i) => {
    const coef = +t.coef || 0;
    const sign = coef < 0 ? '−' : (i ? '+' : '');
    const mag  = Math.abs(coef);
    const num  = (mag === 1) ? '' : `${+mag.toFixed(c.asWeighed ? 2 : 6)}·`;
    return `${sign ? sign + ' ' : ''}${num}${name(t.id)}`;
  });
  const op = c && c.op === '>=' ? '≥' : c && c.op === '==' ? '=' : '≤';
  return `${parts.join(' ')} ${op} ${+(+(c && c.rhs) || 0).toFixed(6)}`;
}


// Scan existing formulations for usage of an ingredient. Returns
// { min, max, mean, n } across observed composition amounts, or null
// if the ingredient is unused (or doesn't have numeric amounts).
function _asmDoeGenObservedRange(ingredientId) {
  if (!ingredientId) return null;
  const amounts = [];
  (db.formulations || []).forEach(f => {
    // Use _asmIngredientMap so usage via sub-formulas is counted too —
    // a leaf reached only through a nested formula should still inform
    // the suggested range.
    const v = (typeof _asmIngredientMap === 'function') ? _asmIngredientMap(f).get(ingredientId) : null;
    if (v != null && Number.isFinite(v)) amounts.push(v);
  });
  if (!amounts.length) return null;
  const min = Math.min(...amounts);
  const max = Math.max(...amounts);
  const mean = amounts.reduce((a, b) => a + b, 0) / amounts.length;
  return { min, max, mean, n: amounts.length };
}

// Which ingredients make GOOD DOE factors, ranked. A factor is only worth
// varying if the data shows it already varies: an ingredient held at one level
// across every formulation is a constant, not a factor, and one seen in a single
// formulation gives no range to reason about. We score the rest by how much they
// swing proportionally (relative spread) weighted by how broadly they're used,
// so a pigment that ranges 8–14% across many formulas outranks a preservative
// pinned at 0.2%.
//
// One pass over the formulation tree (via _asmIngredientMap, which flattens
// sub-formulas), accumulating amounts per ingredient — far cheaper than calling
// _asmDoeGenObservedRange once per ingredient, which would rebuild every map k times.
//
// `projectId` (optional) scopes the tally to one project's formulations, so Suggest
// can rank variation within a product family instead of across the whole library —
// which stops it proposing ingredients that never actually co-occur.
// `projectId` may also be an ARRAY of formulations — the Design Space's "DOE
// Matrix selection" scope ranks over exactly the formulas the matrix shows.
function _asmDoeGenFactorCandidates(projectId, includeBases) {
  const forms = Array.isArray(projectId) ? projectId
    : (db.formulations || []).filter(f => !projectId || f.projectId === projectId);
  const byId = new Map();
  forms.forEach(f => {
    const map = (typeof _asmIngredientMap === 'function') ? _asmIngredientMap(f) : null;
    if (!map) return;
    map.forEach((v, id) => {
      if (v == null || !Number.isFinite(v)) return;
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push(v);
    });
  });
  const ingName = new Map((db.ingredients || []).map(i => [i.id, i.name]));
  const cand = [];
  const scoreOf = (amounts) => {
    const min = Math.min(...amounts), max = Math.max(...amounts);
    const spread = max - min;
    if (spread <= 0.01) return null;             // effectively constant — not a factor
    const mean = amounts.reduce((a, b) => a + b, 0) / amounts.length;
    const rel = mean > 0 ? spread / mean : 0;
    return { obs: { min, max, mean, n: amounts.length }, spread, rel, score: rel * Math.log2(1 + amounts.length) };
  };
  byId.forEach((amounts, id) => {
    if (amounts.length < 2) return;              // need ≥2 uses to see any range
    const name = ingName.get(id) || (String(id).startsWith('pc:') && typeof _asmDsIngName === 'function' ? _asmDsIngName(id, true) : '');
    if (!name) return;                           // ingredient was since deleted (pc: = a pasted amount column, 36m)
    const s = scoreOf(amounts);
    if (s) cand.push({ id, name, ...s });
  });
  // Sub-formula bases, ranked the same way but on their DOSAGE across the
  // formulations that nest them (a premix dosed at varying amounts is worth
  // varying in a DOE). Kept out of the default set so the dropdown's "Varies"
  // group stays ingredient-only — Suggest opts in via includeBases.
  if (includeBases) {
    const baseAmounts = new Map();
    forms.forEach(f => {
      // Its share of the parent as wt% (a premix at 25 g of 250 g = 10%), not the raw number: a gram recipe beside a %
      // one pooled 25 with 10 (3 Dec). A parent that can't be weighed gives nothing.
      const comp = (f.composition || []).filter(c => c && (c.ingredientId || c.formulationId));
      const allPct = comp.every(c => _asmDoeIsPctUnit(c.unit));
      const fr = allPct || typeof _rowWtFractionsWithin !== 'function' ? null : _rowWtFractionsWithin(f, []);
      if (fr && !fr.some(x => x > 0)) return;
      comp.forEach((c, i) => {
      if (!c.formulationId) return;
      const amt = fr ? fr[i] * 100 : parseFloat(c.amount);
      if (!Number.isFinite(amt)) return;
      if (!baseAmounts.has(c.formulationId)) baseAmounts.set(c.formulationId, []);
      baseAmounts.get(c.formulationId).push(amt);
      });
    });
    const formName = new Map((db.formulations || []).map(f => [f.id, f.name]));
    baseAmounts.forEach((amounts, id) => {
      if (amounts.length < 2) return;
      const name = formName.get(id);
      if (!name) return;
      const s = scoreOf(amounts);
      if (s) cand.push({ id, name, isBase: true, ...s });
    });
  }
  cand.sort((a, b) => b.score - a.score);
  return cand;
}

// A DOE factor is normally an ingredient, but a sub-formula ("base" — a premix,
// masterbatch, or concentrate used as a component) can be dosed as one factor too:
// its amount is a single lever while its internal ratios stay fixed. These resolvers
// let the rest of the generator treat either kind by id.
function _asmDoeFactorIsBase(id) {
  if (!id) return false;
  return !(db.ingredients || []).some(i => i.id === id) && (db.formulations || []).some(f => f.id === id);
}
function _asmDoeEntityName(id) {
  const ing = (db.ingredients || []).find(i => i.id === id);
  if (ing) return ing.name || '?';
  const f = (db.formulations || []).find(x => x.id === id);
  return (f && f.name) || '?';
}
// Formulation ids actually used as a sub-formula (component) somewhere. A "base"
// is, by definition, a sub-formula that gets nested — so these are the real bases
// worth offering as factors, rather than every formulation in the library.
function _asmDoeUsedAsBaseIds() {
  const used = new Set();
  (db.formulations || []).forEach(f => (f.composition || []).forEach(c => { if (c && c.formulationId) used.add(c.formulationId); }));
  return used;
}

// Leaf-ingredient footprint of a factor: an ingredient covers only itself; a base
// covers every leaf ingredient it flattens to. Two factors whose footprints overlap
// are confounded — the shared ingredient's effective level moves through both.
function _asmDoeFactorFootprint(id) {
  if (!_asmDoeFactorIsBase(id)) return new Set([id]);
  const f = (db.formulations || []).find(x => x.id === id);
  if (!f) return new Set([id]);
  const map = (typeof _asmIngredientMap === 'function') ? _asmIngredientMap(f) : new Map();
  return new Set(map.keys());
}

// Format an observed min–max as a percent range, with just enough decimals that
// the two ends stay distinguishable. Trace ingredients (a real 0.00–0.02% swing)
// otherwise both round to "0.0" and read as a meaningless "0.0–0.0%".
function _asmDoeGenFmtPctRange(min, max) {
  for (const d of [1, 2, 3]) {
    const a = min.toFixed(d), b = max.toFixed(d);
    if (a !== b) return `${a}–${b}%`;
  }
  return `${+min.toFixed(3)}%`;   // one formula, one amount: no range
}

// ---- Per-row factor picker: a type-to-filter combobox ----------------------
// Replaces a flat <select> so a large ingredient library is searchable (native
// selects only prefix-match). One shared open-state — only one row's list is open
// at a time. Same three groups as before: varying ingredients (with range) on top,
// other ingredients, then the real sub-formula bases. `selectedId` always stays in
// the base list so a chosen base can't vanish from its own picker.
let _asmDoeFacPick = { row: -1, q: '', hi: -1, open: false, list: [] };

// The full, grouped option set for a row (independent of query). Ordered so the
// list reads candidates → other ingredients → bases.
function _asmDoeFacPickItems(selectedId) {
  const cand = _asmDoeGenFactorCandidates();
  const goodIds = new Set(cand.map(c => c.id));
  const usedIds = _asmDoeUsedAsBaseIds();
  const items = [];
  cand.forEach(c => items.push({ id: c.id, name: c.name, sub: _asmDoeGenFmtPctRange(c.obs.min, c.obs.max), group: 'Varies across your formulas' }));
  (db.ingredients || []).filter(i => !goodIds.has(i.id)).slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    .forEach(i => items.push({ id: i.id, name: i.name, group: goodIds.size ? 'Other ingredients' : 'Ingredients' }));
  (db.formulations || []).filter(f => usedIds.has(f.id) || f.id === selectedId).slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    .forEach(f => items.push({ id: f.id, name: `${f.name}${f.version ? ' v' + f.version : ''}`, group: 'Sub-formulas (dose as a base)', isBase: true }));
  return items;
}

function _asmDoeFacPickMatches(selectedId, q) {
  const all = _asmDoeFacPickItems(selectedId);
  const s = (q || '').trim().toLowerCase();
  if (!s) return all;
  return all.filter(it => it.name.toLowerCase().includes(s));
}

// One highlight (.hi) that the mouse and the arrow keys both move (31b; hover used to light a second blue row).
// Hover only flips classes — never re-render on hover (that detaches the row the click is landing on; learned the
// hard way on the import combobox).
function _asmDoeFacPickEnsureStyle() {
  if (document.getElementById('asm-doegen-facpick-style')) return;
  const s = document.createElement('style');
  s.id = 'asm-doegen-facpick-style';
  s.textContent = '.asm-doegen-facpick-opt.hi{background:var(--dk-blue-bg, #eff6ff)}';
  document.head.appendChild(s);
}
// Only a real pointer move counts: rows the arrow keys scroll under a still pointer must not take the highlight.
function _asmDoeFacPickHover(e, row) {
  const list = e.currentTarget || document.getElementById('asm-doegen-facpick-list-' + row);
  const xy = e.clientX + ',' + e.clientY; if (!list || list._flXY === xy) return; list._flXY = xy;
  const opt = e.target && e.target.closest && e.target.closest('.asm-doegen-facpick-opt');
  if (!opt) return;
  const idx = +opt.getAttribute('data-idx'); if (!(idx >= 0) || idx === _asmDoeFacPick.hi) return;
  _asmDoeFacPick.hi = idx;
  list.querySelectorAll('.asm-doegen-facpick-opt').forEach(n => n.classList.toggle('hi', n === opt));
}

function _asmDoeFacPickRender(row) {
  const el = document.getElementById('asm-doegen-facpick-list-' + row);
  if (!el) return;
  _asmDoeFacPickEnsureStyle();
  if (!_asmDoeFacPick.open || _asmDoeFacPick.row !== row) { el.style.display = 'none'; return; }
  const f = _asmDoeGen.factors[row];
  const CAP = 500;
  const matches = _asmDoeFacPickMatches(f && f.id, _asmDoeFacPick.q);
  const shown = matches.slice(0, CAP);
  _asmDoeFacPick.list = shown;
  el.style.display = 'block';
  // Add the typed name as a new ingredient (dogfood 11 Dec: a new user's first DOE stopped at "No ingredient matches").
  const _q = (_asmDoeFacPick.q || '').trim();
  const _exact = _q && (db.ingredients || []).some(i => (i.name || '').trim().toLowerCase() === _q.toLowerCase());
  let addHtml = _q && !_exact && typeof createIngredient === 'function'
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.aef318490b", { defaultValue: "<div class=\"asm-doegen-facpick-add\" role=\"option\" onmousedown=\"event.preventDefault();_asmDoeFacPickCreate({{p0}})\" style=\"padding:6px 10px;cursor:pointer;font-size:12.5px;color:var(--primary);border-top:1px solid var(--border)\">+ New ingredient \"{{p1}}\"</div>", p0: row, p1: esc(_q) }) : (`<div class="asm-doegen-facpick-add" role="option" onmousedown="event.preventDefault();_asmDoeFacPickCreate(${row})"
        style="padding:6px 10px;cursor:pointer;font-size:12.5px;color:var(--primary);border-top:1px solid var(--border)">+ New ingredient "${esc(_q)}"</div>`))
    : '';
  // Examples that fit, as the formula picker offers them (dogfood 15 Dec: only "+ New ingredient" here).
  let exHtml = '';
  if (_q && typeof _fmExampleHits === 'function') {
    if (typeof _ingExCache !== 'undefined' && !_ingExCache && typeof _ingExLoad === 'function') {
      _ingExLoad().then(() => { if (_asmDoeFacPick.open && _asmDoeFacPick.row === row && (_asmDoeFacPick.q || '').trim() === _q) _asmDoeFacPickRender(row); });
    } else {
      const hits = _fmExampleHits(_q);
      if (hits.length) exHtml = `<div style="padding:5px 10px 2px;font-size:9.5px;font-weight:700;color:var(--dk-faint, #94a3b8);letter-spacing:.04em;text-transform:uppercase;border-top:1px solid var(--border)">From Examples, typical values filled in</div>` + hits.map(e =>
        `<div class="asm-doegen-facpick-add" role="option" onmousedown="event.preventDefault();_asmDoeFacPickCreate(${row},'${escJsAttr(e.key)}')" style="padding:5px 10px;cursor:pointer;font-size:12.5px;color:var(--primary)">+ ${esc(e.name)}${e.function ? ` <span style="color:var(--dk-faint, #94a3b8)">· ${esc(e.function)}</span>` : ''}</div>`).join('');
    }
  }
  addHtml = exHtml + addHtml;
  if (!shown.length) {
    el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.html.template.e89cccf067", { defaultValue: "<div style=\"padding:7px 10px;color:var(--dk-faint, #94a3b8);font-size:12px\">No ingredient or base matches \"{{p0}}\"</div>{{p1}}", p0: esc(_asmDoeFacPick.q), p1: addHtml }) : (`<div style="padding:7px 10px;color:var(--dk-faint, #94a3b8);font-size:12px">No ingredient or base matches "${esc(_asmDoeFacPick.q)}"</div>${addHtml}`));
    return;
  }
  let html = '', lastGroup = null;
  shown.forEach((it, idx) => {
    if (it.group !== lastGroup) {
      html += `<div style="padding:5px 10px 2px;font-size:9.5px;font-weight:700;color:var(--dk-faint, #94a3b8);letter-spacing:.04em;text-transform:uppercase">${esc(it.group)}</div>`;
      lastGroup = it.group;
    }
    html += `<div class="asm-doegen-facpick-opt${idx === _asmDoeFacPick.hi ? ' hi' : ''}" role="option" data-idx="${idx}"
      onmousedown="event.preventDefault();_asmDoeFacPickChoose(${row},'${escJsAttr(it.id)}')"
      style="padding:5px 10px;cursor:pointer;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(it.name)}${it.sub ? ` <span style="color:var(--dk-faint, #94a3b8)">· ${esc(it.sub)}</span>` : ''}</div>`;
  });
  if (matches.length > CAP) html += (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.10b5d744c8", { defaultValue: "<div style=\"padding:5px 10px;color:var(--dk-faint, #94a3b8);font-size:11px;border-top:1px solid var(--border)\">Showing the first {{p0}} of {{p1}} — type to narrow</div>", p0: CAP, p1: matches.length }) : (`<div style="padding:5px 10px;color:var(--dk-faint, #94a3b8);font-size:11px;border-top:1px solid var(--border)">Showing the first ${CAP} of ${matches.length} — type to narrow</div>`));
  el.innerHTML = html + addHtml;
  const hi = el.querySelector('.asm-doegen-facpick-opt.hi');
  if (hi && hi.scrollIntoView) hi.scrollIntoView({ block: 'nearest' });   // the arrow keys keep it in view
}

function _asmDoeFacPickOpen(row) {
  _asmDoeFacPick.row = row; _asmDoeFacPick.q = ''; _asmDoeFacPick.hi = -1; _asmDoeFacPick.open = true;
  const inp = document.getElementById('asm-doegen-facpick-input-' + row);
  if (inp) inp.select();
  _asmDoeFacPickRender(row);
}
function _asmDoeFacPickFilter(row, q) {
  _asmDoeFacPick.row = row; _asmDoeFacPick.q = q; _asmDoeFacPick.open = true; _asmDoeFacPick.hi = -1;
  _asmDoeFacPickRender(row);
}
function _asmDoeFacPickClose(row) {
  setTimeout(() => {
    if (_asmDoeFacPick.row === row) _asmDoeFacPick.open = false;
    const el = document.getElementById('asm-doegen-facpick-list-' + row);
    if (el) el.style.display = 'none';
    // Reset the input to the current selection — the user may have typed a partial
    // query and then clicked away without picking.
    const inp = document.getElementById('asm-doegen-facpick-input-' + row);
    const f = _asmDoeGen.factors[row];
    if (inp && f) inp.value = f.id ? _asmDoeEntityName(f.id) : '';
  }, 120);
}
function _asmDoeFacPickChoose(row, id) {
  _asmDoeFacPick.open = false;
  const el = document.getElementById('asm-doegen-facpick-list-' + row);
  if (el) el.style.display = 'none';
  _asmDoeGenFactor(row, 'id', id);   // sets id, auto-fills observed range, re-renders the rows
}
function _asmDoeFacPickCreate(row, exampleKey) {
  const ex = exampleKey && typeof _ingExCache !== 'undefined' && _ingExCache ? (_ingExCache.ingredients || []).find(e => e.key === exampleKey) : null;
  const name = ex ? ex.name : (_asmDoeFacPick.q || '').trim();
  if (!name || typeof createIngredient !== 'function') return;
  const ing = createIngredient(ex && typeof _ingExRecord === 'function' ? _ingExRecord(ex) : { name });
  if (!ing || !ing.id) return;
  if (typeof toast === 'function') toast(ex ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.3aa611c22c", { defaultValue: "{{p0}} added from Examples, with its typical values", p0: name }) : (`${name} added from Examples, with its typical values`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.09e315abc7", { defaultValue: "{{p0}} added to Ingredients", p0: name }) : (`${name} added to Ingredients`)));
  _asmDoeFacPickChoose(row, ing.id);
}
function _asmDoeFacPickKey(e, row) {
  const list = _asmDoeFacPick.list || [];
  if (e.key === 'ArrowDown') { e.preventDefault(); _asmDoeFacPick.open = true; _asmDoeFacPick.hi = Math.min(list.length - 1, _asmDoeFacPick.hi + 1); _asmDoeFacPickRender(row); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); _asmDoeFacPick.hi = Math.max(0, _asmDoeFacPick.hi - 1); _asmDoeFacPickRender(row); }
  else if (e.key === 'Enter') { e.preventDefault(); const pick = list[_asmDoeFacPick.hi] || list[0]; if (pick) _asmDoeFacPickChoose(row, pick.id); else if ((_asmDoeFacPick.q || '').trim()) _asmDoeFacPickCreate(row); }
  else if (e.key === 'Escape') {
    _asmDoeFacPick.open = false; _asmDoeFacPickRender(row);
    const inp = document.getElementById('asm-doegen-facpick-input-' + row);
    const f = _asmDoeGen.factors[row];
    if (inp && f) inp.value = f.id ? _asmDoeEntityName(f.id) : '';
  }
}

function _asmDoeGenAskAI() {
  if (typeof hasFeature === 'function' && !hasFeature('ai.analysis')) {
    if (typeof proUpsell === 'function') proUpsell('ai.analysis');
    return;
  }
  // Close modal before any subsequent UI — key prompt and AI drawer both
  // need to render without a modal overlay blocking them.
  if (typeof closeModal === 'function') closeModal();
  if (typeof getGeminiKey === 'function' && !getGeminiKey()) {
    if (typeof promptGeminiKey === 'function') promptGeminiKey();
    else if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.44609d11ef", { defaultValue: "Set an AI key first. Open the AI assistant and click the settings icon." }) : ('Set an AI key first. Open the AI assistant and click the settings icon.')));
    return;
  }
  const A = _asmDoeGen;
  const filledFactors = (A.factors || []).filter(f => f.id);

  // Pull everything the app already knows so the AI doesn't ask for it back.
  const project = A.projectId ? (db.projects || []).find(p => p.id === A.projectId) : null;
  // Prefer ingredients actually used in this project's formulations; fall
  // back to the whole workspace ingredient list.
  const projForms = project ? (db.formulations || []).filter(f => f.projectId === A.projectId) : [];
  const projIngNames = (() => {
    if (!projForms.length) return [];
    const ids = new Set();
    projForms.forEach(f => (f.composition || []).forEach(c => { if (c.ingredientId) ids.add(c.ingredientId); }));
    return [...ids].map(id => (db.ingredients || []).find(i => i.id === id)?.name).filter(Boolean);
  })();
  const ingredientNames = projIngNames.length ? projIngNames : (db.ingredients || []).map(i => i.name).filter(Boolean);
  const paramNames = (db.parameters || [])
    .filter(p => !p.retired)
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    .map(p => p.name + (p.defaultUnit ? ` (${p.defaultUnit})` : ''))
    .filter(Boolean);
  const response = A.responseText || '';

  if (typeof openAiDrawer === 'function') openAiDrawer();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const inp = document.getElementById('gemini-input');
    if (!inp) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.6e3d2a02fe", { defaultValue: "AI assistant unavailable." }) : ('AI assistant unavailable.'))); return; }

    if (filledFactors.length >= 2) {
      // Factors explicitly chosen — auto-submit a fully-specified prompt.
      const factorDesc = filledFactors.map(f => {
        const nm = _asmDoeEntityName(f.id);
        return (nm && nm !== '?') ? `${nm} (${f.low}–${f.high} ${f.unit || '%'})` : null;
      }).filter(Boolean);
      // The form's whole state and the engine's verdict on it (24h, Jun 2026-10-14: "make sure Ask
      // AI's recommendation is consistent with formlab internal stats engine"). The old prompt
      // gave factors and a design-type code only, so the answer came from the model's general
      // knowledge: run counts, model terms and minimums that could disagree with the generator
      // beside it. Now the AI is asked for recommend_design, which the engine answers.
      const cap = Math.round(+A.maxRuns || 0);
      const _b = _asmDoeBaseInfo(A);
      const k = filledFactors.length;
      const TYPE = { full: 'Full factorial', pb: 'Plackett-Burman', ccd: 'Central composite', bbd: 'Box-Behnken', lhs: 'Latin hypercube', simplex: 'Simplex-lattice', dopt: 'D-optimal' };
      const MODEL = { linear: 'linear', quadratic: 'quadratic', 'quadratic-int': 'quadratic + interactions', 'scheffe-linear': 'Scheffé linear', 'scheffe-quadratic': 'Scheffé quadratic', 'scheffe-cubic': 'Scheffé special cubic' };
      const nNow = _asmDoeRunCount(A.designType, k, { centerPoints: A.centerPoints, nRuns: A.nRuns, simplexDegree: A.simplexDegree, doptRuns: A.doptRuns });
      const adqNow = nNow ? _asmDoeDesignAdequacy(A, k, nNow) : null;
      const balName = A.mixtureMode && A.balanceFactorId ? _asmDoeEntityName(A.balanceFactorId) : '';
      let prompt = `I'm designing a DOE in TTLab`;
      if (project) prompt += ` for the "${project.name}" project`;
      if (_b && !_b.error) prompt += ` on the base formula "${_b.name}"${_b.balId ? ` (balance: ${_b.balName})` : ''}`;
      prompt += ` with ${factorDesc.length} factors: ${factorDesc.join(', ')}.`;
      prompt += ` Mixture mode: ${A.mixtureMode ? `on${balName && balName !== '?' ? ` (balance ${balName})` : ''}` : 'off'}.`;
      if ((A.constraints || []).length) prompt += ` ${(A.constraints || []).length} constraint rule${(A.constraints || []).length === 1 ? '' : 's'} set.`;
      prompt += cap > 0 ? ` Run budget: ${cap} runs.` : ' No run budget set.';
      if ((+A.replicates || 1) > 1) prompt += ` Replicates per point: ${A.replicates}.`;
      if (response) prompt += ` Response to optimize: ${response}.`;
      prompt += ` Current setup: ${TYPE[A.designType] || A.designType}${A.designType === 'dopt' && MODEL[A.doptModel] ? ` (${MODEL[A.doptModel]} model)` : ''}, ${nNow} runs`;
      if (adqNow) prompt += adqNow.fits ? `; TTLab rates it ${adqNow.label}: enough for ${adqNow.fits} (${adqNow.fitsP} terms), ${adqNow.df} left for error` : `; TTLab rates it ${adqNow.label}`;
      prompt += `. Use the recommend_design action with these factors (and budget${A.mixtureMode ? ', mixture' : ''}${_b && !_b.error ? ', base' : ''}) so TTLab's design engine picks the design, model and run count — don't work those out yourself. Then explain its choice in plain words, and if it differs from my current setup, say why.`;
      inp.value = prompt;
      if (typeof handleGeminiSearch === 'function') handleGeminiSearch();
    } else if (ingredientNames.length || project) {
      // App has context — inject it so the AI doesn't need to ask back.
      let prompt = `I'm designing a DOE in TTLab`;
      if (project) {
        prompt += ` for the "${project.name}" project`;
        if (project.description) prompt += ` (${project.description})`;
      }
      prompt += '.';
      if (ingredientNames.length) {
        const listed = ingredientNames.slice(0, 20);
        prompt += ` Available ingredients: ${listed.join(', ')}${ingredientNames.length > 20 ? ` and ${ingredientNames.length - 20} more` : ''}.`;
      }
      if (paramNames.length) {
        prompt += ` Test methods in this workspace: ${paramNames.slice(0, 10).join(', ')}.`;
      }
      if (response) {
        prompt += ` I want to optimize: ${response}.`;
      }
      const _cap = Math.round(+A.maxRuns || 0);
      prompt += _cap > 0 ? ` Run budget: ${_cap} runs.` : ` No run budget set yet (if you need one, ask me; it goes in step 3 "Design parameters").`;
      prompt += ` Which ingredients should I vary as factors? Once they're settled, use the recommend_design action so TTLab's design engine picks the design and run count and pre-fills the generator form.`;
      inp.value = prompt;
      if (typeof handleGeminiSearch === 'function') handleGeminiSearch();
    } else {
      // No app context yet — leave an editable template.
      inp.value = 'I want to run a DOE to optimize [response, e.g. gloss or viscosity]. My key factors are [ingredient 1], [ingredient 2]. Run budget: ~[N] runs. Recommend the best design and pre-fill this generator.';
      inp.select();
    }
  }));
}

// One Generate surface (Jun, 13 Dec: "do we need two views? or full view is sufficient with router"). The Designer
// and the Design Space used to open this form in a dialog; laid over the Generate page it made a second copy of every
// field, and edits went to the page behind. They now route to the DOE Matrix's Generate tab with the form filled;
// Back returns to where they came from, and Generate lands on the new runs as it does from the page.
// Cancel (Jun, 13 Dec: "send to DOE", "Design the gap" want the dialog's way back): opened from the Designer or the
// Design Space, the page's footer has Cancel, which puts the matrix back on its tab and reopens where you were.
let _asmDoeGenRouting = false, _asmDoeGenCancel = null;
function asmOpenDoeGenerator(opts) {
  const o = opts || {};
  const A = _asmDoeGen;
  const fromView = o.from || (document.getElementById('asm-analyze-overlay') && typeof _asmAnalyze !== 'undefined' ? _asmAnalyze.view : null);
  const prevTab = asmInit().matrixTab || 'analyze';
  // Where closing the Designer / Design Space returns (Find by Results, the Dashboard): kept across the trip.
  const ret = typeof _asmAnalyze !== 'undefined' ? _asmAnalyze._dsReturnView || null : null;
  const origin = (typeof currentView !== 'undefined' && currentView !== 'doe-matrix') ? currentView : null;
  const reopen = o.onCancel || (fromView ? () => { _asmAnalyze.open = true; _asmAnalyze.view = fromView; _asmRenderAnalyze(); } : null);
  // Opened over another page (the Design Space on the Dashboard): Cancel goes back to that page and reopens it there.
  const back = !reopen ? null : origin
    ? () => { if (typeof goBack === 'function') goBack(); requestAnimationFrame(() => { reopen(); _asmAnalyze._dsReturnView = null; }); }
    : () => { reopen(); _asmAnalyze._dsReturnView = ret; };
  if (!A.factors.length) A.factors = [{ id: '', low: 0, high: 100, unit: '%' }];
  // A previous session's "quick add project" pane doesn't leak into a fresh open.
  A._quickAddProject = false;
  // If the previously-selected balance factor is no longer in the
  // factor list, clear it so the summary doesn't reference a ghost.
  if (A.balanceFactorId && !A.factors.some(f => f.id === A.balanceFactorId)) A.balanceFactorId = '';
  if (typeof closeModal === 'function' && document.getElementById('modal-backdrop')) closeModal();
  _asmDoeGenRouting = true;
  try {
    if (typeof currentView !== 'undefined' && currentView === 'doe-matrix') {
      setAsmMatrixTab('generate');
      // Back reopens where you were, as Cancel does: the entry setAsmMatrixTab just pushed carries the view.
      const h = fromView && typeof _navHistory !== 'undefined' ? _navHistory[_navHistory.length - 1] : null;
      if (h && h.view === 'doe-matrix' && h.params && h.params._restoreTab) { h.params._reopenAnalyze = fromView; h.params._reopenReturn = ret; }
    }
    else { if (document.getElementById('asm-analyze-overlay')) { _asmAnalyze._dsReturnView = null; asmCloseAnalyze(); }
      asmInit().matrixTab = 'generate'; navigate('doe-matrix'); }
  } finally { _asmDoeGenRouting = false; }
  // Sequential-DOE provenance: set when opened from a recommendation, after the tab change (which clears it on a
  // plain manual visit, so a hand-built design is never mis-tagged). Read at submit.
  A._sourceRecommendation = o.sourceRecommendation || null;
  _asmDoeGenCancel = back ? { prevTab, back, origin } : null;
  if (back && typeof renderDoeMatrix === 'function') renderDoeMatrix();   // draws the footer's Cancel
  try { document.getElementById('content')?.scrollTo?.(0, 0); window.scrollTo(0, 0); } catch (_) {}
}
function _asmDoeGenCancelRoute() {
  const c = _asmDoeGenCancel;
  _asmDoeGenCancel = null;
  if (!c) return;
  _asmDoeGen._sourceRecommendation = null;   // nothing was made from it
  asmInit().matrixTab = c.prevTab;
  if (typeof renderDoeMatrix === 'function') renderDoeMatrix();
  c.back();
}

// Column preference. 'auto' lets width (and the AI drawer) decide; '1' and '2'
// are explicit. Persisted because it is a working-style choice, not a per-open
// decision — and someone who dislikes two columns should not have to say so
// every time they open the generator.
// Collapse state for the explanatory blocks. Both the intro and the design
// description earn their space the first time and cost it every time after, so
// they collapse — and the choice sticks, because someone who has read it once
// should not have to close it on every visit.
function _asmDoeOpen(key, dflt) {
  try {
    const v = localStorage.getItem('formlab_doegen_open_' + key);
    return v == null ? !!dflt : v === '1';
  } catch (_) { return !!dflt; }
}
function _asmDoeToggleOpen(key, dflt) {
  const next = !_asmDoeOpen(key, dflt);
  try { localStorage.setItem('formlab_doegen_open_' + key, next ? '1' : '0'); } catch (_) {}
  document.querySelectorAll(`[data-doe-collapse="${key}"]`).forEach(box => {
    box.classList.toggle('is-open', next);
    const btn = box.querySelector('[data-doe-collapse-btn]');
    if (btn) btn.textContent = next ? (btn.dataset.openLabel || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.text.assigned.e4bf03fb60", { defaultValue: "Less" }) : ('Less'))) : (btn.dataset.closedLabel || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.text.assigned.1bb3dec8f0", { defaultValue: "More" }) : ('More')));
  });
  // The description block sits above the canvases in one-column mode, so its
  // height change moves them.
  requestAnimationFrame(() => { try { _asmDoeDrawSpace(); } catch (_) {} });
}

const _ASM_DOEGEN_COLS_KEY = 'formlab_doegen_cols';

// Two columns by default. The form is filled top-to-bottom once (1→5, preview)
// and then revisited at step 1 to switch design types — so the chart staying put
// beside the form matters more than squeezing width. `auto` reflowed between
// one and two columns as the window or the AI drawer changed, which moved the
// preview out from under the cursor mid-comparison.
function _asmDoeGenColsPref() {
  try { return localStorage.getItem(_ASM_DOEGEN_COLS_KEY) || '2'; } catch (_) { return '2'; }
}
function _asmDoeGenSetCols(pref) {
  try { localStorage.setItem(_ASM_DOEGEN_COLS_KEY, pref); } catch (_) {}
  const el = document.querySelector('.asm-doegen-cols');
  if (el) {
    el.classList.remove('cols-1', 'cols-2');
    if (pref === '1') el.classList.add('cols-1');
    if (pref === '2') el.classList.add('cols-2');
  }
  document.querySelectorAll('[data-doegen-colbtn]').forEach(b => {
    const on = b.dataset.doegenColbtn === pref;
    b.classList.toggle('on', on);
  });
  // Canvases size from clientWidth, which just changed.
  requestAnimationFrame(() => { try { _asmDoeDrawSpace(); } catch (_) {} });
}

// The divider between the form and the preview rail (2026-10-09). The rail is 340-440px by
// default; dragging the divider widens it (a 28-run table or a wide pair plot wants the room)
// up to what leaves the form 420px, and the grid enforces the same floor when the window
// shrinks. Double-click puts the default back. Per device: screens differ, so a width that
// suits a wide monitor shouldn't follow you to a laptop.
const _ASM_DOEGEN_RAIL_KEY = 'formlab_doegen_rail_w';
const _ASM_DOEGEN_RAIL_MIN = 340, _ASM_DOEGEN_FORM_MIN = 420;
function _asmDoeRailW() {
  try { const w = parseInt(localStorage.getItem(_ASM_DOEGEN_RAIL_KEY), 10); return w >= _ASM_DOEGEN_RAIL_MIN ? w : 0; } catch (_) { return 0; }
}
function _asmDoeRailResizeStart(e) {
  if (e.button !== 0) return;
  const cols = document.querySelector('.asm-doegen-cols'), rail = document.querySelector('.asm-doegen-rail');
  if (!cols || !rail) return;
  e.preventDefault();
  const gap = parseFloat(getComputedStyle(cols).columnGap) || 26;
  const max = Math.max(_ASM_DOEGEN_RAIL_MIN, cols.getBoundingClientRect().width - gap - _ASM_DOEGEN_FORM_MIN);
  const startX = e.clientX, startW = rail.getBoundingClientRect().width;
  let w = startW, raf = 0;
  const prevSel = document.body.style.userSelect, prevCur = document.body.style.cursor;
  document.body.style.userSelect = 'none'; document.body.style.cursor = 'col-resize';
  cols.classList.add('rz-active');
  const redraw = () => { raf = 0; try { _asmDoeDrawSpace(); } catch (_) {} };
  const onMove = (ev) => {
    w = Math.round(Math.max(_ASM_DOEGEN_RAIL_MIN, Math.min(max, startW - (ev.clientX - startX))));   // the rail is on the right: left = wider
    cols.style.setProperty('--doegen-rail-w', w + 'px');
    if (!raf) raf = requestAnimationFrame(redraw);   // canvases size from clientWidth
  };
  const onUp = () => {
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    document.removeEventListener('pointercancel', onUp);
    document.body.style.userSelect = prevSel; document.body.style.cursor = prevCur;
    cols.classList.remove('rz-active');
    if (Math.abs(w - startW) >= 2) { try { localStorage.setItem(_ASM_DOEGEN_RAIL_KEY, String(w)); } catch (_) {} }
    requestAnimationFrame(redraw);
  };
  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', onUp);
  document.addEventListener('pointercancel', onUp);
}
function _asmDoeRailResizeReset() {
  try { localStorage.removeItem(_ASM_DOEGEN_RAIL_KEY); } catch (_) {}
  const cols = document.querySelector('.asm-doegen-cols');
  if (cols) cols.style.removeProperty('--doegen-rail-w');
  requestAnimationFrame(() => { try { _asmDoeDrawSpace(); } catch (_) {} });
}

function _asmDoeGenColsToggleHtml() {
  const pref = _asmDoeGenColsPref();
  const btn = (id, label, title) => {
    return `<button type="button" class="fl-seg${pref === id ? ' on' : ''}" data-doegen-colbtn="${id}" onclick="_asmDoeGenSetCols('${id}')" data-tip="${esc(title)}">${label}</button>`;
  };
  return `<div style="display:flex;align-items:center;gap:5px;flex:none">
      <span style="font-size:11px;color:var(--dk-muted, #64748b)">Layout</span>
      <span class="fl-seg-group sm">
      ${btn('auto', 'Auto', 'Two columns when there\'s room')}
      ${btn('1', '1 column', 'Always a single column')}
      ${btn('2', '2 columns', 'Two columns when the width allows')}
      </span>
    </div>`;
}

function _asmDoeGenModalHtml() {
  const A = _asmDoeGen;
  // Shared section-title styles — kept inline so this modal is fully
  // self-contained and doesn't depend on stylesheet load order.
  const sectionHeader = (num, title, sub) => `
    <div class="asm-doegen-sec" style="margin-top:20px;padding-top:16px;border-top:1px solid var(--dk-line-soft, #e2e8f0);margin-bottom:10px">
      <div style="display:flex;align-items:center;gap:10px">
        <span style="display:inline-flex;width:30px;height:30px;border-radius:50%;background:#0f172a;color:#fff;align-items:center;justify-content:center;font-size:14px;font-weight:700;flex-shrink:0">${num}</span>
        <!-- Title and its one-line description share the row; on a narrow form the
             description wraps under the title rather than squeezing it. -->
        <span style="display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 10px;min-width:0">
          <span style="font-size:14px;font-weight:700;color:var(--dk-text, #0f172a);white-space:nowrap">${title}</span>
          <span style="font-size:12px;color:var(--dk-muted, #64748b);line-height:1.4">${sub}</span>
        </span>
      </div>
    </div>`;
  return `
    <div class="asm-doegen-cols${_asmDoeGenColsPref() === '1' ? ' cols-1' : _asmDoeGenColsPref() === '2' ? ' cols-2' : ''}${_asmDoeGen._railExpanded ? ' rail-expanded' : ''}"${_asmDoeRailW() ? ` style="--doegen-rail-w:${_asmDoeRailW()}px"` : ''}>
    <div class="asm-doegen-form">
    <div class="asm-doegen-step" data-doe-step="1">
    ${sectionHeader('1', 'Design type', 'How the runs are laid out. The note below says what each type is for.')}
    ${(() => {
      // Advanced designs (everything but full-factorial) are Pro. Disable the
      // locked options and tag them, and append a hint line below.
      const adv = hasFeature('doe.generator.advanced');
      const lk = adv ? '' : ' disabled';
      const tag = adv ? '' : ' · 🔒 Pro';
      return `<select data-fl-form-dd="asis" id="asm-doegen-designtype" onchange="_asmDoeGenSetType(this.value)" class="asm-toolbar-select" style="width:100%">
      <option value="full"${A.designType==='full'?' selected':''}>Full factorial — every combination of levels</option>
      <option value="pb"${A.designType==='pb'?' selected':''}${lk}>Plackett-Burman — screening, N runs ∈ {4,8,12,16,20}, k ≤ N−1${tag}</option>
      <option value="ccd"${A.designType==='ccd'?' selected':''}${lk}>Central Composite (CCD) — fits a full quadratic model${tag}</option>
      <option value="bbd"${A.designType==='bbd'?' selected':''}${lk}>Box-Behnken (BBD) — quadratic without extreme corners (k = 3-5)${tag}</option>
      <option value="lhs"${A.designType==='lhs'?' selected':''}${lk}>Latin Hypercube (LHS) — space-filling random sampling${tag}</option>
      <option value="simplex"${A.designType==='simplex'?' selected':''}${lk}>Simplex-Lattice (mixture) — proportions sum to 1, all factors balanced${tag}</option>
      <option value="dopt"${A.designType==='dopt'?' selected':''}${lk}>D-optimal — builds runs INSIDE your constraints, for a run budget you choose${tag}</option>
    </select>${adv ? '' : `<div style="margin-top:6px;font-size:11px;color:var(--dk-violet-fg, #7c3aed)"><a onclick="proUpsell('doe.generator.advanced')" style="cursor:pointer;text-decoration:underline">Plackett-Burman, CCD, Box-Behnken, Latin Hypercube, mixture &amp; D-optimal designs are a Pro feature <span class="fl-ar fl-ar-e"></span></a></div>`}`;
    })()}
    <div data-doe-collapse="desc" class="asm-doe-collapse${_asmDoeOpen('desc', true) ? ' is-open' : ''}"
         style="margin-top:8px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:10px;padding:9px 12px;display:flex;align-items:flex-start;gap:10px">
      <div id="asm-doegen-desctext" class="asm-doegen-desc" style="flex:1;min-width:0;font-size:11.5px;color:var(--dk-text-3, #475569);line-height:1.5">${_asmDoeGenDescText()}</div>
      <button type="button" data-doe-collapse-btn onclick="_asmDoeToggleOpen('desc', true)"
              style="flex:none;border:none;background:none;color:var(--dk-blue-fg, #1d4ed8);text-decoration:underline;cursor:pointer;font-size:11px;padding:1px 0 0;line-height:1.5">${_asmDoeOpen('desc', true) ? 'Less' : 'More'}</button>
    </div>

    </div>

    <div class="asm-doegen-step" data-doe-step="2">
    ${sectionHeader('2', 'Factors', 'Ingredients that vary, each between a low and a high.')}
    <!-- Bootstrap factors from an existing formulation's composition.
         Pulls each ingredient row's amount as the centerpoint and
         fills a ±10% range around it (preserves the original unit:
         wt%, g, mL, …). Sub-formula rows are skipped — DOE factors
         operate at the ingredient level. -->
    <!-- Label + search on the top line so the field can span the full width;
         the "pre-fills…" hint drops to a second line below rather than
         competing with it for horizontal room. -->
    <div style="margin-bottom:10px;padding:8px 12px;background:var(--dk-subtle, #fafbff);border:1px solid var(--border);border-radius:10px">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <strong style="font-size:11.5px;color:var(--dk-text-3, #475569);flex:0 0 auto"><span class="fl-ar fl-ar-s"></span> Start from a formula:</strong>
        <!-- Type-to-filter combobox — the flat <select> was unusable once a lab
             has scores of formulations. Substring match on name + version +
             project + type, results are clickable and keyboard-navigable, and
             choosing one runs the same import as before. -->
        <span class="asm-doegen-formpick" style="position:relative;flex:1 1 320px;min-width:240px">
          <input type="text" id="asm-doegen-formpick-input" autocomplete="off" placeholder="Search a formula by name, project, or type…"
            oninput="_asmDoeGenFormPickFilter(this.value)" onfocus="_asmDoeGenFormPickFilter(this.value)"
            onkeydown="_asmDoeGenFormPickKey(event)" onblur="_asmDoeGenFormPickClose()"
            style="font-size:12px;padding:4px 8px;border:1px solid var(--border);border-radius:4px;background:var(--dk-surface, #fff);width:100%;box-sizing:border-box" />
          <div id="asm-doegen-formpick-list" role="listbox" onmousemove="_asmDoeGenFormPickHover(event)" style="display:none;position:absolute;left:0;right:0;top:100%;margin-top:2px;max-height:240px;overflow-y:auto;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:10px;box-shadow:0 6px 20px rgba(15,23,42,.14);z-index:50"></div>
        </span>
      </div>
      <div id="asm-doegen-formpick-mode" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:5px">${_asmDoeGenFormPickModeHtml()}</div>
      <div id="asm-doegen-base">${_asmDoeGenBaseHtml()}</div>
    </div>
    <div id="asm-doegen-factors">${_asmDoeGenFactorsHtml()}</div>
    <div id="asm-doegen-factor-actions" style="display:flex;align-items:center;gap:10px;margin-top:4px;flex-wrap:wrap">${_asmDoeGenFactorActionsHtml()}</div>

    <!-- Mixture mode lives INSIDE the factors section since it changes
         how the factors interact (one becomes the auto-balance). -->
    <div id="asm-doegen-mixture-section" style="margin-top:12px;padding:10px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:10px">
      ${_asmDoeGenMixtureSectionHtml()}
    </div>

    <!-- Constraints sit with mixture mode because both carve the region the
         design lives in: low/high give a box, these cut the real shape out. -->
    <div id="asm-doegen-constraints-section" style="margin-top:12px;padding:10px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:10px">
      ${_asmDoeGenConstraintsSectionHtml()}
    </div>

    <!-- The picture of everything above: box, rules, and where the runs landed. -->
    </div>

    <div class="asm-doegen-step" data-doe-step="3">
    ${sectionHeader('3', 'Design parameters', 'For the design type in step 1.')}
    <div id="asm-doegen-params" class="asm-doegen-pgrid">${_asmDoeGenParamsHtml()}</div>

    </div>

    <div class="asm-doegen-step" data-doe-step="4">
    ${sectionHeader('4', 'Response to optimize <span style="font-size:11px;font-weight:400;color:var(--dk-faint, #94a3b8)">(optional)</span>', 'What you want to improve, for <strong>✦ Ask AI</strong>. Doesn\'t change the runs.')}
    <select data-fl-form-dd="asis" id="asm-doegen-response-sel" onchange="_asmDoeGenSetResponse(this.value)" style="width:100%;margin-bottom:6px">
      <option value="">— not specified —</option>
      ${(() => {
        // The Test Methods library in type sections (13t) — numbers first, the
        // usual thing to optimize; text last, still there for a goal like
        // "appearance stays pass" — A–Z within each. It was one A–Z list.
        const SECT = [['scalar', 'Numbers'], ['time_series', 'Curves'], ['distribution', 'Distributions'], ['ordinal', 'Ranked scales'], ['categorical', 'Text results']];
        const live = (db.parameters || []).filter(p => !p.retired);
        const typeOf = p => SECT.some(x => x[0] === p.type) ? p.type : 'scalar';
        const optOf = p => `<option value="${esc(p.id)}"${A.responseId===p.id?' selected':''}>${esc(p.name)}${p.defaultUnit ? ' (' + esc(p.defaultUnit) + ')' : ''}</option>`;
        return SECT.map(([t, label]) => {
          // One line per name and unit: two library entries of the same name read as a doubled list, and the
          // choice only words the AI's goal (17 Nov). The picked one is the one kept.
          const seen = new Map();
          live.filter(p => typeOf(p) === t).forEach(p => { const k = `${(p.name || '').trim().toLowerCase()}|${p.defaultUnit || ''}`; if (!seen.has(k) || A.responseId === p.id) seen.set(k, p); });
          const ps = [...seen.values()].sort((a, b) => (a.name||'').localeCompare(b.name||''));
          return ps.length ? `<optgroup label="${label}">${ps.map(optOf).join('')}</optgroup>` : '';
        }).join('') + (() => {
          // Parameters typed straight onto a test report, with no Test Method
          // behind them (dogfood 11 Dec: a Free user's pH and viscosity never
          // showed here, so the list offered only "Other").
          const ms = _asmDoeGenMeasuredParams(live);
          return ms.length ? `<optgroup label="From your test reports">${ms.map(m => `<option value="${esc(m.value)}"${A.responseId === m.value ? ' selected' : ''}>${esc(m.label)}</option>`).join('')}</optgroup>` : '';
        })();
      })()}
      <option value="__other__"${A.responseId==='__other__'?' selected':''}>Other / describe…</option>
    </select>
    <div id="asm-doegen-response-other" style="display:${A.responseId==='__other__'?'block':'none'};margin-bottom:4px">
      <input type="text" id="asm-doegen-response-text" value="${esc(A.responseId==='__other__' ? A.responseText : '')}" oninput="_asmDoeGenSet('responseText', this.value)" placeholder="e.g. Adhesion (N/mm²), Gloss @60°, Stability score…" style="width:100%" />
    </div>
    <div id="asm-doegen-response-echo" style="font-size:11px;color:var(--dk-green-fg, #059669);margin-top:2px">${A.responseText ? `✓ Optimizing: <strong>${esc(A.responseText)}</strong>` : ''}</div>

    </div>

    <div class="asm-doegen-step" data-doe-step="5">
    ${sectionHeader('5', 'Attach to', 'Where the new formulas go and what they\'re called.')}
    <div class="form-grid">
      <div class="form-group" id="asm-doegen-project-field">
        ${_asmDoeGenProjectFieldHtml()}
      </div>
      <div class="form-group">
        <label>Name prefix <span id="asm-doegen-nextname" style="text-transform:none;letter-spacing:0;font-weight:400;color:var(--dk-faint, #94a3b8)" data-tip="Numbering continues after the last formula with this prefix">· next ${esc(_asmDoeRunName(A.namePrefix, _asmDoeNameStart(A.namePrefix), 0, 1))}</span></label>
        <input type="text" value="${esc(A.namePrefix)}" oninput="_asmDoeGenSet('namePrefix', this.value);_asmDoeGenRefreshNextName()" placeholder="DOE-" />
      </div>
    </div>

    </div>
    </div>

    <!-- Sticky rail: the region redraws as you edit ranges and rules, so it has
         to stay on screen while you do. The wide views (All pairs / All factors)
         can be expanded to full width when you want to study them. -->
    <aside class="asm-doegen-rail">
      <div class="asm-doegen-rz" onpointerdown="_asmDoeRailResizeStart(event)" ondblclick="_asmDoeRailResizeReset()" data-tip="Drag to widen; double-click to reset"><span class="asm-doegen-rz-bar"></span></div>
      <div class="asm-doegen-rail-inner">
        <div id="asm-doegen-space-wrap">${_asmDoeSpaceHtml()}</div>
        <div id="asm-doegen-preview"${_asmDoeBlockingIssues(_asmDoeGen).length ? ' class="asm-doe-preview-blocked"' : ''} style="margin-top:14px;padding:12px 14px;background:var(--dk-green-bg, #ecfdf5);border:1px solid var(--dk-green-line, #a7f3d0);border-radius:10px;color:var(--dk-green-fg, #065f46);font-size:12.5px;line-height:1.5">${_asmDoeGenPreviewText()}</div>
      </div>
    </aside>
    </div>`;
}

function _asmDoeGenFactorsHtml() {
  const A = _asmDoeGen;
  // Index every ingredient id in the factor list so we can flag
  // duplicates — picking the same ingredient twice produces a
  // malformed composition (two rows for the same ingredient).
  const idCounts = {};
  A.factors.forEach(f => { if (f.id) idCounts[f.id] = (idCounts[f.id] || 0) + 1; });
  return A.factors.map((f, i) => {
    const obs = f.id ? _asmDoeGenObservedRange(f.id) : null;
    const isBalance = !!f.id && _asmDoeEffectiveBalanceId(A) === f.id;
    const isDuplicate = f.id && idCounts[f.id] > 1;
    // Balance factor's low/high are auto-computed per row — disable
    // the inputs and badge the row so the user knows what's happening.
    const balDisabled = isBalance ? 'disabled style="width:84px;background:var(--dk-raised, #f1f5f9);color:var(--dk-faint, #94a3b8);text-transform:none;letter-spacing:0" data-tip="Auto-computed per row as 100 − sum(others)"' : 'style="width:84px;text-transform:none;letter-spacing:0"';
    // Wrapper bg: balance = light blue, duplicate = light red, else neutral
    const wrapStyle = isBalance ? 'background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:10px;padding:4px 6px'
                    : isDuplicate ? 'background:var(--dk-red-bg, #fef2f2);border:1px solid var(--dk-red-line, #fecaca);border-radius:10px;padding:4px 6px'
                    : '';
    let hint = '';
    if (isDuplicate) {
      hint = `<div style="font-size:11px;color:var(--dk-red-fg, #b91c1c);margin-top:3px;padding-left:6px;font-weight:600"><span class="fl-warn" aria-hidden="true"></span> This ingredient is already picked in another row above — remove one or pick a different ingredient.</div>`;
    } else if (obs) {
      // The observed range is computed via _asmIngredientMap, which
      // always returns effective wt-% across the formula tree (flattens
      // sub-formulas). So the hint should always label as "%" — using
      // f.unit here was misleading when the user had typed e.g. "g"
      // for their target unit (the observed numbers stayed in %).
      // The "↺ Use observed" button fills low/high from this range AND
      // forces unit back to "%" so the values stay coherent.
      hint = `<div data-obs-row style="font-size:10.5px;color:var(--dk-faint, #94a3b8);margin-top:2px;padding-left:6px;display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <span>Used in ${obs.n} formula${obs.n===1?'':'s'} · observed <strong style="color:var(--dk-text-3, #475569)">${_asmDoeGenFmtPctRange(obs.min, obs.max)}</strong> · typical ${obs.mean < 1 ? +obs.mean.toFixed(3) : obs.mean.toFixed(1)}%</span>
        ${!_asmDoeObsVaries(obs) ? '' : `<button type="button" onclick="_asmDoeGenUseObservedRange(${i})" data-tip="Use the observed range (wt-%)" style="background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);color:var(--dk-blue-fg, #1e40af);border-radius:4px;padding:2px 8px;font-size:11px;cursor:pointer;font-weight:600"><span class="fl-ar fl-undo"></span> Use observed</button>`}
      </div>`;
    } else if (f.id && _asmDoeFactorIsBase(f.id)) {
      hint = `<div style="font-size:10.5px;color:var(--dk-blue-fg, #1d4ed8);margin-top:2px;padding-left:6px"><span class="fl-ar fl-ar-s"></span> Sub-formula dosed as a base — its internal ratios stay fixed; low/high set how much of the whole base each run carries.</div>`;
    } else if (f.id) {
      // Said only while the range is still the default one (dogfood 15 Dec: it stayed after 40–80 was typed).
      const _untouched = f._rangeSrc === 'default' && +f.low === 0.5 && +f.high === 5;
      hint = `<div style="font-size:10.5px;color:var(--dk-faint, #94a3b8);margin-top:2px;padding-left:6px">No prior usage${_untouched ? ' — started at 0.5–5%. Set the range you\'d actually use' : ''}.</div>`;
    }
    // In the base formula: say what it holds there, so the range reads against it.
    const _b = f.id ? _asmDoeBaseInfo(A) : null;
    const _br = (_b && !_b.error) ? _b.rows.find(r => _b.idOf(r) === f.id) : null;
    // Under grams or parts the range is typed in that unit (DF-1216), unless the row's unit pick says %.
    const _us = (f.id && !isBalance && !(_b && _b.error) && _asmDoeIsPctUnit(f.unit || '%')) ? _asmDoeBaseUnitScale(A, _b && !_b.error ? _b : null, f.id) : null;
    const _inU = _us && f.entry !== 'pct' ? _us : null;
    const _uTxt = _us ? _us.unit : '';
    const _show = v => (v === '' || v == null || !Number.isFinite(+v)) ? (v ?? '') : (_inU ? _asmDoeUnitShow(+v * _inU.k) : v);
    // Where it sits now, on one row with its usage (Jun, 16 Dec: "In the base... and Used in x formulas.. can be
    // combined into one row?"): the base's amount, or the amount in the formula its rows were imported from.
    let _lead = '';
    if (_br && !isDuplicate) _lead = `<span class="asm-doe-inbase" style="color:var(--dk-blue-fg, #1d4ed8)">In the base ${_us ? `${esc(String(_asmDoeUnitShow(+_br.amount * _us.k)))} ${esc(_uTxt)} (${esc(String(+(+_br.amount).toFixed(2)))}%)` : `${esc(String(+(+_br.amount).toFixed(2)))}%`}, varied here${(() => { const r = _asmDoeRxSpan(A.baseFormulaId, f.id, +_br.amount); return r && Math.abs(+f.low - r[0]) < 0.006 * Math.max(1, r[0]) && Math.abs(+f.high - r[1]) < 0.006 * Math.max(1, r[1]) ? (r[1] / r[0] < 1.1 ? ' · started at superfat ±4%' : ' · started at index ±10%') : ''; })()}</span>`;
    // Seeded from a formula written by weight: its own amount, and the wt% it is here unless the runs are in its unit.
    else if (f.orig && f.orig.id === f.id && !isDuplicate) _lead = `<span class="asm-doe-orig" style="color:var(--dk-blue-fg, #1d4ed8)">In the formula: ${esc(String(+(+f.orig.amount).toPrecision(6)))} ${esc(f.orig.unit)}${_inU ? '' : ` = ${esc(String(f.orig.pct))} wt%`}</span>`;
    if (_lead) hint = hint.includes('<div data-obs-row ')
      ? hint.replace(/(<div data-obs-row [^>]*>)/, `$1${_lead}<span aria-hidden="true">·</span>`)
      : `<div style="font-size:10.5px;margin-top:2px;padding-left:6px">${_lead}</div>` + hint;
    // The range in the runs' basis (E2/S3 gap; DF-1216: typed in grams or parts too): what the runs actually write.
    if (f.id && !isBalance && !isDuplicate && _b && !_b.error && _asmDoeIsPctUnit(f.unit || '%') && f.low !== '' && f.high !== '') {
      // What the runs actually write (DF-1216: "About 360–440 g" over runs at 371–427 g): from the runs, not the base.
      const wr = _us && Number.isFinite(+f.low) && Number.isFinite(+f.high) ? _asmDoeWrittenRange(A, _b, f.id) : null;
      if (wr) {
        const tLo = +f.low * _us.k, tHi = +f.high * _us.k, tol = Math.max(0.05, Math.abs(tHi - tLo) * 0.01);
        const same = Math.abs(wr.lo - tLo) <= tol && Math.abs(wr.hi - tHi) <= tol;
        const r1 = v => esc(String(+v.toFixed(1)));
        if (!same) hint += `<div class="asm-doe-basis-range" style="font-size:10.5px;color:var(--dk-amber-fg, #b45309);margin-top:2px;padding-left:6px">The runs write ${r1(wr.lo)}–${r1(wr.hi)} ${esc(wr.unit)}: each is rescaled to ${_us.kind === 'parts' ? `100 parts of its reference` : `oils at ${esc(String(_us.target))} g`}.</div>`;
        else if (!_inU) hint += `<div class="asm-doe-basis-range" style="font-size:10.5px;color:var(--dk-muted, #64748b);margin-top:2px;padding-left:6px">${r1(wr.lo)}–${r1(wr.hi)} ${esc(wr.unit)} in the runs.</div>`;
      }
    }
    // 0–100% is the empty-row placeholder, not a range anyone runs.
    if (f.id && !isBalance && _asmDoeIsPctUnit(f.unit) && +f.low <= 0 && +f.high >= 100 && A.designType !== 'simplex') {
      hint += `<div style="font-size:10.5px;color:var(--dk-amber-fg, #b45309);margin-top:2px;padding-left:6px"><span class="fl-warn" aria-hidden="true"></span> 0–100% means some runs have none of it and some are all of it — set a realistic range.</div>`;
    }
    return `
    <div class="asm-doegen-factor-wrap" style="margin-bottom:8px;${wrapStyle}">
      <div class="asm-doegen-factor-row" style="display:flex;gap:6px;align-items:center">
        <span class="asm-doegen-facpick" style="position:relative;flex:1;min-width:160px">
          <input type="text" id="asm-doegen-facpick-input-${i}" autocomplete="off"
            value="${f.id ? esc(_asmDoeEntityName(f.id)) : ''}"${f.id ? ` title="${esc(_asmDoeEntityName(f.id))}"` : ''} placeholder="pick ingredient or base."
            onfocus="_asmDoeFacPickOpen(${i})" oninput="_asmDoeFacPickFilter(${i},this.value)"
            onkeydown="_asmDoeFacPickKey(event,${i})" onblur="_asmDoeFacPickClose(${i})"
            style="width:100%;box-sizing:border-box;text-transform:none;letter-spacing:0" />
          <div id="asm-doegen-facpick-list-${i}" role="listbox" onmousemove="_asmDoeFacPickHover(event, ${i})" style="display:none;position:absolute;left:0;right:0;top:100%;margin-top:2px;max-height:260px;overflow-y:auto;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:10px;box-shadow:0 6px 20px rgba(15,23,42,.14);z-index:60"></div>
        </span>
        <input type="number" style="width:70px" placeholder="low"  value="${isBalance ? '' : _show(f.low)}" step="any" ${balDisabled.replace('title="', 'title="Low — ')}  oninput="_asmDoeGenFactorIn(${i},'low',this.value)" />
        <input type="number" style="width:70px" placeholder="high" value="${isBalance ? '' : _show(f.high)}" step="any" ${balDisabled.replace('title="', 'title="High — ')} oninput="_asmDoeGenFactorIn(${i},'high',this.value)" />
        ${_us ? `<select data-fl-form-dd="asis" class="asm-doegen-entry" aria-label="Range unit" style="width:76px" onchange="_asmDoeGenSetEntry(${i},this.value)"><option value="basis"${_inU ? ' selected' : ''}>${_uTxt}</option><option value="pct"${_inU ? '' : ' selected'}>%</option></select>`
          : `<input type="text"   placeholder="unit" value="${esc(f.unit || '%')}" style="width:54px;text-transform:none;letter-spacing:0" oninput="_asmDoeGenFactor(${i},'unit',this.value)" data-tip="Unit (%, g, mL, …)" />`}
        ${isBalance ? '<span style="font-size:10px;color:var(--dk-blue-fg, #1d4ed8);font-weight:700;letter-spacing:.04em;padding:0 4px;white-space:nowrap" data-tip="Auto-balanced to 100 − sum(others)">⚖ BALANCE</span>' : ''}
        ${isDuplicate ? '<span style="font-size:10px;color:var(--dk-red-fg, #b91c1c);font-weight:700;letter-spacing:.04em;padding:0 4px;white-space:nowrap">⚠︎ DUP</span>' : ''}
        <button type="button" class="btn btn-secondary btn-sm" onclick="_asmDoeGenRemoveFactor(${i})" data-tip="Remove factor" style="padding:4px 8px"><span class="fl-cross" aria-hidden="true"></span></button>
      </div>
      ${hint}
    </div>`;
  }).join('');
}

// Mixture-mode toggle + balance picker + live sum indicator. Rendered
// into its own #asm-doegen-mixture-section so we can swap the whole
// block on toggle without rebuilding the entire modal. The checkbox
// row uses display:flex with the input first so the label sits
// cleanly to its right (no awkward right-floating label like before).
// Is this design a MIXTURE — i.e. do its rows have to sum to the total?
//
// `mixtureMode` is the balance-factor FEATURE (a checkbox plus the component
// that absorbs the slack). Simplex-Lattice needs no such feature: its points are
// proportions of a whole by construction, so it is a mixture whether or not the
// checkbox is on — and the checkbox is in fact refused for it.
//
// Conflating the two cost us a real defect: the sum-to-100 repair was gated on
// `mixtureMode`, so a Simplex-Lattice {3,3} stored rows of 33.333 × 3 = 99.999.
// The one design type that is intrinsically a mixture skipped every
// mixture-aware path. Anything asking "must these rows total 100?" belongs here;
// anything asking about the balance factor keeps testing `mixtureMode`.
// Does this design need a BALANCE FACTOR — one component that absorbs the slack?
//
// Only when the mixture is imposed on a design that knows nothing about it. A
// classical generator (factorial, CCD, BBD, LHS, PB) produces free-factor levels
// and someone has to make the row total 100. The two designs that are mixtures
// natively do not: Simplex-Lattice places points on the simplex, and D-optimal
// under a Scheffé model searches the simplex directly (doptFactors = factors,
// mixtureHandled = true) — every component is designed, none is derived.
//
// Getting this wrong was not cosmetic. Mixture mode forces D-optimal to a
// Scheffé model, yet still demanded a balance factor AND locked that
// component's low/high in the factor row — while the Scheffé search went on
// using those very bounds. The user could not set a range on one of their own
// components, and nothing said why.
function _asmDoeNeedsBalanceFactor(A) {
  const st = A || _asmDoeGen;
  if (!st.mixtureMode) return false;
  if (st.designType === 'simplex') return false;
  if (st.designType === 'dopt' && _asmDoeIsMixtureModel(st.doptModel)) return false;
  return true;
}
// The balance id, or null when this design has no balance factor.
function _asmDoeEffectiveBalanceId(A) {
  const st = A || _asmDoeGen;
  return _asmDoeNeedsBalanceFactor(st) ? (st.balanceFactorId || null) : null;
}

function _asmDoeIsMixtureDesign(A) {
  return !!(A && (A.mixtureMode || A.designType === 'simplex'));
}

// Estimate what fraction of the blend simplex satisfies the per-component bounds
// AND the constraints, by Monte-Carlo sampling uniform points on the simplex
// (k Exp(1) draws normalised to 100). Used to catch a feasible region that is
// technically non-empty but so thin the plot looks blank and every run piles into
// one corner — the exact confusion the empty green cloud caused.
function _asmDoeMixtureFeasibleFraction(st, facs, lows, highs) {
  // The share of the RANGES' box that the sum-to-100 rule (and the constraints) leaves, not the share of the whole
  // simplex: a ±10% box around a good recipe is a tiny piece of the simplex by nature, and "Send to Generate" read
  // "Very tight blend space … essentially none of the simplex" on a box every corner of which was a valid blend
  // (dogfooding 14 Dec, DF-1214 #5). One factor takes up the rest: the balance when there is one, else the widest.
  const cons = (st.constraints || []).filter(c => (c.terms || []).length);
  let dep = facs.findIndex(f => st.mixtureMode && f.id === st.balanceFactorId);
  if (dep < 0) { let w = -1; facs.forEach((f, i) => { const r = highs[i] - lows[i]; if (r > w) { w = r; dep = i; } }); }
  const N = 3000;
  let ok = 0;
  for (let s = 0; s < N; s++) {
    const pt = facs.map((f, i) => i === dep ? 0 : lows[i] + Math.random() * (highs[i] - lows[i]));
    const rest = 100 - pt.reduce((a, b) => a + b, 0);
    if (rest < lows[dep] - 1e-9 || rest > highs[dep] + 1e-9) continue;
    pt[dep] = rest;
    try { if (!_asmDoeFeasibleVec(pt, facs, cons)) continue; } catch (_) {}
    ok++;
  }
  return ok / N;
}

// Sanity-check factor bounds for a mixture (and negative bounds for any design).
// Returns { level:'error'|'warn', msg } for the first problem found, or null.
// Errors block Generate; warnings only surface in the design-space banner.
function _asmDoeMixtureFeasibilityIssue(A) {
  const st = A || _asmDoeGen;
  const facs = (st.factors || []).filter(f => f.id && Number.isFinite(parseFloat(f.low)) && Number.isFinite(parseFloat(f.high)));
  if (!facs.length) return null;
  const lows = facs.map(f => parseFloat(f.low));
  const highs = facs.map(f => parseFloat(f.high));
  // Negative bounds are invalid for any amount (%, g, mL…) — any design, any count.
  const negI = facs.findIndex((f, i) => lows[i] < 0 || highs[i] < 0);
  if (negI >= 0) {
    return { level: 'error', msg: `"${_asmDoeEntityName(facs[negI].id)}" has a negative bound (${Math.min(lows[negI], highs[negI])}). An amount can't go below 0 — set both bounds to 0 or more.` };
  }
  // Low above High was accepted and quietly worked as a reversed range. Say so instead.
  // (A mixture balance's own low/high are not used, so they don't count.)
  const flipI = facs.findIndex((f, i) => lows[i] > highs[i] && !(st.mixtureMode && f.id === st.balanceFactorId));
  if (flipI >= 0) {
    return { level: 'error', msg: `"${_asmDoeEntityName(facs[flipI].id)}" has Low (${lows[flipI]}) above High (${highs[flipI]}). Swap them, or set the range you meant.` };
  }
  if (facs.length < 2 || !_asmDoeIsMixtureDesign(st)) return null;
  // A mixture component is a share of a 100% blend — the rest of the checks are
  // about the four (or more) fitting together on the simplex.
  const overI = facs.findIndex((f, i) => highs[i] > 100 || lows[i] > 100);
  if (overI >= 0) {
    return { level: 'error', msg: `"${_asmDoeEntityName(facs[overI].id)}" has a bound of ${Math.max(lows[overI], highs[overI])}% — a mixture component can't exceed 100% of the blend. (Import defaults to ±10% of the amount, which can push a major component over 100.)` };
  }
  const sumLow = lows.reduce((a, b) => a + b, 0);
  const sumHigh = highs.reduce((a, b) => a + b, 0);
  if (sumLow > 100 + 1e-6) {
    return { level: 'error', msg: `The component lows add up to ${sumLow.toFixed(1)}% — over 100%, so no blend can satisfy them all at once. Lower some lows.` };
  }
  if (sumHigh < 100 - 1e-6) {
    // Usually not a range problem: the rest of the recipe (water, the solvent) isn't in
    // the design. Say that, and name the two fixes, instead of "raise some highs".
    const gap = 100 - sumHigh;
    const hasSolvent = facs.some(f => (typeof _ASM_DOE_WATER_NAME !== 'undefined' && _ASM_DOE_WATER_NAME.test(_asmDoeEntityName(f.id) || ''))
      || ((typeof _ASM_DOE_SOLVENT_ROLE !== 'undefined') && _ASM_DOE_SOLVENT_ROLE.test(((db.ingredients || []).find(i => i.id === f.id) || {}).function || '')));
    if (hasSolvent) {
      return { level: 'error', msg: `The component highs add up to ${sumHigh.toFixed(1)}%, so no blend can reach 100%. Raise some highs by ${gap.toFixed(1)}% between them.` };
    }
    // No balance yet: picking one is the first fix (dogfood 15 Dec: a PU adhesive was sent to Mixture off or water).
    const pickBal = (!st.balanceFactorId && st.designType !== 'simplex') ? 'pick a Balance factor (the component that fills each run to 100%), ' : '';
    const off = st.designType === 'simplex'
      ? 'pick another design type and start from a base formula (step 2), so its balance fills each run'
      : 'turn off Mixture mode and start from a base formula (step 2), so its balance (usually water) fills each run';
    return { level: 'error', msg: `These components only reach ${sumHigh.toFixed(1)}% together, so no run can total 100% — the rest of the recipe (usually water) isn't in the design. Either ${pickBal}${off}, or add the main solvent as a component with a range covering the other ${gap.toFixed(1)}%.` };
  }
  const frac = _asmDoeMixtureFeasibleFraction(st, facs, lows, highs);
  if (frac < 0.01) {
    const pct = frac <= 0 ? 'essentially none' : `~${(frac * 100).toFixed(frac < 0.001 ? 2 : 1)}%`;
    return { level: 'warn', msg: `Almost no blend fits these ranges (${pct} of them add up to 100%). The design space is a thin sliver, so the plot looks empty and runs pile into one corner. Widen the ranges to open it up.` };
  }
  return null;
}

// The one confounding case worth flagging: an ingredient dosed BOTH on its own and
// as a component of a base factor — its level then moves through two paths and the
// two effects can't be separated. Returns { level:'warn', msg } or null.
//
// Deliberately does NOT flag two bases that share an ingredient: premixes sharing a
// carrier (water, solvent) are a normal mixture-of-mixtures study, and treating
// every shared-across-bases ingredient as innate is exactly what makes sub-formula
// DOE workable. Non-blocking — the user is informed but free to proceed.
function _asmDoeConfoundingIssue(A) {
  const st = A || _asmDoeGen;
  const facs = (st.factors || []).filter(f => f.id);
  if (facs.length < 2) return null;
  const bases = facs.filter(f => _asmDoeFactorIsBase(f.id));
  if (!bases.length) return null;
  const ingFactorIds = new Set(facs.filter(f => !_asmDoeFactorIsBase(f.id)).map(f => f.id));
  if (!ingFactorIds.size) return null;
  for (const b of bases) {
    for (const id of _asmDoeFactorFootprint(b.id)) {
      if (ingFactorIds.has(id)) {
        return { level: 'warn', msg: `"${_asmDoeEntityName(id)}" is both its own factor and a component of the base "${_asmDoeEntityName(b.id)}", so those two effects can't be separated. Drop one, or vary the base's ingredients individually. (Two bases that merely share a common carrier like water are fine — only an ingredient varied both ways is flagged.)` };
      }
    }
  }
  return null;
}

function _asmDoeGenMixtureSectionHtml() {
  const A = _asmDoeGen;
  // A base formula already closes every run to 100% through its balance row, so the
  // balance-factor feature has nothing to do (and the two would fight over the total).
  if (A.baseFormulaId) {
    return `
      <div style="display:flex;align-items:flex-start;gap:10px">
        <span style="font-size:14px;line-height:1.2;margin-top:1px">⚖</span>
        <span style="flex:1">
          <span style="font-weight:700;color:var(--dk-text, #0f172a)">Totals come from the base formula</span>
          <div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:3px;line-height:1.5">
            ${A.baseBalanceId ? 'Its balance fills each run' : 'With no balance, each run totals what its rows add up to'}, so Mixture mode isn't needed.
          </div>
        </span>
      </div>`;
  }
  // Simplex-Lattice IS a mixture design — its points are proportions of a whole.
  // Offering the balance-factor toggle here was a trap: ticking it was allowed
  // all the way to Generate, which then refused with "turn off balance-factor
  // mixture mode". Say what is true instead of offering a choice that has one
  // legal value.
  if (A.designType === 'simplex') {
    return `
      <div style="display:flex;align-items:flex-start;gap:10px">
        <span style="font-size:14px;line-height:1.2;margin-top:1px">▲</span>
        <span style="flex:1">
          <span style="font-weight:700;color:var(--dk-text, #0f172a)">Already a mixture design</span>
          <div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:3px;line-height:1.5">
            Simplex-Lattice runs always total 100%, so there's no balance to pick.
          </div>
        </span>
      </div>`;
  }
  const checkboxRow = `
    <label style="display:flex;align-items:flex-start;gap:10px;cursor:pointer;text-transform:none;letter-spacing:0;font-weight:400">
      <input type="checkbox" ${A.mixtureMode?'checked':''} onchange="_asmDoeGenSetMixture(this.checked)" style="width:16px;height:16px;margin-top:2px;flex-shrink:0;cursor:pointer" />
      <span style="flex:1">
        <span style="font-weight:700;color:var(--dk-text, #0f172a)">Mixture mode</span>
        <span style="font-weight:400;color:var(--dk-muted, #64748b)"> — every run totals 100%</span>
        <div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:3px;line-height:1.5">
          One factor becomes the balance and fills each run to 100%.
        </div>
      </span>
    </label>`;
  if (!A.mixtureMode) return checkboxRow;
  // Mixture is on, but this design places its own points on the simplex — every
  // component is designed, none is derived. Asking for a balance factor here
  // would lock a component's range for no reason (see _asmDoeNeedsBalanceFactor).
  if (!_asmDoeNeedsBalanceFactor(A)) {
    return `
      ${checkboxRow}
      <div style="margin-top:8px;margin-left:26px;font-size:11px;color:var(--dk-text-3, #475569);background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);border-radius:10px;padding:6px 9px;line-height:1.5">
        <strong>No balance factor needed.</strong> ${esc(_asmDoeLabel(A.designType))} designs every component directly and each run already totals 100%. Use low/high to limit any component.
      </div>`;
  }
  const balanceOpts = A.factors.filter(f => f.id).map(f => {
    return `<option value="${esc(f.id)}"${A.balanceFactorId===f.id?' selected':''}>${esc(_asmDoeEntityName(f.id))}</option>`;
  }).join('');
  return `
    ${checkboxRow}
    <div style="margin-top:10px;padding-left:26px">
      <div style="display:flex;align-items:center;gap:8px">
        <span style="font-size:12px;color:var(--dk-text-3, #475569);font-weight:600;white-space:nowrap">Balance factor</span>
        <select data-fl-form-dd="asis" class="asm-toolbar-select" style="flex:1" onchange="_asmDoeGenSetBalance(this.value)">
          <option value="">— pick which factor absorbs the slack —</option>
          ${balanceOpts}
        </select>
      </div>
      <div id="asm-doegen-mixsum" style="font-size:11px;color:var(--dk-text-3, #475569);margin-top:6px;padding:8px 10px;background:var(--dk-surface, #fff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:10px;line-height:1.5">${_asmDoeGenMixSumHtml()}</div>
    </div>`;
}

function _asmDoeGenMixSumHtml() {
  const A = _asmDoeGen;
  if (!A.mixtureMode) return '';
  const balanceFactor = A.factors.find(f => f.id === A.balanceFactorId);
  const others = A.factors.filter(f => f.id && f.id !== A.balanceFactorId);
  if (!balanceFactor) return 'Pick a balance factor above.';
  if (!others.length) return 'Add at least one controlled factor (non-balance).';
  const sumLow  = others.reduce((s, f) => s + (parseFloat(f.low)  || 0), 0);
  const sumHigh = others.reduce((s, f) => s + (parseFloat(f.high) || 0), 0);
  const balLow  = 100 - sumHigh;
  const balHigh = 100 - sumLow;
  const balanceName = _asmDoeEntityName(A.balanceFactorId);
  let warn = '';
  if (sumLow > 100) {
    warn = `<br><span style="color:var(--dk-red-fg, #dc2626);font-weight:600"><span class="fl-warn" aria-hidden="true"></span> Sum of controlled LOWs is ${sumLow.toFixed(1)}% &gt; 100% — no room for the balance.</span>`;
  } else if (sumHigh < 0) {
    warn = `<br><span style="color:var(--dk-red-fg, #dc2626);font-weight:600"><span class="fl-warn" aria-hidden="true"></span> Sum of controlled HIGHs is negative.</span>`;
  } else if (balLow < 0 || balHigh > 100) {
    warn = `<br><span style="color:var(--dk-amber-fg, #d97706)"><span class="fl-warn" aria-hidden="true"></span> Some generated rows will fall outside [0, 100]% on ${esc(balanceName)} and be dropped.</span>`;
  }
  return `Σ controlled = <strong>${sumLow.toFixed(1)} – ${sumHigh.toFixed(1)}%</strong> · <strong>${esc(balanceName)}</strong> auto-fills to <strong>${balLow.toFixed(1)} – ${balHigh.toFixed(1)}%</strong>${warn}`;
}

// ---- "How constraints work" primer -----------------------------------------
// Deliberately a STATIC popover rather than the app's ✦ Explain (which routes to
// _aiAskInline): that needs a BYO Gemini key, and this is reference material a
// user should get whether or not they have one. Reuses the Ingredients
// search-help pattern — same .ing-info-tip styling, hover-delay + tap-toggle.
const _ASM_CONSTRAINT_HELP = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.4ad45a1bb2", { defaultValue: "<strong>Constraints</strong> narrow where runs may land.<br><br> Each factor's <em>low/high</em> already gives a box. A constraint is one rule <em>across</em> factors, of the form:<br> <code style=\"background:#1e293b;padding:1px 4px;border-radius:3px\">coefficient × factor + … ≤ value</code><br><br> <strong>The coefficient</strong> is the multiplier. Leave it at <strong>1</strong> for a plain sum — <em>1×Binder + 1×Thickener ≤ 12</em> means \"these two together never exceed 12\".<br><br> <strong>Ratios</strong> need the algebra: \"oil at most 3:1 to water\" is <em>1×Oil − 3×Water ≤ 0</em>. Use <strong>+ Add ratio rule</strong> and it writes both bounds for you.<br><br> <strong>AUTO rows</strong> come from the balance factor (or a base formula's balance) and can't be edited here — change the balance picker instead.<br><br> The read-out below tells you whether any recipe can satisfy every rule, and roughly how much of the box survives.<br><br> <strong>How designs handle rules.</strong> Full factorial, CCD, Box-Behnken and the rest choose their points from the <em>box</em> and are then checked against your rules. With tight rules some points fall outside, and you'll be told exactly what doesn't fit before anything is created — a filtered design is no longer the design you picked, since its balance comes from the complete set of points. Widening a range or relaxing a rule is usually the fix.<br><br> <strong>D-optimal</strong> (Pro) is the exception: it chooses its runs from <em>inside</em> your rules for a run budget you set, so nothing is generated and then discarded. It is the design type built for constrained regions." }) : (`
  <strong>Constraints</strong> narrow where runs may land.<br><br>
  Each factor's <em>low/high</em> already gives a box. A constraint is one rule
  <em>across</em> factors, of the form:<br>
  <code style="background:#1e293b;padding:1px 4px;border-radius:3px">coefficient × factor + … ≤ value</code><br><br>
  <strong>The coefficient</strong> is the multiplier. Leave it at <strong>1</strong>
  for a plain sum — <em>1×Binder + 1×Thickener ≤ 12</em> means "these two together
  never exceed 12".<br><br>
  <strong>Ratios</strong> need the algebra: "oil at most 3:1 to water" is
  <em>1×Oil − 3×Water ≤ 0</em>. Use <strong>+ Add ratio rule</strong> and it writes
  both bounds for you.<br><br>
  <strong>AUTO rows</strong> come from the balance factor (or a base formula's balance) and can't be edited here —
  change the balance picker instead.<br><br>
  The read-out below tells you whether any recipe can satisfy every rule, and
  roughly how much of the box survives.<br><br>
  <strong>How designs handle rules.</strong> Full factorial, CCD, Box-Behnken and the
  rest choose their points from the <em>box</em> and are then checked against your
  rules. With tight rules some points fall outside, and you'll be told exactly what
  doesn't fit before anything is created — a filtered design is no longer the design
  you picked, since its balance comes from the complete set of points. Widening a
  range or relaxing a rule is usually the fix.<br><br>
  <strong>D-optimal</strong> (Pro) is the exception: it chooses its runs from
  <em>inside</em> your rules for a run budget you set, so nothing is generated and
  then discarded. It is the design type built for constrained regions.`));

let _asmConstraintTipEl = null, _asmConstraintTipTimer = null;
function _asmDoeConstraintHelpShow(btn) {
  _asmDoeConstraintHelpHide();
  const tip = document.createElement('div');
  tip.className = 'ing-info-tip';
  tip.innerHTML = _ASM_CONSTRAINT_HELP;
  document.body.appendChild(tip);
  const r = btn.getBoundingClientRect();
  // Tall content inside a tall modal: prefer below, flip above, then CLAMP into
  // the viewport regardless. The clamp matters because the anchor itself can be
  // scrolled out of view, in which case both "below" and "above" are off-screen
  // and an unclamped tip renders where nobody can read it.
  const vh = window.innerHeight;
  const maxH = vh - 16;
  if (tip.offsetHeight > maxH) {
    tip.style.maxHeight = maxH + 'px';
    tip.style.overflowY = 'auto';
    tip.style.pointerEvents = 'auto';   // .ing-info-tip is pointer-events:none; it must be scrollable when capped
  }
  const h = tip.offsetHeight;
  const below = vh - r.bottom;
  let top = (below > h + 12) ? (r.bottom + 6) : (r.top - h - 6);
  top = Math.max(8, Math.min(top, vh - h - 8));
  tip.style.top = top + 'px';
  tip.style.left = Math.max(8, Math.min(r.left - 8, window.innerWidth - tip.offsetWidth - 8)) + 'px';
  _asmConstraintTipEl = tip;
}
function _asmDoeConstraintHelpEnter(btn) {
  clearTimeout(_asmConstraintTipTimer);
  _asmConstraintTipTimer = setTimeout(() => _asmDoeConstraintHelpShow(btn), 500);
}
function _asmDoeConstraintHelpHide() {
  clearTimeout(_asmConstraintTipTimer);
  if (_asmConstraintTipEl) { _asmConstraintTipEl.remove(); _asmConstraintTipEl = null; }
}
function _asmDoeConstraintHelpToggle(btn) {   // tap on touch — no hover
  if (_asmConstraintTipEl) _asmDoeConstraintHelpHide(); else _asmDoeConstraintHelpShow(btn);
}

// ---- Design-space plot ------------------------------------------------------
// The whole point of constraints and D-optimal is spatial, and the maths that
// expresses them is not. A chemist who cannot read `1·Oil − 3·Water ≤ 0` can
// read a shaded wedge with dots in it instantly — and it is the only way to SEE
// what D-optimal is doing differently: runs hugging the boundary of the region
// you actually have, rather than sitting on box corners you cannot use.
//
// Raw canvas rather than Chart.js: shading an arbitrary polygon is awkward in a
// charting library and trivial as a grid fill, and the grid doubles as the
// feasibility test so there is only one source of truth for "is this point in".

const _ASM_SPACE_GRID = 64;       // cells per axis in the single-pair view
const _ASM_SPACE_GRID_SMALL = 30; // …and in each matrix panel, where detail matters less

// Axes are chosen from the CONTROLLED factors. In mixture mode the balance is
// not free — it is 100 − Σ(others) — so plotting it as an independent axis would
// draw a space the design can never move through.
function _asmDoeSpaceFactors(state) {
  const A = state || _asmDoeGen;
  const bal = _asmDoeEffectiveBalanceId(A);
  return (A.factors || []).filter(f => f.id && f.id !== bal);
}

// Simplex-Lattice and Scheffé D-optimal runs total 100% by construction, so that total isn't a rule the generators
// take (_asmDoeEffectiveConstraints stays out of it) but the plot must shade it: Sucrose 95 + Flavor 95 read "always
// allowed" (Jun, 6 Nov). Null on a base (blocked anyway) or while a factor's range is unfinished.
function _asmDoeMixtureTotalRule(A) {
  const st = A || _asmDoeGen;
  if (st.designType !== 'simplex' && !(st.designType === 'dopt' && _asmDoeIsMixtureModel(st.doptModel))) return null;
  if (st.baseFormulaId) return null;
  const facs = (st.factors || []).filter(f => f.id);
  if (facs.length < 2 || facs.some(f => !Number.isFinite(parseFloat(f.low)) || !Number.isFinite(parseFloat(f.high)))) return null;
  return { id: '__mixture_total__', derived: true, terms: facs.map(f => ({ id: f.id, coef: 1 })), op: '==', rhs: 100 };
}

// Verdict for one cell, PROJECTED over the factors that aren't on screen:
//   'always'    — feasible whatever the off-screen factors do
//   'sometimes' — feasible for at least some setting of them
//   'never'     — no setting works
//
// This replaces an earlier midpoint SLICE, which was not merely less informative
// but wrong: with a constraint spanning an off-screen factor, genuinely valid
// runs were drawn on "ruled out" shading (measured: 2 of 10). A plotted point
// contradicting its own background destroys trust in the picture and the
// generator behind it. Under projection that cannot happen — a feasible run's
// cell is 'always' or 'sometimes' by construction.
//
// Each constraint is bounded exactly by interval arithmetic over the off-screen
// box. Combining is where it stays honest rather than exact: ANY constraint
// impossible ⇒ 'never' (sound), ALL constraints always-satisfied ⇒ 'always'
// (sound). The mixed case is reported as 'sometimes', which can be optimistic
// when two constraints are individually satisfiable but not jointly — proving
// that needs an LP. Being optimistic in the middle tone is the safe direction:
// it never contradicts a real run, it only shades a little too generously.
function _asmDoeCellVerdict(xv, yv, fx, fy, others, cons) {
  let allAlways = true;
  for (const c of cons) {
    let R = (+c.rhs || 0);
    let lo = 0, hi = 0, touches = false;
    for (const t of c.terms || []) {
      const coef = +t.coef || 0;
      if (t.id === fx.id) { R -= coef * xv; touches = true; continue; }
      if (t.id === fy.id) { R -= coef * yv; touches = true; continue; }
      const f = others.find(o => o.id === t.id);
      if (!f) continue;
      const a = coef * (parseFloat(f.low) || 0), b = coef * (parseFloat(f.high) || 0);
      lo += Math.min(a, b); hi += Math.max(a, b);
      touches = true;
    }
    if (!touches) continue;
    const eps = _ASM_CONSTRAINT_TOL;
    let verdict;
    if (c.op === '>=')      verdict = (lo >= R - eps) ? 'always' : (hi < R - eps ? 'never' : 'sometimes');
    else if (c.op === '==') verdict = (R < lo - eps || R > hi + eps) ? 'never' : ((lo === hi && Math.abs(lo - R) <= eps) ? 'always' : 'sometimes');
    else                    verdict = (hi <= R + eps) ? 'always' : (lo > R + eps ? 'never' : 'sometimes');
    if (verdict === 'never') return 'never';
    if (verdict !== 'always') allAlways = false;
  }
  return allAlways ? 'always' : 'sometimes';
}

// ---- Rendering a SAVED design's picture (for the report) --------------------
// A design record stores factors as {ingredientId | formulationId, name, low,
// high, unit} (a base factor carries formulationId) and its runs as a plain
// matrix keyed by that id. Reshape into the same state object the live generator
// uses so _asmDoeDrawPanel can draw it unchanged — one drawing path, so a report
// can never show a different region from the screen.
function _asmDoeDesignState(d) {
  if (!d) return null;
  return {
    factors: (d.factors || []).map(f => ({ id: f.ingredientId || f.formulationId, low: f.low, high: f.high, unit: f.unit || '%' })),
    constraints: (d.constraints || []).map(c => ({ ...c })),
    designType: d.designType,
    doptModel: (d.settings || {}).doptModel,
    mixtureMode: !!d.mixtureMode,
    balanceFactorId: d.balanceFactorId || '',
    _lastRuns: (d.runs || []).map(r => ({ ...r })),
  };
}
// Render one factor pair of a saved design to a PNG data URL, for embedding in
// the printed report (an <img> survives print and PDF export; a <canvas> does not).
function _asmDoeDesignChartPng(d, xi, yi, w, h) {
  try {
    const state = _asmDoeDesignState(d);
    if (!state || _asmDoeSpaceFactors(state).length < 2) return null;
    const cv = document.createElement('canvas');
    // clientWidth/Height are 0 for a detached canvas, which the draw code uses
    // for its layout maths — set both so it lays out as if it were on screen.
    Object.defineProperty(cv, 'clientWidth',  { value: w });
    Object.defineProperty(cv, 'clientHeight', { value: h });
    _asmDoeDrawPanel(cv, xi, yi, { state, compact: false, print: true });
    return cv.toDataURL('image/png');
  } catch (e) { console.warn('[doe] chart render failed', e); return null; }
}

// One-factor design space: a number line. Same vocabulary as the pair panel —
// green/red for allowed vs ruled out, markers sized and labelled by how many
// runs sit at that level — so the two read as the same picture at different
// dimensions rather than as two unrelated charts.
// The region shading on the design-space canvases: light, or in Dark the deep tones
// the legend swatches already use (--dk-green-bg2 / --dk-yellow-bg2 / --dk-red-bg), so
// the plot isn't a bright mint block on a dark card. `print` keeps the light ones (the
// report PNG goes on paper).
function _asmDoeRegionFill(print) {
  const dark = !print && typeof flIsDarkTheme === 'function' && flIsDarkTheme();
  return dark
    ? { always: '#052e16', sometimes: '#3d360a', never: '#2a1215' }
    : { always: '#dcfce7', sometimes: '#fef9c3', never: '#fef2f2' };
}
function _asmDoeDraw1D(cv) {
  const A = _asmDoeGen;
  const named = _asmDoeSpaceFactors(A);
  if (!cv || named.length !== 1) return;
  const f = named[0];
  const lo = parseFloat(f.low) || 0, hi = parseFloat(f.high) || 0;
  if (!(hi > lo)) return;

  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth || 300, h = cv.clientHeight || 90;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const padL = 10, padR = 10, bandTop = 16, bandH = 26;
  const pw = Math.max(8, w - padL - padR);
  const sx = (v) => padL + ((v - lo) / (hi - lo)) * pw;

  const cons = _asmDoeEffectiveConstraints(A)
    .filter(c => (c.terms || []).length)
    .map(c => _asmDoeNormalizeConstraint(c, A));

  // Feasibility along the line, at the same grid resolution the panel uses.
  const G = 120;
  for (let g = 0; g < G; g++) {
    const v = lo + (hi - lo) * ((g + 0.5) / G);
    const ok = _asmDoeFeasibleVec([v], [f], cons);
    const _F = _asmDoeRegionFill();
    ctx.fillStyle = ok ? _F.always : _F.never;
    ctx.fillRect(padL + (g / G) * pw, bandTop, Math.ceil(pw / G) + 0.5, bandH);
  }
  ctx.strokeStyle = flInk('#cbd5e1'); ctx.lineWidth = 1;
  ctx.strokeRect(padL + 0.5, bandTop + 0.5, pw - 1, bandH - 1);

  // Runs, stacked by level — replicates and repeated design points land together.
  const runs = A._lastRuns || [];
  const stacks = new Map();
  runs.forEach((r, ri) => {
    const v = +r[f.id];
    if (!Number.isFinite(v)) return;
    const st = stacks.get(v);
    if (st) { st.n++; st.idx.push(ri); } else stacks.set(v, { v, n: 1, idx: [ri] });
  });
  const maxN = Math.max(1, ...[...stacks.values()].map(x => x.n));
  const hits1 = [];
  ctx.strokeStyle = '#1e40af';
  stacks.forEach(st => {
    const grow = maxN > 1 ? Math.sqrt(st.n / maxN) : 1;
    const r = 4 * (1 + 0.8 * grow);
    const cy = bandTop + bandH / 2;
    hits1.push({ x: sx(st.v), y: cy, r, idx: st.idx });
    ctx.fillStyle = 'rgba(37,99,235,0.75)';
    ctx.beginPath(); ctx.arc(sx(st.v), cy, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    if (st.n > 1) {
      ctx.fillStyle = flInk('#fff');
      ctx.font = '600 9px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(st.n), sx(st.v), cy);
      ctx.textBaseline = 'alphabetic';
    }
  });
  _asmDoeDrawHoverRings(ctx, hits1);
  _asmDoeBindHit(cv, hits1);

  // Axis: ends, plus the level of each distinct run position.
  ctx.fillStyle = flInk('#334155');
  ctx.font = '10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  // In the unit the factor is typed in (parts, grams on a base), with it named (dogfood 17 Dec, round 9).
  const _bi1 = typeof _asmDoeBaseInfo === 'function' ? _asmDoeBaseInfo(A) : null;
  const _f1 = _asmDoeSpaceFactors(A)[0];
  const _sc1 = (_f1 && _f1.entry !== 'pct' && _bi1 && !_bi1.error && _asmDoeIsPctUnit(String(_f1.unit || '%').trim()) && typeof _asmDoeBaseUnitScale === 'function') ? _asmDoeBaseUnitScale(A, _bi1, _f1.id) : null;
  const _t1 = v => String(+(+(_sc1 ? v * _sc1.k : v)).toFixed(_sc1 ? 2 : 4)) + (_sc1 && _sc1.unit ? ' ' + _sc1.unit : '');
  ctx.textAlign = 'left';  ctx.fillText(_t1(lo), padL, bandTop - 4);
  ctx.textAlign = 'right'; ctx.fillText(_t1(hi), padL + pw, bandTop - 4);
  ctx.textAlign = 'center'; ctx.fillStyle = flInk('#64748b');
  ctx.font = '9.5px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  [...stacks.values()].sort((a, b) => a.v - b.v).forEach(st => {
    if (Math.abs(st.v - lo) < (hi - lo) * 1e-3 || Math.abs(st.v - hi) < (hi - lo) * 1e-3) return;   // the ends are named above
    ctx.fillText(_t1(st.v), sx(st.v), bandTop + bandH + 12);
  });
}

// Draw one pair panel. Shared by the single-pair view and every matrix cell, so
// the two can never disagree about what the region looks like.
// The three components of a mixture, in the order they were entered. Unlike
// _asmDoeSpaceFactors this KEEPS the balance factor: on a blend triangle the
// balance component is an axis like any other — it is only "derived" in the
// Cartesian view, where it would be a redundant fourth dimension.
function _asmDoeTernaryComponents(state) {
  const A = state || _asmDoeGen;
  return (A.factors || []).filter(f => f.id);
}
function _asmDoeCanTernary(state) {
  const A = state || _asmDoeGen;
  return _asmDoeIsMixtureDesign(A) && _asmDoeTernaryComponents(A).length === 3;
}

// Blend triangle (ternary plot) for a 3-component mixture.
//
// Why this and not the Cartesian pair plot: three components summing to a
// constant have only TWO degrees of freedom, so the design space is a triangle,
// not a box. Plotting x1 against x2 projects that triangle onto axes which do
// not respect the constraint — the region reads as a lopsided right triangle and
// the third component is invisible, inferred as "whatever is left". On the
// simplex each vertex is a pure component, each edge a two-component blend, the
// centre an equal-parts blend, and distances mean something.
//
// It is also STRICTLY more honest here. The pair plot must project over the
// factors it cannot show, which forces a third "sometimes feasible" tone (see
// _asmDoeCellVerdict). With three components a barycentric point IS a complete
// point, so every cell is decided exactly — allowed or ruled out, nothing in
// between.
function _asmDoeDrawTernary(cv, opts) {
  const o = opts || {};
  const A = o.state || _asmDoeGen;
  const comps = _asmDoeTernaryComponents(A);
  if (!cv || comps.length !== 3) return;
  const total = 100;

  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth || 260, h = cv.clientHeight || 240;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  // Equilateral triangle, sized to whichever of width/height binds.
  const padX = 30, padTop = 16, padBot = 24;
  const availW = Math.max(20, w - padX * 2), availH = Math.max(20, h - padTop - padBot);
  const side = Math.min(availW, availH / (Math.sqrt(3) / 2));
  const triH = side * (Math.sqrt(3) / 2);
  const cx = w / 2, top = padTop + (availH - triH) / 2;
  const Ax = cx, Ay = top;                       // component 0 — apex
  const Bx = cx - side / 2, By = top + triH;     // component 1 — bottom left
  const Cx = cx + side / 2, Cy = top + triH;     // component 2 — bottom right
  // Barycentric → canvas. a+b+c = 1, each weight pulls toward its own vertex.
  const proj = (a, b, c) => ({ x: a * Ax + b * Bx + c * Cx, y: a * Ay + b * By + c * Cy });

  const cons = (A.constraints || []).filter(c => (c.terms || []).length);
  // The region is bounds AND rules, exactly as _asmMixtureCandidates builds it:
  // it constructs candidates within low/high by construction and then filters
  // them through the rules. _asmDoeFeasibleVec answers ONLY the rules half — it
  // returns true immediately when there are none — so shading on it alone
  // painted the whole triangle green for a bounds-only region (a paint with
  // pigment pinned to 10-35% and no rule written down). Both halves here, or the
  // picture disagrees with the generator that drew the dots on it.
  const lo = comps.map(f => parseFloat(f.low));
  const hi = comps.map(f => parseFloat(f.high));
  const feasible = (a, b, c) => {
    const pt = [a, b, c].map(v => v * total);
    for (let i = 0; i < 3; i++) {
      if (Number.isFinite(lo[i]) && pt[i] < lo[i] - 1e-9) return false;
      if (Number.isFinite(hi[i]) && pt[i] > hi[i] + 1e-9) return false;
    }
    try { return _asmDoeFeasibleVec(pt, comps, cons); } catch (_) { return true; }
  };

  // Shade by subdividing the triangle into small upward/downward sub-triangles
  // and testing each centroid. Exact, per the note above — two tones only.
  const N = o.grid || 26;
  const _TF = _asmDoeRegionFill(o.print);
  for (let i = 0; i < N; i++) {
    for (let j = 0; j + i < N; j++) {
      const k = N - 1 - i - j;
      const cells = [[[i + 1, j, k], [i, j + 1, k], [i, j, k + 1]]];
      if (k > 0) cells.push([[i + 1, j + 1, k - 1 + 0], [i + 1, j, k], [i, j + 1, k]]);
      for (const tri of cells) {
        const pts = tri.map(([ia, ib, ic]) => proj(ia / N, ib / N, ic / N));
        const ca = (tri[0][0] + tri[1][0] + tri[2][0]) / (3 * N);
        const cb = (tri[0][1] + tri[1][1] + tri[2][1]) / (3 * N);
        ctx.fillStyle = feasible(ca, cb, Math.max(0, 1 - ca - cb)) ? _TF.always : _TF.never;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y); ctx.lineTo(pts[1].x, pts[1].y); ctx.lineTo(pts[2].x, pts[2].y);
        ctx.closePath(); ctx.fill();
      }
    }
  }

  // Lattice guides at 20% steps — the same grid a simplex-lattice design lands on.
  ctx.strokeStyle = 'rgba(148,163,184,0.55)'; ctx.lineWidth = 0.6;
  for (let t = 1; t <= 4; t++) {
    const f = t / 5;
    const lines = [
      [proj(f, 1 - f, 0), proj(f, 0, 1 - f)],
      [proj(1 - f, f, 0), proj(0, f, 1 - f)],
      [proj(1 - f, 0, f), proj(0, 1 - f, f)],
    ];
    lines.forEach(([p1, p2]) => { ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke(); });
  }

  ctx.strokeStyle = flInk('#94a3b8'); ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(Ax, Ay); ctx.lineTo(Bx, By); ctx.lineTo(Cx, Cy); ctx.closePath(); ctx.stroke();

  // Runs. Stacked like the Cartesian panel, so repeats read as one bigger marker.
  const runs = A._lastRuns || [];
  if (runs.length) {
    const stacks = new Map();
    runs.forEach((r, ri) => {
      const v = comps.map(f => +r[f.id]);
      if (v.some(x => !Number.isFinite(x))) return;
      const sum = v.reduce((x, y) => x + y, 0) || 1;
      const key = v.map(x => Math.round(x * 1e4)).join('|');
      const st = stacks.get(key);
      if (st) { st.n++; st.idx.push(ri); } else stacks.set(key, { a: v[0] / sum, b: v[1] / sum, c: v[2] / sum, n: 1, idx: [ri] });
    });
    const maxN = Math.max(1, ...[...stacks.values()].map(s2 => s2.n));
    const hitsT = [];
    ctx.strokeStyle = '#1e40af'; ctx.lineWidth = 1;
    stacks.forEach(st => {
      const grow = maxN > 1 ? Math.sqrt(st.n / maxN) : 1;
      const r2 = 3.2 * (1 + 0.9 * grow);
      const p = proj(st.a, st.b, st.c);
      hitsT.push({ x: p.x, y: p.y, r: r2, idx: st.idx });
      ctx.fillStyle = 'rgba(37,99,235,0.75)';
      ctx.beginPath(); ctx.arc(p.x, p.y, r2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      if (st.n > 1 && r2 >= 4.0) {
        ctx.fillStyle = flInk('#fff');
        ctx.font = `600 ${Math.min(9, Math.max(6.5, r2 * 1.5))}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(st.n), p.x, p.y);
        ctx.textBaseline = 'alphabetic';
      }
    });
    _asmDoeDrawHoverRings(ctx, hitsT);
    _asmDoeBindHit(cv, hitsT);
  }

  // Vertex labels — each corner is 100% of that component.
  const nameOf = (id) => {
    if (A._names && A._names[id]) return A._names[id];
    return _asmDoeEntityName(id);
  };
  const short = (t, n) => t.length > n ? t.slice(0, n - 1) + '…' : t;
  ctx.fillStyle = flInk('#334155');
  ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(short(nameOf(comps[0].id), 22), Ax, Ay - 5);
  ctx.textAlign = 'left';   ctx.fillText(short(nameOf(comps[1].id), 16), Math.max(2, Bx - 14), By + 14);
  ctx.textAlign = 'right';  ctx.fillText(short(nameOf(comps[2].id), 16), Math.min(w - 2, Cx + 14), Cy + 14);
  ctx.textAlign = 'left';
}

// ---- Blend tetrahedron (4-component mixture) -------------------------------
// Four components summing to a constant have THREE degrees of freedom, so the
// design space is a regular tetrahedron — one dimension up from the triangle.
// The same honesty argument applies: a Cartesian pair plot would project over
// the factors it cannot show. Here every barycentric point is a complete blend.
//
// The feasible region is rendered as a depth-sorted POINT CLOUD of allowed
// blends, not as filled voxels: inside a solid, red "ruled out" cells would
// occlude the green ones and read as mud. So empty space IS the ruled-out
// region, stated plainly in the legend. Scoped to exactly 4 components. 5+ is
// DELIBERATELY not a dedicated blend view (decided 2026-07-25): a 4-simplex+ has
// no honest single picture, ternary slice-stacks don't build intuition, and the
// "All factors" parallel-coordinates view already scales to any component count
// and reads better for 5+. So 5+ mixtures fall through to Pair / All factors —
// that IS the answer, not a placeholder for slices.
function _asmDoeTetraComponents(state) {
  return ((state || _asmDoeGen).factors || []).filter(f => f.id);
}
function _asmDoeCanTetra(state) {
  const A = state || _asmDoeGen;
  return _asmDoeIsMixtureDesign(A) && _asmDoeTetraComponents(A).length === 4;
}
// Regular tetrahedron vertices, centred on the origin.
const _ASM_TETRA_V = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]];

function _asmDoeDrawTetra(cv, opts) {
  const o = opts || {};
  const A = o.state || _asmDoeGen;
  const comps = _asmDoeTetraComponents(A);
  if (!cv || comps.length !== 4) return;
  const total = 100;

  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth || 260, h = cv.clientHeight || 250;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  // Rotation carried on state so a drag persists across redraws. Default to a
  // three-quarter view so the first paint reads as a solid, not a flat outline.
  const rot = A._tetraRot || (A._tetraRot = { yaw: 0.62, pitch: 0.48 });
  const cyaw = Math.cos(rot.yaw), syaw = Math.sin(rot.yaw);
  const cpit = Math.cos(rot.pitch), spit = Math.sin(rot.pitch);
  const rotate = (x, y, z) => {
    const x1 = x * cyaw + z * syaw, z1 = -x * syaw + z * cyaw;      // yaw about Y
    const y2 = y * cpit - z1 * spit, z2 = y * spit + z1 * cpit;     // pitch about X
    return { x: x1, y: y2, z: z2 };
  };

  // Fit: the vertices span ±1 on each axis; a scale on the smaller dimension
  // with padding keeps the whole solid on-canvas at any rotation.
  const cx = w / 2, cy = h / 2;
  // A vertex sits at distance |V| = √3 from the centre, so its projection reaches
  // ±√3·scale at some rotation. Size the scale so that reach PLUS a label margin
  // always fits the smaller half-dimension — then no spin can crop a corner. (A
  // fixed fraction of min(w,h) can't guarantee this: it ignores the √3 reach.)
  const labelMargin = 26;
  const scale = Math.max(20, (Math.min(w, h) / 2 - labelMargin) / Math.sqrt(3));
  const project = (bary) => {
    const px = bary[0] * _ASM_TETRA_V[0][0] + bary[1] * _ASM_TETRA_V[1][0] + bary[2] * _ASM_TETRA_V[2][0] + bary[3] * _ASM_TETRA_V[3][0];
    const py = bary[0] * _ASM_TETRA_V[0][1] + bary[1] * _ASM_TETRA_V[1][1] + bary[2] * _ASM_TETRA_V[2][1] + bary[3] * _ASM_TETRA_V[3][1];
    const pz = bary[0] * _ASM_TETRA_V[0][2] + bary[1] * _ASM_TETRA_V[1][2] + bary[2] * _ASM_TETRA_V[2][2] + bary[3] * _ASM_TETRA_V[3][2];
    const r = rotate(px, py, pz);
    return { x: cx + r.x * scale, y: cy - r.y * scale, z: r.z };
  };

  // Feasibility — bounds AND rules, identical to the triangle and to what
  // _asmMixtureCandidates builds the actual runs against.
  const cons = (A.constraints || []).filter(c => (c.terms || []).length);
  const lo = comps.map(f => parseFloat(f.low));
  const hi = comps.map(f => parseFloat(f.high));
  const feasible = (bary) => {
    const pt = bary.map(v => v * total);
    for (let i = 0; i < 4; i++) {
      if (Number.isFinite(lo[i]) && pt[i] < lo[i] - 1e-9) return false;
      if (Number.isFinite(hi[i]) && pt[i] > hi[i] + 1e-9) return false;
    }
    try { return _asmDoeFeasibleVec(pt, comps, cons); } catch (_) { return true; }
  };

  // Wireframe first (behind the cloud). Vertex order 0-1-2-3, all six edges.
  const vproj = _ASM_TETRA_V.map((v, i) => { const b = [0, 0, 0, 0]; b[i] = 1; return project(b); });
  ctx.strokeStyle = 'rgba(148,163,184,0.6)'; ctx.lineWidth = 1;
  const edges = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
  edges.forEach(([a, b]) => { ctx.beginPath(); ctx.moveTo(vproj[a].x, vproj[a].y); ctx.lineTo(vproj[b].x, vproj[b].y); ctx.stroke(); });

  // Feasible cloud: a barycentric lattice, feasible points only, depth-sorted
  // back-to-front with alpha + radius as depth cues.
  const M = o.grid || 15;
  const cloud = [];
  for (let i = 0; i <= M; i++)
    for (let j = 0; i + j <= M; j++)
      for (let k = 0; i + j + k <= M; k++) {
        const l = M - i - j - k;
        const bary = [i / M, j / M, k / M, l / M];
        if (feasible(bary)) cloud.push(project(bary));
      }
  cloud.sort((p, q) => p.z - q.z);
  const zs = cloud.map(p => p.z);
  const zmin = Math.min(...zs, -1), zmax = Math.max(...zs, 1);
  cloud.forEach(p => {
    const t = (p.z - zmin) / (zmax - zmin || 1);       // 0 far … 1 near
    ctx.fillStyle = `rgba(22,163,74,${(0.14 + 0.34 * t).toFixed(3)})`;
    const r = 1.6 + 1.6 * t;
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
  });

  // Run markers — stacked repeats, depth-sorted, drawn over the cloud.
  const runs = A._lastRuns || [];
  if (runs.length) {
    const stacks = new Map();
    runs.forEach((r, ri) => {
      const v = comps.map(f => +r[f.id]);
      if (v.some(x => !Number.isFinite(x))) return;
      const sum = v.reduce((x, y) => x + y, 0) || 1;
      const key = v.map(x => Math.round(x * 1e4)).join('|');
      const st = stacks.get(key);
      if (st) { st.n++; st.idx.push(ri); } else stacks.set(key, { bary: v.map(x => x / sum), n: 1, idx: [ri] });
    });
    const maxN = Math.max(1, ...[...stacks.values()].map(s2 => s2.n));
    const pts = [...stacks.values()].map(st => ({ ...project(st.bary), n: st.n, idx: st.idx }));
    pts.sort((p, q) => p.z - q.z);
    const hits4 = [];
    pts.forEach(p => {
      const grow = maxN > 1 ? Math.sqrt(p.n / maxN) : 1;
      const r2 = 3 * (1 + 0.9 * grow);
      hits4.push({ x: p.x, y: p.y, r: r2, idx: p.idx });
      ctx.fillStyle = 'rgba(37,99,235,0.85)';
      ctx.strokeStyle = '#1e40af'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(p.x, p.y, r2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      if (p.n > 1 && r2 >= 4) {
        ctx.fillStyle = flInk('#fff');
        ctx.font = `600 ${Math.min(9, Math.max(6.5, r2 * 1.4))}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(p.n), p.x, p.y);
        ctx.textBaseline = 'alphabetic';
      }
    });
    _asmDoeDrawHoverRings(ctx, hits4);
    _asmDoeBindHit(cv, hits4);
  }

  // Vertex labels — each corner is 100% of that component.
  const nameOf = (id) => {
    if (A._names && A._names[id]) return A._names[id];
    return _asmDoeEntityName(id);
  };
  const short = (t, n) => t.length > n ? t.slice(0, n - 1) + '…' : t;
  ctx.fillStyle = flInk('#334155');
  ctx.font = '600 9.5px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  vproj.forEach((p, i) => {
    // Nudge the label away from the body centre so it clears the wireframe.
    const dx = p.x - cx, dy = p.y - cy;
    const m = Math.hypot(dx, dy) || 1;
    ctx.textAlign = dx > 6 ? 'left' : dx < -6 ? 'right' : 'center';
    ctx.fillText(short(nameOf(comps[i].id), 16), p.x + (dx / m) * 8, p.y + (dy / m) * 8 + 3);
  });
  ctx.textAlign = 'left';

  // Drag-to-rotate. The window listeners are attached ONCE (module flag), and the
  // per-canvas mousedown just records the active drag — attaching window
  // listeners per canvas would leak a pair on every panel re-render, since each
  // refresh mints a fresh canvas element.
  cv.style.cursor = 'grab';
  if (!cv._tetraDown) {
    cv._tetraDown = true;
    cv.addEventListener('mousedown', (e) => {
      _asmTetraDrag = { cv, opts, x: e.clientX, y: e.clientY, yaw: _asmDoeGen._tetraRot.yaw, pitch: _asmDoeGen._tetraRot.pitch };
      cv.style.cursor = 'grabbing';
      e.preventDefault();
    });
  }
  if (!_asmTetraWindowWired) {
    _asmTetraWindowWired = true;
    window.addEventListener('mousemove', (e) => {
      const d = _asmTetraDrag;
      if (!d || !d.cv.isConnected) { if (d) _asmTetraDrag = null; return; }
      const st = _asmDoeGen._tetraRot;
      st.yaw = d.yaw + (e.clientX - d.x) * 0.01;
      st.pitch = Math.max(-1.4, Math.min(1.4, d.pitch + (e.clientY - d.y) * 0.01));
      _asmDoeDrawTetra(d.cv, d.opts);
    });
    window.addEventListener('mouseup', () => {
      if (_asmTetraDrag) { try { _asmTetraDrag.cv.style.cursor = 'grab'; } catch (_) {} _asmTetraDrag = null; }
    });
  }
}
let _asmTetraDrag = null;
let _asmTetraWindowWired = false;

function _asmDoeDrawPanel(cv, xi, yi, opts) {
  const o = opts || {};
  // On paper (the report PNG) the colours stay the light originals, whatever the theme.
  const _ink = o.print ? (c => c) : flInk;
  const A = o.state || _asmDoeGen;
  const named = _asmDoeSpaceFactors(A);
  if (!cv || named.length < 2) return;
  const fx = named[Math.min(xi, named.length - 1)], fy = named[Math.min(yi, named.length - 1)];
  const xLo = parseFloat(fx.low) || 0, xHi = parseFloat(fx.high) || 0;
  const yLo = parseFloat(fy.low) || 0, yHi = parseFloat(fy.high) || 0;
  const others = named.filter(f => f.id !== fx.id && f.id !== fy.id);

  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth || 240, h = cv.clientHeight || 180;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const compact = !!o.compact;
  // Room for the y title (two lines) + tick labels, and the x ticks + title below.
  const padL = compact ? 15 : 54, padR = compact ? 6 : 10;
  const padT = compact ? 6 : 10, padB = compact ? 15 : 44;
  const pw = Math.max(8, w - padL - padR), ph = Math.max(8, h - padT - padB);
  // The factor range sits INSIDE the box with a margin, so a run at low or high is
  // drawn whole instead of half-clipped by the edge (2026-10-10).
  const M = compact ? 4 : 9;
  const rx0 = padL + M, rw = Math.max(4, pw - 2 * M), ry0 = padT + M, rh = Math.max(4, ph - 2 * M);
  // The axes span low..high, widened to any run outside it (a central composite's
  // axial points sit α × beyond), which were drawn off the canvas. The shading and
  // the box stay on low..high; outside it is left unshaded.
  const runsAll = A._lastRuns || [];
  const ext = (id, lo, hi) => {
    let a = Math.min(lo, hi), b = Math.max(lo, hi);
    runsAll.forEach(r => { const v = +r[id]; if (Number.isFinite(v)) { if (v < a) a = v; if (v > b) b = v; } });
    return [a, b];
  };
  const [vx0, vx1] = ext(fx.id, xLo, xHi), [vy0, vy1] = ext(fy.id, yLo, yHi);
  const sx = (v) => rx0 + (vx1 === vx0 ? 0.5 : (v - vx0) / (vx1 - vx0)) * rw;
  const sy = (v) => ry0 + rh - (vy1 === vy0 ? 0.5 : (v - vy0) / (vy1 - vy0)) * rh;
  const bx0 = sx(Math.min(xLo, xHi)), bx1 = sx(Math.max(xLo, xHi)), by0 = sy(Math.max(yLo, yHi)), by1 = sy(Math.min(yLo, yHi));
  const bw = Math.max(1, bx1 - bx0), bh = Math.max(1, by1 - by0);

  // Constraints normalised so the balance factor (if any) is substituted out and
  // every rule is expressed over the free factors the axes actually show.
  const _mixTotal = _asmDoeMixtureTotalRule(A);
  const cons = _asmDoeEffectiveConstraints(A).concat(_mixTotal ? [_mixTotal] : [])
    .filter(c => (c.terms || []).length)
    .map(c => _asmDoeNormalizeConstraint(c, A));

  const G = o.grid || _ASM_SPACE_GRID;
  const cw = bw / G, ch = bh / G;
  const FILL = _asmDoeRegionFill(o.print);
  for (let gx = 0; gx < G; gx++) {
    const xv = xLo + (xHi - xLo) * ((gx + 0.5) / G);
    for (let gy = 0; gy < G; gy++) {
      const yv = yLo + (yHi - yLo) * ((gy + 0.5) / G);
      ctx.fillStyle = FILL[_asmDoeCellVerdict(xv, yv, fx, fy, others, cons)];
      ctx.fillRect(bx0 + gx * cw, by0 + bh - (gy + 1) * ch, Math.ceil(cw) + 0.5, Math.ceil(ch) + 0.5);
    }
  }

  // Outer box, then the range itself (low..high) as a slightly stronger line.
  ctx.strokeStyle = _ink('#e2e8f0'); ctx.lineWidth = 1;
  ctx.strokeRect(padL + 0.5, padT + 0.5, pw - 1, ph - 1);
  ctx.strokeStyle = _ink('#cbd5e1');
  ctx.strokeRect(bx0 + 0.5, by0 + 0.5, bw - 1, bh - 1);

  const runs = A._lastRuns || [];
  if (runs.length) {
    // A 2-factor view is a PROJECTION: with k factors, runs that differ only in
    // the factors not on these axes land on the same spot. A 79-run CCD at k=6
    // collapses to 9 positions here, and drawing 79 identical dots on top of
    // each other made it look like a 9-run design. Stack them into one marker
    // that grows with the count, and label any stack of more than one.
    const stacks = new Map();
    runs.forEach((r, ri) => {
      const xv = +r[fx.id], yv = +r[fy.id];
      if (!Number.isFinite(xv) || !Number.isFinite(yv)) return;
      const key = xv + '|' + yv;
      const st = stacks.get(key);
      if (st) { st.n++; st.idx.push(ri); } else stacks.set(key, { xv, yv, n: 1, idx: [ri] });
    });
    const hits = [];
    const maxN = Math.max(1, ...[...stacks.values()].map(s2 => s2.n));
    // Compact cells grow their markers harder: the panel is ~130px, so the
    // gentle scaling that reads fine at full size is nearly invisible there,
    // and a stack of 16 must not look like a stack of 1.
    const rad = compact ? 2.0 : 3.6;
    const growth = compact ? 1.7 : 1.1;
    ctx.strokeStyle = '#1e40af'; ctx.lineWidth = 1;
    stacks.forEach(st => {
      // Area ∝ count, so ten runs read as visibly bigger than one without a
      // single busy point swamping the panel.
      const grow = maxN > 1 ? Math.sqrt(st.n / maxN) : 1;
      const r2 = rad * (1 + growth * grow);
      hits.push({ x: sx(st.xv), y: sy(st.yv), r: r2, idx: st.idx });
      ctx.fillStyle = 'rgba(37,99,235,0.75)';
      ctx.beginPath(); ctx.arc(sx(st.xv), sy(st.yv), r2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      // The stack count: bold and as large as the marker allows (it was 6.5–9px).
      const fs = compact ? Math.min(9, Math.max(6.5, r2 * 1.5)) : Math.min(12, Math.max(8.5, r2 * 1.45));
      if (st.n > 1 && r2 >= (String(st.n).length > 1 ? 4.6 : 4.0)) {
        ctx.fillStyle = '#fff';   // on the blue marker, both themes
        ctx.font = `700 ${fs}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(st.n), sx(st.xv), sy(st.yv));
        ctx.textBaseline = 'alphabetic';
      }
    });
    _asmDoeDrawHoverRings(ctx, hits);
    _asmDoeBindHit(cv, hits);
  }

  const nameOf = (id) => {
    if (A._names && A._names[id]) return A._names[id];
    return _asmDoeEntityName(id);
  };
  const short = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;
  // Darker than the usual muted grey: this text sits on coloured shading rather
  // than white, so slate-500 washed out and was hard to read.
  ctx.fillStyle = _ink('#334155');
  if (compact) {
    ctx.font = '9px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    // One factor per axis, matching the single-pair view — a combined "A × B"
    // caption made you work out which was which every time.
    ctx.textAlign = 'center';
    ctx.fillText(short(nameOf(fx.id), 18), padL + pw / 2, h - 4);
    ctx.save();
    ctx.translate(9, padT + ph / 2); ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.fillText(short(nameOf(fy.id), 16), 0, 0);
    ctx.restore();
  } else {
    // Ticks at low, centre and high — the levels a design actually uses — with the
    // unit in the axis title, and each title on up to two lines.
    // On a base written in parts or grams the factors are typed in that unit, so the axes read in it too (dogfood 17 Dec,
    // round 9: IPDA 22–27 phr plotted as 15.4–18.8 "wt%").
    const _bi = typeof _asmDoeBaseInfo === 'function' ? _asmDoeBaseInfo(A) : null;
    const scaleOf = (f) => (f && f.id && f.entry !== 'pct' && _bi && !_bi.error && _asmDoeIsPctUnit(String(f.unit || '%').trim()) && typeof _asmDoeBaseUnitScale === 'function') ? _asmDoeBaseUnitScale(A, _bi, f.id) : null;
    const unitOf = (f) => { const sc = scaleOf(f); if (sc && sc.unit) return sc.unit; const u = String(f.unit || '%').trim(); return _asmDoeIsPctUnit(u) ? 'wt%' : u; };
    const tickTxt = (v, f) => { const sc = scaleOf(f); const w = sc ? v * sc.k : v; return String(+(+w).toFixed(Math.abs(w) < 1 ? 3 : 2)); };
    const font = (px, wt) => `${wt || 400} ${px}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    const lines2 = (text, maxW) => {
      ctx.font = font(10.5, 600);
      const words = String(text).split(/\s+/); const out = ['']; 
      for (const wd of words) {
        const cur = out[out.length - 1], next = cur ? cur + ' ' + wd : wd;
        if (ctx.measureText(next).width <= maxW || !cur) out[out.length - 1] = next;
        else if (out.length < 2) out.push(wd);
        else { out[1] = out[1] + ' ' + wd; }
      }
      if (out[1] && ctx.measureText(out[1]).width > maxW) {
        let t = out[1]; while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
        out[1] = t + '…';
      }
      return out;
    };
    ctx.strokeStyle = _ink('#94a3b8'); ctx.lineWidth = 1;
    ctx.fillStyle = _ink('#475569'); ctx.font = font(10);
    const xm = (xLo + xHi) / 2, ym = (yLo + yHi) / 2;
    [xLo, xm, xHi].forEach((v) => {
      const X = sx(v);
      ctx.beginPath(); ctx.moveTo(X + 0.5, padT + ph); ctx.lineTo(X + 0.5, padT + ph + 3); ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillText(tickTxt(v, fx), X, padT + ph + 13);
    });
    [[yLo], [ym], [yHi]].forEach(([v]) => {
      const Y = sy(v);
      ctx.beginPath(); ctx.moveTo(padL - 3, Y + 0.5); ctx.lineTo(padL, Y + 0.5); ctx.stroke();
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText(tickTxt(v, fy), padL - 5, Y);
      ctx.textBaseline = 'alphabetic';
    });
    ctx.fillStyle = _ink('#334155');
    const xt = lines2(`${nameOf(fx.id)} (${unitOf(fx)})`, pw);
    ctx.font = font(10.5, 600); ctx.textAlign = 'center';
    xt.forEach((ln, i) => ctx.fillText(ln, padL + pw / 2, padT + ph + 26 + i * 12));
    const yt = lines2(`${nameOf(fy.id)} (${unitOf(fy)})`, ph);
    ctx.save(); ctx.translate(yt.length > 1 ? 9 : 14, padT + ph / 2); ctx.rotate(-Math.PI / 2);
    ctx.font = font(10.5, 600); ctx.textAlign = 'center';
    yt.forEach((ln, i) => ctx.fillText(ln, 0, i * 12));
    ctx.restore();
    // Full names on hover, wherever the titles had to be cut.
    cv.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.attr.title.deca5d7ba3", { defaultValue: "X: {{p0}} ({{p1}}), {{p2}}–{{p3}} Y: {{p4}} ({{p5}}), {{p6}}–{{p7}}", p0: nameOf(fx.id), p1: unitOf(fx), p2: tickTxt(xLo, fx), p3: tickTxt(xHi, fx), p4: nameOf(fy.id), p5: unitOf(fy), p6: tickTxt(yLo, fy), p7: tickTxt(yHi, fy) }) : (`X: ${nameOf(fx.id)} (${unitOf(fx)}), ${tickTxt(xLo, fx)}–${tickTxt(xHi, fx)}\nY: ${nameOf(fy.id)} (${unitOf(fy)}), ${tickTxt(yLo, fy)}–${tickTxt(yHi, fy)}`));
  }
}

// ---- All factors at once: parallel coordinates ------------------------------
// Answers the question a pair view cannot: "did I actually explore the range of
// every factor, and what does each run look like across all of them?"
//
// Chosen over a radar/spider polygon, which is the shape most people picture for
// this. Radar reads well for ONE run or a handful, but a design is 12–30 runs and
// the polygons become spaghetti; worse, a radar's apparent area depends on the
// arbitrary ORDER of the spokes, so two identical designs drawn with factors in a
// different sequence look different. Parallel axes carry the same information —
// every factor, every run, relative position rather than absolute units — while
// staying readable at design-sized N and staying honest under reordering.
//
// Axes are normalised to each factor's own low..high, so the picture is about
// RELATIVE position in the range: a run at the top of one axis and the bottom of
// the next is at that factor's maximum and this one's minimum, regardless of
// whether one is measured in % and the other in ppm.
function _asmDoeDrawParallel(cv) {
  const named = _asmDoeSpaceFactors();
  if (!cv || named.length < 2) return;
  const A = _asmDoeGen;
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth || 320, h = cv.clientHeight || 250;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  // padB carries two stacked lines under each axis (its range, then its name).
  const padL = 34, padR = 24, padT = 16, padB = 42;
  const pw = Math.max(10, w - padL - padR), ph = Math.max(10, h - padT - padB);
  const k = named.length;
  const ax = (i) => padL + (k === 1 ? pw / 2 : (pw * i) / (k - 1));
  const norm = (v, f) => {
    const lo = parseFloat(f.low) || 0, hi = parseFloat(f.high) || 0;
    return hi === lo ? 0.5 : Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
  };
  const ay = (t) => padT + ph - t * ph;

  // Axes
  ctx.strokeStyle = flInk('#cbd5e1'); ctx.lineWidth = 1;
  named.forEach((f, i) => {
    ctx.beginPath(); ctx.moveTo(ax(i) + 0.5, padT); ctx.lineTo(ax(i) + 0.5, padT + ph); ctx.stroke();
  });
  // Faint band showing the full range is "in play" for every factor
  ctx.strokeStyle = flInk('#e2e8f0');
  [0, 0.25, 0.5, 0.75, 1].forEach(t => {
    ctx.beginPath(); ctx.moveTo(padL, ay(t) + 0.5); ctx.lineTo(padL + pw, ay(t) + 0.5); ctx.stroke();
  });

  // Runs
  const runs = A._lastRuns || [];
  ctx.lineWidth = 1.25;
  runs.forEach((r, ri) => {
    // Hue spread so individual runs stay followable across axes; alpha low
    // enough that overlap reads as density rather than a solid block.
    const hue = Math.round((ri / Math.max(1, runs.length)) * 260);
    ctx.strokeStyle = `hsla(${hue}, 70%, 45%, 0.65)`;
    ctx.beginPath();
    named.forEach((f, i) => {
      const v = +r[f.id];
      if (!Number.isFinite(v)) return;
      const x = ax(i), y = ay(norm(v, f));
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
    named.forEach((f, i) => {
      const v = +r[f.id];
      if (!Number.isFinite(v)) return;
      ctx.fillStyle = `hsla(${hue}, 70%, 45%, 0.8)`;
      ctx.beginPath(); ctx.arc(ax(i), ay(norm(v, f)), 2, 0, Math.PI * 2); ctx.fill();
    });
  });
  // Hovered run(s) from the table: redraw on top, thick and amber, so one line
  // can be followed through the spaghetti.
  (A._hoverRuns || []).forEach(ri => {
    const r = runs[ri]; if (!r) return;
    ctx.save(); ctx.lineWidth = 3; ctx.strokeStyle = '#f59e0b';
    ctx.beginPath();
    named.forEach((f, i) => { const v = +r[f.id]; if (!Number.isFinite(v)) return; const x = ax(i), y = ay(norm(v, f)); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
    ctx.stroke();
    named.forEach((f, i) => { const v = +r[f.id]; if (!Number.isFinite(v)) return; ctx.fillStyle = '#f59e0b'; ctx.beginPath(); ctx.arc(ax(i), ay(norm(v, f)), 3.5, 0, Math.PI * 2); ctx.fill(); });
    ctx.restore();
  });

  // Labels: factor name under each axis, its own low/high at the ends
  const nameOf = (id) => {
    return _asmDoeEntityName(id);
  };
  const short = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;
  ctx.font = '9.5px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  // Trim to the space actually available rather than a fixed character count —
  // a fixed count either clips long names or wastes room on short ones.
  const fit = (text, maxW) => {
    if (ctx.measureText(text).width <= maxW) return text;
    let t = text;
    while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    return t + '…';
  };
  // The first and last axes sit ON the plot edges, so centring their labels
  // pushed half the text off the canvas ("itanium Diox…", "HEC Thicke"). Anchor
  // the outer ones inward instead; only the middle axes can safely centre.
  const slot = k > 1 ? (pw / (k - 1)) : pw;
  named.forEach((f, i) => {
    const edgeFirst = (i === 0 && k > 1), edgeLast = (i === k - 1 && k > 1);
    ctx.textAlign = edgeFirst ? 'left' : edgeLast ? 'right' : 'center';
    const x = edgeFirst ? ax(i) - padL + 2 : edgeLast ? ax(i) + padR - 2 : ax(i);
    const maxW = (edgeFirst || edgeLast) ? (slot * 0.55 + padL - 4) : slot * 0.92;
    // Range first (nearest the axis it describes), then the factor name below it.
    ctx.fillStyle = flInk('#64748b');
    ctx.fillText(String(+(parseFloat(f.low) || 0).toFixed(1)), x, padT + ph + 13);
    ctx.fillStyle = flInk('#334155');
    ctx.fillText(fit(nameOf(f.id), maxW), x, padT + ph + 26);
    ctx.fillStyle = flInk('#64748b');
    ctx.fillText(String(+(parseFloat(f.high) || 0).toFixed(1)), x, padT - 5);
  });
  if (!runs.length) {
    ctx.fillStyle = flInk('#94a3b8');
    ctx.textAlign = 'center';
    ctx.font = '11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText('Preview or generate runs to see them across every factor', w / 2, padT + ph / 2);
  }
}

// Banner shown above the design-space plot when the bounds make the region
// impossible or vanishingly small — otherwise the plot just draws an empty
// (or single-corner) cloud with no explanation, which is exactly what confused
// a real user whose mixture bounds pinned one component to 82–101%.
function _asmDoeMixtureIssueBannerHtml() {
  const issues = [];
  const feas = _asmDoeMixtureFeasibilityIssue(_asmDoeGen);
  if (feas) issues.push({ ...feas, lead: feas.level === 'error' ? 'This design can’t be built' : 'Very tight blend space' });
  const conf = _asmDoeConfoundingIssue(_asmDoeGen);
  if (conf) issues.push({ ...conf, lead: 'Overlapping factors' });
  _asmDoeDesignIssues(_asmDoeGen).forEach(x => issues.push(x));
  if (!issues.length) return '';
  return issues.map(issue => {
    const err = issue.level === 'error', info = issue.level === 'info';   // info: how it will be, not a problem (DF-1216b)
    const bg = err ? 'var(--dk-red-bg, #fef2f2)' : info ? 'var(--dk-blue-bg, #eff6ff)' : 'var(--dk-amber-bg, #fffbeb)', bd = err ? 'var(--dk-red-line, #fecaca)' : info ? 'var(--dk-blue-line, #bfdbfe)' : 'var(--dk-amber-line, #fde68a)', fg = err ? 'var(--dk-red-fg, #b91c1c)' : info ? 'var(--dk-blue-fg, #1e40af)' : 'var(--dk-amber-fg, #92400e)';
    return `<div style="margin:0 0 7px;padding:7px 10px;background:${bg};border:1px solid ${bd};border-radius:10px;font-size:11.5px;color:${fg};line-height:1.45"><strong>${info ? '' : '<span class="fl-warn" aria-hidden="true"></span> '}${issue.lead}:</strong> ${esc(issue.msg)}</div>`;
  }).join('');
}

function _asmDoeSpaceHtml() {
  const named = _asmDoeSpaceFactors();
  const A = _asmDoeGen;
  if (named.length < 1) return '';
  if (named.length === 1) {
    const only = named[0];
    return `
      <div style="margin-top:10px;padding:9px 10px;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:10px">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:7px">
          <span style="font-size:11px;font-weight:700;color:var(--dk-text-3, #475569);letter-spacing:.03em">DESIGN SPACE</span>
          <span style="font-size:11px;color:var(--dk-text-3, #475569)">${esc(_asmDoeEntityName(only.id))} — one factor, so the design is a line</span>
          <span style="flex:1"></span>
          <button type="button" class="btn btn-sm" onclick="_asmDoeGenPreviewRuns()" ${_asmDoePreviewBtnAttrs()}>↻ Preview runs</button>
        </div>
        ${_asmDoeMixtureIssueBannerHtml()}${_asmDoePreviewSummaryHtml()}${_asmDoeNoRunsHintHtml()}
        <canvas id="asm-doegen-space1d" style="width:100%;height:90px;display:block"></canvas>
        ${_asmDoeRunTableToggleHtml()}
        <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:6px;font-size:10.5px;color:var(--dk-muted, #64748b)">
          <span><span style="display:inline-block;width:9px;height:9px;background:var(--dk-green-bg2, #dcfce7);border:1px solid var(--dk-green-line, #86efac);vertical-align:-1px"></span> allowed</span>
          <span><span style="display:inline-block;width:9px;height:9px;background:var(--dk-red-bg, #fef2f2);border:1px solid var(--dk-red-line, #fecaca);vertical-align:-1px"></span> ruled out</span>
          ${(_asmDoeGen._lastRuns || []).length ? `<span><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:rgba(37,99,235,0.75);vertical-align:-1px"></span> runs (number = how many at that level)</span>` : ''}
        </div>
      </div>`;
  }
  const nameOf = (id) => {
    return _asmDoeEntityName(id);
  };
  const xi = Math.min(A.spaceX ?? 0, named.length - 1);
  const yi = Math.min(A.spaceY ?? 1, named.length - 1);
  const sel = (val, which) => `
    <select data-fl-form-dd="asis" onchange="_asmDoeGenSetSpaceAxis('${which}', this.value)"
            style="width:auto;max-width:230px;flex:none;padding:0 10px;border:1px solid var(--border);border-radius:4px;font-size:11px;background:var(--dk-surface, #fff)">
      ${named.map((f, i) => `<option value="${i}"${i===val?' selected':''}>${esc(nameOf(f.id))}</option>`).join('')}
    </select>`;

  const pairs = [];
  for (let a = 0; a < named.length; a++) for (let b = a + 1; b < named.length; b++) pairs.push([a, b]);
  const canMatrix = pairs.length > 1;
  const canTernary = _asmDoeCanTernary(A);
  const canTetra = _asmDoeCanTetra(A);
  let mode = A.spaceMode || _asmDoeDefaultSpaceMode(A);
  if (mode === 'matrix' && !canMatrix) mode = 'pair';
  if (mode === 'ternary' && !canTernary) mode = 'pair';
  if (mode === 'tetra' && !canTetra) mode = 'pair';
  const tab = (id, label) => `<button type="button" class="fl-seg${mode === id ? ' on' : ''}" onclick="_asmDoeGenSetSpaceMode('${id}')">${label}</button>`;

  const body = mode === 'ternary'
    ? `<canvas id="asm-doegen-ternary" style="width:100%;height:250px;display:block"></canvas>`
    : mode === 'tetra'
    ? `<canvas id="asm-doegen-tetra" style="width:100%;height:320px;display:block"></canvas>`
    : mode === 'matrix'
    ? `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px">
         ${pairs.map(([a, b], i) => `<canvas class="asm-doegen-space-cell" data-xi="${a}" data-yi="${b}" style="width:100%;height:130px;display:block;border:1px solid var(--border);border-radius:4px"></canvas>`).join('')}
       </div>`
    : mode === 'parallel'
    ? `<canvas id="asm-doegen-parallel" style="width:100%;height:250px;display:block"></canvas>`
    : `<canvas id="asm-doegen-space" style="width:100%;height:270px;display:block"></canvas>`;

  return `
    <div style="margin-top:10px;padding:9px 10px;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:10px">
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:7px">
        <span style="font-size:11px;font-weight:700;color:var(--dk-text-3, #475569);letter-spacing:.03em">DESIGN SPACE</span>
        ${mode === 'ternary' ? `<span style="font-size:11px;color:var(--dk-text-3, #475569)">blend triangle — each corner is 100% of that component</span>`
          : mode === 'tetra' ? `<span style="font-size:11px;color:var(--dk-text-3, #475569)">blend tetrahedron — each corner is 100% of that component · drag to rotate</span>`
          : mode === 'pair' ? `${sel(xi, 'x')}<span style="color:var(--dk-faint, #94a3b8);font-size:11px">vs</span>${sel(yi, 'y')}`
          : mode === 'matrix' ? `<span style="font-size:11px;color:var(--dk-text-3, #475569)">all ${pairs.length} factor pairs</span>`
          : `<span style="font-size:11px;color:var(--dk-text-3, #475569)">every factor, scaled to its own range</span>`}
        <span class="fl-seg-group sm" style="margin-left:2px">${canTernary ? tab('ternary','△ Blend') : ''}${canTetra ? tab('tetra','▲ Blend 3D') : ''}${tab('pair','Pair')}${canMatrix ? tab('matrix','All pairs') : ''}${tab('parallel','All factors')}</span>
        <span style="flex:1"></span>
        ${_asmDoeEffectiveBalanceId(A) && mode !== 'ternary' && mode !== 'tetra' ? `<span style="font-size:10.5px;color:var(--dk-faint, #94a3b8)">balance factor is derived, so it isn't an axis</span>` : ''}
        <button type="button" class="btn btn-secondary btn-sm" onclick="_asmDoeGenToggleRail()"
                data-tip="${_asmDoeGen._railExpanded ? 'Back beside the form' : 'Chart full width'}">${_asmDoeGen._railExpanded ? '⇥ Dock' : '⤢ Expand'}</button>
        <button type="button" class="btn btn-sm" onclick="_asmDoeGenPreviewRuns()" ${_asmDoePreviewBtnAttrs()}>↻ Preview runs</button>
      </div>
      ${_asmDoeMixtureIssueBannerHtml()}${_asmDoePreviewSummaryHtml()}${_asmDoeNoRunsHintHtml()}
      ${body}
      ${_asmDoeRunTableToggleHtml()}
      <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:6px;font-size:10.5px;color:var(--dk-text-3, #475569)">
        ${mode === 'parallel' ? `<span>Each line is one run. Height = position within that factor's own low–high, so factors in different units compare directly.</span>`
          : mode === 'tetra' ? `
        <span><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:rgba(22,163,74,0.5);vertical-align:-1px"></span> allowed blends (the shaded cloud) — empty space is ruled out</span>
        ${(_asmDoeGen._lastRuns || []).length ? `<span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#2563eb;vertical-align:-1px"></span> runs</span>` : ''}`
          : `
        <span><span style="display:inline-block;width:9px;height:9px;background:var(--dk-green-bg2, #dcfce7);border:1px solid var(--dk-green-line, #86efac);vertical-align:-1px"></span> ${mode === 'ternary' ? 'allowed' : 'always allowed'}</span>
        ${mode === 'ternary' ? '' : `<span><span style="display:inline-block;width:9px;height:9px;background:var(--dk-yellow-bg2, #fef9c3);border:1px solid var(--dk-amber-line, #fde68a);vertical-align:-1px"></span> allowed at some setting of the other factors</span>`}
        <span><span style="display:inline-block;width:9px;height:9px;background:var(--dk-red-bg, #fef2f2);border:1px solid var(--dk-red-line, #fecaca);vertical-align:-1px"></span> never allowed</span>
        ${(_asmDoeGen._lastRuns || []).length ? `<span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#2563eb;vertical-align:-1px"></span> runs</span>` : ''}`}
      </div>
    </div>`;
}

// Summary of the previewed design, sitting directly above the picture it
// describes so the number and the dots can't be read as belonging to different
// designs.
// Shown in place of the preview summary when no runs have been computed. The
// region shading is drawn from the ranges and rules alone, so the chart looks
// complete and simply has no dots — and the legend still promises "runs",
// which reads as a broken chart rather than an unpressed button.
// The run matrix as a table — the numbers behind the picture. The chart shows
// WHERE runs land; this shows exactly what will be created, under the names it
// will be created with, so the last look before committing is at the real thing
// rather than a projection of it.
// The table prints each component at 3 dp and the creation loop stores it at 3 dp,
// so the rounding has to happen ONCE, up front, or the preview and the created
// formulation disagree: raw values summing to exactly 100 can print as three
// numbers adding to 100.001, under a Total column that sums the raw values and
// dutifully reports 100.0. Quantising here — before the confirm modal, the
// preview chart and the creation loop diverge — means every surface shows the
// same numbers the user ends up with, and "every row sums to 100" is checkable
// by hand rather than a claim they have to take on faith.
function _asmDoeQuantizeMixtureRuns(runs, factors, balanceId, total) {
  const ids = (factors || []).filter(f => f.id).map(f => f.id);
  if (!ids.length) return runs;
  return runs.map(r => {
    const out = { ...r };
    ids.forEach(id => { const v = Number(out[id]); if (Number.isFinite(v)) out[id] = +v.toFixed(3); });
    const sum = ids.reduce((a, id) => a + (Number(out[id]) || 0), 0);
    const residual = +(total - sum).toFixed(3);
    if (residual !== 0) {
      // The balance factor absorbs it by definition; without one, the largest
      // component does, where 0.001 is least significant.
      let tid = (balanceId && ids.includes(balanceId)) ? balanceId : null;
      if (!tid) tid = ids.reduce((best, id) => (best == null || (Number(out[id]) || 0) > (Number(out[best]) || 0)) ? id : best, null);
      if (tid) out[tid] = +((Number(out[tid]) || 0) + residual).toFixed(3);
    }
    return out;
  });
}

// Sort view for the run table — standard header sort (thSort/toggleSort), one
// registry entry so a header click re-renders every mounted copy of the table
// (side rail + the create-confirm modal) in place, keeping the collapse open.
// Keys: 'run' (design order), 'f:<factorId>', 'total'.
// Guarded: the unit-test harness loads this file without sorting.js.
if (typeof DEFAULT_SORT !== 'undefined') DEFAULT_SORT['doegen-runs'] = { col: 'run', dir: 'asc' };
if (typeof _SORT_RENDER_MAP !== 'undefined') _SORT_RENDER_MAP['doegen-runs'] = () => {
  document.querySelectorAll('[data-doe-runtable]').forEach(el => {
    let o = {}; try { o = JSON.parse(el.dataset.opts || '{}'); } catch (_) {}
    el.outerHTML = _asmDoeRunTableHtml(o);
  });
};

// What a DOE run or a Designer draft takes from the formula it varies (dogfood 15 Dec: runs read "Type: DOE" with no
// family, application or steps, and "DOE" turned up as a product type in filters and Compare). A run is marked a run by
// doeDesign / doeDesignId, not by its type. tpl may itself be an older run typed "DOE": its type is then not copied.
function _asmDoeIdentity(tpl) {
  const out = {};
  if (!tpl) return out;
  if (tpl.type && tpl.type !== 'DOE') out.type = tpl.type;
  ['family', 'application', 'productUse', 'regulatoryCategory', 'ifraCategory'].forEach(k => { if (tpl[k]) out[k] = tpl[k]; });
  if (Array.isArray(tpl.steps) && tpl.steps.length) out.steps = JSON.parse(JSON.stringify(tpl.steps));
  return out;
}
// Roles per row from the template's own rows (same ingredient), else the ingredient's first Function.
function _asmDoeFillRoles(rows, tpl) {
  const byId = new Map(((tpl && tpl.composition) || []).filter(c => c && c.role).map(c => [c.ingredientId || c.formulationId, c.role]));
  (rows || []).forEach(r => {
    if (!r || r.role) return;
    const id = r.ingredientId || r.formulationId;
    let role = byId.get(id);
    if (!role && r.ingredientId) {
      // Same rule as a formula row (DF-1215b S4/E6): a soap's lye and oils, and a reacting recipe's pick of functions.
      if (typeof _fmRoleFromIngredient === 'function') role = _fmRoleFromIngredient(r.ingredientId, (rows || []).map(x => x && x.ingredientId).filter(x => x && x !== r.ingredientId));
      else { const ing = (db.ingredients || []).find(i => i.id === r.ingredientId); role = ing && ing.function ? String(ing.function).split('|')[0].trim() : ''; }
    }
    if (role) r.role = role;
  });
  return rows;
}
// With no base: the project's most common product type, its newest formula of that type as the template.
function _asmDoeProjectTemplate(projectId) {
  const forms = (db.formulations || []).filter(f => f && !f._trashed && (!projectId || f.projectId === projectId) && f.type && f.type !== 'DOE' && !f.doeDesign && !f.doeDesignId);
  if (!forms.length) return null;
  const n = new Map(); forms.forEach(f => n.set(f.type, (n.get(f.type) || 0) + 1));
  const top = [...n.entries()].sort((a, b) => b[1] - a[1])[0][0];
  return forms.filter(f => f.type === top).sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))[0];
}

// The reacting pair's index for a run, built as the run's recipe will be (base rows with the run's levels, or the
// factors alone). null when nothing reacts or reactive.js isn't loaded.
function _asmDoeRunRx(A, base, onBase, named) {
  if (typeof flRxPairsFor !== 'function') return null;
  const ids = new Set(named.map(f => f.id));
  const compOf = (r) => {
    if (onBase) {
      const comp = base.rows.map(row => { const id = base.idOf(row); const o = { ...row };
        if (ids.has(id) || id === base.balId || (base.followId && id === base.followId)) { o.amount = Number(r[id]); o.unit = 'wt%'; } return o; });
      const inBase = new Set(base.rows.map(base.idOf));
      named.forEach(f => { if (!inBase.has(f.id)) comp.push({ ingredientId: f.id, amount: Number(r[f.id]), unit: 'wt%' }); });
      return comp;
    }
    return named.map(f => ({ ingredientId: f.id, amount: Number(r[f.id]), unit: 'wt%' }));
  };
  try {
    const first = (A._lastRuns || [])[0];
    if (!first || !flRxPairsFor(compOf(first)).length) return null;
  } catch (e) { return null; }
  return (r) => {
    try {
      const p = flRxPairsFor(compOf(r))[0];
      if (!p || p.index == null) return null;
      const shown = typeof flRxShown === 'function' ? flRxShown(p.pair, p.index) : p.index;
      // Soap (DF-1215b S2): a 1.6% superfat run went out unflagged. Outside 2–10% is amber, as 95–110 is for an index.
      const off = p.pair.soap ? (shown < 2 || shown > 10) : (!p.pair.unit && (p.index < 95 || p.index > 110));
      return { pair: p.pair, index: p.index, shown, off };
    } catch (e) { return null; }
  };
}
// The blend HLB per run (DF-1216 C2): varying an emulsifier pair moves the blend's HLB, the number an emulsion chemist
// reads first. Shown when two or more of the run's rows have an HLB and one of them is varied. Weighted by amount over
// the rows that have one, as the Blend HLB preset is. null when it doesn't apply; else r → { shown } for _asmDoeRxCell.
function _asmDoeRunHlb(base, onBase, named0, named) {
  if (typeof _ingHlb !== 'function') return null;
  const hlb = new Map();
  const look = id => { if (hlb.has(id)) return; const ing = (db.ingredients || []).find(i => i.id === id); const h = ing ? _ingHlb(ing) : null; hlb.set(id, Number.isFinite(h) ? h : null); };
  const ids = new Set(named.map(f => f.id));
  if (onBase) base.rows.filter(r => _asmDoeIsPctUnit(r.unit)).forEach(r => ids.add(base.idOf(r)));
  ids.forEach(look);
  const withH = [...ids].filter(id => hlb.get(id) != null);
  if (withH.length < 2 || !named0.some(f => hlb.get(f.id) != null)) return null;
  const baseAmt = new Map(onBase ? base.rows.map(r => [base.idOf(r), parseFloat(r.amount) || 0]) : []);
  return (r) => {
    let s = 0, w = 0;
    withH.forEach(id => {
      const v = r && Number.isFinite(Number(r[id])) ? Number(r[id]) : (baseAmt.get(id) || 0);
      if (v > 0) { s += v * hlb.get(id); w += v; }
    });
    return w > 0 ? { shown: s / w, off: false } : null;
  };
}
function _asmDoeRxCell(x) {
  // One decimal on every run (S6: "2" printed next to "8.2").
  const v = x && Number.isFinite(x.shown) ? x.shown.toFixed(1) : '—';
  return `<td style="padding:2px 5px;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;${x && x.off ? 'color:var(--dk-amber-fg, #b45309);font-weight:600' : 'color:var(--dk-muted, #64748b)'}">${v}</td>`;
}
function _asmDoeRunTableHtml(opts) {
  const o = opts || {};
  const A = _asmDoeGen;
  const runs = A._lastRuns || [];
  if (!runs.length) return '';
  const named0 = (A.factors || []).filter(f => f.id);
  if (!named0.length && !_asmDoeFollowAlone(A)) return '';
  const nameOf = (id) => {
    return _asmDoeEntityName(id);
  };
  const nameStart = _asmDoeNameStart(A.namePrefix);
  const cap = o.max || 60;
  // On a base formula the balance gets its own column, and Total counts the rows held
  // from the base too — it is the recipe's total, not the factors'.
  const base = _asmDoeBaseInfo(A);
  const onBase = !!(base && !base.error);
  const named = [...named0, ...(onBase && base.followId ? [{ id: base.followId, _bal: true, _follow: true }] : []), ...(onBase && base.balId ? [{ id: base.balId, _bal: true }] : [])];
  const isMix = _asmDoeIsMixtureDesign(A) || onBase;
  const held = onBase ? base.fixedSum : 0;
  const sumOf = (r) => held + named.reduce((a, f) => a + (Number(r[f.id]) || 0), 0);
  // Sort keeps each run's DESIGN index (its name is "prefix + index"), so the
  // "Will be named" column stays truthful whatever order the rows are shown in.
  const indexed = runs.map((r, i) => ({ r, i }));
  const sorted = sortData(indexed, 'doegen-runs', (row, col) => {
    if (col === 'run') return row.i;
    if (col === 'total') return sumOf(row.r);
    if (col === 'swap') return row.r._swap ? _asmDoeEntityName(row.r._swap) : '';
    if (col.startsWith('f:')) { const v = Number(row.r[col.slice(2)]); return Number.isFinite(v) ? v : null; }
    return row.i;
  });
  const shown = sorted.slice(0, cap);
  const hover = new Set(A._hoverRuns || []);
  // A value at a factor's low or high is tinted (blue / amber), so the design's
  // pattern reads at a glance; the balance and total are computed, so they are grey.
  // Trailing zeros dropped (17.6, not 17.600); tabular figures keep columns aligned.
  const lvOf = (f, v) => {
    if (f._bal || !Number.isFinite(v)) return '';
    const lo = +f.low, hi = +f.high, tol = Math.max(1e-6, Math.abs(hi - lo) * 1e-4);
    return Math.abs(v - lo) <= tol ? ' lv-lo' : Math.abs(v - hi) <= tol ? ' lv-hi' : '';
  };
  const fmt = (v) => String(+v.toFixed(3));
  const hasSwap = runs.some(r => r && r._swap);   // the choice crossed with the design (a wick per run)
  // A reacting pair's index per run (dogfood 15 Dec): all 8 PU runs went out at NCO:OH 0.66–0.85, and nothing said so
  // until each formula page did. Shown when the runs react (isocyanate + polyol, epoxy + amine, lye + oil).
  // Written in the chosen basis (E2/S3 gap, Jun 15 Dec): a soap's runs read in grams, an epoxy's in parts, as they save.
  const _bs = onBase ? _asmDoeBasisOf(A, base) : (!A.baseFormulaId && A.importAmt ? _asmDoeBasisOf(A, null) : null);
  const scaleOf = (r) => (_bs && _bs.kind !== 'wt' ? _asmDoeBasisScale(_bs, base, r) : null);
  const _bsUnit = _bs && _bs.kind !== 'wt' ? (_bs.kind === 'rows' ? 'g' : _asmDoeBasisUnit(_bs)) : '';
  const _colUnit = f => (_bs && _bs.kind === 'rows' ? (_asmDoeBasisScale(_bs, base, null, f.id) || {}).unit : _bsUnit) || _bsUnit;
  const rxOf = _asmDoeRunRx(A, base, onBase, named0);
  const rxRuns = rxOf ? runs.map(r => rxOf(r)) : null;
  const rxPair = rxRuns && rxRuns.find(x => x) ? rxRuns.find(x => x).pair : null;
  const hlbOf = _asmDoeRunHlb(base, onBase, named0, named);
  const rows = shown.map(({ r, i }) => {
    const sc = scaleOf(r);
    const cells = named.map(f => {
      const v = Number(r[f.id]);
      const scF = sc && _bs.kind === 'rows' ? _asmDoeBasisScale(_bs, base, r, f.id) : sc;
      const shownV = scF && _asmDoeIsPctUnit(f.unit || '%') && Number.isFinite(v) ? +(v * scF.k).toFixed(2) : v;
      return `<td class="${f._bal ? 'rt-calc' : ''}${lvOf(f, v)}" style="padding:2px 5px;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap">${Number.isFinite(v) ? fmt(shownV) : '—'}</td>`;
    }).join('');
    // Printed at full precision when it is NOT a clean total: rounding to 1 dp
    // would render a genuine 100.001 as a reassuring "100.0", which is the one
    // thing this column exists to catch.
    const sum = sumOf(r);
    // Near 100 every decimal shows (a 100.001 must not read as 100); a total that is meant to vary reads plainly (E9).
    const sumTxt = sc ? String(+(sum * sc.k).toFixed(1)) : Math.abs(sum - 100) < 0.05 && !Number.isInteger(+sum.toFixed(3)) ? sum.toFixed(3) : String(+sum.toFixed(2));
    return `<tr data-run-i="${i}"${hover.has(i) ? ' class="is-hover"' : ''} onmouseenter="_asmDoeHoverRuns([${i}], 'row')" onmouseleave="_asmDoeHoverRuns(null)">
      <td class="rt-name" style="padding:2px 5px;color:var(--dk-muted, #64748b);white-space:nowrap">${esc(_asmDoeRunName(A.namePrefix, nameStart, i, runs.length))}</td>
      ${hasSwap ? `<td style="padding:2px 5px;white-space:nowrap">${r._swap ? esc(_asmDoeEntityName(r._swap)) : '—'}</td>` : ''}
      ${rxPair ? _asmDoeRxCell(rxRuns[i]) : ''}
      ${hlbOf ? _asmDoeRxCell(hlbOf(r)) : ''}
      ${cells}
      ${isMix ? `<td class="rt-calc" style="padding:2px 5px;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap">${sumTxt}</td>` : ''}
    </tr>`;
  }).join('');
  // Headers go through thSort so the sort cue (triangle on the sorted column,
  // bold label) and the click/shift-click behaviour match every other table.
  // Base colour/weight live in CSS (.asm-doe-runs th) rather than inline so the
  // sorted-column emphasis thSort applies inline can still win.
  const thBase = 'padding:3px 5px;line-height:1.2;vertical-align:bottom;';
  const heads = [
    thSort('doegen-runs', 'run', 'Name', thBase + 'text-align:left;'),
    ...(hasSwap ? [thSort('doegen-runs', 'swap', 'Choice', thBase + 'text-align:left;')] : []),
    ...(rxPair ? [`<th style="${thBase}text-align:right;white-space:nowrap">${esc(rxPair.soap || rxPair.unit ? rxPair.label : 'Index')}<div style="font-weight:400;color:var(--dk-faint, #94a3b8)">${esc(rxPair.soap ? '%' : rxPair.unit ? rxPair.unit : rxPair.numLabel + ' : ' + rxPair.denLabel.split(' + ')[0])}</div></th>`] : []),
    ...(hlbOf ? [`<th style="${thBase}text-align:right;white-space:nowrap">HLB<div style="font-weight:400;color:var(--dk-faint, #94a3b8)">blend</div></th>`] : []),
    ...named.map(f => thSort('doegen-runs', 'f:' + f.id,
      `<div style="display:inline-block;vertical-align:bottom;text-align:right" data-tip="${esc(nameOf(f.id))}"><div style="display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">${esc(nameOf(f.id))}</div><div style="font-weight:400;color:var(--dk-faint, #94a3b8)">(${f._follow ? `follows${_bsUnit ? ', ' + esc(_colUnit(f)) : ''}` : f._bal ? `balance${_bsUnit ? ', ' + esc(_colUnit(f)) : ''}` : esc(_bsUnit && _asmDoeIsPctUnit(f.unit || '%') ? _colUnit(f) : (f.unit || '%'))})</div></div>`,
      thBase + 'text-align:right;min-width:62px;max-width:104px;')),
    ...(isMix ? [thSort('doegen-runs', 'total', _bsUnit ? `Total<div style="font-weight:400;color:var(--dk-faint, #94a3b8)">(${_bsUnit === 'parts' ? 'parts' : 'g'})</div>` : 'Total', thBase + 'text-align:right;white-space:nowrap;')] : []),
  ].join('');
  return `
    <div style="margin-top:8px" data-doe-runtable data-opts="${esc(JSON.stringify(o))}">
      <div style="max-height:${o.maxHeight || 240}px;overflow:auto;border:1px solid var(--border);border-radius:10px">
        <table class="asm-doe-runs" style="width:100%;border-collapse:separate;border-spacing:0;font-size:11.5px">
          <thead style="position:sticky;top:0;background:var(--dk-subtle, #f8fafc);border-bottom:1px solid var(--border)">
            <tr>${heads}</tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div style="font-size:10.5px;color:var(--dk-faint, #94a3b8);margin-top:4px;display:flex;gap:10px;flex-wrap:wrap">
        ${named0.length ? `<span><span class="asm-doe-lv lv-lo">low</span> <span class="asm-doe-lv lv-hi">high</span> = at the factor's low / high</span>` : ''}
        ${isMix ? '<span>grey = computed (balance, total)</span>' : ''}
        ${rxPair && rxRuns.some(x => x && x.off) ? `<span style="color:var(--dk-amber-fg, #b45309)">${rxPair.soap ? 'amber superfat = outside 2–10%' : 'amber index = outside 95–110'}</span>` : ''}
        ${isMix && !(onBase && base.balId) && !(_bs && _bs.kind === 'parts') && runs.some(r => Math.abs(sumOf(r) - 100) > 0.05) ? `<span style="color:var(--dk-amber-fg, #b45309)">totals aren’t 100%: pick a balance row</span>` : ''}
        ${runs.length > cap ? `<span>Showing ${cap} of ${runs.length} runs (in the current sort order).</span>` : ''}
      </div>
    </div>`;
}

// ---- Row ↔ dot linking ------------------------------------------------------
// Hovering a table row rings its marker on the design-space plot; hovering a
// marker highlights its row(s). A 2-D view is a projection, so one marker can
// stand for several runs — the whole stack is highlighted, which is exactly what
// the "number = how many at that level" label promises. Each draw function
// records its markers on the canvas (cv._doeHit) for the hit-test.
function _asmDoeHoverRuns(idx, from) {
  const A = _asmDoeGen;
  const next = (idx && idx.length) ? idx.slice() : null;
  const cur = A._hoverRuns || null;
  if ((cur ? cur.join(',') : '') === (next ? next.join(',') : '')) return;
  A._hoverRuns = next;
  const set = new Set(next || []);
  let first = null;
  document.querySelectorAll('[data-doe-runtable] tr[data-run-i]').forEach(tr => {
    const on = set.has(+tr.dataset.runI);
    tr.classList.toggle('is-hover', on);
    if (on && !first) first = tr;
  });
  // From the plot: bring the row into view (inside the table's own scroller only).
  if (from === 'plot' && first && first.scrollIntoView) {
    try { first.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (_) {}
  }
  if (!A._hoverRaf) {
    A._hoverRaf = requestAnimationFrame(() => { A._hoverRaf = 0; try { _asmDoeDrawSpace(); } catch (_) {} });
  }
}
// Ring the markers that contain a hovered run. `hits` = [{x,y,r,idx:[...]}].
function _asmDoeDrawHoverRings(ctx, hits) {
  const set = new Set(_asmDoeGen._hoverRuns || []);
  if (!set.size) return;
  hits.forEach(h => {
    if (!h.idx.some(i => set.has(i))) return;
    ctx.save();
    ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(h.x, h.y, h.r + 3, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = flInk('#fff'); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(h.x, h.y, h.r + 1.2, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  });
}
// Hit-test binding, attached once per canvas element. Listeners survive
// redraws (the canvas element is reused); a re-rendered panel gets fresh ones.
function _asmDoeBindHit(cv, hits) {
  cv._doeHit = hits;
  if (cv._doeHitBound) return;
  cv._doeHitBound = true;
  cv.addEventListener('mousemove', (e) => {
    const H = cv._doeHit || [];
    if (!H.length) return;
    const rect = cv.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    let best = null, bd = Infinity;
    H.forEach(h => { const d = Math.hypot(h.x - mx, h.y - my); if (d <= h.r + 4 && d < bd) { bd = d; best = h; } });
    _asmDoeHoverRuns(best ? best.idx : null, 'plot');
    cv.style.cursor = best ? 'pointer' : '';
  });
  cv.addEventListener('mouseleave', () => { _asmDoeHoverRuns(null); cv.style.cursor = ''; });
}

// Collapsible wrapper for the preview panel — the table is worth having to hand
// but should not push the chart off screen by default.
function _asmDoeRunTableToggleHtml() {
  const runs = (_asmDoeGen._lastRuns || []).length;
  if (!runs) return '';
  const open = _asmDoeOpen('runtable', false);
  return `
    <div data-doe-collapse="runtable" class="asm-doe-collapse${open ? ' is-open' : ''}" style="margin-top:7px">
      <button type="button" data-doe-collapse-btn data-open-label="Hide runs" data-closed-label="Show the ${runs} runs" onclick="_asmDoeToggleOpen('runtable', false)"
              style="border:1px solid var(--border);background:var(--dk-surface, #fff);border-radius:6px;cursor:pointer;font-size:11px;padding:2px 8px;color:var(--dk-text-2, #334155)">${open ? 'Hide runs' : `Show the ${runs} runs`}</button>
      <span class="asm-doe-collapse-detail">${_asmDoeRunTableHtml({ max: 60 })}</span>
    </div>`;
}

// Point at the step a refusal came from. A toast names the problem but not where
// to fix it, and on a 5-step form that is a hunt — especially in two columns,
// where the offending step can be scrolled out of view entirely.
function _asmDoePointAtStep(step) {
  try {
    const el = document.querySelector(`[data-doe-step="${step}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const prev = el.style.boxShadow;
    el.style.transition = 'box-shadow .25s ease-out';
    el.style.boxShadow = '0 0 0 2px #f59e0b, 0 0 0 6px rgba(245,158,11,0.18)';
    setTimeout(() => { el.style.boxShadow = prev || ''; }, 1800);
    setTimeout(() => { el.style.transition = ''; }, 2300);
  } catch (_) {}
}
// toast + point, so every refusal says what AND where.
function _asmDoeTooManyMsg(n) {
  return `This design would create ${Number(n).toLocaleString()} formulas; one Generate makes at most ${ASM_DOE_MAX_FORMULAS.toLocaleString()}. Use fewer factors or replicates, pick a design with fewer runs (Plackett-Burman, D-optimal, Latin hypercube), or set "Cap total runs" to get a space-filling design of that size.`;
}
function _asmDoeRefuse(msg, step) {
  try { if (typeof toast === 'function') toast(msg); } catch (_) {}
  if (step) _asmDoePointAtStep(step);
  return false;
}

function _asmDoeNoRunsHintHtml() {
  const A = _asmDoeGen;
  if ((A._lastRuns || []).length) return '';
  // Switching design type clears the plotted runs, leaving shading and no
  // statement of what to do next ("what happens next?"). Name what changed, and
  // put the action in reach instead of pointing at a button elsewhere.
  // Short (Jun, 22 Oct: "this explanation is long, maybe cut it shorter?"): what the shading is, what the button does.
  const lead = A._previewCleared
    ? `Now <strong>${esc(_asmDoeLabel(A.designType))}</strong>: the old runs are gone.`
    : _asmDoeMixtureTotalRule(_asmDoeGen) ? 'Shaded: what your ranges, rules and the 100% total allow.' : 'Shaded: what your ranges and rules allow.';
  // No button here on purpose: the header's "↻ Preview runs" sits directly above
  // this hint, so a second identical button a few px away just read as a duplicate.
  return `<div style="margin:-2px 0 7px;font-size:11.5px;color:var(--dk-text-3, #475569);background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:10px;padding:6px 9px">
      ${lead} <strong>↻ Preview runs</strong> plots the runs; nothing is created.
    </div>`;
}

function _asmDoePreviewSummaryHtml() {
  const p = _asmDoeGen._lastPreview;
  if (!p) return '';
  const bits = [`<strong>${p.n} run${p.n === 1 ? '' : 's'}</strong>`];
  if (p.dEff != null) {
    const rel = !!_asmDoeGen._lastDEffRelative;
    const mix = !!_asmDoeGen._lastDEffMixture;
    const relWhy = mix
      ? 'A mixture model can never be orthogonal — its components sum to a constant, so they are collinear by construction and the textbook absolute measure would score even a perfect mixture design near 33%.'
      : 'Your rules carve the box, and an orthogonal design generally does not survive the cut — so the textbook absolute measure, where 100% means orthogonal, is unreachable here by construction.';
    bits.push(`<span data-tip="${rel
      ? `Relative D-efficiency: this design against the best achievable for the same model and run budget in your own design region. 100% means as good as this model and budget allow. ${relWhy}`
      : 'D-efficiency: 100·|XᵀX|^(1/p)/N on coded factors, where 100% is the orthogonal ideal. Compare only against the same model at the same run count.'}">${rel ? 'Relative D-eff' : 'D-efficiency'} <strong>${p.dEff.toFixed(0)}%</strong></span>`);
    // Both numbers, because they answer different questions and neither alone is
    // the whole story. The relative one says "as good as this region allows" —
    // by construction it sits near 100 for a D-optimal design, so it cannot also
    // carry how much the rules cost or whether the budget was enough. The
    // absolute one carries exactly that, and is the number to watch across run
    // budgets; it simply must not be read as a grade.
    // Shown for mixtures too now. It used to be suppressed (`!mix`) because a
    // mixture's headline WAS the free-simplex figure — so printing it twice was
    // pointless. Now a constrained mixture is headlined region-relative, this
    // carries the cost of the rules exactly as it does for a process design.
    if (rel && Number.isFinite(p.dEffAbsolute)) {
      bits.push(mix
        ? `<span style="color:var(--dk-muted, #64748b)" data-tip="This design vs the best achievable on the unconstrained simplex — the cost of your rules, not a grade. Compare across run budgets for the same model.">${p.dEffAbsolute.toFixed(0)}% of an unrestricted blend space</span>`
        : `<span style="color:var(--dk-muted, #64748b)" data-tip="Absolute measure (100% = orthogonal ideal). Your rules make that unreachable; compare across run budgets.">${p.dEffAbsolute.toFixed(0)}% of an uncut box</span>`);
    }
  }
  if (p.dropped) bits.push(`<span style="color:var(--dk-amber-fg, #b45309)">${p.dropped} dropped as infeasible</span>`);
  // With more than two factors the plot is a projection, so runs differing only
  // in the hidden factors sit on the same dot. Saying so is the difference
  // between "the chart is wrong" and "the chart is showing you an overlap".
  // Computed here rather than read from the draw pass: the summary HTML is
  // built BEFORE the canvas is drawn, so anything the draw sets is a frame stale.
  // Each view collapses the runs differently, so the explanation has to match the
  // view actually on screen — a note about 2-factor overlap is simply untrue of
  // the parallel-axes plot, which collapses only fully identical runs.
  const overlap = (() => {
    const A2 = _asmDoeGen;
    const runs = A2._lastRuns || [];
    const named = _asmDoeSpaceFactors();
    if (runs.length < 2 || named.length < 2) return '';
    // Resolve the mode the SAME way the panel does — falling back to 'pair' here
    // meant that on a default (unset spaceMode) tetra/ternary view this computed a
    // 2-factor overlap caveat that the plot on screen contradicts.
    const mode = A2.spaceMode || _asmDoeDefaultSpaceMode(A2);
    const wrap = (t) => ` · ${t}`;

    if (mode === 'parallel') {
      // Here a run is a whole line, so only runs identical in EVERY factor merge.
      const whole = new Set(runs.map(r => named.map(f => r[f.id]).join('|')));
      const levels = named.map(f => new Set(runs.map(r => r[f.id])).size);
      const minL = Math.min(...levels), maxL = Math.max(...levels);
      const bits = [];
      if (whole.size < runs.length) bits.push(`<strong>${whole.size}</strong> distinct lines (identical runs overlap)`);
      bits.push(`${minL === maxL ? `<strong>${minL}</strong>` : `<strong>${minL}–${maxL}</strong>`} level${maxL === 1 ? '' : 's'} per axis`);
      return wrap(bits.join(', '));
    }

    if (mode === 'matrix') {
      // Report the worst collapse across pairs — the panel most likely to mislead.
      let worst = null;
      for (let a = 0; a < named.length; a++) {
        for (let b = a + 1; b < named.length; b++) {
          const n = new Set(runs.map(r => r[named[a].id] + '|' + r[named[b].id])).size;
          if (!worst || n < worst) worst = n;
        }
      }
      if (worst == null || worst >= runs.length) return '';
      return wrap(`as few as <strong>${worst}</strong> positions in one panel; the number on a marker = runs stacked there`);
    }

    if (mode === 'ternary' || mode === 'tetra') {
      // The simplex plots the COMPLETE blend — every component is an axis — so
      // there is no projection overlap. Only genuinely identical runs (replicates)
      // stack, exactly as the marker-stacking in the draw keys on the full
      // composition. Saying "2-factor view … other factors overlap" here would be
      // false: nothing is hidden.
      const whole = new Set(runs.map(r => named.map(f => Math.round(+r[f.id] * 1e4)).join('|')));
      if (whole.size >= runs.length) return '';
      return wrap(`<strong>${whole.size}</strong> distinct blends; the number on a marker = identical runs stacked there`);
    }

    const fx = named[Math.min(A2.spaceX ?? 0, named.length - 1)];
    const fy = named[Math.min(A2.spaceY ?? 1, named.length - 1)];
    if (!fx || !fy || fx.id === fy.id) return '';
    const pos = new Set(runs.map(r => r[fx.id] + '|' + r[fy.id]));
    if (pos.size >= runs.length) return '';
    return wrap(`<strong>${pos.size}</strong> positions in this view; the number on a marker = runs stacked there`);
  })();
  return `<div style="margin:-2px 0 7px;font-size:11.5px;color:var(--dk-green-fg, #166534);background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);border-radius:10px;padding:5px 8px">
      Preview · ${bits.join(' · ')}, not created yet${overlap}.
    </div>`;
}

function _asmDoeGenPreviewRuns() {
  // Same path as a real generate, minus the creation step.
  const ok = _asmDoeGenSubmit(true, null, true);
  if (!ok) _asmDoeGenRefreshSpace();   // failed validation already toasted; clear any stale picture
}

// Anything that changes the region or the design spec invalidates the plotted
// points. Showing runs from a previous spec against a newly-edited region is the
// quiet kind of wrong: everything looks consistent and isn't.
function _asmDoeInvalidatePreview() {
  _asmDoeGen._lastRuns = null;
  _asmDoeGen._lastPreview = null;
  _asmDoeGen._lastDEff = null;
  // Must be cleared too. It is only WRITTEN when there is a balance or a
  // constraint to filter against, so removing every rule left the previous
  // count alive — and it is copied into the saved design record, permanently
  // claiming runs were discarded that never were, on a record whose whole
  // purpose is to be defensible in a review.
  _asmDoeGen._lastDropped = 0;
}

function _asmDoeGenSetSpaceAxis(which, val) {
  const i = parseInt(val, 10) || 0;
  const A = _asmDoeGen;
  const other = which === 'x' ? (A.spaceY ?? 1) : (A.spaceX ?? 0);
  if (which === 'x') A.spaceX = i; else A.spaceY = i;
  // Never let both axes be the same factor — the plot would be a diagonal line
  // and tell you nothing. Swap instead of refusing, so the click still does
  // something sensible.
  if (i === other) { if (which === 'x') A.spaceY = (A.spaceX === 0 ? 1 : 0); else A.spaceX = (A.spaceY === 0 ? 1 : 0); }
  _asmDoeGenRefreshSpace();
}

function _asmDoeGenRefreshSpace() {
  const host = document.getElementById('asm-doegen-space-wrap');
  if (!host) return;
  host.innerHTML = _asmDoeSpaceHtml();
  _asmDoeDrawSpace();
}

// Expand the chart rail to full width and back. Not persisted: it is a "let me
// look at this properly" gesture, not a working-style preference like the
// column count.
function _asmDoeGenToggleRail() {
  _asmDoeGen._railExpanded = !_asmDoeGen._railExpanded;
  _asmDoeGenRefreshSpace();
  const cols = document.querySelector('.asm-doegen-cols');
  if (cols) cols.classList.toggle('rail-expanded', !!_asmDoeGen._railExpanded);
  requestAnimationFrame(() => {
    try { _asmDoeDrawSpace(); } catch (_) {}
    // Bring the plot into view on EITHER toggle: expanding, it grows off the
    // bottom of a scrolled form; docking, it jumps back to the side rail. Both
    // move it, so both should land the eye on it (Jun 2026-07-24).
    const panel = document.getElementById('asm-doegen-tetra')
      || document.getElementById('asm-doegen-ternary')
      || document.getElementById('asm-doegen-space')
      || document.getElementById('asm-doegen-parallel')
      || document.querySelector('.asm-doegen-space-cell');
    if (panel && panel.scrollIntoView) panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}

// A 3-component mixture opens on the blend triangle: it is the correct geometry
// for that design, so it should not be something the user has to go and find.
function _asmDoeDefaultSpaceMode(state) {
  if (_asmDoeCanTernary(state)) return 'ternary';
  if (_asmDoeCanTetra(state)) return 'tetra';
  return 'pair';
}
function _asmDoeGenSetSpaceMode(mode) {
  _asmDoeGen.spaceMode = mode;
  _asmDoeGenRefreshSpace();
}

function _asmDoeDrawSpace() {
  const A = _asmDoeGen;
  const one = document.getElementById('asm-doegen-space1d');
  if (one) { _asmDoeDraw1D(one); return; }
  if ((A.spaceMode || _asmDoeDefaultSpaceMode(A)) === 'ternary' && _asmDoeCanTernary(A)) {
    _asmDoeDrawTernary(document.getElementById('asm-doegen-ternary'), {});
    return;
  }
  if ((A.spaceMode || _asmDoeDefaultSpaceMode(A)) === 'tetra' && _asmDoeCanTetra(A)) {
    _asmDoeDrawTetra(document.getElementById('asm-doegen-tetra'), {});
    return;
  }
  if ((A.spaceMode || 'pair') === 'parallel') {
    _asmDoeDrawParallel(document.getElementById('asm-doegen-parallel'));
    return;
  }
  if ((A.spaceMode || 'pair') === 'matrix') {
    document.querySelectorAll('.asm-doegen-space-cell').forEach(cv => {
      _asmDoeDrawPanel(cv, +cv.dataset.xi, +cv.dataset.yi, { compact: true, grid: _ASM_SPACE_GRID_SMALL });
    });
    return;
  }
  _asmDoeDrawPanel(document.getElementById('asm-doegen-space'), A.spaceX ?? 0, A.spaceY ?? 1, {});
}

// ---- Feasibility analysis --------------------------------------------------
// Two questions, answered by two different methods on purpose.
//
//   "Is the region EMPTY?"      — answered exactly, by interval arithmetic.
//   "How much of the box fits?" — answered approximately, by sampling.
//
// Sampling alone cannot prove emptiness: a sliver region can survive every draw
// and still be real. Reporting "infeasible" on that basis would refuse a design
// the chemist could legitimately run. So emptiness is only ever claimed when the
// arithmetic proves it, and then we can also name WHICH rule is impossible.

// In mixture mode the balance factor is not free — it is 100 − Σ(controlled).
// A constraint mentioning it is therefore not a box constraint. Substitute it
// out so every rule is expressed over the free variables only:
//   Σ c_j·x_j + c_b·(100 − Σ_controlled x_j)  OP  rhs
//     ⇔  Σ (c_j − c_b)·x_j  OP  rhs − 100·c_b
// After this the interval check below is exact rather than approximate.
function _asmDoeNormalizeConstraint(c, A) {
  const st = A || _asmDoeGen;
  const bal = _asmDoeEffectiveBalanceId(st);
  const controlled = (st.factors || []).filter(f => f.id && f.id !== bal).map(f => f.id);
  if (!bal) return { terms: (c.terms || []).slice(), op: c.op, rhs: +c.rhs || 0 };
  const coefOf = {};
  let cb = 0;
  for (const t of c.terms || []) {
    if (t.id === bal) cb += (+t.coef || 0);
    else coefOf[t.id] = (coefOf[t.id] || 0) + (+t.coef || 0);
  }
  const terms = controlled.map(id => ({ id, coef: (coefOf[id] || 0) - cb }));
  return { terms, op: c.op, rhs: (+c.rhs || 0) - 100 * cb };
}

// Reachable [min, max] of a normalized constraint's LHS over the factor box.
// Exact because the box is a product of independent intervals: each term is
// extremised independently, positive coefficients at the high end and negative
// at the low end.
function _asmDoeConstraintRange(cn, factors) {
  let lo = 0, hi = 0;
  for (const t of cn.terms || []) {
    const f = (factors || []).find(x => x.id === t.id);
    if (!f) continue;
    const a = (+t.coef || 0) * (parseFloat(f.low)  || 0);
    const b = (+t.coef || 0) * (parseFloat(f.high) || 0);
    lo += Math.min(a, b);
    hi += Math.max(a, b);
  }
  return { lo, hi };
}

// Is this rule impossible anywhere in the box? / always true regardless?
function _asmDoeConstraintVerdict(c, A) {
  const st = A || _asmDoeGen;
  const cn = _asmDoeNormalizeConstraint(c, st);
  const { lo, hi } = _asmDoeConstraintRange(cn, st.factors);
  const rhs = cn.rhs, eps = _ASM_CONSTRAINT_TOL;
  if (cn.op === '>=') {
    if (hi < rhs - eps) return { verdict: 'impossible', lo, hi, rhs };
    if (lo >= rhs - eps) return { verdict: 'always',     lo, hi, rhs };
  } else if (cn.op === '==') {
    if (rhs < lo - eps || rhs > hi + eps) return { verdict: 'impossible', lo, hi, rhs };
  } else {
    if (lo > rhs + eps) return { verdict: 'impossible', lo, hi, rhs };
    if (hi <= rhs + eps) return { verdict: 'always',    lo, hi, rhs };
  }
  return { verdict: 'binding', lo, hi, rhs };
}

// One uniform draw from the box, with the balance filled in the way generation
// will fill it — so the sample is a point the generator could actually produce.
function _asmDoeSamplePoint(A, rnd) {
  const st = A || _asmDoeGen;
  const bal = _asmDoeEffectiveBalanceId(st);
  const pt = {};
  let sum = 0;
  for (const f of st.factors || []) {
    if (!f.id || f.id === bal) continue;
    const lo = parseFloat(f.low) || 0, hi = parseFloat(f.high) || 0;
    const v = lo + rnd() * (hi - lo);
    pt[f.id] = v; sum += v;
  }
  if (bal) pt[bal] = 100 - sum;
  return pt;
}

// The report the UI renders. `fraction` is explicitly an ESTIMATE and is only
// meaningful when nothing is impossible.
function _asmDoeFeasibilityReport(A, samples) {
  const st = A || _asmDoeGen;
  const named = (st.factors || []).filter(f => f.id);
  const cons = _asmDoeEffectiveConstraints(st).filter(c => (c.terms || []).length);
  if (named.length < 2 || !cons.length) return null;

  const impossible = [], binding = [];
  for (const c of cons) {
    const v = _asmDoeConstraintVerdict(c, st);
    if (v.verdict === 'impossible') impossible.push({ c, ...v });
    else if (v.verdict === 'binding') binding.push({ c, ...v });
  }
  if (impossible.length) return { empty: true, impossible, binding, fraction: 0, samples: 0 };

  // Deterministic PRNG so the number doesn't jitter between renders — a
  // feasibility figure that changes while you read it reads as a bug.
  let seed = 20260721;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const N = samples || 4000;
  let hits = 0;
  const failCount = new Map();
  for (let i = 0; i < N; i++) {
    const pt = _asmDoeSamplePoint(st, rnd);
    const r = _asmDoeFeasible(pt, cons);
    if (r.ok) hits++;
    else for (const f of r.failed) failCount.set(f.constraint, (failCount.get(f.constraint) || 0) + 1);
  }
  const tightest = [...failCount.entries()].sort((a, b) => b[1] - a[1])[0];
  return {
    empty: hits === 0, impossible: [], binding, samples: N,
    fraction: hits / N,
    tightest: tightest ? { c: tightest[0], rejected: tightest[1] / N } : null,
  };
}

// ---- D-optimal designs (coordinate exchange) -------------------------------
// Classical designs choose their points from a BOX and are then checked against
// the rules. D-optimal inverts that: it only ever proposes points that already
// satisfy every rule, and picks the N of them that make the model most
// estimable — so a constrained region gets a design built FOR it rather than a
// factorial with its corners cut off.
//
// "Most estimable" = maximise |XᵀX| for the model you intend to fit. Bigger
// determinant means a smaller joint confidence region for the coefficients.
// We work in LOG determinant throughout: |XᵀX| for a quadratic in 5 factors
// spans many orders of magnitude and overflows to Infinity in plain doubles,
// which silently makes every candidate look equally good.
//
// Coordinate exchange (Meyer & Nachtsheim) rather than Fedorov: no explicit
// candidate set to enumerate — which matters here because a constrained region
// has no tidy grid — and it works directly on continuous factors.

// log|M| via Cholesky. Returns null when M is not positive-definite, which is
// exactly the "design cannot estimate this model" case (too few runs, or runs
// that are collinear in model space).
function _asmLogDet(M) {
  const n = M.length;
  const L = Array.from({ length: n }, () => new Float64Array(n));
  let logdet = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = M[i][j];
      for (let k = 0; k < j; k++) sum -= L[i][k] * L[j][k];
      if (i === j) {
        if (sum <= 1e-12) return null;          // singular / indefinite
        L[i][i] = Math.sqrt(sum);
        logdet += 2 * Math.log(L[i][i]);
      } else {
        L[i][j] = sum / L[j][j];
      }
    }
  }
  return logdet;
}

// XᵀX for a design (array of factor-value arrays) under a model basis.
function _asmInfoMatrix(design, basis) {
  const p = basis.p;
  const M = Array.from({ length: p }, () => new Float64Array(p));
  for (const pt of design) {
    const r = basis.row(pt);
    for (let a = 0; a < p; a++) {
      const ra = r[a];
      if (!ra) continue;
      for (let b = 0; b < p; b++) M[a][b] += ra * r[b];
    }
  }
  return M;
}

// Rejection-sample a feasible point. Returns null if the region is too small to
// hit — the caller falls back rather than spinning forever.
// Pull an infeasible point onto the feasible side by projecting it onto whichever
// rule it violates most, then clipping back into the box, repeatedly.
//
// This exists because pure rejection sampling collapses on narrow regions. A
// three-factor box with "A + B + C ≤ 6" over 0–100 ranges is a perfectly usable
// design region, but it occupies 0.01% of the box: 400 uniform draws expect 0.04
// hits, so the generator gave up and told the user to relax rules that were
// never the problem. Projection finds a point in one or two steps instead.
function _asmRepairToFeasible(pt, factors, cons, iters) {
  if (!cons || !cons.length) return pt;
  const lo = factors.map(f => parseFloat(f.low) || 0);
  const hi = factors.map(f => parseFloat(f.high) || 0);
  const idx = {};
  factors.forEach((f, i) => { idx[f.id] = i; });
  for (let it = 0; it < (iters || 60); it++) {
    let worst = null, worstAmt = 1e-9;
    for (const c of cons) {
      let lhs = 0, norm2 = 0;
      (c.terms || []).forEach(t => {
        const i = idx[t.id];
        if (i == null) return;
        const co = +t.coef || 0;
        lhs += co * pt[i]; norm2 += co * co;
      });
      const rhs = +c.rhs || 0;
      const amt = c.op === '>=' ? (rhs - lhs) : c.op === '==' ? Math.abs(lhs - rhs) : (lhs - rhs);
      if (amt > worstAmt) { worst = { c, lhs, rhs, norm2 }; worstAmt = amt; }
    }
    if (!worst) return pt;                    // nothing violated — done
    if (!(worst.norm2 > 0)) return null;      // rule touches no live factor
    // Move along the constraint's own normal: the shortest step that satisfies it.
    const gap = (worst.c.op === '>=' ? (worst.rhs - worst.lhs) : (worst.rhs - worst.lhs));
    const step = gap / worst.norm2;
    (worst.c.terms || []).forEach(t => {
      const i = idx[t.id];
      if (i == null) return;
      pt[i] = Math.max(lo[i], Math.min(hi[i], pt[i] + step * (+t.coef || 0)));
    });
  }
  return _asmDoeFeasibleVec(pt, factors, cons) ? pt : null;
}

function _asmSampleFeasible(factors, cons, rnd, tries) {
  const lim = tries || 400;
  for (let t = 0; t < lim; t++) {
    const pt = factors.map(f => {
      const lo = parseFloat(f.low) || 0, hi = parseFloat(f.high) || 0;
      return lo + rnd() * (hi - lo);
    });
    if (_asmDoeFeasibleVec(pt, factors, cons)) return pt;
    // Rejection alone cannot find a narrow region, so repair the draw instead of
    // discarding it. Keeps the sampling spread — each repaired point starts from
    // a different random draw — rather than collapsing onto one feasible corner.
    const fixed = _asmRepairToFeasible(pt.slice(), factors, cons, 60);
    if (fixed) return fixed;
  }
  return null;
}

// Feasibility for a VECTOR of factor values (the generator's internal shape),
// bridging to the id-keyed evaluator the UI uses so there is one rule engine.
// A run's values to the precision its ranges call for: three significant figures of the range (18–28 → 0.1, 0.5–2 →
// 0.01), inside low..high, and only when the rounded run still keeps every rule.
function _asmDoeRoundRun(vec, factors, cons) {
  if (!Array.isArray(vec)) return vec;
  const out = vec.map((v, i) => {
    const f = factors[i] || {}, lo = parseFloat(f.low), hi = parseFloat(f.high);
    if (!Number.isFinite(v) || !Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return v;
    const step = Math.pow(10, Math.floor(Math.log10(hi - lo)) - 2);
    const r = +(Math.round(v / step) * step).toFixed(Math.max(0, -Math.floor(Math.log10(step))));
    return Math.min(hi, Math.max(lo, r));
  });
  return _asmDoeFeasibleVec(out, factors, cons) ? out : vec;
}
function _asmDoeFeasibleVec(vec, factors, cons) {
  if (!cons || !cons.length) return true;
  const pt = {};
  for (let i = 0; i < factors.length; i++) pt[factors[i].id] = vec[i];
  return _asmDoeFeasible(pt, cons).ok;
}

// One coordinate-exchange pass from a given start. Mutates `design`.
// `frozen` rows at the head of `design` are never moved. They still contribute to
// XᵀX — that is the entire point of augmentation: the new runs are chosen to
// complement what has ALREADY been run, filling the gaps that existing data
// left, rather than re-deriving a design that ignores it.
//
// PERFORMANCE — why this is written with rank-1 updates rather than the obvious
// rebuild. Moving one point changes exactly ONE row of X, so recomputing all of
// XᵀX (O(N·p²)) and a fresh Cholesky (O(p³)) for every candidate value is
// enormously wasteful: there are N·k·levels candidates per sweep. The first
// implementation did exactly that and took >30s at k=6, N=40 — unusable for the
// multi-factor constrained problems this design type exists for.
//
// Instead, maintain M⁻¹ and evaluate a swap with the Fedorov exchange formula.
// For replacing row r_old with r_new, the determinant ratio is:
//
//     Δ = (1 − a)(1 + d) + c²
//     where  a = r_oldᵀ M⁻¹ r_old,  d = r_newᵀ M⁻¹ r_new,  c = r_oldᵀ M⁻¹ r_new
//
// (delete then add, each a rank-1 update via the matrix determinant lemma, with
// the two collapsed into one expression). Each candidate is then O(p²).
function _asmMatVec(M, v, p) {
  const out = new Float64Array(p);
  for (let i = 0; i < p; i++) {
    let sum = 0;
    const Mi = M[i];
    for (let j = 0; j < p; j++) sum += Mi[j] * v[j];
    out[i] = sum;
  }
  return out;
}
function _asmDot(a, b, p) { let s = 0; for (let i = 0; i < p; i++) s += a[i] * b[i]; return s; }

// M⁻¹ after M ← M + sign·(r rᵀ), by Sherman-Morrison. Returns false if the
// update would be singular, leaving M⁻¹ untouched.
function _asmSherman(Minv, r, sign, p) {
  const u = _asmMatVec(Minv, r, p);
  const denom = 1 + sign * _asmDot(r, u, p);
  if (!Number.isFinite(denom) || Math.abs(denom) < 1e-12) return false;
  const f = sign / denom;
  for (let i = 0; i < p; i++) {
    const ui = u[i];
    if (!ui) continue;
    const row = Minv[i];
    for (let j = 0; j < p; j++) row[j] -= f * ui * u[j];
  }
  return true;
}

function _asmInfoFromRows(rows, p) {
  const M = Array.from({ length: p }, () => new Float64Array(p));
  for (const r of rows) {
    for (let a = 0; a < p; a++) {
      const ra = r[a];
      if (!ra) continue;
      const Ma = M[a];
      for (let b = 0; b < p; b++) Ma[b] += ra * r[b];
    }
  }
  return M;
}

function _asmCoordExchange(design, factors, cons, basis, levels, maxSweeps, frozen) {
  const k = factors.length, p = basis.p;
  const first = frozen || 0;
  let rows = design.map(pt => Float64Array.from(basis.row(pt)));

  for (let sweep = 0; sweep < (maxSweeps || 12); sweep++) {
    // Rebuild M⁻¹ once per sweep rather than never: a long chain of
    // Sherman-Morrison updates accumulates float drift, and a stale inverse
    // silently mis-ranks candidates. Once per sweep is negligible next to the
    // N·k·levels evaluations it serves.
    const M = _asmInfoFromRows(rows, p);
    // Tiny ridge purely so a degenerate START is still invertible and the search
    // can climb out of it. The score we finally REPORT is recomputed from the
    // un-ridged matrix, so this never flatters the result.
    let tr = 0; for (let i = 0; i < p; i++) tr += M[i][i];
    const lambda = (tr / p) * 1e-10 || 1e-12;
    for (let i = 0; i < p; i++) M[i][i] += lambda;
    const Minv = _statInvertMatrix(M.map(r => Array.from(r)));
    if (!Minv) break;

    let improved = false;
    for (let i = first; i < design.length; i++) {
      for (let j = 0; j < k; j++) {
        const lo = parseFloat(factors[j].low) || 0, hi = parseFloat(factors[j].high) || 0;
        const original = design[i][j];
        const rOld = rows[i];
        const uOld = _asmMatVec(Minv, rOld, p);
        const a = _asmDot(rOld, uOld, p);
        let bestRatio = 1, bestVal = original, bestRow = null;
        for (let g = 0; g < levels; g++) {
          const v = levels === 1 ? lo : lo + (hi - lo) * (g / (levels - 1));
          if (v === original) continue;
          design[i][j] = v;
          if (!_asmDoeFeasibleVec(design[i], factors, cons)) continue;
          const rNew = Float64Array.from(basis.row(design[i]));
          const vNew = _asmMatVec(Minv, rNew, p);
          const d = _asmDot(rNew, vNew, p);
          const c = _asmDot(rOld, vNew, p);
          const ratio = (1 - a) * (1 + d) + c * c;
          if (ratio > bestRatio + 1e-12) { bestRatio = ratio; bestVal = v; bestRow = rNew; }
        }
        design[i][j] = bestVal;
        if (bestRow) {
          // Accept: apply both rank-1 updates to M⁻¹ so subsequent candidates in
          // this sweep are scored against the design as it now stands.
          if (_asmSherman(Minv, rOld, -1, p) && _asmSherman(Minv, bestRow, +1, p)) {
            rows[i] = bestRow;
            improved = true;
          } else {
            design[i][j] = original;   // update was singular — keep the old point
          }
        }
      }
    }
    if (!improved) break;
  }
  // Exact score, un-ridged, from the final design.
  const finalLd = _asmLogDet(_asmInfoFromRows(rows, p));
  return finalLd == null ? -Infinity : finalLd;
}

// ============================================================
// MIXTURE D-OPTIMAL (Scheffé) — designing ON the simplex
// ------------------------------------------------------------
// A mixture design cannot use coordinate exchange. Moving one component while
// holding the rest breaks the very thing that makes it a mixture (Σ = total),
// so every candidate the coordinate search proposes is infeasible by
// construction. The standard answer is POINT exchange (Fedorov): build a pool
// of candidate blends that already lie on the constrained simplex, then swap
// whole points in and out of the design.
//
// This is the design the plan called the "real" mixture design: the model spans
// ALL components with a Scheffé basis, rather than substituting the balance out
// and fitting a process-variable model to what remains.
// ============================================================

// Pull an arbitrary point onto the simplex while respecting per-component
// bounds: rescale to the required total, clip to [low, high], repeat. Each
// rescale fixes the sum and each clip fixes the bounds; alternating converges
// quickly when the region is non-empty, and simply fails to converge when it is
// — which the caller treats as infeasible rather than returning a wrong point.
function _asmSimplexProject(x, factors, total, iters) {
  const k = factors.length;
  const lo = factors.map(f => parseFloat(f.low) || 0);
  const hi = factors.map(f => parseFloat(f.high) || 0);
  const out = x.slice();
  for (let it = 0; it < (iters || 60); it++) {
    let sum = 0; for (let j = 0; j < k; j++) sum += out[j];
    if (!(sum > 0)) return null;
    const scale = total / sum;
    let moved = false;
    for (let j = 0; j < k; j++) {
      let v = out[j] * scale;
      if (v < lo[j]) { v = lo[j]; moved = true; }
      else if (v > hi[j]) { v = hi[j]; moved = true; }
      out[j] = v;
    }
    let s2 = 0; for (let j = 0; j < k; j++) s2 += out[j];
    if (Math.abs(s2 - total) < 1e-9 && !moved) return out;
    if (Math.abs(s2 - total) < 1e-9) {
      // Sum is right and the clip did nothing new — converged.
      let ok = true;
      for (let j = 0; j < k; j++) if (out[j] < lo[j] - 1e-9 || out[j] > hi[j] + 1e-9) { ok = false; break; }
      if (ok) return out;
    }
  }
  let s = 0; for (let j = 0; j < k; j++) s += out[j];
  if (Math.abs(s - total) > 1e-6) return null;
  for (let j = 0; j < k; j++) if (out[j] < lo[j] - 1e-6 || out[j] > hi[j] + 1e-6) return null;
  return out;
}

// A pool of feasible blends. Three sources on purpose: the vertices carry the
// information a mixture model needs most (pure-ish blends pin the βᵢ), the
// lattice gives even coverage, and the random fill reaches parts of a
// constrained region the other two miss.
// A blend as a person would weigh it (DF-1214b #10: runs read 69.988 / 5.012 / 9.997 where the design meant
// 70 / 5 / 10). Values within 1% of a range's width snap to a bound or a round number, else to 0.01, and the
// roundoff goes to the component with the most room, so the run still sums to the total. Kept only when the
// tidied run is still inside every range and rule; otherwise the run stays as found.
function _asmMixtureTidy(run, factors, cons, total) {
  const k = factors.length;
  const lo = factors.map(f => parseFloat(f.low) || 0), hi = factors.map(f => parseFloat(f.high) || 0);
  const r2 = v => Math.round(v * 100) / 100;
  // The roundest value within 1% of the range's width: a bound, then 10, 5, 1, 0.5, 0.1, else 0.01.
  const t = run.map((v, j) => {
    const tol = (hi[j] - lo[j]) * 0.01;
    if (Math.abs(v - lo[j]) <= tol) return lo[j];
    if (Math.abs(v - hi[j]) <= tol) return hi[j];
    for (const st of [10, 5, 1, 0.5, 0.1]) { const q = r2(Math.round(v / st) * st); if (Math.abs(v - q) <= tol) return q; }
    return r2(v);
  });
  const diff = r2(total - t.reduce((a, b) => a + b, 0));
  if (diff) {
    let best = -1, room = 0;
    for (let j = 0; j < k; j++) {
      const rj = diff > 0 ? hi[j] - t[j] : t[j] - lo[j];
      if (rj > room) { room = rj; best = j; }
    }
    if (best < 0 || room < Math.abs(diff) - 1e-9) return run;
    t[best] = r2(t[best] + diff);
  }
  if (Math.abs(t.reduce((a, b) => a + b, 0) - total) > 1e-6) return run;
  if (typeof _asmDoeFeasibleVec === 'function' && !_asmDoeFeasibleVec(t, factors, cons)) return run;
  return t;
}
function _asmMixtureCandidates(factors, cons, total, rnd, want) {
  const k = factors.length;
  const seen = new Set();
  const pool = [];
  const push = (pt) => {
    if (!pt) return;
    if (!_asmDoeFeasibleVec(pt, factors, cons)) return;
    const key = pt.map(v => Math.round(v * 1e6)).join(',');
    if (seen.has(key)) return;
    seen.add(key);
    pool.push(pt);
  };
  // Start every component at its minimum, then hand the remaining slack to a
  // chosen subset. This is what produces TRUE vertices: for an unconstrained
  // 0–100 simplex it yields (100,0,0) rather than a merely lopsided blend, and
  // the vertices are exactly where a Scheffé model's βᵢ are pinned down. An
  // earlier version weighted the components and rescaled, which never reached a
  // vertex at all — the known-optimum test caught it.
  const loArr = factors.map(f => parseFloat(f.low) || 0);
  const hiArr = factors.map(f => parseFloat(f.high) || 0);
  const fill = (giveTo) => {
    const x = loArr.slice();
    let slack = total - loArr.reduce((a, b) => a + b, 0);
    if (slack < -1e-9) return null;
    // Round-robin so the slack spreads evenly and each recipient stops at its cap.
    let guard = 0;
    while (slack > 1e-9 && guard++ < 1000) {
      const room = giveTo.filter(idx => hiArr[idx] - x[idx] > 1e-9);
      if (!room.length) break;
      const share = slack / room.length;
      let moved = 0;
      room.forEach(idx => {
        const add = Math.min(share, hiArr[idx] - x[idx]);
        x[idx] += add; moved += add;
      });
      slack -= moved;
      if (moved < 1e-12) break;
    }
    return Math.abs(slack) < 1e-6 ? x : _asmSimplexProject(x, factors, total);
  };

  // 1) Vertices: all the slack to one component.
  for (let j = 0; j < k; j++) push(fill([j]));
  // 2) Edges: slack split between two — where a Scheffé quadratic's βᵢⱼ live.
  for (let a = 0; a < k; a++) {
    for (let b = a + 1; b < k; b++) push(fill([a, b]));
  }
  // 2b) Faces of three, for the special-cubic terms.
  if (k >= 3) {
    for (let a = 0; a < k; a++) {
      for (let b = a + 1; b < k; b++) {
        for (let c = b + 1; c < k; c++) push(fill([a, b, c]));
      }
    }
  }
  // 3) Overall centroid.
  push(fill(loArr.map((_, idx) => idx)));
  // 4) Random fill. Exponential draws normalised give a uniform simplex sample
  //    before projection; projection then pulls it into the bounded region.
  const target = want || 900;
  for (let t = 0; pool.length < target && t < target * 40; t++) {
    const x = new Array(k);
    for (let j = 0; j < k; j++) x[j] = -Math.log(Math.max(1e-12, rnd()));
    push(_asmSimplexProject(x, factors, total));
  }
  return pool;
}

// Fedorov point exchange. Swaps design point i for candidate j whenever the
// determinant ratio (1 − a)(1 + d) + c² exceeds 1 — the same criterion the
// coordinate search uses, applied to whole blends instead of single coordinates.
function _asmPointExchange(design, pool, basis, maxSweeps, frozen) {
  const p = basis.p;
  const first = frozen || 0;
  const poolRows = pool.map(pt => Float64Array.from(basis.row(pt)));
  let rows = design.map(pt => Float64Array.from(basis.row(pt)));

  for (let sweep = 0; sweep < (maxSweeps || 20); sweep++) {
    const M = _asmInfoFromRows(rows, p);
    let tr = 0; for (let i = 0; i < p; i++) tr += M[i][i];
    const lambda = (tr / p) * 1e-10 || 1e-12;
    for (let i = 0; i < p; i++) M[i][i] += lambda;
    const Minv = _statInvertMatrix(M.map(r => Array.from(r)));
    if (!Minv) break;

    let improved = false;
    for (let i = first; i < design.length; i++) {
      const rOld = rows[i];
      const uOld = _asmMatVec(Minv, rOld, p);
      const a = _asmDot(rOld, uOld, p);
      let bestRatio = 1, bestIdx = -1;
      for (let j = 0; j < poolRows.length; j++) {
        const rNew = poolRows[j];
        const vNew = _asmMatVec(Minv, rNew, p);
        const d = _asmDot(rNew, vNew, p);
        const c = _asmDot(rOld, vNew, p);
        const ratio = (1 - a) * (1 + d) + c * c;
        if (ratio > bestRatio + 1e-12) { bestRatio = ratio; bestIdx = j; }
      }
      if (bestIdx >= 0) {
        const rNew = poolRows[bestIdx];
        if (_asmSherman(Minv, rOld, -1, p) && _asmSherman(Minv, rNew, +1, p)) {
          design[i] = pool[bestIdx].slice();
          rows[i] = rNew;
          improved = true;
        }
      }
    }
    if (!improved) break;
  }
  const finalLd = _asmLogDet(_asmInfoFromRows(rows, p));
  return finalLd == null ? -Infinity : finalLd;
}

// Best |XᵀX| achievable for this model and run count on the UNCONSTRAINED
// simplex — the yardstick the constrained design is scored against. Cached
// because the generator re-runs on every preview and this does not depend on
// the user's ranges or rules at all.
const _ASM_MIX_REF_CACHE = new Map();
function _asmMixtureReferenceLogDet(k, nRuns, modelType, total, opts) {
  const key = `${k}|${nRuns}|${modelType}|${total}`;
  if (_ASM_MIX_REF_CACHE.has(key)) return _ASM_MIX_REF_CACHE.get(key);
  let out = null;
  try {
    const free = Array.from({ length: k }, () => ({ low: 0, high: total }));
    const basis = _statModelBasis(k, modelType);
    let seed = 123456789;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const pool = _asmMixtureCandidates(free, [], total, rnd, 400);
    if (pool.length >= basis.p) {
      let bestDesign = null, best = -Infinity;
      for (let st = 0; st < 6; st++) {
        const design = [];
        for (let i = 0; i < nRuns; i++) design.push(pool[Math.floor(rnd() * pool.length)].slice());
        const sc = _asmPointExchange(design, pool, basis, (opts && opts.maxSweeps) || 20, 0);
        if (sc > best) { best = sc; bestDesign = design.map(r => r.slice()); }
      }
      // Measured on PROPORTIONS, matching how the scored design is measured —
      // the exchange itself runs in natural units, so re-measuring here is what
      // puts both on one scale. Comparing the two directly would be an error of
      // exactly the kind this whole number exists to prevent.
      if (bestDesign) out = _asmLogDet(_asmInfoMatrix(bestDesign.map(r => r.map(v => v / total)), basis));
    }
  } catch (_) { out = null; }
  _ASM_MIX_REF_CACHE.set(key, out);
  return out;
}

// Best achievable for this model and budget INSIDE the user's own blend region
// (their component ranges AND their rules) — the mixture twin of
// _asmRegionReferenceEff.
//
// Why this exists: _asmMixtureReferenceLogDet references the UNCONSTRAINED
// simplex, so a constrained mixture was scored against a region it was never
// allowed to use. A correct, on-boundary design reported 25% and read as a
// failing grade — the very defect the relative measure was introduced to remove
// for process designs. Both paths then rendered under one "Relative D-eff"
// label while measuring different things.
//
// Estimated at a LARGER run count for the same reason the process reference is:
// at the same N the reference search is the design search, so it would report
// ~100% at any budget and measure convergence rather than design quality.
const _ASM_MIX_REGION_REF_CACHE = new Map();
function _asmMixtureRegionRefEff(factors, cons, basis, modelType, nRuns, total, opts) {
  const key = JSON.stringify([
    factors.map(f => [f.id, f.low, f.high]),
    (cons || []).map(c => [(c.terms || []).map(t => [t.id, t.coef]), c.op, c.rhs]),
    modelType, nRuns, total,
  ]);
  if (_ASM_MIX_REGION_REF_CACHE.has(key)) return _ASM_MIX_REGION_REF_CACHE.get(key);
  let out = null;
  try {
    const reps = Math.max(2, Math.min(6, Math.ceil(36 / Math.max(1, nRuns))));
    const nRef = Math.min(nRuns * reps, 150);
    if (nRef <= nRuns) { _ASM_MIX_REGION_REF_CACHE.set(key, null); return null; }
    const o = opts || {};
    let seed = 24681357;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const pool = _asmMixtureCandidates(factors, cons, total, rnd, o.pool || 900);
    if (pool.length >= basis.p) {
      let best = -Infinity;
      // Start 0 tiles the user's own design (efficiency-preserving at an exact
      // multiple of N); the rest are random, to escape a seed already stuck in a
      // local optimum.
      for (let st = 0; st < 3; st++) {
        const design = [];
        if (st === 0 && o.seedDesign && o.seedDesign.length) {
          for (let i = 0; i < nRef; i++) design.push(o.seedDesign[i % o.seedDesign.length].slice());
        } else {
          for (let i = 0; i < nRef; i++) design.push(pool[Math.floor(rnd() * pool.length)].slice());
        }
        const sc = _asmPointExchange(design, pool, basis, o.maxSweeps || 20, 0);
        if (sc === -Infinity) continue;
        // Re-measured on PROPORTIONS, matching how the scored design is measured.
        const ld = _asmLogDet(_asmInfoMatrix(design.map(r => r.map(v => v / total)), basis));
        if (ld != null) best = Math.max(best, Math.exp(ld / basis.p) / nRef);
      }
      if (best > 0 && best > -Infinity) out = best;
    }
  } catch (_) { out = null; }
  _ASM_MIX_REGION_REF_CACHE.set(key, out);
  return out;
}

function _asmDoeGenDOptimalMixture(factors, nRuns, modelType, cons, opts) {
  const o = opts || {};
  const k = factors.length;
  const basis = _statModelBasis(k, modelType);
  const total = o.total == null ? 100 : o.total;
  const existing = (o.existing || []).filter(r => Array.isArray(r) && r.length === k);
  const frozenCount = existing.length;
  const grand = frozenCount + nRuns;
  if (grand < basis.p) {
    return { error: `A ${_asmDoeModelLabel(modelType)} model over ${k} component${k===1?'':'s'} has ${basis.p} coefficients, so it needs at least ${basis.p} runs. Raise the budget or simplify the model.` };
  }
  let seed = (o.seed == null ? 987654321 : o.seed) >>> 0;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

  // Provable before sampling: if the highs cannot reach the total, or the lows
  // already exceed it, no blend exists and the reason is arithmetic, not luck.
  {
    const sumHi = factors.reduce((a, f) => a + (parseFloat(f.high) || 0), 0);
    const sumLo = factors.reduce((a, f) => a + (parseFloat(f.low) || 0), 0);
    if (sumHi < total - 1e-9) {
      return { error: `These components can total at most ${+sumHi.toFixed(3)}%, but a mixture must sum to ${total}%. Raise the upper limit on at least one component by ${+(total - sumHi).toFixed(3)}% or more.` };
    }
    if (sumLo > total + 1e-9) {
      return { error: `These components already total ${+sumLo.toFixed(3)}% at their minimums, which is more than the ${total}% a mixture can hold. Lower the minimum on at least one component by ${+(sumLo - total).toFixed(3)}% or more.` };
    }
  }
  const pool = _asmMixtureCandidates(factors, cons, total, rnd, o.pool || 900);
  if (pool.length < basis.p) {
    return { error: `Could not find enough feasible blends inside your ranges and rules to fit a ${_asmDoeModelLabel(modelType)} model (found ${pool.length}, need ${basis.p}). Widen a component range or relax a rule.` };
  }

  // A SATURATED (nRuns == p) or near-saturated design is hard to SEED: a random
  // pick of p blends is almost always singular, so the point-exchange starts from
  // logdet = −∞ and can't always climb to a full-rank design in one go. With the
  // default handful of starts they can ALL land singular even when a full-rank
  // design exists (the classic "hint says ≥ 21 but 21 won't run, 22 does"). So if
  // the first pass finds nothing full-rank, retry with many more random starts
  // before concluding the region can't support the model. Only the hard near-
  // saturation case pays the cost; an easy budget succeeds on the first pass.
  let starts = o.starts || 8;
  let bestDesign = null, bestScore = -Infinity;
  for (let attempt = 0; attempt < 2 && (!bestDesign || bestScore === -Infinity); attempt++) {
    for (let st = 0; st < starts; st++) {
      const design = existing.map(r => r.slice());
      for (let i = 0; i < nRuns; i++) design.push(pool[Math.floor(rnd() * pool.length)].slice());
      const score = _asmPointExchange(design, pool, basis, o.maxSweeps, frozenCount);
      if (score > bestScore) { bestScore = score; bestDesign = design.map(r => r.slice()); }
    }
    starts = Math.min(64, (o.starts || 8) * 6);   // second pass: far more seeds
  }
  if (!bestDesign || bestScore === -Infinity) {
    // The pool had ≥ p feasible blends (checked above), but no subset spans all
    // of the model's terms — the region is too NARROW for the model, not short on
    // runs. This is the "nearly-fixed components" case: when most components vary
    // over a sliver (e.g. ±0.01%), a Scheffé quadratic's blending terms are almost
    // constant across every feasible blend, so |XᵀX| stays ~0 at ANY run count.
    // Adding runs can't rescue a rank-deficient region, so DON'T suggest it — lead
    // with the fixes that actually work (widen a range, or drop to linear).
    const linP = (typeof _statModelBasis === 'function') ? _statModelBasis(k, 'scheffe-linear').p : k;
    return { error: `Couldn't fit the ${_asmDoeModelLabel(modelType)} model here: the feasible blends vary too little across your component ranges to estimate all ${basis.p} of its terms — most components look nearly fixed. Widen a component's range, or switch to a simpler model (Scheffé linear needs only ${linP}). Adding runs won't help when the region itself is this narrow.` };
  }
  // D-efficiency, measured on PROPORTIONS (0–1) — there is no [−1,+1] box to
  // code into on a simplex.
  //
  // The textbook formula 100·|XᵀX|^(1/p)/N is NOT usable as-is here: 100% means
  // an orthogonal design, which a mixture model can never be, since the
  // components are collinear by construction. The provably optimal 3-component
  // Scheffé-linear design (the three pure vertices) scores 33% under it. Shown
  // beside a process design's 85% that reads as "much worse" when it is in fact
  // perfect, so the number is reported RELATIVE to the best design achievable
  // for the same model and run count on the UNCONSTRAINED simplex. Then 100%
  // means "as good as this model and budget allow", and anything below it is
  // the real, interpretable cost of the constraints.
  const fracRows = bestDesign.map(r => r.map(v => v / total));
  const fracLogDet = _asmLogDet(_asmInfoMatrix(fracRows, basis));
  let dEff = null, relative = false, dEffUncarved = null;
  if (fracLogDet != null) {
    // Against the FREE simplex — what the rules cost. Once rules exist this is
    // the second figure, never the headline.
    const refLogDet = _asmMixtureReferenceLogDet(k, grand, modelType, total, o);
    const freeRel = refLogDet != null
      ? Math.min(100, 100 * Math.exp((fracLogDet - refLogDet) / basis.p))
      : null;
    // Against the region the user actually gave us. This is the headline
    // whenever rules are present, so that a correct design inside a tight
    // region reads as correct — matching what process designs already do.
    // "Is this region smaller than the whole simplex?" — which is NOT the same as
    // "are there rules?". Component ranges restrict the blend space just as much:
    // a paint whose pigment must sit between 10% and 35% is working in a sliver
    // of the simplex with no explicit rule written down. Testing only `cons`
    // (as this did when first shipped) sent exactly that case back to the
    // free-simplex reference and reported 8.1% for a correct design — the same
    // defect one level in. Found on the DOE demo's paint components.
    const binding = (cons || []).filter(c => (c.terms || []).length);
    const boundsRestrict = (factors || []).some(f => {
      const lo = parseFloat(f.low), hi = parseFloat(f.high);
      return (Number.isFinite(lo) && lo > 0) || (Number.isFinite(hi) && hi < total);
    });
    let regionRel = null;
    if (binding.length || boundsRestrict) {
      const refEff = _asmMixtureRegionRefEff(factors, cons, basis, modelType, grand, total,
                                             { ...o, seedDesign: bestDesign });
      if (refEff && refEff > 0) {
        regionRel = Math.min(100, 100 * (Math.exp(fracLogDet / basis.p) / grand) / refEff);
      }
    }
    if (regionRel != null) {
      dEff = regionRel; relative = true; dEffUncarved = freeRel;   // both, like the process path
    } else if (freeRel != null) {
      // Unconstrained mixture (or the region reference could not be built): the
      // free simplex IS the region, so that figure is already region-relative.
      dEff = freeRel; relative = true;
    } else {
      // No reference at all → fall back to the absolute measure, and say so, or
      // the caption promises a scale the number is not on.
      dEff = 100 * Math.exp(fracLogDet / basis.p) / grand; relative = false;
    }
  }
  return {
    runs: bestDesign.slice(frozenCount).map(r => _asmMixtureTidy(r, factors, cons, total)),
    frozenCount, logDet: bestScore, dEff, p: basis.p,
    // Same field the process path uses for its second figure, so every consumer
    // (preview chip, saved record, report, AI, MCP) works unchanged. The meaning
    // is the same in both: what the rules cost against the UNCARVED design
    // space. Only the wording differs — an uncut box there, the free simplex
    // here — switched on the `mixture` flag.
    dEffAbsolute: dEffUncarved,
    relative, constrained: true,
    starts, poolSize: pool.length, mixture: true,
    warning: '',
  };
}

// ---- Constrained-region ceiling --------------------------------------------
// The absolute measure 100·|XᵀX|^(1/p)/N calls 100% "orthogonal". A linear rule
// carves the box, and an orthogonal design generally does not survive the cut —
// so on a constrained region 100% is unreachable BY CONSTRUCTION, exactly as it
// is on a simplex. Reported raw, a design that is the best its region allows
// reads as a failing grade: the showcase paint demo (3 factors, one rule
// "TiO₂ + CaCO₃ ≤ 30") scored 70% linear, 26% quadratic, 19% quadratic +
// interactions, while sitting precisely on the constraint boundary where it
// belongs. The points were right; the yardstick was wrong.
//
// So the same rescaling already applied to mixtures applies here: score the
// design against the best achievable FOR THE SAME MODEL IN THE SAME REGION.
//
// The reference is estimated at a LARGER run count, not at the user's N. That
// distinction is the whole design of this function:
//
//   • At the user's own N the reference would be the same search on the same
//     problem, so the ratio would sit at ~100% whatever the budget — it would
//     measure search convergence, not design quality, and would destroy the one
//     comparison the number is actually for ("same model, different budget").
//   • Per-run efficiency exp(logdet/p)/N rises with N until it flattens at the
//     continuous D-optimal design for the region. Measuring the ceiling there
//     keeps an under-budgeted design scoring below a well-budgeted one, which
//     is the signal a chemist needs.
//
// N_ref is an exact MULTIPLE of N, and one start is seeded with the user's own
// design tiled up to that size. Replicating a design r times scales XᵀX by r
// and leaves exp(logdet/p)/N unchanged, so that seed enters at exactly the
// user's efficiency and the search can only improve on it. The ceiling is
// therefore guaranteed ≥ the design being scored — no clamp doing quiet work.
const _ASM_REGION_REF_CACHE = new Map();
function _asmRegionReferenceEff(factors, cons, basis, modelType, nRuns, codeVal, opts) {
  const key = JSON.stringify([
    factors.map(f => [f.id, f.low, f.high]),
    (cons || []).map(c => [(c.terms || []).map(t => [t.id, t.coef]), c.op, c.rhs]),
    modelType, nRuns,
  ]);
  if (_ASM_REGION_REF_CACHE.has(key)) return _ASM_REGION_REF_CACHE.get(key);
  let out = null;
  try {
    // Exact multiple of N so the tiled seed is efficiency-preserving. Capped:
    // this runs on every preview, and the search is O(N·k·levels·p²) per sweep.
    const reps = Math.max(2, Math.min(6, Math.ceil(36 / Math.max(1, nRuns))));
    const nRef = Math.min(nRuns * reps, 150);
    if (nRef <= nRuns) { _ASM_REGION_REF_CACHE.set(key, null); return null; }
    const o = opts || {};
    const levels = o.levels || 11;
    let seed = 24681357;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    let best = -Infinity;
    // Start 0 is the tiled user design; the rest are random, to escape a seed
    // that is itself stuck in a local optimum.
    for (let st = 0; st < 3; st++) {
      const design = [];
      if (st === 0 && o.seedDesign) {
        for (let i = 0; i < nRef; i++) design.push(o.seedDesign[i % o.seedDesign.length].slice());
      } else {
        let bad = false;
        for (let i = 0; i < nRef; i++) {
          const pt = _asmSampleFeasible(factors, cons, rnd);
          if (!pt) { bad = true; break; }
          design.push(pt);
        }
        if (bad) continue;
      }
      const sc = _asmCoordExchange(design, factors, cons, o.searchBasis || basis, levels, o.maxSweeps, 0);
      if (sc === -Infinity) continue;
      // Re-measured CODED, matching how the scored design is measured. Comparing
      // a natural-unit score against a coded one would be exactly the unit error
      // the coding exists to prevent.
      const ld = _asmLogDet(_asmInfoMatrix(
        design.map(r => r.map((v, j) => codeVal(v, factors[j]))), basis));
      if (ld != null) best = Math.max(best, Math.exp(ld / basis.p) / nRef);
    }
    out = best === -Infinity ? null : best;
  } catch (_) { out = null; }
  _ASM_REGION_REF_CACHE.set(key, out);
  return out;
}

// Build a D-optimal design. Returns { runs, logDet, dEff, starts, warning } or
// { error } — never throws, because it runs behind a UI button.
function _asmDoeGenDOptimal(factors, nRuns, modelType, cons, opts) {
  const o = opts || {};
  const k = factors.length;
  if (!k) return { error: 'Add at least one factor.' };
  const basis = _statModelBasis(k, modelType || 'quadratic-int');
  // A Scheffé model lives on the simplex, where coordinate exchange cannot go.
  if (basis.mixture) return _asmDoeGenDOptimalMixture(factors, nRuns, modelType, cons, o);
  // Augmentation: existing runs are held fixed and counted toward estimability,
  // so the budget check is against the COMBINED design. Asking for 4 more runs
  // on top of 10 existing ones is legitimate for a 10-coefficient model even
  // though 4 alone would be hopeless.
  const existing = (o.existing || []).filter(r => Array.isArray(r) && r.length === k);
  const frozenCount = existing.length;
  const total = frozenCount + nRuns;
  if (total < basis.p) {
    return { error: frozenCount
      ? `A ${_asmDoeModelLabel(modelType)} model in ${k} factor${k===1?'':'s'} has ${basis.p} coefficients. With ${frozenCount} existing run${frozenCount===1?'':'s'} you need at least ${basis.p - frozenCount} more.`
      : `A ${_asmDoeModelLabel(modelType)} model in ${k} factor${k===1?'':'s'} has ${basis.p} coefficients, so it needs at least ${basis.p} runs. Raise the budget or simplify the model.` };
  }
  // Deterministic: the same setup must produce the same design, or a user who
  // re-opens the dialog gets a different answer and cannot trust either.
  let seed = (o.seed == null ? 987654321 : o.seed) >>> 0;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

  let starts = o.starts || 12;
  const levels = o.levels || 11;
  let bestDesign = null, bestScore = -Infinity, feasibleStarts = 0;
  // The search scores CODED factors (each range mapped to −1…+1), as the efficiency below does. In natural units a
  // 3–10.9 % factor next to a 0.01–0.04 % one puts terms of ~100 and ~0.0001 in one matrix: it read as singular, and a
  // valid 21-run design was refused until 40 runs (Jun, 6 Nov). The best design is the same either way; only the math holds.
  const _codeSearch = (v, f) => { const lo = parseFloat(f.low) || 0, hi = parseFloat(f.high) || 0, half = (hi - lo) / 2; return half ? (v - (lo + hi) / 2) / half : 0; };
  const searchBasis = { ...basis, row: (pt) => basis.row(pt.map((v, j) => _codeSearch(v, factors[j]))) };
  // Near-saturated (nRuns ≈ p) designs are hard to seed non-singular, so a handful
  // of random starts can all land rank-deficient even when a full-rank design
  // exists ("≥ p says fine, but p won't run, p+1 does"). Retry with far more seeds
  // when we found feasible points but none full-rank. Don't retry a pure "no
  // feasible point" (that's a rules conflict — more seeds won't help).
  for (let attempt = 0; attempt < 2; attempt++) {
    for (let st = 0; st < starts; st++) {
      const design = existing.map(r => r.slice());   // frozen head, never mutated
      let bad = false;
      for (let i = 0; i < nRuns; i++) {
        const pt = _asmSampleFeasible(factors, cons, rnd);
        if (!pt) { bad = true; break; }
        design.push(pt);
      }
      if (bad) continue;
      feasibleStarts++;
      const score = _asmCoordExchange(design, factors, cons, searchBasis, levels, o.maxSweeps, frozenCount);
      if (score > bestScore) { bestScore = score; bestDesign = design.map(r => r.slice()); }
    }
    if (feasibleStarts === 0 || (bestDesign && bestScore !== -Infinity)) break;
    starts = Math.min(72, (o.starts || 12) * 6);
  }
  if (!feasibleStarts) {
    return { error: 'No point satisfies all your rules at once — they conflict rather than merely being tight. Check for two rules pulling opposite ways (e.g. a minimum on a sum plus a maximum on its parts), or relax one.' };
  }
  if (!bestDesign || bestScore === -Infinity) {
    // Feasible points exist (checked above) but none span the model's terms — the
    // region is too NARROW for the model, not short on runs. Adding runs can't fix
    // a rank-deficient region, so don't suggest it; point at what works.
    const simplerP = (typeof _statModelBasis === 'function') ? _statModelBasis(k, 'linear').p : (k + 1);
    return { error: `Couldn't fit the ${_asmDoeModelLabel(modelType)} model here: the feasible points vary too little across your factor ranges to estimate all ${basis.p} of its terms — some factors look nearly fixed. Widen a factor's range, or switch to a simpler model (Linear needs only ${simplerP}). Adding runs won't help when the region itself is this narrow.` };
  }
  // D-efficiency:  100 · |XᵀX|^(1/p) / N
  //
  // Computed on CODED factors (each range mapped to [−1, +1]), not the natural
  // units the search runs in. The formula is only scale-free in coded space —
  // in natural units a factor measured in ppm rather than % inflates |XᵀX| by
  // orders of magnitude, and the "efficiency" comes out as several hundred
  // percent, which is meaningless. Coded, 100% is the orthogonal ideal, so a
  // 2-factor linear design on the four corners scores exactly 100.
  const codeVal = (v, f) => {
    const lo = parseFloat(f.low) || 0, hi = parseFloat(f.high) || 0;
    const mid = (lo + hi) / 2, half = (hi - lo) / 2;
    return half ? (v - mid) / half : 0;
  };
  const codedLogDet = _asmLogDet(_asmInfoMatrix(
    bestDesign.map(r => r.map((v, j) => codeVal(v, factors[j]))), basis));
  // Scored over the COMBINED design (frozen + new), because that is the design
  // the user ends up with and the thing worth judging.
  const absEff = (codedLogDet == null) ? null : 100 * Math.exp(codedLogDet / basis.p) / total;
  // On an UNCONSTRAINED box the absolute measure is already right — 100% is the
  // orthogonal ideal and it is reachable, so a 2-factor linear design on the
  // four corners must keep scoring exactly 100. Rescaling is applied only when a
  // rule actually carves the box.
  // A rule the box can't break cuts nothing: the auto "all factors ≤ 100" on factors that only reach 11.8 % read as a
  // carved region, and the score flipped between 47 % and 100 % by run count (Jun, 6 Nov).
  const binding = (cons || []).filter(c => {
    if (!(c.terms || []).length) return false;
    try { return _asmDoeConstraintVerdict(c, { factors }).verdict !== 'always'; } catch (_) { return true; }
  });
  let dEff = absEff, relative = false;
  if (absEff != null && binding.length) {
    const refEff = _asmRegionReferenceEff(factors, cons, basis, modelType, total, codeVal,
                                          { ...o, seedDesign: bestDesign, searchBasis });
    if (refEff && refEff > 0) {
      dEff = Math.min(100, 100 * (Math.exp(codedLogDet / basis.p) / total) / refEff);
      relative = true;
    }
  }
  return {
    // Only the new rows: augmentation must not duplicate formulations that
    // already exist in the workspace. Each value as a lab weighs it (29 Nov: a run read 22.504 % TiO2).
    runs: bestDesign.slice(frozenCount).map(r => _asmDoeRoundRun(r, factors, cons)),
    frozenCount, logDet: bestScore, dEff, p: basis.p,
    // The absolute measure is kept so the report can still say what the rules
    // cost against the uncut box — that reading is real, it just isn't a grade.
    dEffAbsolute: absEff, relative, constrained: !!binding.length,
    starts: feasibleStarts,
    warning: feasibleStarts < starts
      ? `Only ${feasibleStarts} of ${starts} random starts could be placed inside the region — it is narrow, so the design may be clustered.`
      : '',
  };
}

// ---- Augmentation sources ---------------------------------------------------
// Existing runs are read back out of formulations: a formulation qualifies only
// if its composition carries a numeric amount for EVERY current factor, since a
// partial row cannot be placed in the design space. Grouped by project, because
// that is how a DOE batch was filed when it was generated.
function _asmDoeAugmentFactorIds() {
  return (_asmDoeGen.factors || []).filter(f => f.id).map(f => f.id);
}

function _asmDoeAugmentSources() {
  const ids = _asmDoeAugmentFactorIds();
  if (!ids.length) return [];
  const byProject = new Map();
  (db.formulations || []).forEach(f => {
    const comp = f.composition || [];
    const covers = ids.every(id => {
      const c = comp.find(x => x.ingredientId === id);
      return c && Number.isFinite(parseFloat(c.amount));
    });
    if (!covers) return;
    const key = f.projectId || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.f85a3a5c0b", { defaultValue: "__none__" }) : ('__none__'));
    if (!byProject.has(key)) byProject.set(key, 0);
    byProject.set(key, byProject.get(key) + 1);
  });
  return [...byProject.entries()].map(([id, count]) => ({
    id,
    name: id === '__none__' ? 'No project' : (((db.projects || []).find(p => p.id === id) || {}).name || 'Untitled project'),
    count,
  })).sort((a, b) => b.count - a.count);
}

function _asmDoeAugmentRuns(projectId) {
  if (!projectId) return [];
  const ids = _asmDoeAugmentFactorIds();
  if (!ids.length) return [];
  return (db.formulations || [])
    .filter(f => (f.projectId || '__none__') === projectId)
    .map(f => ids.map(id => {
      const c = (f.composition || []).find(x => x.ingredientId === id);
      return c ? parseFloat(c.amount) : NaN;
    }))
    .filter(v => v.every(Number.isFinite));
}

function _asmDoeModelLabel(mt) {
  if (mt === 'scheffe-linear') return 'Scheffé linear';
  if (mt === 'scheffe-quadratic') return 'Scheffé quadratic';
  if (mt === 'scheffe-cubic') return 'Scheffé special cubic';
  return mt === 'linear' ? 'linear' : mt === 'quadratic' ? 'quadratic' : 'quadratic + interactions';
}
function _asmDoeIsMixtureModel(mt) { return /^scheffe-/.test(String(mt || '')); }

// ---- Ratios -----------------------------------------------------------------
// A ratio band is TWO linear rules:
//   A/B >= lo   <=>   1·A − lo·B >= 0
//   A/B <= hi   <=>   1·A − hi·B <= 0
// Storage stays exactly those two rows, so the evaluator, the feasibility check
// and the D-optimal generator need no special case at all. What changes
// is only how they are PRESENTED: rows sharing a `ratioGroup` render as one
// editor reading "Oil : Water between 1 and 3".
//
// This exists because the raw form is unreadable. Shown as two rules with
// coefficients −1 and −3, a chemist cannot tell what was meant — reported on
// first contact with the feature, which is the clearest signal it had failed.
function _asmDoeRatioPair(constraints, groupId) {
  const rows = (constraints || []).filter(c => c.ratioGroup === groupId);
  const lo = rows.find(c => c.ratioRole === 'lo');
  const hi = rows.find(c => c.ratioRole === 'hi');
  return (lo && hi) ? { lo, hi } : null;
}

// The ratio a row encodes = −coefficient of the second factor.
function _asmDoeRatioBound(row) {
  const t = (row.terms || [])[1];
  return t ? -(+t.coef || 0) : 0;
}
function _asmDoeRatioNumerator(row)   { return ((row.terms || [])[0] || {}).id || ''; }
function _asmDoeRatioDenominator(row) { return ((row.terms || [])[1] || {}).id || ''; }

// Keep both rows consistent whenever any part of the ratio is edited.
function _asmDoeRatioWrite(pair, aId, bId, lo, hi) {
  pair.lo.terms = [{ id: aId, coef: 1 }, { id: bId, coef: -Math.abs(+lo || 0) }];
  pair.lo.op = '>='; pair.lo.rhs = 0;
  pair.hi.terms = [{ id: aId, coef: 1 }, { id: bId, coef: -Math.abs(+hi || 0) }];
  pair.hi.op = '<='; pair.hi.rhs = 0;
}

// ---- Constraints UI --------------------------------------------------------
// Per-factor low/high describe a BOX. Real formulation regions are not boxes:
// "surfactant + cosurfactant ≤ 20", "oil:water between 2 and 3". Each row here
// is one linear rule; together with the box they define where runs may land.
//
// Derived rows (the balance factor's implied Σ ≤ 100) render read-only — they
// belong to the balance picker above, and editing them in two places would let
// the two disagree.
// Rules as the USER counts them: a ratio pair is one rule, not two. The stored
// array is longer, but a header that disagrees with what is on screen reads as
// a bug and quietly undermines the numbers next to it.
function _asmDoeVisibleRuleCount(A) {
  const st = A || _asmDoeGen;
  const groups = new Set();
  let n = 0;
  for (const c of st.constraints || []) {
    if (c.ratioGroup) { if (!groups.has(c.ratioGroup)) { groups.add(c.ratioGroup); n++; } }
    else n++;
  }
  return n;
}

function _asmDoeGenConstraintsSectionHtml() {
  const A = _asmDoeGen;
  const named = (A.factors || []).filter(f => f.id);
  const nameOf = (id) => {
    return _asmDoeEntityName(id);
  };
  const header = `
    <div style="display:flex;align-items:flex-start;gap:10px">
      <span style="flex:1">
        <span style="font-weight:700;color:var(--dk-text, #0f172a)">Constraints</span>
        <span style="font-weight:400;color:var(--dk-muted, #64748b)"> — rules the recipe must satisfy${_asmDoeVisibleRuleCount(A) ? ` (${_asmDoeVisibleRuleCount(A)})` : ''}</span>
        <button type="button" class="ing-search-info" style="position:static;transform:none;vertical-align:middle;margin-left:4px"
                aria-label="How constraints work"
                onmouseenter="_asmDoeConstraintHelpEnter(this)" onmouseleave="_asmDoeConstraintHelpHide()" onclick="_asmDoeConstraintHelpToggle(this)">
          <span class="fl-info" aria-hidden="true" style="width:14px;height:14px"></span>
        </button>
        <div data-doe-collapse="constraints" class="asm-doe-collapse${_asmDoeOpen('constraints', false) ? ' is-open' : ''}" style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:3px;line-height:1.5">
          For what low/high can't express: a combined cap (<em>surfactant + cosurfactant ≤ 20</em>) or a ratio (<em>oil : water 2–3</em>).<span class="asm-doe-collapse-detail">
          Every design type honors them, on every plan. Most designs place their points
          <em>first</em>, so tight rules can leave some runs outside the region — you'll be told what
          doesn't fit before anything is created, never silently trimmed.
          <strong>D-optimal</strong> (Pro) instead places runs <em>inside</em> your rules from the start,
          which is what a constrained region really wants.</span>
          <button type="button" data-doe-collapse-btn onclick="_asmDoeToggleOpen('constraints', false)"
                  style="border:none;background:none;color:var(--dk-blue-fg, #1d4ed8);text-decoration:underline;cursor:pointer;font-size:11px;padding:0 0 0 4px">${_asmDoeOpen('constraints', false) ? 'Less' : 'More'}</button>
        </div>
      </span>
    </div>`;

  if (!named.length) {
    return `${header}
      <div style="margin-top:8px;font-size:11.5px;color:var(--dk-faint, #94a3b8)">Pick a factor above to start writing rules.</div>`;
  }

  const derived = _asmDoeEffectiveConstraints(A).filter(c => c.derived);
  const derivedHtml = derived.map(c => `
    <div style="display:flex;align-items:baseline;gap:8px;padding:6px 10px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:10px;margin-bottom:6px">
      <span style="font-size:10px;font-weight:700;color:var(--dk-blue-fg, #1d4ed8);letter-spacing:.04em;white-space:nowrap">AUTO</span>
      <span style="flex:1;min-width:0">
        <span style="font-size:12px;color:var(--dk-blue-fg, #1e3a8a)" data-tip="${esc(_asmDoeConstraintLabel(c, nameOf))}">${esc(_asmDoeConstraintShort(c, nameOf, named.length))}</span>
        <span style="display:block;font-size:10.5px;color:var(--dk-muted, #64748b)">${c.id === '__base_balance__' ? `keeps the base\u2019s balance (${esc(_asmDoeEntityName(A.baseBalanceId))}) at 0% or more${c.asWeighed ? ', as weighed at each purity' : ''}` : 'from the balance factor'}</span>
      </span>
    </div>`).join('');

  const seenRatio = new Set();
  const rows = (A.constraints || []).map((c, ci) => {
    // Ratio rows are rendered ONCE, as a paired editor, by their lo row.
    if (c.ratioGroup) {
      if (seenRatio.has(c.ratioGroup)) return '';
      seenRatio.add(c.ratioGroup);
      const pair = _asmDoeRatioPair(A.constraints, c.ratioGroup);
      if (pair) return _asmDoeGenRatioRowHtml(pair, named, nameOf);
      // Half a pair (the other row was deleted somehow) — fall through and show
      // it as an ordinary rule rather than hiding a constraint that still binds.
    }
    const usedHere = new Set((c.terms || []).map(x => x.id));
    const termHtml = (c.terms || []).map((t, ti) => {
      const opts = named.filter(f => f.id === t.id || !usedHere.has(f.id));
      return `
      <span style="display:inline-flex;align-items:center;gap:4px;padding:2px 3px 2px 4px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:10px">
        <input type="number" step="any" value="${esc(String(t.coef))}" data-tip="Coefficient — the multiplier on this factor. Leave at 1 for a plain sum; use e.g. −3 to express a 3:1 ratio."
               oninput="_asmDoeGenConstraintTerm(${ci},${ti},'coef',this.value)"
               style="width:46px;padding:2px 4px;border:1px solid var(--border);border-radius:4px;font-size:11.5px;background:var(--dk-surface, #fff)" />
        <span style="color:var(--dk-faint, #94a3b8);font-size:10px" aria-hidden="true">×</span>
        <select data-fl-form-dd="asis" onchange="_asmDoeGenConstraintTerm(${ci},${ti},'id',this.value)"
                style="width:auto;max-width:160px;flex:none;padding:2px 4px;border:1px solid var(--border);border-radius:4px;font-size:11.5px;background:var(--dk-surface, #fff)">
          ${opts.map(f => `<option value="${esc(f.id)}"${f.id===t.id?' selected':''}>${esc(nameOf(f.id))}</option>`).join('')}
        </select>
        <button type="button" data-tip="Remove this term from the rule" onclick="_asmDoeGenConstraintRemoveTerm(${ci},${ti})"
                style="border:none;background:none;color:var(--dk-faint, #cbd5e1);cursor:pointer;font-size:12px;line-height:1;padding:0 1px">✕</button>
      </span>`;
    }).join('<span style="color:var(--dk-text-3, #475569);font-size:13px;font-weight:600;padding:0 1px">+</span>');
    return `
      <div style="display:flex;align-items:center;gap:8px;padding:6px 8px;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:10px;margin-bottom:6px">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;flex:1;min-width:0">
          ${termHtml}
          ${usedHere.size < named.length ? `<button type="button" data-tip="Add another factor to this rule" onclick="_asmDoeGenConstraintAddTerm(${ci})"
                  style="border:1px dashed var(--border);background:none;color:var(--dk-muted, #64748b);cursor:pointer;font-size:11px;border-radius:4px;padding:2px 6px;flex:none">+ factor</button>` : ''}
        </div>
        <select data-fl-form-dd="asis" onchange="_asmDoeGenConstraintSet(${ci},'op',this.value)" data-tip="Operator"
                style="width:52px;flex:none;padding:3px 4px;border:1px solid var(--border);border-radius:4px;font-size:12px;background:var(--dk-surface, #fff)">
          <option value="<="${c.op==='<='?' selected':''}>≤</option>
          <option value=">="${c.op==='>='?' selected':''}>≥</option>
          <option value="=="${c.op==='=='?' selected':''}>=</option>
        </select>
        <input type="number" step="any" value="${esc(String(c.rhs))}" data-tip="Right-hand side"
               oninput="_asmDoeGenConstraintSet(${ci},'rhs',this.value)"
               style="width:64px;flex:none;padding:3px 5px;border:1px solid var(--border);border-radius:4px;font-size:11.5px" />
        <button type="button" data-tip="Remove this constraint" onclick="_asmDoeGenConstraintRemove(${ci})"
                style="border:none;background:none;color:var(--dk-red-fg, #dc2626);cursor:pointer;font-size:13px;flex:none">✕</button>
      </div>`;
  }).join('');

  return `${header}
    <div style="margin-top:8px">${derivedHtml}${rows}</div>
    <div id="asm-doegen-feasibility">${_asmDoeGenFeasibilityHtml()}</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:2px">
      <button type="button" class="btn btn-secondary btn-sm" onclick="_asmDoeGenConstraintAdd()">+ Add constraint</button>
      <button type="button" class="btn btn-secondary btn-sm" onclick="_asmDoeGenConstraintAddRatio()"
              data-tip="Write a ratio as the two linear rules it needs">+ Add ratio rule</button>
    </div>`;
}

// Renders the feasibility verdict. Ordering is deliberate: an impossible rule is
// named FIRST and by name, because "no feasible region" without the culprit
// leaves the user to bisect their own constraints by hand.
function _asmDoeGenFeasibilityHtml() {
  const rep = _asmDoeFeasibilityReport(_asmDoeGen);
  if (!rep) return '';
  const nameOf = (id) => {
    return _asmDoeEntityName(id);
  };
  const box = (bg, bd, fg, body) =>
    `<div style="margin:6px 0 8px;padding:7px 10px;background:${bg};border:1px solid ${bd};border-radius:10px;font-size:11.5px;color:${fg};line-height:1.5">${body}</div>`;

  if (rep.impossible.length) {
    const nF = (_asmDoeGen.factors || []).filter(f => f.id).length;
    const items = rep.impossible.map(x => {
      const lbl = esc(_asmDoeConstraintShort(x.c, nameOf, nF));
      const reach = `reachable range is ${(+x.lo.toFixed(3))} to ${(+x.hi.toFixed(3))}`;
      const why = x.c.id === '__base_balance__'
        ? ` Even at their lows the factors take ${+x.lo.toFixed(x.c.asWeighed ? 1 : 3)}%${x.c.asWeighed ? ' as weighed at their purity' : ''}, and the base leaves ${+(+x.c.rhs).toFixed(x.c.asWeighed ? 1 : 3)}%. Lower some ranges, vary fewer rows, or remove the base.`
        : '';
      return `<div style="margin-top:3px">• <strong data-tip="${esc(_asmDoeConstraintLabel(x.c, nameOf))}">${lbl}</strong>: ${reach}, so it can never hold.${why}</div>`;
    }).join('');
    return box('var(--dk-red-bg, #fef2f2)', 'var(--dk-red-line, #fecaca)', 'var(--dk-red-fg, #991b1b)',
      `<strong><span class="fl-warn" aria-hidden="true"></span> No recipe can satisfy these rules.</strong>${items}
       ${rep.impossible.every(x => x.c.id === '__base_balance__') ? '' : '<div style="margin-top:4px;color:var(--dk-red-fg, #7f1d1d)">Widen the factor ranges or relax the rule — nothing can be generated as it stands.</div>'}`);
  }

  if (rep.empty) {
    return box('var(--dk-red-bg, #fef2f2)', 'var(--dk-red-line, #fecaca)', 'var(--dk-red-fg, #991b1b)',
      `<strong><span class="fl-warn" aria-hidden="true"></span> No feasible point found in ${rep.samples.toLocaleString()} samples.</strong>
       The rules may still admit a very small region, but it is too small to sample reliably — and too small to design in. Widen a range or relax a rule.`);
  }

  const pct = rep.fraction * 100;
  // Below ~2% of the box, rejection sampling starts costing real time and the
  // design will cluster in a corner, so warn before it becomes a hang.
  const tight = rep.tightest
    ? ` Tightest rule: <strong>${esc(_asmDoeConstraintLabel(rep.tightest.c, nameOf))}</strong> (rejects ${(rep.tightest.rejected * 100).toFixed(0)}% of the box).`
    : '';
  const shown = pct < 0.1 ? '&lt; 0.1' : pct.toFixed(pct < 10 ? 1 : 0);
  if (pct < 2) {
    return box('var(--dk-amber-bg, #fffbeb)', 'var(--dk-amber-line, #fde68a)', 'var(--dk-amber-fg, #78350f)',
      `<strong>Feasible region is about ${shown}% of the factor box</strong> (estimated from ${rep.samples.toLocaleString()} samples).
       That is narrow — runs will cluster near the boundary.${tight}`);
  }
  if (_asmDoeBlockingIssues(_asmDoeGen).length) {
    return box('var(--bg-soft)', 'var(--border)', 'var(--text-muted)',
      `<strong>Rules fit.</strong> About <strong>${shown}%</strong> of the factor box satisfies every rule. The design type still can’t be built.${tight}`);
  }
  return box('var(--dk-green-bg, #f0fdf4)', 'var(--dk-green-line, #bbf7d0)', 'var(--dk-green-fg, #166534)',
    `<strong>Feasible.</strong> About <strong>${shown}%</strong> of the factor box satisfies every rule (estimated from ${rep.samples.toLocaleString()} samples).${tight}`);
}

function _asmDoeGenRefreshFeasibility() {
  _asmDoeInvalidatePreview();   // low/high moved → same reason
  const el = document.getElementById('asm-doegen-feasibility');
  if (el) el.innerHTML = _asmDoeGenFeasibilityHtml();
  _asmDoeGenRefreshSpace();   // the plot draws the same region this text describes
}

// One ratio band, edited in ratio terms. The user never sees the coefficients.
function _asmDoeGenRatioRowHtml(pair, named, nameOf) {
  const gi = esc(pair.lo.ratioGroup);
  const a = _asmDoeRatioNumerator(pair.lo), b = _asmDoeRatioDenominator(pair.lo);
  const lo = _asmDoeRatioBound(pair.lo), hi = _asmDoeRatioBound(pair.hi);
  const sel = (val, which) => `
    <select data-fl-form-dd="asis" onchange="_asmDoeGenRatioSet('${gi}','${which}',this.value)"
            style="width:auto;max-width:150px;flex:none;padding:2px 4px;border:1px solid var(--border);border-radius:4px;font-size:11.5px;background:var(--dk-surface, #fff)">
      ${named.map(f => `<option value="${esc(f.id)}"${f.id===val?' selected':''}>${esc(nameOf(f.id))}</option>`).join('')}
    </select>`;
  const num = (val, which) => `
    <input type="number" step="any" min="0" value="${esc(String(+val.toFixed(6)))}"
           oninput="_asmDoeGenRatioSet('${gi}','${which}',this.value)"
           style="width:56px;flex:none;padding:2px 4px;border:1px solid var(--border);border-radius:4px;font-size:11.5px;background:var(--dk-surface, #fff)" />`;
  const bad = lo > hi;
  return `
    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 8px;background:var(--dk-surface, #fff);border:1px solid ${bad ? '#fecaca' : 'var(--border)'};border-radius:10px;margin-bottom:6px">
      <span style="font-size:10px;font-weight:700;color:var(--dk-violet-fg, #7c3aed);letter-spacing:.04em;white-space:nowrap">RATIO</span>
      ${sel(a, 'a')}
      <span style="color:var(--dk-text-3, #475569);font-weight:700">:</span>
      ${sel(b, 'b')}
      <span style="font-size:11.5px;color:var(--dk-muted, #64748b)">between</span>
      ${num(lo, 'lo')}
      <span style="font-size:11.5px;color:var(--dk-muted, #64748b)">and</span>
      ${num(hi, 'hi')}
      ${bad ? `<span style="font-size:11px;color:var(--dk-red-fg, #b91c1c);font-weight:600">low is above high</span>` : ''}
      <span style="flex:1"></span>
      <button type="button" data-tip="Remove this ratio (both underlying rules)" onclick="_asmDoeGenRatioRemove('${gi}')"
              style="border:none;background:none;color:var(--dk-red-fg, #dc2626);cursor:pointer;font-size:13px;flex:none">✕</button>
    </div>`;
}

function _asmDoeGenRatioSet(groupId, which, val) {
  const pair = _asmDoeRatioPair(_asmDoeGen.constraints, groupId);
  if (!pair) return;
  let a = _asmDoeRatioNumerator(pair.lo), b = _asmDoeRatioDenominator(pair.lo);
  let lo = _asmDoeRatioBound(pair.lo), hi = _asmDoeRatioBound(pair.hi);
  if (which === 'a') a = val;
  else if (which === 'b') b = val;
  else if (which === 'lo') lo = parseFloat(val) || 0;
  else if (which === 'hi') hi = parseFloat(val) || 0;
  _asmDoeRatioWrite(pair, a, b, lo, hi);
  // Changing a FACTOR re-renders (the dropdowns must reflect it); changing a
  // BOUND must not, or the number field loses focus mid-typing.
  if (which === 'a' || which === 'b') _asmDoeGenRefreshConstraints();
  else _asmDoeGenRefreshFeasibility();
  _asmDoeGenRefreshPreview();
}

function _asmDoeGenRatioRemove(groupId) {
  _asmDoeGen.constraints = _asmDoeGen.constraints.filter(c => c.ratioGroup !== groupId);
  _asmDoeGenRefreshConstraints();
  _asmDoeGenRefreshPreview();
}

function _asmDoeGenRefreshConstraints() {
  _asmDoeInvalidatePreview();   // the rules moved → any plotted runs are from a different design
  const el = document.getElementById('asm-doegen-constraints-section');
  if (el) el.innerHTML = _asmDoeGenConstraintsSectionHtml();
  _asmDoeGenRefreshSpace();   // the plot draws the same region this text describes
}

// Two named factors, defaulting to a combined cap — by far the most common rule,
// and a sensible thing to edit into something else.
function _asmDoeGenConstraintAdd() {
  const named = (_asmDoeGen.factors || []).filter(f => f.id);
  if (!named.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.99bd242408", { defaultValue: "Pick a factor first." }) : ('Pick a factor first.'))); return; }
  // One factor → a single-term rule, which is the only way to bound the balance
  // factor in mixture mode (its low/high are auto-computed and disabled).
  const terms = named.length >= 2
    ? [{ id: named[0].id, coef: 1 }, { id: named[1].id, coef: 1 }]
    : [{ id: named[0].id, coef: 1 }];
  _asmDoeGen.constraints.push({
    id: (typeof uid === 'function' ? uid() : 'c' + Date.now()),
    terms, op: '<=', rhs: 100,
  });
  _asmDoeGenRefreshConstraints();
  _asmDoeGenRefreshPreview();
}

// A : B between lo and hi becomes TWO linear rows:
//   A/B ≥ lo  ⇔  A − lo·B ≥ 0
//   A/B ≤ hi  ⇔  A − hi·B ≤ 0
// Written out for the user because `A − 3·B ≤ 0` is not how anyone describes a
// 3:1 ratio, and asking them to derive it is how constraints go unused.
function _asmDoeGenConstraintAddRatio() {
  const named = (_asmDoeGen.factors || []).filter(f => f.id);
  if (named.length < 2) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.21c8ecf3df", { defaultValue: "A ratio needs two factors — add another first." }) : ('A ratio needs two factors — add another first.'))); return; }
  const a = named[0].id, b = named[1].id;
  const grp = (typeof uid === 'function' ? uid() : 'g' + Date.now());
  const mk = (role) => ({ id: (typeof uid === 'function' ? uid() : role + Date.now()),
                          ratioGroup: grp, ratioRole: role, terms: [], op: '>=', rhs: 0 });
  const pair = { lo: mk('lo'), hi: mk('hi') };
  _asmDoeRatioWrite(pair, a, b, 1, 3);      // defaults are visible AS a ratio, so they read as a starting point rather than a puzzle
  _asmDoeGen.constraints.push(pair.lo, pair.hi);
  _asmDoeGenRefreshConstraints();
  _asmDoeGenRefreshPreview();
}

function _asmDoeGenConstraintRemove(ci) {
  _asmDoeGen.constraints.splice(ci, 1);
  _asmDoeGenRefreshConstraints();
  _asmDoeGenRefreshPreview();
}

function _asmDoeGenConstraintSet(ci, key, val) {
  const c = _asmDoeGen.constraints[ci];
  if (!c) return;
  c[key] = (key === 'rhs') ? (parseFloat(val) || 0) : val;
  // No re-render on edit: it would steal focus mid-typing. The preview and the
  // feasibility read-out are the parts that must stay live.
  _asmDoeGenRefreshPreview();
  _asmDoeGenRefreshFeasibility();   // verdict must track the edit; inputs must not re-render (focus)
}

function _asmDoeGenConstraintTerm(ci, ti, key, val) {
  const c = _asmDoeGen.constraints[ci];
  if (!c || !c.terms[ti]) return;
  c.terms[ti][key] = (key === 'coef') ? (parseFloat(val) || 0) : val;
  _asmDoeGenRefreshPreview();
  _asmDoeGenRefreshFeasibility();   // verdict must track the edit; inputs must not re-render (focus)
}

function _asmDoeGenConstraintAddTerm(ci) {
  const c = _asmDoeGen.constraints[ci];
  if (!c) return;
  const named = (_asmDoeGen.factors || []).filter(f => f.id);
  const used = new Set(c.terms.map(t => t.id));
  const next = named.find(f => !used.has(f.id));
  if (!next) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.3a89da3644", { defaultValue: "Every factor is already in this rule — change a coefficient instead." }) : ('Every factor is already in this rule — change a coefficient instead.'))); return; }
  c.terms.push({ id: next.id, coef: 1 });
  _asmDoeGenRefreshConstraints();
  _asmDoeGenRefreshPreview();
}

function _asmDoeGenConstraintRemoveTerm(ci, ti) {
  const c = _asmDoeGen.constraints[ci];
  if (!c) return;
  if (c.terms.length <= 1) { _asmDoeGenConstraintRemove(ci); return; }   // last term → drop the rule
  c.terms.splice(ti, 1);
  _asmDoeGenRefreshConstraints();
  _asmDoeGenRefreshPreview();
}

function _asmDoeGenRefreshMixture() {
  const el = document.getElementById('asm-doegen-mixture-section');
  if (el) el.innerHTML = _asmDoeGenMixtureSectionHtml();
}
function _asmDoeGenRefreshMixSum() {
  const el = document.getElementById('asm-doegen-mixsum');
  if (el) el.innerHTML = _asmDoeGenMixSumHtml();
}

function _asmDoeGenSetMixture(on) {
  _asmDoeGen.mixtureMode = !!on;
  if (!on) _asmDoeGen.balanceFactorId = '';
  // Keep the D-optimal model form in step with mixture mode. Leaving a process
  // model selected under mixture mode is the exact combination that produces a
  // valid-looking design of the wrong thing.
  const _m = _asmDoeGen.doptModel || '';
  if (on && !_asmDoeIsMixtureModel(_m)) {
    _asmDoeGen.doptModel = _m === 'linear' ? 'scheffe-linear' : 'scheffe-quadratic';
  } else if (!on && _asmDoeIsMixtureModel(_m)) {
    _asmDoeGen.doptModel = _m === 'scheffe-linear' ? 'linear' : 'quadratic-int';
  }
  _asmDoeGenRefreshMixture();
  _asmDoeGenRefreshConstraints();   // derived Σ≤100 row appears/disappears with the balance
  _asmDoeGenRefreshFactors();
  // The model swap above is invisible without this: the select keeps rendering
  // the process model list, so ticking mixture mode left the control reading
  // "Quadratic + interactions" while the engine built a Scheffé quadratic —
  // the state guard was right and the screen disagreed with it.
  _asmDoeGenRefreshDescAndParams();
  _asmDoeGenRefreshPreview();
}
function _asmDoeGenSetBalance(factorId) {
  _asmDoeGen.balanceFactorId = factorId;
  _asmDoeGenRefreshMixSum();
  _asmDoeGenRefreshConstraints();   // derived Σ≤100 row appears/disappears with the balance
  _asmDoeGenRefreshFactors();
  _asmDoeGenRefreshPreview();
}

// Every generator number stays in its stated range (build 36c). A number
// field's min/max only bind its arrows: a typed 2^30 went straight into the
// loops (replicates, center points, LHS runs, D-optimal budget) and the tab ran
// out of memory, and a huge simplex degree spun a billion-step loop on every
// keystroke. [min, max, integer?]
const _ASM_DOE_PARAM_RANGE = {
  levels: [2, 10, 1], replicates: [1, 20, 1], centerPoints: [0, 20, 1], nRuns: [2, 200, 1], simplexDegree: [2, 6, 1],
  doptRuns: [2, 200, 1], maxRuns: [0, 200, 1], alpha: [0.5, 3, 0], seed: [0, 2147483647, 1],
};
const _ASM_DOE_PARAM_LABEL = { levels: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.object.76cfa58a1a", { defaultValue: "Levels" }) : ('Levels')), replicates: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.object.459199430e", { defaultValue: "Replicates per point" }) : ('Replicates per point')), centerPoints: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.object.c8bf395a30", { defaultValue: "Center points" }) : ('Center points')), nRuns: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.object.d44efbd5fa", { defaultValue: "Number of runs" }) : ('Number of runs')),
  simplexDegree: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.object.9a1fbb9de0", { defaultValue: "Simplex degree" }) : ('Simplex degree')), doptRuns: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.object.c2762d1ed6", { defaultValue: "Runs" }) : ('Runs')), maxRuns: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.object.f289728e90", { defaultValue: "Cap total runs" }) : ('Cap total runs')), alpha: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.object.152f0b214f", { defaultValue: "Axial α" }) : ('Axial α')), seed: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.object.41d76fff6a", { defaultValue: "Random seed" }) : ('Random seed')) };
// One Generate creates at most this many formulas, whatever the combination
// (12 factors full-factorial × 20 replicates was 81,920 from one click).
const ASM_DOE_MAX_FORMULAS = 1000;
// maxOnly: while typing, only cap the top (typing "150" passes through "1").
function _asmDoeClampParam(key, val, maxOnly) {
  const r = _ASM_DOE_PARAM_RANGE[key];
  if (!r) return val;
  let v = +val;
  if (!Number.isFinite(v)) return maxOnly ? val : r[0];
  if (v > r[1]) v = r[1];
  if (!maxOnly && v < r[0]) v = r[0];
  if (r[2] && !maxOnly) v = Math.round(v);
  return v;
}
function _asmDoeClampParams(A, maxOnly) {
  Object.keys(_ASM_DOE_PARAM_RANGE).forEach(k => {
    if (A[k] == null || A[k] === '') return;
    const v = _asmDoeClampParam(k, A[k], maxOnly);
    if (v !== A[k]) A[k] = v;
  });
}
// On leaving a field: the full range, written back into the field.
function _asmDoeGenCommitNum(key, el) {
  const v = _asmDoeClampParam(key, parseFloat(el.value), false);
  if (el && String(v) !== el.value) el.value = v;
  if (v !== _asmDoeGen[key]) _asmDoeGenSet(key, v);
}
// Runs a design would create before replicates, from its formula (the same
// estimate the preview line shows). k = factors with a valid range.
function _asmDoeLevels(A) { return Math.max(2, Math.min(10, Math.round(+(A && A.levels) || 2))); }
// What a factor's levels come to: "0.5, 1, 1.5, 2, 2.5, 3%", or '' at two (low and high are on the row already).
function _asmDoeLevelsText(A) {
  const L = _asmDoeLevels(A), fs = (A.factors || []).filter(f => f.id && f.low !== '' && f.high !== '' && Number.isFinite(+f.low) && Number.isFinite(+f.high) && +f.low !== +f.high && f.id !== _asmDoeEffectiveBalanceId(A));
  return A.designType !== 'full' || L < 3 ? '' : fs.slice(0, 3).map(f => `${fs.length > 1 ? _asmDoeEntityName(f.id) + ' ' : ''}${_asmDoeLevelVals(f, L).map(v => +v.toFixed(3)).join(', ')}${f.unit && f.unit !== '%' ? ' ' + f.unit : '%'}`).join(' · ') + (fs.length > 3 ? ' · …' : '');
}
function _asmDoeLevelVals(f, L) { return Array.from({ length: L }, (_, i) => +(+f.low + (+f.high - +f.low) * i / (L - 1)).toFixed(6)); }
function _asmDoeEstimateRuns(A, k) {
  switch (A.designType) {
    case 'full': return Math.pow(_asmDoeLevels(A), k);
    case 'ccd':  return Math.pow(2, k) + 2 * k + (+A.centerPoints || 0);
    case 'bbd':  return (k >= 3 && k <= 5) ? 4 * k * (k - 1) / 2 + (+A.centerPoints || 0) : 0;
    case 'lhs':  return +A.nRuns || 0;
    case 'pb':   return [4, 8, 12, 16, 20].find(x => x > k) || 0;
    case 'simplex': {
      const m = Math.max(2, Math.min(6, +A.simplexDegree || 3));
      let num = 1, den = 1;
      for (let i = 1; i <= m; i++) { num *= (k + i - 1); den *= i; }
      return Math.round(num / den);
    }
    case 'dopt': return Math.max(2, +A.doptRuns || 12);
  }
  return 0;
}

function _asmDoeGenParamsHtml() {
  const A = _asmDoeGen;
  // A two-column grid (24g): nowrap labels left, controls right, hints and notes under their
  // control. A flex row of label + control + note squeezed the label to a word per line and the
  // note into a thin column whenever the form was narrow (Jun 2026-10-14).
  const row = (label, input, hint) => `<div class="asm-doegen-plabel">${label}</div><div class="asm-doegen-pctl">${input}${hint ? ` <span class="asm-doegen-phint">${hint}</span>` : ''}</div>`;
  const note = (html, cls) => `<div class="asm-doegen-pnote${cls ? ' ' + cls : ''}">${html}</div>`;
  const tip = (t) => ` <span class="asm-doegen-ptip" data-tip="${esc(t)}" aria-label="${esc(t)}">ⓘ</span>`;
  const numInput = (key, val, attrs = '') =>
    `<input type="number" value="${val}" style="width:64px;text-transform:none;letter-spacing:0" ${attrs} oninput="_asmDoeGenSet('${key}', this.type==='number' ? (parseFloat(this.value) || 0) : this.value, this)" onchange="_asmDoeGenCommitNum('${key}', this)" />`;
  // The short number fields share one row (Jun, 2026-10-22: "can we combine some rows and make it more compressed?"):
  // design-specific ones first (center points, α, runs, seed, degree), then Replicates and the run cap. Dropdowns
  // (Model, Build on, Axial points) keep a row each. Labels are the short ones; the long form is the tooltip.
  const nums = [];
  const num = (label, input, hint, title) => nums.push(`<label class="asm-doegen-pnum"${title ? ` data-tip="${esc(title)}"` : ''}><span class="asm-doegen-plabel">${label}</span>${input}${hint ? `<span class="asm-doegen-phint">${hint}</span>` : ''}</label>`);
  const parts = [];
  if (A.designType === 'full') {
    num('Levels', numInput('levels', _asmDoeLevels(A), 'min="2" max="10" step="1"'), '', 'Even steps from low to high, for each factor. 2 = low and high only');
    parts.push(`<div id="asm-doegen-levels" class="asm-doegen-pnote fl-val">${esc(_asmDoeLevelsText(A))}</div>`);
  }
  if (A.designType === 'ccd') {
    const rotAlpha = A.factors.length ? Math.pow(2, A.factors.length / 4).toFixed(3) : '?';
    num('Center points', numInput('centerPoints', A.centerPoints, 'min="0" max="20" step="1"'));
    num('Axial α', numInput('alpha', A.alpha, 'min="0.5" max="3" step="0.01"'), `1 face-centred · ${rotAlpha} rotatable`);
    parts.push(row('Axial points', `<select data-fl-form-dd="asis" class="asm-toolbar-select asm-doegen-pselect" onchange="_asmDoeGenSet('ccdInscribed', this.value === '1')" data-tip="Outside: axial points beyond low/high (can pass 0 or 100%). Inside: axial points at low/high, corners moved in.">
        <option value="0"${A.ccdInscribed ? '' : ' selected'}>Outside low–high (classic)</option>
        <option value="1"${A.ccdInscribed ? ' selected' : ''}>Inside low–high (inscribed)</option>
      </select>`));
  }
  if (A.designType === 'bbd') {
    num('Center points', numInput('centerPoints', A.centerPoints, 'min="0" max="20" step="1"'));
  }
  if (A.designType === 'lhs') {
    num('Runs', numInput('nRuns', A.nRuns, 'min="2" max="200" step="1"'), '', 'Number of runs');
    num('Seed', numInput('seed',  A.seed,  'min="1" step="1"'), '', 'Random seed: the same seed gives the same runs');
  }
  if (A.designType === 'simplex') {
    num('Degree', numInput('simplexDegree', A.simplexDegree, 'min="2" max="6" step="1"'), 'higher = finer grid', 'Simplex degree: higher = finer grid, more runs');
  }
  if (A.designType === 'dopt') {
    // D-optimal replaces the design-specific knobs with the two questions that
    // actually define it: which model, and how many runs you can afford.
    const k = (A.factors || []).filter(f => f.id).length;
    // What's still NEEDED, not what the model costs in total: with 60 runs
    // already in hand, "min 10" would be false and would push the user to over-buy.
    const _haveRuns = A.doptAugmentFrom ? _asmDoeAugmentRuns(A.doptAugmentFrom).length : 0;
    const minRuns = k ? Math.max(0, _statModelMinRuns(k, A.doptModel) - _haveRuns) : 0;
    // The budget is a FLOOR that lifts, never a value that follows: when the
    // minimum itself moves (model picked, factor added, augment source chosen)
    // and the current budget sits below it, raise it to the minimum and say so.
    // Never lower (a bigger budget was the user's choice), and never touch a
    // number the user typed while the minimum stayed put — that one still gets
    // the grey hint and Generate's refusal, as before. Jun 2026-09-08.
    if (minRuns && minRuns !== A._doptMinSeen && (+A.doptRuns || 0) < minRuns) {
      A._doptRunsRaised = { from: +A.doptRuns || 0, to: minRuns };
      A.doptRuns = minRuns;
      _asmDoeInvalidatePreview();
    }
    A._doptMinSeen = minRuns;
    const opt = (v, label) => `<option value="${v}"${A.doptModel===v?' selected':''}>${label}</option>`;
    // Mixture mode gets the Scheffé forms. Asking a formulator to know that a
    // blend needs a no-intercept polynomial defeats the purpose, so the process
    // models are not offered at all here — they would be the wrong model for a
    // mixture, and offering a wrong option is how it gets picked.
    parts.push(row('Model' + (A.mixtureMode ? tip('Mixture models: no intercept or squares, since parts total 100%') : ''),
      A.mixtureMode
        ? `<select data-fl-form-dd="asis" class="asm-doegen-pselect" onchange="_asmDoeGenSet('doptModel', this.value); _asmDoeGenRefreshDescAndParams();">
             ${opt('scheffe-linear', 'Linear — components only')}
             ${opt('scheffe-quadratic', 'Quadratic — + pair blends')}
             ${opt('scheffe-cubic', 'Special cubic — + triple blends')}
           </select>`
        : `<select data-fl-form-dd="asis" class="asm-doegen-pselect" onchange="_asmDoeGenSet('doptModel', this.value); _asmDoeGenRefreshDescAndParams();">
             ${opt('linear', 'Linear — main effects only')}
             ${opt('quadratic', 'Quadratic — + curvature')}
             ${opt('quadratic-int', 'Full quadratic — + interactions')}
           </select>`));
    num(A.doptAugmentFrom ? 'Runs to add' : 'Runs', numInput('doptRuns', A.doptRuns, 'min="2" max="200" step="1"'), minRuns ? `min ${minRuns}` : '', minRuns ? `At least ${minRuns} runs for this model` : '');
    // Note only while the budget still IS the current minimum — after a switch
    // to a smaller model the number stands but is no longer 'the minimum'.
    if (A._doptRunsRaised && A._doptRunsRaised.to === +A.doptRuns && minRuns === +A.doptRuns) {
      parts.push(`<div id="asm-doegen-runs-raised" class="asm-doegen-pnote is-warn">Raised from ${A._doptRunsRaised.from} to the minimum. Add a few more for a lack-of-fit check.</div>`);
    }
    // Augmentation: extend a design you already ran instead of starting over.
    const srcs = _asmDoeAugmentSources();
    if (srcs.length) {
      const opts2 = srcs.map(x => `<option value="${esc(x.id)}"${A.doptAugmentFrom===x.id?' selected':''}>${esc(x.name)} — ${x.count} existing run${x.count===1?'':'s'}</option>`).join('');
      parts.push(row('Build on' + tip('Extend a design you already ran'),
        `<select data-fl-form-dd="asis" class="asm-doegen-pselect" onchange="_asmDoeGenSet('doptAugmentFrom', this.value); _asmDoeGenRefreshDescAndParams();">
           <option value="">— nothing, a new design —</option>${opts2}
         </select>`));
      if (A.doptAugmentFrom) {
        const n = _asmDoeAugmentRuns(A.doptAugmentFrom).length;
        parts.push(note(`Keeps the <strong>${n} existing run${n===1?'':'s'}</strong> and adds ${Math.max(2, +A.doptRuns || 12)} where your data is weakest.`, 'is-info'));
      }
    }
  }
  // Run budget — cap the number of trials (single digits OK). When the
  // chosen design exceeds it, the preview offers a space-filling LHS at N.
  num('Replicates', numInput('replicates', A.replicates, 'min="1" max="20" step="1"'), '', 'Replicates per point');
  num('Cap', numInput('maxRuns', A.maxRuns, 'min="0" max="200" step="1"'), '0 = none', 'Cap total runs (0 = no cap)');
  parts.push(row('Run order' + tip('Random keeps drift over time from looking like a factor'),
    `<select data-fl-form-dd="asis" id="asm-doegen-runorder" class="asm-doegen-pselect" onchange="_asmDoeGenSet('runOrder', this.value)">
       <option value="random"${_asmDoeRandomOrder(A) ? ' selected' : ''}>Random: make them in number order</option>
       <option value="design"${_asmDoeRandomOrder(A) ? '' : ' selected'}>Sorted by factor</option>
     </select>`));
  // The number row goes first, notes about it (the raised minimum) right under it, then the dropdown rows.
  const raised = parts.findIndex(x => x.includes('id="asm-doegen-runs-raised"'));
  const notes = raised >= 0 ? parts.splice(raised, 1) : [];
  return `<div class="asm-doegen-pnums">${nums.join('')}</div>${notes.join('')}${parts.join('')}`;
}

// Design adequacy: given k factors and n runs, what model can be fit and
// how much error margin remains. An honest stand-in for "probability of
// success" (a true power number needs effect-size + noise assumptions).
// Scheffé models have no intercept and no pure squares, so the process-model
// term counts overstate them: a perfectly estimable mixture design was badged
// "Under-determined", and the copy promised "a full quadratic model" — a form
// that does not exist on the simplex. Same return shape as the process version.
function _asmDoeGenAdequacyMixture(k, n) {
  if (k < 1 || n < 1) return null;
  const pLin  = k;                                   // no intercept
  const pQuad = k + k * (k - 1) / 2;                 // + two-way blending
  const pCub  = pQuad + (k * (k - 1) * (k - 2)) / 6; // + three-way blending
  let fits = null, fitsP = null;
  if (n >= pCub)       { fits = 'a Scheffé special-cubic blend model'; fitsP = pCub; }
  else if (n >= pQuad) { fits = 'a Scheffé quadratic blend model'; fitsP = pQuad; }
  else if (n >= pLin)  { fits = 'a Scheffé linear blend model'; fitsP = pLin; }
  const df = fits ? n - fitsP : null;
  let label, color;
  if (!fits)          { label = 'Under-determined'; color = '#dc2626'; }
  else if (df === 0)  { label = 'Saturated'; color = '#b45309'; }
  else if (df <= 2)   { label = 'Adequate'; color = '#16a34a'; }
  else                { label = 'Strong'; color = '#16a34a'; }
  return { fits, fitsP, df, label, color, pLinear: pLin, pInter: pQuad, pQuad: pCub };
}

// Which adequacy applies to a design: a blend (Scheffé) count for a mixture D-optimal AND for a
// simplex-lattice (24h: the lattice was judged with process terms, so a 6-run degree-2 lattice
// that exactly fits a Scheffé quadratic read "main effects only"). The generator and the AI's
// recommendation card both call this, so they say the same thing.
function _asmDoeDesignAdequacy(cfg, k, n) {
  const mix = cfg.designType === 'simplex' || (cfg.designType === 'dopt' && _asmDoeIsMixtureModel(cfg.doptModel));
  const tiered = mix ? _asmDoeGenAdequacyMixture(k, n) : _asmDoeGenAdequacy(k, n);
  // A D-optimal design is built for ONE model, so judge it against that model: the tiers alone
  // called a 7-run quadratic design (7 terms) "main effects + interactions", which has 7 terms
  // too at k = 3, and the card read "Quadratic … enough for main effects + interactions".
  if (cfg.designType !== 'dopt' || !tiered || typeof _statModelMinRuns !== 'function' || !_ASM_DOE_MODEL_WORDS[cfg.doptModel]) return tiered;
  const p = _statModelMinRuns(k, cfg.doptModel);
  if (n < p) return tiered;   // the generator raises the runs to p; until then the tiers say what fits
  const df = n - p;
  return { ...tiered, fits: _ASM_DOE_MODEL_WORDS[cfg.doptModel], fitsP: p, df,
    label: df === 0 ? 'Saturated' : df <= 2 ? 'Adequate' : 'Strong', color: df === 0 ? '#b45309' : '#16a34a' };
}
function _asmDoeGenAdequacy(k, n) {
  if (k < 1 || n < 1) return null;
  const cInt = k * (k - 1) / 2;          // # of 2-factor interactions
  const pLinear = k + 1;                  // intercept + main effects
  const pInter  = 1 + k + cInt;           // + 2-factor interactions
  const pQuad   = 1 + 2 * k + cInt;       // full quadratic (RSM)
  let fits = null, fitsP = null;
  if (n >= pQuad)       { fits = 'a full quadratic model'; fitsP = pQuad; }
  else if (n >= pInter) { fits = 'main effects + interactions'; fitsP = pInter; }
  else if (n >= pLinear){ fits = 'main effects only'; fitsP = pLinear; }
  const df = fits ? n - fitsP : null;     // residual degrees of freedom
  let label, color;
  if (!fits)          { label = 'Under-determined'; color = '#dc2626'; }
  else if (df === 0)  { label = 'Saturated'; color = '#b45309'; }
  else if (df <= 2)   { label = 'Adequate'; color = '#16a34a'; }
  else                { label = 'Strong'; color = '#16a34a'; }
  return { fits, fitsP, df, label, color, pLinear, pInter, pQuad };
}

// Switch to a space-filling LHS sized to the run budget.
// What "Fit to budget" does for the design in hand (24k). It always switched to a Latin
// hypercube at the whole cap, which was wrong twice over: a blend design (simplex-lattice,
// Scheffé D-optimal) became independent amounts that no longer total 100%, and the cap counts
// every formula, so with 2 replicates the "fitted" design was still twice over it. Now, per
// unique run (cap ÷ replicates):
//   - a blend → a mixture D-optimal with the Scheffé model the runs can fit (Pro), or a coarser
//     lattice that fits, or nothing to offer (Free, smallest lattice still over);
//   - a process D-optimal → the same, with the model stepped down to what the runs fit;
//   - any other design → a Latin hypercube, as before (Mixture mode's balance still closes it).
// PURE apart from reading _asmDoeGen-shaped input. Returns { designType, params, label } or
// { none: true, note }.
function _asmDoeFitBudgetPlan(A) {
  const cap = Math.round(+A.maxRuns || 0);
  const reps = Math.max(1, Math.round(+A.replicates || 1));
  const per = Math.max(1, Math.floor(cap / reps));
  const k = (A.factors || []).filter(f => f && f.id).length;
  const perTxt = reps > 1 ? ` × ${reps}` : '';
  const blend = A.designType === 'simplex' || (A.designType === 'dopt' && _asmDoeIsMixtureModel(A.doptModel));
  if (blend) {
    if (_asmDoeCanDOptimal()) {
      const start = A.designType === 'dopt' ? A.doptModel : 'scheffe-quadratic';
      const ladder = ['scheffe-cubic', 'scheffe-quadratic', 'scheffe-linear'];
      const fit = _asmDoeModelForBudget(k, ladder.slice(Math.max(0, ladder.indexOf(start))), per);
      const n = Math.max(per, fit.p);
      return { designType: 'dopt', params: { doptRuns: n, doptModel: fit.model }, mixture: true,
        label: `mixture D-optimal ${n}${perTxt} runs` };
    }
    let m = Math.min(6, Math.max(2, Math.round(+A.simplexDegree || 3)));
    while (m > 2 && _asmDoeRunCount('simplex', k, { simplexDegree: m }) > per) m--;
    const n = _asmDoeRunCount('simplex', k, { simplexDegree: m });
    if (A.designType === 'simplex' && n <= per && m !== Math.round(+A.simplexDegree || 3))
      return { designType: 'simplex', params: { simplexDegree: m }, label: `simplex-lattice degree ${m}, ${n}${perTxt} runs` };
    return { none: true, note: `The smallest simplex-lattice needs ${n}${perTxt} runs. A mixture D-optimal (Pro) can use exactly ${per}.` };
  }
  if (A.designType === 'dopt' && _asmDoeCanDOptimal()) {
    const ladder = ['quadratic-int', 'quadratic', 'linear'];
    const fit = _asmDoeModelForBudget(k, ladder.slice(Math.max(0, ladder.indexOf(A.doptModel))), per);
    const n = Math.max(per, fit.p);
    return { designType: 'dopt', params: { doptRuns: n, doptModel: fit.model }, label: `D-optimal ${n}${perTxt} runs` };
  }
  return { designType: 'lhs', params: { nRuns: Math.max(2, per) }, label: `Latin Hypercube ${Math.max(2, per)}${perTxt} runs` };
}
function _asmDoeGenFitBudget() {
  const A = _asmDoeGen;
  const plan = _asmDoeFitBudgetPlan(A);
  if (plan.none) return;
  A.designType = plan.designType;
  Object.assign(A, plan.params);
  if (plan.mixture) {
    // A Scheffé model lives on the simplex: the params panel and the generator read Mixture mode
    // (as _asmDoeGenApplyRecommendation does).
    A.mixtureMode = true;
    if (!A.balanceFactorId && A.factors.length) A.balanceFactorId = A.factors[A.factors.length - 1].id || '';
  }
  // The raised-to-minimum note must not fire on a number this button chose.
  A._doptMinSeen = undefined; A._doptRunsRaised = null;
  if (typeof _asmDoeInvalidatePreview === 'function') _asmDoeInvalidatePreview();
  const sel = document.getElementById('asm-doegen-designtype'); // reflect in the dropdown
  if (sel) sel.value = plan.designType;
  _asmDoeGenRefreshDescAndParams();
  _asmDoeGenRefreshPreview();
}

function _asmDoeGenDescText() {
  const A = _asmDoeGen;
  // Factors actually picked: an empty "+ Add factor" row isn't one (it read "2^1 = 2 runs").
  const k = _asmDoeRunFactorCount(A, A.factors.filter(f => f.id));
  // One line on what the type does (with its run count), then one on when to use it.
  // The "Best for" / "Trade-off" lines fold away with Less.
  const useWhen = (txt) => `<div style="margin-top:5px;color:var(--dk-muted, #64748b)"><strong style="color:var(--dk-text-3, #475569)">Best for:</strong> ${txt}</div>`;
  switch (A.designType) {
    case 'full':
      if (_asmDoeLevels(A) > 2) return `<strong>Full factorial</strong>: every combination of ${_asmDoeLevels(A)} levels, <strong>${k ? `${_asmDoeLevels(A)}^${k} = ${Math.pow(_asmDoeLevels(A), k)} runs` : `${_asmDoeLevels(A)}^k runs`}</strong>. Shows curves, and where one ingredient stops working.`
        + useWhen('one or two factors, such as a use-level ladder.');
      return `<strong>Full factorial</strong>: every low/high combination, <strong>${k ? `2^${k} = ${Math.pow(2,k)} runs` : '2^k runs'}</strong>. Shows every interaction; doubles with each factor.${k === 1 ? ' Raise Levels in step 3 for more steps between.' : ''}`
        + useWhen('up to about 4 factors, when interactions matter.');
    case 'ccd':
      return `<strong>Central Composite</strong>: the factorial plus axial (±α) and center points${k ? `, <strong>${Math.pow(2,k) + 2*k + A.centerPoints} runs</strong>` : ''}. Adds the curvature a quadratic needs.`
        + useWhen('optimizing 2–4 factors when the best result is somewhere in the middle.');
    case 'bbd':
      if (k < 3 || k > 5) return `<strong>Box-Behnken</strong> needs 3–5 factors (you have ${k}).`
        + useWhen('a quadratic on 3–5 factors when all-high or all-low corners are unsafe or impossible.');
      return `<strong>Box-Behnken</strong>: pairs of factors at their edges, the rest at the middle, plus center points, <strong>${4*k*(k-1)/2 + A.centerPoints} runs</strong>. A quadratic without the extreme corners.`
        + useWhen('a quadratic on 3–5 factors when all-high or all-low corners are unsafe or impossible.');
    case 'lhs':
      return `<strong>Latin Hypercube</strong>: <strong>${A.nRuns} runs</strong> spread evenly over the ranges. You choose the count.`
        + useWhen('many factors, an unknown response, or a fixed run budget.');
    case 'pb': {
      const N = [4, 8, 12, 16, 20].find(x => x > k);
      if (!N) return `<strong>Plackett-Burman</strong> supports up to 19 factors (you have ${k}).`;
      return `<strong>Plackett-Burman</strong>: <strong>${N} runs</strong> at low/high, each factor balanced. Finds main effects; interactions are mixed together.`
        + useWhen('screening 4–19 factors to see which matter, before a CCD or Box-Behnken on the ones that do.');
    }
    case 'simplex': {
      const m = Math.max(2, +A.simplexDegree || 3);
      let num = 1, den = 1;
      for (let i = 1; i <= m; i++) { num *= (k + i - 1); den *= i; }
      const n = Math.round(num / den);
      return `<strong>Simplex-Lattice</strong> (degree ${m}): blends on an even grid${k ? `, <strong>${n} runs</strong>` : ''}, each totalling 100% above your lows.`
        + useWhen('recipes where every component competes for the 100%. A higher degree gives a finer grid and more runs.');
    }
    case 'dopt': {
      const named = A.factors.filter(f => f.id).length;
      const nR = Math.max(2, +A.doptRuns || 12);
      const p = named ? _statModelMinRuns(named, A.doptModel) : 0;
      const nCons = _asmDoeEffectiveConstraints(A).filter(c => (c.terms || []).length).length;
      return `<strong>D-optimal</strong>: <strong>${nR} runs</strong> picked to estimate a <strong>${_asmDoeModelLabel(A.doptModel)}</strong> model (${p} term${p===1?'':'s'}) as well as possible. `
        + (nCons
            ? `It places them <strong>inside</strong> your ${nCons} rule${nCons===1?'':'s'}, so none are thrown away.`
            : `Strongest with <strong>constraints</strong>: designs inside irregular regions too.`)
        + `<div style="margin-top:5px;color:var(--dk-muted, #64748b)"><strong style="color:var(--dk-text-3, #475569)">Trade-off:</strong> the runs aren't orthogonal, so effects are slightly correlated. Check the D-efficiency after generating.</div>`
        + (A.mixtureMode ? _asmDoeMixtureNoteHtml(A.doptModel) : '')
        + useWhen('constraints, a fixed run budget, or where the classic designs would land on runs you can\'t make.');
    }
  }
  return '';
}

// Explains what mixture mode does to a D-optimal design. Since Scheffé shipped
// the normal case is correct and this simply says so; the second branch remains
// for a process model surviving with mixture mode on, which is modelled WRONGLY
// in a way nothing in the output would otherwise reveal. In a mixture the components sum
// to a constant, so they are linearly dependent by construction and an ordinary
// polynomial with an intercept is singular. The balance substitution hides that
// by fitting a process-variable model over the remaining free factors — a valid
// model of a different thing. Saying so is not optional: an unflagged wrong model
// is worse than a missing feature, because the numbers still look reasonable.
function _asmDoeMixtureNoteHtml(model) {
  if (_asmDoeIsMixtureModel(model)) {
    return `<div style="margin-top:6px;padding:6px 9px;background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);border-radius:10px;color:var(--dk-green-fg, #166534)">
        <strong>Mixture mode is on:</strong> runs are blends that total 100%, fitted with a <strong>${esc(_asmDoeModelLabel(model))}</strong> model (no intercept or squared terms).
      </div>`;
  }
  // Reachable only if a process model somehow survives with mixture mode on —
  // the picker forces a Scheffé form. Kept because an unflagged wrong model is
  // worse than a missing feature: the numbers still look reasonable.
  return `<div style="margin-top:6px;padding:6px 9px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:10px;color:var(--dk-amber-fg, #78350f)">
      <strong>Mixture mode is on, but the selected model is a process-variable model.</strong> It will fit the free factors with the balance substituted out, not the blend as a whole. Pick one of the Scheffé models above for a true mixture design.
    </div>`;
}

function _asmDoeGenPreviewText() {
  const A = _asmDoeGen;
  _asmDoeClampParams(A, true);   // an AI fill or old state can't carry 2^30 in (36c)
  const valid = A.factors.filter(f => f.id && Number.isFinite(parseFloat(f.low)) && Number.isFinite(parseFloat(f.high)));
  if (!valid.length && !_asmDoeFollowAlone(A)) return 'Pick at least one factor + low/high values to preview.';
  if (_asmDoeBlockingIssues(A).length) return '<strong>Can’t be built yet.</strong> Fix the red note above, or pick another design type.';
  const k = _asmDoeRunFactorCount(A, valid);
  let n = 0;
  if (!valid.length) n = 1;   // the index alone
  else switch (A.designType) {
    case 'full': n = Math.pow(_asmDoeLevels(A), k); break;
    case 'ccd':  n = Math.pow(2, k) + 2 * k + A.centerPoints; break;
    case 'bbd':  n = (k >= 3 && k <= 5) ? 4 * k * (k - 1) / 2 + A.centerPoints : 0; break;
    case 'lhs':  n = A.nRuns; break;
    case 'pb': {
      const N = [4, 8, 12, 16, 20].find(x => x > k);
      n = N || 0;
      break;
    }
    case 'simplex': {
      // (k + m - 1 choose m)
      const m = Math.max(2, Math.min(6, +A.simplexDegree || 3));
      let num = 1, den = 1;
      for (let i = 1; i <= m; i++) { num *= (k + i - 1); den *= i; }
      n = Math.round(num / den);
      break;
    }
    // D-optimal's run count is CHOSEN, not derived from k — without this it fell
    // through with n = 0 and reported "needs more factors", which is both wrong
    // and unactionable for this type.
    case 'dopt': n = Math.max(2, +A.doptRuns || 12); break;
  }
  if (!n) return A.designType === 'bbd' ? `<strong>Box-Behnken needs 3-5 factors</strong> (currently ${k}).` : A.designType === 'pb' ? `<strong>Plackett-Burman supports k ≤ 19</strong> (currently ${k}).` : `<strong>Design needs more factors</strong> (currently ${k}).`;
  // Once a preview exists, its run count is the TRUTH — it is what Generate will
  // create (same generator, replicates already expanded into it, infeasible rows
  // already dropped). The switch-block above is only an a-priori ESTIMATE from the
  // design formula, and on a constrained or mixture design it can overshoot what
  // actually survives: that is the "preview says 3, bottom says 12" mismatch. So
  // defer to the previewed count whenever one is present.
  const previewed = (A._lastPreview && Number.isFinite(A._lastPreview.n)) ? A._lastPreview.n : null;
  const _swN = _asmDoeSwapCount(A), _foN = _asmDoeFollowCount(A);
  const total = previewed != null ? previewed : n * A.replicates * _swN * _foN;
  const _augN = (A.designType === 'dopt' && A.doptAugmentFrom) ? _asmDoeAugmentRuns(A.doptAugmentFrom).length : 0;
  const dropNote = (previewed != null && A._lastPreview.dropped)
    ? ` <span style="font-weight:400;color:var(--dk-amber-fg, #b45309)">(${A._lastPreview.dropped} infeasible dropped from the ${n * A.replicates}-run estimate)</span>` : '';
  // Rules in play and no preview yet: the count above is the design's own, BEFORE any run is dropped for
  // breaking a rule. It read "Will create 9 formulas · Strong" beside a rule that drops two (dogfood 25 Dec).
  const _rulesUnseen = previewed == null && (A.constraints || []).length > 0;
  let html = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.aed7f994ee", { defaultValue: "<strong>Will create {{p0}}{{p1}} formulas</strong>{{p2}}{{p3}}{{p4}}{{p5}}{{p6}}, named \"{{p7}}\", \"{{p8}}\", …", p0: _rulesUnseen ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.9cf612284f", { defaultValue: "up to" }) : ('up to ')) : '', p1: total, p2: _augN ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.98c523945a", { defaultValue: "<span style=\"font-weight:400\">(added to {{p0}} existing run{{p1}}, which are not recreated)</span>", p0: _augN, p1: _augN===1?'':'s' }) : (` <span style="font-weight:400">(added to ${_augN} existing run${_augN===1?'':'s'}, which are not recreated)</span>`)) : '', p3: previewed == null && A.replicates > 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.df83e4fbe4", { defaultValue: "({{p0}} unique × {{p1}} replicates)", p0: n, p1: A.replicates }) : (` (${n} unique × ${A.replicates} replicates)`)) : '', p4: _swN > 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.7caf7ce0e2", { defaultValue: "<span style=\"font-weight:400\">(each run with {{p0}} {{p1}})</span>", p0: _swN, p1: esc(_asmDoeSwapNoun(A)) }) : (` <span style="font-weight:400">(each run with ${_swN} ${esc(_asmDoeSwapNoun(A))})</span>`)) : '', p5: _foN > 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.b88daa08e7", { defaultValue: "<span style=\"font-weight:400\">({{p0}} at {{p1}}{{p2}} levels of {{p3}})</span>", p0: valid.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.f1d0cf1836", { defaultValue: "each run" }) : ('each run')) : 'one', p1: valid.length ? '' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.f772493f52", { defaultValue: "each of" }) : ('each of ')), p2: _foN, p3: esc(_asmDoeBaseInfo(A).follow.pair.label) }) : (` <span style="font-weight:400">(${valid.length ? 'each run' : 'one'} at ${valid.length ? '' : 'each of '}${_foN} levels of ${esc(_asmDoeBaseInfo(A).follow.pair.label)})</span>`)) : '', p6: dropNote, p7: esc(_asmDoeRunName(A.namePrefix, _asmDoeNameStart(A.namePrefix), 0, total)), p8: esc(_asmDoeRunName(A.namePrefix, _asmDoeNameStart(A.namePrefix), 1, total)) }) : (`<strong>Will create ${_rulesUnseen ? 'up to ' : ''}${total} formulas</strong>${_augN ? ` <span style="font-weight:400">(added to ${_augN} existing run${_augN===1?'':'s'}, which are not recreated)</span>` : ''}${previewed == null && A.replicates > 1 ? ` (${n} unique × ${A.replicates} replicates)` : ''}${_swN > 1 ? ` <span style="font-weight:400">(each run with ${_swN} ${esc(_asmDoeSwapNoun(A))})</span>` : ''}${_foN > 1 ? ` <span style="font-weight:400">(${valid.length ? 'each run' : 'one'} at ${valid.length ? '' : 'each of '}${_foN} levels of ${esc(_asmDoeBaseInfo(A).follow.pair.label)})</span>` : ''}${dropNote}, named "${esc(_asmDoeRunName(A.namePrefix, _asmDoeNameStart(A.namePrefix), 0, total))}", "${esc(_asmDoeRunName(A.namePrefix, _asmDoeNameStart(A.namePrefix), 1, total))}", …`));

  if (_rulesUnseen) {
    html += (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.0f362d1c1d", { defaultValue: "<div style=\"margin-top:6px;font-size:11.5px;color:var(--dk-text-3, #475569)\">Your {{p0}} been applied to this count yet <button type=\"button\" class=\"btn btn-secondary btn-sm\" style=\"margin-left:6px\" onclick=\"_asmDoeGenPreviewRuns()\">Preview runs</button></div>", p0: (A.constraints || []).length === 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.83b45334da", { defaultValue: "rule hasn’t" }) : ('rule hasn\u2019t')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.1231443105", { defaultValue: "rules haven’t" }) : ('rules haven\u2019t')) }) : (`<div style="margin-top:6px;font-size:11.5px;color:var(--dk-text-3, #475569)">Your ${(A.constraints || []).length === 1 ? 'rule hasn\u2019t' : 'rules haven\u2019t'} been applied to this count yet
      <button type="button" class="btn btn-secondary btn-sm" style="margin-left:6px" onclick="_asmDoeGenPreviewRuns()">Preview runs</button></div>`));
  }

  // Run-budget cap: if the chosen design overruns the cap, offer the fit that suits it (24k).
  const cap = Math.round(+A.maxRuns || 0);
  if (cap > 0 && total > cap) {
    const plan = _asmDoeFitBudgetPlan(A);
    html += (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.016677767a", { defaultValue: "<div style=\"margin-top:8px;padding:7px 10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:10px;color:var(--dk-amber-fg, #78350f)\"> ⚠ Over your <strong>{{p0}}-run</strong> budget. {{p1}}</div>", p0: cap, p1: plan.none ? esc(plan.note) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.f3aaedaf7e", { defaultValue: "<button type=\"button\" class=\"btn btn-secondary btn-sm\" style=\"margin-left:4px\" onclick=\"_asmDoeGenFitBudget()\">Fit to budget · {{p0}}</button>", p0: esc(plan.label) }) : (`<button type="button" class="btn btn-secondary btn-sm" style="margin-left:4px" onclick="_asmDoeGenFitBudget()">Fit to budget · ${esc(plan.label)}</button>`)) }) : (`<div style="margin-top:8px;padding:7px 10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:10px;color:var(--dk-amber-fg, #78350f)">
      ⚠ Over your <strong>${cap}-run</strong> budget. ${plan.none ? esc(plan.note) : `<button type="button" class="btn btn-secondary btn-sm" style="margin-left:4px" onclick="_asmDoeGenFitBudget()">Fit to budget · ${esc(plan.label)}</button>`}</div>`));
  }

  // Design adequacy — what model the UNIQUE-run count can support. Must use the
  // count that will actually EXIST: after a preview drops infeasible rows, the
  // theoretical n overstates it, and claiming "16 runs -> full quadratic (15
  // terms)" while only 8 survive is not just inconsistent with the headline above,
  // it is false — 8 runs cannot fit a 15-term model. Replicates give error df, not
  // model rank, so the unique count is total / replicates.
  // Runs repeated at each index level or ingredient choice add nothing to what the factors' own model can fit.
  const nUnique = previewed != null ? Math.round(previewed / Math.max(1, A.replicates) / (_swN * _foN)) : n;
  const adq = valid.length ? _asmDoeDesignAdequacy(A, k, nUnique) : null;
  if (adq) {
    // Short (Jun, 22 Oct: "this part too"): the model's name without its bracket, and the spare runs; the terms
    // and what spare runs are for go in the tooltip.
    const model = String(adq.fits || '').replace(/^an?\s+/, '').replace(/\s*\([^)]*\)\s*$/, '').replace(/\s+model$/, '');
    const detail = adq.fits
      ? `<span data-tip="${esc(`${adq.fitsP} model terms; ${adq.df} spare run${adq.df === 1 ? '' : 's'} for error`)}">fits <strong>${esc(model)}</strong>, <strong>${adq.df}</strong> spare</span>`
      : `<strong>too few</strong>: main effects need ${adq.pLinear}`;
    // The count-adequacy badge assumes an ORTHOGONAL design. That assumption
    // holds for an intact structured design (factorial / CCD / BBD / PB), and it
    // is exactly what breaks when a constraint drops points: the survivors can
    // still satisfy n >= p while being correlated, aliased, or rank-deficient. A
    // clean green "Adequate" then overstates confidence. So when runs were
    // dropped from a structured design, recolour the badge to caution and say
    // why — and point at D-optimal, which is the design that fills a constrained
    // region properly (LHS is space-filling, so dropping only thins coverage;
    // D-optimal already reports its own D-efficiency, so neither needs this).
    const droppedRuns = previewed != null ? (A._lastPreview.dropped || 0) : 0;
    const structured = A.designType === 'full' || A.designType === 'ccd' || A.designType === 'bbd' || A.designType === 'pb';
    const holed = droppedRuns > 0 && structured;
    const badgeColor = holed ? '#b45309' : _rulesUnseen ? '#b45309' : adq.color;
    const badgeLabel = holed ? 'Unbalanced' : _rulesUnseen ? 'Before rules' : adq.label;
    const tail = holed
      ? `<div style="margin-top:5px;color:var(--dk-amber-fg, #78350f);line-height:1.5">⚠ ${droppedRuns} run${droppedRuns === 1 ? '' : 's'} fell outside your rules and ${droppedRuns === 1 ? 'was' : 'were'} dropped, so this is no longer a balanced ${esc(_asmDoeLabel(A.designType))} — its clean, uncorrelated estimates came from the <em>complete</em> set of points, and the run count alone no longer guarantees them. To design properly inside your rules, <button type="button" class="btn btn-secondary btn-sm" style="margin-left:2px" onclick="_asmDoeGenSetType('dopt')">switch to D-optimal${typeof hasFeature === 'function' && !hasFeature('doe.generator.advanced') ? ' <span class="fl-pro" aria-hidden="true"></span>' : ''}</button>, which places its runs in the region and reports a D-efficiency you can trust.</div>`
      : '';
    // The caveat lives on the badge's tooltip, not as a second sentence in the box.
    const badgeTip = holed ? '' : _rulesUnseen ? ' data-tip="Judged on the run count before your rules drop anything. Preview to see what survives."' : ' data-tip="Judged on run count only; effect size and noise are unknown"';
    html += (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.0b02edb8af", { defaultValue: "<div style=\"margin-top:8px;font-size:11.5px;color:var(--dk-text-3, #475569)\"> <span{{p0}} style=\"display:inline-block;font-weight:700;color:{{p1}};background:var(--dk-surface, #fff);border:1px solid {{p2}}55;border-radius:999px;padding:1px 9px;margin-right:6px;cursor:help\">{{p3}}</span> {{p4}} run{{p5}}{{p6}} · {{p7}} factor{{p8}} <span class=\"fl-ar fl-ar-e\"></span> {{p9}} {{p10}} </div>", p0: badgeTip, p1: badgeColor, p2: badgeColor, p3: badgeLabel, p4: nUnique, p5: nUnique === 1 ? '' : 's', p6: _foN > 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.af916572e1", { defaultValue: "at each level" }) : (' at each level')) : '', p7: k, p8: k === 1 ? '' : 's', p9: detail, p10: tail }) : (`<div style="margin-top:8px;font-size:11.5px;color:var(--dk-text-3, #475569)">
      <span${badgeTip} style="display:inline-block;font-weight:700;color:${badgeColor};background:var(--dk-surface, #fff);border:1px solid ${badgeColor}55;border-radius:999px;padding:1px 9px;margin-right:6px;cursor:help">${badgeLabel}</span>
      ${nUnique} run${nUnique === 1 ? '' : 's'}${_foN > 1 ? ' at each level' : ''} · ${k} factor${k === 1 ? '' : 's'} <span class="fl-ar fl-ar-e"></span> ${detail}
      ${tail}
    </div>`));
  }
  return html;
}

// Render the Project field — flips between a dropdown ("pick or
// + Create new project…") and a small inline quick-add form (name +
// optional lead). Stays INSIDE the DOE modal so the user never loses
// their experiment-design context — no modal-on-modal.
function _asmDoeGenProjectFieldHtml() {
  const A = _asmDoeGen;
  if (A._quickAddProject) {
    return `
      <label><span style="font-weight:700">New project</span> <span style="font-weight:400;color:var(--dk-muted, #64748b)">(quick add)</span></label>
      <input type="text" id="asm-doegen-newproj-name" placeholder="Project name (required)" style="width:100%;margin-bottom:6px" onkeydown="if(event.key==='Enter'){event.preventDefault();_asmDoeGenQuickCreateProject();}else if(event.key==='Escape'){event.preventDefault();_asmDoeGenQuickCancelProject();}" />
      <input type="text" id="asm-doegen-newproj-lead" data-fl-person="projects.lead" placeholder="Lead (optional)" style="width:100%;margin-bottom:6px" onkeydown="if(event.key==='Enter'){event.preventDefault();_asmDoeGenQuickCreateProject();}else if(event.key==='Escape'){event.preventDefault();_asmDoeGenQuickCancelProject();}" />
      <div style="display:flex;gap:6px">
        <button type="button" class="btn btn-primary btn-sm" onclick="_asmDoeGenQuickCreateProject()" style="flex:1">＋ Create &amp; select</button>
        <button type="button" class="btn btn-secondary btn-sm" onclick="_asmDoeGenQuickCancelProject()">Cancel</button>
      </div>
      <div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:4px">You can flesh out status, customer, custom fields, etc. later from the Projects view.</div>
    `;
  }
  return `
    <label>Project (optional)</label>
    <select data-fl-form-dd="asis" onchange="_asmDoeGenProjectPick(this.value)" class="asm-toolbar-select" style="width:100%">
      <option value="">— None —</option>
      ${flSortByLabel(db.projects || [], 'name').map(p => `<option value="${esc(p.id)}"${A.projectId===p.id?' selected':''}>${esc(flProjOptionLabel(p))}</option>`).join('')}
      <option value="__new__" style="color:var(--dk-blue-fg, #2563eb);font-weight:600">＋ Create new project…</option>
    </select>
  `;
}

function _asmDoeGenRefreshProjectField() {
  const el = document.getElementById('asm-doegen-project-field');
  if (el) el.innerHTML = _asmDoeGenProjectFieldHtml();
}

// Dropdown change handler. "__new__" sentinel flips the field into
// quick-add mode in place — no second modal, no navigation away.
function _asmDoeGenProjectPick(val) {
  if (val === '__new__') {
    _asmDoeGen._quickAddProject = true;
    _asmDoeGenRefreshProjectField();
    // Focus the name input so the user can just start typing
    setTimeout(() => document.getElementById('asm-doegen-newproj-name')?.focus(), 0);
    return;
  }
  _asmDoeGenSet('projectId', val);
}

// Create a minimal project from the inline form (just name + optional
// lead, status defaults to Active). The rest of the project fields
// can be filled in later from the Projects view. Selects the new
// project in the dropdown immediately.
function _asmDoeGenQuickCreateProject() {
  const name = (document.getElementById('asm-doegen-newproj-name')?.value || '').trim();
  if (!name) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.773ab0d284", { defaultValue: "Project name is required." }) : ('Project name is required.')));
    document.getElementById('asm-doegen-newproj-name')?.focus();
    return;
  }
  if (typeof createProject !== 'function') {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.33dac2c39e", { defaultValue: "Project creation is unavailable." }) : ('Project creation is unavailable.')));
    return;
  }
  const lead = (document.getElementById('asm-doegen-newproj-lead')?.value || '').trim();
  const proj = createProject({ name, lead, status: 'Active' });
  _asmDoeGen.projectId = proj.id;
  _asmDoeGen._quickAddProject = false;
  _asmDoeGenRefreshProjectField();
}

function _asmDoeGenQuickCancelProject() {
  _asmDoeGen._quickAddProject = false;
  _asmDoeGenRefreshProjectField();
}

// Parameters measured on test reports that the Test Methods library doesn't
// hold (matched by name, any case): [{ value: 'm:<name>|<unit>', label }].
function _asmDoeGenMeasuredParams(live) {
  const lib = new Set((live || []).map(p => (p.name || '').trim().toLowerCase()));
  const seen = new Map();
  (db.testResults || []).forEach(t => (t.measurements || []).forEach(m => {
    const name = String(m.parameter || '').trim();
    if (!name || lib.has(name.toLowerCase())) return;
    const unit = String(m.unit || '').trim();
    const k = name.toLowerCase() + '|' + unit;
    if (!seen.has(k)) seen.set(k, { value: `m:${name}|${unit}`, label: name + (unit ? ` (${unit})` : '') });
  }));
  return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label));
}

// ---- State mutators (called from modal inputs) ----
function _asmDoeGenSetResponse(val) {
  _asmDoeGen.responseId = val;
  if (val && val.startsWith('m:')) {
    const [name, unit] = val.slice(2).split('|');
    _asmDoeGen.responseText = name + (unit ? ` (${unit})` : '');
  } else if (val && val !== '__other__') {
    const p = (db.parameters || []).find(x => x.id === val);
    _asmDoeGen.responseText = p ? (p.name + (p.defaultUnit ? ` (${p.defaultUnit})` : '')) : '';
  } else if (val !== '__other__') {
    _asmDoeGen.responseText = '';
  }
  const otherDiv = document.getElementById('asm-doegen-response-other');
  if (otherDiv) otherDiv.style.display = val === '__other__' ? 'block' : 'none';
  if (val === '__other__') requestAnimationFrame(() => document.getElementById('asm-doegen-response-text')?.focus());
  _asmDoeGenRefreshResponseEcho();
}

// Keep the "✓ Optimizing: …" confirmation in step with the picker without a full
// re-render (which would blur the free-text field mid-typing).
function _asmDoeGenRefreshResponseEcho() {
  const el = document.getElementById('asm-doegen-response-echo');
  if (!el) return;
  const t = _asmDoeGen.responseText || '';
  el.innerHTML = t ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.html.template.96581c0fdf", { defaultValue: "✓ Optimizing: <strong>{{p0}}</strong>", p0: esc(t) }) : (`✓ Optimizing: <strong>${esc(t)}</strong>`)) : '';
}
function _asmDoeGenSet(key, val, el) {
  // Past the top of its range: snap the field back and say so (36c).
  if (_ASM_DOE_PARAM_RANGE[key]) {
    const capped = _asmDoeClampParam(key, val, true);
    if (capped !== val) {
      val = capped;
      if (el) el.value = capped;
      if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.be0802bceb", { defaultValue: "{{p0}} goes up to {{p1}}.", p0: _ASM_DOE_PARAM_LABEL[key] || key, p1: _ASM_DOE_PARAM_RANGE[key][1] }) : (`${_ASM_DOE_PARAM_LABEL[key] || key} goes up to ${_ASM_DOE_PARAM_RANGE[key][1]}.`)));
    }
  }
  if (key === 'responseText') requestAnimationFrame(_asmDoeGenRefreshResponseEcho);
  if (key === 'doptRuns') {
    // The user is now in charge of the number: drop the "raised to…" note.
    _asmDoeGen._doptRunsRaised = null;
    const note = document.getElementById('asm-doegen-runs-raised');
    if (note) note.remove();
  }
  // Params that change the DESIGN (not just labelling) invalidate the preview.
  if (['levels', 'doptRuns', 'doptModel', 'doptAugmentFrom', 'replicates', 'nRuns', 'seed',
       'simplexDegree', 'alpha', 'centerPoints', 'maxRuns', 'ccdInscribed', 'runOrder'].indexOf(key) >= 0) {
    _asmDoeInvalidatePreview();
  }
  _asmDoeGen[key] = val;
  if (key === 'designType') return; // handled separately
  if (key === 'levels') { const d = document.getElementById('asm-doegen-desctext'); if (d) d.innerHTML = _asmDoeGenDescText(); }
  _asmDoeGenRefreshPreview();
  // The design checks above the plot depend on these (CCD axial points).
  if (key === 'alpha' || key === 'ccdInscribed' || key === 'doptModel') { try { _asmDoeGenRefreshSpace(); } catch (_) {} }
}
function _asmDoeGenSetType(type) {
  _asmDoeInvalidatePreview();
  // Pro gate — only full-factorial is Free. Bounce locked types to the upsell
  // and keep the current selection (the disabled <option>s normally prevent
  // this, but guard anyway for keyboard / programmatic paths).
  if (type !== 'full' && !hasFeature('doe.generator.advanced')) {
    proUpsell('doe.generator.advanced');
    const sel = document.getElementById('asm-doegen-designtype');
    if (sel) sel.value = _asmDoeGen.designType || 'full';
    return;
  }
  const prev = _asmDoeGen.designType;
  _asmDoeGen._previewCleared = !!prev && prev !== type;
  _asmDoeGen.designType = type;
  // Reconcile mixture state with the new type, or the switch strands the user.
  //
  // Simplex-Lattice IS a mixture and refuses the balance-factor feature — and
  // since v1.15.61 hides that checkbox for it, arriving here with mixtureMode
  // already on left NO WAY to turn it off: Generate refused, and the control to
  // satisfy it was not on screen. Clear it on the way in.
  if (type === 'simplex' && _asmDoeGen.mixtureMode) {
    _asmDoeGen.mixtureMode = false;
    _asmDoeGen.balanceFactorId = '';
    toastOrLogDoe((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.aac7cfcd2d", { defaultValue: "Simplex-Lattice is already a mixture design — balance-factor mixture mode switched off." }) : ('Simplex-Lattice is already a mixture design — balance-factor mixture mode switched off.')));
  }
  // Coming BACK to a classical type from a Scheffé D-optimal leaves a mixture
  // model selected that the classical generators cannot use. Restore a process
  // model so step 3 reads sensibly instead of showing a Scheffé form that will
  // never be applied.
  if (type !== 'dopt' && prev === 'dopt' && _asmDoeIsMixtureModel(_asmDoeGen.doptModel)) {
    _asmDoeGen.doptModel = 'quadratic-int';
  }
  // ...and the symmetric case, which was missing. _asmDoeGenSetMixture forces a
  // Scheffé model when mixture mode goes ON, but nothing re-applied that when
  // D-optimal was RE-ENTERED with mixture mode already on — so the round trip
  // dopt → classical (restores quadratic-int, just above) → dopt left a PROCESS
  // model on a mixture design. Worse than silent: step 3 renders a Scheffé-only
  // <select>, whose value is absent from the list, so the browser displays the
  // first option ("Scheffé linear") while the state says quadratic-int. The
  // warning underneath correctly reports the state, contradicting the control
  // right above it — and picking the model the warning names fires no change
  // event, because the control already appears to show it.
  if (type === 'dopt' && _asmDoeGen.mixtureMode && !_asmDoeIsMixtureModel(_asmDoeGen.doptModel)) {
    _asmDoeGen.doptModel = _asmDoeGen.doptModel === 'linear' ? 'scheffe-linear' : 'scheffe-quadratic';
  }
  _asmDoeGenRefreshMixture();
  _asmDoeGenRefreshFactors();
  _asmDoeGenRefreshDescAndParams();
  _asmDoeGenRefreshConstraints();
  _asmDoeGenRefreshPreview();
  try { _asmDoeGenRefreshSpace(); } catch (_) {}   // design checks depend on the type
}
// Small helper so the generator can narrate a state change without depending on
// toast() being present (it is, in the app; not in the unit realm).
function toastOrLogDoe(msg) {
  try { if (typeof toast === 'function') { toast(msg); return; } } catch (_) {}
  try { console.log('[DOE] ' + msg); } catch (_) {}
}
function _asmDoeGenFactor(i, key, val) {
  if (!_asmDoeGen.factors[i]) return;
  _asmDoeGen.factors[i][key] = (key === 'low' || key === 'high') ? parseFloat(val) : val;
  // Picking an ingredient: auto-suggest low/high from observed usage,
  // but only if the user hasn't already typed custom bounds. Treat
  // (0, 100) as the "untouched defaults" sentinel.
  if (key === 'id' && val) {
    const f = _asmDoeGen.factors[i];
    const isDefault = (f.low === 0 || f.low == null) && (f.high === 100 || f.high == null);
    if (isDefault) {
      // Its amount in the base halved to doubled, else its observed range, else 0.5–5% — never the
      // 0–100% placeholder (_asmDoeDefaultRange). These are wt%, so the unit follows.
      const d = _asmDoeDefaultRange(val);
      f.low = d.low; f.high = d.high; f.unit = '%';
      f._rangeSrc = d.src;
    }
    _asmDoeGenRepickBalance();
    _asmDoeGenRefreshFactors();
    _asmDoeGenRefreshMixture();
    if (_asmDoeGen.baseFormulaId) _asmDoeGenRefreshBase();   // held counts, vary chips, the basis drift note
    // WHICH factors are named decides both the constraints gate and every
    // factor dropdown inside it. Without this the card renders once on open
    // (no factors → hint) and never recovers, so it looks permanently
    // disabled — reported as "constraints only enable with mixture mode",
    // because toggling mixture was the only thing that happened to refresh it.
    _asmDoeGenRefreshConstraints();
  } else {
    // low/high moved: the feasible region changed, but re-rendering the whole
    // card would steal focus from the number the user is typing in.
    _asmDoeGenRefreshFeasibility();
  }
  _asmDoeGenRefreshPreview();
  // Description text depends on k for full/ccd/bbd — refresh
  _asmDoeGenRefreshDescAndParams();
  _asmDoeGenRefreshMixSum();
}
// A low/high typed in the runs' unit (grams, parts) is stored as % of the mix at the base's scale (DF-1216).
function _asmDoeGenFactorIn(i, key, val) {
  const f = _asmDoeGen.factors[i];
  if (!f) return;
  const b = f.entry !== 'pct' && _asmDoeIsPctUnit(f.unit || '%') ? _asmDoeBaseInfo(_asmDoeGen) : null;
  const us = f.entry !== 'pct' && _asmDoeIsPctUnit(f.unit || '%') && !(b && b.error) ? _asmDoeBaseUnitScale(_asmDoeGen, b && !b.error ? b : null, f.id) : null;
  const v = parseFloat(val);
  _asmDoeGenFactor(i, key, us && Number.isFinite(v) ? String(v / us.k) : val);
  // The hint reads the range ("started at index ±10%" goes once it is changed), and so does the note on an index that
  // swings; both redraw beside the box being typed in.
  if (us || _asmDoeGen.baseFormulaId) _asmDoeGenRefreshFactorHints(i);
  const note = document.getElementById('asm-doegen-rxnote');
  if (note) note.innerHTML = _asmDoeGenRxNoteHtml(_asmDoeBaseInfo(_asmDoeGen));
}
function _asmDoeGenSetEntry(i, v) {
  const f = _asmDoeGen.factors[i];
  if (!f) return;
  f.entry = v === 'pct' ? 'pct' : '';
  _asmDoeGenRefreshFactors();
}
// The hints under one factor row, redrawn without touching the number being typed.
function _asmDoeGenRefreshFactorHints(i) {
  const wrap = document.querySelectorAll('.asm-doegen-factor-wrap')[i];
  if (!wrap || typeof _asmDoeGenFactorsHtml !== 'function') return;
  const tmp = document.createElement('div');
  tmp.innerHTML = _asmDoeGenFactorsHtml();
  const fresh = tmp.querySelectorAll('.asm-doegen-factor-wrap')[i];
  if (!fresh) return;
  [...wrap.children].slice(1).forEach(c => c.remove());
  [...fresh.children].slice(1).forEach(c => wrap.appendChild(c));
}
// Keep an auto-filled range sane: no negative amount (any unit), and no more than
// 100 for a PERCENTAGE factor — the ±10% import padding can push a major component
// (e.g. water ~92% → 101%) past 100, which is impossible for a share of a blend.
// Grams / mL are left alone (they can legitimately exceed 100).
function _asmDoeClampFill(lo, hi, unit) {
  const u = String(unit || '%').trim().toLowerCase();
  const isPct = u === '' || u === '%' || u.startsWith('wt');
  lo = Math.max(0, lo);
  if (isPct) { lo = Math.min(lo, 100); hi = Math.min(hi, 100); }
  if (hi < lo) hi = lo;
  return [lo, hi];
}

// Import factors from an existing formulation. Maps each ingredient
// row to a factor, centered on the row's amount with a ±10% default
// range. A formula written by weight is read as wt% of its recipe (14 Dec),
// each factor keeping its original amount for the row's hint. Sub-formula rows
// are skipped — DOE factors operate at the ingredient level. If the
// chosen formulation is entirely sub-formula references with no
// direct ingredients, surface that gap to the user rather than
// silently producing an empty factor list.
function _asmDoeGenImportFromFormulation(formId, _confirmed) {
  if (!formId) return;
  const f = db.formulations.find(x => x.id === formId);
  if (!f || !Array.isArray(f.composition) || !f.composition.length) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.3eb19c1ae0", { defaultValue: "That formula has no composition rows to import from." }) : ('That formula has no composition rows to import from.')));
    return;
  }
  const ingredientRows = f.composition.filter(c => c.ingredientId && !c.formulationId);
  const subFormulaCount = f.composition.filter(c => c.formulationId).length;
  if (!ingredientRows.length) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.d220b0fe8c", { defaultValue: "\"{{p0}}\" has only sub-formula references ({{p1}}), no direct ingredient rows. DOE factors operate at the ingredient level — pick a formula with flat composition, or open one of the referenced sub-formulas and import from there.", p0: f.name, p1: subFormulaCount }) : (`"${f.name}" has only sub-formula references (${subFormulaCount}), no direct ingredient rows. DOE factors operate at the ingredient level — pick a formula with flat composition, or open one of the referenced sub-formulas and import from there.`)));
    return;
  }
  // Confirm only when there's real factor state to protect. Empty rows — the lone
  // default, or a couple left blank after "+ Add factor" — hold nothing worth a
  // "Replace factors?" prompt, and prompting there made Import look broken: the
  // formula was picked, a dialog appeared over empty rows, and nothing populated
  // until the user happened to confirm it. Count only rows that carry an id.
  const filledCount = (_asmDoeGen.factors || []).filter(x => x.id).length;
  if (filledCount && !_confirmed) { confirmDataAction({ title: 'Replace factors', message: `Replace your current ${filledCount} factor${filledCount === 1 ? '' : 's'} with ${ingredientRows.length} factor${ingredientRows.length === 1 ? '' : 's'} from "${esc(f.name)}"?`, confirmLabel: 'Replace', onConfirm: () => _asmDoeGenImportFromFormulation(formId, true) }); return; }

  // Factor low/high come from each ingredient's defined allowable
  // range (minAmount/maxAmount) when set — that's the formulator's
  // real operating window. When a row has no range (or only one
  // bound), fall back to ±10% of its amount for the missing side.
  let usedRangeCount = 0;
  // A formula written by weight seeds wt% factors, as a base reads it (Jun, 14 Dec: "seed wt% and show the original"):
  // a 139 g epoxy and its 1.39 kg batch are one design. Each factor keeps the row's own amount for the hint.
  // A part not mixed in (a wick) and a formula that can't be weighed keep their units, as before.
  // Its unit and total too (DF-1216b), so the runs can be written back in kg at its size, not as wt%.
  let _impAmt = null;
  const _conv = (() => {
    try {
      const b = _asmDoeBaseInfo({ baseFormulaId: formId, factors: [] });
      if (!b || b.error || !b.converted || !b.converted.totalG) return null;
      _impAmt = { formulaId: formId, name: f.name || f.uid || '', unit: b.converted.unit, totalG: b.converted.totalG, rowUnits: b.converted.rowUnits || null };
      return new Map(b.rows.filter(r => r.ingredientId).map(r => [r.ingredientId, +r.amount]));
    } catch (_) { return null; }
  })();
  let convertedCount = 0;
  _asmDoeGen.importAmt = _impAmt;
  _asmDoeGen.basis = ''; _asmDoeGen.basisSize = ''; _asmDoeGen.basisUnit = '';
  _asmDoeGen.factors = ingredientRows.map(c => {
    const pct = _conv ? _conv.get(c.ingredientId) : undefined;
    if (pct != null && isFinite(pct) && parseFloat(c.amount) > 0) {
      const _gpu = _ASM_DOE_MASS_TO_G[String(c.unit || '').trim().toLowerCase()];
      const k = _gpu && _impAmt ? _gpu * 100 / _impAmt.totalG : pct / parseFloat(c.amount);   // exact from the total when it weighs
      convertedCount++;
      // The range is rounded in the formula's own unit, then turned into % (DF-1216b): 12.6 g typed back reads 12.6 g
      // in the runs, not 12.59 from a % rounded first.
      const fac = _asmDoeGenSeedFactor(c, () => usedRangeCount++);
      fac.low = fac.low * k; fac.high = Math.min(100, fac.high * k); fac.unit = '%';
      fac.orig = { id: c.ingredientId, amount: parseFloat(c.amount), unit: c.unit || '', pct: +pct.toFixed(2) };
      return fac;
    }
    return _asmDoeGenSeedFactor(c, () => usedRangeCount++);
  });
  function _asmDoeGenSeedFactor(c, usedRange) {
    const amt = parseFloat(c.amount) || 0;
    const hasMin = c.minAmount != null && isFinite(c.minAmount);
    const hasMax = c.maxAmount != null && isFinite(c.maxAmount);
    let lo, hi;
    if (hasMin || hasMax) {
      lo = hasMin ? c.minAmount : amt * 0.9;
      hi = hasMax ? c.maxAmount : amt * 1.1;
      usedRange();
    } else {
      lo = amt * 0.9;
      hi = amt * 1.1;
    }
    [lo, hi] = _asmDoeClampFill(lo, hi, c.unit || '%');
    return { id: c.ingredientId, low: +lo.toFixed(3), high: +hi.toFixed(3), unit: c.unit || '%' };
  }
  // Reset the balance factor selection — its prior id may not exist
  // in the new factor list.
  _asmDoeGen.balanceFactorId = '';
  // Every row is a factor now, so a base (often another formula, picked before) holds nothing of this one and its
  // balance rule caps these factors at what IT leaves (Jun, 22 Oct: "Water (DI) + … ≤ 81, reachable 90 to 110").
  const _hadBase = !!_asmDoeGen.baseFormulaId;
  _asmDoeGen.baseFormulaId = ''; _asmDoeGen.baseBalanceId = '';
  try { _asmDoeGenRefreshBase(); } catch (_) {}

  const _droppedRules = _asmDoeGenPruneConstraints();
  _asmDoeGenRefreshFactors();
  _asmDoeGenRefreshPreview();
  _asmDoeGenRefreshDescAndParams();
  _asmDoeGenRefreshMixture();
  _asmDoeGenRefreshConstraints();
  if (_droppedRules > 0) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.f420190022", { defaultValue: "Imported new factors — {{p0}} constraint{{p1}} referred to factors that are no longer here and {{p2}} removed.", p0: _droppedRules, p1: _droppedRules === 1 ? '' : 's', p2: _droppedRules === 1 ? 'was' : 'were' }) : (`Imported new factors — ${_droppedRules} constraint${_droppedRules === 1 ? '' : 's'} referred to factors that are no longer here and ${_droppedRules === 1 ? 'was' : 'were'} removed.`)));
  }
  // Friendly nudge: tell user what to do next, including the skipped
  // sub-formula count so they don't wonder why those didn't import.
  const skippedNote = subFormulaCount ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.de9907f73a", { defaultValue: "{{p0}} sub-formula row{{p1}} skipped — DOE factors are ingredient-level only.", p0: subFormulaCount, p1: subFormulaCount === 1 ? '' : 's' }) : (`\n\n${subFormulaCount} sub-formula row${subFormulaCount === 1 ? '' : 's'} skipped — DOE factors are ingredient-level only.`)) : '';
  const rangeNote = usedRangeCount
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.7a6609d685", { defaultValue: "{{p0}} factor{{p1}} used the composition's defined range; the rest default to ±10% of amount.", p0: usedRangeCount, p1: usedRangeCount === 1 ? '' : 's' }) : (`\n\n${usedRangeCount} factor${usedRangeCount === 1 ? '' : 's'} used the composition's defined range; the rest default to ±10% of amount.`))
    : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.e06ae01f95", { defaultValue: "Low / high default to ±10% of each row's amount — widen or tighten per factor before generating. Tip: set an \"Allowable range\" on a composition row and it'll seed these bounds directly." }) : (`\n\nLow / high default to ±10% of each row's amount — widen or tighten per factor before generating. Tip: set an "Allowable range" on a composition row and it'll seed these bounds directly.`));
  const convNote = convertedCount && _impAmt ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.c06377721c", { defaultValue: "Runs are written {{p0}} at its size, as the formula is; switch to wt% under Runs written as.", p0: _asmDoeBasisOf(_asmDoeGen, null).kind === 'rows' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.9f34f22248", { defaultValue: "with each row in its own unit" }) : ('with each row in its own unit')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.f98e080d41", { defaultValue: "in {{p0}}", p0: _asmDoeAmountOf(_asmDoeGen, null).unit }) : (`in ${_asmDoeAmountOf(_asmDoeGen, null).unit}`)) }) : (` Runs are written ${_asmDoeBasisOf(_asmDoeGen, null).kind === 'rows' ? 'with each row in its own unit' : `in ${_asmDoeAmountOf(_asmDoeGen, null).unit}`} at its size, as the formula is; switch to wt% under Runs written as.`)) : '';
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.3b99f1d008", { defaultValue: "Imported {{p0}} factor{{p1}} from \"{{p2}}\".{{p3}}{{p4}}{{p5}}{{p6}}", p0: ingredientRows.length, p1: ingredientRows.length === 1 ? '' : 's', p2: f.name, p3: convNote, p4: _hadBase ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.ec14eba38d", { defaultValue: "The base formula was removed: every row is a factor now." }) : (' The base formula was removed: every row is a factor now.')) : '', p5: skippedNote, p6: rangeNote }) : (`Imported ${ingredientRows.length} factor${ingredientRows.length === 1 ? '' : 's'} from "${f.name}".${convNote}${_hadBase ? ' The base formula was removed: every row is a factor now.' : ''}${skippedNote}${rangeNote}`)));
}

// --- "Import factors from formulation" combobox ---------------------------
// State for the type-to-filter picker. `list` caches the currently-rendered
// matches so keyboard Enter can resolve the highlighted row without re-querying.
let _asmDoeFormPick = { q: '', hi: -1, open: false, list: [] };

// Resolve a formulation's project name, '' when unassigned.
function _asmDoeGenProjName(f) {
  if (!f || !f.projectId) return '';
  const p = (db.projects || []).find(x => x.id === f.projectId);
  return p ? (p.name || '') : '';
}

// Substring match on name + version + project + type + family + uid, alphabetical.
// Empty query returns all. Searching by project name is the point — a lab that
// files formulations under projects can type the project and see just those.
function _asmDoeGenFormPickMatches(q) {
  const s = (q || '').trim().toLowerCase();
  const forms = (db.formulations || []).slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  if (!s) return forms;
  return forms.filter(f => {
    const hay = [f.name, f.version, f.uid, f.type, f.family, _asmDoeGenProjName(f)].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(s);
  });
}

// Mouse-hover highlight is pure CSS — injected once. It must NOT re-render the
// list: rebuilding innerHTML on hover detaches the very option element the user
// is about to click, and a real mousedown landing on that just-detached node is
// lost (the handler never runs, the list closes via the input's blur, and the
// pick silently does nothing). Keyboard arrow-nav still re-renders to move `hi`;
// that's fine because no click is mid-flight during keyboard use.
function _asmDoeFormPickEnsureStyle() {
  if (document.getElementById('asm-doegen-formpick-style')) return;
  const s = document.createElement('style');
  s.id = 'asm-doegen-formpick-style';
  s.textContent = '.asm-doegen-formpick-opt.hi{background:var(--dk-blue-bg, #eff6ff)}';
  document.head.appendChild(s);
}
// One highlight (.hi) for mouse and arrow keys (31b): hover flips classes only, no re-render (see above). Only a real
// pointer move counts, so rows the arrow keys scroll under a still pointer don't take it.
function _asmDoeGenFormPickHover(e) {
  const list = e.currentTarget || document.getElementById('asm-doegen-formpick-list');
  const xy = e.clientX + ',' + e.clientY; if (!list || list._flXY === xy) return; list._flXY = xy;
  const opt = e.target && e.target.closest && e.target.closest('.asm-doegen-formpick-opt');
  if (!opt) return;
  const i = +opt.getAttribute('data-i'); if (!(i >= 0) || i === _asmDoeFormPick.hi) return;
  _asmDoeFormPick.hi = i;
  list.querySelectorAll('.asm-doegen-formpick-opt').forEach(n => n.classList.toggle('hi', n === opt));
}

function _asmDoeGenFormPickRender() {
  const el = document.getElementById('asm-doegen-formpick-list');
  if (!el) return;
  _asmDoeFormPickEnsureStyle();
  if (!_asmDoeFormPick.open) { el.style.display = 'none'; return; }
  // Render the full match set and let the list scroll — a visible cap reads as a
  // broken/incomplete list. CAP is only a safety ceiling so a pathologically large
  // library can't drop thousands of nodes at once; realistic libraries never hit it.
  const CAP = 500;
  const matches = _asmDoeGenFormPickMatches(_asmDoeFormPick.q);
  const shown = matches.slice(0, CAP);
  _asmDoeFormPick.list = shown;
  if (!shown.length) {
    el.style.display = 'block';
    el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.html.template.5885128866", { defaultValue: "<div style=\"padding:7px 10px;color:var(--dk-faint, #94a3b8);font-size:12px\">No formulas match \"{{p0}}\"</div>", p0: esc(_asmDoeFormPick.q) }) : (`<div style="padding:7px 10px;color:var(--dk-faint, #94a3b8);font-size:12px">No formulas match "${esc(_asmDoeFormPick.q)}"</div>`));
    return;
  }
  el.style.display = 'block';
  el.innerHTML = shown.map((f, i) => {
    const pn = _asmDoeGenProjName(f);
    return `<div class="asm-doegen-formpick-opt${i === _asmDoeFormPick.hi ? ' hi' : ''}" role="option" data-i="${i}"
      onmousedown="event.preventDefault();_asmDoeGenFormPickChoose('${escJsAttr(f.id)}')"
      style="padding:5px 10px;cursor:pointer;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(f.name)}${f.version ? ` <span style="color:var(--dk-faint, #94a3b8)">v${esc(f.version)}</span>` : ''}${pn ? ` <span style="color:var(--dk-faint, #94a3b8);font-size:11px"> · ${esc(pn)}</span>` : ''}</div>`;
  }).join('')
    + (matches.length > CAP ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.html.template.80dd6da64e", { defaultValue: "<div style=\"padding:5px 10px;color:var(--dk-faint, #94a3b8);font-size:11px;border-top:1px solid var(--border)\">Showing the first {{p0}} of {{p1}} — type to narrow to the one you want</div>", p0: CAP, p1: matches.length }) : (`<div style="padding:5px 10px;color:var(--dk-faint, #94a3b8);font-size:11px;border-top:1px solid var(--border)">Showing the first ${CAP} of ${matches.length} — type to narrow to the one you want</div>`)) : '');
  const hi = el.querySelector('.asm-doegen-formpick-opt.hi');
  if (hi && hi.scrollIntoView) hi.scrollIntoView({ block: 'nearest' });   // the arrow keys keep it in view
}

function _asmDoeGenFormPickFilter(q) {
  _asmDoeFormPick.q = q;
  _asmDoeFormPick.open = true;
  _asmDoeFormPick.hi = -1;
  _asmDoeGenFormPickRender();
}
// Blur closes the list, but onmousedown (with preventDefault) on options runs
// before blur — so a click still resolves. Defer slightly for safety.
function _asmDoeGenFormPickClose() {
  setTimeout(() => {
    _asmDoeFormPick.open = false;
    const el = document.getElementById('asm-doegen-formpick-list');
    if (el) el.style.display = 'none';
  }, 120);
}
function _asmDoeGenFormPickKey(e) {
  const list = _asmDoeFormPick.list || [];
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    _asmDoeFormPick.open = true;
    _asmDoeFormPick.hi = Math.min(list.length - 1, _asmDoeFormPick.hi + 1);
    _asmDoeGenFormPickRender();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    _asmDoeFormPick.hi = Math.max(0, _asmDoeFormPick.hi - 1);
    _asmDoeGenFormPickRender();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const pick = list[_asmDoeFormPick.hi] || list[0];
    if (pick) _asmDoeGenFormPickChoose(pick.id);
  } else if (e.key === 'Escape') {
    _asmDoeFormPick.open = false;
    _asmDoeGenFormPickRender();
  }
}
function _asmDoeGenFormPickChoose(id) {
  _asmDoeFormPick.open = false;
  _asmDoeFormPick.q = '';
  _asmDoeFormPick.hi = -1;
  const inp = document.getElementById('asm-doegen-formpick-input');
  if (inp) inp.value = '';
  const el = document.getElementById('asm-doegen-formpick-list');
  if (el) el.style.display = 'none';
  if ((_asmDoeGen.formPickMode || 'base') === 'base') _asmDoeGenSetBase(id);
  else _asmDoeGenImportFromFormulation(id);
}

// ---- Base formula (2026-10-10) ---------------------------------------------
// The picker above either holds a formula as the BASE (vary a few of its ingredients,
// keep the rest, a balance row fills each run to 100%: how a formulator runs a DOE)
// or imports every row as a factor (the old behaviour).
function _asmDoeGenFormPickModeHtml() {
  const A = _asmDoeGen, m = A.formPickMode || 'base';
  const seg = `<div class="asm-toggle-group stab-seg" style="flex:none">
      <button type="button" class="asm-toggle${m === 'base' ? ' on' : ''}" onclick="_asmDoeGenSetFormPickMode('base')" style="white-space:nowrap">As the base</button>
      <button type="button" class="asm-toggle${m === 'factors' ? ' on' : ''}" onclick="_asmDoeGenSetFormPickMode('factors')" style="white-space:nowrap">Every row as a factor</button>
    </div>`;
  const hint = m === 'base'
    ? 'Vary a few rows; the rest hold at the formula\u2019s amounts.'
    : 'Each row varies ±10% or within its allowed range.';
  // One row with the toggle (Jun, 6 Nov: "space and text can be compressed").
  return `${seg}<span style="color:var(--text-muted);font-size:11px;flex:1 1 180px;min-width:0">${hint}</span>`;
}
function _asmDoeGenSetFormPickMode(m) {
  _asmDoeGen.formPickMode = m === 'factors' ? 'factors' : 'base';
  const el = document.getElementById('asm-doegen-formpick-mode');
  if (el) el.innerHTML = _asmDoeGenFormPickModeHtml();
}
function _asmDoeGenBaseHtml() {
  const A = _asmDoeGen;
  if (!A.baseFormulaId) {
    if (A.importAmt) return _asmDoeGenImportBasisHtml();
    // With As the base on and no base, say what that means and where one comes from (Jun 16 Dec).
    return (A.formPickMode || 'base') === 'base' && (A.factors || []).some(f => f.id)
      ? `<div class="asm-doegen-nobase" style="margin-top:6px;font-size:11px;color:var(--dk-muted, #64748b)">No base: each run holds only the factors. Pick a formula above to hold the rest.</div>` : '';
  }
  const b = _asmDoeBaseInfo(A);
  if (!b || !b.f) {
    return `<div style="margin-top:8px;font-size:11.5px;color:var(--dk-red-fg, #b91c1c)">${esc((b && b.error) || 'Base formula not found.')} <button type="button" class="btn btn-secondary btn-sm" onclick="_asmDoeGenClearBase()">Remove</button></div>`;
  }
  const varied = b.rows.filter(r => b.factorIds.has(b.idOf(r))).length;
  const opts = b.rows.filter(r => !b.factorIds.has(b.idOf(r))).map(r => {
    const id = b.idOf(r);
    return `<option value="${esc(id)}"${id === b.balId ? ' selected' : ''}>${esc(_asmDoeEntityName(id))} (${esc(String(+(+r.amount).toFixed(2)))}%)</option>`;
  }).join('');
  return `<div style="margin-top:8px;padding:7px 10px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:10px;font-size:11.5px;color:var(--dk-text-2, #334155);display:flex;align-items:center;gap:8px;flex-wrap:wrap">
      <span><strong>Base:</strong> ${esc(b.name)}${b.f.version ? ` <span style="color:var(--dk-faint, #94a3b8)">v${esc(b.f.version)}</span>` : ''}</span>
      <span style="color:var(--dk-muted, #64748b)">${b.rows.length} row${b.rows.length === 1 ? '' : 's'} · ${varied} varied${b.followId ? ' · 1 follows' : ''}${b.balId ? ' · 1 balance' : ''} · ${b.fixedRows.length} held (${b.fixedSum.toFixed(2)}%)</span>
      <button type="button" class="btn btn-secondary btn-sm" style="margin-left:auto" onclick="_asmDoeGenClearBase()" data-tip="Stop using a base: each run holds only the factors">Remove</button>
      <span class="asm-doegen-base-bal"><span class="asm-doegen-lbl">Balance</span>
        <select data-fl-form-dd="asis" class="asm-toolbar-select" onchange="_asmDoeGenSetBaseBalance(this.value)" data-tip="The base row that absorbs the difference so each run totals 100% — usually water or the solvent.">
          <option value=""${b.balId ? '' : ' selected'}>none (totals vary)</option>${opts}
        </select></span>
      ${b.error ? '' : _asmDoeGenBasisHtml(b)}
      ${b.converted ? `<span class="asm-doegen-base-note" style="flex-basis:100%;color:var(--dk-muted, #64748b)">${(() => { const _bs1 = _asmDoeBasisOf(_asmDoeGen, b); return _bs1.kind === 'wt' ? (b.converted.totalG != null ? `Written by amount: read as wt% of its ${esc(String(+(+b.converted.totalG).toFixed(2)))} g. ` : '') : (_asmDoeBasisNote(_bs1) + ' '); })()}${(() => { const wt = _asmDoeBasisOf(_asmDoeGen, b).kind === 'wt'; const cs = b.carry.map(r => `${esc(_asmDoeEntityName(b.idOf(r)))} (${esc(String(r.amount))} ${esc(String(r.unit || ''))})`).join(', '); const go = b.carry.length === 1 ? 'goes' : 'go'; return wt ? `The runs are written in wt%${cs ? `, and ${cs} ${go} into every run as is` : ''}.` : (cs ? `${cs} ${go} into every run as is.` : ''); })()}</span>` : ''}
      ${b.error ? `<div style="flex-basis:100%;color:var(--dk-red-fg, #b91c1c)">${esc(b.error)}</div>` : _asmDoeGenFollowHtml(b) + `<div id="asm-doegen-rxnote" style="display:contents">${_asmDoeGenRxNoteHtml(b)}</div>` + _asmDoeGenBaseVaryHtml(b) + _asmDoeGenBaseSwapHtml(b)}
    </div>`;
}
// The base's held rows as one-click factors (Jun, 2026-10-22: "why when i choose a starting formula, ingredient
// rows don't populate"). As the base, picking a formula holds every row and varies none, so the factor list
// stayed one empty row and nothing said what to do next. Each held row is a chip: a click makes it a factor
// (its allowable range when the row has one, else halved to doubled: _asmDoeBaseSpan) and it leaves the list. The balance
// isn't offered: it is what fills each run to 100%.
function _asmDoeGenBaseVaryHtml(b) {
  const held = b.fixedRows.filter(r => (parseFloat(r.amount) || 0) > 0);
  if (!held.length) return '';
  const fmt = v => String(+(+v).toFixed(3));
  const chips = held.map(r => {
    const id = b.idOf(r);
    const us = _asmDoeBaseUnitScale(_asmDoeGen, b, id);   // in the unit its range will be typed in
    return `<button type="button" class="asm-doegen-vary" onclick="_asmDoeGenVaryBaseRow('${escJsAttr(id)}')" data-tip="Vary it in the design">${esc(_asmDoeEntityName(id))} <span>${us ? `${esc(String(_asmDoeUnitShow(+r.amount * us.k)))} ${esc(us.unit)}` : `${esc(fmt(r.amount))}%`}</span></button>`;
  }).join('');
  return `<div class="asm-doegen-vary-row"><span class="asm-doegen-vary-lbl">${b.factorIds.size ? 'Vary also' : 'Vary'}</span>${chips}</div>`;
}
// "Also try": the other ingredients of a held row's function (wicks W-8 and W-12 beside the base's W-10). Each one picked
// makes every run once more with it in that row.
function _asmDoeGenBaseSwapHtml(b) {
  const cands = _asmDoeSwapCands(b);
  if (!cands.length) return '';
  const A = _asmDoeGen, sw = _asmDoeSwapInfo(A, b);
  const lines = cands.map(c => {
    const chips = c.alts.map(id => {
      const on = !!(sw && sw.rowId === c.rowId && sw.ids.includes(id));
      return `<button type="button" class="asm-doegen-vary asm-doegen-swap${on ? ' on' : ''}" aria-pressed="${on}" onclick="_asmDoeGenToggleSwap('${escJsAttr(c.rowId)}','${escJsAttr(id)}')">${on ? '✓ ' : ''}${esc(_asmDoeEntityName(id))}</button>`;
    }).join('');
    return `<div class="asm-doegen-vary-row"><span class="asm-doegen-vary-lbl">Also try</span><span class="asm-doegen-swap-for">for ${esc(_asmDoeEntityName(c.rowId))}:</span>${chips}</div>`;
  }).join('');
  const note = sw ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.23d8206f95", { defaultValue: "<div class=\"asm-doegen-swap-note\">Every run is made with each of {{p0}}: {{p1}}.</div>", p0: sw.ids.length, p1: sw.ids.map(id => esc(_asmDoeEntityName(id))).join(', ') }) : (`<div class="asm-doegen-swap-note">Every run is made with each of ${sw.ids.length}: ${sw.ids.map(id => esc(_asmDoeEntityName(id))).join(', ')}.</div>`)) : '';
  return lines + note;
}
// The range a held base row starts with as a factor: the row's allowable range (minAmount / maxAmount, as
// "Every row as a factor" uses), filling a missing side from the default span; else the default span (_asmDoeBaseSpan).
function _asmDoeBaseRowRange(r, id) {
  const hasMin = r.minAmount != null && r.minAmount !== '' && isFinite(r.minAmount);
  const hasMax = r.maxAmount != null && r.maxAmount !== '' && isFinite(r.maxAmount);
  const d = _asmDoeDefaultRange(id);
  if (!hasMin && !hasMax) return [d.low, d.high];
  const lo = hasMin ? +r.minAmount : d.low, hi = hasMax ? +r.maxAmount : d.high;
  return hi > lo ? _asmDoeNiceRange(lo, hi) : [d.low, d.high];
}
function _asmDoeGenVaryBaseRow(id) {
  const A = _asmDoeGen, b = _asmDoeBaseInfo(A);
  if (!b || b.error || b.factorIds.has(id)) return;
  const r = b.rows.find(x => b.idOf(x) === id);
  if (!r) return;
  const [low, high] = _asmDoeBaseRowRange(r, id);
  const f = { id, low, high, unit: '%' };
  // Fill the first empty factor row (the lone "pick ingredient" one) before adding another.
  const empty = (A.factors || []).findIndex(x => !x.id);
  if (empty >= 0) A.factors[empty] = f; else A.factors.push(f);
  _asmDoeGenAfterBaseChange();
}
function _asmDoeGenRefreshBase() {
  const el = document.getElementById('asm-doegen-base');
  if (el) el.innerHTML = _asmDoeGenBaseHtml();
}
function _asmDoeGenAfterBaseChange() {
  _asmDoeInvalidatePreview();
  _asmDoeGenRefreshBase();
  _asmDoeGenRefreshMixture();
  _asmDoeGenRefreshFactors();
  _asmDoeGenRefreshConstraints();
  _asmDoeGenRefreshDescAndParams();
  _asmDoeGenRefreshPreview();
  try { _asmDoeGenRefreshSpace(); } catch (_) {}
}
function _asmDoeGenSetBase(id) {
  const A = _asmDoeGen;
  const f = (db.formulations || []).find(x => x.id === id);
  if (!f) return;
  A.baseFormulaId = id;
  A.followAt = '';
  A.baseFollow = true;   // a new base starts with its partner following (QA 15 Dec: an untick carried over from the last base)
  A.basis = ''; A.basisSize = ''; A.basisUnit = '';   // and its own basis (E2/S3) at its own size
  A.baseBalanceId = _asmDoeBaseDefaultBalance(A);
  A.baseBalanceAuto = true;
  let note = '';
  if (A.mixtureMode) { A.mixtureMode = false; A.balanceFactorId = ''; note = ' Mixture mode is off — the base\u2019s balance closes each run instead.'; }
  if (!A.projectId && f.projectId) A.projectId = f.projectId;   // new runs file with the base's project
  _asmDoeGenAfterBaseChange();
  try { _asmDoeGenRefreshProjectField(); } catch (_) {}
  const b = _asmDoeBaseInfo(A);
  if (b && b.error) { toastOrLogDoe(b.error); return; }
  const named = (A.factors || []).filter(x => x.id).length;
  toastOrLogDoe((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.f6ee2ebc92", { defaultValue: "Base: \"{{p0}}\". Its ingredients stay at their amounts{{p1}}{{p2}}.", p0: f.name, p1: b && b.followId ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.d8b57174c7", { defaultValue: ", {{p0}} follows to keep {{p1}}", p0: b.follow.name, p1: _asmDoeFollowWhat(b.follow) }) : (`, ${b.follow.name} follows to keep ${_asmDoeFollowWhat(b.follow)}`)) : '', p2: b && b.balId ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.701b613dbd", { defaultValue: ", and {{p0}} fills each run to {{p1}}", p0: b.balName, p1: b.oils ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.563a530933", { defaultValue: "its oil weight" }) : ('its oil weight')) : '100%' }) : (`, and ${b.balName} fills each run to ${b.oils ? 'its oil weight' : '100%'}`)) : '' }) : (`Base: "${f.name}". Its ingredients stay at their amounts${b && b.followId ? `, ${b.follow.name} follows to keep ${_asmDoeFollowWhat(b.follow)}` : ''}${b && b.balId ? `, and ${b.balName} fills each run to ${b.oils ? 'its oil weight' : '100%'}` : ''}.`)) +
    (named ? '' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.ef230ebf21", { defaultValue: "Now click the ingredients to vary under the base{{p0}}.", p0: _asmDoeGenFactorCandidates(null, true).length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.d3b5dd8fdb", { defaultValue: ", or Suggest factors" }) : (', or Suggest factors')) : '' }) : (` Now click the ingredients to vary under the base${_asmDoeGenFactorCandidates(null, true).length ? ', or Suggest factors' : ''}.`))) + note);
}
function _asmDoeGenClearBase() {
  // Undo puts the same base back, balance and basis as they were (Jun 16 Dec: "how do you bring it back?").
  const was = { baseFormulaId: _asmDoeGen.baseFormulaId, baseBalanceId: _asmDoeGen.baseBalanceId, baseFollow: _asmDoeGen.baseFollow, followAt: _asmDoeGen.followAt, basis: _asmDoeGen.basis, basisSize: _asmDoeGen.basisSize, basisUnit: _asmDoeGen.basisUnit };
  if (was.baseFormulaId && typeof toast === 'function') {
    const nm = (db.formulations.find(f => f.id === was.baseFormulaId) || {}).name || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.ff11b14e6f", { defaultValue: "the base" }) : ('the base'));
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.3cc3d0edde", { defaultValue: "Base removed: {{p0}}.", p0: nm }) : (`Base removed: ${nm}.`)), 'info', { action: { label: 'Undo', onClick: () => { if (_asmDoeGen.baseFormulaId) return; Object.assign(_asmDoeGen, was); _asmDoeGenAfterBaseChange(); } } });
  }
  _asmDoeGen.baseFormulaId = '';
  _asmDoeGen.baseBalanceId = '';
  _asmDoeGen.baseFollow = true; _asmDoeGen.followAt = '';
  _asmDoeGen.basis = ''; _asmDoeGen.basisSize = ''; _asmDoeGen.basisUnit = '';
  _asmDoeGenAfterBaseChange();
}
function _asmDoeGenSetBaseBalance(id) {
  _asmDoeGen.baseBalanceId = id || '';
  _asmDoeGen.baseBalanceAuto = false;
  _asmDoeGenAfterBaseChange();
}

// Seed the DOE generator's FACTORS from a set of ingredient ids — the Ingredients
// list multi-selection → "Use as DOE factors". Ingredients are the columns you
// vary (not rows), so this is a DESIGN handoff: it lands on the Generate tab with
// each ingredient a factor at a default 0–10% range for the user to tune, then
// generate runs. Mirror of "Import from Formulation", but source is raw
// ingredients (which have no composition amount, hence the flat default range).
// A formula's ⋯ menu → "Design a DOE from it" (DF-1214b #10: a formula had no way into a DOE). Opens Generate
// with the formula as the BASE and nothing varied yet: you click the rows to vary under it ("Vary" chips), the rest
// stay at their amounts and the balance fills to 100%. Dogfood 17 Dec, round 8: it made all 7 lotion rows factors
// (2^7 = 128 runs) with no base, and a Free user had to remove five and pick the base by hand.
function asmDoeGenFromFormula(formId) {
  if (!formId) return;
  if (typeof asmInit === 'function') asmInit();
  db.assembler.matrixTab = 'generate';
  if (typeof saveDB === 'function') saveDB();   // sync-exempt: db.assembler is device-local analysis-view state
  if (typeof navigate === 'function') navigate('doe-matrix');
  setTimeout(() => {
    _asmDoeGen.factors = [{ id: '', low: 0, high: 100, unit: '%' }];
    _asmDoeGen.balanceFactorId = '';
    _asmDoeGen.importAmt = null;
    _asmDoeGenSetBase(formId);
  }, 0);
}
function asmDoeGenFactorsFromIngredients(ids) {
  ids = (ids || []).filter(Boolean);
  const ings = ids.map(id => (db.ingredients || []).find(x => x.id === id)).filter(Boolean);
  if (!ings.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.824aed92df", { defaultValue: "Select at least one ingredient first." }) : ('Select at least one ingredient first.'))); return; }
  const apply = () => {
    if (typeof asmInit === 'function') asmInit();
    _asmDoeGen.importAmt = null;
    _asmDoeGen.factors = ings.map(ing => { const d = _asmDoeDefaultRange(ing.id); return { id: ing.id, low: d.low, high: d.high, unit: '%' }; });
    _asmDoeGen.balanceFactorId = '';
    db.assembler.matrixTab = 'generate';   // land on the design surface
    if (typeof saveDB === 'function') saveDB();   // sync-exempt: db.assembler is device-local analysis-view state
    if (typeof navigate === 'function') navigate('doe-matrix');
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.3a0f339c61", { defaultValue: "{{p0}} ingredient{{p1}} loaded as DOE factors, each at its observed range where your formulas have one (0.5–5% otherwise). Check the ranges, then Generate runs.", p0: ings.length, p1: ings.length === 1 ? '' : 's' }) : (`${ings.length} ingredient${ings.length === 1 ? '' : 's'} loaded as DOE factors, each at its observed range where your formulas have one (0.5–5% otherwise). Check the ranges, then Generate runs.`)));
  };
  // Guard existing factor work — but only real, filled rows count; empty rows
  // (default or added-then-left-blank) hold nothing worth a confirm.
  const filled = _asmDoeGen ? (_asmDoeGen.factors || []).filter(f => f.id).length : 0;
  if (filled && typeof confirmDataAction === 'function') {
    confirmDataAction({ title: 'Replace DOE factors', message: `Replace your current ${filled} DOE factor${filled === 1 ? '' : 's'} with ${ings.length} from your ingredient selection?`, confirmLabel: 'Replace', onConfirm: apply });
    return;
  }
  apply();
}

// Quick-fill: copy observed min/max into low/high, force unit back
// to % (the units _asmDoeGenObservedRange reports in). Lets users
// adopt the historical range with one click rather than retyping
// the numbers from the hint.
// Offered only when the formulas differ: one formula's "range" sets low = high, and the factor stops varying.
function _asmDoeObsVaries(obs) {
  if (!obs) return false;
  const [lo, hi] = _asmDoeNiceRange(obs.min, obs.max);
  return hi > lo;
}
function _asmDoeGenUseObservedRange(i) {
  const f = _asmDoeGen.factors[i];
  if (!f || !f.id) return;
  const obs = _asmDoeGenObservedRange(f.id);
  if (!_asmDoeObsVaries(obs)) return;
  [f.low, f.high] = _asmDoeNiceRange(obs.min, obs.max);
  f.unit = '%';
  _asmDoeGenRefreshFactors();
  _asmDoeGenRefreshPreview();
  _asmDoeGenRefreshDescAndParams();
  _asmDoeGenRefreshMixSum();
}

// Bulk version of _asmDoeGenUseObservedRange: fill every factor that HAS observed
// data from its real range, in one click, instead of the per-row button N times.
// Factors with no ingredient picked, or an ingredient never used in a formula,
// are left untouched — there is nothing to fill them from.
function _asmDoeGenUseObservedAll() {
  const factors = _asmDoeGen.factors || [];
  let applied = 0, skipped = 0;
  factors.forEach(f => {
    if (!f || !f.id) return;                       // empty row — not a skip worth reporting
    const obs = _asmDoeGenObservedRange(f.id);
    if (!_asmDoeObsVaries(obs)) { skipped++; return; }   // no formula data, or the same amount in all of them
    [f.low, f.high] = _asmDoeNiceRange(obs.min, obs.max);
    f.unit = '%';
    applied++;
  });
  if (!applied) {
    toastOrLogDoe(skipped ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.5615561f16", { defaultValue: "No range to use: these ingredients are in no formula yet, or at one amount in all of them." }) : ('No range to use: these ingredients are in no formula yet, or at one amount in all of them.'))
                          : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.0102fda5e8", { defaultValue: "Pick at least one ingredient first." }) : ('Pick at least one ingredient first.')));
    return;
  }
  _asmDoeGenRefreshFactors();
  _asmDoeGenRefreshPreview();
  _asmDoeGenRefreshDescAndParams();
  _asmDoeGenRefreshMixSum();
  toastOrLogDoe((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.fa229322ae", { defaultValue: "Set {{p0}} factor{{p1}} to their observed range{{p2}}.", p0: applied, p1: applied === 1 ? '' : 's', p2: skipped ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.7c5bb06440", { defaultValue: "· {{p0}} left as-is (no range in your formulas)", p0: skipped }) : (` · ${skipped} left as-is (no range in your formulas)`)) : '' }) : (`Set ${applied} factor${applied === 1 ? '' : 's'} to their observed range${skipped ? ` · ${skipped} left as-is (no range in your formulas)` : ''}.`)));
}

// True if any picked factor actually has observed data to fill from — gates the
// bulk link so it isn't offered when it would do nothing.
function _asmDoeGenAnyObserved() {
  return (_asmDoeGen.factors || []).some(f => f && f.id && _asmDoeObsVaries(_asmDoeGenObservedRange(f.id)));
}

// The action row under the factor list: "+ Add factor" plus a subtle bulk
// "Use observed for all" link. Its own function so _asmDoeGenRefreshFactors can
// re-render it whenever the factor set changes — otherwise the bulk link, gated
// on _asmDoeGenAnyObserved(), would freeze at whatever it was when the modal
// first opened (empty → never shown).
function _asmDoeGenFactorActionsHtml() {
  const A = _asmDoeGen;
  const bulk = _asmDoeGenAnyObserved()
    ? `<button type="button" onclick="_asmDoeGenUseObservedAll()" data-tip="Every factor from its observed range (wt-%)" style="background:none;border:none;padding:0;color:var(--primary);font-size:11px;cursor:pointer;text-decoration:underline;text-underline-offset:2px"><span class="fl-ar fl-undo"></span> Use observed for all</button>`
    : '';
  // "Suggest factors" is offered only when the data actually supports it —
  // i.e. there is at least one ingredient OR base that varies across the library.
  const hasGlobalCand = _asmDoeGenFactorCandidates(null, true).length > 0;
  // Projects that actually contain formulations — scoping Suggest to an empty
  // project would be pointless, so only those are offered.
  const projFormCount = {};
  (db.formulations || []).forEach(f => { if (f.projectId) projFormCount[f.projectId] = (projFormCount[f.projectId] || 0) + 1; });
  // Heal a scope that points at a project which no longer has formulations.
  if (A.suggestScope && !projFormCount[A.suggestScope]) A.suggestScope = '';
  const scopeProjects = (db.projects || []).filter(p => projFormCount[p.id]).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  const scopeSel = (hasGlobalCand && scopeProjects.length)
    ? `<span style="display:inline-flex;align-items:center;gap:5px;font-size:11px;color:var(--text-muted);text-transform:none;letter-spacing:0">from <select data-fl-form-dd="asis" onchange="_asmDoeGenSetSuggestScope(this.value)" data-tip="Rank variation within one project" style="font-size:11px;padding:2px 4px;border:1px solid var(--border);border-radius:4px;background:var(--dk-surface, #fff);cursor:pointer;text-transform:none"><option value="">all formulas</option>${scopeProjects.map(p => `<option value="${esc(p.id)}"${A.suggestScope === p.id ? ' selected' : ''}>${esc(p.name)} (${projFormCount[p.id]})</option>`).join('')}</select></span>`
    : '';
  const suggest = hasGlobalCand
    ? `<button type="button" class="btn btn-secondary btn-sm" onclick="_asmDoeGenSuggestFactors()" data-tip="Add the ingredients that vary most, at their observed ranges">Suggest factors</button>${scopeSel}`
    : '';
  return `<button type="button" class="btn btn-secondary btn-sm" onclick="_asmDoeGenAddFactor()">+ Add factor</button>${suggest}${bulk}`;
}

// What Suggest proposes (2026-10-10). The raw ranking (_asmDoeGenFactorCandidates,
// shared with the Design Space) scores relative spread, which lets a 0.1–0.5%
// fragrance outrank an 8–14% pigment, and across the whole library it could hand
// back ingredients from unrelated products. Here:
//   * the balance / solvent (named water, a "Solvent" role, or 40%+ and the bulk of
//     most of its formulas) is left out: it is what a base's balance or Mixture mode
//     fills, not a lever;
//   * trace and housekeeping ingredients (mean under 0.5%, or a pH-adjuster /
//     preservative / chelating / buffer / antioxidant role) go after the rest;
//   * every pick must appear together with every earlier pick in at least two
//     formulas, so the set is something you could actually make;
//   * with a base formula, only that base's ingredients are offered.
// Returns up to K candidates in pick order.
const _ASM_DOE_MINOR_ROLE = /ph[\s-]*adjust|preserv|chelat|sequest|buffer|antioxid|neutrali/i;
const _ASM_DOE_SOLVENT_ROLE = /solvent|diluent|carrier|vehicle|\bwater\b|\bq\.?\s?s\b/i;
const _ASM_DOE_WATER_NAME = /^\s*((de-?ioni[sz]ed|purified|distilled|di|demineral[iy][sz]ed|process|tap)\s+)?(water|aqua)\b/i;
function _asmDoeGenSuggestPicks(scope, K) {
  const A = _asmDoeGen;
  K = K || 5;
  const forms = Array.isArray(scope) ? scope : (db.formulations || []).filter(f => !scope || f.projectId === scope);
  let cand = _asmDoeGenFactorCandidates(scope, true);
  const base = _asmDoeBaseInfo(A);
  if (base && !base.error) {
    const ids = new Set(base.rows.map(base.idOf));
    cand = cand.filter(c => ids.has(c.id) && c.id !== base.balId);
  }
  if (A.mixtureMode && A.balanceFactorId) cand = cand.filter(c => c.id !== A.balanceFactorId);
  // Where each candidate is used, its share in each formula, and the roles it plays.
  const where = new Map(), share = new Map(), roles = new Map();
  forms.forEach(f => {
    const map = (typeof _asmIngredientMap === 'function') ? _asmIngredientMap(f) : new Map();
    let top = null; map.forEach((v, id) => { if (!top || v > top.v) top = { id, v }; });
    map.forEach((v, id) => {
      if (!where.has(id)) { where.set(id, new Set()); share.set(id, { top: 0, n: 0 }); }
      where.get(id).add(f.id);
      const sh = share.get(id); sh.n++; if (top && top.id === id) sh.top++;
    });
    (f.composition || []).forEach(c => {
      const id = c && (c.ingredientId || c.formulationId);
      if (!id) return;
      if (c.formulationId) { if (!where.has(id)) where.set(id, new Set()); where.get(id).add(f.id); }
      if (c.role) { if (!roles.has(id)) roles.set(id, []); roles.get(id).push(String(c.role)); }
    });
  });
  const ingOf = new Map((db.ingredients || []).map(i => [i.id, i]));
  const roleText = (id) => [(ingOf.get(id) || {}).function || '', ...(roles.get(id) || [])].join(' | ');
  const isSolvent = (c) => {
    if (c.isBase) return false;
    const sh = share.get(c.id);
    return _ASM_DOE_WATER_NAME.test(c.name || '') || _ASM_DOE_SOLVENT_ROLE.test(roleText(c.id))
      || (c.obs && c.obs.mean >= 40 && sh && sh.top / Math.max(1, sh.n) > 0.5);   // the bulk of most of its formulas
  };
  const isMinor = (c) => (c.obs && c.obs.mean < 0.5) || _ASM_DOE_MINOR_ROLE.test(roleText(c.id));
  const pool = cand.filter(c => !isSolvent(c));
  const ranked = [...pool.filter(c => !isMinor(c)), ...pool.filter(isMinor)];
  const together = (a, b) => { const A1 = where.get(a), B1 = where.get(b); if (!A1 || !B1) return 0; let n = 0; for (const x of A1) if (B1.has(x)) n++; return n; };
  const picks = [];
  for (const c of ranked) {
    if (picks.length >= K) break;
    if (picks.every(p => together(p.id, c.id) >= 2)) picks.push(c);
  }
  return picks;
}

function _asmDoeGenSetSuggestScope(v) {
  _asmDoeGen.suggestScope = v || '';
}

// Populate the factor list from the data: the top-ranked ingredients that vary
// across the user's formulations, each pre-set to its observed range. Mirrors the
// confirm-before-replace behaviour of "Import factors from formulation" so a user
// who has already built a factor set is never silently clobbered.
function _asmDoeGenSuggestFactors(_confirmed) {
  const scope = _asmDoeGen.suggestScope || '';
  const scopeName = scope ? (((db.projects || []).find(p => p.id === scope) || {}).name || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.861992ad3d", { defaultValue: "that project" }) : ('that project'))) : '';
  const where = scope ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.f98e080d41", { defaultValue: "in {{p0}}", p0: scopeName }) : (`in ${scopeName}`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.aefafb4a49", { defaultValue: "across your formulas" }) : ('across your formulas'));
  const cand = _asmDoeGenSuggestPicks(scope, 5);
  if (!cand.length) {
    if (typeof toast === 'function') toast(scope
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.33a97a4717", { defaultValue: "No ingredients vary across the formulas in {{p0}} yet — choose a wider scope or add factors manually.", p0: scopeName }) : (`No ingredients vary across the formulas in ${scopeName} yet — choose a wider scope or add factors manually.`))
      : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.ad6e11ad9b", { defaultValue: "No ingredients vary across your formulas yet — add factors manually." }) : ('No ingredients vary across your formulas yet — add factors manually.')));
    return;
  }
  const K = cand.length;
  const picks = cand;
  const existing = (_asmDoeGen.factors || []).filter(f => f.id);
  if (existing.length && !_confirmed) {
    if (typeof confirmDataAction === 'function') {
      confirmDataAction({
        title: 'Replace factors',
        message: `Replace your current ${existing.length} factor${existing.length === 1 ? '' : 's'} with the ${K} factor${K === 1 ? '' : 's'} that vary most ${esc(where)}?`,
        confirmLabel: 'Replace',
        onConfirm: () => _asmDoeGenSuggestFactors(true)
      });
      return;
    }
  }
  _asmDoeGen.importAmt = null;
  _asmDoeGen.factors = picks.map(c => {
    // On a base, around the base's amount (_asmDoeBaseSpan); otherwise the observed range.
    const d = _asmDoeBaseInfo(_asmDoeGen) ? _asmDoeDefaultRange(c.id) : null;
    const [lo, hi] = (d && (d.src === 'base' || d.src === 'index')) ? [d.low, d.high] : _asmDoeNiceRange(c.obs.min, c.obs.max);
    return { id: c.id, low: lo, high: hi, unit: '%' };
  });
  // A balance factor set on a now-absent ingredient would dangle — clear it.
  if (_asmDoeGen.balanceFactorId && !_asmDoeGen.factors.some(f => f.id === _asmDoeGen.balanceFactorId)) {
    _asmDoeGen.balanceFactorId = '';
  }
  _asmDoeGenPruneConstraints();
  _asmDoeGenRefreshFactors();
  _asmDoeGenRefreshDescAndParams();
  _asmDoeGenRefreshPreview();
  _asmDoeGenRefreshMixture();
  _asmDoeGenRefreshConstraints();
  _asmDoeGenRefreshSpace();
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.013b3bdc6f", { defaultValue: "Suggested {{p0}} factor{{p1}} that vary most {{p2}} and are used together{{p3}}. The main solvent or balance (what fills to 100%) is left out, and trace or pH/preservative ingredients come last. Adjust or remove any before generating.", p0: K, p1: K === 1 ? '' : 's', p2: where, p3: _asmDoeBaseInfo(_asmDoeGen) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.54ba588249", { defaultValue: ", from the base formula, each spanning half to double its amount there (at most 10 points either way)" }) : (', from the base formula, each spanning half to double its amount there (at most 10 points either way)')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.2381527b75", { defaultValue: ", each set to its observed range" }) : (', each set to its observed range')) }) : (`Suggested ${K} factor${K === 1 ? '' : 's'} that vary most ${where} and are used together${_asmDoeBaseInfo(_asmDoeGen) ? ', from the base formula, each spanning half to double its amount there (at most 10 points either way)' : ', each set to its observed range'}. The main solvent or balance (what fills to 100%) is left out, and trace or pH/preservative ingredients come last. Adjust or remove any before generating.`)));
}

function _asmDoeGenAddFactor() {
  _asmDoeGen.factors.push({ id: '', low: 0, high: 100, unit: '%' });
  _asmDoeGenRefreshFactors();
  _asmDoeGenRefreshDescAndParams();
  _asmDoeGenRefreshPreview();
  _asmDoeGenRefreshMixture();
  _asmDoeGenRefreshConstraints();
  _asmDoeGenRefreshSpace();
}
function _asmDoeGenRemoveFactor(i) {
  const removed = _asmDoeGen.factors[i];
  _asmDoeGen.factors.splice(i, 1);
  if (!_asmDoeGen.factors.length) _asmDoeGen.factors.push({ id: '', low: 0, high: 100, unit: '%' });
  // If we just removed the balance factor, clear the selection so the
  // mixture summary doesn't reference a ghost.
  if (removed && removed.id && _asmDoeGen.balanceFactorId === removed.id) {
    _asmDoeGen.balanceFactorId = '';
  }
  _asmDoeGenRepickBalance();
  if (_asmDoeGen.baseFormulaId && typeof _asmDoeGenRefreshBase === 'function') _asmDoeGenRefreshBase();
  _asmDoeGenPruneConstraints();
  _asmDoeGenRefreshFactors();
  _asmDoeGenRefreshDescAndParams();
  _asmDoeGenRefreshPreview();
  _asmDoeGenRefreshMixture();
  _asmDoeGenRefreshConstraints();
  _asmDoeGenRefreshSpace();
}

// Drop references to a factor that no longer exists. A rule left with no terms
// is removed; a ratio that loses either side is removed whole, since half a
// ratio is a bound the user never asked for.
function _asmDoeGenPruneConstraints() {
  const A = _asmDoeGen;
  const live = new Set((A.factors || []).filter(f => f.id).map(f => f.id));
  const dead = (t) => !live.has(t.id);
  const deadGroups = new Set();
  (A.constraints || []).forEach(c => {
    if (c.ratioGroup && (c.terms || []).some(dead)) deadGroups.add(c.ratioGroup);
  });
  const before = (A.constraints || []).length;
  A.constraints = (A.constraints || [])
    .filter(c => !(c.ratioGroup && deadGroups.has(c.ratioGroup)))
    .map(c => ({ ...c, terms: (c.terms || []).filter(t => live.has(t.id)) }))
    .filter(c => (c.terms || []).length);
  return before - A.constraints.length;
}
function _asmDoeGenRefreshFactors() {
  // A base balance that has just become a factor can't be both: hand the balance to
  // the next-largest held row.
  const _A = _asmDoeGen;
  if (_A.baseFormulaId && _A.baseBalanceId && (_A.factors || []).some(f => f.id === _A.baseBalanceId)) {
    _A.baseBalanceId = _asmDoeBaseDefaultBalance(_A);
  }
  if (_A.baseFormulaId) { try { _asmDoeGenRefreshBase(); } catch (_) {} }
  const el = document.getElementById('asm-doegen-factors');
  if (el) el.innerHTML = _asmDoeGenFactorsHtml();
  // The action row is a sibling, so refresh it too — its bulk "Use observed for
  // all" link is gated on the current factor set and would otherwise go stale.
  const acts = document.getElementById('asm-doegen-factor-actions');
  if (acts) acts.innerHTML = _asmDoeGenFactorActionsHtml();
  const c = document.getElementById('asm-doegen-faccount');
  if (c) c.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.text.assigned.f0ab770c2d", { defaultValue: "({{p0}} defined)", p0: _asmDoeGen.factors.length }) : (`(${_asmDoeGen.factors.length} defined)`));
}
function _asmDoeGenRefreshDescAndParams() {
  const d = document.getElementById('asm-doegen-desctext');
  if (d) d.innerHTML = _asmDoeGenDescText();
  const p = document.getElementById('asm-doegen-params');
  if (p) p.innerHTML = _asmDoeGenParamsHtml();
}
// The "· next DOE-013" beside Name prefix follows the prefix as it is typed.
function _asmDoeGenRefreshNextName() {
  const el = document.getElementById('asm-doegen-nextname');
  if (el) el.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.text.assigned.e774567e6a", { defaultValue: "· next {{p0}}", p0: _asmDoeRunName(_asmDoeGen.namePrefix, _asmDoeNameStart(_asmDoeGen.namePrefix), 0, 1) }) : ('· next ' + _asmDoeRunName(_asmDoeGen.namePrefix, _asmDoeNameStart(_asmDoeGen.namePrefix), 0, 1)));
  // The run preview's names and the "Will create" line follow it too (DF-1214b #10: they kept "DOE-031").
  clearTimeout(_asmDoeGenRefreshNextName._t);
  _asmDoeGenRefreshNextName._t = setTimeout(() => {
    try { _asmDoeGenRefreshPreview(); } catch (_) {}
    document.querySelectorAll('[data-doe-runtable]').forEach(t => {
      let o = {}; try { o = JSON.parse(t.dataset.opts || '{}'); } catch (_) {}
      t.outerHTML = _asmDoeRunTableHtml(o);
    });
  }, 250);
}
function _asmDoeGenRefreshPreview() {
  const el = document.getElementById('asm-doegen-preview');
  if (el) el.innerHTML = _asmDoeGenPreviewText();
  const lv = document.getElementById('asm-doegen-levels');
  if (lv) lv.textContent = _asmDoeLevelsText(_asmDoeGen);
  if (el) el.classList.toggle('asm-doe-preview-blocked', !!_asmDoeBlockingIssues(_asmDoeGen).length);
  document.querySelectorAll('.asm-doegen-generate').forEach(gen => { gen.className = _asmDoeGenerateBtnClass(); gen.setAttribute('data-tip', _asmDoeGenerateBtnTip()); });
}

// ---- Design generators (return array of {ingredientId: value} rows) ----
// Each generator returns rows of factor-value maps; downstream we slot
// them into composition entries and create formulations.

// Plackett-Burman matrices for N runs ∈ {4, 8, 12, 16, 20}. The first
// row is the "generator" vector from Plackett & Burman (1946); each
// subsequent row is the previous shifted by 1 position (cyclic); the
// final Nth row is all -1. Supports k ≤ N-1 factors.
const _ASM_PB_GENERATORS = {
  4:  '+ + -',
  8:  '+ + + - + - -',
  12: '+ + - + + + - - - + -',
  16: '+ + + + - + - + + - - + - - -',
  20: '+ + - - + + + + - + - + - - - - + + -',
};
function _asmDoeGenPlackettBurman(factors) {
  const k = factors.length;
  const N = [4, 8, 12, 16, 20].find(n => n > k);
  if (!N) return [];  // > 19 factors not supported
  const gen = _ASM_PB_GENERATORS[N].split(/\s+/).map(s => s === '+' ? 1 : -1);
  const runs = [];
  // First N-1 rows: cyclic shifts of the generator
  for (let r = 0; r < N - 1; r++) {
    const row = {};
    factors.forEach((f, j) => {
      const sign = gen[((j - r) % (N - 1) + (N - 1)) % (N - 1)];
      row[f.id] = sign === 1 ? +f.high : +f.low;
    });
    runs.push(row);
  }
  // Final all-low row
  const last = {};
  factors.forEach(f => { last[f.id] = +f.low; });
  runs.push(last);
  return runs;
}

// Simplex-Lattice mixture {k, m}: enumerate all integer compositions
// of m into k non-negative parts, divide by m to get proportions in
// [0,1] summing to 1, then linearly map to each factor's [low, high].
// Returns (k + m - 1 choose m) rows. Designed for ingredient ID-keyed
// rows so it slots into the existing _asmDoeGenSubmit dispatch.
function _asmDoeGenSimplexLattice(factors, degree) {
  // Defensive: zero-factor input recurses forever (the composition()
  // helper never hits its slots===1 base case). The Submit path guards
  // against empty factors before reaching here, but direct callers
  // (tests, MCP, future API) deserve a safe return value.
  if (!factors.length) return [];
  const k = factors.length;
  const m = Math.max(2, degree | 0);
  const runs = [];
  // L-pseudocomponents: each component is its low plus a share p of what the lows
  // leave, so every row sums to 100 and stays above its lows. (Mapping p onto each
  // factor's own low–high made rows sum to 80–100, and the rounding then pushed the
  // gap onto one component, past its high.) Highs are checked by
  // _asmDoeSimplexShortfall before this runs. With all lows 0 it is the plain 100·p.
  const lows = factors.map(f => Math.max(0, +f.low || 0));
  const R = 100 - lows.reduce((a, b) => a + b, 0);
  if (R <= 0) return [];
  const composition = (slots, remaining, prefix) => {
    if (slots === 1) {
      const tail = [...prefix, remaining];
      const row = {};
      factors.forEach((f, idx) => {
        const p = tail[idx] / m;
        row[f.id] = +(lows[idx] + R * p).toFixed(4);
      });
      runs.push(row);
      return;
    }
    for (let v = 0; v <= remaining; v++) composition(slots - 1, remaining - v, [...prefix, v]);
  };
  composition(k, m, []);
  return runs;
}

function _asmDoeGenFullFactorial(factors, levels) {
  if (levels > 2) return factors.reduce((runs, f) => _asmDoeLevelVals(f, levels).flatMap(v => runs.map(r => ({ ...r, [f.id]: v }))), [{}]);
  const k = factors.length;
  const N = Math.pow(2, k);
  const runs = [];
  for (let i = 0; i < N; i++) {
    const row = {};
    factors.forEach((f, j) => {
      const bit = (i >> j) & 1;
      row[f.id] = bit ? +f.high : +f.low;
    });
    runs.push(row);
  }
  return runs;
}

// `inscribed`: the axial points sit AT low/high and the cube shrinks to ±1/α inside, so
// no run leaves the range (the classic placement puts the axial points α × beyond it,
// which can mean a negative amount or a share over 100% — _asmDoeCcdOverflow).
function _asmDoeGenCCD(factors, alpha, centerPoints, inscribed) {
  const k = factors.length;
  const centers    = factors.map(f => (+f.low + +f.high) / 2);
  const halfRanges = factors.map(f => (+f.high - +f.low) / 2);
  const a = +alpha || 1;
  const cube = inscribed
    ? factors.map((f, i) => ({ ...f, low: centers[i] - halfRanges[i] / a, high: centers[i] + halfRanges[i] / a }))
    : factors;
  const axial = inscribed ? 1 : a;
  const runs = [..._asmDoeGenFullFactorial(cube)];
  // Axial points: each factor at ±alpha, others at center
  for (let j = 0; j < k; j++) {
    [-axial, +axial].forEach(sign => {
      const row = {};
      factors.forEach((f, idx) => {
        row[f.id] = centers[idx] + (idx === j ? sign * halfRanges[idx] : 0);
      });
      runs.push(row);
    });
  }
  // Center replicates
  for (let c = 0; c < centerPoints; c++) {
    const row = {};
    factors.forEach((f, idx) => { row[f.id] = centers[idx]; });
    runs.push(row);
  }
  return runs;
}

function _asmDoeGenBBD(factors, centerPoints) {
  const k = factors.length;
  if (k < 3 || k > 5) return [];
  const centers    = factors.map(f => (+f.low + +f.high) / 2);
  const halfRanges = factors.map(f => (+f.high - +f.low) / 2);
  const runs = [];
  // For each pair (i,j), 2×2 design at those two factors, others at center
  for (let i = 0; i < k; i++) {
    for (let j = i + 1; j < k; j++) {
      [[1,1],[1,-1],[-1,1],[-1,-1]].forEach(sg => {
        const row = {};
        factors.forEach((f, idx) => {
          if (idx === i)       row[f.id] = centers[idx] + sg[0] * halfRanges[idx];
          else if (idx === j)  row[f.id] = centers[idx] + sg[1] * halfRanges[idx];
          else                 row[f.id] = centers[idx];
        });
        runs.push(row);
      });
    }
  }
  for (let c = 0; c < centerPoints; c++) {
    const row = {};
    factors.forEach((f, idx) => { row[f.id] = centers[idx]; });
    runs.push(row);
  }
  return runs;
}

function _asmDoeGenLHS(factors, nRuns, seed) {
  // Mulberry32 PRNG. seed=0 is a perfectly valid initial state for this
  // generator (the +0x6D2B79F5 step prevents the all-zero cycle), so we
  // must NOT collapse it to 1 — that would make seed=0 and seed=1
  // produce identical designs and silently confuse anyone trying to
  // tell their LHS runs apart. Only fall back to 1 for genuinely
  // unusable inputs (NaN, undefined, null, '').
  let s = Number.isFinite(+seed) ? (+seed | 0) : 1;
  const rng = () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const runs = Array.from({ length: nRuns }, () => ({}));
  factors.forEach(f => {
    const lo = +f.low, hi = +f.high;
    const w = (hi - lo) / nRuns;
    // One random point per bin
    const pts = Array.from({ length: nRuns }, (_, i) => lo + w * (i + rng()));
    // Fisher–Yates shuffle so bin order is randomized across factors
    for (let i = nRuns - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pts[i], pts[j]] = [pts[j], pts[i]];
    }
    pts.forEach((v, i) => { runs[i][f.id] = v; });
  });
  return runs;
}

function _asmDoeRandomOrder(A) { return (A && A.runOrder) !== 'design'; }
// PURE. The runs in a random order, the same one each time for the same runs, so Preview, the confirm, and what is
// created agree.
function _asmDoeShuffleRuns(runs) {
  let s = 2166136261;
  JSON.stringify(runs).split('').forEach(c => { s = Math.imul(s ^ c.charCodeAt(0), 16777619); });
  const rng = () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = runs.slice();
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

// ---- Submit: validate, generate, create formulations ----
// `_preview` runs the entire design path but stops before creating anything,
// handing the runs to the plot instead. Same code, so what you preview is
// exactly what you would get — a preview built from a parallel implementation
// would eventually diverge from the real one and mislead precisely when trusted.
function _asmDoeGenSubmit(_confirmed, _onSuccess, _preview) {
  const A = _asmDoeGen;
  _asmDoeClampParams(A, false);   // every number in range before any loop runs (36c)
  // Pro gate — full-factorial is Free; every other design is Pro.
  if (A.designType !== 'full' && !hasFeature('doe.generator.advanced')) {
    proUpsell('doe.generator.advanced');
    return false;
  }
  const valid = A.factors.filter(f => f.id && Number.isFinite(parseFloat(f.low)) && Number.isFinite(parseFloat(f.high)));
  if (!valid.length && !_asmDoeFollowAlone(A)) { return _asmDoeRefuse((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.b3ee8774a1", { defaultValue: "Pick at least one factor with low + high values." }) : ('Pick at least one factor with low + high values.')), 2); }
  // A new project typed in the quick-add but not yet created (Jun 16 Dec: "when a new project is created, create runs
  // put new formulas in the new project"): the runs go there. Created only when the runs are, so Cancel leaves none.
  let _newProj = '';
  if (!_preview && A._quickAddProject) {
    _newProj = (document.getElementById('asm-doegen-newproj-name')?.value || A._newProjName || '').trim();
    if (!_newProj) return _asmDoeRefuse((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.414e84423e", { defaultValue: "Name the new project in step 5, or Cancel it to file the runs elsewhere." }) : ('Name the new project in step 5, or Cancel it to file the runs elsewhere.')), 5);
    A._newProjName = _newProj;
    A._newProjLead = (document.getElementById('asm-doegen-newproj-lead')?.value || A._newProjLead || '').trim();
  }
  // Reject duplicate ingredients — picking the same one twice would
  // generate two composition rows for the same ingredient per formulation.
  const idCounts = {};
  valid.forEach(f => { idCounts[f.id] = (idCounts[f.id] || 0) + 1; });
  const dups = Object.entries(idCounts).filter(([_, n]) => n > 1).map(([id]) => _asmDoeEntityName(id));
  if (dups.length) {
    return _asmDoeRefuse((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.5f1f289479", { defaultValue: "Cannot generate — these factors are picked more than once: {{p0}} Remove the duplicates first.", p0: dups.map(n => '• ' + n).join('\n') }) : (`Cannot generate — these factors are picked more than once:\n\n${dups.map(n => '• ' + n).join('\n')}\n\nRemove the duplicates first.`)), 2);
  }
  // Coerce numerics
  const factors = valid.map(f => ({ ...f, low: +f.low, high: +f.high, unit: f.unit || '%' }));

  // NOTE: base/ingredient confounding is NOT blocked here. Two premixes that share
  // a carrier (water, etc.) are a normal mixture-of-mixtures study, and blocking
  // them made sub-formula DOE impossible. The one genuine alias — an ingredient
  // dosed BOTH on its own and inside a base — is surfaced as a non-blocking warning
  // above the design-space plot (_asmDoeConfoundingIssue), so the user is informed
  // but free to proceed. See that helper for the reasoning.

  // Block degenerate factors (low === high) up front — every generator
  // would happily produce N identical rows for these, which is never
  // what the user wanted and silently wastes the budget.
  // Provably-impossible regions are refused BEFORE generating anything. This is
  // the one case where "fix it" is the only honest answer: no point anywhere in
  // the factor box satisfies the rule, so there is no design to salvage and no
  // subset worth offering. Interval arithmetic proves it (see
  // _asmDoeConstraintVerdict), so this never fires on a merely-narrow region.
  //
  // It runs HERE, ahead of the generators, because it only needs the factor
  // ranges and the rules — both known now. Downstream each generator fails in
  // its own dialect and returns first: a factorial filtered to nothing hit the
  // generic "produced no runs (Box-Behnken needs 3-5 factors)", and D-optimal
  // reported rules "pulling opposite ways" when a single rule simply sat
  // outside its factor's range. Same impossible rule, three different messages,
  // only one of them true. Proving it up front gives every design type the
  // message that names the rule and the range it can actually reach.
  {
    const _rep = _asmDoeFeasibilityReport(A);
    if (_rep && _rep.impossible && _rep.impossible.length) {
      const nameOf = (id) => _asmDoeEntityName(id);
      const x = _rep.impossible[0];
      return _asmDoeRefuse((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.41f3fe1f0a", { defaultValue: "Impossible rule: {{p0}} — the reachable range is {{p1}} to {{p2}}. Widen a factor range or relax the rule.", p0: _asmDoeConstraintShort(x.c, nameOf, (_asmDoeGen.factors || []).filter(f => f.id).length), p1: +x.lo.toFixed(3), p2: +x.hi.toFixed(3) }) : (`Impossible rule: ${_asmDoeConstraintShort(x.c, nameOf, (_asmDoeGen.factors || []).filter(f => f.id).length)} — the reachable range is ${+x.lo.toFixed(3)} to ${+x.hi.toFixed(3)}. Widen a factor range or relax the rule.`)), 2);
    }
  }

  const zeroRange = factors.filter(f => f.low === f.high);
  if (zeroRange.length) {
    const names = zeroRange.map(f => _asmDoeEntityName(f.id));
    return _asmDoeRefuse((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.44720f0134", { defaultValue: "These factors have identical Low and High, so the design would have no variation on them: {{p0}} Widen each Low/High range before generating.", p0: names.map(n => '• ' + n).join('\n') }) : (`These factors have identical Low and High, so the design would have no variation on them:\n\n${names.map(n => '• ' + n).join('\n')}\n\nWiden each Low/High range before generating.`)), 2);
  }

  // Negative bounds (any design) and impossible/empty mixture regions (a
  // component over 100%, lows summing over 100, highs summing under 100) are
  // blocked here rather than silently producing a design with no valid blends.
  // The near-empty case is a warning only (surfaced live above the plot), not a
  // block — a thin region is unusual but still legitimately generatable.
  {
    const issue = _asmDoeMixtureFeasibilityIssue({ ...A, factors });
    if (issue && issue.level === 'error') return _asmDoeRefuse(issue.msg, 2);
  }
  // CCD axial points past 0 / 100%, a Simplex-Lattice the ranges can't hold, a base
  // formula that can't be used (2026-10-10).
  {
    const err = _asmDoeDesignIssues({ ...A, factors }).find(x => x.level === 'error');
    if (err) return _asmDoeRefuse(err.msg, err.step || 2);
  }
  const _base = _asmDoeBaseInfo(A);   // validated above: no error when set
  const _baseF = _base && A.baseFormulaId ? (db.formulations || []).find(x => x.id === A.baseFormulaId) : null;
  const _baseLabel = _baseF && _baseF.label && Object.keys(_baseF.label).length ? _baseF.label : null;
  // A run is a piece of the same product: it keeps the base's fill, so its counted parts (1 wick per candle) count per
  // piece of a batch, not once per batch (28x). A base written by weight with counted parts is one piece of product
  // (27c): its mixed weight becomes the run's fill (2,721.6 g with 12 wicks reads as it did).
  const _baseFillSrc = _baseF && _baseF.pricing && _baseF.pricing.fill;
  const _baseFill = (_baseFillSrc && parseFloat(_baseFillSrc.value) > 0) ? { ..._baseFillSrc }
    : (_base && _base.converted && _base.converted.totalG > 0 && (_base.carry || []).length ? { value: +(+_base.converted.totalG).toFixed(3), unit: 'g' } : null);

  // ---- Mixture mode handling ----
  // In mixture mode we generate the design over the NON-balance factors
  // only, then auto-fill the balance per row as 100 − sum(others) so
  // every recipe sums to exactly 100%. Rows whose balance would fall
  // outside [0, 100] are dropped (with a warning if many are dropped).
  let balanceFactor = null;
  let controlledFactors = factors;
  // Set when the design itself already produced rows summing to the mixture
  // total (a Scheffé D-optimal design does), so the balance fill below is
  // skipped rather than re-deriving a component that is already correct.
  let mixtureHandled = false;
  if (_asmDoeNeedsBalanceFactor(A) && !_base) {
    if (!A.balanceFactorId) { return _asmDoeRefuse((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.e322d1b783", { defaultValue: "Mixture mode is on — pick a balance factor (the one that absorbs the slack)." }) : ('Mixture mode is on — pick a balance factor (the one that absorbs the slack).')), 2); }
    balanceFactor = factors.find(f => f.id === A.balanceFactorId);
    if (!balanceFactor) { return _asmDoeRefuse((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.d7ea41bf51", { defaultValue: "The balance factor you picked is not in the factor list." }) : ('The balance factor you picked is not in the factor list.')), 2); }
    controlledFactors = factors.filter(f => f.id !== A.balanceFactorId);
    if (!controlledFactors.length) {
      return _asmDoeRefuse((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.fd65e12067", { defaultValue: "Mixture mode needs at least one non-balance factor." }) : ('Mixture mode needs at least one non-balance factor.')), 2);
    }
    const sumLow  = controlledFactors.reduce((s, f) => s + f.low, 0);
    const sumHigh = controlledFactors.reduce((s, f) => s + f.high, 0);
    if (sumLow > 100) {
      return _asmDoeRefuse((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.fb08c01286", { defaultValue: "Mixture mode: sum of controlled-factor LOW values is {{p0}}% (> 100%). No room for the balance factor.", p0: sumLow.toFixed(1) }) : (`Mixture mode: sum of controlled-factor LOW values is ${sumLow.toFixed(1)}% (> 100%). No room for the balance factor.`)), 2);
    }
    if (sumHigh < 0) {
      return _asmDoeRefuse((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.15336a1e9a", { defaultValue: "Mixture mode: sum of controlled-factor HIGH values is {{p0}}% (< 0%).", p0: sumHigh.toFixed(1) }) : (`Mixture mode: sum of controlled-factor HIGH values is ${sumHigh.toFixed(1)}% (< 0%).`)), 2);
    }
  }

  // Simplex-Lattice is intrinsically a mixture design — its rows
  // already sum to 1 across all factors. Combining it with the
  // balance-factor mixture mode would double-constrain. Reject up
  // front so the user can pick exactly one.
  if (A.designType === 'simplex' && A.mixtureMode) {
    return _asmDoeRefuse((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.df59daad56", { defaultValue: "Simplex-Lattice is itself a mixture design — turn off balance-factor mixture mode, or pick a non-mixture design type if you want to use the balance factor." }) : ('Simplex-Lattice is itself a mixture design — turn off balance-factor mixture mode, or pick a non-mixture design type if you want to use the balance factor.')), 1);
  }
  // Refuse an oversized design BEFORE generating it: a 2^k factorial on many
  // factors is itself millions of rows (36c).
  {
    const est = _asmDoeEstimateRuns(A, controlledFactors.length) * Math.max(1, +A.replicates || 1);
    if (est > ASM_DOE_MAX_FORMULAS) return _asmDoeRefuse(_asmDoeTooManyMsg(est), 3);
  }
  let runs = [];
  try {
    if (!controlledFactors.length) runs = [{}];   // the index alone: one run at each of its levels (below)
    else if (A.designType === 'full') runs = _asmDoeGenFullFactorial(controlledFactors, _asmDoeLevels(A));
    else if (A.designType === 'pb') runs = _asmDoeGenPlackettBurman(controlledFactors);
    else if (A.designType === 'ccd') runs = _asmDoeGenCCD(controlledFactors, +A.alpha || 1.682, +A.centerPoints || 0, !!A.ccdInscribed);
    else if (A.designType === 'bbd') runs = _asmDoeGenBBD(controlledFactors, +A.centerPoints || 0);
    // Propagate the user's seed faithfully — `+A.seed || 1` would coerce
    // seed=0 to 1 and make it produce the same design as seed=1 (silently
    // confusing). The generator handles its own NaN/undefined fallback.
    else if (A.designType === 'lhs') runs = _asmDoeGenLHS(controlledFactors, Math.max(2, +A.nRuns || 12), Number.isFinite(+A.seed) ? +A.seed : 1);
    else if (A.designType === 'simplex') runs = _asmDoeGenSimplexLattice(controlledFactors, Math.max(2, +A.simplexDegree || 3));
    else if (A.designType === 'dopt') {
      // A Scheffé model spans ALL components, balance included: the simplex
      // search enforces Σ = 100 directly, so substituting the balance out would
      // remove a degree of freedom the model still carries and double-count the
      // very constraint that makes it a mixture. Process models keep the
      // substitution and design over the free factors, exactly as before.
      const mixModel = _asmDoeIsMixtureModel(A.doptModel);
      const doptFactors = mixModel ? factors : controlledFactors;
      // The balance-derived Σ(controlled) ≤ 100 rule exists only to stand in for
      // the mixture total. On the simplex that total is structural, so passing it
      // as well would constrain the design twice.
      const doptCons = mixModel
        ? (A.constraints || []).filter(c => (c.terms || []).length)
        : _asmDoeEffectiveConstraints(A);
      const res = _asmDoeGenDOptimal(doptFactors, Math.max(2, +A.doptRuns || 12),
                                     A.doptModel || 'quadratic-int', doptCons,
                                     { existing: mixModel ? [] : _asmDoeAugmentRuns(A.doptAugmentFrom),
                                       total: mixModel ? 100 : undefined });
      if (res.error) { toast(res.error); return false; }
      if (res.warning) toast(res.warning);
      _asmDoeGen._lastDEff = res.dEff;
      // Two separate facts: is the number on the relative scale, and is it a
      // mixture (which changes only the WORDING of why). A constrained process
      // design is relative but not a mixture.
      _asmDoeGen._lastDEffRelative = !!res.relative;
      _asmDoeGen._lastDEffMixture = !!res.mixture;
      _asmDoeGen._lastDEffAbsolute = Number.isFinite(res.dEffAbsolute) ? res.dEffAbsolute : null;
      const toRow = (vec) => {
        const row = {};
        doptFactors.forEach((f, j) => { row[f.id] = vec[j]; });
        return row;
      };
      runs = res.runs.map(toRow);
      _asmDoeGen._lastRuns = runs.map(r => ({ ...r }));
      // A Scheffé design already sums to 100 on every row, so the balance fill
      // below must not run again over it.
      if (mixModel) mixtureHandled = true;
    }
  } catch (e) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.9e9dcda339", { defaultValue: "Design generation failed: {{p0}}", p0: e?.message || e }) : ('Design generation failed: ' + (e?.message || e))));
    return false;
  }
  if (!runs.length) { return _asmDoeRefuse((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.eab85d791c", { defaultValue: "Design produced no runs — check parameters (Box-Behnken needs 3-5 factors)." }) : ('Design produced no runs — check parameters (Box-Behnken needs 3-5 factors).')), 3); }
  // Keep the generated points so the design-space plot can show WHERE the design
  // actually landed — for every design type, not just D-optimal.
  _asmDoeGen._lastRuns = runs.map(r => ({ ...r }));

  // ---- Feasibility gate -----------------------------------------------------
  // Fill the balance, then test every run against the balance's own [0,100]
  // bounds AND every constraint, in one pass with one message.
  //
  // On dropping: classical designs cannot honour arbitrary constraints. A
  // factorial's corners are exactly the points a constraint cuts, and the
  // orthogonality that makes a factorial worth choosing is a property of the
  // COMPLETE point set — filtering leaves a subset with unknown aliasing, not a
  // smaller factorial. So the confirm below states that consequence instead of
  // asking a routine-sounding "drop out-of-bounds runs?".
  //
  // We still allow proceeding. Refusing outright would make constraints
  // unusable with every design we currently ship, which is worse than an
  // informed choice. D-optimal generates INSIDE the region and never reaches
  // this path; for the classical types, dropping is still the only way to
  // combine constraints with the design at all.
  const _effCons = _asmDoeEffectiveConstraints(A).filter(c => (c.terms || []).length);
  // Reset before the filter decides whether to run at all: when there is
  // nothing to filter against, the block below is skipped entirely.
  _asmDoeGen._lastDropped = 0;
  // A Scheffé design already carries every component at a value that sums to
  // 100, so re-deriving the balance from the others would overwrite a real
  // designed level with an arithmetic leftover.
  if (balanceFactor && !mixtureHandled) {
    runs = runs.map(row => {
      const sum = controlledFactors.reduce((s, f) => s + (+row[f.id] || 0), 0);
      return { ...row, [balanceFactor.id]: 100 - sum };
    });
  }
  // Base formula: the balance row takes what the held rows and the factors leave.
  const _baseBalId = (_base && _base.balId) || '';
  // The reacting partner first (hardener, lye): its amount per run keeps the base's index; the balance then takes the rest.
  const _followId = (_base && _base.followId) || '';
  let _followMiss = 0;
  if (_followId) {
    const _lv = _base.follow.levels || [];
    if (_lv.length > 1) {
      if (runs.length * _lv.length > ASM_DOE_MAX_FORMULAS) return _asmDoeRefuse(_asmDoeTooManyMsg(runs.length * _lv.length), 3);
      runs = runs.flatMap(r => _lv.map(v => ({ ...r, _rx: v })));   // the index as a factor: every run at each level
    }
    runs = runs.map(row => {
      const a = _asmDoeFollowAmount(_base, row, factors);
      if (a == null) { _followMiss++; return { ...row, [_followId]: NaN }; }
      return { ...row, [_followId]: a };
    });
  }
  const _fo = (row) => (_followId ? (Number(row[_followId]) || 0) : 0);
  if (_baseBalId) {
    runs = runs.map(row => ({ ...row, [_baseBalId]: _asmDoeBalAmount(_base, row, factors, _fo(row)) }));
  }
  if ((balanceFactor && !mixtureHandled) || _baseBalId || _followId || _effCons.length) {
    const before = runs.length;
    const why = new Map();
    const bump = (k) => why.set(k, (why.get(k) || 0) + 1);
    const nameOf = (id) => _asmDoeEntityName(id);
    const balName = balanceFactor ? nameOf(balanceFactor.id) : '';
    runs = runs.filter(row => {
      if (balanceFactor) {
        const b = row[balanceFactor.id];
        if (!Number.isFinite(b) || b < -_ASM_CONSTRAINT_TOL || b > 100 + _ASM_CONSTRAINT_TOL) {
          bump(`${balName} outside 0–100%`); return false;
        }
      }
      if (_followId && !Number.isFinite(row[_followId])) { bump(`${_base.follow.name} can't hold the index`); return false; }
      if (_baseBalId) {
        const b = row[_baseBalId];
        if (!Number.isFinite(b) || b < -_ASM_CONSTRAINT_TOL || b > 100 + _ASM_CONSTRAINT_TOL) {
          bump(`${_base.balName} (base balance) outside 0–100%`); return false;
        }
      }
      if (_effCons.length) {
        const r = _asmDoeFeasible(row, _effCons);
        if (!r.ok) { r.failed.forEach(f => bump(_asmDoeConstraintLabel(f.constraint, nameOf))); return false; }
      }
      return true;
    });
    const dropped = before - runs.length;
    _asmDoeGen._lastDropped = dropped;
    if (!runs.length) {
      const top = [...why.entries()].sort((a, b) => b[1] - a[1])[0];
      return _asmDoeRefuse((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.6975122327", { defaultValue: "No run satisfies your rules — every one of the {{p0}} generated points was rejected{{p1}}. Widen a factor range or relax a rule.", p0: before, p1: top ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.call.2f7db12993", { defaultValue: "(mostly: {{p0}})", p0: top[0] }) : (` (mostly: ${top[0]})`)) : '' }) : (`No run satisfies your rules — every one of the ${before} generated points was rejected${top ? ` (mostly: ${top[0]})` : ''}. Widen a factor range or relax a rule.`)), 2);
      
    }
    if (dropped > 0 && !_confirmed) {
      const pct = (dropped / before * 100).toFixed(0);
      const reasons = [...why.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)
        .map(([k, n]) => `  • ${esc(k)} — ${n} run${n === 1 ? '' : 's'}`).join('\n');
      const label = ({ full: 'full factorial', ccd: 'central composite', bbd: 'Box-Behnken',
                       pb: 'Plackett-Burman', lhs: 'Latin hypercube', simplex: 'simplex-lattice',
                       dopt: 'D-optimal' })[A.designType] || _asmDoeLabel(A.designType);
      confirmDataAction({
        title: 'Design does not fit your constraints',
        message: `${dropped} of ${before} runs (${pct}%) violate your rules:\n\n${reasons}\n\n` +
          `Dropping them leaves ${runs.length} runs — but this is no longer a ${label}. ` +
          `Its balance and orthogonality come from the complete set of points, so what remains is a subset ` +
          `with unknown aliasing: some effects you meant to separate may no longer be separable.\n\n` +
          _asmDoeDropAdvice(factors, balanceFactor, why, typeof hasFeature === 'function' && hasFeature('doe.generator.advanced')),
        confirmLabel: `Continue with ${runs.length} runs`,
        danger: true,
        onConfirm: () => _asmDoeGenSubmit(true, _onSuccess),
      });
      return false;
    }
  }

  // The same ceiling on the real count (a mixture fill or D-optimal budget can
  // differ from the estimate).
  if (runs.length * Math.max(1, +A.replicates || 1) > ASM_DOE_MAX_FORMULAS) {
    return _asmDoeRefuse(_asmDoeTooManyMsg(runs.length * Math.max(1, +A.replicates || 1)), 3);
  }
  // Replicates
  if (A.replicates > 1) {
    const expanded = [];
    runs.forEach(r => { for (let i = 0; i < A.replicates; i++) expanded.push({ ...r }); });
    runs = expanded;
  }
  // Round to what will actually be stored BEFORE the modal, the preview and the
  // creation loop each read `runs` — see _asmDoeQuantizeMixtureRuns.
  if (_asmDoeIsMixtureDesign(A) && !_base) {
    runs = _asmDoeQuantizeMixtureRuns(runs, (A.factors || []).filter(f => f.id), A.balanceFactorId, 100);
    _asmDoeGen._lastRuns = runs.map(r => ({ ...r }));
  } else if (_baseBalId) {
    // Round the factors to what is stored, then let the balance close the total exactly. Runs written by weight keep
    // more of the %, so 150 g goes out as 150 g.
    const _dp = _asmDoeBasisOf(A, _base).kind === 'wt' ? 3 : 6;
    runs = runs.map(r => {
      const out = { ...r };
      factors.forEach(f => { const v = Number(out[f.id]); if (Number.isFinite(v)) out[f.id] = +v.toFixed(_dp); });
      out[_baseBalId] = +_asmDoeBalAmount(_base, out, factors, _fo(out)).toFixed(_dp);
      return out;
    });
    _asmDoeGen._lastRuns = runs.map(r => ({ ...r }));
  }
  // The choice crossed with the design: every run once per ingredient picked for the row (the base's own first).
  const _swap = _base ? _asmDoeSwapInfo(A, _base) : null;
  if (_swap) {
    if (runs.length * _swap.ids.length > ASM_DOE_MAX_FORMULAS) return _asmDoeRefuse(_asmDoeTooManyMsg(runs.length * _swap.ids.length), 3);
    runs = runs.flatMap(r => _swap.ids.map(id => ({ ...r, _swap: id })));
    _asmDoeGen._lastRuns = runs.map(r => ({ ...r }));
  }
  // Numbered in the order to make them (dogfood 28 Dec: 27 runs went salt low to high, so anything that drifted over the
  // week, room or operator or instrument, would have read as salt). Last, so replicates and choices are spread out too.
  if (_asmDoeRandomOrder(A)) {
    runs = _asmDoeShuffleRuns(runs);
    _asmDoeGen._lastRuns = runs.map(r => ({ ...r }));
  }
  if (!_confirmed) {
    const _many = runs.length > 500;
    _asmDoeGen._lastRuns = runs.map(r => ({ ...r }));   // so the table can render
    showModal(
      (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.dialog.modal.4445ae2680", { defaultValue: "<img class=\"svg-icon\" src=\"icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e\" alt=\"\"> Create {{p0}} formula{{p1}}?", p0: runs.length, p1: runs.length === 1 ? '' : 's' }) : (`<img class="svg-icon" src="icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e" alt=""> Create ${runs.length} formula${runs.length === 1 ? '' : 's'}?`)),
      (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.dialog.modal.906f92d50e", { defaultValue: "<div style=\"font-size:12.5px;color:var(--dk-text-2, #334155);line-height:1.55;margin-bottom:8px\"> These runs will be added to your formula library as <strong>{{p0}}</strong> drafts{{p1}}{{p2}}.{{p3}}{{p4}} Nothing is created until you confirm. </div> {{p5}} {{p6}}", p0: esc(_asmDoeLabel(A.designType)), p1: _newProj ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.dialog.modal.36e9616fcd", { defaultValue: "in a new project, <strong>{{p0}}</strong>", p0: esc(_newProj) }) : (` in a new project, <strong>${esc(_newProj)}</strong>`)) : A.projectId ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.dialog.modal.e7220c3cbf", { defaultValue: "in <strong>{{p0}}</strong>", p0: esc(((db.projects || []).find(p => p.id === A.projectId) || {}).name || '') }) : (` in <strong>${esc(((db.projects || []).find(p => p.id === A.projectId) || {}).name || '')}</strong>`)) : '', p2: _base ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.dialog.modal.c65ba5a771", { defaultValue: ", each built on <strong>{{p0}}</strong>{{p1}}{{p2}}", p0: esc(_base.name), p1: _base.followId ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.dialog.modal.4e92ea0864", { defaultValue: "with {{p0}} keeping {{p1}}", p0: esc(_base.follow.name), p1: esc(_asmDoeFollowWhat(_base.follow)) }) : (` with ${esc(_base.follow.name)} keeping ${esc(_asmDoeFollowWhat(_base.follow))}`)) : '', p2: _baseBalId ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.dialog.modal.237d5ebf99", { defaultValue: "{{p0}} with {{p1}} filling {{p2}}", p0: _base.followId ? ',' : '', p1: esc(_base.balName), p2: _base.oils ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.dialog.modal.b6ea58edbd", { defaultValue: "the oils to their weight" }) : ('the oils to their weight')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.dialog.modal.6f673faeb2", { defaultValue: "it to 100%" }) : ('it to 100%')) }) : (`${_base.followId ? ',' : ''} with ${esc(_base.balName)} filling ${_base.oils ? 'the oils to their weight' : 'it to 100%'}`)) : '' }) : (`, each built on <strong>${esc(_base.name)}</strong>${_base.followId ? ` with ${esc(_base.follow.name)} keeping ${esc(_asmDoeFollowWhat(_base.follow))}` : ''}${_baseBalId ? `${_base.followId ? ',' : ''} with ${esc(_base.balName)} filling ${_base.oils ? 'the oils to their weight' : 'it to 100%'}` : ''}`)) : (_asmDoeIsMixtureDesign(A) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.dialog.modal.7a71621601", { defaultValue: ", each summing to 100%" }) : (', each summing to 100%')) : ''), p3: (() => { const bs = _base ? _asmDoeBasisOf(A, _base) : null; return bs && bs.kind !== 'wt' ? ` Written as ${esc(bs.label)}.` : ''; })(), p4: runs.length > 2 && _asmDoeRandomOrder(A) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.dialog.modal.a370088ce4", { defaultValue: "Numbered in a random order: make them in that order." }) : (' Numbered in a random order: make them in that order.')) : '', p5: _many ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.dialog.modal.100e2adbed", { defaultValue: "<div style=\"font-size:12px;color:var(--dk-amber-fg, #78350f);background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:10px;padding:7px 10px;margin-bottom:8px\">That is a lot of formulas — {{p0}} rows will appear in your library.</div>", p0: runs.length }) : (`<div style="font-size:12px;color:var(--dk-amber-fg, #78350f);background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:10px;padding:7px 10px;margin-bottom:8px">That is a lot of formulas — ${runs.length} rows will appear in your library.</div>`)) : '', p6: _asmDoeRunTableHtml({ max: 200, maxHeight: 320 }) }) : (`<div style="font-size:12.5px;color:var(--dk-text-2, #334155);line-height:1.55;margin-bottom:8px">
         These runs will be added to your formula library as <strong>${esc(_asmDoeLabel(A.designType))}</strong> drafts${_newProj ? ` in a new project, <strong>${esc(_newProj)}</strong>` : A.projectId ? ` in <strong>${esc(((db.projects || []).find(p => p.id === A.projectId) || {}).name || '')}</strong>` : ''}${_base ? `, each built on <strong>${esc(_base.name)}</strong>${_base.followId ? ` with ${esc(_base.follow.name)} keeping ${esc(_asmDoeFollowWhat(_base.follow))}` : ''}${_baseBalId ? `${_base.followId ? ',' : ''} with ${esc(_base.balName)} filling ${_base.oils ? 'the oils to their weight' : 'it to 100%'}` : ''}` : (_asmDoeIsMixtureDesign(A) ? ', each summing to 100%' : '')}.${(() => { const bs = _base ? _asmDoeBasisOf(A, _base) : null; return bs && bs.kind !== 'wt' ? ` Written as ${esc(bs.label)}.` : ''; })()}${runs.length > 2 && _asmDoeRandomOrder(A) ? ' Numbered in a random order: make them in that order.' : ''} Nothing is created until you confirm.
       </div>
       ${_many ? `<div style="font-size:12px;color:var(--dk-amber-fg, #78350f);background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:10px;padding:7px 10px;margin-bottom:8px">That is a lot of formulas — ${runs.length} rows will appear in your library.</div>` : ''}
       ${_asmDoeRunTableHtml({ max: 200, maxHeight: 320 })}`)),
      () => { _asmDoeGenSubmit(true, _onSuccess); return true; },
      /*wide*/ true, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.dialog.modal.2eb95a19ad", { defaultValue: "Create {{p0}} formula{{p1}}", p0: runs.length, p1: runs.length === 1 ? '' : 's' }) : (`Create ${runs.length} formula${runs.length === 1 ? '' : 's'}`)));   // said what it does (was "Save", 29 Nov)
    return false;
  }
  if (_preview) {
    _asmDoeGen._lastRuns = runs.map(r => ({ ...r }));
    _asmDoeGen._lastPreview = {
      n: runs.length,
      dEff: (A.designType === 'dopt' && Number.isFinite(A._lastDEff)) ? A._lastDEff : null,
      dEffAbsolute: (A.designType === 'dopt' && Number.isFinite(A._lastDEffAbsolute)) ? A._lastDEffAbsolute : null,
      dropped: _asmDoeGen._lastDropped || 0,
      type: A.designType,
    };
    _asmDoeGenRefreshSpace();
    // Also refresh the step-3 "Will create N" line so it reflects the actual
    // previewed count rather than the stale a-priori estimate — otherwise the two
    // numbers on screen disagree.
    _asmDoeGenRefreshPreview();
    return true;
  }

  // The new project typed in step 5, created now so the design and every run file into it.
  if (_newProj && typeof createProject === 'function') {
    const _p = createProject({ name: _newProj, lead: A._newProjLead || '', status: 'Active' });
    if (_p && _p.id) { A.projectId = _p.id; A._quickAddProject = false; A._newProjName = A._newProjLead = ''; try { _asmDoeGenRefreshProjectField(); } catch (_) {} }
  }
  // Create formulations — every row carries values for EVERY factor
  // (including the auto-balanced one if mixture mode is on)
  // Save the design BEFORE the runs, so every formulation can carry a
  // doeDesignId back to the recipe that produced it.
  let _design = null;
  if (typeof createDoeDesign === 'function') {
    try {
      _design = createDoeDesign({
        name: `${_asmDoeLabel(A.designType)}${A.mixtureMode && !_base ? ' mixture' : ''} · ${runs.length} runs${_base ? ` on ${_base.name}` : ''}`,
        projectId: A.projectId || null,
        designType: A.designType,
        mixtureMode: !!A.mixtureMode,
        balanceFactorId: A.mixtureMode ? (A.balanceFactorId || null) : null,
        factors: factors.map(f => {
          const isBase = _asmDoeFactorIsBase(f.id);
          return { [isBase ? 'formulationId' : 'ingredientId']: f.id, name: _asmDoeEntityName(f.id), low: f.low, high: f.high, unit: f.unit || '%' };
        }),
        constraints: (A.constraints || []).map(c => ({ ...c })),
        // A reported-only parameter ('m:…') has no library id to point at.
        responseId: (A.responseId && !A.responseId.startsWith('m:')) ? A.responseId : null,
        responseText: A.responseText || '',
        settings: {
          ...(A.designType === 'full' ? { levels: _asmDoeLevels(A) } : {}), replicates: A.replicates, runOrder: _asmDoeRandomOrder(A) ? 'random' : 'design', centerPoints: A.centerPoints, alpha: A.alpha,
          nRuns: A.nRuns, seed: A.seed, simplexDegree: A.simplexDegree,
          doptRuns: A.doptRuns, doptModel: A.doptModel, maxRuns: A.maxRuns,
          namePrefix: A.namePrefix, ccdInscribed: !!A.ccdInscribed,
          baseFormulaId: _base ? A.baseFormulaId : null, baseBalanceId: _baseBalId || null, baseFollowId: (_base && _base.followId) || null, followLevels: _base && _base.followId ? _base.follow.levels.slice() : null, basis: _base ? _asmDoeBasisOf(A, _base).kind : 'wt',
          swap: _swap ? { rowId: _swap.rowId, ids: _swap.ids.slice() } : null,
        },
        choice: _swap ? { rowId: _swap.rowId, name: _asmDoeEntityName(_swap.rowId), ids: _swap.ids.slice(), names: _swap.ids.map(_asmDoeEntityName) } : null,
        runCount: runs.length,
        // Only D-optimal computes one; the rest legitimately have none.
        dEfficiency: (A.designType === 'dopt' && Number.isFinite(A._lastDEff)) ? A._lastDEff : null,
        dEfficiencyKind: (A.designType === 'dopt' && Number.isFinite(A._lastDEff))
          ? (A._lastDEffRelative ? 'relative' : 'absolute') : null,
        // Kept alongside so a stored report can still state what the rules cost
        // against the uncut box without re-running the search.
        dEfficiencyAbsolute: (A.designType === 'dopt' && A._lastDEffRelative
                              && Number.isFinite(A._lastDEffAbsolute)) ? A._lastDEffAbsolute : null,
        droppedRuns: A._lastDropped || 0,
        augmentedFromProjectId: (A.designType === 'dopt' && A.doptAugmentFrom && !_asmDoeIsMixtureModel(A.doptModel)) ? A.doptAugmentFrom : null,
        // Sequential-DOE provenance — set only when the generator was opened from a
        // recommendation (What-to-run-next / Send-to-Generate); null otherwise.
        sourceRecommendation: A._sourceRecommendation || null,
        runs: runs.map(r => ({ ...r })),
      });
    } catch (e) { console.warn('[doe] could not save design record', e); }
  }

  const created = [];
  const _tplF = (A.baseFormulaId && (db.formulations || []).find(f => f.id === A.baseFormulaId)) || _asmDoeProjectTemplate(A.projectId);
  const _nameStart = _asmDoeNameStart(A.namePrefix);
  const _mixTotal = 100;
  const _basisEff = _base ? _asmDoeBasisOf(A, _base) : (!A.baseFormulaId && A.importAmt ? _asmDoeBasisOf(A, null) : null);   // E2/S3, DF-1216b: how each run is written
  // A base factor's composition row references the sub-formula by formulationId
  // (batch weigh-out already resolves those), not ingredientId. Resolve once.
  const baseFactorIds = new Set(factors.filter(f => _asmDoeFactorIsBase(f.id)).map(f => f.id));
  runs.forEach((row, idx) => {
    const factorRow = (f) => (
      baseFactorIds.has(f.id)
        ? { formulationId: f.id, amount: +Number(row[f.id]).toFixed(3), unit: (f.unit && f.unit !== '%') ? f.unit : 'wt%' }
        : { ingredientId: f.id, amount: +Number(row[f.id]).toFixed(3), unit: (f.unit && f.unit !== '%') ? f.unit : 'wt%' }   // numbers and wt%, as the form saves (29 Nov)
    );
    let composition;
    if (_base) {
      // The base recipe, row for row: a varied row takes the run's level, the balance
      // takes what is left, every other row keeps its amount. Factors the base
      // doesn't contain are added at the end.
      const byId = new Map(factors.map(f => [f.id, f])), dp = _basisEff && _basisEff.kind !== 'wt' ? 6 : 3;
      composition = _base.rows.map(r => {
        const id = _base.idOf(r);
        const out = { ...r };
        delete out.minAmount; delete out.maxAmount;   // the base's allowable range is not this run's
        if (byId.has(id)) out.amount = +Number(row[id]).toFixed(dp);
        else if (_base.followId && id === _base.followId && Number.isFinite(Number(row[id]))) out.amount = +Number(row[id]).toFixed(dp);
        else if (id === _baseBalId) out.amount = +Number(row[_baseBalId]).toFixed(dp);
        return out;
      });
      const inBase = new Set(_base.rows.map(_base.idOf));
      factors.forEach(f => { if (!inBase.has(f.id)) composition.push(factorRow(f)); });
      // A weighed base's counted rows (the wick) go into every run as they are.
      (_base.carry || []).forEach(r => { const out = { ...r }; delete out.minAmount; delete out.maxAmount; composition.push(out); });
      // The choice: this run's ingredient in the chosen row (a wick W-12 for W-10), same amount and unit.
      if (_swap && row._swap && row._swap !== _swap.rowId) {
        const c = composition.find(x => x.ingredientId === _swap.rowId);
        if (c) { c.ingredientId = row._swap; delete c.name; delete c.uid; }
      }
    } else {
      composition = factors.map(factorRow);
    }
    if (_asmDoeIsMixtureDesign(A) && !_base && composition.length) {
      const sum = composition.reduce((a, c) => a + parseFloat(c.amount), 0);
      const residual = +(_mixTotal - sum).toFixed(3);
      if (residual !== 0) {
        let t = A.balanceFactorId
          ? composition.find(c => (c.ingredientId || c.formulationId) === A.balanceFactorId)
          : null;
        if (!t) {
          t = composition.reduce((best, c) =>
            (!best || parseFloat(c.amount) > parseFloat(best.amount)) ? c : best, null);
        }
        if (t) t.amount = +(parseFloat(t.amount) + residual).toFixed(3);
      }
    }
    if (_basisEff && _basisEff.kind !== 'wt') composition = _asmDoeToBasis(composition, _basisEff);
    const name = _asmDoeRunName(A.namePrefix, _nameStart, idx, runs.length) + (_swap && row._swap ? ' · ' + _asmDoeEntityName(row._swap) : '');
    const data = {
      name,
      composition,
      type: 'DOE',   // replaced below by the base's type when there is one
      status: 'Draft',   // a run is a draft like any new formula (DOE drill, 29 Nov: the list showed a blank Status)
      doeDesign: A.designType,
      doeMixture: !!A.mixtureMode,
    };
    Object.assign(data, _asmDoeIdentity(_tplF));
    _asmDoeFillRoles(composition, _tplF);
    if (_design) data.doeDesignId = _design.id;
    if (A.projectId) data.projectId = A.projectId;
    // A run of a 30 g bite is a 30 g bite: the base's label setup (serving, servings, costs) comes along (17 Nov).
    if (_baseLabel) data.label = JSON.parse(JSON.stringify(_baseLabel));
    if (_baseFill) data.pricing = { fill: { ..._baseFill } };
    created.push(createFormulation(data));
  });
  if (_design && typeof updateDoeDesign === 'function') {
    try { updateDoeDesign(_design.id, { formulationIds: created.map(f => f.id) }); } catch (_) {}
  }
  // Refresh the matrix
  try { renderDoeMatrix(); } catch (_) {}
  // D-efficiency is the one number that tells a user whether their run budget was
  // enough, so it must reach them. It is only meaningful for D-optimal (the other
  // types don't compute one), and it is a comparison score between designs of the
  // same model and size — not a pass mark — so it ships with that framing.
  // One line, ~20 words (DF-1214b #10: this toast ran to ~90 words explaining D-efficiency). The full reading of
  // the score stays on the design's report and the preview chip.
  const _dEffNote = (A.designType === 'dopt' && Number.isFinite(A._lastDEff))
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.d3e66b70e0", { defaultValue: ", D-efficiency {{p0}}%{{p1}}", p0: A._lastDEff.toFixed(0), p1: A._lastDEffRelative ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.ui.var.edd9b40e55", { defaultValue: "of the best possible here" }) : (' of the best possible here')) : '' }) : (`, D-efficiency ${A._lastDEff.toFixed(0)}%${A._lastDEffRelative ? ' of the best possible here' : ''}`)) : '';
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.18c92856a2", { defaultValue: "Created {{p0}} formulas from a {{p1}} design{{p2}}.", p0: created.length, p1: _asmDoeLabel(A.designType), p2: _dEffNote }) : (`Created ${created.length} formulas from a ${_asmDoeLabel(A.designType)} design${_dEffNote}.`)) +
    (_design ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.b5714d713b", { defaultValue: "Saved as {{p0}}.", p0: _design.uid }) : (` Saved as ${_design.uid}.`)) : ''));
  // Auto-fill project description if the project has none yet.
  if (A.projectId && typeof getProject === 'function' && typeof updateProject === 'function') {
    const proj = getProject(A.projectId);
    if (proj && !proj.description) {
      const label = _asmDoeLabel(A.designType);
      const factorNames = factors.map(f => _asmDoeEntityName(f.id)).filter(n => n && n !== '?');
      const desc = `${created.length}-run ${label}${A.mixtureMode ? ' mixture' : ''} design${factorNames.length ? ' · ' + factorNames.join(', ') : ''}`;
      updateProject(A.projectId, { description: desc });
    }
  }
  if (typeof _onSuccess === 'function') _onSuccess(created);
  return created;
}

// PURE. What to do about dropped runs. A balance factor pushed below 0% means the other factors' highs add up to more
// than the room left, so the fix is to LOWER those highs, not widen anything. Dogfood 11 Dec: three oils at 10-60%
// each, the advice said "widen the ranges". Free users also hear that Pro's mixture and D-optimal designs place runs
// inside the limits instead of dropping them.
function _asmDoeDropAdvice(factors, balanceFactor, why, isPro) {
  const parts = [];
  const balKey = balanceFactor && [...(why ? why.keys() : [])].find(k => / outside 0–100%$/.test(k) && !/base balance/.test(k));
  if (balKey) {
    const others = (factors || []).filter(f => !balanceFactor || f.id !== balanceFactor.id);
    const sumHigh = others.reduce((s, f) => s + (Number.isFinite(+f.high) ? +f.high : 0), 0);
    if (others.length && sumHigh > 100) {
      const each = Math.floor(100 / others.length);
      parts.push(`The other highs add up to ${+sumHigh.toFixed(2)}%. Lower them to 100% or less (e.g. ${each}% each), or continue anyway.`);
    }
  }
  if (!parts.length) parts.push('Narrow a range or relax a rule, or continue anyway.');
  if (isPro === false) parts.push('Pro mixture and D-optimal designs keep every run.');
  return parts.join(' ');
}

// ============================================================
// GENERATE-AI  (recommend & pre-fill a DOE design)
// ------------------------------------------------------------
// The choice of design is principled, NOT data-fit: a design PRODUCES data, so
// it's driven by goal + #factors + run budget + factor structure (mixture?),
// never by response values (there usually aren't any yet). These pure functions
// encode that decision tree so the recommendation is honest + unit-tested; the
// AI's job is only to parse the user's goal/budget from natural language and
// narrate the result.

// PURE. Run count for a design at k factors. params = { centerPoints, nRuns,
// simplexDegree }. Returns 0 when the design is invalid at this k.
function _asmDoeRunCount(designType, k, params) {
  const p = params || {};
  const cp = (p.centerPoints != null) ? p.centerPoints : 3;
  switch (designType) {
    case 'full': return Math.pow(_asmDoeLevels(p), k);
    case 'pb': { const N = [4, 8, 12, 16, 20].find(x => x > k); return N || 0; }
    case 'ccd': return Math.pow(2, k) + 2 * k + cp;
    case 'bbd': return (k >= 3 && k <= 5) ? 4 * k * (k - 1) / 2 + cp : 0;
    case 'lhs': return Math.max(2, Math.round(p.nRuns || 0));
    case 'dopt': return Math.max(1, Math.round(p.doptRuns || 0));
    case 'simplex': {
      const m = Math.max(2, Math.round(p.simplexDegree || 3));
      let num = 1, den = 1;
      for (let i = 1; i <= m; i++) { num *= (k + i - 1); den *= i; }
      return Math.round(num / den);
    }
  }
  return 0;
}

// PURE. Detect a mixture (constrained) design from per-formula composition
// totals: if most formulas' components sum to a common total (~100), a normal
// factorial is invalid → recommend simplex-lattice. sums = [number].
// Returns { isMixture, meanSum, n, frac } (frac = share near the modal total).
function _asmDoeDetectMixture(sums, tol) {
  const t = (tol == null) ? 2 : tol;
  const vals = (sums || []).filter(v => Number.isFinite(v) && v > 0);
  const n = vals.length;
  if (n < 2) return { isMixture: false, meanSum: null, n, frac: 0 };
  // Anchor on 100 (wt% / %); count formulas whose total is within tol of it.
  const near = vals.filter(v => Math.abs(v - 100) <= t).length;
  const frac = near / n;
  const meanSum = vals.reduce((a, b) => a + b, 0) / n;
  return { isMixture: frac >= 0.6 && near >= 2, meanSum, n, frac };
}

// PURE. The DOE decision tree. ctx = { goal:'screen'|'optimize'|'explore',
// k, budget (0 = none), mixture (bool), curvature (bool) }.
// Returns { designType, params, runCount, rationale, fallbackFrom (or null) }.
// D-optimal is Pro (doe.generator.advanced). The recommender must never propose
// a design the user would then be blocked from generating.
function _asmDoeCanDOptimal() {
  return (typeof hasFeature !== 'function') || hasFeature('doe.generator.advanced');
}
// The richest model a D-optimal design can fit in `budget` runs (24h, Jun 2026-10-14: "make sure
// Ask AI's recommendation is consistent with formlab internal stats engine"). The recommender
// used to design for its preferred model at any budget: quadratic + interactions (10 terms for
// 3 factors) at 8 runs, which the generator then raised to 10, over the budget it was asked to
// keep. ladder: richest first. Returns { model, p, wanted, wantedP, short } — short = the budget
// is below even the simplest model's minimum (then the runs ARE that minimum).
function _asmDoeModelForBudget(k, ladder, budget) {
  const pOf = (m) => (typeof _statModelMinRuns === 'function') ? _statModelMinRuns(k, m)
    : ({ linear: k + 1, quadratic: 1 + 2 * k, 'quadratic-int': 1 + 2 * k + k * (k - 1) / 2,
         'scheffe-linear': k, 'scheffe-quadratic': k + k * (k - 1) / 2, 'scheffe-cubic': k + k * (k - 1) / 2 + k * (k - 1) * (k - 2) / 6 })[m];
  const wanted = ladder[0], wantedP = pOf(wanted);
  if (!(budget > 0)) return { model: wanted, p: wantedP, wanted, wantedP, short: false };
  for (const m of ladder) { const p = pOf(m); if (p <= budget) return { model: m, p, wanted, wantedP, short: false }; }
  const last = ladder[ladder.length - 1];
  return { model: last, p: pOf(last), wanted, wantedP, short: true };
}
const _ASM_DOE_MODEL_WORDS = { linear: 'main effects only', quadratic: 'main effects + curvature', 'quadratic-int': 'a full quadratic (curvature + interactions)',
  'scheffe-linear': 'a Scheffé linear blend model', 'scheffe-quadratic': 'a Scheffé quadratic blend model' };
// One sentence on a budget that changed the model, for the rationale ('' when it didn't).
function _asmDoeBudgetModelNote(fit, budget) {
  const W = _ASM_DOE_MODEL_WORDS;
  if (fit.short) return ` Even ${W[fit.model]} needs **${fit.p} runs**, more than your ${budget}-run budget, so it is sized at ${fit.p}.`;
  if (fit.model !== fit.wanted) return ` Your ${budget}-run budget is short of the ${fit.wantedP} that ${W[fit.wanted]} needs, so it designs for **${W[fit.model]}** (${fit.p} terms) instead.`;
  return '';
}

function _asmDoeRecommendDesign(ctx) {
  const k = Math.max(0, Math.round(ctx.k || 0));
  const budget = Math.max(0, Math.round(ctx.budget || 0));
  const goal = ({ screen: 'screen', screening: 'screen', optimize: 'optimize', optimise: 'optimize',
    optimum: 'optimize', explore: 'explore', exploration: 'explore', 'space-filling': 'explore' }[String(ctx.goal || '').toLowerCase()]) || 'explore';
  const wantQuadratic = goal === 'optimize' || !!ctx.curvature;
  const fits = (dt, params) => { const n = _asmDoeRunCount(dt, k, params); return (budget > 0) ? (n > 0 && n <= budget) : n > 0; };
  let designType, params = {}, rationale, fallbackFrom = null;

  if (k < 1) return { designType: 'lhs', params: { nRuns: Math.max(2, budget || 8) }, runCount: Math.max(2, budget || 8), rationale: 'Add at least one factor to recommend a design.', fallbackFrom: null };

  // A CONSTRAINED mixture is the combination real formulation work actually has,
  // and neither existing answer fits it: simplex-lattice only covers the
  // unconstrained simplex, and a process-variable D-optimal models the wrong
  // thing. Since Scheffé shipped (v1.15.0) there is a right answer — mixture
  // D-optimal on the constrained simplex — so this is tried FIRST.
  //
  // The order still matters for the unconstrained case below: a mixture is
  // always constrained in the trivial sense (Σ = 100), so a bare `constrained`
  // test would drag every mixture problem into a process model.
  if (ctx.mixture && ctx.constrained && _asmDoeCanDOptimal()) {
    const fit = _asmDoeModelForBudget(k, wantQuadratic ? ['scheffe-quadratic', 'scheffe-linear'] : ['scheffe-linear'], budget);
    const n = budget > 0 ? Math.max(budget, fit.p) : Math.max(fit.p + 2, 2 * k);
    designType = 'dopt';
    params = { doptRuns: n, doptModel: fit.model };
    rationale = `Your components sum to 100% **and** the region is constrained. A simplex-lattice only covers the *unconstrained* simplex, so it would place blends your rules forbid. A **mixture D-optimal** design places all ${n} blends inside the region you can actually make, and fits a **Scheffé** model — no intercept, no pure squares, because in a blend those are not separately estimable.` + _asmDoeBudgetModelNote(fit, budget);
  } else if (ctx.constrained && !ctx.mixture && _asmDoeCanDOptimal()) {
    // Constraints are the case no classical design handles: they all generate a
    // box and then check it, so runs land outside the region and get dropped.
    // D-optimal is the only type here that designs INSIDE the region.
    const fit = _asmDoeModelForBudget(k, wantQuadratic ? ['quadratic-int', 'quadratic', 'linear'] : ['linear'], budget);
    const pQuadInt = (typeof _statModelMinRuns === 'function') ? _statModelMinRuns(k, 'quadratic-int') : 1 + 2 * k + (k * (k - 1)) / 2;
    const n = budget > 0 ? Math.max(budget, fit.p) : Math.max(pQuadInt, 2 * k + 4);
    designType = 'dopt'; params = { doptRuns: n, doptModel: fit.model };
    rationale = `Your factor space has **constraints**, so the usable region isn't a box. Every classical design generates the full box and then discards whatever violates the rules, which quietly destroys the balance that made the design worth running. A **D-optimal** design places all ${n} runs *inside* the region instead.` + _asmDoeBudgetModelNote(fit, budget);
  } else if (ctx.mixture && budget > 0 && _asmDoeCanDOptimal()) {
    // A budgeted mixture leans to D-optimal (Jun 2026-10-14: "yes, lean budgeted mixtures to
    // D-optimal"). A simplex-lattice only comes in fixed sizes, so it either overshoots the
    // budget or leaves runs unused and often has none left for error: 5 components at 20 runs
    // got a 15-run lattice rated Saturated, where a 20-run mixture D-optimal is Strong. (Over
    // budget, the old answer even fell through to a Latin hypercube, whose runs don't total
    // 100%.) Screening fits main blend effects; exploring and optimizing a Scheffé quadratic,
    // since a linear D-optimal puts every run on a pure component.
    const fit = _asmDoeModelForBudget(k, goal === 'screen' ? ['scheffe-linear'] : ['scheffe-quadratic', 'scheffe-linear'], budget);
    const n = Math.max(budget, fit.p);
    let m = 2;
    while (_asmDoeRunCount('simplex', k, { simplexDegree: m + 1 }) <= budget && m < 6) m++;
    const latN = _asmDoeRunCount('simplex', k, { simplexDegree: m });
    const latAdq = _asmDoeGenAdequacyMixture(k, latN);
    const latNote = latN > budget
      ? `The smallest simplex-lattice needs ${latN} runs, over your ${budget}-run budget.`
      : `A simplex-lattice would use ${latN} of your ${budget} runs (degree ${m})${latAdq && latAdq.df === 0 ? ', with none left to estimate error' : ''}.`;
    designType = 'dopt'; params = { doptRuns: n, doptModel: fit.model };
    rationale = `Your components sum to ~100% — a **mixture**. ${latNote} A **mixture D-optimal** design uses ${n === budget ? `all ${n}` : n} runs, places the blends to make the **Scheffé** model as estimable as possible, and stays on the simplex (no intercept, no pure squares).` + _asmDoeBudgetModelNote(fit, budget);
  } else if (ctx.mixture) {
    // Unconstrained mixture → simplex-lattice. Pick the finest degree that
    // fits the budget (finer = more runs), floor m=2.
    let m = 2;
    if (budget > 0) { while (_asmDoeRunCount('simplex', k, { simplexDegree: m + 1 }) <= budget && m < 6) m++; }
    else { m = 3; }
    designType = 'simplex'; params = { simplexDegree: m };
    // Two audiences reach this branch: an genuinely unconstrained mixture, and a
    // user whose region IS constrained but who cannot have D-optimal (the two
    // branches above are Pro-gated). Saying "covers the constrained space" to the
    // second one is wrong in the way that matters — a simplex-lattice covers the
    // UNCONSTRAINED simplex, so it will place blends their rules forbid. Name
    // that, and name the design that would handle it, rather than implying the
    // rules are honoured.
    rationale = ctx.constrained
      ? `Your components sum to ~100% — a **mixture**, so the factors aren't independent (a normal factorial would be invalid). A **simplex-lattice** (degree ${m}) covers the blend simplex where proportions sum to 100%. Note it covers the *whole* simplex: it does **not** know about your rules, so some blends it places may violate them and be dropped. Designing inside a constrained blend region needs a **mixture D-optimal** (Scheffé) design, which is a Pro feature.`
      : `Your selected formulas' components sum to ~100% — this is a **mixture**, so the factors aren't independent (a normal factorial would be invalid). A **simplex-lattice** (degree ${m}) covers the blend simplex, where proportions sum to 100%.`;
    fallbackFrom = ctx.constrained ? 'dopt' : null;
  } else if (goal === 'screen') {
    // Screen many factors cheaply for which ones matter.
    if (k >= 5) { designType = 'pb'; params = {}; rationale = `With ${k} factors and a screening goal, a **Plackett-Burman** matrix finds which factors matter in as few as ${_asmDoeRunCount('pb', k, {})} runs (main effects only — interactions are aliased). Drill into the survivors with a CCD/BBD next.`; }
    else { designType = 'full'; params = {}; rationale = `Screening only ${k} factor${k === 1 ? '' : 's'} — a **full factorial** (${_asmDoeRunCount('full', k, {})} runs) is cheap and also captures every interaction, so you learn more than a pure screen.`; }
  } else if (wantQuadratic) {
    // Optimization / curvature → quadratic-capable response surface.
    if (k >= 3 && k <= 5 && fits('bbd', { centerPoints: 3 })) {
      designType = 'bbd'; params = { centerPoints: 3 };
      rationale = `Optimizing ${k} factors with an expected curved response → a **Box-Behnken** design fits a full quadratic surface in ${_asmDoeRunCount('bbd', k, { centerPoints: 3 })} runs and never combines all factors at their extremes (safer corners).`;
    } else if (fits('ccd', { centerPoints: 3, alpha: +Math.pow(2, k / 4).toFixed(3) })) {
      const alpha = +Math.pow(2, k / 4).toFixed(3);
      designType = 'ccd'; params = { centerPoints: 3, alpha };
      rationale = `Optimizing ${k} factors with curvature → a **Central Composite** design fits a full quadratic surface in ${_asmDoeRunCount('ccd', k, { centerPoints: 3 })} runs (factorial + axial ±α + center points; α=${alpha} is rotatable).`;
    } else if (budget > 0 && _asmDoeCanDOptimal()) {
      // A fixed budget no classical design fits is precisely what D-optimal is
      // for: it places exactly N runs to make the quadratic model as estimable
      // as possible, where LHS only spreads them evenly and ignores the model.
      const fit = _asmDoeModelForBudget(k, ['quadratic-int', 'quadratic', 'linear'], budget);
      const n = Math.max(budget, fit.p);
      designType = 'dopt'; params = { doptRuns: n, doptModel: fit.model };
      fallbackFrom = (k >= 3 && k <= 5) ? 'bbd' : 'ccd';
      rationale = `A classical quadratic design for ${k} factors needs more runs than your ${budget}-run budget allows. A **D-optimal** design uses ${n === budget ? `exactly your ${n}` : n} runs and places them to make the model as estimable as possible — unlike a space-filling design, it is built for the model you intend to fit. Check the D-efficiency after generating.` + _asmDoeBudgetModelNote(fit, budget);
    } else {
      // Too many factors / too tight a budget for a classical RSM → space-filling.
      const nRuns = budget > 0 ? budget : Math.max(2, 2 * k + 5);
      designType = 'lhs'; params = { nRuns }; fallbackFrom = (k >= 3 && k <= 5) ? 'bbd' : 'ccd';
      rationale = `A classical quadratic design for ${k} factors needs more than your ${budget || '—'}-run budget allows, so a space-filling **Latin Hypercube** (${nRuns} runs) is the honest fallback — fit a quadratic model afterward and add runs where it's uncertain.`;
    }
  } else {
    // Explore / unknown shape → space-filling to the budget.
    const nRuns = budget > 0 ? budget : Math.max(2, 2 * k + 5);
    designType = 'lhs'; params = { nRuns };
    rationale = `Unknown response shape (exploration) → a space-filling **Latin Hypercube** (${nRuns} runs${budget > 0 ? ', sized to your budget' : ''}) covers the space evenly without assuming a model. Screen or optimize once you see where the action is.`;
  }

  let runCount = _asmDoeRunCount(designType, k, params);
  // Final budget guard for the non-LHS branches (screen/full could overrun).
  if (budget > 0 && designType === 'simplex' && runCount > budget) {
    // No D-optimal (Free): an LHS here would break the 100% total, so keep the lattice and say so.
    rationale += ` It needs **${runCount} runs**, over your ${budget}-run budget; a mixture D-optimal (Pro) could use exactly ${budget}.`;
  } else if (budget > 0 && designType !== 'lhs' && designType !== 'dopt' && runCount > budget) {
    const needed = runCount;   // counted BEFORE params are replaced (the note said 2 for a 6-run design)
    fallbackFrom = designType;
    designType = 'lhs'; params = { nRuns: budget };
    runCount = budget;
    rationale += ` (That design needs ${needed} runs — over your ${budget}-run budget — so it falls back to a Latin Hypercube at ${budget} runs.)`;
  }
  return { designType, params, runCount, rationale, fallbackFrom, goal };
}

// Live glue: apply an AI design recommendation into the generator state, then the
// caller opens the modal. cfg = { designType, params, factors:[{id,low,high,unit}],
// budget }. Mirrors _asmDesignerApplyConfig. Returns true if applied.
function _asmDoeGenApplyRecommendation(cfg) {
  if (!cfg || typeof _asmDoeGen === 'undefined') return false;
  const A = _asmDoeGen;
  if (Array.isArray(cfg.factors) && cfg.factors.length) {
    A.importAmt = null;
    A.factors = cfg.factors.map(f => ({ id: f.id, low: f.low, high: f.high, unit: f.unit || '%' }));
  }
  if (cfg.designType) A.designType = cfg.designType;
  const p = cfg.params || {};
  A.levels = _asmDoeLevels(p);   // the pick was counted at low and high
  if (p.centerPoints != null) A.centerPoints = p.centerPoints;
  if (p.alpha != null) A.alpha = p.alpha;
  if (p.nRuns != null) A.nRuns = p.nRuns;
  if (p.simplexDegree != null) A.simplexDegree = p.simplexDegree;
  // D-optimal's two defining settings were missing here, so an AI recommendation
  // of "D-optimal, 20 runs, quadratic + interactions" set only the design type
  // and left the budget and model at whatever they happened to be — the
  // recommendation the user accepted was not the one applied.
  if (p.doptRuns != null) A.doptRuns = p.doptRuns;
  if (p.doptModel != null) A.doptModel = p.doptModel;
  if (p.ccdInscribed != null) A.ccdInscribed = !!p.ccdInscribed;
  // A base formula from the recommendation (named, or picked because the factors are
  // only part of a mixture recipe): set it with its default balance; mixture mode off.
  if (cfg.baseFormulaId) {
    A.baseFormulaId = cfg.baseFormulaId;
    A.baseBalanceId = _asmDoeBaseDefaultBalance(A);
    A.mixtureMode = false; A.balanceFactorId = '';
    if (_asmDoeIsMixtureModel(A.doptModel)) A.doptModel = A.doptModel === 'scheffe-linear' ? 'linear' : 'quadratic-int';
  }
  if (cfg.budget != null) A.maxRuns = cfg.budget;
  // The project the assistant's conversation was about (18 Nov): the runs are filed there, not left loose.
  // Else the base formula's project, as picking a base by hand does.
  const _pj = cfg.projectId && (db.projects || []).some(x => x.id === cfg.projectId) ? cfg.projectId
    : (cfg.baseFormulaId ? ((db.formulations || []).find(x => x.id === cfg.baseFormulaId) || {}).projectId : '');
  if (_pj) { A.projectId = _pj; try { _asmDoeGenRefreshProjectField(); } catch (_) {} }
  // Simplex handles the 100%-balance internally — clear the single-balance mode.
  if (cfg.designType === 'simplex') { A.mixtureMode = false; A.balanceFactorId = ''; }
  // A Scheffé model only exists on the simplex. Applying one without mixture
  // mode left the state incoherent: the params panel branches on mixtureMode, so
  // it rendered the PROCESS dropdown — which has no scheffe-* option — and the
  // selection silently read "Linear" while the state held scheffe-quadratic.
  if (typeof _asmDoeIsMixtureModel === 'function' && _asmDoeIsMixtureModel(A.doptModel)) {
    A.mixtureMode = true;
    if (!A.balanceFactorId && A.factors.length) {
      A.balanceFactorId = A.factors[A.factors.length - 1].id || '';
    }
  }
  // Factors and design just changed, so any plotted preview describes the old
  // spec. Showing it against the new one is the quiet kind of wrong.
  if (typeof _asmDoeInvalidatePreview === 'function') _asmDoeInvalidatePreview();
  return true;
}

// ---- Saved views for Generate (Jun, 2026-10-22: "DOE generate save view needs to save different parameters
// than matrix generation right?") -----------------------------------------------------------------------------
// The DOE Matrix's Views menu saves the matrix and its Analyze plot, which is nothing on the Generate tab:
// saving there kept the wrong things, under names that collided with the matrix's. Generate gets its own list,
// kind 'doe-gen' (synced like the other Analyze views, shareable the same way): the design type and its
// settings, the factors and ranges, the base formula and its balance, mixture mode, constraints, the response,
// the project and the run-name prefix. The preview and the plot pair aren't kept: they follow from the setup.
const _ASM_GEN_VIEW_KEYS = ['designType', 'factors', 'levels', 'replicates', 'runOrder', 'centerPoints', 'alpha', 'ccdInscribed', 'nRuns', 'seed',
  'simplexDegree', 'doptRuns', 'doptModel', 'doptAugmentFrom', 'maxRuns', 'projectId', 'namePrefix', 'mixtureMode',
  'balanceFactorId', 'baseFormulaId', 'baseBalanceId', 'baseFollow', 'basis', 'basisSize', 'basisUnit', 'importAmt', 'constraints', 'responseId', 'responseText', 'followAt'];
function _asmGenViewCapture() {
  const A = _asmDoeGen;
  if (!(A.factors || []).some(f => f.id) && !A.baseFormulaId) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.3c1b2f7908", { defaultValue: "Pick a factor or a base formula first: a design view keeps the setup." }) : ('Pick a factor or a base formula first: a design view keeps the setup.')));
    return null;
  }
  const out = {};
  _ASM_GEN_VIEW_KEYS.forEach(k => { if (A[k] !== undefined) out[k] = JSON.parse(JSON.stringify(A[k])); });
  out.factors = (out.factors || []).filter(f => f && f.id);
  return out;
}
// Loads a setup into the form. Records this workspace doesn't have (an ingredient, the base, a project) are
// left out, and a constraint that loses a factor goes with it; says how many when the view was mine.
function _asmGenViewApply(st, o) {
  const A = _asmDoeGen, s = JSON.parse(JSON.stringify(st || {}));
  const ings = new Set((db.ingredients || []).map(x => x.id)), forms = new Set((db.formulations || []).map(x => x.id)),
    projs = new Set((db.projects || []).map(x => x.id));
  const all = (s.factors || []).filter(f => f && f.id), kept = all.filter(f => ings.has(f.id) || forms.has(f.id));
  A.basisSize = ''; A.basisUnit = '';
  A.followAt = '';
  A.importAmt = null;   // a view saved before DF-1216b has none: its runs stay as it saved them
  _ASM_GEN_VIEW_KEYS.forEach(k => { if (s[k] !== undefined) A[k] = s[k]; });
  A.factors = kept.length ? kept : [{ id: '', low: 0, high: 100, unit: '%' }];
  if (A.baseFormulaId && !forms.has(A.baseFormulaId)) { A.baseFormulaId = ''; A.baseBalanceId = ''; }
  if (A.projectId && !projs.has(A.projectId)) A.projectId = '';
  if (A.doptAugmentFrom && !projs.has(A.doptAugmentFrom)) A.doptAugmentFrom = '';
  if (A.balanceFactorId && !kept.some(f => f.id === A.balanceFactorId)) A.balanceFactorId = '';
  if (A.responseId && A.responseId !== '__other__' && !A.responseId.startsWith('m:') && !(db.parameters || []).some(p => p.id === A.responseId)) A.responseId = '';
  A.spaceX = 0; A.spaceY = 1;
  _asmDoeGenPruneConstraints();
  _asmDoeInvalidatePreview();
  const asm = asmInit();
  asm.matrixTab = 'generate';
  // The open Analyze plot panel sits over the page: the design would load underneath it.
  if (typeof _asmAnalyze !== 'undefined' && _asmAnalyze && _asmAnalyze.open && typeof asmCloseAnalyze === 'function') asmCloseAnalyze();
  if (typeof saveDB === 'function') saveDB();   // sync-exempt: db.assembler is device-local analysis-view state
  if (typeof renderDoeMatrix === 'function') renderDoeMatrix();
  const lost = all.length - kept.length;
  if (lost && !(o && o.shared) && typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-doegen.message.toast.3bfb1a1efa", { defaultValue: "Loaded \"{{p0}}\", without {{p1}} factor{{p2}} whose ingredient isn't in this workspace any more.", p0: o && o.name, p1: lost, p2: lost === 1 ? '' : 's' }) : (`Loaded "${o && o.name}", without ${lost} factor${lost === 1 ? '' : 's'} whose ingredient isn't in this workspace any more.`)));
}
function _asmGenViewFacts(c) {
  const open = typeof flSvOpenIds === 'function' ? flSvOpenIds([c.baseFormulaId].filter(Boolean)) : [c.baseFormulaId];
  const base = open[0] ? (db.formulations || []).find(f => f.id === open[0]) : null;
  const names = (c.factors || []).filter(f => f && f.id).map(f => _asmDoeEntityName(f.id)).filter(Boolean);
  const proj = c.projectId && typeof flSvOpenProjectName === 'function' ? flSvOpenProjectName(c.projectId) : '';
  return { base, names, proj, design: _asmDoeLabel(c.designType) };
}
if (typeof flSvRegister === 'function') flSvRegister('doe-gen', {
  label: 'DOE design', field: 'setup',
  saveSub: 'Design, factors, base and constraints',
  mine: () => { db.analyzeViews ||= {}; return (db.analyzeViews['doe-gen'] ||= []); },
  setMine: (list) => { db.analyzeViews ||= {}; db.analyzeViews['doe-gen'] = list; },
  capture: () => _asmGenViewCapture(),
  apply: (st, o) => _asmGenViewApply(st, o),
  sub: (c) => { const n = (c.factors || []).filter(f => f && f.id).length; return `${_asmDoeLabel(c.designType)} · ${n} factor${n === 1 ? '' : 's'}`; },
  ids: (c) => [c.baseFormulaId].filter(Boolean),
  // Names from the setup: the base and the design, the factors, the project. Whole words (flSvClip), open records only.
  suggest: (c) => {
    const { base, names, proj, design } = _asmGenViewFacts(c), out = [];
    // A name part that reads whole: no bracketed tail ("Niacinamide (Vitamin B3)"), a long formula name's part
    // before " — ", cut at a word, never ending on a connector ("… Niacinamide +").
    const short = (t, n) => {
      let x = String(t || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
      if (x.length > n && x.includes(' — ')) x = x.split(' — ')[0];
      if (typeof flSvClip === 'function') x = flSvClip(x, n);
      return x.replace(/[\s+&,—–-]+$/, '').trim();
    };
    if (base) out.push(`${short(base.name, 40)} — ${design}`);
    if (names.length) out.push(`${flSvListNames(names.map(n => short(n, 24)), 48, ' & ')} — ${design}`);
    if (base && names.length) out.push(`${short(base.name, 32)}: vary ${flSvListNames(names.map(n => short(n, 20)), 36, ' & ')}`);
    if (proj) out.push(`${proj} — ${design}`);
    out.push(`${design}, ${names.length} factor${names.length === 1 ? '' : 's'}`);
    return out;
  },
  summary: (c) => {
    const { base, design } = _asmGenViewFacts(c);
    const f = (c.factors || []).filter(x => x && x.id);
    const fmt = v => String(+(+v).toFixed(3));
    return [['Design', design + (c.designType === 'ccd' && c.ccdInscribed ? ' (inscribed)' : '')],
      ['Factors', f.length ? f.map(x => `${_asmDoeEntityName(x.id)} ${fmt(x.low)}–${fmt(x.high)}`).join(', ') : 'none yet'],
      ['Base', base ? base.name + (c.baseBalanceId ? `, balance ${_asmDoeEntityName(c.baseBalanceId)}` : '') : (c.baseFormulaId ? '(restricted)' : 'none')],
      ...((c.constraints || []).length ? [['Constraints', String(c.constraints.length)]] : []),
      ['Run names', `${c.namePrefix || 'DOE-'}001, ${c.namePrefix || 'DOE-'}002 and on`]];
  },
});
